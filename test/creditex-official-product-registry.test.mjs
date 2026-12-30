import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  CREDITEX_OFFICIAL_PRODUCT_BACKGROUND_TIMEOUT_REASON,
  CreditexOfficialProductError,
} from "../src/lib/creditex-official-product-registry.ts";
import {
  CREDITEX_AUTOMATIC_STREAMING_REFRESH_RECORD_BUDGET,
  ensureAutomaticOfficialProductRegistryCurrent,
  canReviewGemsCounts,
  hasPendingCreditexOfficialProductRefresh,
  loadOfficialProductRegistryStatus,
  searchOfficialProducts,
  syncOfficialProductRegistry,
  validateOfficialProductSelections,
  verifyCreditexControlledProductPermissionArtifact,
} from "../src/lib/creditex-official-product-registry-server.ts";
import {
  CREDITEX_AUTOMATIC_PRODUCT_REGISTRIES,
  CREDITEX_CER_CEC_PRODUCT_REGISTRY,
  CREDITEX_CONTROLLED_MANUAL_PRODUCT_REGISTRIES,
  CREDITEX_GEMS_PRODUCT_REGISTRY,
  CREDITEX_VEU_PRODUCT_REGISTRY,
} from "../src/lib/creditex-official-product-registry-definitions.ts";
import {
  CREDITEX_OFFICIAL_PRODUCT_REGISTRY_SCHEMA_GUARDS,
} from "../src/lib/creditex-product-registry-schema-guards.ts";
import {
  CREDITEX_VEU_DURABLE_ACQUISITION_MAX_CURRENT_SCALE_QUANTA,
} from "../src/lib/creditex-veu-product-sources.ts";
import { parseOfficialProductSource } from "../src/lib/creditex-official-product-parsers.ts";
import { ARCHIVED_GEMS_PRODUCT_SOURCES, GEMS_PRODUCT_SOURCES } from "../src/lib/creditex-official-product-sources.ts";
import { CREDITEX_TESSA_PRODUCT_MINIMUM_RECORDS } from "../src/lib/creditex-tessa-product-parser.ts";
import { creditexAutomaticProductRegistryStreamingBudget } from "../src/lib/creditex-product-registry-maintenance.ts";

const sresMigration = fs.readFileSync(
  new URL(
    "../drizzle/0124_creditex_sres_product_registry.sql",
    import.meta.url,
  ),
  "utf8",
);

const officialMigration = fs.readFileSync(
  new URL(
    "../drizzle/0125_creditex_official_product_registry.sql",
    import.meta.url,
  ),
  "utf8",
);
const refreshQueueMigration = fs.readFileSync(
  new URL(
    "../drizzle/0148_creditex_official_product_refresh_requests.sql",
    import.meta.url,
  ),
  "utf8",
);
const streamStagingMigration = fs.readFileSync(
  new URL(
    "../drizzle/0149_creditex_official_product_stream_staging.sql",
    import.meta.url,
  ),
  "utf8",
);
const refreshProgressMigration = fs.readFileSync(
  new URL(
    "../drizzle/0150_creditex_official_product_refresh_progress.sql",
    import.meta.url,
  ),
  "utf8",
);
const sourceAcquisitionMigration = fs.readFileSync(
  new URL(
    "../drizzle/0151_creditex_official_product_source_acquisition.sql",
    import.meta.url,
  ),
  "utf8",
);

class TestD1Statement {
  constructor(database, sql, values = [], onBind = () => undefined) {
    this.database = database;
    this.sql = sql;
    this.values = values;
    this.onBind = onBind;
  }

  bind(...values) {
    this.onBind(this.sql, values);
    return new TestD1Statement(this.database, this.sql, values, this.onBind);
  }

  async first() {
    return this.database.prepare(this.sql).get(...this.values) || null;
  }

  async all() {
    return { results: this.database.prepare(this.sql).all(...this.values) };
  }

  runSync() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }

  async run() {
    return this.runSync();
  }
}

function testD1(
  database,
  { onBind = () => undefined, onBatch = () => undefined } = {},
) {
  return {
    prepare(sql) {
      return new TestD1Statement(database, sql, [], onBind);
    },
    async batch(statements) {
      onBatch(statements);
      database.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.runSync());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function memoryArtifactStore() {
  const objects = new Map();
  return {
    objects,
    async head(key) {
      const value = objects.get(key);
      return value
        ? { size: value.bytes.byteLength, customMetadata: value.customMetadata }
        : null;
    },
    async get(key) {
      const value = objects.get(key);
      return value
        ? {
            async arrayBuffer() {
              return Uint8Array.from(value.bytes).buffer;
            },
          }
        : null;
    },
    async put(key, value, options) {
      objects.set(key, {
        bytes: Uint8Array.from(value),
        customMetadata: { ...options.customMetadata },
      });
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

async function retainControlledPermissionArtifact(
  store,
  {
    organisationId = "creditex-org",
    artifactId = "permission-artifact-42",
    objectKey = `creditex/official-sources/${artifactId}.json`,
  } = {},
) {
  const bytes = new TextEncoder().encode(JSON.stringify({
    organisationId,
    permission: "approved source reuse",
  }));
  const sha256 = await crypto.subtle.digest("SHA-256", bytes).then((digest) => (
    [...new Uint8Array(digest)]
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("")
  ));
  const permission = {
    organisationId,
    artifactId,
    sha256,
    objectKey,
    sizeBytes: bytes.byteLength,
  };
  await store.put(objectKey, bytes, {
    httpMetadata: { contentType: "application/json" },
    customMetadata: {
      organisationId,
      artifactId,
      sha256,
      custodyState: "pending_review",
    },
  });
  return permission;
}

function fileArtifactStore() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "creditex-veu-r2-"));
  const objects = new Map();
  let nextObject = 0;
  return {
    directory,
    objects,
    async head(key) {
      const value = objects.get(key);
      return value
        ? {
            size: fs.statSync(value.path).size,
            customMetadata: value.customMetadata,
          }
        : null;
    },
    async get(key) {
      const value = objects.get(key);
      return value
        ? {
            async arrayBuffer() {
              const bytes = fs.readFileSync(value.path);
              return bytes.buffer.slice(
                bytes.byteOffset,
                bytes.byteOffset + bytes.byteLength,
              );
            },
          }
        : null;
    },
    async put(key, value, options) {
      const objectPath = path.join(directory, String(nextObject));
      nextObject += 1;
      fs.writeFileSync(objectPath, value);
      objects.set(key, {
        path: objectPath,
        customMetadata: { ...options.customMetadata },
      });
    },
    async delete(key) {
      const value = objects.get(key);
      if (value && fs.existsSync(value.path)) fs.unlinkSync(value.path);
      objects.delete(key);
    },
  };
}

function fixture(options = {}) {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec(sresMigration);
  database.exec(officialMigration);
  database.exec(refreshQueueMigration);
  database.exec(streamStagingMigration);
  database.exec(refreshProgressMigration);
  database.exec(sourceAcquisitionMigration);
  for (const guard of CREDITEX_OFFICIAL_PRODUCT_REGISTRY_SCHEMA_GUARDS) {
    database.exec(guard.sql);
  }
  return {
    database,
    d1: testD1(database, options),
    artifactStore: memoryArtifactStore(),
  };
}

const rows = {
  "fixture-pv": [
    {
      sourceKey: "fixture-pv",
      sourceRecordKey: "PV-001|Maker|Panel 400",
      productKind: "pv_module",
      manufacturer: "Maker Pty Ltd",
      brand: "Bright Panel",
      model: "Panel 400",
      series: "P Series",
      registrationNumber: "",
      certificateNumber: "PV-001",
      approvalStatus: "approved",
      eligibleFrom: "2025-01-01",
      eligibleTo: "2030-12-31",
      availableInAustralia: true,
      attributes: { watts: 400, bifacial: false },
    },
    {
      sourceKey: "fixture-pv",
      sourceRecordKey: "PV-002|Maker|Panel 500",
      productKind: "pv_module",
      manufacturer: "Maker Pty Ltd",
      brand: "Bright Panel",
      model: "Panel 500",
      series: "P Series",
      registrationNumber: "",
      certificateNumber: "PV-002",
      approvalStatus: "expired",
      eligibleFrom: "2020-01-01",
      eligibleTo: "2025-12-31",
      availableInAustralia: true,
      attributes: { watts: 500, bifacial: true },
    },
  ],
  "fixture-inverter": [
    {
      sourceKey: "fixture-inverter",
      sourceRecordKey: "INV-001|Maker|INV5",
      productKind: "inverter",
      manufacturer: "Maker Pty Ltd",
      brand: "Bright Inverter",
      model: "INV5",
      series: "I Series",
      registrationNumber: "",
      certificateNumber: "INV-001",
      approvalStatus: "approved",
      eligibleFrom: "2025-01-01",
      eligibleTo: "2030-12-31",
      availableInAustralia: true,
      attributes: { ratedAcOutputKw: 5, phases: 1 },
    },
    {
      sourceKey: "fixture-inverter",
      sourceRecordKey: "INV-002|Maker|INV10",
      productKind: "inverter",
      manufacturer: "Maker Pty Ltd",
      brand: "Bright Inverter",
      model: "INV10",
      series: "I Series",
      registrationNumber: "",
      certificateNumber: "INV-002",
      approvalStatus: "approved",
      eligibleFrom: "2025-01-01",
      eligibleTo: "2030-12-31",
      availableInAustralia: true,
      attributes: { ratedAcOutputKw: 10, phases: 3 },
    },
  ],
  "fixture-gems-ac": [
    {
      sourceKey: "fixture-gems-ac",
      sourceRecordKey: "AC-001|Current",
      productKind: "air_conditioner",
      manufacturer: "",
      brand: "Current Air",
      model: "AC-001",
      series: "",
      registrationNumber: "GEMS-AC-001",
      certificateNumber: "",
      approvalStatus: "approved",
      eligibleFrom: "2025-01-01",
      eligibleTo: "2030-12-31",
      availableInAustralia: true,
      attributes: { ratedCoolingCapacityKw: 5 },
    },
    {
      sourceKey: "fixture-gems-ac",
      sourceRecordKey: "AC-002|Superseded",
      productKind: "air_conditioner",
      manufacturer: "",
      brand: "Old Air",
      model: "AC-002",
      series: "",
      registrationNumber: "GEMS-AC-002",
      certificateNumber: "",
      approvalStatus: "superseded",
      eligibleFrom: "2025-01-01",
      eligibleTo: "2030-12-31",
      availableInAustralia: true,
      attributes: { ratedCoolingCapacityKw: 6 },
    },
    {
      sourceKey: "fixture-gems-ac",
      sourceRecordKey: "AC-003|Pending",
      productKind: "air_conditioner",
      manufacturer: "",
      brand: "Pending Air",
      model: "AC-003",
      series: "",
      registrationNumber: "GEMS-AC-003",
      certificateNumber: "",
      approvalStatus: "pending_review",
      eligibleFrom: "2025-01-01",
      eligibleTo: "2030-12-31",
      availableInAustralia: true,
      attributes: { ratedCoolingCapacityKw: 7 },
    },
  ],
};

function source(sourceKey, productKind, registryCode = "cer-cec-products") {
  return {
    registryCode,
    sourceKey,
    productKind,
    url: `https://example.test/${sourceKey}`,
    minimumRecords: 2,
    maximumBytes: 100_000,
    expectedContentTypes: ["application/json"],
    accept: "application/json",
    licence: "fixture official licence",
    productionMode: "automatic",
    parse(bytes) {
      return JSON.parse(new TextDecoder().decode(bytes));
    },
  };
}

const definition = {
  registryCode: "cer-cec-products",
  title: "Fixture official CEC products",
  sources: [
    source("fixture-pv", "pv_module"),
    source("fixture-inverter", "inverter"),
  ],
};

const gemsDefinition = {
  registryCode: "gems-products",
  title: "Fixture official GEMS products",
  sources: [source("fixture-gems-ac", "air_conditioner", "gems-products")],
};

test("generic registry uses Worker-compatible no-store source requests", async () => {
  const { d1, artifactStore } = fixture();
  const requests = [];
  const fixtureFetch = fetchFixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: async (input, init) => {
      requests.push({ input: String(input), init });
      return fixtureFetch(input, init);
    },
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  assert.equal(requests.length, definition.sources.length);
  for (const [index, request] of requests.entries()) {
    assert.equal(request.input, definition.sources[index].url);
    assert.equal(request.init.cache, "no-store");
    assert.equal(request.init.method, undefined);
    assert.equal(request.init.redirect, "manual");
    assert.equal(
      new Headers(request.init.headers).get("accept"),
      definition.sources[index].accept,
    );
    assert.equal(
      new Headers(request.init.headers).has("user-agent"),
      false,
    );
  }
});

test("generic registry rejects official source redirects without following them", async () => {
  const { d1, artifactStore } = fixture();

  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: async () => new Response(null, {
        status: 307,
        headers: { location: "https://untrusted.example/products.json" },
      }),
      artifactStore,
      now: new Date("2026-08-08T00:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_UNAVAILABLE"),
  );
});

test("registry first-seen dating never invents eligibility for an ineligible official row", async () => {
  const { database, d1, artifactStore } = fixture();
  const record = (sourceRecordKey, approvalStatus) => ({
    sourceKey: "fixture-tessa-water-heaters",
    sourceRecordKey,
    productKind: "nsw_heat_pump_water_heater",
    manufacturer: "Exact Supplier",
    brand: "Exact Brand",
    model: sourceRecordKey,
    series: "Water Heater - Heat Pump",
    registrationNumber: sourceRecordKey,
    certificateNumber: "",
    approvalStatus,
    eligibleFrom: "",
    eligibleTo: "",
    availableInAustralia: approvalStatus === "approved",
    attributes: { tessaOfficialStatus: approvalStatus },
  });
  const sourceRows = [
    record("ACC0000001", "approved"),
    record("ACC0000002", "not_approved"),
  ];
  const registry = {
    registryCode: "nsw-tessa-products",
    title: "Fixture TESSA products",
    sources: [{
      ...source(
        "fixture-tessa-water-heaters",
        "nsw_heat_pump_water_heater",
        "nsw-tessa-products",
      ),
      minimumRecords: 2,
    }],
  };
  await syncOfficialProductRegistry(d1, registry, {
    fetchImpl: fetchFixture({
      "fixture-tessa-water-heaters": sourceRows,
    }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const dates = database.prepare(`SELECT source_record_key, eligible_from
    FROM compliance_official_products
    ORDER BY source_record_key`).all().map((row) => ({ ...row }));
  assert.deepEqual(dates, [
    { source_record_key: "ACC0000001", eligible_from: "2026-08-08" },
    { source_record_key: "ACC0000002", eligible_from: "" },
  ]);
  const exact = await searchOfficialProducts(d1, {
    productKind: "nsw_heat_pump_water_heater",
    installationDate: "2026-08-08",
    brand: "Exact Brand",
    model: "ACC0000001",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(exact.matchCount, 1);
  assert.equal(exact.products[0].sourceRecordKey, "ACC0000001");
  const nearMatch = await searchOfficialProducts(d1, {
    productKind: "nsw_heat_pump_water_heater",
    installationDate: "2026-08-08",
    brand: "Exact Bran",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(nearMatch.matchCount, 0);
  assert.deepEqual(nearMatch.products, []);
});

function fetchFixture(overrides = {}) {
  return async (input) => {
    const sourceKey = String(input).split("/").at(-1);
    const body = JSON.stringify(overrides[sourceKey] ?? rows[sourceKey]);
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(new TextEncoder().encode(body).byteLength),
      },
    });
  };
}

test("durable source acquisition hands off atomically before replay", async () => {
  const { database, d1, artifactStore } = fixture();
  const acquisitionId = "durable-acquisition-fixture-1";
  const fragmentObjectKeys = Array.from({ length: 33 }, (_, index) => (
    `creditex/official-products/acquisitions/fixture/${acquisitionId}/control-${index}.json`
  ));
  let invocation = 0;
  const durableDefinition = {
    ...definition,
    fetchSources: async (_fetchImpl, context) => {
      invocation += 1;
      if (invocation === 1) {
        await context.database.prepare(`INSERT INTO
            compliance_official_product_source_acquisitions (
              registry_code, acquisition_id, contract, definition_sha256, source_key,
              source_refreshed_at, total_record_count, status_control_json,
              category_control_json, supplemental_control_json, phase, response_count,
              response_byte_length, revision, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 4, '{}', '{}', '{}', 'pages', ?, ?, 1, ?, ?)`)
          .bind(
            context.registryCode,
            acquisitionId,
            "creditex-official-product-source-acquisition/v1",
            "a".repeat(64),
            "fixture-pv",
            context.checkedAt,
            fragmentObjectKeys.length,
            fragmentObjectKeys.length * 2,
            context.checkedAt,
            context.checkedAt,
          )
          .run();
        for (const [fragmentIndex, objectKey] of fragmentObjectKeys.entries()) {
          await context.artifactStore.put(objectKey, new TextEncoder().encode("{}"), {
            httpMetadata: { contentType: "application/json" },
            customMetadata: { acquisitionId, fragmentIndex: String(fragmentIndex) },
          });
          await context.database.prepare(`INSERT INTO
              compliance_official_product_source_acquisition_fragments (
                acquisition_id, kind, stream_index, fragment_index,
                request_sha256, cursor_before, cursor_after, row_count,
                terminal, object_key, response_sha256, content_type,
                byte_length, created_at
              ) VALUES (?, 'control', -1, ?, ?, '', '', 0, 0, ?, ?,
                'application/json', 2, ?)`)
            .bind(
              acquisitionId,
              fragmentIndex,
              "b".repeat(64),
              objectKey,
              "c".repeat(64),
              context.checkedAt,
            )
            .run();
        }
        return {
          complete: false,
          acquisitionId,
          recordCount: 4,
          stagedRecordCount: 2,
        };
      }
      await context.database.prepare(`UPDATE
          compliance_official_product_source_acquisitions
        SET phase = 'assemble', revision = revision + 1, updated_at = ?
        WHERE registry_code = ? AND acquisition_id = ? AND phase = 'pages'`)
        .bind(context.checkedAt, context.registryCode, acquisitionId)
        .run();
      await context.database.prepare(`UPDATE
          compliance_official_product_source_acquisitions
        SET phase = 'ready', revision = revision + 1, updated_at = ?
        WHERE registry_code = ? AND acquisition_id = ? AND phase = 'assemble'`)
        .bind(context.checkedAt, context.registryCode, acquisitionId)
        .run();
      return {
        complete: true,
        acquisitionId,
        cleanupRetainedFragments: true,
        sources: definition.sources.map((sourceDefinition) => ({
          sourceKey: sourceDefinition.sourceKey,
          contentType: "application/json",
          bytes: new TextEncoder().encode(JSON.stringify(
            rows[sourceDefinition.sourceKey],
          )),
        })),
      };
    },
  };
  const first = await syncOfficialProductRegistry(d1, durableDefinition, {
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  assert.equal(first.complete, false);
  assert.equal(first.phase, "acquisition");
  assert.equal(first.snapshotId, null);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_snapshots`).get().count, 0);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_source_acquisitions`).get().count, 1);

  const second = await syncOfficialProductRegistry(d1, durableDefinition, {
    artifactStore,
    now: new Date("2026-08-08T00:00:01.000Z"),
  });
  assert.equal(second.changed, true);
  assert.equal(second.recordCount, 4);
  assert.deepEqual({ ...database.prepare(`SELECT phase, cleanup_disposition
    FROM compliance_official_product_source_acquisitions`).get() }, {
    phase: "cleanup",
    cleanup_disposition: "finish",
  });
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_snapshots
    WHERE status = 'current'`).get().count, 1);
  assert.equal((await loadOfficialProductRegistryStatus(
    d1,
    durableDefinition.registryCode,
    { now: new Date("2026-08-08T00:00:01.000Z") },
  )).status, "current");

  const deleteArtifact = artifactStore.delete;
  artifactStore.delete = async () => {
    throw new Error("retained fragment cleanup is temporarily unavailable");
  };
  await assert.rejects(
    syncOfficialProductRegistry(d1, durableDefinition, {
      artifactStore,
      now: new Date("2026-08-08T00:00:01.500Z"),
    }),
    /retained fragment cleanup is temporarily unavailable/,
  );
  artifactStore.delete = deleteArtifact;
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(durableDefinition.registryCode).count, 0);
  assert.equal((await loadOfficialProductRegistryStatus(
    d1,
    durableDefinition.registryCode,
    { now: new Date("2026-08-08T00:00:01.500Z") },
  )).lastAttempt.status, "success");

  const firstCleanup = await syncOfficialProductRegistry(d1, durableDefinition, {
    artifactStore,
    now: new Date("2026-08-08T00:00:02.000Z"),
  });
  assert.equal(firstCleanup.complete, false);
  assert.equal(firstCleanup.phase, "cleanup");
  assert.equal(invocation, 2, "cleanup must not reacquire the official source");
  assert.equal(database.prepare(`SELECT count(*) count FROM
    compliance_official_product_source_acquisition_fragments`).get().count, 1);
  assert.equal(fragmentObjectKeys.filter(
    (objectKey) => artifactStore.objects.has(objectKey),
  ).length, 1);

  const finalCleanup = await syncOfficialProductRegistry(d1, durableDefinition, {
    artifactStore,
    now: new Date("2026-08-08T00:00:03.000Z"),
  });
  assert.equal(finalCleanup.complete, true);
  assert.equal(finalCleanup.phase, "complete");
  assert.equal(invocation, 2);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_source_acquisitions`).get().count, 0);
  assert.ok(fragmentObjectKeys.every(
    (objectKey) => !artifactStore.objects.has(objectKey),
  ));
});

async function persistMinimalSourceAcquisition(context, acquisitionId) {
  await context.database.prepare(`INSERT INTO
      compliance_official_product_source_acquisitions (
        registry_code, acquisition_id, contract, definition_sha256,
        source_key, source_refreshed_at, total_record_count,
        status_control_json, category_control_json,
        supplemental_control_json, phase, cleanup_disposition,
        response_count, response_byte_length, assembly_record_count,
        assembly_chunk_count, assembly_byte_length, revision,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 4, '{}', '{}', '{}', 'pages',
        'restart', 0, 0, 0, 0, 0, 1, ?, ?)`)
    .bind(
      context.registryCode,
      acquisitionId,
      "creditex-official-product-source-acquisition/v1",
      "d".repeat(64),
      "fixture-pv",
      context.checkedAt,
      context.checkedAt,
      context.checkedAt,
    )
    .run();
}

test("a bounded deadline during acquisition yields after its durable checkpoint", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const acquisitionId = "durable-acquisition-deadline-fixture";
  const durableDefinition = {
    ...definition,
    registryCode: "fixture-acquisition-deadline",
    async fetchSources(_fetchImpl, context) {
      await persistMinimalSourceAcquisition(context, acquisitionId);
      throw new Error("the active fetch observed its abort signal");
    },
  };
  const controller = new AbortController();
  controller.abort(CREDITEX_OFFICIAL_PRODUCT_BACKGROUND_TIMEOUT_REASON);
  const result = await syncOfficialProductRegistry(d1, durableDefinition, {
    artifactStore,
    now: new Date("2026-08-08T00:02:00.000Z"),
    signal: controller.signal,
  });
  assert.deepEqual({
    changed: result.changed,
    complete: result.complete,
    phase: result.phase,
    snapshotId: result.snapshotId,
    recordCount: result.recordCount,
  }, {
    changed: false,
    complete: false,
    phase: "acquisition",
    snapshotId: null,
    recordCount: 4,
  });
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(durableDefinition.registryCode).count, 0);
  assert.deepEqual({ ...database.prepare(`SELECT acquisition_id, phase
    FROM compliance_official_product_source_acquisitions
    WHERE registry_code = ?`).get(durableDefinition.registryCode) }, {
    acquisition_id: acquisitionId,
    phase: "pages",
  });
});

test("repeated acquisition deadlines without a new checkpoint remain failures", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const acquisitionId = "durable-acquisition-stalled-fixture";
  let invocation = 0;
  const durableDefinition = {
    ...definition,
    registryCode: "fixture-acquisition-stalled",
    async fetchSources(_fetchImpl, context) {
      invocation += 1;
      if (invocation === 1) {
        await persistMinimalSourceAcquisition(context, acquisitionId);
      } else if (invocation === 5) {
        await context.database.prepare(`UPDATE
            compliance_official_product_source_acquisitions
          SET phase = 'assemble', revision = revision + 1, updated_at = ?
          WHERE acquisition_id = ?`)
          .bind(context.checkedAt, acquisitionId).run();
      }
      throw new Error("the active fetch observed its abort signal");
    },
  };
  const controller = new AbortController();
  controller.abort(CREDITEX_OFFICIAL_PRODUCT_BACKGROUND_TIMEOUT_REASON);
  const refresh = (second) => syncOfficialProductRegistry(d1, durableDefinition, {
    artifactStore,
    now: new Date(`2026-08-08T00:02:0${second}.000Z`),
    signal: controller.signal,
  });
  assert.equal((await refresh(0)).complete, false);
  for (const second of [1, 2, 3]) {
    await assert.rejects(refresh(second), expectedError("OFFICIAL_PRODUCT_REFRESH_DEADLINE"));
  }
  assert.deepEqual({ ...database.prepare(`SELECT revision, updated_at
    FROM compliance_official_product_source_acquisitions
    WHERE acquisition_id = ?`).get(acquisitionId) }, {
    revision: 1, updated_at: "2026-08-08T00:02:00.000Z",
  });
  const failedStatus = await loadOfficialProductRegistryStatus(d1, durableDefinition.registryCode);
  assert.equal(failedStatus.lastAttempt.status, "failed");
  assert.equal(failedStatus.lastAttempt.checkedAt, "2026-08-08T00:02:03.000Z");
  assert.equal(database.prepare(`SELECT count(*) count FROM
    compliance_official_product_sync_runs WHERE registry_code = ? AND status = 'failed'`)
    .get(durableDefinition.registryCode).count, 3);
  assert.equal((await refresh(4)).complete, false, "a changed existing checkpoint remains resumable");
  assert.equal(database.prepare(`SELECT revision FROM
    compliance_official_product_source_acquisitions WHERE acquisition_id = ?`)
    .get(acquisitionId).revision, 2);
});

