import solar from "./product-guides/solar.json";
import inverters from "./product-guides/inverters.json";
import batteries from "./product-guides/batteries.json";
import hotWater from "./product-guides/hot-water.json";
import airConditioning from "./product-guides/air-conditioning.json";
import multiSplit from "./product-guides/multi-split.json";
import evChargers from "./product-guides/ev-chargers.json";
import type { ProductVisualRating } from "./product-ratings";

export type ProductGuideSource = { title: string; url: string; kind: string; revision: string };
export type ProductMeasurement = { value: number; valueMaximum?: number; unit: string; basisId: string; variant: string; basis: string; sourceUrl: string; checkedAt: string };
export type ProductMeasurementGap = { reason: string; sourceUrl: string };
export type ProductTechnicalSpec = { label: string; value: string; sourceUrl: string };
export type ProductFreshness = { generation: string; released: string | null; sourceUrl: string; note: string };
export type HotWaterNoise = { value: number; metric: "sound-pressure" | "sound-power" | "not-stated"; distanceMetres: number | null; mode: string; sourceUrl: string };
type HotWaterTest = { airTemperatureC: number | null; sourceUrl: string; basis: string } & (
  { waterStartC: number; waterEndC: number; waterTemperatureRiseC?: never }
  | { waterTemperatureRiseC: number; waterStartC?: never; waterEndC?: never }
);
export type HotWaterRecovery = HotWaterTest & ({ thermalOutputKw: number; litresPerHour?: never; minutes?: never; heatedLitres?: never } | { litresPerHour: number; thermalOutputKw?: never; minutes?: never; heatedLitres?: never } | { minutes: number; heatedLitres: number; thermalOutputKw?: never; litresPerHour?: never });
export type HotWaterRecoveryTimeEstimate = { basis: string; sourceUrl: string } & (
  { minutesMinimum: number; minutesMaximum: number; heatedLitres: number; litresPerHour?: never; litresPerHourMinimum?: never; litresPerHourMaximum?: never }
  | { litresPerHour: number; minutesMinimum?: never; minutesMaximum?: never; heatedLitres?: never; litresPerHourMinimum?: never; litresPerHourMaximum?: never }
  | { litresPerHourMinimum: number; litresPerHourMaximum: number; litresPerHour?: never; minutesMinimum?: never; minutesMaximum?: never; heatedLitres?: never }
);
export type HotWaterPerformance = { noise: HotWaterNoise | null; recovery: HotWaterRecovery | null; recoveryTimeEstimate?: HotWaterRecoveryTimeEstimate };
export type ProductHotWaterFacts = { noise: string; recoveryLabel: string; recovery: string; conditions: string; recoverySourceUrl: string | null };
export type ProductGuideOption = {
  id: string; name: string;
  checkedAt: string; addedOn?: string; sources: ProductGuideSource[];
  brand: string;
  image: { src: string; alt: string; sourceUrl: string };
  pros: string[];
  cons: string[];
  warning?: string;
  measurements: { efficiency?: ProductMeasurement | null; capacity?: ProductMeasurement | null; chargingPower?: ProductMeasurement | null; warranty: ProductMeasurement | null };
  measurementGaps?: Partial<Record<"efficiency" | "capacity" | "chargingPower" | "warranty", ProductMeasurementGap>>;
  technicalSpecs: ProductTechnicalSpec[];
  freshness: ProductFreshness;
  hotWaterPerformance?: HotWaterPerformance;
};
export type ProductComparisonItem = Pick<ProductGuideOption, "id" | "name" | "brand" | "image" | "pros" | "cons" | "warning" | "sources" | "checkedAt" | "technicalSpecs" | "freshness"> & { ratings: ProductVisualRating[]; hotWaterFacts?: ProductHotWaterFacts };
export type ProductGuideCategory = {
  slug: string;
  title: string;
  heading: string;
  description: string;
  guide: { path: string; label: string };
  comparePath: string;
  comparisonNote: string;
  options: ProductGuideOption[];
};

