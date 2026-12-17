// A dwelling has one assessment result per check. Equipment and evidence are
// numbered within that result so adding a unit never duplicates the finding.
const appliances = new Map([
  ["cooktop_function", "Cooktop"],
  ["hot_water_2027_readiness", "Hot water system"],
  ["heating_2027_readiness", "Heater"],
  ["cooling_2027_readiness", "Air conditioner"],
]);
const attributes = { modelIdentified: "Model number identifiable", applianceModel: "Model number", applianceLocation: "Location", reverseCycle: "Reverse-cycle air conditioner" };
const applianceKey = /^(modelIdentified|applianceModel|applianceLocation|reverseCycle)([1-9]|1\d|20)$/;
const repeatable = (key) => key === "heating_2027_readiness" || key === "cooling_2027_readiness";
const title = (key, index) => appliances.get(key) + (repeatable(key) ? " " + index : "");
const unitCount = (response) => Math.max(1, ...Object.keys(response).map((key) => Number(applianceKey.exec(key)?.[2] || 0)));
const sharedPlant = (key, response) => key === "hot_water_2027_readiness" && response.hotWaterSupplyType === "Shared building system";

export function rentalApplianceLabel(key, checkKey) {
  const match = applianceKey.exec(key);
  return match && appliances.has(checkKey) ? title(checkKey, match[2]) + " / " + attributes[match[1]] : "";
}

export function rentalApplianceAnswers(checkKey, source) {
  /** @type {Record<string, string>} */
  const result = {};
  for (const [key, value] of Object.entries(source)) {
    if (!/^(modelIdentified|applianceModel|applianceLocation|reverseCycle)\d/.test(key)) continue;
    const match = applianceKey.exec(key);
    if (!match || !appliances.has(checkKey) || typeof value !== "string"
      || !repeatable(checkKey) && (match[2] !== "1" || ["applianceLocation", "reverseCycle"].includes(match[1]))) {
      throw new Error("RENTAL_OBSERVATION_RESPONSE_INVALID");
    }
    const answer = value.trim();
    if (!answer) continue;
    if (answer.length > 120
      || match[1] === "modelIdentified" && !(match[2] === "1" ? ["Yes", "No", "Not present"] : ["Yes", "No"]).includes(answer)
      || match[1] === "reverseCycle" && !["Yes", "No", "Unknown"].includes(answer)) {
      throw new Error("RENTAL_OBSERVATION_RESPONSE_INVALID");
    }
    result[key] = answer;
  }
  return result;
}

export function rentalApplianceInactive(key, checkKey, outcome, response) {
  const match = applianceKey.exec(key);
  if (!match) return false;
  return ["not_applicable", "not_accessible"].includes(outcome) || sharedPlant(checkKey, response)
    || response.modelIdentified1 === "Not present" && key !== "modelIdentified1"
    || match[1] === "applianceModel" && response["modelIdentified" + match[2]] !== "Yes";
}

export function rentalApplianceChange(response, key, value) {
  const next = { ...response, [key]: value };
  const match = applianceKey.exec(key);
  if (match?.[1] === "modelIdentified" && value !== "Yes") delete next["applianceModel" + match[2]];
  if (key === "modelIdentified1" && value === "Not present") {
    delete next.reverseCycle1;
    delete next.applianceLocation1;
  }
  return next;
}

export function removeLastRentalAppliance(response) {
  const last = unitCount(response);
  const next = { ...response };
  if (last > 1) for (const key of Object.keys(attributes)) delete next[key + last];
  return next;
}

/**
 * @param {string} key
 * @param {number} version
 * @param {string} outcome
 * @param {Record<string, unknown>} response
 */
export function rentalApplianceCapture(key, version, outcome, response) {
  const units = [], photos = [], blockers = [];
  const multiple = repeatable(key);
  const active = version >= 5 && appliances.has(key) && !!outcome
    && !["not_assessed", "not_accessible", "not_applicable"].includes(outcome) && !sharedPlant(key, response);
  const count = active ? unitCount(response) : 0;
  const absent = response.modelIdentified1 === "Not present";
  const inspected = outcome === "meets" || outcome === "does_not_meet";
  if (active && absent && outcome === "meets") blockers.push("An absent appliance cannot meet this check. Review the assessment result.");
  if (active && multiple && response.applianceType && response.applianceType !== "Unknown"
    && ["No heater", "No fixed cooling"].includes(String(response.applianceType)) !== absent) {
    blockers.push("Review the appliance type and whether the appliance is present.");
  }
  if (active && absent && count > 1) blockers.push("Remove additional appliances before recording that none are present.");
  for (let i = 1; i <= count; i++) {
    const name = title(key, i);
    const status = "modelIdentified" + i, model = "applianceModel" + i, location = "applianceLocation" + i, rcac = "reverseCycle" + i;
    const identified = response[status] === "Yes";
    const statuses = i === 1 && count === 1 ? ["Yes", "No", "Not present"] : ["Yes", "No"];
    if (!statuses.includes(String(response[status]))) blockers.push(name + ": can the existing model number be identified?");
    const present = response[status] === "Yes" || response[status] === "No";
    const labelPhoto = name + " / Clear photo of the model number on the appliance label";
    if (identified) {
      photos.push(labelPhoto);
      if (!String(response[model] || "").trim()) blockers.push(name + ": enter the model number from the label.");
    }
    if (multiple && present) {
      if (count > 1 && !String(response[location] || "").trim()) blockers.push(name + ": record the room or location.");
      if (!["Yes", "No", "Unknown"].includes(String(response[rcac]))) blockers.push(name + ": record whether this is a reverse-cycle air conditioner.");
      if (response[rcac] === "Yes" && inspected) {
        photos.push(name + " / Clear photo of the outside unit", name + " / Clear photo of the inside unit");
      }
    }
    units.push({ name, status, statuses, model, location, rcac, present, identified, labelPhoto });
  }
  if (active && inspected && key === "cooktop_function") {
    if (!absent) photos.push("Cooktop / Clear photo of the cooktop and burners");
    photos.push("Kitchen / Wide shot showing the cooktop area and possible isolator locations");
  }
  if (active && outcome === "meets" && key === "cooling_2027_readiness" && !absent) {
    photos.push("Air conditioner 1 / Controller switched on or operating indicator");
  }
  return { units, photos, blockers, multiple, canAdd: multiple && count > 0 && count < 20 && !absent,
    absent: active && absent };
}