test("registry status optionally exposes bounded durable progress without queue error details", async (t) => {
  const queries = [];
  const { database, d1 } = fixture({ onBind: (sql) => queries.push(sql) });
  t.after(() => database.close());
  const registryCode = "fixture-progress-status";
  const defaultStatus = await loadOfficialProductRegistryStatus(d1, registryCode);
  assert.equal("refreshProgress" in defaultStatus, false);
  assert.equal(queries.some(sql => sql.includes("SELECT acquisition_id, phase")), false);
  assert.equal((await loadOfficialProductRegistryStatus(d1, registryCode, {
    includeRefreshProgress: true,
  })).refreshProgress, null);
  database.prepare(`INSERT INTO compliance_official_product_refresh_requests
    (registry_code, requested_at, not_before, attempt_count, last_error, updated_at)
    VALUES (?, ?, ?, 2, ?, ?)`)
    .run(registryCode, "2026-08-08T00:00:00.000Z", "2026-08-08T00:03:00.000Z",
      "private-artifact-key-must-not-be-exposed", "2026-08-08T00:02:00.000Z");
  const queued = await loadOfficialProductRegistryStatus(d1, registryCode, { includeRefreshProgress: true });
  assert.deepEqual(queued.refreshProgress, {
    phase: "queued", stagedRecordCount: 0, recordCount: 0,
    startedAt: "2026-08-08T00:00:00.000Z", updatedAt: "2026-08-08T00:02:00.000Z",
    retryAt: "2026-08-08T00:03:00.000Z", attemptCount: 2,
  });
  await persistMinimalSourceAcquisition({
    database: d1, registryCode, checkedAt: "2026-08-08T00:01:00.000Z",
  }, "progress-status-acquisition");
  const pending = await loadOfficialProductRegistryStatus(d1, registryCode, { includeRefreshProgress: true });
  assert.deepEqual(pending.refreshProgress, {
    phase: "acquisition", stagedRecordCount: 0, recordCount: 4,
    startedAt: "2026-08-08T00:01:00.000Z", updatedAt: "2026-08-08T00:01:00.000Z",
    retryAt: "2026-08-08T00:03:00.000Z", attemptCount: 2,
  });
  assert.equal(JSON.stringify(pending).includes("private-artifact-key"), false);
});

test("a deterministic acquisition error is not hidden by a simultaneous deadline", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const acquisitionId = "durable-acquisition-invalid-fixture";
  const durableDefinition = {
    ...definition,
    registryCode: "fixture-acquisition-invalid",
    async fetchSources(_fetchImpl, context) {
      await persistMinimalSourceAcquisition(context, acquisitionId);
      throw new CreditexOfficialProductError(
        "OFFICIAL_PRODUCT_SOURCE_INVALID",
        502,
        "The official source returned a deterministic invalid contract.",
      );
    },
  };
  const controller = new AbortController();
  controller.abort(CREDITEX_OFFICIAL_PRODUCT_BACKGROUND_TIMEOUT_REASON);
  await assert.rejects(
    syncOfficialProductRegistry(d1, durableDefinition, {
      artifactStore,
      now: new Date("2026-08-08T00:03:00.000Z"),
      signal: controller.signal,
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_INVALID"),
  );
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(durableDefinition.registryCode).count, 1);
});

test("a forged deadline error without the scheduler reason remains a failure", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const acquisitionId = "durable-acquisition-forged-deadline";
  const durableDefinition = {
    ...definition,
    registryCode: "fixture-forged-deadline",
    async fetchSources(_fetchImpl, context) {
      await persistMinimalSourceAcquisition(context, acquisitionId);
      throw context.signal.reason;
    },
  };
  const forgedDeadline = new CreditexOfficialProductError(
    "OFFICIAL_PRODUCT_REFRESH_DEADLINE",
    503,
    "This did not originate from the bounded scheduler.",
  );
  const controller = new AbortController();
  controller.abort(forgedDeadline);
  await assert.rejects(
    syncOfficialProductRegistry(d1, durableDefinition, {
      artifactStore,
      now: new Date("2026-08-08T00:04:00.000Z"),
      signal: controller.signal,
    }),
    (error) => error === forgedDeadline,
  );
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(durableDefinition.registryCode).count, 1);
});

test("pre-activation acquisition cleanup cannot suppress a source failure", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const registryCode = definition.registryCode;
  const acquisitionId = "durable-acquisition-preactivation-cleanup";
  const baseDefinition = definition;
  await syncOfficialProductRegistry(d1, baseDefinition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:05:00.000Z"),
  });
  const failingDefinition = {
    ...baseDefinition,
    async fetchSources(_fetchImpl, context) {
      await persistMinimalSourceAcquisition(context, acquisitionId);
      await context.database.prepare(`UPDATE
          compliance_official_product_source_acquisitions
        SET phase = 'assemble', revision = revision + 1, updated_at = ?
        WHERE registry_code = ? AND acquisition_id = ? AND phase = 'pages'`)
        .bind(context.checkedAt, context.registryCode, acquisitionId)
        .run();
      await context.database.prepare(`UPDATE
          compliance_official_product_source_acquisitions
        SET phase = 'ready', revision = revision + 1, updated_at = ?
        WHERE registry_code = ? AND acquisition_id = ? AND phase = 'assemble'`)
        .bind(context.checkedAt, context.registryCode, acquisitionId)
        .run();
      await context.database.prepare(`UPDATE
          compliance_official_product_source_acquisitions
        SET phase = 'cleanup', cleanup_disposition = 'finish',
          revision = revision + 1, updated_at = ?
        WHERE registry_code = ? AND acquisition_id = ? AND phase = 'ready'`)
        .bind(context.checkedAt, context.registryCode, acquisitionId)
        .run();
      throw new Error("source handoff failed before activation");
    },
  };
  await assert.rejects(
    syncOfficialProductRegistry(d1, failingDefinition, {
      artifactStore,
      now: new Date("2026-08-08T00:06:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_UNAVAILABLE"),
  );
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(registryCode).count, 1);
  assert.equal((await loadOfficialProductRegistryStatus(
    d1,
    registryCode,
    { now: new Date("2026-08-08T00:06:00.000Z") },
  )).lastAttempt.status, "failed");
});

function expectedError(code) {
  return (error) => {
    assert.ok(error instanceof CreditexOfficialProductError);
    assert.equal(error.code, code);
    return true;
  };
}

function stableProductId(sourceKey, sourceRecordKey) {
  return `official-product-v1:${sourceKey.length}:${sourceKey}${sourceRecordKey}`;
}

