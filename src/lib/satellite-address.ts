import { prepareTradeMapAddress, type TradeMapPosition } from "./trade-record-map.ts";

export type SatelliteChoice = { label: string; position: TradeMapPosition; roadOnly: boolean };
type Forward = typeof import("@maptiler/sdk").geocoding.forward;
const housePrefix = /^(?:(?:unit|flat|apt)\s+\w+[,\s]+|\w+\s*\/\s*)?(\d+[a-z]?(?:-\d+[a-z]?)?)\s/i;

const roadNames = new Map(Object.entries({
  RD: "Road", ST: "Street", AV: "Avenue", AVE: "Avenue", CT: "Court", DR: "Drive", HWY: "Highway",
  CRES: "Crescent", LN: "Lane", PL: "Place", TCE: "Terrace", PDE: "Parade", CCT: "Circuit",
}));

// Only correct a transposition when it identifies a unique Australian locality.
// This helps with roads named for two towns. It never supplies a suburb or point.
function locality(name: string, places: Set<string>) {
  const word = name.toUpperCase();
  if (places.has(word)) return word;
  if (word.length < 5) return;
  const matches = new Set<string>();
  for (let i = 1; i < word.length; i++) {
    const swapped = word.slice(0, i - 1) + word[i] + word[i - 1] + word.slice(i + 1);
    if (places.has(swapped)) matches.add(swapped);
  }
  return matches.size === 1 ? [...matches][0] : undefined;
}

export async function satelliteQuery(input: string) {
  const address = prepareTradeMapAddress(input);
  if (!address) return null;
  // Require a preceding street name so "St Kilda" is not turned into "Street Kilda".
  const query = address.replace(/\b([a-z]{2,4})\b\.?/gi, (part, suffix: string, index: number) => {
    if (!/[a-z] $/i.test(address.slice(0, index))) return part;
    return roadNames.get(suffix.toUpperCase()) ?? part;
  });
  const pair = query.match(/\b([a-z]{3,30})(?:\s*[-–]\s*|\s+)([a-z]{3,30})\s+(Road|Highway)\b/i);
  if (!pair) return query;
  const { default: rows } = await import("../data/postcode-localities.json", { with: { type: "json" } });
  const places = new Set(Object.values(rows).flat().map(row => row.suburb));
  if (places.has((pair[1] + " " + pair[2]).toUpperCase())) return query;
  const first = locality(pair[1], places);
  const second = locality(pair[2], places);
  const title = (word: string) => word[0] + word.slice(1).toLowerCase();
  return first && second ? query.replace(pair[0], title(first) + "-" + title(second) + " " + pair[3]) : query;
}

function australianPosition(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -55 && lat <= -9 && lng >= 96 && lng <= 169;
}

/** A pasted coordinate pair stays local even when the search provider is down. */
export function satelliteCoordinates(input: string): TradeMapPosition | null {
  const pair = input.trim().match(/^(-\d{1,2}(?:\.\d+)?)\s*,\s*(\d{2,3}(?:\.\d+)?)$/);
  if (!pair) return null;
  const lat = Number(pair[1]), lng = Number(pair[2]);
  return australianPosition(lat, lng) ? { lat, lng } : null;
}

/** Offer a separate search when the provider has no record for that number. */
export function satelliteRoad(query: string) {
  const road = query.replace(housePrefix, "");
  return query !== road && /[a-z]{2}/i.test(road) ? road : "";
}

/** Return choices, never silently substitute a nearby house or a road midpoint. */
export async function satelliteChoices(forward: Forward, apiKey: string, query: string, roadsOnly = false): Promise<SatelliteChoice[]> {
  const result = await forward(query, {
    apiKey, country: ["au"], types: roadsOnly ? ["road"] : ["address", "road"], limit: 5, autocomplete: false, fuzzyMatch: true,
  });
  const house = query.match(housePrefix)?.[1];
  const choices: SatelliteChoice[] = [];
  for (const feature of result.features) {
    if (feature.properties?.country_code?.toUpperCase() !== "AU" || !Array.isArray(feature.center)) continue;
    const [lng, lat] = feature.center;
    const label = feature.place_name?.trim();
    if (!label || !australianPosition(lat, lng) || choices.some(option => option.label === label)) continue;
    const roadOnly = feature.place_type.includes("road");
    if (!roadOnly) {
      if (roadsOnly || !feature.place_type.includes("address")) continue;
      const number = feature.address || label.split(",")[0].match(/\b\d+[a-z]?(?:-\d+[a-z]?)?\b/i)?.[0];
      if (house && number?.toUpperCase() !== house.toUpperCase()) continue;
    }
    choices.push({ label, position: { lat, lng }, roadOnly });
  }
  return choices.sort((a, b) => Number(a.roadOnly) - Number(b.roadOnly));
}
