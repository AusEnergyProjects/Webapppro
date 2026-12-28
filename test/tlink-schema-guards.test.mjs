import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { CREDITEX_SCHEMA_GUARD_DEFINITIONS } from "../src/lib/creditex-schema-guards.ts";
import { TRADE_STOCK_SCHEMA_GUARD_DEFINITIONS } from "../src/lib/trade-stock-schema-guards.ts";
import {
  canonicalTlinkSchemaGuardSql,
  ensureTlinkSchemaGuards,
  TLINK_SCHEMA_GUARD_DEFINITIONS,
} from "../src/lib/tlink-schema-guards.ts";
const ALL_TLINK_GUARDS = [...TLINK_SCHEMA_GUARD_DEFINITIONS, ...TRADE_STOCK_SCHEMA_GUARD_DEFINITIONS];

test("parallel login readiness checks never install the same trigger", () => {
  const tlink = new Set(ALL_TLINK_GUARDS.map(guard => guard.name));
  assert.deepEqual(CREDITEX_SCHEMA_GUARD_DEFINITIONS.filter(guard => tlink.has(guard.name)), []);
});

function testD1(database) {
  class Statement {
    constructor(sql, values = []) { this.sql = sql; this.values = values; }
    bind(...values) { return new Statement(this.sql, values); }
    async all() { return { success: true, results: database.prepare(this.sql).all(...this.values) }; }
    async run() { const result = database.prepare(this.sql).run(...this.values); return { success: true, meta: { changes: Number(result.changes) } }; }
  }
  return {
    prepare(sql) { return new Statement(sql); },
    async batch(statements) {
      database.exec("BEGIN IMMEDIATE");
      try { const results = []; for (const statement of statements) results.push(await (/^\s*(?:SELECT|PRAGMA)\b/i.test(statement.sql) ? statement.all() : statement.run())); database.exec("COMMIT"); return results; }
      catch (error) { database.exec("ROLLBACK"); throw error; }
    },
  };
}

function schemaDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec(`
    CREATE TABLE trade_map_preparation(owner_uid text PRIMARY KEY,requested_revision integer DEFAULT 1,completed_revision integer DEFAULT 0,updated_at text);
    CREATE TABLE trade_crm_customers(id text, firebase_uid text, address_line_1 text,address_line_2 text,suburb text,address_state text,postcode text,record_status text);
    CREATE TABLE trade_crm_service_sites(id text, firebase_uid text, address_line_1 text,address_line_2 text,suburb text,address_state text,postcode text,record_status text);
    CREATE TABLE trade_team_members (
      id text, owner_uid text, member_uid text, status text,
      can_view_leads integer NOT NULL DEFAULT 0, can_manage_leads integer NOT NULL DEFAULT 0,
      can_create_jobs integer, can_manage_jobs integer, can_assign_jobs integer,
      can_view_customers integer, can_manage_customers integer,
      can_view_quotes integer, can_manage_quotes integer, can_send_quotes integer,
      can_view_invoices integer, can_manage_invoices integer,
      can_view_price_book integer, can_manage_price_book integer, can_apply_discounts integer,
      can_reschedule_jobs integer, can_manage_team integer, can_edit_team_permissions integer,
      can_view_field_evidence integer, can_manage_field_evidence integer,
      can_run_reports integer, can_search_customers integer, job_scope text DEFAULT 'own', schedule_scope text DEFAULT 'own'
    );
    CREATE TABLE trade_crm_job_details (
      work_order_id text, firebase_uid text, customer_source text,
      accepted_disclosure_snapshot text, accepted_disclosure_sha256 text,
      accepted_disclosure_at text, created_at text, service_site_id text
    );
    CREATE TABLE trade_crm_job_media (
      id text, work_order_id text, firebase_uid text, category text, content_type text,
      size_bytes integer, caption text, source text, photo_request_id text,
      photo_requirement_id text, request_revision integer, checklist_version text,
      customer_acknowledged_at text, evidence_envelope text, original_sha256 text,
      accepted_lead_source_photo_id text, accepted_lead_source_opportunity_id text,
      accepted_lead_source_preparation_id text, accepted_lead_source_release_id text,
      accepted_lead_prompt_id text, accepted_lead_service_categories text,
      accepted_disclosure_sha256 text, created_at text
    );
    CREATE TABLE trade_crm_job_media_events (
      job_media_id text, firebase_uid text, work_order_id text,
      actor_uid text, actor_member_id text
    );
    CREATE TABLE trade_team_member_files (
      id text, owner_uid text, team_member_id text, status text, expires_at text
    );
    CREATE TABLE trade_team_member_credentials (
      id text, owner_uid text, team_member_id text, credential_type text,
      rental_gate text, credential_number text, jurisdiction text, expires_at text,
      status text, file_id text, updated_at text
    );
    CREATE TABLE trade_work_orders (
      id text, firebase_uid text, source_reference text, source_type text, record_status text
    );
    CREATE TABLE trade_crm_appointments (
      id text, work_order_id text, firebase_uid text
    );
    CREATE TABLE trade_activity_customer_document_deliveries (
      id text PRIMARY KEY, work_order_id text, appointment_id text, firebase_uid text,
      recipient_email_sha256 text, activity_bindings text, document_ids text,
      document_sha256_set text, pack_sha256 text, delivery_generation integer,
      retry_of_delivery_id text, provider text, provider_message_id text,
      provider_status text, idempotency_key text, status text, accepted_at text,
      sent_at text, delivered_at text, failed_at text, last_error text,
      created_at text, updated_at text
    );
    CREATE TABLE trade_activity_customer_document_delivery_events (
      id text PRIMARY KEY, delivery_id text, provider_event_key text, event_type text,
      provider_status text, summary text, occurred_at text, created_at text
    );
    CREATE TABLE trade_opportunity_matches (
      id text, opportunity_id text, firebase_uid text, status text,
      matched_categories text, updated_at text
    );
    CREATE TABLE trade_opportunities (
      id text, source_reference text, status text, expires_at text
    );
    CREATE TABLE public_trade_lead_quote_photos (
      id text, opportunity_id text, prompt_id text, prompt_label text,
      service_categories text, content_type text, size_bytes integer,
      sha256 text, privacy_status text, status text
    );
    CREATE TABLE public_trade_lead_quote_preparations (
      id text, opportunity_id text, source_reference text, status text,
      withdrawn_at text, granted_at text, photo_prompt_ids text
    );
    CREATE TABLE public_trade_lead_contact_releases (
      id text, opportunity_id text, source_reference text, status text,
      withdrawn_at text, granted_at text
    );
  `);
  database.exec("ALTER TABLE trade_work_orders ADD COLUMN stage TEXT DEFAULT ''; ALTER TABLE trade_work_orders ADD COLUMN updated_at TEXT DEFAULT ''; ALTER TABLE trade_work_orders ADD COLUMN partner_type TEXT DEFAULT '';");
  const schema = fs.readFileSync(new URL("../db/schema.ts", import.meta.url), "utf8");
  for (const table of ["trade_price_book_items", "trade_crm_job_plans", "trade_crm_job_plan_requirements", "trade_crm_job_actuals", "trade_crm_commercial_handovers"]) {
    const start = schema.indexOf(`sqliteTable("${table}", {`), block = schema.slice(start, schema.indexOf("}, (table)", start));
    const columns = [...block.matchAll(/(?:text|integer|real)\("([a-z0-9_]+)"/g)].map(match => match[1]);
    database.exec(`CREATE TABLE ${table} (${columns.map(name => `${name} ${/cents|minutes|milli|position/.test(name) ? "INTEGER DEFAULT 0" : "TEXT DEFAULT ''"}`).join(",")})`);
  }
  database.exec(fs.readFileSync(new URL("../drizzle/0207_trade_stock.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0208_trade_stock_locations.sql", import.meta.url), "utf8"));
  database.exec("CREATE TABLE trade_crm_quote_execution_snapshots(id TEXT, firebase_uid TEXT); CREATE TABLE trade_sms_messages(id TEXT, firebase_uid TEXT, created_at TEXT);");
  for (const migration of ["0210_trade_solar_stock_snapshot.sql", "0212_trade_team_sms.sql", "0213_trade_stock_receipts.sql", "0214_trade_messages.sql", "0215_trade_message_media.sql", "0216_trade_team_calls.sql"]) {
    database.exec(fs.readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8"));
  }
  database.exec(fs.readFileSync(new URL("../drizzle/0231_trade_crews.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0236_trade_form_authoring_permission.sql", import.meta.url), "utf8"));
  return database;
}

const acceptedLeadFixture = {
  firebaseUid: "owner-1",
  workOrderId: "public-lead-work-match-1",
  opportunityId: "opportunity-1",
  sourceReference: "source-reference-1",
  preparationId: "preparation-1",
  releaseId: "release-1",
  disclosureSha256: "disclosure-sha-256",
  createdAt: "2026-08-13T01:02:03.000Z",
};

const acceptedLeadPhotos = [
  {
    id: "m1",
    sourcePhotoId: "source-photo-1",
    promptId: "prompt-1",
    label: "Front wall",
    contentType: "image/jpeg",
    sizeBytes: 101,
    sha256: "photo-sha-1",
    privacyStatus: "metadata-stripped",
  },
  {
    id: "m2",
    sourcePhotoId: "source-photo-2",
    promptId: "prompt-2",
    label: "Ceiling access",
    contentType: "image/png",
    sizeBytes: 202,
    sha256: "photo-sha-2",
    privacyStatus: "metadata-stripped",
  },
];

function seedAcceptedLeadSource(database) {
  const fixture = acceptedLeadFixture;
  database.prepare("INSERT INTO trade_work_orders (id, firebase_uid, source_reference, source_type, record_status) VALUES (?, ?, ?, 'public_lead', 'active')")
    .run(fixture.workOrderId, fixture.firebaseUid, "match-1");
  database.prepare("INSERT INTO trade_opportunity_matches (id, opportunity_id, firebase_uid, status, matched_categories, updated_at) VALUES ('match-1', ?, ?, 'interested', ?, ?)")
    .run(fixture.opportunityId, fixture.firebaseUid, JSON.stringify(["insulation"]), fixture.createdAt);
  database.prepare("INSERT INTO trade_opportunities (id, source_reference, status, expires_at) VALUES (?, ?, 'open', ?)")
    .run(fixture.opportunityId, fixture.sourceReference, "2026-08-14T01:02:03.000Z");
  database.prepare("INSERT INTO public_trade_lead_quote_preparations (id, opportunity_id, source_reference, status, withdrawn_at, granted_at, photo_prompt_ids) VALUES (?, ?, ?, 'active', '', ?, ?)")
    .run(
      fixture.preparationId,
      fixture.opportunityId,
      fixture.sourceReference,
      "2026-08-13T00:00:00.000Z",
      JSON.stringify(acceptedLeadPhotos.map((photo) => photo.promptId)),
    );
  database.prepare("INSERT INTO public_trade_lead_contact_releases (id, opportunity_id, source_reference, status, withdrawn_at, granted_at) VALUES (?, ?, ?, 'active', '', ?)")
    .run(fixture.releaseId, fixture.opportunityId, fixture.sourceReference, "2026-08-13T00:00:00.000Z");
  const sourcePhoto = database.prepare("INSERT INTO public_trade_lead_quote_photos (id, opportunity_id, prompt_id, prompt_label, service_categories, content_type, size_bytes, sha256, privacy_status, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')");
  for (const photo of acceptedLeadPhotos) {
    sourcePhoto.run(
      photo.sourcePhotoId,
      fixture.opportunityId,
      photo.promptId,
      photo.label,
      JSON.stringify(["insulation"]),
      photo.contentType,
      photo.sizeBytes,
      photo.sha256,
      photo.privacyStatus,
    );
  }
}

function insertAcceptedLeadMedia(database, photo, overrides = {}) {
  const fixture = acceptedLeadFixture;
  const values = {
    id: photo.id,
    evidenceEnvelope: JSON.stringify({
      contract: "tlink-accepted-public-lead-job-file-v1",
      privacyStatus: photo.privacyStatus,
    }),
    serviceCategories: JSON.stringify(["insulation"]),
    ...overrides,
  };
  database.prepare(`
    INSERT INTO trade_crm_job_media (
      id, work_order_id, firebase_uid, category, content_type, size_bytes, caption, source,
      photo_request_id, photo_requirement_id, request_revision, checklist_version,
      customer_acknowledged_at, evidence_envelope, original_sha256,
      accepted_lead_source_photo_id, accepted_lead_source_opportunity_id,
      accepted_lead_source_preparation_id, accepted_lead_source_release_id,
      accepted_lead_prompt_id, accepted_lead_service_categories,
      accepted_disclosure_sha256, created_at
    ) VALUES (?, ?, ?, 'before', ?, ?, ?, 'accepted_public_lead', '', '', 0, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    values.id,
    fixture.workOrderId,
    fixture.firebaseUid,
    photo.contentType,
    photo.sizeBytes,
    photo.label,
    fixture.createdAt,
    values.evidenceEnvelope,
    photo.sha256,
    photo.sourcePhotoId,
    fixture.opportunityId,
    fixture.preparationId,
    fixture.releaseId,
    photo.promptId,
    values.serviceCategories,
    fixture.disclosureSha256,
    fixture.createdAt,
  );
}

function insertAcceptedLeadJobDetails(database, snapshot, acceptedDisclosureAt = acceptedLeadFixture.createdAt) {
  database.prepare(`
    INSERT INTO trade_crm_job_details (
      work_order_id, firebase_uid, customer_source, accepted_disclosure_snapshot,
      accepted_disclosure_sha256, accepted_disclosure_at, created_at
    ) VALUES (?, ?, 'public_lead_released', ?, ?, ?, ?)
  `).run(
    acceptedLeadFixture.workOrderId,
    acceptedLeadFixture.firebaseUid,
    JSON.stringify(snapshot),
    acceptedLeadFixture.disclosureSha256,
    acceptedDisclosureAt,
    acceptedLeadFixture.createdAt,
  );
}

test("Sites-safe TLink migrations contain no trigger bodies", () => {
  for (const name of ["0131_trade_team_permissions_and_member_files.sql", "0132_public_lead_accepted_disclosure.sql", "0133_public_lead_job_files.sql", "0172_trade_team_sres_credentials.sql", "0173_trade_activity_customer_document_delivery.sql", "0229_trade_map_preparation.sql"]) {
    const source = fs.readFileSync(new URL(`../drizzle/${name}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /CREATE\s+TRIGGER/i, name);
    for (const statement of source.split(";").map((item) => item.trim()).filter(Boolean)) {
      assert.doesNotMatch(statement, /\bBEGIN\b/i, `${name} is individually parseable by Sites`);
    }
  }
});