// JSON imports widen string literals. Narrow the authored evidence at this boundary,
// rejecting unsupported values instead of casting the catalogue to its public type.
type AuthoredNoise = Omit<HotWaterNoise, "metric"> & { metric: string };
type AuthoredProduct = Omit<ProductGuideOption, "hotWaterPerformance"> & {
  hotWaterPerformance?: { noise: AuthoredNoise | null; recovery: HotWaterRecovery | null; recoveryTimeEstimate?: HotWaterRecoveryTimeEstimate };
};
function readNoise(noise: AuthoredNoise | null): HotWaterNoise | null {
  if (!noise) return null;
  const { metric, ...figure } = noise;
  if (metric !== "sound-pressure" && metric !== "sound-power" && metric !== "not-stated") throw new Error("Unsupported heat-pump noise measurement");
  return { ...figure, metric };
}
function readOptions(options: AuthoredProduct[]): ProductGuideOption[] {
  return options.map(({ hotWaterPerformance, ...product }) => ({
    ...product,
    ...(hotWaterPerformance ? { hotWaterPerformance: { ...hotWaterPerformance, noise: readNoise(hotWaterPerformance.noise) } } : {}),
  }));
}
export const PRODUCT_GUIDE_REVIEW_DATE = "2026-12-30";
export const PRODUCT_GUIDE_CATEGORIES: ProductGuideCategory[] = [
  {
    slug: "solar", title: "Solar panels",
    heading: "Compare solar panels in Australia",
    description: "Compare solar panel efficiency and parts warranties side by side. Search by brand or model and check the published specs behind each rating.",
    guide: { path: "/guides/solar", label: "How to compare rooftop solar quotes" },
    comparePath: "/compare",
    comparisonNote: "The bars compare published panel figures. Actual electricity generated depends on your roof, location and installation.",
    options: readOptions(solar),
  },
  {
    slug: "inverters", title: "Solar inverters",
    heading: "Compare solar inverters",
    description: "Compare solar inverter models by peak efficiency and parts warranty. Check the technical specs and sources for the exact model on your quote.",
    guide: { path: "/guides/solar", label: "How to plan a rooftop solar system" },
    comparePath: "/compare",
    comparisonNote: "The bars show peak solar-to-grid efficiency. Check Specs for the measurements behind each figure.",
    options: readOptions(inverters),
  },
  {
    slug: "batteries", title: "Home batteries",
    heading: "Compare home solar batteries",
    description: "Compare home batteries by usable storage in kWh and parts warranty. Check the model and module count against your quote.",
    guide: { path: "/guides/batteries", label: "How to compare battery storage and backup" },
    comparePath: "/compare",
    comparisonNote: "kWh is the amount stored. kW is how much appliance power the system can deliver at once. Backup needs the right equipment and wiring.",
    options: readOptions(batteries),
  },
  {
    slug: "hot-water", title: "Heat-pump hot water",
    heading: "Compare heat pump hot water systems",
    description: "Compare heat pump hot water systems by tank size, noise, reheating speed and parts warranty. Check model rebates using your postcode and current system.",
    guide: { path: "/guides/hot-water", label: "How to choose a hot water system" },
    comparePath: "/gas-compare",
    comparisonNote: "Tap to sort by tank size, warranty, noise or reheating speed. Reheating calculations use the same 45°C rise in water temperature. Colder air can slow heating. Check rebates for your home below.",
    options: readOptions(hotWater),
  },
  {
    slug: "air-conditioning", title: "Air conditioners",
    heading: "Compare split system air conditioners",
    description: "Compare split system air conditioners by heating efficiency and parts warranty. Check model rebates using your postcode and existing heating system.",
    guide: { path: "/guides/heating", label: "How to plan heating and cooling" },
    comparePath: "/gas-compare",
    comparisonNote: "Compare indoor and outdoor units of a similar size. The efficiency bars use heating stars for the mixed climate zone.",
    options: readOptions(airConditioning),
  },
  {
    slug: "multi-split", title: "Multi-room air conditioners",
    heading: "Compare multi-split air conditioners",
    description: "Compare multi-split air conditioners for several rooms by cooling capacity and parts warranty. Check the outdoor unit model against your quote.",
    guide: { path: "/guides/heating", label: "How to plan heating and cooling across rooms" },
    comparePath: "/gas-compare",
    comparisonNote: "One outdoor unit serves several indoor units. Room sizes and the chosen combination affect cost and performance.",
    options: readOptions(multiSplit),
  },
  {
    slug: "ev-chargers", title: "EV chargers",
    heading: "Compare home EV chargers",
    description: "Compare home EV chargers by AC charging power and parts warranty. Check the specs for each model against your car and home electricity supply.",
    guide: { path: "/guides/ev-charging", label: "How to choose a home charging setup" },
    comparePath: "/compare",
    comparisonNote: "Your car and home supply set the actual charging speed. A 22 kW charger needs three-phase power and a compatible car to deliver its full speed. Solar charging can require extra meters or controls.",
    options: readOptions(evChargers),
  },
];
export function findProductGuideCategory(slug: string): ProductGuideCategory | undefined {
  return PRODUCT_GUIDE_CATEGORIES.find(category => category.slug === slug);
}