test("generic official registry activates atomically and returns effective-dated products", async () => {
  const { database, d1, artifactStore } = fixture();
  const first = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  assert.equal(first.changed, true);
  assert.equal(first.recordCount, 4);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products`).get().count, 4);
  assert.equal(artifactStore.objects.size, 2);

  const search = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-08",
    query: "panel 400",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(search.registry.status, "current");
  assert.equal(search.products.length, 1);
  assert.equal(search.products[0].model, "Panel 400");
  assert.deepEqual(search.products[0].attributes, {
    bifacial: false,
    watts: 400,
  });

  const inverter = await searchOfficialProducts(d1, {
    productKind: "inverter",
    installationDate: "2026-08-08",
    query: "inv5",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  const validated = await validateOfficialProductSelections(d1, {
    installationDate: "2026-08-08",
    requiredKinds: ["pv_module", "inverter"],
    selectedProductIds: {
      pv_module: search.products[0].id,
      inverter: inverter.products[0].id,
    },
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(validated.selections.length, 2);
  assert.deepEqual(
    validated.registryReceipt.snapshots.map(({ registryCode }) => registryCode),
    ["cer-cec-products"],
  );
});

test("official product facets expose every eligible brand and narrow exact duplicate models", async () => {
  const facetStatements = [];
  const { database, d1, artifactStore } = fixture({
    onBind(sql, values) {
      if (sql.includes("product.model = ?")) facetStatements.push({ sql, values });
    },
  });
  const approvedRows = Array.from({ length: 105 }, (_, index) => ({
    sourceKey: "fixture-veu-facets",
    sourceRecordKey: `VEU-${String(index).padStart(3, "0")}`,
    productKind: "veu_air_conditioner",
    manufacturer: "",
    brand: `Brand ${String(index).padStart(3, "0")}`,
    model: index === 0 ? "Shared Model" : `Model ${String(index).padStart(3, "0")}`,
    series: "",
    registrationNumber: `VEU-${String(index).padStart(3, "0")}`,
    certificateNumber: "",
    approvalStatus: "approved",
    eligibleFrom: "2026-01-01",
    eligibleTo: "",
    availableInAustralia: true,
    attributes: index === 0
      ? {
          veuProductCategoryNumber: "6D",
          veuProductType: "Ducted",
          veuProductConfiguration: "Single split system",
        }
      : { veuProductCategoryNumber: "6D" },
  }));
  const exactDuplicate = {
    ...approvedRows[0],
    sourceRecordKey: "VEU-000-B",
    registrationNumber: "VEU-000-B",
    attributes: {
      veuProductCategoryNumber: "6D",
      veuProductType: "Non-Ducted",
      veuProductConfiguration: "Packaged",
    },
  };
  const legacy = {
    ...approvedRows[0],
    sourceRecordKey: "VEU-LEGACY",
    brand: "Legacy Brand",
    model: "Historical Model",
    registrationNumber: "VEU-LEGACY",
    approvalStatus: "legacy",
    eligibleFrom: "2026-01-01",
    eligibleTo: "2026-08-08",
    attributes: { veuProductCategoryNumber: "6D" },
  };
  const mixedTypeRows = [
    {
      ...approvedRows[0],
      sourceRecordKey: "VEU-MIXED-CLASSIFIED",
      brand: "Mixed Brand",
      model: "Mixed Model",
      series: "Series A",
      registrationNumber: "VEU-MIXED-CLASSIFIED",
      attributes: { veuProductCategoryNumber: "6D" },
    },
    {
      ...approvedRows[0],
      sourceRecordKey: "VEU-MIXED-UNCLASSIFIED",
      brand: "Mixed Brand",
      model: "Mixed Model",
      series: "",
      registrationNumber: "VEU-MIXED-UNCLASSIFIED",
      attributes: { veuProductCategoryNumber: "6D" },
    },
  ];
  const facetRows = [
    ...approvedRows,
    exactDuplicate,
    legacy,
    ...mixedTypeRows,
  ];
  const facetSource = {
    ...source(
      "fixture-veu-facets",
      "veu_air_conditioner",
      "veu-approved-products",
    ),
    minimumRecords: facetRows.length,
    requiresOfficialEligibleFrom: true,
  };
  const facetDefinition = {
    registryCode: "veu-approved-products",
    title: "Fixture VEU product facets",
    sources: [facetSource],
  };
  await syncOfficialProductRegistry(d1, facetDefinition, {
    fetchImpl: fetchFixture({ "fixture-veu-facets": facetRows }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  const broad = await searchOfficialProducts(d1, {
    productKind: "veu_air_conditioner",
    installationDate: "2026-08-08",
    veuActivityCode: "6",
    limit: 100,
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(broad.products.length, 100);
  assert.equal(broad.matchCount, facetRows.length);
  assert.equal(broad.facets.brands.length, 107);
  assert.deepEqual(broad.facets.models, []);
  assert.deepEqual(broad.facets.productTypes, []);
  assert.deepEqual(broad.facets.brands[0], {
    value: "Brand 000",
    label: "Brand 000",
    count: 2,
  });
  assert.ok(broad.facets.brands.some(({ value }) => value === "Legacy Brand"));
  assert.doesNotMatch(
    JSON.stringify(broad),
    /attributes_json|search_text|source_manifest_json|object_key/i,
  );

  const byBrand = await searchOfficialProducts(d1, {
    productKind: "veu_air_conditioner",
    installationDate: "2026-08-08",
    veuActivityCode: "6",
    brand: "Brand 000",
    query: "shared",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(byBrand.facets.brands.length, 107);
  assert.deepEqual(byBrand.facets.models, [{
    value: "Shared Model",
    label: "Shared Model",
    count: 2,
  }]);
  assert.deepEqual(byBrand.facets.productTypes, []);
  assert.equal(byBrand.matchCount, 2);

  const byModel = await searchOfficialProducts(d1, {
    productKind: "veu_air_conditioner",
    installationDate: "2026-08-08",
    veuActivityCode: "6",
    brand: "Brand 000",
    model: "Shared Model",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(byModel.matchCount, 2);
  assert.deepEqual(byModel.facets.productTypes, [
    {
      value: "Ducted | Single split system",
      label: "Ducted | Single split system",
      count: 1,
    },
    {
      value: "Non-Ducted | Packaged",
      label: "Non-Ducted | Packaged",
      count: 1,
    },
  ]);
  assert.equal(byModel.products.length, 2);

  const mixedClassification = await searchOfficialProducts(d1, {
    productKind: "veu_air_conditioner",
    installationDate: "2026-08-08",
    veuActivityCode: "6",
    brand: "Mixed Brand",
    model: "Mixed Model",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(mixedClassification.matchCount, 2);
  assert.deepEqual(mixedClassification.facets.productTypes, [
    { value: "6D", label: "6D", count: 1 },
    { value: "Series A", label: "Series A", count: 1 },
  ]);
  assert.deepEqual(
    mixedClassification.products.map(({ registrationNumber }) => registrationNumber),
    ["VEU-MIXED-CLASSIFIED", "VEU-MIXED-UNCLASSIFIED"],
  );

  const exactType = await searchOfficialProducts(d1, {
    productKind: "veu_air_conditioner",
    installationDate: "2026-08-08",
    veuActivityCode: "6",
    brand: "Brand 000",
    model: "Shared Model",
    productType: "Non-Ducted | Packaged",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(exactType.matchCount, 1);
  assert.equal(exactType.products.length, 1);
  assert.equal(exactType.products[0].registrationNumber, "VEU-000-B");
  const exactProductStatement = facetStatements.find(({ sql }) => (
    sql.includes("product.id, product.snapshot_id")
    && sql.includes("product.model = ?")
    && sql.includes("ORDER BY product.brand")
  ));
  assert.ok(exactProductStatement);
  const queryPlan = database.prepare(
    `EXPLAIN QUERY PLAN ${exactProductStatement.sql}`,
  ).all(...exactProductStatement.values);
  assert.match(
    queryPlan.map(({ detail }) => detail).join("\n"),
    /compliance_official_products_model_idx/,
  );

  const legacyOnFinalDay = await searchOfficialProducts(d1, {
    productKind: "veu_air_conditioner",
    installationDate: "2026-08-08",
    veuActivityCode: "6",
    brand: "Legacy Brand",
    model: "Historical Model",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(legacyOnFinalDay.matchCount, 1);
  const validatedLegacy = await validateOfficialProductSelections(d1, {
    installationDate: "2026-08-08",
    requiredKinds: ["veu_air_conditioner"],
    selectedProductIds: {
      veu_air_conditioner: legacyOnFinalDay.products[0].id,
    },
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(validatedLegacy.selections[0].approvalStatus, "legacy");
  assert.equal(validatedLegacy.selections[0].eligibleTo, "2026-08-08");

  const afterLegacyWindow = await searchOfficialProducts(d1, {
    productKind: "veu_air_conditioner",
    installationDate: "2026-08-09",
    veuActivityCode: "6",
    brand: "Legacy Brand",
    model: "Historical Model",
  }, { now: new Date("2026-08-09T01:00:00.000Z") });
  assert.equal(afterLegacyWindow.matchCount, 0);
  assert.deepEqual(afterLegacyWindow.products, []);
  assert.ok(!afterLegacyWindow.facets.brands.some(
    ({ value }) => value === "Legacy Brand",
  ));
});

test("an explicit unclassified product-type facet keeps every eligible approval selectable", async () => {
  const { d1, artifactStore } = fixture();
  const mixedRows = [
    {
      sourceKey: "fixture-gems-mixed-types",
      sourceRecordKey: "GEMS-MIXED-CLASSIFIED",
      productKind: "air_conditioner",
      manufacturer: "Mixed Maker",
      brand: "Mixed Air",
      model: "MIX-100",
      series: "Series A",
      registrationNumber: "GEMS-MIXED-CLASSIFIED",
      certificateNumber: "",
      approvalStatus: "approved",
      eligibleFrom: "2026-01-01",
      eligibleTo: "",
      availableInAustralia: true,
      attributes: {},
    },
    {
      sourceKey: "fixture-gems-mixed-types",
      sourceRecordKey: "GEMS-OWNER-UNPUBLISHED",
      productKind: "air_conditioner",
      manufacturer: "",
      brand: "",
      model: "OWNER-UNKNOWN",
      series: "",
      registrationNumber: "GEMS-OWNER-UNPUBLISHED",
      certificateNumber: "",
      approvalStatus: "approved",
      eligibleFrom: "2026-01-01",
      eligibleTo: "",
      availableInAustralia: true,
      attributes: {},
    },
    {
      sourceKey: "fixture-gems-mixed-types",
      sourceRecordKey: "GEMS-MIXED-UNCLASSIFIED",
      productKind: "air_conditioner",
      manufacturer: "Mixed Maker",
      brand: "Mixed Air",
      model: "MIX-100",
      series: "",
      registrationNumber: "GEMS-MIXED-UNCLASSIFIED",
      certificateNumber: "",
      approvalStatus: "approved",
      eligibleFrom: "2026-01-01",
      eligibleTo: "",
      availableInAustralia: true,
      attributes: {},
    },
  ];
  const mixedDefinition = {
    registryCode: "gems-products",
    title: "Fixture GEMS mixed product types",
    sources: [{
      ...source(
        "fixture-gems-mixed-types",
        "air_conditioner",
        "gems-products",
      ),
      minimumRecords: mixedRows.length,
    }],
  };
  await syncOfficialProductRegistry(d1, mixedDefinition, {
    fetchImpl: fetchFixture({ "fixture-gems-mixed-types": mixedRows }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  const ownerFacets = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-08-08",
    limit: 1,
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.ok(ownerFacets.facets.brands.some((option) => (
    option.value === "__official_owner_not_published__"
    && option.label === "Official owner not published"
    && option.count === 1
  )));

  const search = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-08-08",
    brand: "Mixed Air",
    model: "MIX-100",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(search.matchCount, 2);
  assert.deepEqual(search.facets.productTypes, [
    {
      value: "__official_product_type_not_published__",
      label: "Not separately classified",
      count: 1,
    },
    { value: "Series A", label: "Series A", count: 1 },
  ]);
  assert.deepEqual(
    search.products.map(({ registrationNumber }) => registrationNumber),
    ["GEMS-MIXED-CLASSIFIED", "GEMS-MIXED-UNCLASSIFIED"],
  );
});

test("exact owner and model search fails closed instead of truncating approval records", async () => {
  const { d1, artifactStore } = fixture();
  const duplicateRows = Array.from({ length: 101 }, (_, index) => ({
    sourceKey: "fixture-gems-exact-overflow",
    sourceRecordKey: `GEMS-OVERFLOW-${String(index).padStart(3, "0")}`,
    productKind: "air_conditioner",
    manufacturer: "Overflow Maker",
    brand: "Overflow Air",
    model: "ONE-MODEL",
    series: "",
    registrationNumber: `GEMS-OVERFLOW-${String(index).padStart(3, "0")}`,
    certificateNumber: "",
    approvalStatus: "approved",
    eligibleFrom: "2026-01-01",
    eligibleTo: "",
    availableInAustralia: true,
    attributes: {},
  }));
  const overflowDefinition = {
    registryCode: "gems-products",
    title: "Fixture GEMS exact-record overflow",
    sources: [{
      ...source(
        "fixture-gems-exact-overflow",
        "air_conditioner",
        "gems-products",
      ),
      minimumRecords: duplicateRows.length,
      maximumBytes: 1_000_000,
    }],
  };
  await syncOfficialProductRegistry(d1, overflowDefinition, {
    fetchImpl: fetchFixture({ "fixture-gems-exact-overflow": duplicateRows }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  const broadExactIdentity = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-08-08",
    brand: "Overflow Air",
    model: "ONE-MODEL",
    limit: 100,
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(broadExactIdentity.matchCount, 101);
  assert.deepEqual(broadExactIdentity.products, []);
  assert.deepEqual(broadExactIdentity.facets.productTypes, [{
    value: "__official_product_type_not_published__",
    label: "Not separately classified",
    count: 101,
  }]);

  await assert.rejects(
    searchOfficialProducts(d1, {
      productKind: "air_conditioner",
      installationDate: "2026-08-08",
      brand: "Overflow Air",
      model: "ONE-MODEL",
      productType: "__official_product_type_not_published__",
      limit: 100,
    }, { now: new Date("2026-08-08T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
  );
});

test("VEU facets are restricted to governed activity and scenario categories", async () => {
  const { d1, artifactStore } = fixture();
  const veuCategoryRecord = (
    sourceRecordKey,
    productKind,
    brand,
    model,
    category,
  ) => ({
    sourceKey: "fixture-veu-governed-categories",
    sourceRecordKey,
    productKind,
    manufacturer: "",
    brand,
    model,
    series: "",
    registrationNumber: sourceRecordKey,
    certificateNumber: "",
    approvalStatus: "approved",
    eligibleFrom: "2026-01-01",
    eligibleTo: "",
    availableInAustralia: true,
    attributes: {
      veuProductCategoryNumber: category,
      ...(
        (category === "1D" || category === "3C")
        && sourceRecordKey !== "VEU-1D-ONLY"
          ? {
              refrigerantType: sourceRecordKey === "VEU-1D-HIGH"
                ? "R-410A"
                : "R-290",
            }
          : {}
      ),
    },
  });
  const categoryRows = [
    veuCategoryRecord("VEU-1C", "veu_water_heater", "Heater Co", "1C Model", "1C"),
    veuCategoryRecord("VEU-1D", "veu_water_heater", "Heater Co", "1D Model", "1D"),
    veuCategoryRecord("VEU-1D-ONLY", "veu_water_heater", "1D Only", "1D Other", "1D"),
    veuCategoryRecord("VEU-1D-HIGH", "veu_water_heater", "High GWP", "1D R410A", "1D"),
    veuCategoryRecord("VEU-3C", "veu_water_heater", "Other Heater", "3C Model", "3C"),
    veuCategoryRecord("VEU-3D", "veu_water_heater", "Other Heater", "3D Model", "3D"),
    veuCategoryRecord(
      "VEU-15A",
      "veu_weather_sealing",
      "Weather Shared",
      "Door Seal",
      "15A",
    ),
    veuCategoryRecord(
      "VEU-15B",
      "veu_weather_sealing",
      "Weather Shared",
      "Window Seal",
      "15B",
    ),
    veuCategoryRecord(
      "VEU-27A",
      "veu_activity_27_product",
      "Lighting Shared",
      "27A Control",
      "27A",
    ),
    veuCategoryRecord(
      "VEU-27B-SHARED",
      "veu_activity_27_product",
      "Lighting Shared",
      "27B Luminaire",
      "27B",
    ),
    veuCategoryRecord(
      "VEU-27B-ONLY",
      "veu_activity_27_product",
      "27B Only",
      "27B Other",
      "27B",
    ),
    veuCategoryRecord(
      "VEU-48A",
      "veu_ceiling_insulation",
      "Insulation Shared",
      "48A Product",
      "48A",
    ),
    veuCategoryRecord(
      "VEU-48B",
      "veu_ceiling_insulation",
      "Insulation Shared",
      "48B Product",
      "48B",
    ),
  ];
  const categorySource = {
    ...source(
      "fixture-veu-governed-categories",
      "veu_water_heater",
      "veu-approved-products",
    ),
    productKind: undefined,
    productKinds: [
      "veu_water_heater",
      "veu_weather_sealing",
      "veu_activity_27_product",
      "veu_ceiling_insulation",
    ],
    minimumRecords: categoryRows.length,
    requiresOfficialEligibleFrom: true,
  };
  const categoryDefinition = {
    registryCode: "veu-approved-products",
    title: "Fixture governed VEU categories",
    sources: [categorySource],
  };
  await syncOfficialProductRegistry(d1, categoryDefinition, {
    fetchImpl: fetchFixture({
      "fixture-veu-governed-categories": categoryRows,
    }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  const activity1C = await searchOfficialProducts(d1, {
    productKind: "veu_water_heater",
    installationDate: "2026-08-08",
    veuActivityCode: "1C",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(activity1C.matchCount, 1);
  assert.deepEqual(activity1C.facets.brands, [{
    value: "Heater Co",
    label: "Heater Co",
    count: 1,
  }]);
  assert.deepEqual(
    activity1C.products.map(({ registrationNumber }) => registrationNumber),
    ["VEU-1C"],
  );

  const activity1D = await searchOfficialProducts(d1, {
    productKind: "veu_water_heater",
    installationDate: "2026-08-08",
    veuActivityCode: "1D",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(activity1D.matchCount, 1);
  assert.deepEqual(
    activity1D.products.map(({ registrationNumber }) => registrationNumber),
    ["VEU-1D"],
  );

  const scenario27A = await searchOfficialProducts(d1, {
    productKind: "veu_activity_27_product",
    installationDate: "2026-08-08",
    veuActivityCode: "27",
    veuScenario: "27A",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(scenario27A.matchCount, 1);
  assert.deepEqual(scenario27A.facets.brands, [{
    value: "Lighting Shared",
    label: "Lighting Shared",
    count: 1,
  }]);
  assert.deepEqual(
    scenario27A.products.map(({ registrationNumber }) => registrationNumber),
    ["VEU-27A"],
  );

  const activity15 = await searchOfficialProducts(d1, {
    productKind: "veu_weather_sealing",
    installationDate: "2026-08-08",
    veuActivityCode: "15",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(activity15.matchCount, 2);

  const scenario15A = await searchOfficialProducts(d1, {
    productKind: "veu_weather_sealing",
    installationDate: "2026-08-08",
    veuActivityCode: "15",
    veuScenario: "15A",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(scenario15A.matchCount, 1);
  assert.deepEqual(
    scenario15A.products.map(({ registrationNumber }) => registrationNumber),
    ["VEU-15A"],
  );

  for (const [scenario, registrationNumber] of [
    ["48A(i)", "VEU-48A"],
    ["48B(i)", "VEU-48B"],
  ]) {
    const result = await searchOfficialProducts(d1, {
      productKind: "veu_ceiling_insulation",
      installationDate: "2026-08-08",
      veuActivityCode: "48",
      veuScenario: scenario,
    }, { now: new Date("2026-08-08T01:00:00.000Z") });
    assert.equal(result.matchCount, 1);
    assert.deepEqual(
      result.products.map((product) => product.registrationNumber),
      [registrationNumber],
    );
  }

  for (const veuScenario of ["48C", "27A"]) {
    await assert.rejects(
      searchOfficialProducts(d1, {
        productKind: "veu_ceiling_insulation",
        installationDate: "2026-08-08",
        veuActivityCode: "48",
        veuScenario,
      }, { now: new Date("2026-08-08T01:00:00.000Z") }),
      expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
    );
  }

  for (const invalidContract of [
    {},
    { veuActivityCode: "not-governed" },
    { veuActivityCode: "27" },
    { veuScenario: "27A" },
    { veuActivityCode: "6" },
  ]) {
    await assert.rejects(
      searchOfficialProducts(d1, {
        productKind: "veu_water_heater",
        installationDate: "2026-08-08",
        ...invalidContract,
      }, { now: new Date("2026-08-08T01:00:00.000Z") }),
      expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
    );
  }
});

test("VEU activity 31 leaves its governed GEMS motor search category-neutral", async () => {
  const { d1, artifactStore } = fixture();
  const motorRecord = {
    sourceKey: "fixture-gems-motor",
    sourceRecordKey: "GEMS-MOTOR-1",
    productKind: "electric_motor",
    manufacturer: "Motor Maker",
    brand: "Motor Brand",
    model: "MOTOR-1",
    series: "",
    registrationNumber: "GEMS-MOTOR-1",
    certificateNumber: "",
    approvalStatus: "approved",
    eligibleFrom: "2026-01-01",
    eligibleTo: "",
    availableInAustralia: true,
    attributes: {},
  };
  const motorSource = {
    ...source("fixture-gems-motor", "electric_motor", "gems-products"),
    minimumRecords: 1,
  };
  await syncOfficialProductRegistry(d1, {
    registryCode: "gems-products",
    title: "Fixture GEMS motor",
    sources: [motorSource],
  }, {
    fetchImpl: fetchFixture({ "fixture-gems-motor": [motorRecord] }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  const result = await searchOfficialProducts(d1, {
    productKind: "electric_motor",
    installationDate: "2026-08-08",
    veuActivityCode: "31",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(result.matchCount, 1);
  assert.equal(result.products[0].registrationNumber, "GEMS-MOTOR-1");
});

test("official product facet filters require the exact upstream selection", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  await assert.rejects(
    searchOfficialProducts(d1, {
      productKind: "pv_module",
      installationDate: "2026-08-08",
      model: "Panel 400",
    }, { now: new Date("2026-08-08T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
  );
  await assert.rejects(
    searchOfficialProducts(d1, {
      productKind: "pv_module",
      installationDate: "2026-08-08",
      brand: "Bright Panel",
      productType: "P Series",
    }, { now: new Date("2026-08-08T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
  );
});

test("source receipts and staged R2 replays materialize only one source at a time", async () => {
  const { d1 } = fixture();
  const events = [];
  const parseCounts = new Map();
  const sequentialDefinition = {
    ...definition,
    sources: definition.sources.map((item) => ({
      ...item,
      parse(bytes, contentType) {
        events.push(`parse:${item.sourceKey}`);
        parseCounts.set(item.sourceKey, (parseCounts.get(item.sourceKey) || 0) + 1);
        return item.parse(bytes, contentType);
      },
    })),
  };
  const fixtureFetch = fetchFixture();
  let activeFetches = 0;
  let maximumActiveFetches = 0;
  const fetchImpl = async (input, init) => {
    const sourceKey = String(input).split("/").at(-1);
    activeFetches += 1;
    maximumActiveFetches = Math.max(maximumActiveFetches, activeFetches);
    events.push(`fetch-start:${sourceKey}`);
    await new Promise((resolve) => setImmediate(resolve));
    const response = await fixtureFetch(input, init);
    events.push(`fetch-end:${sourceKey}`);
    activeFetches -= 1;
    return response;
  };
  const retained = memoryArtifactStore();
  let activeReads = 0;
  let maximumActiveReads = 0;
  const sourceKeyForObject = (key) => sequentialDefinition.sources.find(
    (item) => key.includes(`/${item.sourceKey}/`),
  ).sourceKey;
  const artifactStore = {
    ...retained,
    async put(key, value, options) {
      events.push(`put:${sourceKeyForObject(key)}`);
      return retained.put(key, value, options);
    },
    async get(key) {
      const body = await retained.get(key);
      if (!body) return null;
      const sourceKey = sourceKeyForObject(key);
      return {
        async arrayBuffer() {
          activeReads += 1;
          maximumActiveReads = Math.max(maximumActiveReads, activeReads);
          events.push(`read-start:${sourceKey}`);
          await new Promise((resolve) => setImmediate(resolve));
          const value = await body.arrayBuffer();
          events.push(`read-end:${sourceKey}`);
          activeReads -= 1;
          return value;
        },
      };
    },
  };

  const result = await syncOfficialProductRegistry(d1, sequentialDefinition, {
    fetchImpl,
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  assert.equal(result.changed, true);
  assert.equal(maximumActiveFetches, 1);
  assert.equal(maximumActiveReads, 1);
  assert.deepEqual(
    events.filter((event) => event.startsWith("fetch-start:")),
    ["fetch-start:fixture-pv", "fetch-start:fixture-inverter"],
  );
  assert.ok(
    events.indexOf("read-end:fixture-pv")
      < events.indexOf("fetch-start:fixture-inverter"),
    "the next source must wait for the previous source's exact custody readback",
  );
  assert.deepEqual(
    events.filter((event) => event.startsWith("parse:")),
    [
      "parse:fixture-pv",
      "parse:fixture-inverter",
      "parse:fixture-pv",
      "parse:fixture-inverter",
    ],
    "each source is inspected once, then replayed from R2 for staging",
  );
  assert.deepEqual(Object.fromEntries(parseCounts), {
    "fixture-pv": 2,
    "fixture-inverter": 2,
  });
  const unchanged = await syncOfficialProductRegistry(d1, sequentialDefinition, {
    fetchImpl,
    artifactStore,
    now: new Date("2026-08-08T01:00:00.000Z"),
  });
  assert.equal(unchanged.changed, false);
  assert.equal(maximumActiveFetches, 1);
  assert.equal(maximumActiveReads, 1);
  assert.deepEqual(Object.fromEntries(parseCounts), {
    "fixture-pv": 3,
    "fixture-inverter": 3,
  }, "an unchanged receipt is not parsed for a second staging pass");
});

test("streaming registry staging never materializes the complete product graph", async (t) => {
  const recordCount = 1_201;
  const sourceKey = "fixture-veu-streaming";
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  let directParseCalls = 0;
  let maximumSupplementalBatch = 0;
  let maximumLookup = 0;
  let maximumRecordBatch = 0;
  const streamSource = {
    registryCode: "veu-approved-products",
    sourceKey,
    productKinds: ["veu_shower_rose"],
    url: `https://example.test/${sourceKey}`,
    minimumRecords: recordCount,
    maximumBytes: 1_000,
    expectedContentTypes: ["application/json"],
    accept: "application/json",
    licence: "fixture official licence",
    productionMode: "automatic",
    requiresOfficialEligibleFrom: true,
    parse() {
      directParseCalls += 1;
      throw new Error("the aggregate parser must not run");
    },
    streamingParser: {
      inspect() {
        return recordCount;
      },
      *supplementalBatches() {
        for (let offset = 0; offset < recordCount; offset += 500) {
          const length = Math.min(500, recordCount - offset);
          const batch = Array.from({ length }, (_, index) => ({
            sourceRecordKey: `VEU-${String(offset + index).padStart(5, "0")}`,
            value: { watts: 400 + ((offset + index) % 2) },
          }));
          maximumSupplementalBatch = Math.max(
            maximumSupplementalBatch,
            batch.length,
          );
          yield batch;
        }
      },
      async *recordBatches(_bytes, _contentType, loadValues) {
        for (let offset = 0; offset < recordCount; offset += 500) {
          const length = Math.min(500, recordCount - offset);
          const ids = Array.from({ length }, (_, index) => (
            `VEU-${String(offset + index).padStart(5, "0")}`
          ));
          maximumLookup = Math.max(maximumLookup, ids.length);
          const values = await loadValues(ids);
          assert.equal(values.size, ids.length);
          const records = ids.map((id) => ({
            sourceKey,
            sourceRecordKey: id,
            productKind: "veu_shower_rose",
            manufacturer: "",
            brand: "Scale",
            model: `Scale ${id}`,
            series: "",
            registrationNumber: id,
            certificateNumber: "",
            approvalStatus: "approved",
            eligibleFrom: "2026-01-01",
            eligibleTo: "",
            availableInAustralia: true,
            attributes: {
              veuProductCategoryNumber: "17A",
              watts: values.get(id).watts,
            },
          }));
          maximumRecordBatch = Math.max(maximumRecordBatch, records.length);
          yield records;
        }
      },
    },
  };
  const result = await syncOfficialProductRegistry(d1, {
    registryCode: "veu-approved-products",
    title: "Streaming VEU fixture",
    sources: [streamSource],
    async fetchSources() {
      return [{
        sourceKey,
        contentType: "application/json",
        bytes: new TextEncoder().encode('{"stream":"fixture"}'),
      }];
    },
  }, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-09T00:00:00.000Z"),
  });
  assert.equal(result.recordCount, recordCount);
  assert.equal(directParseCalls, 0);
  assert.equal(maximumSupplementalBatch, 500);
  assert.equal(maximumLookup, 500);
  assert.equal(maximumRecordBatch, 500);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_stream_values`).get().count, 0);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products WHERE snapshot_id = ?`)
    .get(result.snapshotId).count, recordCount);
});

function resumableStreamingHarness({
  recordCount,
  registryCode = "veu-approved-products",
  sourceKey = "fixture-resumable-veu",
}) {
  let release = 1;
  let fetchCalls = 0;
  const sourceRecordKey = (index) => (
    `VEU-RESUME-${String(index).padStart(6, "0")}`
  );
  const decodeRelease = (bytes) => {
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    assert.equal(payload.recordCount, recordCount);
    assert.ok(Number.isSafeInteger(payload.release));
    return payload.release;
  };
  const streamSource = {
    registryCode,
    sourceKey,
    productKinds: ["veu_shower_rose"],
    url: `https://example.test/${sourceKey}`,
    minimumRecords: recordCount,
    maximumBytes: 1_000,
    expectedContentTypes: ["application/json"],
    accept: "application/json",
    licence: "fixture official licence",
    productionMode: "automatic",
    requiresOfficialEligibleFrom: true,
    parse() {
      throw new Error("the aggregate parser must not run");
    },
    streamingParser: {
      inspect(bytes) {
        decodeRelease(bytes);
        return recordCount;
      },
      *supplementalBatches(bytes) {
        decodeRelease(bytes);
        for (let offset = 0; offset < recordCount; offset += 500) {
          const length = Math.min(500, recordCount - offset);
          yield Array.from({ length }, (_, index) => ({
            sourceRecordKey: sourceRecordKey(offset + index),
            value: { watts: 400 + ((offset + index) % 2) },
          }));
        }
      },
      async *recordBatches(
        bytes,
        _contentType,
        loadValues,
        cursor = {},
      ) {
        decodeRelease(bytes);
        const afterRecordCount = Number(cursor.afterRecordCount || 0);
        const afterSourceRecordKey = String(cursor.afterSourceRecordKey || "");
        const maximumBatches = Number(
          cursor.maximumBatches ?? Number.MAX_SAFE_INTEGER,
        );
        if (
          !Number.isSafeInteger(afterRecordCount)
          || afterRecordCount < 0
          || afterRecordCount > recordCount
          || !Number.isSafeInteger(maximumBatches)
          || maximumBatches < 1
          || (
            afterRecordCount !== 0
            && afterSourceRecordKey !== sourceRecordKey(afterRecordCount - 1)
          )
          || (afterRecordCount === 0 && afterSourceRecordKey !== "")
        ) {
          throw new CreditexOfficialProductError(
            "OFFICIAL_PRODUCT_REGISTRY_INTEGRITY_FAILED",
            500,
            "The fixture replay cursor did not match the exact retained boundary.",
          );
        }
        let yielded = 0;
        for (
          let offset = afterRecordCount;
          offset < recordCount && yielded < maximumBatches;
          offset += 500
        ) {
          const length = Math.min(500, recordCount - offset);
          const ids = Array.from({ length }, (_, index) => (
            sourceRecordKey(offset + index)
          ));
          const values = await loadValues(ids);
          assert.equal(values.size, ids.length);
          yield ids.map((id) => ({
            sourceKey,
            sourceRecordKey: id,
            productKind: "veu_shower_rose",
            manufacturer: "",
            brand: "Resumable",
            model: `Resumable ${id}`,
            series: "",
            registrationNumber: id,
            certificateNumber: "",
            approvalStatus: "approved",
            eligibleFrom: "2026-01-01",
            eligibleTo: "",
            availableInAustralia: true,
            attributes: {
              veuProductCategoryNumber: "17A",
              watts: values.get(id).watts,
            },
          }));
          yielded += 1;
        }
      },
    },
  };
  return {
    definition: {
      registryCode,
      title: "Resumable VEU fixture",
      sources: [streamSource],
      async fetchSources() {
        fetchCalls += 1;
        return [{
          sourceKey,
          contentType: "application/json",
          bytes: new TextEncoder().encode(JSON.stringify({
            release,
            recordCount,
          })),
        }];
      },
    },
    fetchCalls: () => fetchCalls,
    nextRelease() {
      release += 1;
    },
    registryCode,
    sourceKey,
    sourceRecordKey,
  };
}

function persistedRefreshProgress(database, registryCode) {
  return database.prepare(`SELECT registry_code, snapshot_id, source_index,
      source_key, phase, supplement_batch_count, supplement_value_count,
      product_batch_count, product_record_count, last_product_record_key,
      revision, created_at, updated_at
    FROM compliance_official_product_refresh_progress
    WHERE registry_code = ?`).get(registryCode) || null;
}