test("specialist credential roles have exact database type constraints", () => {
  const migration = fs.readFileSync(new URL("../drizzle/0172_trade_team_sres_credentials.sql", import.meta.url), "utf8");
  const schema = fs.readFileSync(new URL("../db/schema.ts", import.meta.url), "utf8");
  for (const source of [migration, schema]) {
    for (const role of ["licensed_plumber", "registered_plumber", "refrigerant_handler"]) assert.match(source, new RegExp(`'${role}'`));
    assert.match(source, /licensed_plumber' OR .*credentialType|licensed_plumber' OR `credential_type` = 'licence'/);
    assert.match(source, /registered_plumber' OR .*credentialType|registered_plumber' OR `credential_type` = 'registration'/);
    assert.match(source, /refrigerant_handler' OR .*credentialType|refrigerant_handler' OR `credential_type` = 'licence'/);
  }
  const createCredentials = migration.split("--> statement-breakpoint")
    .map((statement) => statement.trim()).find((statement) => statement.startsWith("CREATE TABLE `__new_trade_team_member_credentials`"));
  assert.ok(createCredentials);
  const database = new DatabaseSync(":memory:");
  database.exec("CREATE TABLE trade_team_members (id text PRIMARY KEY)");
  database.prepare("INSERT INTO trade_team_members (id) VALUES (?)").run("worker");
  database.exec(createCredentials);
  const insert = database.prepare(`INSERT INTO __new_trade_team_member_credentials
    (id, owner_uid, team_member_id, credential_type, name, credential_number, issuer, jurisdiction,
     expires_at, status, file_id, created_at, updated_at, rental_gate)
    VALUES (?, 'owner', 'worker', ?, 'Opaque credential', 'NUMBER', 'Issuer', 'VIC',
      '2099-01-01', 'active', ?, '2026-09-08T00:00:00.000Z', '2026-09-08T00:00:00.000Z', ?)`);
  for (const [role, type] of [
    ["licensed_plumber", "licence"],
    ["registered_plumber", "registration"],
    ["refrigerant_handler", "licence"],
  ]) {
    insert.run(`valid-${role}`, type, `file-valid-${role}`, role);
    assert.throws(() => insert.run(`invalid-${role}`, type === "licence" ? "registration" : "licence", `file-invalid-${role}`, role),
      /CHECK constraint failed/);
  }
  database.close();
});

