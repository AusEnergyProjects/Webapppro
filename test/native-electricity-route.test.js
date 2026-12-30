/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const page = fs.readFileSync(path.resolve(__dirname, "../src/app/compare/page.tsx"), "utf8");
const previewPage = fs.readFileSync(path.resolve(__dirname, "../src/app/compare/electricity-next/page.tsx"), "utf8");
const rollbackRoute = fs.readFileSync(path.resolve(__dirname, "../src/app/compare/electricity-legacy/route.ts"), "utf8");
const legacyComparator = fs.readFileSync(path.resolve(__dirname, "../public/electricity-comparator.html"), "utf8");
const component = fs.readFileSync(path.resolve(__dirname, "../src/components/electricity/NativeElectricityComparator.tsx"), "utf8");
const chart = fs.readFileSync(path.resolve(__dirname, "../src/components/electricity/Nem12UsageChart.tsx"), "utf8");
const styles = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf8");

test("native electricity is primary with noindex regression and rollback routes", () => {
  assert.match(page, /Compare electricity plans/);
  assert.match(page, /<NativeElectricityComparator \/>/);
  assert.match(previewPage, /robots: \{ index: false, follow: false \}/);
  assert.match(previewPage, /<NativeElectricityComparator preview \/>/);
  assert.match(rollbackRoute, /new URL\("\/electricity-comparator", request\.url\)/);
  assert.match(rollbackRoute, /X-Robots-Tag/);
  assert.doesNotMatch(rollbackRoute, /node:fs|readFile|process\.cwd/);
  assert.match(legacyComparator, /<meta name="robots" content="noindex,nofollow">/);
});