test("streamed supplements seek each requested product through the complete primary key", async (t) => {
  let lookupPlan;
  const { database, d1, artifactStore } = fixture({
    onBind(sql, values) {
      if (!lookupPlan && sql.includes("SELECT staged.source_record_key, staged.value_json")) {
        lookupPlan = database.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values);
      }
    },
  });
  t.after(() => database.close());
  const harness = resumableStreamingHarness({ recordCount: 501 });
  const result = await syncOfficialProductRegistry(d1, harness.definition, {
    artifactStore,
    now: new Date("2026-08-01T00:00:00.000Z"),
  });
  assert.equal(result.recordCount, 501);
  assert.ok(lookupPlan?.some(({ detail }) =>
    /SEARCH staged USING PRIMARY KEY \(snapshot_id=\? AND source_key=\? AND source_record_key=\?\)/.test(detail),
  ), JSON.stringify(lookupPlan));
});

test("bounded streaming refresh resumes monotonically, activates, then finishes cleanup", async (t) => {
  const recordCount = 2_501;
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({ recordCount });
  const seed = await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-01T00:00:00.000Z"),
  });
  assert.equal(seed.changed, true);
  assert.equal(harness.fetchCalls(), 1);
  harness.nextRelease();

  const first = await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    maximumStreamingRecordsPerRun: 500,
    now: new Date("2026-08-02T00:00:00.000Z"),
  });
  assert.deepEqual({
    changed: first.changed,
    complete: first.complete,
    phase: first.phase,
    stagedRecordCount: first.stagedRecordCount,
    insertedThisRun: first.insertedThisRun,
  }, {
    changed: false,
    complete: false,
    phase: "supplements",
    stagedRecordCount: 0,
    insertedThisRun: 0,
  });
  assert.equal(harness.fetchCalls(), 2);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_artifacts WHERE snapshot_id = ?`)
    .get(first.snapshotId).count, 1);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_stream_values WHERE snapshot_id = ?`)
    .get(first.snapshotId).count, 0);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products WHERE snapshot_id = ?`)
    .get(first.snapshotId).count, 0);

  const progressHistory = [persistedRefreshProgress(
    database,
    harness.registryCode,
  )];
  assert.deepEqual({
    phase: progressHistory[0].phase,
    revision: progressHistory[0].revision,
    supplementValueCount: progressHistory[0].supplement_value_count,
    productRecordCount: progressHistory[0].product_record_count,
    lastProductRecordKey: progressHistory[0].last_product_record_key,
  }, {
    phase: "supplements",
    revision: 1,
    supplementValueCount: 0,
    productRecordCount: 0,
    lastProductRecordKey: "",
  });

  let activation = null;
  for (let invocation = 1; invocation <= 20; invocation += 1) {
    const result = await syncOfficialProductRegistry(d1, harness.definition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date(`2026-08-02T00:00:${String(invocation).padStart(2, "0")}.000Z`),
    });
    assert.equal(harness.fetchCalls(), 2, "resumption must use retained custody");
    assert.equal(database.prepare(`SELECT count(*) count
      FROM compliance_official_product_sync_runs
      WHERE registry_code = ? AND status = 'failed'`)
      .get(harness.registryCode).count, 0);
    assert.equal(database.prepare(`SELECT count(*) count
      FROM compliance_official_product_refresh_requests`).get().count, 0);
    const progress = persistedRefreshProgress(database, harness.registryCode);
    assert.ok(progress);
    progressHistory.push(progress);
    if (result.changed && result.phase === "cleanup") {
      activation = result;
      break;
    }
    assert.equal(result.changed, false);
    assert.equal(result.complete, false);
  }
  assert.ok(activation, "the bounded replay must reach activation");
  assert.notEqual(activation.snapshotId, seed.snapshotId);

  const phaseOrder = new Map([
    ["supplements", 0],
    ["products", 1],
    ["activate", 2],
    ["cleanup", 3],
  ]);
  for (let index = 1; index < progressHistory.length; index += 1) {
    const previous = progressHistory[index - 1];
    const current = progressHistory[index];
    assert.ok(current.revision > previous.revision);
    assert.ok(current.supplement_value_count >= previous.supplement_value_count);
    assert.ok(current.product_record_count >= previous.product_record_count);
    assert.ok(phaseOrder.get(current.phase) >= phaseOrder.get(previous.phase));
    if (current.product_record_count === 0) {
      assert.equal(current.last_product_record_key, "");
    } else {
      assert.equal(
        current.last_product_record_key,
        harness.sourceRecordKey(current.product_record_count - 1),
      );
    }
  }
  assert.equal(progressHistory.at(-1).phase, "cleanup");
  assert.equal(database.prepare(`SELECT id FROM
      compliance_official_product_snapshots
    WHERE registry_code = ? AND status = 'current'`)
    .get(harness.registryCode).id, activation.snapshotId);
  assert.equal(database.prepare(`SELECT status FROM
      compliance_official_product_snapshots WHERE id = ?`)
    .get(seed.snapshotId).status, "superseded");
  assert.equal(database.prepare(`SELECT count(*) count
      FROM compliance_official_products WHERE snapshot_id = ?`)
    .get(seed.snapshotId).count, recordCount);

  const firstCleanup = await syncOfficialProductRegistry(
    d1,
    harness.definition,
    {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date("2026-08-02T00:01:00.000Z"),
    },
  );
  assert.deepEqual({
    changed: firstCleanup.changed,
    complete: firstCleanup.complete,
    phase: firstCleanup.phase,
  }, { changed: false, complete: false, phase: "cleanup" });
  assert.equal(database.prepare(`SELECT count(*) count
      FROM compliance_official_products WHERE snapshot_id = ?`)
    .get(seed.snapshotId).count, recordCount - 2_000);
  assert.equal(harness.fetchCalls(), 2);

  const finalCleanup = await syncOfficialProductRegistry(
    d1,
    harness.definition,
    {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date("2026-08-02T00:01:01.000Z"),
    },
  );
  assert.deepEqual({
    changed: finalCleanup.changed,
    complete: finalCleanup.complete,
    phase: finalCleanup.phase,
  }, { changed: false, complete: true, phase: "complete" });
  assert.equal(persistedRefreshProgress(database, harness.registryCode), null);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_stream_values WHERE snapshot_id = ?`)
    .get(activation.snapshotId).count, 0);
  assert.equal(database.prepare(`SELECT count(*) count
      FROM compliance_official_products WHERE snapshot_id = ?`)
    .get(seed.snapshotId).count, 0);
  assert.equal(harness.fetchCalls(), 2);
});

test("cleanup that lost its activated current snapshot remains an integrity failure", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({
    recordCount: 501,
    sourceKey: "fixture-cleanup-current-integrity-veu",
  });
  await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-02T02:00:00.000Z"),
  });
  harness.nextRelease();
  let activation = null;
  for (let second = 0; second <= 10; second += 1) {
    const result = await syncOfficialProductRegistry(d1, harness.definition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date(`2026-08-03T02:00:${String(second).padStart(2, "0")}.000Z`),
    });
    if (result.changed && result.phase === "cleanup") {
      activation = result;
      break;
    }
  }
  assert.ok(activation);
  database.exec("DROP TRIGGER compliance_official_product_snapshots_transition_guard");
  database.prepare(`UPDATE compliance_official_product_snapshots
    SET status = 'superseded', superseded_at = ?, superseded_on = ?
    WHERE id = ? AND status = 'current'`)
    .run("2026-08-03T02:01:00.000Z", "2026-08-03", activation.snapshotId);

  await assert.rejects(
    syncOfficialProductRegistry(d1, harness.definition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date("2026-08-03T02:01:01.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_INTEGRITY_FAILED"),
  );
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 1);
});

test("a bounded deadline without new replay progress records failure and remains resumable", async (t) => {
  const recordCount = 1_001;
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({
    recordCount,
    sourceKey: "fixture-background-deadline-veu",
  });
  const seed = await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-02T01:00:00.000Z"),
  });
  harness.nextRelease();
  await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    maximumStreamingRecordsPerRun: 500,
    now: new Date("2026-08-03T01:00:00.000Z"),
  });
  const checkpoint = persistedRefreshProgress(database, harness.registryCode);
  assert.ok(checkpoint);

  const controller = new AbortController();
  controller.abort(CREDITEX_OFFICIAL_PRODUCT_BACKGROUND_TIMEOUT_REASON);
  await assert.rejects(syncOfficialProductRegistry(d1, harness.definition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date("2026-08-03T01:00:01.000Z"),
      signal: controller.signal,
    }), expectedError("OFFICIAL_PRODUCT_REFRESH_DEADLINE"));
  assert.deepEqual(persistedRefreshProgress(database, harness.registryCode), checkpoint);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 1);
  assert.equal(harness.fetchCalls(), 2);

  let activation = null;
  for (let second = 2; second <= 12; second += 1) {
    const result = await syncOfficialProductRegistry(d1, harness.definition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date(`2026-08-03T01:00:${String(second).padStart(2, "0")}.000Z`),
    });
    if (result.changed && result.phase === "cleanup") {
      activation = result;
      break;
    }
  }
  assert.ok(activation, "the retained replay must still activate");
  assert.notEqual(activation.snapshotId, seed.snapshotId);
  const cleanup = await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    maximumStreamingRecordsPerRun: 500,
    now: new Date("2026-08-03T01:01:00.000Z"),
  });
  assert.equal(cleanup.complete, true);
  assert.equal(cleanup.phase, "complete");
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 1);
  assert.equal(harness.fetchCalls(), 2);
});

test("a genuine custody error with retained replay progress still records failure", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({
    recordCount: 1_001,
    sourceKey: "fixture-genuine-retained-failure-veu",
  });
  await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-04T01:00:00.000Z"),
  });
  harness.nextRelease();
  const custody = await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    maximumStreamingRecordsPerRun: 500,
    now: new Date("2026-08-05T01:00:00.000Z"),
  });
  assert.ok(persistedRefreshProgress(database, harness.registryCode));
  const retained = database.prepare(`SELECT object_key FROM
      compliance_official_product_artifacts WHERE snapshot_id = ?`)
    .get(custody.snapshotId);
  artifactStore.objects.delete(retained.object_key);

  await assert.rejects(
    syncOfficialProductRegistry(d1, harness.definition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date("2026-08-05T01:00:01.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_CUSTODY_FAILED"),
  );
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 1);
});

test("a non-background cancellation with retained replay progress still records failure", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({
    recordCount: 1_001,
    sourceKey: "fixture-explicit-cancel-veu",
  });
  await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-06T01:00:00.000Z"),
  });
  harness.nextRelease();
  await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    maximumStreamingRecordsPerRun: 500,
    now: new Date("2026-08-07T01:00:00.000Z"),
  });
  const controller = new AbortController();
  controller.abort("operator-request-cancelled");

  await assert.rejects(
    syncOfficialProductRegistry(d1, harness.definition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date("2026-08-07T01:00:01.000Z"),
      signal: controller.signal,
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_UNAVAILABLE"),
  );
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 1);
});

test("a lost response after a committed replay quantum resumes without duplicate products", async (t) => {
  const recordCount = 1_201;
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({
    recordCount,
    sourceKey: "fixture-lost-response-veu",
  });
  const run = (databaseBinding, second) => syncOfficialProductRegistry(
    databaseBinding,
    harness.definition,
    {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      maximumStreamingRecordsPerRun: 500,
      now: new Date(`2026-08-03T00:00:${String(second).padStart(2, "0")}.000Z`),
    },
  );

  const custody = await run(d1, 0);
  assert.equal(custody.phase, "supplements");
  await run(d1, 1);
  await run(d1, 2);
  assert.deepEqual({
    phase: persistedRefreshProgress(database, harness.registryCode).phase,
    supplementValueCount: persistedRefreshProgress(
      database,
      harness.registryCode,
    ).supplement_value_count,
    productRecordCount: persistedRefreshProgress(
      database,
      harness.registryCode,
    ).product_record_count,
  }, {
    phase: "supplements",
    supplementValueCount: 1_000,
    productRecordCount: 0,
  });

  let responseLost = false;
  const lossyD1 = {
    prepare(sql) {
      return d1.prepare(sql);
    },
    async batch(statements) {
      const result = await d1.batch(statements);
      const committedProductQuantum = statements.some((statement) => (
        statement.sql.includes("INSERT INTO compliance_official_products")
      )) && statements.some((statement) => (
        statement.sql.includes("product_record_count = ?")
      ));
      if (!responseLost && committedProductQuantum) {
        responseLost = true;
        throw new CreditexOfficialProductError(
          "OFFICIAL_PRODUCT_REFRESH_IN_PROGRESS",
          409,
          "The committed Worker response was lost.",
        );
      }
      return result;
    },
  };
  await assert.rejects(
    run(lossyD1, 3),
    expectedError("OFFICIAL_PRODUCT_REFRESH_IN_PROGRESS"),
  );
  assert.equal(responseLost, true);
  const committed = persistedRefreshProgress(database, harness.registryCode);
  assert.deepEqual({
    phase: committed.phase,
    productRecordCount: committed.product_record_count,
    lastProductRecordKey: committed.last_product_record_key,
  }, {
    phase: "products",
    productRecordCount: 500,
    lastProductRecordKey: harness.sourceRecordKey(499),
  });
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_products WHERE snapshot_id = ?`)
    .get(custody.snapshotId).count, 500);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 0);

  let activation = null;
  for (let second = 4; second <= 10; second += 1) {
    const result = await run(d1, second);
    if (result.changed && result.phase === "cleanup") {
      activation = result;
      break;
    }
  }
  assert.ok(activation);
  const cleanup = await run(d1, 11);
  assert.equal(cleanup.complete, true);
  assert.equal(cleanup.phase, "complete");
  assert.equal(harness.fetchCalls(), 1);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 0);
  const finalCounts = database.prepare(`SELECT count(*) count,
      count(DISTINCT source_record_key) distinct_count
    FROM compliance_official_products WHERE snapshot_id = ?`)
    .get(activation.snapshotId);
  assert.equal(finalCounts.count, recordCount);
  assert.equal(finalCounts.distinct_count, recordCount);
});

test("a persisted cursor with the wrong exact last key fails closed", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({
    recordCount: 1_201,
    sourceKey: "fixture-wrong-cursor-veu",
  });
  const seed = await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-04T00:00:00.000Z"),
  });
  harness.nextRelease();
  const run = (second) => syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    maximumStreamingRecordsPerRun: 500,
    now: new Date(`2026-08-05T00:00:${String(second).padStart(2, "0")}.000Z`),
  });
  const custody = await run(0);
  for (let second = 1; second <= 6; second += 1) {
    await run(second);
    if (
      persistedRefreshProgress(database, harness.registryCode)
        ?.product_record_count >= 500
    ) break;
  }
  const beforeCorruption = persistedRefreshProgress(
    database,
    harness.registryCode,
  );
  assert.equal(beforeCorruption.product_record_count, 500);
  assert.equal(
    beforeCorruption.last_product_record_key,
    harness.sourceRecordKey(499),
  );
  database.exec(
    "DROP TRIGGER compliance_official_product_refresh_progress_transition_guard",
  );
  database.prepare(`UPDATE compliance_official_product_refresh_progress
    SET last_product_record_key = ? WHERE registry_code = ?`)
    .run(harness.sourceRecordKey(0), harness.registryCode);

  await assert.rejects(
    run(7),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_INTEGRITY_FAILED"),
  );
  assert.equal(database.prepare(`SELECT id FROM
      compliance_official_product_snapshots
    WHERE registry_code = ? AND status = 'current'`)
    .get(harness.registryCode).id, seed.snapshotId);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_snapshots
    WHERE registry_code = ? AND status = 'staging'`)
    .get(harness.registryCode).count, 0);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'success'`)
    .get(harness.registryCode).count, 1);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 1);
  assert.equal(custody.snapshotId === seed.snapshotId, false);
});

test("a non-boundary legacy replay cannot bootstrap over the prior current snapshot", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const harness = resumableStreamingHarness({
    recordCount: 1_201,
    sourceKey: "fixture-legacy-boundary-veu",
  });
  const seed = await syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-06T00:00:00.000Z"),
  });
  harness.nextRelease();
  const run = (second) => syncOfficialProductRegistry(d1, harness.definition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    maximumStreamingRecordsPerRun: 500,
    now: new Date(`2026-08-07T00:00:${String(second).padStart(2, "0")}.000Z`),
  });
  const custody = await run(0);
  for (let second = 1; second <= 6; second += 1) {
    await run(second);
    if (
      persistedRefreshProgress(database, harness.registryCode)
        ?.product_record_count >= 500
    ) break;
  }
  assert.equal(
    persistedRefreshProgress(database, harness.registryCode)
      .product_record_count,
    500,
  );
  database.prepare(`DELETE FROM compliance_official_product_refresh_progress
    WHERE registry_code = ?`).run(harness.registryCode);
  database.prepare(`DELETE FROM compliance_official_products
    WHERE id = (
      SELECT id FROM compliance_official_products
      WHERE snapshot_id = ? ORDER BY rowid DESC LIMIT 1
    )`).run(custody.snapshotId);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_products WHERE snapshot_id = ?`)
    .get(custody.snapshotId).count, 499);

  await assert.rejects(
    run(7),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_INTEGRITY_FAILED"),
  );
  assert.equal(database.prepare(`SELECT id FROM
      compliance_official_product_snapshots
    WHERE registry_code = ? AND status = 'current'`)
    .get(harness.registryCode).id, seed.snapshotId);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_snapshots
    WHERE registry_code = ? AND status = 'staging'`)
    .get(harness.registryCode).count, 0);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'success'`)
    .get(harness.registryCode).count, 1);
  assert.equal(database.prepare(`SELECT count(*) count FROM
      compliance_official_product_sync_runs
    WHERE registry_code = ? AND status = 'failed'`)
    .get(harness.registryCode).count, 1);
});

test("automatic GEMS publishes only reconciled files and enforces market evidence for all eleven categories", async t => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const prefixes = ["AAC", "AHW", "AGW", "ACC", "ARF", "ATV", "ACD", "APP", "AEM", "ARC", "ACH"];
  const files = new Map();
  const registry = CREDITEX_GEMS_PRODUCT_REGISTRY;
  registry.sources.forEach((source, index) => {
    const schema = GEMS_PRODUCT_SOURCES.find(s => s.sourceKey === source.sourceKey);
    const [registration, brand, model] = schema.identityFields;
    const market = schema.expectedFields.find(field => /^(Sold_in|SoldIn|Available)$/.test(field));
    const code = prefixes[index].slice(1);
    const rows = [
      ["A", "", "1234"], ["A", "", "123456789"], ["Z", "Australia", "1235"],
      ["A", "New Zealand", "1236"], ["Z", "", "1237"], ["N", "", "123456788"],
      ["A", "", "1238"], ["A", "", "BROKEN"],
    ].map(([country, sold, suffix], i) => {
      const row = {
        [registration]: country + code + suffix, [brand]: "Example", [model]: "Unit" + i,
        [market]: sold, SubmitStatus: "Approved", "Effective date": "2026-01-01",
        [schema.eligibleToField]: i === 6 ? "2026-12-17" : "2026-12-18",
      };
      return schema.expectedFields.map(name => row[name] || "").join(",");
    });
    const extra = Array.from({ length: schema.minimumRecords - rows.length }, (_, i) =>
      rows[4].replace("Unit4", "NZ" + i));
    files.set(source.url, [schema.expectedFields.join(","), ...rows, ...extra].join("\n"));
  });
  const now = new Date("2026-12-18T00:00:00Z");
  const run = () => syncOfficialProductRegistry(d1, registry, {
    now, automaticGemsStep: true, artifactStore,
    fetchImpl: async url => new Response(files.get(url), { headers: { "content-type": "text/csv" } }),
  });
  assert.equal((await run()).stagedRecordCount, 0);
  let total = 0;
  assert.equal(registry.sources.length, 11);
  for (const source of registry.sources) {
    total += source.minimumRecords;
    assert.equal((await run()).stagedRecordCount, total);
    const status = await loadOfficialProductRegistryStatus(d1, "gems-products", { now, includeRefreshProgress: true });
    assert.equal(status.snapshotId, null);
    assert.equal(status.refreshProgress.stagedRecordCount, total);
  }
  assert.equal((await run()).changed, true);
  const installationDate = "2026-12-18";
  const selectedProductIds = {};
  for (const { productKind } of registry.sources) {
    const result = await searchOfficialProducts(d1, { installationDate, productKind, brand: "Example" }, { now });
    assert.deepEqual(result.products.map(p => p.model), ["Unit0", "Unit1", "Unit2"], productKind);
    assert.equal(result.facets.models.length, 3);
    assert.equal(result.products[0].attributes.sourceSoldIn, null);
    assert.equal(result.products[0].attributes.gemsAustralianMarketBasis, "registration");
    selectedProductIds[productKind] = result.products[0].id;
    const rejected = database.prepare("SELECT source_key, source_record_key FROM compliance_official_products WHERE product_kind=? AND model='Unit3'").get(productKind);
    await assert.rejects(validateOfficialProductSelections(d1, {
      installationDate, requiredKinds: [productKind],
      selectedProductIds: { [productKind]: stableProductId(rejected.source_key, rejected.source_record_key) },
    }, { now }), { code: "OFFICIAL_PRODUCT_NOT_ELIGIBLE" });
  }
  const verified = await validateOfficialProductSelections(d1, {
    installationDate, requiredKinds: Object.keys(selectedProductIds), selectedProductIds,
  }, { now });
  assert.equal(verified.selections.length, 11);
});