test("runtime installer creates and verifies every TLink integrity guard", async () => {
  const database = schemaDatabase();
  const d1 = testD1(database);
  await ensureTlinkSchemaGuards(d1);
  await ensureTlinkSchemaGuards(d1);
  const installed = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger' ORDER BY name").all();
  assert.deepEqual(installed.map((row) => row.name), ALL_TLINK_GUARDS.map((item) => item.name).sort());
  database.close();
  assert.equal(TLINK_SCHEMA_GUARD_DEFINITIONS.length, 29);
});

test("installed guards read only their own trigger definitions and do not reread unchanged TLink SQL", async () => {
  const database = schemaDatabase();
  try {
    const base = testD1(database);
    await ensureTlinkSchemaGuards(base);
    database.exec("CREATE TRIGGER unrelated AFTER INSERT ON trade_team_members BEGIN SELECT 1; END;");
    const reads = [];
    const d1 = {
      ...base,
      async batch(statements) {
        const results = await base.batch(statements);
        for (const [index, statement] of statements.entries()) {
          if (statement.sql.includes("sqlite_schema") && statement.sql.includes("'trigger'")) {
            reads.push(results[index].results.map(row => row.name).sort());
          }
        }
        return results;
      },
    };
    await ensureTlinkSchemaGuards(d1);
    const stock = TRADE_STOCK_SCHEMA_GUARD_DEFINITIONS.map(guard => guard.name).sort();
    assert.deepEqual(reads, [TLINK_SCHEMA_GUARD_DEFINITIONS.map(guard => guard.name).sort(), stock]);
  } finally { database.close(); }
});

test("a failed trigger snapshot cannot mark TLink ready or hide a changed deletion guard", async () => {
  const database = schemaDatabase();
  try {
    const base = testD1(database);
    await ensureTlinkSchemaGuards(base);
    let failed = true;
    const d1 = {
      ...base,
      async batch(statements) {
        const results = await base.batch(statements);
        return results.map((result, index) => failed && statements[index].sql.includes("type = 'trigger'")
          ? { ...result, success: false } : result);
      },
    };
    await assert.rejects(ensureTlinkSchemaGuards(d1), /TLINK_SCHEMA_VERIFICATION_UNAVAILABLE/);
    failed = false;
    const guard = TLINK_SCHEMA_GUARD_DEFINITIONS.find(item => item.name === "trade_crm_job_media_accepted_lead_delete_guard");
    database.exec(`DROP TRIGGER ${guard.name}; CREATE TRIGGER ${guard.name} BEFORE DELETE ON trade_crm_job_media BEGIN SELECT 1; END;`);
    await assert.rejects(ensureTlinkSchemaGuards(d1), /JOB_DELETION_SCHEMA_GUARD_MISMATCH/);
    database.exec(`DROP TRIGGER ${guard.name};`);
    await ensureTlinkSchemaGuards(d1);
    const installed = database.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name=?").get(guard.name);
    assert.equal(canonicalTlinkSchemaGuardSql(installed.sql), canonicalTlinkSchemaGuardSql(guard.sql));
  } finally { database.close(); }
});

