import assert from "node:assert/strict";
import test from "node:test";
import {
  CREDITEX_CALCULATION_COVERAGE,
  CREDITEX_CALCULATION_COVERAGE_CONTRACT,
  CREDITEX_CALCULATION_COVERAGE_SUMMARY,
} from "../src/lib/creditex-calculation-coverage.ts";
import {
  GOVERNMENT_ACTIVITY_TEMPLATES,
  GOVERNMENT_PROGRAM_TEMPLATES,
} from "../src/lib/australian-government-program-catalogue.ts";
import {
  CREDITEX_LOCAL_PROGRAM_DEFINITIONS,
} from "../src/lib/creditex-local-program-catalogue.ts";

test("coverage accounts deterministically for all programs and activities", () => {
  assert.equal(
    CREDITEX_CALCULATION_COVERAGE_CONTRACT,
    "creditex-calculation-coverage/v1",
  );
  assert.equal(GOVERNMENT_PROGRAM_TEMPLATES.length, 35);
  assert.equal(GOVERNMENT_ACTIVITY_TEMPLATES.length, 217);
  assert.equal(CREDITEX_CALCULATION_COVERAGE.length, 217);
  assert.equal(
    new Set(
      CREDITEX_CALCULATION_COVERAGE.map(
        (row) => row.activityTemplateId,
      ),
    ).size,
    217,
  );
  assert.equal(CREDITEX_CALCULATION_COVERAGE_SUMMARY.programs, 35);
  assert.equal(CREDITEX_CALCULATION_COVERAGE_SUMMARY.activities, 217);
  assert.equal(
    CREDITEX_CALCULATION_COVERAGE_SUMMARY.coverageSha256,
    "sha256:1924cf56f8c036162a1b21f5919109ed03cbd87af167c76ce1bd3b9688eae53e",
  );
});

test("only current NSW PDRS activities reference the October 2026 rule", () => {
  const pdrs = CREDITEX_CALCULATION_COVERAGE.filter(
    (row) => row.programCode === "NSW-PDRS",
  );
  const current = pdrs.filter((row) => row.catalogueState === "current");
  assert.equal(current.length, 9);
  assert.deepEqual(
    pdrs.filter((row) => row.catalogueState !== "current").map(
      (row) => [row.registryActivityCode, row.calculationState, row.estimateExecutable, row.sourceEffectiveFrom],
    ),
    [
      ["V2G1", "activity_not_commenced", false, ""],
      ["WH1", "activity_closed", false, ""],
    ],
  );
  for (const row of current) {
    assert.equal(row.sourceEffectiveFrom, "2026-10-12", row.activityTemplateId);
    assert.equal(row.sourceVersion, "Peak Demand Reduction Scheme Rule of 2022 effective 12 October 2026");
    assert.equal(
      row.officialSourceUrl,
      "https://www.energysustainabilityschemes.nsw.gov.au/sites/default/files/documents/2026-10/Peak-Demand-Reduction-Scheme-Rule-of-2022-12-October-2026.pdf",
    );
  }
});

test("source-complete SRES, local, VEU and NSW formulas are executable", () => {
  const executable = CREDITEX_CALCULATION_COVERAGE.filter(
    (row) => row.estimateExecutable,
  );
  assert.equal(executable.length, 56);
  assert.equal(CREDITEX_CALCULATION_COVERAGE_SUMMARY.estimateExecutable, 56);
  assert.equal(
    CREDITEX_CALCULATION_COVERAGE_SUMMARY.blockedOrNonExecutable,
    161,
  );
  const localProgramCodes = new Set(
    CREDITEX_LOCAL_PROGRAM_DEFINITIONS.map((program) => program.programCode),
  );
  assert.equal(executable.filter((row) => row.programCode === "SRES").length, 2);
  assert.equal(
    executable.filter((row) => localProgramCodes.has(row.programCode)).length,
    20,
  );
  assert.equal(executable.filter((row) => row.programCode === "VEU").length, 27);
  assert.equal(
    executable.filter((row) => row.programCode === "NSW-ESS").length,
    3,
  );
  assert.equal(
    executable.filter((row) => row.programCode === "NSW-PDRS").length,
    4,
  );
  assert.ok(
    executable.every(
      (row) =>
        ["estimate_available", "partial_estimate_available"].includes(
          row.calculationState,
        )
        && row.calculationPathway === "deterministic_local_estimate"
        && row.officialReconciliationRequired,
    ),
  );
});

test("coverage never enables certificate action for any activity", () => {
  assert.equal(
    CREDITEX_CALCULATION_COVERAGE_SUMMARY.certificateActionsEnabled,
    0,
  );
  assert.ok(
    CREDITEX_CALCULATION_COVERAGE.every(
      (row) => row.certificateActionEnabled === false,
    ),
  );
  assert.deepEqual(
    CREDITEX_CALCULATION_COVERAGE_SUMMARY.stateCounts,
    [
      { state: "activity_closed", count: 9 },
      { state: "activity_not_commenced", count: 5 },
      { state: "estimate_available", count: 50 },
      { state: "governed_formula_required", count: 92 },
      { state: "not_applicable", count: 27 },
      { state: "official_registry_required", count: 26 },
      { state: "partial_estimate_available", count: 6 },
      { state: "project_method_required", count: 2 },
    ],
  );
});