test("signed GEMS steps keep one baseline, reviewer and manifest until the final atomic publication", async t => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const key = "fixture-gems-ac";
  const extra = "fixture-gems-second";
  const registry = { ...gemsDefinition, sources: [...gemsDefinition.sources, { ...gemsDefinition.sources[0], sourceKey: extra, url: "https://example.test/" + extra }] };
  const second = rows[key].map(row => ({ ...row, sourceKey: extra }));
  const baseline = await syncOfficialProductRegistry(d1, registry, {
    artifactStore, fetchImpl: fetchFixture({ [extra]: second }), now: new Date("2026-08-08T03:00:00Z"),
  });
  let allowed = true;
  const approval = {
    reviewedByUid: "admin", reviewNote: "Reviewed the exact two lists against the official feeds.",
    gemsAdmin: { membershipId: "member", organisationId: "creditex", recheck: async () => allowed },
    sources: [{ sourceKey: key, previousRecordCount: 3, acceptedRecordCount: 2 }],
  };
  const now = new Date("2026-08-09T03:00:00Z");
  const run = (gemsReviewStep, changes = {}) => syncOfficialProductRegistry(d1, registry, {
    artifactStore, now, reviewedCountDecrease: approval, gemsReviewStep,
    fetchImpl: gemsReviewStep === "start" ? fetchFixture({ [key]: rows[key].slice(0, 2), [extra]: second })
      : async () => assert.fail("continuations must use the same retained official files"),
    ...changes,
  });
  const active = async () => (await loadOfficialProductRegistryStatus(d1, "gems-products")).snapshotId;
  const first = await run("start");
  assert.equal(first.stagedRecordCount, 0);
  const token = first.gemsReviewStep;
  await assert.rejects(syncOfficialProductRegistry(d1, registry, {
    automaticGemsStep: true, artifactStore, now,
  }), { code: "OFFICIAL_PRODUCT_REFRESH_IN_PROGRESS" });
  await assert.rejects(run(token, { automaticGemsStep: true }), /Invalid automatic GEMS refresh/);
  assert.match(token, /^[a-f0-9]{64}$/);
  await assert.rejects(run("invalid"), /Invalid GEMS review step/);
  await assert.rejects(run(token, { reviewedCountDecrease: { ...approval, reviewedByUid: "other" } }), /review changed/);
  await assert.rejects(run(token, { now: new Date("2026-08-09T04:00:00Z") }), /expired/);
  assert.equal((await run(token)).stagedRecordCount, 2);
  assert.equal(await active(), baseline.snapshotId);
  assert.equal((await run(token)).stagedRecordCount, 5);
  allowed = false;
  await assert.rejects(run(token), /administrator access changed/);
  assert.equal(await active(), baseline.snapshotId);
  allowed = true;
  const start = await run("start");
  await assert.rejects(run(token), /review changed/);
  for (const count of [2, 5]) {
    const result = await run(start.gemsReviewStep);
    assert.equal(result.stagedRecordCount, count);
    assert.equal(result.complete, false);
    assert.equal(await active(), baseline.snapshotId);
  }
  database.prepare(`INSERT INTO compliance_official_product_refresh_requests
    (registry_code, requested_at, not_before, updated_at) VALUES ('gems-products', ?, ?, ?)`)
    .run(now.toISOString(), now.toISOString(), now.toISOString());
  const done = await run(start.gemsReviewStep);
  assert.equal(database.prepare("SELECT count(*) n FROM compliance_official_product_refresh_requests").get().n, 0);
  assert.equal(done.reviewedCountDecrease, true);
  assert.equal(await active(), start.snapshotId);
  await assert.rejects(run(start.gemsReviewStep), /expired/);
  const status = await loadOfficialProductRegistryStatus(d1, "gems-products", { now });
  assert.equal(status.lastAttempt.status, "success");
  const receipt = database.prepare("SELECT message FROM compliance_official_product_sync_runs WHERE snapshot_id=?").get(done.snapshotId);
  assert.deepEqual(JSON.parse(receipt.message).sources, approval.sources);
});

test("GEMS carries missing dates across superseded snapshots using keyed history lookups", async t => {
  const lookups = [];
  const { database, d1, artifactStore } = fixture({
    onBind(sql, values) {
      if (sql.includes("AS carried_start")) lookups.push({ sql, values });
    },
  });
  t.after(() => database.close());
  const registry = { ...gemsDefinition, sources: [{ ...gemsDefinition.sources[0], maximumBytes: 500_000 }] };
  const refresh = (day, first) => syncOfficialProductRegistry(d1, registry, {
    artifactStore,
    now: new Date("2026-08-" + day + "T00:00:00Z"),
    fetchImpl: fetchFixture({
      "fixture-gems-ac": Array.from({ length: 501 }, (_, index) => ({
        ...rows["fixture-gems-ac"][0],
        sourceRecordKey: index === 0 ? first : "unit-" + index,
        eligibleFrom: "",
      })),
    }),
  });
  await refresh("08", "returning");
  await refresh("09", "temporary");
  const active = await refresh("10", "returning");
  const result = database.prepare(`SELECT eligible_from, count(*) AS n FROM compliance_official_products
    WHERE snapshot_id = ? GROUP BY eligible_from`).all(active.snapshotId);
  assert.deepEqual(result.map(row => [row.eligible_from, row.n]), [["2026-08-08", 501]]);
  assert.equal(lookups.length, 4);
  for (const { sql, values } of lookups) {
    const plan = database.prepare("EXPLAIN QUERY PLAN " + sql).all(...values);
    assert.ok(plan.some(row => /SEARCH product .*source_record_idx .*snapshot_id=.*source_key=.*source_record_key=/.test(row.detail)));
    assert.ok(plan.some(row => /LIST SUBQUERY/.test(row.detail)), "collect keys once outside the product lookup");
  }
});

test("GEMS rejects a publisher outage page and refreshes only after the feed returns", async t => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const acceptedAt = new Date("2026-12-23T00:00:00Z");
  const accepted = await syncOfficialProductRegistry(d1, gemsDefinition, {
    artifactStore, fetchImpl: fetchFixture(), now: acceptedAt,
  });
  const now = new Date("2026-12-30T00:00:00Z");
  const refresh = fetchImpl => syncOfficialProductRegistry(d1, gemsDefinition, {
    artifactStore, automaticGemsStep: true, fetchImpl, now,
  });
  await assert.rejects(refresh(async () => new Response("<html>Maintenance</html>", {
    status: 503, headers: { "content-type": "text/html" },
  })), expectedError("OFFICIAL_PRODUCT_SOURCE_UNAVAILABLE"));
  const status = await loadOfficialProductRegistryStatus(d1, "gems-products", { now });
  assert.equal(status.lastAttempt.status, "failed");
  assert.match(status.lastAttempt.message, /HTTP 503/);
  assert.doesNotMatch(status.lastAttempt.message, /Maintenance/);
  assert.equal(status.status, "stale");
  assert.equal(status.lastCheckedAt, acceptedAt.toISOString());
  assert.equal(status.snapshotId, accepted.snapshotId);
  assert.equal(status.sourceSha256, accepted.sourceSha256);
  await refresh(fetchFixture());
  const recovered = await loadOfficialProductRegistryStatus(d1, "gems-products", { now });
  assert.equal(recovered.status, "current");
  assert.equal(recovered.lastAttempt.status, "unchanged");
  assert.equal(recovered.lastCheckedAt, now.toISOString());
  assert.equal(recovered.snapshotId, accepted.snapshotId);
});

test("an interrupted GEMS write preserves the accepted snapshot and reports a safe failure stage", async t => {
  let writes = 0;
  const { database, d1, artifactStore } = fixture({
    onBatch(statements) {
      if (statements.some(stmt => stmt.sql.includes("INSERT INTO compliance_official_products (")) && ++writes === 3) {
        throw new Error("D1_ERROR: D1 DB is overloaded. private binding details");
      }
    },
  });
  t.after(() => database.close());
  const previous = await syncOfficialProductRegistry(d1, gemsDefinition, { artifactStore, fetchImpl: fetchFixture() });
  const large = Array.from({ length: 260 }, (_, i) => ({
    ...rows["fixture-gems-ac"][0], sourceRecordKey: "fixture-" + i, model: "Unit-" + i,
  }));
  const registry = { ...gemsDefinition, sources: [{ ...gemsDefinition.sources[0], maximumBytes: 500_000 }] };
  await assert.rejects(syncOfficialProductRegistry(d1, registry, {
    artifactStore, fetchImpl: fetchFixture({ "fixture-gems-ac": large }),
  }), error => error.status === 503 && /writing fixture-gems-ac .*database busy/.test(error.message)
    && !error.message.includes("private binding"));
  assert.equal(writes, 3);
  const status = await loadOfficialProductRegistryStatus(d1, "gems-products");
  assert.equal(status.snapshotId, previous.snapshotId);
  assert.equal(status.lastAttempt.status, "failed");
  assert.doesNotMatch(status.lastAttempt.message, /private binding/);
  assert.equal(database.prepare("SELECT count(*) n FROM compliance_official_products").get().n, previous.recordCount);
});

test("product staging keeps every D1 JSON binding below the governed byte budget", async () => {
  const encoder = new TextEncoder();
  const insertPayloads = [];
  const insertBatches = [];
  let historicalLookupCount = 0;
  const { d1, artifactStore } = fixture({
    onBind(sql, values) {
      if (
        sql.includes("WITH requested AS")
        && sql.includes("JOIN compliance_official_products product")
      ) {
        historicalLookupCount += 1;
      }
      if (
        sql.includes("INSERT INTO compliance_official_products")
        && sql.includes("FROM json_each(?)")
      ) {
        const payload = String(values[0]);
        const byteLength = encoder.encode(payload).byteLength;
        const parsedRows = JSON.parse(payload);
        assert.ok(byteLength <= 2_000_000, "the D1 binding limit was exceeded");
        insertPayloads.push({
          byteLength,
          rowCount: parsedRows.length,
          hasRawAttributes: parsedRows.some((row) => "attributes" in row),
        });
      }
    },
    onBatch(statements) {
      const inserts = statements.filter((statement) => (
        statement.sql.includes("INSERT INTO compliance_official_products")
        && statement.sql.includes("FROM json_each(?)")
      ));
      if (inserts.length > 0) {
        insertBatches.push({
          statementCount: inserts.length,
          bindBytes: inserts.reduce(
            (total, statement) => total
              + encoder.encode(String(statement.values[0])).byteLength,
            0,
          ),
          rowCount: inserts.reduce(
            (total, statement) => total
              + JSON.parse(String(statement.values[0])).length,
            0,
          ),
        });
      }
    },
  });
  const largeRecords = Array.from({ length: 1_001 }, (_, index) => ({
    sourceKey: "fixture-gems-large",
    sourceRecordKey: `GEMS-LARGE-${String(index).padStart(4, "0")}`,
    productKind: "air_conditioner",
    manufacturer: "",
    brand: "Efficient Air",
    model: `AC-${String(index).padStart(4, "0")}`,
    series: "Large governed staging fixture",
    registrationNumber: `GEMS-LARGE-${index}`,
    certificateNumber: "",
    approvalStatus: "approved",
    eligibleFrom: "2026-01-01",
    eligibleTo: "2030-12-31",
    availableInAustralia: true,
    attributes: { governedTechnicalPayload: "x".repeat(8_000) },
  }));
  const largeSource = {
    ...source(
      "fixture-gems-large",
      "air_conditioner",
      "gems-products",
    ),
    minimumRecords: 1,
    maximumBytes: 12_000_000,
  };
  const largeDefinition = {
    registryCode: "gems-products",
    title: "Large fixture official GEMS products",
    sources: [largeSource],
  };

  const result = await syncOfficialProductRegistry(d1, largeDefinition, {
    fetchImpl: fetchFixture({ "fixture-gems-large": largeRecords }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  assert.equal(result.changed, true);
  assert.equal(result.recordCount, largeRecords.length);
  assert.equal(historicalLookupCount, 0);
  assert.ok(insertPayloads.length > 4);
  assert.ok(insertBatches.length >= 2);
  assert.ok(Math.max(...insertPayloads.map(({ byteLength }) => byteLength)) <= 1_500_000);
  assert.ok(Math.max(...insertPayloads.map(({ rowCount }) => rowCount)) <= 500);
  assert.ok(Math.max(...insertBatches.map(({ statementCount }) => statementCount)) <= 4);
  assert.ok(Math.max(...insertBatches.map(({ bindBytes }) => bindBytes)) <= 6_000_000);
  assert.ok(insertBatches.some(({ statementCount }) => statementCount > 1));
  assert.ok(insertBatches.every(batch => batch.rowCount <= 250 && batch.bindBytes <= 800_000));
  assert.ok(insertPayloads.every(payload => payload.byteLength <= 400_000));
  assert.equal(
    insertBatches.reduce((total, { statementCount }) => total + statementCount, 0),
    insertPayloads.length,
  );
  assert.equal(
    insertBatches.reduce((total, { rowCount }) => total + rowCount, 0),
    largeRecords.length,
  );
  assert.equal(insertPayloads.some(({ hasRawAttributes }) => hasRawAttributes), false);
  assert.equal(
    insertPayloads.reduce((total, { rowCount }) => total + rowCount, 0),
    largeRecords.length,
  );
});

test("75,492-row VEU refresh carries current versions inside bounded D1 inserts", async (t) => {
  const recordCount = 75_492;
  const sourceKey = "fixture-veu-scale";
  const currentSnapshotId = "seed-veu-current";
  const encoder = new TextEncoder();
  let standaloneCurrentVersionLookups = 0;
  let insertedRows = 0;
  const insertBatches = [];
  const { database, d1, artifactStore } = fixture({
    onBind(sql, values) {
      if (
        sql.includes("WITH requested AS")
        && sql.includes("product.registry_effective_from")
      ) {
        standaloneCurrentVersionLookups += 1;
      }
      if (
        sql.includes("INSERT INTO compliance_official_products")
        && sql.includes("FROM json_each(?)")
      ) {
        const payload = String(values[0]);
        assert.ok(
          encoder.encode(payload).byteLength <= 1_500_000,
          "the D1 insert binding budget was exceeded",
        );
        insertedRows += JSON.parse(payload).length;
      }
    },
    onBatch(statements) {
      const inserts = statements.filter((statement) => (
        statement.sql.includes("INSERT INTO compliance_official_products")
        && statement.sql.includes("FROM json_each(?)")
      ));
      if (inserts.length > 0) {
        insertBatches.push(inserts);
      }
    },
  });
  t.after(() => database.close());

  database.prepare(`INSERT INTO compliance_official_product_snapshots (
    id, registry_code, contract, source_manifest_json, source_sha256,
    source_count, record_count, status, created_at, activated_at, activated_on,
    superseded_at, superseded_on
  ) VALUES (?, 'veu-approved-products', 'creditex-official-products/v1',
    '{}', ?, 1, ?, 'staging', ?, NULL, NULL, NULL, NULL)`)
    .run(
      currentSnapshotId,
      "0".repeat(64),
      recordCount,
      "2026-08-01T00:00:00.000Z",
    );
  database.prepare(`WITH RECURSIVE sequence(value) AS (
      SELECT 0
      UNION ALL
      SELECT value + 1 FROM sequence WHERE value + 1 < ?
    )
    INSERT INTO compliance_official_products (
      id, snapshot_id, source_key, source_record_key, product_kind,
      manufacturer, brand, model, series, registration_number,
      certificate_number, approval_status, eligible_from, eligible_to,
      available_in_australia, registry_effective_from, search_text,
      attributes_json
    ) SELECT
      ? || ':' || ? || ':VEU-' || printf('%05d', value),
      ?, ?, 'VEU-' || printf('%05d', value),
      'veu_shower_rose', '', 'Scale',
      'Scale model ' || printf('%05d', value), '',
      'VEU-' || printf('%05d', value), '', 'approved',
      '2025-01-01', '', 1, '2025-01-01',
      'scale scale model ' || printf('%05d', value)
        || ' veu-' || printf('%05d', value),
      '{"veuProductCategoryNumber":"17A","watts":400}'
    FROM sequence`)
    .run(
      recordCount,
      currentSnapshotId,
      sourceKey,
      currentSnapshotId,
      sourceKey,
    );
  database.prepare(`INSERT INTO compliance_official_product_artifacts (
    id, snapshot_id, source_key, source_url, source_sha256, content_type,
    byte_length, record_count, object_key, created_at
  ) VALUES (?, ?, ?, ?, ?, 'application/json', 1, ?, ?, ?)`)
    .run(
      `${currentSnapshotId}:${sourceKey}`,
      currentSnapshotId,
      sourceKey,
      `https://example.test/${sourceKey}`,
      "1".repeat(64),
      recordCount,
      `creditex/official-products/${"a".repeat(64)}`,
      "2026-08-01T00:00:00.000Z",
    );
  database.prepare(`UPDATE compliance_official_product_snapshots
    SET status = 'current', activated_at = ?, activated_on = ?
    WHERE id = ?`)
    .run("2026-08-01T00:00:00.000Z", "2026-08-01", currentSnapshotId);

  let sourceBytes = encoder.encode(JSON.stringify(Array.from(
    { length: recordCount },
    (_, index) => {
      const suffix = String(index).padStart(5, "0");
      return {
        sourceKey,
        sourceRecordKey: `VEU-${suffix}`,
        productKind: "veu_shower_rose",
        manufacturer: "",
        brand: "Scale",
        model: `Scale model ${suffix}`,
        series: "",
        registrationNumber: `VEU-${suffix}`,
        certificateNumber: "",
        approvalStatus: "approved",
        eligibleFrom: "2025-01-01",
        eligibleTo: "",
        availableInAustralia: true,
        attributes: {
          veuProductCategoryNumber: "17A",
          watts: index === recordCount - 1 ? 401 : 400,
        },
      };
    },
  )));
  const veuScaleSource = {
    registryCode: "veu-approved-products",
    sourceKey,
    productKinds: ["veu_shower_rose"],
    url: `https://example.test/${sourceKey}`,
    minimumRecords: recordCount,
    maximumBytes: 100_000_000,
    expectedContentTypes: ["application/json"],
    accept: "application/json",
    licence: "fixture official licence",
    productionMode: "automatic",
    requiresOfficialEligibleFrom: true,
    parse(bytes) {
      return JSON.parse(new TextDecoder().decode(bytes));
    },
  };
  const result = await syncOfficialProductRegistry(d1, {
    registryCode: "veu-approved-products",
    title: "75,492-row VEU scale fixture",
    sources: [veuScaleSource],
    async fetchSources() {
      return [{
        sourceKey,
        contentType: "application/json",
        bytes: sourceBytes,
      }];
    },
  }, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-09T00:00:00.000Z"),
  });
  sourceBytes = new Uint8Array();

  assert.equal(result.changed, true);
  assert.equal(result.recordCount, recordCount);
  assert.equal(standaloneCurrentVersionLookups, 0);
  assert.equal(insertedRows, recordCount);
  assert.equal(insertBatches.length, Math.ceil(recordCount / (500 * 4)));
  assert.ok(insertBatches.every((batch) => batch.length <= 4));
  assert.ok(insertBatches.every((batch) => (
    batch.reduce((total, statement) => total
      + encoder.encode(String(statement.values[0])).byteLength, 0)
      <= 6_000_000
  )));
  const effectiveStarts = database.prepare(`SELECT registry_effective_from, count(*) count
    FROM compliance_official_products
    WHERE snapshot_id = ?
    GROUP BY registry_effective_from
    ORDER BY registry_effective_from`).all(result.snapshotId);
  assert.deepEqual(effectiveStarts.map((row) => ({ ...row })), [
    { registry_effective_from: "2025-01-01", count: recordCount - 1 },
    { registry_effective_from: "2026-08-09", count: 1 },
  ]);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products
    WHERE snapshot_id = ?`).get(currentSnapshotId).count, 1);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products`).get().count, recordCount + 1);
});