test("cold TLink schema checks use one read batch and completed warm checks do no I/O", async () => {
  const database = schemaDatabase();
  const base = testD1(database);
  const batches = [];
  let operations = 0;
  const d1 = {
    prepare(sql) {
      operations += 1;
      const statement = base.prepare(sql);
      if (/^PRAGMA\b/.test(sql)) {
        // D1 batch runs this statement; an individual network read is a regression.
        return { ...statement, all: () => { throw new Error("Sequential schema read"); }, run: () => statement.run() };
      }
      return statement;
    },
    async batch(statements) {
      operations += 1;
      batches.push(statements.map(statement => statement.sql));
      return base.batch(statements.map(statement => base.prepare(statement.sql).bind(...(statement.values || []))));
    },
  };
  try {
    await ensureTlinkSchemaGuards(d1);
    const schemaBatches = batches.filter(statements => statements.some(sql => /^PRAGMA\b/.test(sql)));
    assert.equal(schemaBatches.length, 1);
    assert.equal(schemaBatches[0].length, 31);
    assert.equal(schemaBatches[0].slice(0, 29).every(sql => /^PRAGMA table_xinfo/.test(sql)), true);
    assert.match(schemaBatches[0][29], /^SELECT type,name,sql FROM sqlite_schema/);
    assert.match(schemaBatches[0][30], /type = 'trigger' AND name IN .*json_each/);
    const completedOperations = operations;
    await ensureTlinkSchemaGuards(d1);
    assert.equal(operations, completedOperations);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'trigger'").get().total, ALL_TLINK_GUARDS.length);
  } finally { database.close(); }
});

test("a new worker reads only TLink triggers once when the schema is current", async () => {
  const database = schemaDatabase();
  try {
    await ensureTlinkSchemaGuards(testD1(database));
    const base = testD1(database);
    const reads = [];
    let batches = 0;
    const worker = { ...base, async batch(statements) {
      batches++;
      assert.equal(statements.length, batches === 1 ? 31 : 2);
      return base.batch(statements);
    }, prepare(sql) {
      if (/SELECT name, sql FROM sqlite_schema WHERE type = .trigger./.test(sql)) reads.push(sql);
      return base.prepare(sql);
    } };
    await ensureTlinkSchemaGuards(worker);
    assert.equal(batches, 2, "TLink and stock must share the initial metadata read");
    assert.equal(reads.length, 1);
    assert.match(reads[0], /name IN .*json_each/);
    const names = TLINK_SCHEMA_GUARD_DEFINITIONS.map(entry => entry.name);
    assert.deepEqual(database.prepare(reads[0]).all(JSON.stringify(names)).map(row => row.name).sort(), names.sort());
  } finally { database.close(); }
});