test("native results use the same-origin plan route and strict typed estimator", () => {
  assert.match(component, /fetch\(`\/api\/electricity-plans\?postcode=/);
  assert.match(component, /estimateNativePlan\(plan/);
  assert.match(component, /parseNem12\(await file\.text\(\)\)/);
  assert.match(component, /const usingMeter = usageEvidence === "meter" && meter;/);
  assert.match(component, /allocateNem12Registers\(usingMeter\.registers, registerRoles\)/);
  assert.match(component, /const annualUsageNumber = usingMeter \? usageOverride\?\.value \|\| automaticMeterAnnualKwh : manualAnnualised\.ok/);
  assert.match(component, /Confirm whether every meter register is general usage or controlled load/);
  assert.match(component, /demandReady,/);
  assert.match(component, /Supported demand plans use peaks measured in the uploaded general-usage register/);
  assert.match(component, /simulateSolar\(pricingContext\.profile/);
  assert.match(component, /simulateBattery\(solar\.importProfile/);
  assert.match(component, /annualExportKwh: annualExport/);
  assert.match(component, /Solar, battery, EV and controlled-load eligibility/);
  assert.match(component, /Open calculation audit/);
  assert.match(component, /See how this was calculated/);
  assert.match(component, /role="dialog" aria-modal="true"/);
  assert.match(component, /event\.key === "Escape"/);
  assert.match(component, /auditReturnRef\.current\?\.focus\(\)/);
  assert.match(component, /Reconciled exactly to the ranked plan total/);
});

test("native input flow preserves location, privacy and reasoned override parity", () => {
  assert.match(component, /distributorFromNmi\(nmi\)/);
  assert.match(component, /customerType=\$\{encodeURIComponent\(customerType\)\}/);
  assert.match(component, /The full NMI stays in this browser/);
  assert.match(component, /onDrop=\{handleMeterDrop\}/);
  assert.match(component, /Drag your NEM12 meter-data CSV here/);
  assert.match(component, /Step-by-step: find your NMI and download meter data/);
  assert.match(component, /reason\.length < 5/);
  assert.match(component, /scaleNem12AnnualAllocation\(meterAllocation, totalKwh\)/);
  assert.match(component, /The measured interval proportions were retained and scaled/);
});

test("edited electricity inputs cannot publish stale plan costs after an in-flight request", () => {
  assert.match(component, /const comparisonInputKey = useMemo\(\(\) => JSON\.stringify\(\{/);
  assert.match(component, /postcode: postcode\.trim\(\)[\s\S]*nmi: cleanNmi\(nmi\)[\s\S]*customerType,[\s\S]*usageEvidence,[\s\S]*manualUsageKwh: manualUsageKwh\.trim\(\)/);
  assert.match(component, /meterRevision,[\s\S]*registerRoles: Object\.entries\(registerRoles\)\.sort/);
  assert.match(component, /setupMode,[\s\S]*solarKw: solarKw\.trim\(\)[\s\S]*batteryKwh: batteryKwh\.trim\(\)[\s\S]*hasEv,[\s\S]*assumeConditional,[\s\S]*distributor/);
  assert.match(component, /setMeterRevision\(\(current\) => current \+ 1\);[\s\S]*setUsageEvidence\("meter"\)/);
  assert.match(component, /function removeMeterData\(\) \{[\s\S]*setMeterRevision\(\(current\) => current \+ 1\);[\s\S]*setMeter\(null\)/);
  assert.match(component, /const requestedInputKey = comparisonInputKey;/);
  assert.match(component, /useLayoutEffect\(\(\) => \{\s*comparisonInputKeyRef\.current = comparisonInputKey;\s*\}, \[comparisonInputKey\]\);/);
  const responseRead = component.indexOf("const data = await response.json()");
  const staleGuard = component.indexOf("comparisonInputKeyRef.current !== requestedInputKey");
  const publishBundle = component.indexOf("setBundle(data)");
  assert.ok(responseRead > 0 && staleGuard > responseRead && publishBundle > staleGuard);
  assert.match(component, /Your answers changed while plans were being checked\. Compare again to use the latest answers\./);
});

test("native usage prioritises meter evidence and keeps the dated bill fallback optional", () => {
  assert.match(component, /Use your smart-meter data/);
  assert.match(component, /title: "An electricity bill"/);
  assert.match(component, /One recent bill/);
  assert.match(component, /Annual total/);
  assert.match(component, /annualiseElectricityUsage/);
  assert.match(component, /data-date-range-group="electricity-bill-period"/);
  assert.match(component, /Seasonally adjusted from bill/);
  assert.match(component, /AEMO_NSLP_REFERENCE_VERSION/);
  assert.match(component, /When do you usually use the most power/);
  assert.match(component, /Current solar and battery setup/);
  assert.match(component, /native-assumption-card/);
  assert.doesNotMatch(component, /useState\("5000"\)/);
  assert.doesNotMatch(component, /<Field label="Usage pattern"><select/);
});

test("native meter help provides plain-language steps and official distributor links", () => {
  assert.match(component, /Your NMI and meter data are different/);
  assert.doesNotMatch(component, /href="#meter-data-help"/);
  for (const step of [1, 2]) {
    const content = component.split(`{activeStep === ${step} && <>`)[1].split("</StepCard>")[0];
    assert.match(content, /\{meterHelp\}/);
  }
  assert.match(component, /Step-by-step: find your NMI and download meter data/);
  assert.match(component, /Object\.entries\(DISTRIBUTOR_INFO\)/);
  assert.match(component, /Open official meter-data page/);
  assert.match(component, /The downloaded file is read locally/);
  assert.match(component, /Enter your NMI to identify the distributor/);
  assert.match(component, /Likely electricity distributor/);
  assert.match(styles, /counter-increment: meter-step/);
  assert.match(styles, /content: counter\(meter-step\)/);
  assert.doesNotMatch(component, /id="meter-data-help" open/);
});

test("native plan actions stay grouped and resident-facing audits hide internal evidence clutter", () => {
  assert.match(component, /className="plan-actions"/);
  assert.match(component, /plan\.link \|\| plan\.retailerUrl/);
  assert.doesNotMatch(component, /plan\.link \|\| plan\.base/);
  assert.match(component, /Plan dates and eligibility/);
  assert.doesNotMatch(component, /<b>Plan tariff evidence<\/b>/);
  assert.doesNotMatch(component, /<b>Calculation versions<\/b>/);
  assert.doesNotMatch(component, /<b>Market source evidence<\/b>/);
  assert.doesNotMatch(component, /<b>Not included<\/b>/);
});

test("upgrade scenarios distinguish editable quotes from model assumptions", () => {
  assert.match(component, /Have a quote\? Enter the total you would pay/);
  assert.doesNotMatch(component, /Annual solar yield|Battery round-trip efficiency|native-scenario-assumptions|native-quote-editor/);
  assert.match(component, /const batteryEfficiency = BATTERY_ROUND_TRIP_EFFICIENCY/);
  assert.match(component, /estimated time for bill savings to cover the price/);
  assert.match(component, /These are estimates, not a site assessment or an installer quote/);
  assert.match(component, /SunSPOT/);
  assert.doesNotMatch(component, /native-direct-trade-link|createDirectTradeHandoffUrl|Build a Direct Trade/);
  assert.match(component, /Enquire about solar \+ storage/);
  assert.match(component, /initialNotes=/);
  assert.match(component, /QuickUpgradeEnquiryDialog/);
  assert.match(component, /initialServices=\{enquiryServicesForScenario\(enquiryScenario\)\}/);
  assert.match(component, /if \(scenario\.label === "Solar only"\) return \["solar"\]/);
  assert.match(component, /if \(scenario\.label === "Solar \+ battery"\) return \["solar", "battery"\]/);
  assert.doesNotMatch(component, /NativeUpgradeDialog/);
  assert.doesNotMatch(component, /\/account\/projects\/new/);
  assert.match(styles, /\.native-scenario \.native-enquiry-button \{[^}]*min-height: 52px;[^}]*width: 100%;/);
});

test("meter chart uses a vivid lightweight interactive SVG", () => {
  assert.match(chart, /linearGradient id="weekday-area"/);
  assert.match(chart, /linearGradient id="weekend-area"/);
  assert.match(chart, /onPointerMove=\{selectPointerBin\}/);
  assert.match(chart, /onKeyDown=\{selectKeyboardBin\}/);
  assert.match(chart, /ArrowLeft/);
  assert.match(chart, /ArrowRight/);
  assert.match(chart, /Move or touch across the chart/);
  assert.match(styles, /\.nem12-chart-line\.weekday/);
  assert.match(styles, /#25f4d2/);
  assert.match(styles, /#ffd84d/);
  assert.doesNotMatch(chart, /chart\.js|recharts|d3/);
});