test("GEMS exposes only approved status while retaining approved historical versions", async () => {
  const { d1, artifactStore } = fixture();
  const initiallyApproved = rows["fixture-gems-ac"].map((row) => (
    row.model === "AC-002" ? { ...row, approvalStatus: "approved" } : row
  ));
  const first = await syncOfficialProductRegistry(d1, gemsDefinition, {
    fetchImpl: fetchFixture({ "fixture-gems-ac": initiallyApproved }),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const initial = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-08-08",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.deepEqual(
    initial.products.map(({ model }) => model),
    ["AC-001", "AC-002"],
  );

  await syncOfficialProductRegistry(d1, gemsDefinition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-10T00:00:00.000Z"),
  });
  const historical = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-08-09",
    query: "ac-002",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(historical.products.length, 1);
  assert.equal(historical.products[0].approvalStatus, "approved");
  assert.equal(historical.products[0].snapshotId, first.snapshotId);
  const historicalSelection = await validateOfficialProductSelections(d1, {
    installationDate: "2026-08-09",
    requiredKinds: ["air_conditioner"],
    selectedProductIds: { air_conditioner: historical.products[0].id },
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(historicalSelection.selections.length, 1);

  for (const model of ["AC-002", "AC-003"]) {
    const current = await searchOfficialProducts(d1, {
      productKind: "air_conditioner",
      installationDate: "2026-08-10",
      query: model.toLowerCase(),
    }, { now: new Date("2026-08-10T01:00:00.000Z") });
    assert.equal(current.products.length, 0);
    const sourceRecordKey = model === "AC-002"
      ? "AC-002|Superseded"
      : "AC-003|Pending";
    await assert.rejects(
      validateOfficialProductSelections(d1, {
        installationDate: "2026-08-10",
        requiredKinds: ["air_conditioner"],
        selectedProductIds: {
          air_conditioner: stableProductId("fixture-gems-ac", sourceRecordKey),
        },
      }, { now: new Date("2026-08-10T01:00:00.000Z") }),
      expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"),
    );
  }
});

test("GEMS retains superseded rows without registration numbers but rejects their selection", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const officialSource = {
    ...ARCHIVED_GEMS_PRODUCT_SOURCES.find(({ sourceKey }) => sourceKey === "gems-air-conditioners"),
    minimumRecords: 2,
    maximumRecords: 10,
  };
  const records = [
    {
      Brand: "Fixture Air",
      Model_No: "CURRENT-5",
      Sold_in: "Australia",
      Submit_ID: "900001",
      SubmitStatus: "Approved",
      ExpDate: "2030-08-08",
      GrandDate: "2026-08-08",
      "Availability Status": "Available",
      "Registration Number": "ZAC900001",
    },
    {
      Brand: "Fixture Air",
      Model_No: "SUPERSEDED-8",
      Sold_in: "Australia",
      Submit_ID: "900002",
      SubmitStatus: "Superseded",
      ExpDate: "2030-08-08",
      GrandDate: "2026-08-08",
      "Availability Status": "Available",
      "Registration Number": "",
    },
  ];
  const bytes = new TextEncoder().encode([
    officialSource.expectedFields.join(","),
    ...records.map((values) => officialSource.expectedFields.map(
      (field) => values[field] ?? "",
    ).join(",")),
    "",
  ].join("\r\n"));
  const parsed = parseOfficialProductSource(officialSource, bytes, "text/csv");
  assert.equal(parsed[1].registrationNumber, null);
  assert.equal(parsed[1].approvalStatus, "Superseded");
  const registry = {
    registryCode: "gems-products",
    title: "Fixture GEMS register",
    sources: [{
      ...source(officialSource.sourceKey, "air_conditioner", "gems-products"),
      expectedContentTypes: ["text/csv"],
      accept: "text/csv",
      parse: (sourceBytes, contentType) => parseOfficialProductSource(
        officialSource, sourceBytes, contentType,
      ).map((record) => ({
        ...record,
        manufacturer: record.manufacturer || "",
        brand: record.brand || "",
        series: record.series || "",
        registrationNumber: record.registrationNumber || "",
        certificateNumber: record.certificateNumber || "",
        eligibleFrom: record.eligibleFrom || "",
        eligibleTo: record.eligibleTo || "",
      })),
    }],
  };
  await syncOfficialProductRegistry(d1, registry, {
    artifactStore,
    fetchImpl: async () => new Response(bytes, {
      headers: { "Content-Type": "text/csv" },
    }),
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  assert.equal(database.prepare("SELECT count(*) count FROM compliance_official_products").get().count, 2);
  const retained = database.prepare(`SELECT id, approval_status, registration_number
    FROM compliance_official_products WHERE model = 'SUPERSEDED-8'`).get();
  assert.equal(retained.approval_status, "superseded");
  assert.equal(retained.registration_number, "");
  const current = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-08-08",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.deepEqual(current.products.map(({ model }) => model), ["CURRENT-5"]);
  await assert.rejects(validateOfficialProductSelections(d1, {
    installationDate: "2026-08-08",
    requiredKinds: ["air_conditioner"],
    selectedProductIds: {
      air_conditioner: stableProductId(parsed[1].sourceKey, parsed[1].sourceRecordKey),
    },
  }, { now: new Date("2026-08-08T01:00:00.000Z") }), expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"));
});

test("changed refreshes retain historical deltas and prune unchanged product copies", async () => {
  const { database, d1, artifactStore } = fixture();
  const first = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const unchanged = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-09T00:00:00.000Z"),
  });
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.snapshotId, first.snapshotId);

  const changedRows = structuredClone(rows["fixture-pv"]);
  changedRows[0].model = "Panel 401";
  changedRows[0].sourceRecordKey = "PV-001|Maker|Panel 401";
  const changed = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture({ "fixture-pv": changedRows }), artifactStore,
    now: new Date("2026-08-10T00:00:00.000Z"),
  });
  assert.equal(changed.changed, true);
  assert.notEqual(changed.snapshotId, first.snapshotId);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_snapshots`).get().count, 2);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products`).get().count, 5);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_artifacts`).get().count, 4);
  assert.equal(artifactStore.objects.size, 3);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products WHERE snapshot_id = ?`)
    .get(first.snapshotId).count, 1);

  const historical = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-09",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(historical.products.length, 1);
  assert.equal(historical.products[0].snapshotId, first.snapshotId);
  const historicalSelection = await validateOfficialProductSelections(d1, {
    installationDate: "2026-08-09",
    requiredKinds: ["pv_module"],
    selectedProductIds: { pv_module: historical.products[0].id },
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.deepEqual(historicalSelection.registryReceipt.snapshots, [{
    registryCode: "cer-cec-products",
    snapshotId: first.snapshotId,
    sourceSha256: first.sourceSha256,
  }]);

  const afterSupersession = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-10",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(afterSupersession.products.length, 0);
  await assert.rejects(
    validateOfficialProductSelections(d1, {
      installationDate: "2026-08-10",
      requiredKinds: ["pv_module"],
      selectedProductIds: { pv_module: historical.products[0].id },
    }, { now: new Date("2026-08-10T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"),
  );
  assert.throws(
    () => database.prepare(`DELETE FROM compliance_official_products
      WHERE snapshot_id = ?`).run(changed.snapshotId),
    /Current official product rows are immutable/,
  );
});

test("A to B to identical C carries B's interval into the current product version", async () => {
  const { database, d1, artifactStore } = fixture();
  const first = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const versionBRows = structuredClone(rows["fixture-pv"]);
  versionBRows[0].attributes.watts = 410;
  const second = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture({ "fixture-pv": versionBRows }), artifactStore,
    now: new Date("2026-08-09T00:00:00.000Z"),
  });
  const versionCRows = structuredClone(versionBRows);
  versionCRows[0].sourceNoise = "official artifact revision C";
  const third = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture({ "fixture-pv": versionCRows }), artifactStore,
    now: new Date("2026-08-10T00:00:00.000Z"),
  });
  assert.notEqual(first.snapshotId, second.snapshotId);
  assert.notEqual(second.snapshotId, third.snapshotId);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_snapshots`).get().count, 3);

  const retainedVersions = database.prepare(`SELECT
      snapshot_id, registry_effective_from, attributes_json
    FROM compliance_official_products
    WHERE source_key = 'fixture-pv'
      AND source_record_key = 'PV-001|Maker|Panel 400'
    ORDER BY registry_effective_from, snapshot_id`).all();
  assert.deepEqual(retainedVersions.map((version) => ({
    snapshotId: version.snapshot_id,
    effectiveFrom: version.registry_effective_from,
    watts: JSON.parse(version.attributes_json).watts,
  })), [
    { snapshotId: first.snapshotId, effectiveFrom: "2025-01-01", watts: 400 },
    { snapshotId: third.snapshotId, effectiveFrom: "2026-08-09", watts: 410 },
  ]);

  const duringA = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-08",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(duringA.products[0].snapshotId, first.snapshotId);
  assert.equal(duringA.products[0].attributes.watts, 400);

  const duringB = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-09",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(duringB.products.length, 1);
  assert.equal(duringB.products[0].snapshotId, third.snapshotId);
  assert.equal(duringB.products[0].attributes.watts, 410);
  const validated = await validateOfficialProductSelections(d1, {
    installationDate: "2026-08-09",
    requiredKinds: ["pv_module"],
    selectedProductIds: { pv_module: duringB.products[0].id },
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.deepEqual(validated.registryReceipt.snapshots, [{
    registryCode: "cer-cec-products",
    snapshotId: third.snapshotId,
    sourceSha256: third.sourceSha256,
  }]);
});

test("an identical reappearing product does not backfill its absent interval", async () => {
  const { database, d1, artifactStore } = fixture();
  const first = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const substitute = {
    ...structuredClone(rows["fixture-pv"][0]),
    sourceRecordKey: "PV-003|Maker|Panel 600",
    model: "Panel 600",
    certificateNumber: "PV-003",
    attributes: { watts: 600, bifacial: false },
  };
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture({
      "fixture-pv": [structuredClone(rows["fixture-pv"][1]), substitute],
    }),
    artifactStore,
    now: new Date("2026-08-09T00:00:00.000Z"),
  });
  const third = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture({
      "fixture-pv": [structuredClone(rows["fixture-pv"][0]), substitute],
    }),
    artifactStore,
    now: new Date("2026-08-10T00:00:00.000Z"),
  });
  const currentVersion = database.prepare(`SELECT registry_effective_from
    FROM compliance_official_products
    WHERE snapshot_id = ? AND source_key = 'fixture-pv'
      AND source_record_key = 'PV-001|Maker|Panel 400'`)
    .get(third.snapshotId);
  assert.equal(currentVersion.registry_effective_from, "2026-08-10");

  const beforeGap = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-08",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(beforeGap.products[0].snapshotId, first.snapshotId);
  const duringGap = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-09",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(duringGap.products.length, 0);
  const afterReappearance = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-10",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(afterReappearance.products[0].snapshotId, third.snapshotId);
});

test("UTC activation timestamps keep Australian regulator-date boundaries", async () => {
  const { database, d1, artifactStore } = fixture();
  const first = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T20:45:00.000Z"),
  });
  const changedRows = structuredClone(rows["fixture-pv"]);
  changedRows[0].attributes.watts = 415;
  const second = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture({ "fixture-pv": changedRows }), artifactStore,
    now: new Date("2026-08-09T21:05:00.000Z"),
  });
  const firstBoundary = database.prepare(`SELECT
      activated_at, activated_on, superseded_at, superseded_on
    FROM compliance_official_product_snapshots WHERE id = ?`)
    .get(first.snapshotId);
  assert.deepEqual({ ...firstBoundary }, {
    activated_at: "2026-08-08T20:45:00.000Z",
    activated_on: "2026-08-09",
    superseded_at: "2026-08-09T21:05:00.000Z",
    superseded_on: "2026-08-10",
  });
  const secondBoundary = database.prepare(`SELECT
      activated_at, activated_on, superseded_at, superseded_on
    FROM compliance_official_product_snapshots WHERE id = ?`)
    .get(second.snapshotId);
  assert.deepEqual({ ...secondBoundary }, {
    activated_at: "2026-08-09T21:05:00.000Z",
    activated_on: "2026-08-10",
    superseded_at: null,
    superseded_on: null,
  });

  const australianNinth = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-09",
    query: "panel 400",
  }, { now: new Date("2026-08-09T22:00:00.000Z") });
  assert.equal(australianNinth.products[0].snapshotId, first.snapshotId);
  assert.equal(australianNinth.products[0].attributes.watts, 400);
  const australianTenth = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-10",
    query: "panel 400",
  }, { now: new Date("2026-08-09T22:00:00.000Z") });
  assert.equal(australianTenth.products[0].snapshotId, second.snapshotId);
  assert.equal(australianTenth.products[0].attributes.watts, 415);
});

test("a resumed import clears an intermediate failure without redating its source check", async () => {
  const { d1, artifactStore, database } = fixture();
  const checkedAt = "2026-08-08T00:00:00.000Z";
  function fail(id, time) {
    database.prepare(`INSERT INTO compliance_official_product_sync_runs (
      id, registry_code, status, snapshot_id, source_manifest_json,
      source_sha256, record_count, checked_at, message
    ) VALUES (?, 'cer-cec-products', 'failed', NULL, NULL, NULL, 0, ?, 'Refresh interrupted')`)
      .run(id, time);
  }
  fail("interrupted", "2026-08-08T00:02:00.000Z");
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore, now: new Date(checkedAt),
  });
  const read = now => loadOfficialProductRegistryStatus(d1, "cer-cec-products", { now: new Date(now) });
  const recovered = await read("2026-08-08T00:05:00.000Z");
  assert.equal(recovered.status, "current");
  assert.equal(recovered.lastAttempt.status, "success");
  assert.equal(recovered.lastCheckedAt, checkedAt);
  assert.equal((await read("2026-08-10T00:01:00.000Z")).status, "stale");
  fail("later-failure", "2026-08-08T00:07:00.000Z");
  assert.equal((await read("2026-08-08T00:08:00.000Z")).lastAttempt.status, "failed");
  assert.equal(database.prepare("SELECT COUNT(*) AS n FROM compliance_official_product_sync_runs WHERE status = 'failed'").get().n, 2);
});

test("failed refreshes stay auditable while the calculator can use the last accepted snapshot", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture({
        "fixture-pv": [...rows["fixture-pv"], {
          ...rows["fixture-pv"][0],
          sourceRecordKey: "PV-003|Maker|Panel 600",
          model: "Panel 600",
        }],
        "fixture-inverter": [rows["fixture-inverter"][0]],
      }),
      artifactStore,
      now: new Date("2026-08-09T00:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_INVALID"),
  );
  const status = await loadOfficialProductRegistryStatus(d1, "cer-cec-products", {
    now: new Date("2026-08-09T00:00:01.000Z"),
  });
  assert.equal(status.status, "current");
  assert.equal(status.lastAttempt.status, "failed");
  const withinTtl = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-09",
    brand: "Bright Panel",
  }, { now: new Date("2026-08-09T00:00:01.000Z") });
  assert.equal(withinTtl.registry.status, "current");
  assert.equal(withinTtl.matchCount, 1);

  const expiredAt = new Date("2026-08-10T00:00:01.000Z");
  const expired = await loadOfficialProductRegistryStatus(
    d1,
    "cer-cec-products",
    { now: expiredAt },
  );
  assert.equal(expired.status, "stale");
  assert.equal(expired.lastAttempt.status, "failed");
  await assert.rejects(
    searchOfficialProducts(d1, {
      productKind: "pv_module",
      installationDate: "2026-08-10",
      brand: "Bright Panel",
    }, { now: expiredAt }),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_STALE"),
  );
  await assert.rejects(
    validateOfficialProductSelections(d1, {
      installationDate: "2026-08-10",
      requiredKinds: ["pv_module"],
      selectedProductIds: { pv_module: withinTtl.products[0].id },
    }, { now: expiredAt }),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_STALE"),
  );

  const quoteSearch = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-10",
    brand: "Bright Panel",
  }, {
    allowStaleAcceptedSnapshot: true,
    now: expiredAt,
  });
  assert.equal(quoteSearch.registry.status, "stale");
  assert.equal(quoteSearch.matchCount, 1);
  assert.equal(quoteSearch.products[0].id, withinTtl.products[0].id);

  const quoteSelection = await validateOfficialProductSelections(d1, {
    installationDate: "2026-08-10",
    requiredKinds: ["pv_module"],
    selectedProductIds: { pv_module: quoteSearch.products[0].id },
  }, {
    allowStaleAcceptedSnapshot: true,
    now: expiredAt,
  });
  assert.equal(quoteSelection.selections[0].id, quoteSearch.products[0].id);
});

test("a future-dated registry check is never treated as current", async () => {
  const { d1, artifactStore } = fixture();
  const checkedAt = new Date("2026-08-08T00:00:00.000Z");
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: checkedAt,
  });
  const beforeCheck = new Date(checkedAt.getTime() - 1);
  const status = await loadOfficialProductRegistryStatus(
    d1,
    definition.registryCode,
    { now: beforeCheck },
  );
  assert.equal(status.lastCheckedAt, checkedAt.toISOString());
  assert.equal(status.status, "stale");
  await assert.rejects(
    searchOfficialProducts(d1, {
      productKind: "pv_module",
      installationDate: "2026-08-08",
      brand: "Bright Panel",
    }, {
      allowStaleAcceptedSnapshot: true,
      now: beforeCheck,
    }),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_STALE"),
  );
});

test("automatic recovery refreshes an expired registry from the exact official source", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const expiredAt = new Date("2026-08-10T00:00:01.000Z");
  assert.equal(
    (await loadOfficialProductRegistryStatus(d1, definition.registryCode, {
      now: expiredAt,
    })).status,
    "stale",
  );

  const recovered = await ensureAutomaticOfficialProductRegistryCurrent(
    d1,
    definition,
    {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: expiredAt,
    },
  );
  assert.equal(recovered.status, "current");
  assert.equal(recovered.lastCheckedAt, expiredAt.toISOString());
  assert.equal(recovered.lastAttempt.status, "unchanged");
  const search = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-10",
    brand: "Bright Panel",
  }, { now: expiredAt });
  assert.equal(search.registry.status, "current");
  assert.equal(search.matchCount, 1);
});

test("automatic recovery remains fail closed when the exact official source fails", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const expiredAt = new Date("2026-08-10T00:00:01.000Z");
  await assert.rejects(
    ensureAutomaticOfficialProductRegistryCurrent(d1, definition, {
      fetchImpl: async () => {
        throw new Error("fixture official source unavailable");
      },
      artifactStore,
      now: expiredAt,
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_UNAVAILABLE"),
  );
  const status = await loadOfficialProductRegistryStatus(
    d1,
    definition.registryCode,
    { now: expiredAt },
  );
  assert.equal(status.status, "stale");
  assert.equal(status.lastAttempt.status, "failed");
  await assert.rejects(
    searchOfficialProducts(d1, {
      productKind: "pv_module",
      installationDate: "2026-08-10",
      brand: "Bright Panel",
    }, { now: expiredAt }),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_STALE"),
  );
});

test("automatic recovery waits for one concurrent exact refresh and never serves stale rows", async () => {
  const { database, d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const expiredAt = new Date("2026-08-10T00:00:01.000Z");
  database.prepare(`INSERT INTO compliance_official_product_sync_leases (
    registry_code, lease_id, started_at, expires_at
  ) VALUES (?, ?, ?, ?)`).run(
    definition.registryCode,
    "competing-refresh",
    expiredAt.toISOString(),
    new Date(expiredAt.getTime() + 60_000).toISOString(),
  );
  const competingRefresh = new Promise((resolve, reject) => {
    setTimeout(() => {
      database.prepare(`DELETE FROM compliance_official_product_sync_leases
        WHERE registry_code = ?`).run(definition.registryCode);
      syncOfficialProductRegistry(d1, definition, {
        fetchImpl: fetchFixture(),
        artifactStore,
        now: expiredAt,
      }).then(resolve, reject);
    }, 5);
  });
  const [recovered] = await Promise.all([
    ensureAutomaticOfficialProductRegistryCurrent(d1, definition, {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: expiredAt,
      waitForRefreshMs: 500,
      pollIntervalMs: 10,
    }),
    competingRefresh,
  ]);
  assert.equal(recovered.status, "current");
  assert.equal(recovered.lastAttempt.status, "unchanged");

  database.prepare(`INSERT INTO compliance_official_product_sync_leases (
    registry_code, lease_id, started_at, expires_at
  ) VALUES (?, ?, ?, ?)`).run(
    definition.registryCode,
    "another-refresh",
    new Date(expiredAt.getTime() + 48 * 60 * 60 * 1000 + 1).toISOString(),
    new Date(expiredAt.getTime() + 48 * 60 * 60 * 1000 + 60_001).toISOString(),
  );
  const staleAgainAt = new Date(expiredAt.getTime() + 48 * 60 * 60 * 1000 + 1);
  await assert.rejects(
    ensureAutomaticOfficialProductRegistryCurrent(d1, definition, {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: staleAgainAt,
      waitForRefreshMs: 0,
    }),
    expectedError("OFFICIAL_PRODUCT_REGISTRY_STALE"),
  );
});

test("a verified fleet owner reclaims a per-registry lease left by a cancelled Worker", async () => {
  const { database, d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const checkedAt = new Date("2026-08-10T00:00:01.000Z");
  database.prepare(`INSERT INTO compliance_official_product_sync_leases (
    registry_code, lease_id, started_at, expires_at
  ) VALUES (?, ?, ?, ?), (?, ?, ?, ?)`).run(
    definition.registryCode,
    "cancelled-worker",
    checkedAt.toISOString(),
    new Date(checkedAt.getTime() + 20 * 60_000).toISOString(),
    "automatic-registry-fleet",
    "current-fleet-owner",
    checkedAt.toISOString(),
    new Date(checkedAt.getTime() + 3 * 60_000).toISOString(),
  );

  for (const fleetLeaseId of [undefined, "wrong-fleet-owner"]) {
    await assert.rejects(
      syncOfficialProductRegistry(d1, definition, {
        fetchImpl: fetchFixture(),
        artifactStore,
        now: checkedAt,
        ...(fleetLeaseId ? { fleetLeaseId } : {}),
      }),
      expectedError("OFFICIAL_PRODUCT_REFRESH_IN_PROGRESS"),
    );
  }
  database.prepare(`UPDATE compliance_official_product_sync_leases
    SET started_at = ?, expires_at = ?
    WHERE registry_code = 'automatic-registry-fleet'`)
    .run(
      new Date(checkedAt.getTime() - 60_000).toISOString(),
      checkedAt.toISOString(),
    );
  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: checkedAt,
      fleetLeaseId: "current-fleet-owner",
    }),
    expectedError("OFFICIAL_PRODUCT_REFRESH_IN_PROGRESS"),
  );
  assert.equal(
    database.prepare(`SELECT lease_id FROM compliance_official_product_sync_leases
      WHERE registry_code = ?`).get(definition.registryCode).lease_id,
    "cancelled-worker",
  );
  database.prepare(`UPDATE compliance_official_product_sync_leases
    SET expires_at = ? WHERE registry_code = 'automatic-registry-fleet'`)
    .run(new Date(checkedAt.getTime() + 3 * 60_000).toISOString());

  const recovered = await syncOfficialProductRegistry(
    d1,
    definition,
    {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: checkedAt,
      fleetLeaseId: "current-fleet-owner",
    },
  );
  assert.equal(recovered.changed, false);
  assert.equal(
    database.prepare(`SELECT count(*) AS count
      FROM compliance_official_product_sync_leases
      WHERE registry_code = ?`).get(definition.registryCode).count,
    0,
  );
  assert.equal(
    database.prepare(`SELECT lease_id FROM compliance_official_product_sync_leases
      WHERE registry_code = 'automatic-registry-fleet'`).get().lease_id,
    "current-fleet-owner",
  );
});

test("one fleet owner cannot start the same inner registry twice", async () => {
  const { database, d1, artifactStore } = fixture();
  const checkedAt = new Date("2026-08-08T00:00:00.000Z");
  database.prepare(`INSERT INTO compliance_official_product_sync_leases (
    registry_code, lease_id, started_at, expires_at
  ) VALUES (?, ?, ?, ?)`).run(
    "automatic-registry-fleet",
    "current-fleet-owner",
    checkedAt.toISOString(),
    new Date(checkedAt.getTime() + 3 * 60_000).toISOString(),
  );
  let announceStarted;
  let releaseFetch;
  const started = new Promise((resolve) => {
    announceStarted = resolve;
  });
  const released = new Promise((resolve) => {
    releaseFetch = resolve;
  });
  const fixtureSource = fetchFixture();
  const first = syncOfficialProductRegistry(d1, definition, {
    fetchImpl: async (input, init) => {
      announceStarted();
      await released;
      return fixtureSource(input, init);
    },
    artifactStore,
    now: checkedAt,
    fleetLeaseId: "current-fleet-owner",
  });
  await started;
  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fixtureSource,
      artifactStore,
      now: checkedAt,
      fleetLeaseId: "current-fleet-owner",
    }),
    expectedError("OFFICIAL_PRODUCT_REFRESH_IN_PROGRESS"),
  );
  releaseFetch();
  await first;
});

test("a successor takeover fences the old owner's unchanged receipt and release", async () => {
  let armed = false;
  let takeoverCount = 0;
  const checkedAt = new Date("2026-08-10T00:00:01.000Z");
  const { database, d1, artifactStore } = fixture({
    onBind(sql) {
      if (
        armed
        && takeoverCount === 0
        && sql.includes("INSERT INTO compliance_official_product_sync_runs")
        && sql.includes("SELECT ?, ?, 'unchanged'")
      ) {
        takeoverCount += 1;
        database.prepare(`UPDATE compliance_official_product_sync_leases
          SET lease_id = 'successor-owner', started_at = ?, expires_at = ?
          WHERE registry_code IN (?, 'automatic-registry-fleet')
            AND lease_id = 'old-owner'`).run(
          checkedAt.toISOString(),
          new Date(checkedAt.getTime() + 3 * 60_000).toISOString(),
          definition.registryCode,
        );
      }
    },
  });
  const initial = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  database.prepare(`INSERT INTO compliance_official_product_sync_leases (
    registry_code, lease_id, started_at, expires_at
  ) VALUES ('automatic-registry-fleet', 'old-owner', ?, ?)`)
    .run(
      checkedAt.toISOString(),
      new Date(checkedAt.getTime() + 3 * 60_000).toISOString(),
    );
  armed = true;

  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: checkedAt,
      fleetLeaseId: "old-owner",
    }),
    expectedError("OFFICIAL_PRODUCT_REFRESH_IN_PROGRESS"),
  );

  assert.equal(takeoverCount, 1);
  assert.equal(
    database.prepare(`SELECT count(*) AS count
      FROM compliance_official_product_sync_runs
      WHERE registry_code = ? AND status = 'unchanged'`)
      .get(definition.registryCode).count,
    0,
  );
  assert.equal(
    database.prepare(`SELECT id FROM compliance_official_product_snapshots
      WHERE registry_code = ? AND status = 'current'`)
      .get(definition.registryCode).id,
    initial.snapshotId,
  );
  assert.deepEqual(
    database.prepare(`SELECT registry_code FROM compliance_official_product_sync_leases
      WHERE lease_id = 'successor-owner' ORDER BY registry_code`).all()
      .map(({ registry_code }) => registry_code),
    ["automatic-registry-fleet", definition.registryCode].sort(),
    "the old owner's finally block must not delete either successor lease",
  );
});

test("a successor takeover atomically prevents the old owner from activating", async () => {
  let armed = false;
  let takeoverCount = 0;
  const checkedAt = new Date("2026-08-10T00:00:01.000Z");
  const { database, d1, artifactStore } = fixture({
    onBatch(statements) {
      if (
        armed
        && takeoverCount === 0
        && statements.some((statement) => (
          statement.sql.includes("UPDATE compliance_official_product_snapshots")
          && statement.sql.includes("status = 'current'")
          && statement.sql.includes("inner_lease.lease_id = ?")
        ))
      ) {
        takeoverCount += 1;
        database.prepare(`UPDATE compliance_official_product_sync_leases
          SET lease_id = 'successor-owner', started_at = ?, expires_at = ?
          WHERE registry_code IN (?, 'automatic-registry-fleet')
            AND lease_id = 'old-owner'`).run(
          checkedAt.toISOString(),
          new Date(checkedAt.getTime() + 3 * 60_000).toISOString(),
          definition.registryCode,
        );
      }
    },
  });
  const initial = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  database.prepare(`INSERT INTO compliance_official_product_sync_leases (
    registry_code, lease_id, started_at, expires_at
  ) VALUES ('automatic-registry-fleet', 'old-owner', ?, ?)`)
    .run(
      checkedAt.toISOString(),
      new Date(checkedAt.getTime() + 3 * 60_000).toISOString(),
    );
  armed = true;

  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture({
        "fixture-pv": rows["fixture-pv"].map((row, index) => (
          index === 0 ? { ...row, model: "Panel takeover blocked" } : row
        )),
      }),
      artifactStore,
      now: checkedAt,
      fleetLeaseId: "old-owner",
    }),
    /Successful official product sync must identify current snapshot/,
  );

  assert.equal(takeoverCount, 1);
  assert.equal(
    database.prepare(`SELECT id FROM compliance_official_product_snapshots
      WHERE registry_code = ? AND status = 'current'`)
      .get(definition.registryCode).id,
    initial.snapshotId,
  );
  assert.equal(
    database.prepare(`SELECT count(*) AS count
      FROM compliance_official_product_snapshots
      WHERE registry_code = ? AND status = 'staging'`)
      .get(definition.registryCode).count,
    1,
    "lease loss must retain exactly one complete staging snapshot for the successor",
  );
  const resumable = database.prepare(`SELECT snapshot.id,
      snapshot.record_count,
      count(product.id) AS product_count
    FROM compliance_official_product_snapshots snapshot
    LEFT JOIN compliance_official_products product
      ON product.snapshot_id = snapshot.id
    WHERE snapshot.registry_code = ? AND snapshot.status = 'staging'
    GROUP BY snapshot.id, snapshot.record_count`).get(definition.registryCode);
  assert.equal(resumable.product_count, resumable.record_count);
  assert.notEqual(resumable.id, initial.snapshotId);
  assert.equal(
    database.prepare(`SELECT count(*) AS count
      FROM compliance_official_product_sync_runs
      WHERE registry_code = ? AND status = 'success'`)
      .get(definition.registryCode).count,
    1,
  );
  assert.deepEqual(
    database.prepare(`SELECT registry_code FROM compliance_official_product_sync_leases
      WHERE lease_id = 'successor-owner' ORDER BY registry_code`).all()
      .map(({ registry_code }) => registry_code),
    ["automatic-registry-fleet", definition.registryCode].sort(),
  );
});

test("GEMS management is bound to a signed-in Creditex admin with effective source permission", () => {
  const identity = { uid: "admin", membershipId: "member", emailVerified: true, role: "admin",
    organisationCode: "CREDITEX-AU", organisationId: "creditex", permissions: ["governance", "governance_manage"] };
  assert.equal(canReviewGemsCounts(identity), true);
  assert.equal(canReviewGemsCounts({ ...identity, permissions: undefined }), true);
  for (const overrides of [
    { role: "reviewer" }, { role: "case_manager" }, { permissions: [] }, { permissions: ["governance"] },
    { permissions: ["governance_manage"] }, { organisationCode: "OTHER" }, { emailVerified: false },
    { organisationId: "" }, { membershipId: "" }, { uid: "" },
  ]) assert.equal(canReviewGemsCounts({ ...identity, ...overrides }), false);
});

test("GEMS administrator approval rechecks access before publication and keeps the exact audit out of calculator status", async t => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const initial = await syncOfficialProductRegistry(d1, gemsDefinition, { artifactStore, fetchImpl: fetchFixture() });
  const identity = { uid: "test-admin", membershipId: "member", organisationId: "creditex" };
  const pairs = [{ sourceKey: "fixture-gems-ac", previousRecordCount: 3, acceptedRecordCount: 2 }];
  let allowed = false;
  const reviewedCountDecrease = {
    reviewedByUid: identity.uid, reviewNote: "The two published government data formats agree.",
    sources: pairs, gemsAdmin: { membershipId: identity.membershipId, organisationId: identity.organisationId,
      recheck: async () => allowed },
  };
  const run = () => syncOfficialProductRegistry(d1, gemsDefinition, {
    fetchImpl: fetchFixture({ "fixture-gems-ac": rows["fixture-gems-ac"].slice(0, 2) }),
    artifactStore, reviewedCountDecrease,
  });
  await assert.rejects(run(), expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"));
  assert.equal((await loadOfficialProductRegistryStatus(d1, "gems-products")).snapshotId, initial.snapshotId);
  allowed = true;
  pairs[0].acceptedRecordCount = 1;
  await assert.rejects(run(), expectedError("OFFICIAL_PRODUCT_SOURCE_COUNT_REGRESSION"));
  pairs[0].acceptedRecordCount = 2;
  const success = await run();
  assert.equal(success.reviewedCountDecrease, true);
  const status = await loadOfficialProductRegistryStatus(d1, "gems-products");
  assert.equal(status.recordCount, 2);
  assert.equal(status.lastAttempt.message, "");
  const audit = JSON.parse(database.prepare("SELECT message FROM compliance_official_product_sync_runs WHERE status='success' AND snapshot_id=?").get(success.snapshotId).message);
  assert.equal(audit.reviewedByUid, identity.uid);
  assert.equal(audit.authority, "creditex_gems_admin");
  assert.equal(audit.membershipId, identity.membershipId);
  assert.equal(audit.organisationId, identity.organisationId);
  assert.deepEqual(audit.sources, pairs);
  assert.equal(audit.reviewNote, reviewedCountDecrease.reviewNote);
  assert.equal(Object.hasOwn(audit, "governanceIdentityVerified"), false);
});

test("count decreases require an exact verified and auditable review", async () => {
  const { database, d1, artifactStore } = fixture();
  const largerRows = {
    "fixture-pv": [...rows["fixture-pv"], {
      ...rows["fixture-pv"][0],
      sourceRecordKey: "PV-003|Maker|Panel 600",
      model: "Panel 600",
    }],
  };
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(largerRows), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture(), artifactStore,
      now: new Date("2026-08-09T00:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_COUNT_REGRESSION"),
  );
  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: new Date("2026-08-09T01:00:00.000Z"),
      reviewedCountDecrease: {
        reviewedByUid: "admin-reviewer-1",
        governanceIdentityVerified: true,
        reviewNote: "Reviewed the retained bytes and accepted the exact decrease.",
        sources: [{
          sourceKey: "fixture-pv",
          previousRecordCount: 3,
          acceptedRecordCount: 1,
        }],
      },
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_COUNT_REGRESSION"),
  );
  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture(),
      artifactStore,
      now: new Date("2026-08-09T02:00:00.000Z"),
      reviewedCountDecrease: {
        reviewedByUid: "admin-reviewer-1",
        governanceIdentityVerified: false,
        reviewNote: "Reviewed the retained bytes and accepted the exact decrease.",
        sources: [{
          sourceKey: "fixture-pv",
          previousRecordCount: 3,
          acceptedRecordCount: 2,
        }],
      },
    }),
    expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
  );
  const accepted = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-09T03:00:00.000Z"),
    reviewedCountDecrease: {
      reviewedByUid: "admin-reviewer-1",
      governanceIdentityVerified: true,
      reviewNote: "Reviewed the retained bytes and accepted the exact decrease.",
      sources: [{
        sourceKey: "fixture-pv",
        previousRecordCount: 3,
        acceptedRecordCount: 2,
      }],
    },
  });
  assert.equal(accepted.changed, true);
  assert.equal(accepted.reviewedCountDecrease, true);
  const successfulRun = database.prepare(`SELECT message
    FROM compliance_official_product_sync_runs
    WHERE status = 'success' ORDER BY checked_at DESC LIMIT 1`).get();
  const reviewAudit = JSON.parse(successfulRun.message);
  assert.equal(
    reviewAudit.contract,
    "creditex-reviewed-product-count-decrease/v1",
  );
  assert.equal(reviewAudit.reviewedByUid, "admin-reviewer-1");
  assert.deepEqual(reviewAudit.sources, [{
    acceptedRecordCount: 2,
    previousRecordCount: 3,
    sourceKey: "fixture-pv",
  }]);
});

test("exact retained bytes are re-read and corrupted custody fails closed", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const [key, retained] = artifactStore.objects.entries().next().value;
  retained.bytes[0] ^= 1;
  artifactStore.objects.set(key, retained);
  await assert.rejects(
    syncOfficialProductRegistry(d1, definition, {
      fetchImpl: fetchFixture(), artifactStore,
      now: new Date("2026-08-08T01:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_CUSTODY_FAILED"),
  );
});

test("reused R2 bytes reconcile exact source URL and licence metadata", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const [key, retained] = artifactStore.objects.entries().next().value;
  const expectedMetadata = { ...retained.customMetadata };
  artifactStore.objects.set(key, {
    ...retained,
    customMetadata: {
      ...retained.customMetadata,
      sourceUrl: "https://untrusted.invalid/reused-object",
      licence: "unreviewed licence",
    },
  });
  const result = await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(),
    artifactStore,
    now: new Date("2026-08-08T01:00:00.000Z"),
  });
  assert.equal(result.changed, false);
  assert.deepEqual(
    artifactStore.objects.get(key).customMetadata,
    expectedMetadata,
  );
});

test("licensed connectors cannot be silently promoted to automatic scraping", async () => {
  const { d1, artifactStore } = fixture();
  const licensed = {
    ...definition,
    sources: definition.sources.map((item) => ({
      ...item,
      productionMode: "licence_required",
    })),
  };
  await assert.rejects(
    syncOfficialProductRegistry(d1, licensed, {
      fetchImpl: fetchFixture(), artifactStore,
      now: new Date("2026-08-08T00:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_INVALID"),
  );
});

test("CER-hosted CEC artifacts remain controlled manual until reuse permission is recorded", async () => {
  assert.deepEqual(
    CREDITEX_AUTOMATIC_PRODUCT_REGISTRIES.map(({ registryCode }) => registryCode),
    ["gems-products", "nsw-tessa-products", "veu-approved-products"],
  );
  assert.deepEqual(
    CREDITEX_CONTROLLED_MANUAL_PRODUCT_REGISTRIES.map(
      ({ registryCode }) => registryCode,
    ),
    ["cer-cec-products", "wa-synergy-supported-solutions"],
  );
  assert.ok(CREDITEX_CER_CEC_PRODUCT_REGISTRY.sources.every((item) => (
    item.productionMode === "controlled_manual"
    && item.licence.includes("permission_required")
    && item.licence.includes("PERMISSION-REQUIRED")
  )));
  const { d1, artifactStore } = fixture();
  await assert.rejects(
    syncOfficialProductRegistry(
      d1,
      CREDITEX_CER_CEC_PRODUCT_REGISTRY,
      {
        fetchImpl: async () => {
          throw new Error("controlled source must not be fetched");
        },
        artifactStore,
        now: new Date("2026-08-08T00:00:00.000Z"),
      },
    ),
    expectedError("OFFICIAL_PRODUCT_SOURCE_INVALID"),
  );
});

test("controlled imports verify the exact retained permission bytes and identity", async () => {
  const store = memoryArtifactStore();
  const objectKey = "creditex/official-sources/private-permission-evidence.json";
  const bytes = new TextEncoder().encode(JSON.stringify({
    organisationId: "creditex-org",
    permission: "approved source reuse",
  }));
  const sha256 = await crypto.subtle.digest("SHA-256", bytes).then((digest) => (
    [...new Uint8Array(digest)]
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("")
  ));
  const permission = {
    organisationId: "creditex-org",
    artifactId: "permission-artifact-42",
    sha256,
    objectKey,
    sizeBytes: bytes.byteLength,
  };
  await store.put(objectKey, bytes, {
    httpMetadata: { contentType: "application/json" },
    customMetadata: {
      organisationId: permission.organisationId,
      artifactId: permission.artifactId,
      sha256,
      custodyState: "pending_review",
    },
  });
  await verifyCreditexControlledProductPermissionArtifact(store, permission);

  for (const mutation of [
    { sizeBytes: bytes.byteLength + 1 },
    { sha256: "0".repeat(64) },
    { organisationId: "another-org" },
    { artifactId: "another-artifact" },
  ]) {
    await assert.rejects(
      verifyCreditexControlledProductPermissionArtifact(store, {
        ...permission,
        ...mutation,
      }),
      (error) => (
        error.code === "OFFICIAL_PRODUCT_SOURCE_CUSTODY_FAILED"
        && !error.message.includes(objectKey)
      ),
    );
  }

  store.objects.get(objectKey).bytes[0] ^= 1;
  await assert.rejects(
    verifyCreditexControlledProductPermissionArtifact(store, permission),
    (error) => (
      error.code === "OFFICIAL_PRODUCT_SOURCE_CUSTODY_FAILED"
      && !error.message.includes(objectKey)
    ),
  );
});

test("governed controlled import accepts only a complete reviewed artifact set", async () => {
  const { database, d1, artifactStore } = fixture();
  const permission = await retainControlledPermissionArtifact(artifactStore);
  const controlledDefinition = {
    ...definition,
    sources: definition.sources.map((item) => ({
      ...item,
      productionMode: "controlled_manual",
    })),
    fetchSources: async () => definition.sources.map((item) => {
      const bytes = new TextEncoder().encode(JSON.stringify(rows[item.sourceKey]));
      return {
        sourceKey: item.sourceKey,
        contentType: "application/json",
        bytes,
      };
    }),
  };
  await assert.rejects(
    syncOfficialProductRegistry(d1, controlledDefinition, {
      artifactStore,
      controlledImportReview: {
        importedByUid: "same-admin",
        governanceIdentityVerified: true,
        permissionArtifactId: "permission-artifact-42",
        permissionArtifactSha256: "e".repeat(64),
        permissionArtifactObjectKey:
          "creditex/official-sources/permission-artifact-42.json",
        permissionReviewDecisionId: "permission-review-42",
        permissionReviewedByUid: "same-admin",
      },
      now: new Date("2026-08-08T00:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
  );
  const result = await syncOfficialProductRegistry(d1, controlledDefinition, {
    artifactStore,
    fetchImpl: async () => {
      throw new Error("controlled import must never fetch a network source");
    },
    controlledImportReview: {
      importedByUid: "import-admin",
      governanceIdentityVerified: true,
      permissionArtifactId: permission.artifactId,
      permissionArtifactSha256: permission.sha256,
      permissionArtifactObjectKey: permission.objectKey,
      permissionReviewDecisionId: "permission-review-42",
      permissionReviewedByUid: "governance-admin",
    },
    controlledImportPermissionArtifact: permission,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  assert.equal(result.changed, true);
  const snapshot = database.prepare(`SELECT source_manifest_json
    FROM compliance_official_product_snapshots
    WHERE registry_code = ? AND status = 'current'`).get(definition.registryCode);
  const manifest = JSON.parse(snapshot.source_manifest_json);
  assert.deepEqual(manifest.controlledImportReview, {
    contract: "creditex-controlled-product-import-review/v1",
    importedByUid: "import-admin",
    reviewedAt: "2026-08-08T00:00:00.000Z",
    permissionArtifactId: permission.artifactId,
    permissionArtifactSha256: permission.sha256,
    permissionArtifactObjectKey: permission.objectKey,
    permissionReviewDecisionId: "permission-review-42",
    permissionReviewedByUid: "governance-admin",
  });
});

test("controlled imports re-verify permission custody at the activation boundary", async () => {
  for (const mode of ["mutate", "delete"]) {
    const { database, d1, artifactStore } = fixture();
    const permission = await retainControlledPermissionArtifact(artifactStore, {
      artifactId: `permission-${mode}`,
    });
    await verifyCreditexControlledProductPermissionArtifact(
      artifactStore,
      permission,
    );
    const controlledDefinition = {
      ...definition,
      sources: definition.sources.map((item) => ({
        ...item,
        productionMode: "controlled_manual",
      })),
      fetchSources: async () => {
        if (mode === "delete") {
          artifactStore.objects.delete(permission.objectKey);
        } else {
          artifactStore.objects.get(permission.objectKey).bytes[0] ^= 1;
        }
        return definition.sources.map((item) => ({
          sourceKey: item.sourceKey,
          contentType: "application/json",
          bytes: new TextEncoder().encode(JSON.stringify(rows[item.sourceKey])),
        }));
      },
    };
    await assert.rejects(
      syncOfficialProductRegistry(d1, controlledDefinition, {
        artifactStore,
        controlledImportPermissionArtifact: permission,
        controlledImportReview: {
          importedByUid: "import-admin",
          governanceIdentityVerified: true,
          permissionArtifactId: permission.artifactId,
          permissionArtifactSha256: permission.sha256,
          permissionArtifactObjectKey: permission.objectKey,
          permissionReviewDecisionId: "permission-review-42",
          permissionReviewedByUid: "governance-admin",
        },
        now: new Date("2026-08-08T00:00:00.000Z"),
      }),
      expectedError("OFFICIAL_PRODUCT_SOURCE_CUSTODY_FAILED"),
      `${mode}d permission evidence must block activation`,
    );
    assert.equal(
      database.prepare(`SELECT count(*) count
        FROM compliance_official_product_snapshots
        WHERE status IN ('current', 'staging')`).get().count,
      0,
      `${mode}d permission evidence must leave no active or staging snapshot`,
    );
  }
});

test("missing, stale and out-of-window selections fail closed", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  const historical = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2025-06-01",
    query: "panel 500",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(historical.products.length, 1);
  await assert.rejects(
    validateOfficialProductSelections(d1, {
      installationDate: "2026-08-08",
      requiredKinds: ["pv_module"],
      selectedProductIds: { pv_module: historical.products[0].id },
    }, { now: new Date("2026-08-08T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"),
  );
  await assert.rejects(
    validateOfficialProductSelections(d1, {
      installationDate: "2026-08-08",
      requiredKinds: ["pv_module", "inverter"],
      selectedProductIds: { pv_module: historical.products[0].id },
    }, { now: new Date("2026-08-08T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_SELECTION_REQUIRED"),
  );
});

test("unknown approval start dates are not backdated before the accepted snapshot", async () => {
  const { database, d1, artifactStore } = fixture();
  const unknownStartRows = {
    "fixture-pv": rows["fixture-pv"].map((row, index) => index === 0
      ? { ...row, eligibleFrom: "" }
      : row),
  };
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(unknownStartRows), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });

  const historical = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-07",
    query: "panel 400",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(historical.products.length, 0);

  const current = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-08",
    query: "panel 400",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(current.products.length, 1);
  assert.equal(current.products[0].eligibleFrom, "2026-08-08");
  assert.equal(
    current.products[0].attributes.creditexEligibleFromBasis,
    "registry_first_seen",
  );
  await assert.rejects(
    validateOfficialProductSelections(d1, {
      installationDate: "2026-08-07",
      requiredKinds: ["pv_module"],
      selectedProductIds: { pv_module: current.products[0].id },
    }, { now: new Date("2026-08-08T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"),
  );

  const changedInverters = structuredClone(rows["fixture-inverter"]);
  changedInverters[0].attributes.ratedAcOutputKw = 5.1;
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture({
      ...unknownStartRows,
      "fixture-inverter": changedInverters,
    }),
    artifactStore,
    now: new Date("2026-08-10T00:00:00.000Z"),
  });
  const yesterday = await searchOfficialProducts(d1, {
    productKind: "pv_module",
    installationDate: "2026-08-09",
    query: "panel 400",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(yesterday.products.length, 1);
  assert.equal(yesterday.products[0].eligibleFrom, "2026-08-08");
  assert.equal(yesterday.products[0].id, current.products[0].id);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products
    WHERE source_record_key = 'PV-001|Maker|Panel 400'`).get().count, 1);
});