test("incomplete or failed schema batches cannot mark TLink ready or install guards", async () => {
  for (const corrupt of [
    results => results.slice(1),
    results => results.map((result, index) => index === 0 ? { ...result, success: false } : result),
    results => results.map((result, index) => index === results.length - 2 ? { ...result, success: false } : result),
    results => results.map((result, index) => index === results.length - 2 ? { success: true, results: [{ name: "table" }] } : result),
    results => results.map((result, index) => index === results.length - 1 ? { success: true, results: [null] } : result),
    results => results.map((result, index) => index === results.length - 1 ? { success: true } : result),
  ]) {
    const database = schemaDatabase();
    const base = testD1(database);
    let corrupted = true;
    const d1 = {
      ...base,
      async batch(statements) {
        const results = await base.batch(statements);
        return corrupted ? corrupt(results) : results;
      },
    };
    try {
      await assert.rejects(ensureTlinkSchemaGuards(d1), /TLINK_SCHEMA_VERIFICATION_UNAVAILABLE/);
      assert.equal(database.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'trigger'").get().total, 0);
      corrupted = false;
      await ensureTlinkSchemaGuards(d1);
      assert.equal(database.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'trigger'").get().total, ALL_TLINK_GUARDS.length);
    } finally { database.close(); }
  }
});

test("TLink guard verification survives another request's stalled and then cancelled I/O", async () => {
  const database = schemaDatabase();
  const base = testD1(database);
  const parked = Promise.withResolvers();
  let reads = 0;
  const d1 = {
    ...base,
    async batch(statements) {
      reads += 1;
      if (reads === 1) await parked.promise;
      return base.batch(statements);
    },
    prepare(sql) {
      const statement = base.prepare(sql);
      return {
        ...statement,
        bind: (...values) => statement.bind(...values),
        async all() {
          reads += 1;
          return statement.all();
        },
        run: () => statement.run(),
      };
    },
  };
  const interrupted = ensureTlinkSchemaGuards(d1).catch((error) => error);
  let timer;
  try {
    await Promise.race([
      ensureTlinkSchemaGuards(d1),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The new request inherited stalled I/O')), 1000); }),
    ]);
    const completedReads = reads;
    parked.reject(new Error('Original request disconnected'));
    assert.match((await interrupted).message, /Original request disconnected/);
    await ensureTlinkSchemaGuards(d1);
    assert.equal(reads, completedReads);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'trigger'").get().total, ALL_TLINK_GUARDS.length);
  } finally {
    clearTimeout(timer);
    parked.reject(new Error('Fixture cleanup'));
    await interrupted;
    database.close();
  }
});

test("TLink retries a failed schema verification without caching the failure", async () => {
  const database = schemaDatabase();
  const base = testD1(database);
  let fail = true;
  const d1 = {
    ...base,
    prepare(sql) {
      if (fail) { fail = false; throw new Error('D1 unavailable'); }
      return base.prepare(sql);
    },
  };
  try {
    await assert.rejects(ensureTlinkSchemaGuards(d1), /D1 unavailable/);
    await ensureTlinkSchemaGuards(d1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'trigger'").get().total, ALL_TLINK_GUARDS.length);
  } finally { database.close(); }
});

test("runtime installer accepts equivalent persisted SQLite trigger formatting", () => {
  const compact = "CREATE TRIGGER example BEFORE UPDATE ON records BEGIN SELECT CASE WHEN (NEW.value = 'keep  two  spaces') THEN RAISE(ABORT, 'no change') END; END;";
  const formatted = `CREATE TRIGGER IF NOT EXISTS example BEFORE UPDATE ON records
    BEGIN
      SELECT CASE WHEN( NEW.value = 'keep  two  spaces' )
        THEN RAISE(ABORT, 'no change') END;
    END;`;
  assert.equal(canonicalTlinkSchemaGuardSql(compact), canonicalTlinkSchemaGuardSql(formatted));
});

test("runtime installer accepts multiline formatting for unchanged failed Sites triggers", () => {
  const prior = [
    `CREATE TRIGGER \`trade_crm_job_media_accepted_lead_update_guard\`
BEFORE UPDATE ON \`trade_crm_job_media\`
FOR EACH ROW
WHEN OLD.source = 'accepted_public_lead'
BEGIN
  SELECT RAISE(ABORT, 'accepted public lead job file is immutable');
END;`,
    `CREATE TRIGGER \`trade_crm_job_media_events_insert_guard\`
BEFORE INSERT ON \`trade_crm_job_media_events\`
FOR EACH ROW
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM trade_crm_job_media media
    WHERE media.id = NEW.job_media_id
      AND media.firebase_uid = NEW.firebase_uid
      AND media.work_order_id = NEW.work_order_id
  ) OR NOT EXISTS (
    SELECT 1 FROM trade_team_members member
    WHERE member.id = NEW.actor_member_id
      AND member.owner_uid = NEW.firebase_uid
      AND member.member_uid = NEW.actor_uid
      AND member.status = 'active'
  ) THEN RAISE(ABORT, 'job file event scope is invalid') END;
END;`,
  ];
  for (const sql of prior) {
    const name = sql.match(/CREATE\s+TRIGGER\s+`([^`]+)`/i)?.[1] || "";
    const current = TLINK_SCHEMA_GUARD_DEFINITIONS.find((definition) => definition.name === name);
    assert.ok(current, name);
    assert.equal(canonicalTlinkSchemaGuardSql(sql), canonicalTlinkSchemaGuardSql(current.sql), name);
  }
});

test("runtime installer rejects weaker predecessor definitions after semantic hardening", async () => {
  const hardened = new Map(TLINK_SCHEMA_GUARD_DEFINITIONS.map((definition) => [definition.name, definition.sql]));
  const predecessors = [
    {
      name: "trade_crm_job_details_accepted_disclosure_insert_guard",
      sql: hardened.get("trade_crm_job_details_accepted_disclosure_insert_guard")
        .replace(" IS NOT 'tlink-public-lead-accepted-disclosure-v1'", " <> 'tlink-public-lead-accepted-disclosure-v1'")
        .replace(" OR datetime(NEW.accepted_disclosure_at) IS NULL", ""),
    },
    {
      name: "trade_crm_job_details_accepted_disclosure_update_guard",
      sql: hardened.get("trade_crm_job_details_accepted_disclosure_update_guard").replaceAll(" IS NOT ", " <> "),
    },
    {
      name: "trade_crm_job_media_accepted_lead_insert_guard",
      sql: hardened.get("trade_crm_job_media_accepted_lead_insert_guard")
        .replace(" IS NOT 'tlink-accepted-public-lead-job-file-v1'", " <> 'tlink-accepted-public-lead-job-file-v1'")
        .replace(" OR json_type(NEW.accepted_lead_service_categories) IS NOT 'array'", ""),
    },
    {
      name: "trade_crm_job_details_accepted_job_file_manifest_guard",
      sql: hardened.get("trade_crm_job_details_accepted_job_file_manifest_guard")
        .replace(" OR (SELECT COUNT(DISTINCT json_extract(manifest.value, '$.id')) FROM json_each(NEW.accepted_disclosure_snapshot, '$.photos') manifest) <> json_array_length(NEW.accepted_disclosure_snapshot, '$.photos')", ""),
    },
  ];

  for (const predecessor of predecessors) {
    const current = hardened.get(predecessor.name);
    assert.ok(current, predecessor.name);
    assert.notEqual(canonicalTlinkSchemaGuardSql(predecessor.sql), canonicalTlinkSchemaGuardSql(current), predecessor.name);
    const database = schemaDatabase();
    database.exec(predecessor.sql);
    await assert.rejects(
      ensureTlinkSchemaGuards(testD1(database)),
      new RegExp(`TLINK_SCHEMA_GUARD_MISMATCH:${predecessor.name}`),
    );
    database.close();
  }
});

test("accepted disclosure, job media and manifest guards reject malformed or incomplete records", async () => {
  const database = schemaDatabase();
  await ensureTlinkSchemaGuards(testD1(database));
  seedAcceptedLeadSource(database);

  assert.throws(
    () => insertAcceptedLeadMedia(database, acceptedLeadPhotos[0], {
      id: "bad-envelope",
      evidenceEnvelope: JSON.stringify({ privacyStatus: "metadata-stripped" }),
    }),
    /accepted public lead job file source is invalid/,
  );
  assert.throws(
    () => insertAcceptedLeadMedia(database, acceptedLeadPhotos[0], {
      id: "bad-categories",
      serviceCategories: JSON.stringify({ insulation: true }),
    }),
    /accepted public lead job file source is invalid/,
  );

  for (const photo of acceptedLeadPhotos) insertAcceptedLeadMedia(database, photo);

  assert.throws(
    () => insertAcceptedLeadJobDetails(database, { photos: acceptedLeadPhotos }),
    /accepted public lead disclosure required/,
  );
  assert.throws(
    () => insertAcceptedLeadJobDetails(database, {
      contract: "tlink-public-lead-accepted-disclosure-v1",
      photos: acceptedLeadPhotos,
    }, "not-a-date"),
    /accepted public lead disclosure required/,
  );
  assert.throws(
    () => insertAcceptedLeadJobDetails(database, {
      contract: "tlink-public-lead-accepted-disclosure-v1",
    }),
    /accepted public lead job file manifest is incomplete/,
  );
  assert.throws(
    () => insertAcceptedLeadJobDetails(database, {
      contract: "tlink-public-lead-accepted-disclosure-v1",
      photos: [acceptedLeadPhotos[0], acceptedLeadPhotos[0]],
    }),
    /accepted public lead job file manifest is incomplete/,
  );

  insertAcceptedLeadJobDetails(database, {
    contract: "tlink-public-lead-accepted-disclosure-v1",
    photos: acceptedLeadPhotos,
  });
  assert.throws(
    () => database.prepare("UPDATE trade_crm_job_details SET accepted_disclosure_snapshot = NULL WHERE work_order_id = ?").run(acceptedLeadFixture.workOrderId),
    /accepted public lead disclosure is immutable/,
  );
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM trade_crm_job_details").get().count, 1);
  database.close();
});

test("customer document delivery guards enforce scope, retry lineage, monotonic status and immutable events", async () => {
  const database = schemaDatabase();
  await ensureTlinkSchemaGuards(testD1(database));
  database.prepare("INSERT INTO trade_work_orders (id, firebase_uid, source_reference, source_type, record_status) VALUES ('work-1', 'owner-1', '', 'internal', 'active')").run();
  database.prepare("INSERT INTO trade_crm_appointments (id, work_order_id, firebase_uid) VALUES ('appointment-1', 'work-1', 'owner-1')").run();
  const insert = database.prepare(`INSERT INTO trade_activity_customer_document_deliveries
    (id, work_order_id, appointment_id, firebase_uid, recipient_email_sha256,
     activity_bindings, document_ids, document_sha256_set, pack_sha256,
     delivery_generation, retry_of_delivery_id, provider, provider_message_id,
     provider_status, idempotency_key, status, accepted_at, sent_at,
     delivered_at, failed_at, last_error, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'resend', '', '', ?, 'queued', '', '', '', '', '', ?, ?)`);
  const hash = "a".repeat(64);
  const packHash = "b".repeat(64);
  const now = "2026-09-08T00:00:00.000Z";
  assert.throws(
    () => insert.run("delivery-bad", "work-1", "missing", "owner-1", hash, "[]", "[]", "[]", packHash, 1, "", "key-bad", now, now),
    /customer document delivery binding is invalid/,
  );
  insert.run("delivery-1", "work-1", "appointment-1", "owner-1", hash, "[]", "[]", "[]", packHash, 1, "", "key-1", now, now);
  assert.throws(
    () => insert.run("delivery-2", "work-1", "appointment-1", "owner-1", hash, "[]", "[]", "[]", packHash, 2, "missing", "key-2", now, now),
    /customer document delivery binding is invalid/,
  );

  database.prepare("UPDATE trade_activity_customer_document_deliveries SET status = 'sending', updated_at = ? WHERE id = 'delivery-1'").run("2026-09-08T00:01:00.000Z");
  database.prepare("UPDATE trade_activity_customer_document_deliveries SET status = 'provider_accepted', provider_message_id = 'resend-1', accepted_at = ?, sent_at = ?, updated_at = ? WHERE id = 'delivery-1'")
    .run("2026-09-08T00:02:00.000Z", "2026-09-08T00:02:00.000Z", "2026-09-08T00:02:00.000Z");
  database.prepare("UPDATE trade_activity_customer_document_deliveries SET status = 'delivered', delivered_at = ?, updated_at = ? WHERE id = 'delivery-1'")
    .run("2026-09-08T00:03:00.000Z", "2026-09-08T00:03:00.000Z");
  database.prepare("UPDATE trade_activity_customer_document_deliveries SET status = 'bounced', failed_at = ?, last_error = 'email.bounced', updated_at = ? WHERE id = 'delivery-1'")
    .run("2026-09-08T00:04:00.000Z", "2026-09-08T00:04:00.000Z");
  assert.throws(
    () => database.prepare("UPDATE trade_activity_customer_document_deliveries SET status = 'delivered' WHERE id = 'delivery-1'").run(),
    /customer document delivery history is immutable and monotonic/,
  );
  assert.throws(
    () => database.prepare("UPDATE trade_activity_customer_document_deliveries SET pack_sha256 = ? WHERE id = 'delivery-1'").run("c".repeat(64)),
    /customer document delivery history is immutable and monotonic/,
  );

  database.prepare(`INSERT INTO trade_activity_customer_document_delivery_events
    (id, delivery_id, provider_event_key, event_type, provider_status, summary, occurred_at, created_at)
    VALUES ('event-1', 'delivery-1', 'resend:event-1', 'email.bounced', 'email.bounced', 'Bounce recorded.', ?, ?)`)
    .run("2026-09-08T00:04:00.000Z", "2026-09-08T00:04:00.000Z");
  assert.throws(
    () => database.prepare("UPDATE trade_activity_customer_document_delivery_events SET summary = 'changed' WHERE id = 'event-1'").run(),
    /Customer document delivery events are immutable/,
  );
  assert.throws(
    () => database.prepare("DELETE FROM trade_activity_customer_document_delivery_events WHERE id = 'event-1'").run(),
    /Customer document delivery event history must be retained/,
  );
  database.close();
});

test("runtime installer fails closed for missing migrations and mismatched guards", async () => {
  const missing = new DatabaseSync(":memory:");
  await assert.rejects(ensureTlinkSchemaGuards(testD1(missing)), /TLINK_SCHEMA_MIGRATIONS_REQUIRED/);
  missing.close();

  const mismatched = schemaDatabase();
  mismatched.exec("CREATE TRIGGER trade_team_members_permissions_insert_guard BEFORE INSERT ON trade_team_members BEGIN SELECT RAISE(ABORT, 'wrong guard'); END;");
  await assert.rejects(
    ensureTlinkSchemaGuards(testD1(mismatched)),
    /TLINK_SCHEMA_GUARD_MISMATCH:trade_team_members_permissions_insert_guard/,
  );
  mismatched.close();
});

test("runtime installer requires the specialist credential role schema", async () => {
  const missingCredentials = schemaDatabase();
  missingCredentials.exec("DROP TABLE trade_team_member_credentials");
  await assert.rejects(
    ensureTlinkSchemaGuards(testD1(missingCredentials)),
    /TLINK_SCHEMA_MIGRATIONS_REQUIRED:table:trade_team_member_credentials/,
  );
  missingCredentials.close();
});

test("runtime installer requires the price-book category migration", async () => {
  const missingCategory = schemaDatabase();
  missingCategory.exec("ALTER TABLE trade_price_book_items DROP COLUMN category");
  const d1 = testD1(missingCategory);
  await assert.rejects(ensureTlinkSchemaGuards(d1), /TLINK_SCHEMA_MIGRATIONS_REQUIRED:column:trade_price_book_items.category/);
  assert.equal(missingCategory.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'trigger'").get().total, 0);
  missingCategory.exec("ALTER TABLE trade_price_book_items ADD COLUMN category TEXT DEFAULT ''");
  await ensureTlinkSchemaGuards(d1);
  assert.equal(missingCategory.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'trigger'").get().total, ALL_TLINK_GUARDS.length);
  missingCategory.close();
});

test("team access, Interested handoff, health and minute cron install guards before guarded work", () => {
  const access = fs.readFileSync(new URL("../src/lib/trade-team-server.ts", import.meta.url), "utf8");
  const businessContext = fs.readFileSync(new URL("../src/lib/trade-business-context-server.ts", import.meta.url), "utf8");
  const workflow = fs.readFileSync(new URL("../src/lib/public-lead-quote-workflow-server.ts", import.meta.url), "utf8");
  const worker = fs.readFileSync(new URL("../worker/index.ts", import.meta.url), "utf8");
  assert.match(access, /await selectTradeBusiness\(request, identity\)/);
  assert.match(businessContext, /await ensureTlinkSchemaGuards\(db\)[\s\S]*await db\.prepare/);
  assert.match(workflow, /await ensureTlinkSchemaGuards\(db\)/);
  assert.match(worker, /pathname === "\/api\/health"[\s\S]*await ensureTlinkSchemaGuards\(getD1\(\)\)/);
  assert.match(worker, /controller\.cron === NOTIFICATION_DELIVERY_CRON[\s\S]*ensureTlinkSchemaGuards\(getD1\(\)\)/);
});