test("first-seen expired products retain official dates without breaking a refresh or gaining eligibility", async (t) => {
  const { database, d1, artifactStore } = fixture();
  t.after(() => database.close());
  const base = rows["fixture-gems-ac"][0];
  const firstRows = [
    { ...base, model: "EXPIRED", sourceRecordKey: "EXPIRED", eligibleFrom: "", eligibleTo: "2026-10-12" },
    { ...base, model: "CURRENT", sourceRecordKey: "CURRENT", eligibleFrom: "" },
    { ...base, model: "CARRIED", sourceRecordKey: "CARRIED", eligibleFrom: "", eligibleTo: "2026-10-14" },
  ];
  const sync = (sourceRows, day) => syncOfficialProductRegistry(d1, gemsDefinition, {
    fetchImpl: fetchFixture({ "fixture-gems-ac": sourceRows }),
    artifactStore,
    now: new Date(`${day}T00:00:00.000Z`),
  });
  await sync(firstRows, "2026-10-13");
  const expired = database.prepare(`SELECT eligible_from, eligible_to, registry_effective_from
    FROM compliance_official_products WHERE model = 'EXPIRED'`).get();
  assert.deepEqual({ ...expired }, {
    eligible_from: "",
    eligible_to: "2026-10-12",
    registry_effective_from: "2026-10-13",
  });
  const current = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-10-13",
  }, { now: new Date("2026-10-13T01:00:00.000Z") });
  assert.deepEqual(current.products.map(({ model }) => model), ["CARRIED", "CURRENT"]);
  for (const installationDate of ["2026-10-12", "2026-10-13"]) {
    await assert.rejects(validateOfficialProductSelections(d1, {
      installationDate,
      requiredKinds: ["air_conditioner"],
      selectedProductIds: { air_conditioner: stableProductId(base.sourceKey, "EXPIRED") },
    }, { now: new Date("2026-10-13T01:00:00.000Z") }), expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"));
  }
  await sync(firstRows.map((record) => record.model === "CURRENT"
    ? { ...record, attributes: { ratedCoolingCapacityKw: 5.1 } }
    : record), "2026-10-15");
  const carried = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-10-14",
    query: "carried",
  }, { now: new Date("2026-10-15T01:00:00.000Z") });
  assert.equal(carried.products.length, 1);
  assert.equal(carried.products[0].eligibleFrom, "2026-10-13");
  assert.equal(carried.products[0].eligibleTo, "2026-10-14");
  const currentAfter = await searchOfficialProducts(d1, {
    productKind: "air_conditioner",
    installationDate: "2026-10-15",
  }, { now: new Date("2026-10-15T01:00:00.000Z") });
  assert.deepEqual(currentAfter.products.map(({ model }) => model), ["CURRENT"]);
});

test("product search rejects fractional and out-of-range limits", async () => {
  const { d1, artifactStore } = fixture();
  await syncOfficialProductRegistry(d1, definition, {
    fetchImpl: fetchFixture(), artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  for (const limit of [0, 1.5, 101, "not-a-number"]) {
    await assert.rejects(
      searchOfficialProducts(d1, {
        productKind: "pv_module",
        installationDate: "2026-08-08",
        limit,
      }, { now: new Date("2026-08-08T01:00:00.000Z") }),
      expectedError("OFFICIAL_PRODUCT_REQUEST_INVALID"),
    );
  }
});

test("populated staging snapshots cascade cleanly while activated evidence stays immutable", async () => {
  const { database } = fixture();
  const snapshotId = "fixture-staging-snapshot";
  database.prepare(`INSERT INTO compliance_official_product_snapshots (
    id, registry_code, contract, source_manifest_json, source_sha256,
    source_count, record_count, status, created_at, activated_at, superseded_at
  ) VALUES (?, 'cer-cec-products', 'creditex-official-products/v1', '{}', ?,
    1, 1, 'staging', '2026-08-08T00:00:00.000Z', NULL, NULL)`)
    .run(snapshotId, "a".repeat(64));
  database.prepare(`INSERT INTO compliance_official_products (
    id, snapshot_id, source_key, source_record_key, product_kind,
    manufacturer, brand, model, series, registration_number,
    certificate_number, approval_status, eligible_from, eligible_to,
    available_in_australia, registry_effective_from, search_text,
    attributes_json
  ) VALUES (?, ?, 'fixture-pv', 'one', 'pv_module', '', '', 'one', '', '',
    '', 'approved', '', '', 1, '2026-08-08', 'one', '{}')`)
    .run(`${snapshotId}:product`, snapshotId);
  database.prepare(`INSERT INTO compliance_official_product_artifacts (
    id, snapshot_id, source_key, source_url, source_sha256, content_type,
    byte_length, record_count, object_key, created_at
  ) VALUES (?, ?, 'fixture-pv', 'https://example.test/fixture-pv', ?,
    'application/json', 1, 1, ?, '2026-08-08T00:00:00.000Z')`)
    .run(
      `${snapshotId}:artifact`,
      snapshotId,
      "b".repeat(64),
      `creditex/official-products/cer-cec-products/fixture-pv/${"b".repeat(64)}.json`,
    );
  database.prepare(`DELETE FROM compliance_official_product_snapshots
    WHERE id = ?`).run(snapshotId);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_snapshots`).get().count, 0);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products`).get().count, 0);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_artifacts`).get().count, 0);
});

test("VEU retains Legacy custody but requires review before any source-count decrease", async () => {
  const { database, d1, artifactStore } = fixture();
  const veuRows = [
    {
      sourceKey: "fixture-veu",
      sourceRecordKey: "VEU-001",
      productKind: "veu_shower_rose",
      manufacturer: "",
      brand: "Current Shower",
      model: "  Current Shower 1  ",
      series: "",
      registrationNumber: "VEU-001",
      certificateNumber: "",
      approvalStatus: "approved",
      eligibleFrom: "2025-01-01",
      eligibleTo: "",
      availableInAustralia: true,
      attributes: { veuProductCategoryNumber: "17A" },
    },
    {
      sourceKey: "fixture-veu",
      sourceRecordKey: "VEU-003",
      productKind: "veu_shower_rose",
      manufacturer: "",
      brand: "Empty Window Shower",
      model: "Empty Window Shower 3",
      series: "",
      registrationNumber: "VEU-003",
      certificateNumber: "",
      approvalStatus: "legacy",
      eligibleFrom: "2025-01-02",
      eligibleTo: "2025-01-01",
      availableInAustralia: true,
      attributes: { veuProductCategoryNumber: "17A" },
    },
    {
      sourceKey: "fixture-veu",
      sourceRecordKey: "VEU-002",
      productKind: "veu_shower_rose",
      manufacturer: "",
      brand: "Legacy Shower",
      model: "Legacy Shower 2",
      series: "",
      registrationNumber: "VEU-002",
      certificateNumber: "",
      approvalStatus: "legacy",
      eligibleFrom: "2020-01-01",
      eligibleTo: "2024-12-31",
      availableInAustralia: true,
      attributes: { veuProductCategoryNumber: "17A" },
    },
  ];
  let currentRows = veuRows;
  const base = source("fixture-veu", "veu_shower_rose", "veu-approved-products");
  delete base.productKind;
  const veuParseGraphs = [];
  const veuDefinition = {
    registryCode: "veu-approved-products",
    title: "Fixture VEU public registry",
    sources: [{
      ...base,
      productKinds: ["veu_shower_rose"],
      minimumRecords: 1,
      requiresOfficialEligibleFrom: true,
      parse(bytes, contentType) {
        const parsed = base.parse(bytes, contentType);
        veuParseGraphs.push(parsed);
        return parsed;
      },
    }],
    async fetchSources() {
      return [{
        sourceKey: "fixture-veu",
        contentType: "application/json",
        bytes: new TextEncoder().encode(JSON.stringify(currentRows)),
      }];
    },
  };
  await syncOfficialProductRegistry(d1, veuDefinition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-08T00:00:00.000Z"),
  });
  assert.equal(veuParseGraphs.length, 2);
  assert.ok(veuParseGraphs.every(
    (records) => records[0].model === "Current Shower 1",
  ));
  const legacySearch = await searchOfficialProducts(d1, {
    productKind: "veu_shower_rose",
    installationDate: "2024-01-01",
    veuActivityCode: "17",
    query: "legacy",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(legacySearch.products.length, 1);
  const historicalSelection = await validateOfficialProductSelections(d1, {
    installationDate: "2024-01-01",
    requiredKinds: ["veu_shower_rose"],
    selectedProductIds: {
      veu_shower_rose: legacySearch.products[0].id,
    },
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(historicalSelection.selections[0].approvalStatus, "legacy");
  const currentLegacySearch = await searchOfficialProducts(d1, {
    productKind: "veu_shower_rose",
    installationDate: "2026-08-08",
    veuActivityCode: "17",
    query: "legacy",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(currentLegacySearch.products.length, 0);
  const retainedEmptyWindow = database.prepare(`SELECT attributes_json
    FROM compliance_official_products
    WHERE source_record_key = 'VEU-003'`).get();
  assert.equal(
    JSON.parse(retainedEmptyWindow.attributes_json).veuOfficialEligibilityWindow,
    "empty_inverted",
  );
  assert.equal(
    JSON.parse(retainedEmptyWindow.attributes_json).veuOfficialEffectiveFrom,
    "2025-01-02",
  );
  assert.equal(
    JSON.parse(retainedEmptyWindow.attributes_json).veuOfficialEffectiveTo,
    "2025-01-01",
  );
  for (const installationDate of ["2025-01-01", "2025-01-02"]) {
    const emptyWindowSearch = await searchOfficialProducts(d1, {
      productKind: "veu_shower_rose",
      installationDate,
      veuActivityCode: "17",
      query: "empty window",
    }, { now: new Date("2026-08-08T01:00:00.000Z") });
    assert.equal(emptyWindowSearch.products.length, 0);
  }
  await assert.rejects(
    validateOfficialProductSelections(d1, {
      installationDate: "2026-08-08",
      requiredKinds: ["veu_shower_rose"],
      selectedProductIds: {
        veu_shower_rose: legacySearch.products[0].id,
      },
    }, { now: new Date("2026-08-08T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"),
  );

  const approvedBeforeTransition = await searchOfficialProducts(d1, {
    productKind: "veu_shower_rose",
    installationDate: "2026-08-09",
    veuActivityCode: "17",
    query: "current shower",
  }, { now: new Date("2026-08-08T01:00:00.000Z") });
  assert.equal(approvedBeforeTransition.products.length, 1);
  const transitioned = {
    ...veuRows[0],
    approvalStatus: "legacy",
    eligibleTo: "2026-08-08",
  };
  currentRows = [transitioned, veuRows[1], veuRows[2]];
  const transitionSnapshot = await syncOfficialProductRegistry(d1, veuDefinition, {
    fetchImpl: async () => { throw new Error("direct fetch must not run"); },
    artifactStore,
    now: new Date("2026-08-10T00:00:00.000Z"),
  });
  const finalEligibleDay = await searchOfficialProducts(d1, {
    productKind: "veu_shower_rose",
    installationDate: "2026-08-08",
    veuActivityCode: "17",
    query: "current shower",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(finalEligibleDay.products.length, 1);
  assert.equal(finalEligibleDay.products[0].approvalStatus, "legacy");
  assert.equal(finalEligibleDay.products[0].eligibleTo, "2026-08-08");
  assert.equal(finalEligibleDay.products[0].snapshotId, transitionSnapshot.snapshotId);
  const finalDaySelection = await validateOfficialProductSelections(d1, {
    installationDate: "2026-08-08",
    requiredKinds: ["veu_shower_rose"],
    selectedProductIds: {
      veu_shower_rose: approvedBeforeTransition.products[0].id,
    },
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(finalDaySelection.selections[0].approvalStatus, "legacy");
  assert.equal(finalDaySelection.selections[0].eligibleTo, "2026-08-08");
  assert.equal(
    finalDaySelection.selections[0].snapshotId,
    transitionSnapshot.snapshotId,
  );
  const afterOfficialEnd = await searchOfficialProducts(d1, {
    productKind: "veu_shower_rose",
    installationDate: "2026-08-09",
    veuActivityCode: "17",
    query: "current shower",
  }, { now: new Date("2026-08-10T01:00:00.000Z") });
  assert.equal(afterOfficialEnd.products.length, 0);
  await assert.rejects(
    validateOfficialProductSelections(d1, {
      installationDate: "2026-08-09",
      requiredKinds: ["veu_shower_rose"],
      selectedProductIds: {
        veu_shower_rose: approvedBeforeTransition.products[0].id,
      },
    }, { now: new Date("2026-08-10T01:00:00.000Z") }),
    expectedError("OFFICIAL_PRODUCT_NOT_ELIGIBLE"),
  );

  currentRows = [transitioned];
  await assert.rejects(
    syncOfficialProductRegistry(d1, veuDefinition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      now: new Date("2026-08-11T00:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_COUNT_REGRESSION"),
  );
  currentRows = [{ ...transitioned, eligibleTo: "" }];
  await assert.rejects(
    syncOfficialProductRegistry(d1, veuDefinition, {
      fetchImpl: async () => { throw new Error("direct fetch must not run"); },
      artifactStore,
      now: new Date("2026-08-12T00:00:00.000Z"),
    }),
    expectedError("OFFICIAL_PRODUCT_SOURCE_INVALID"),
  );
});

test("live automatic feeds activate official products into searchable snapshots", async (t) => {
  const { database, d1 } = fixture();
  const artifactStore = fileArtifactStore();
  t.after(() => database.close());
  t.after(() => fs.rmSync(artifactStore.directory, { recursive: true, force: true }));
  const results = [];
  const now = new Date();
  const installationDate = now.toLocaleDateString("en-CA", {
    timeZone: "Australia/Sydney",
  });
  for (const registry of CREDITEX_AUTOMATIC_PRODUCT_REGISTRIES) {
    const refresh = () => syncOfficialProductRegistry(d1, registry, {
      fetchImpl: fetch,
      artifactStore,
      now,
      maximumStreamingRecordsPerRun: creditexAutomaticProductRegistryStreamingBudget(registry),
    });
    let result = await refresh();
    let calls = 1;
    while (await hasPendingCreditexOfficialProductRefresh(d1, registry.registryCode)) {
      assert.ok(calls < VEU_WORKER_SELF_CALL_LIMIT, `${registry.registryCode} did not finish scheduled work`);
      result = await refresh();
      calls += 1;
    }
    assert.ok(result.snapshotId, `${registry.registryCode} must activate a snapshot`);
    assert.notEqual(result.complete, false);
    results.push(result);
    t.diagnostic(`${registry.registryCode}: activated ${result.recordCount} official records`);
  }
  assert.ok(results[0].recordCount >= 30_000);
  assert.ok(results[1].recordCount >= CREDITEX_TESSA_PRODUCT_MINIMUM_RECORDS);
  assert.ok(results[2].recordCount >= 70_000);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products`).get().count, results.reduce(
      (total, result) => total + result.recordCount,
      0,
    ));
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_artifacts`).get().count, 13);
  assert.equal(artifactStore.objects.size, 13);

  const refrigerator = await searchOfficialProducts(d1, {
    productKind: "refrigerator_freezer",
    installationDate,
    query: "",
    limit: 1,
  }, { now });
  assert.equal(refrigerator.products.length, 1);
});

const VEU_WORKER_SELF_CALL_LIMIT = 16;

function liveVeuAcquisitionProgress(database) {
  const acquisition = database.prepare(`SELECT acquisition_id, phase,
      response_count, assembly_record_count, assembly_chunk_count
    FROM compliance_official_product_source_acquisitions
    WHERE registry_code = 'veu-approved-products'`).get();
  if (!acquisition) return null;
  const streams = database.prepare(`SELECT stream_index, page_count,
      record_count, last_record_id, terminal
    FROM compliance_official_product_source_acquisition_streams
    WHERE acquisition_id = ? ORDER BY stream_index`)
    .all(acquisition.acquisition_id);
  return {
    ...acquisition,
    streams: streams.map((stream) => ({ ...stream })),
  };
}

function assertLiveVeuProgressMonotonic(previous, current) {
  if (!previous || !current) return;
  assert.equal(current.acquisition_id, previous.acquisition_id);
  assert.ok(current.response_count >= previous.response_count);
  assert.ok(current.assembly_record_count >= previous.assembly_record_count);
  assert.ok(current.assembly_chunk_count >= previous.assembly_chunk_count);
  assert.equal(current.streams.length, previous.streams.length);
  current.streams.forEach((stream, index) => {
    const prior = previous.streams[index];
    assert.equal(stream.stream_index, prior.stream_index);
    assert.ok(stream.page_count >= prior.page_count);
    assert.ok(stream.record_count >= prior.record_count);
    if (stream.record_count === prior.record_count) {
      assert.equal(stream.last_record_id, prior.last_record_id);
    }
    assert.ok(stream.terminal >= prior.terminal);
  });
}

function trackedLiveVeuFetch(pageRequestCounts) {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/querydata") && typeof init.body === "string") {
      try {
        const payload = JSON.parse(init.body);
        const selections = payload.queries?.[0]?.Query?.Commands?.[0]
          ?.SemanticQueryDataShapeCommand?.Query?.Select || [];
        if (selections.length > 2) {
          pageRequestCounts.set(
            init.body,
            (pageRequestCounts.get(init.body) || 0) + 1,
          );
        }
      } catch {
        // The live source parser owns request validation; tracking is best effort.
      }
    }
    return fetch(input, init);
  };
}

async function runLiveVeuQuantum(d1, artifactStore, fetchImpl) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort("official-product-background-timeout"),
    17_500,
  );
  const startedAt = performance.now();
  try {
    const result = await syncOfficialProductRegistry(
      d1,
      CREDITEX_VEU_PRODUCT_REGISTRY,
      {
        artifactStore,
        fetchImpl,
        maximumStreamingRecordsPerRun:
          CREDITEX_AUTOMATIC_STREAMING_REFRESH_RECORD_BUDGET,
        now: new Date(),
        signal: controller.signal,
        sourceFetchTimeoutMs: 18_000,
      },
    );
    const elapsedMs = performance.now() - startedAt;
    assert.ok(elapsedMs < 18_000, `VEU quantum took ${elapsedMs}ms`);
    return { result, elapsedMs };
  } finally {
    clearTimeout(timeout);
  }
}

test("live VEU feed retains its exact artifact and activates every row", async (t) => {
  const { database, d1 } = fixture();
  const artifactStore = fileArtifactStore();
  const pageRequestCounts = new Map();
  const fetchImpl = trackedLiveVeuFetch(pageRequestCounts);
  t.after(() => database.close());
  t.after(() => fs.rmSync(artifactStore.directory, {
    recursive: true,
    force: true,
  }));
  let result = null;
  let previousProgress = null;
  let status = null;
  let invocations = 0;
  for (; invocations < VEU_WORKER_SELF_CALL_LIMIT; invocations += 1) {
    ({ result } = await runLiveVeuQuantum(d1, artifactStore, fetchImpl));
    const progress = liveVeuAcquisitionProgress(database);
    assertLiveVeuProgressMonotonic(previousProgress, progress);
    previousProgress = progress || previousProgress;
    status = await loadOfficialProductRegistryStatus(
      d1,
      CREDITEX_VEU_PRODUCT_REGISTRY.registryCode,
    );
    if (status.status === "current") {
      invocations += 1;
      break;
    }
  }
  assert.ok(invocations < VEU_WORKER_SELF_CALL_LIMIT);
  assert.equal(status?.status, "current");
  assert.ok(result);
  assert.ok(result.recordCount >= 70_000);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_products`).get().count, result.recordCount);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_artifacts`).get().count, 1);
  const artifact = database.prepare(`SELECT object_key
    FROM compliance_official_product_artifacts`).get();
  assert.ok(artifactStore.objects.has(artifact.object_key));
  assert.ok(pageRequestCounts.size >= Math.ceil(result.recordCount / 5_000));
  assert.ok([...pageRequestCounts.values()].every((count) => count === 1));
  const statuses = database.prepare(`SELECT approval_status status, count(*) count
    FROM compliance_official_products GROUP BY approval_status ORDER BY status`).all();
  assert.deepEqual(statuses.map(({ status }) => status), ["approved", "legacy"]);
  assert.equal(
    statuses.reduce((sum, { count }) => sum + Number(count), 0),
    result.recordCount,
  );
});

test("live VEU background acquisition finishes inside its bounded source quantum", async (t) => {
  const { database, d1 } = fixture();
  const artifactStore = fileArtifactStore();
  const pageRequestCounts = new Map();
  const fetchImpl = trackedLiveVeuFetch(pageRequestCounts);
  t.after(() => {
    database.close();
    fs.rmSync(artifactStore.directory, { recursive: true, force: true });
  });
  let result = null;
  let previousProgress = null;
  let invocations = 0;
  for (
    ;
    invocations < CREDITEX_VEU_DURABLE_ACQUISITION_MAX_CURRENT_SCALE_QUANTA;
    invocations += 1
  ) {
    ({ result } = await runLiveVeuQuantum(d1, artifactStore, fetchImpl));
    const progress = liveVeuAcquisitionProgress(database);
    assertLiveVeuProgressMonotonic(previousProgress, progress);
    previousProgress = progress || previousProgress;
    if (result.phase !== "acquisition") {
      invocations += 1;
      break;
    }
  }
  assert.ok(
    invocations <= CREDITEX_VEU_DURABLE_ACQUISITION_MAX_CURRENT_SCALE_QUANTA,
  );
  assert.ok(result);
  assert.equal(result.complete, false);
  assert.equal(result.phase, "supplements");
  assert.equal(result.stagedRecordCount, 0);
  assert.ok(result.recordCount >= 70_000);
  assert.ok(pageRequestCounts.size >= Math.ceil(result.recordCount / 5_000));
  assert.ok([...pageRequestCounts.values()].every((count) => count === 1));
  assert.ok(artifactStore.objects.size > 1);
  assert.equal(database.prepare(`SELECT count(*) count
    FROM compliance_official_product_refresh_progress`).get().count, 1);
});
