import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  CREDITEX_CALCULATOR_AUTHORING_SCHEMA_GUARD_DEFINITIONS,
  CREDITEX_PILOT_SCHEMA_GUARD_DEFINITIONS,
  CREDITEX_SCHEMA_GUARD_DEFINITIONS,
  canonicalCreditexSchemaGuardSql,
  ensureCreditexSchemaGuards,
  ensureCreditexPilotSchemaGuards,
  ensureCreditexOfficialSourceCustodySchemaGuards,
} from "../src/lib/creditex-schema-guards.ts";
import { JOB_DELETION_SCHEMA_GUARDS } from "../src/lib/trade-job-deletion-schema-guards.ts";

const HASH = "a".repeat(64);
const NOW = "2026-08-01T00:00:00.000Z";

// The SQL guard contracts are exercised below. This fixture isolates request
// lifetime behaviour while presenting an already installed, valid schema.
function installedSchemaD1(firstRead = () => {}, options = {}) {
  let reads = 0, roundTrips = 0, writes = 0;
  const guards = new Map([...CREDITEX_SCHEMA_GUARD_DEFINITIONS, ...CREDITEX_PILOT_SCHEMA_GUARD_DEFINITIONS].map(guard => [guard.name, guard.sql]));
  async function read(sql, requested) {
    reads += 1;
    if (reads === 1) await firstRead();
    if (sql.includes("type = 'trigger'")) return { success: true, results: [...guards].filter(([name]) => !requested || requested.has(name)).map(([name, sql]) => ({ name, sql })) };
    if (sql.includes("type = 'table'")) return { success: true, results: [...sql.matchAll(/'([^']+)'/g)].map((match) => ({ name: match[1] })).filter(row => row.name !== options.missingTable) };
    if (sql === "PRAGMA table_xinfo(`compliance_cases`)") return { success: true, results: ['commercial_handoff_id', 'accepted_quote_version_id', 'accepted_scope_sha256', 'compliance_intent_id'].filter(name => name !== options.missingColumn).map(name => ({ name })) };
    if (sql === "PRAGMA table_xinfo(`trade_work_order_compliance_intents`)") return { success: true, results: options.missingColumn === 'intent_key' ? [] : [{ name: 'intent_key' }] };
    throw new Error(`Unexpected schema read: ${sql}`);
  }
  return {
    get reads() { return reads; },
    get roundTrips() { return roundTrips; },
    get writes() { return writes; },
    guards,
    prepare(sql) {
      return {
        sql,
        bind(names) {
          assert.match(sql, /type = 'trigger' AND name IN \(SELECT value FROM json_each\(\?\)\)/);
          const requested = new Set(JSON.parse(names));
          assert.ok(requested.size > 0);
          return { sql, requested, async all() { roundTrips++; return read(sql, requested); } };
        },
        async all() { roundTrips++; return read(sql); },
        async first() {
          roundTrips++;
          assert.match(sql, /compliance_calculator_authoring_receipts/);
          return { row_count: options.preseeded || 0 };
        },
      };
    },
    async batch(statements) {
      roundTrips++;
      if (statements.every(statement => /^(SELECT|PRAGMA)\b/.test(statement.sql))) return Promise.all(statements.map(statement => read(statement.sql, statement.requested)));
      assert.ok(options.allowWrites, 'The complete schema must not need an installation');
      return statements.map(({ sql }) => {
        writes++;
        const drop = sql.match(/^DROP TRIGGER `([^`]+)`/);
        const create = sql.match(/^CREATE TRIGGER (?:IF NOT EXISTS )?[`"]?([a-z_]+)/);
        assert.ok(drop || create, sql);
        if (!options.ignoreWrites) {
          if (drop) guards.delete(drop[1]);
          else if (!guards.has(create[1])) guards.set(create[1], sql);
        }
        return { success: true, results: [] };
      });
    },
  };
}

test("fully installed Creditex guards verify identical schema and SQL in one round trip with no writes", async () => {
  const database = installedSchemaD1();
  await ensureCreditexSchemaGuards(database);
  assert.equal(database.roundTrips, 1); assert.equal(database.reads, 4); assert.equal(database.writes, 0);
  await ensureCreditexSchemaGuards(database); assert.equal(database.roundTrips, 1);
});

test("malformed Creditex snapshots cannot install triggers or cache readiness", async () => {
  for (const corrupt of [
    rows => rows.slice(0, 3),
    rows => [...rows, rows[0]],
    rows => rows.map((row, index) => index === 2 ? { ...row, success: false } : row),
    rows => rows.map((row, index) => index === 3 ? { success: true } : row),
    rows => rows.map((row, index) => index === 3 ? { success: true, results: [{ name: "unexpected", sql: null }] } : row),
  ]) {
    const database = installedSchemaD1();
    const batch = database.batch;
    database.batch = async statements => corrupt(await batch(statements));
    await assert.rejects(ensureCreditexSchemaGuards(database), /CREDITEX_SCHEMA_VERIFICATION_UNAVAILABLE/);
    assert.equal(database.writes, 0);
    database.batch = batch;
    await ensureCreditexSchemaGuards(database);
    assert.equal(database.roundTrips, 2);
  }
});

test("batched metadata still rejects missing migration tables and both required column groups", async () => {
  for (const options of [{ missingTable: 'compliance_official_source_artifacts' }, { missingColumn: 'compliance_intent_id' }, { missingColumn: 'intent_key' }]) {
    const database = installedSchemaD1(undefined, options);
    await assert.rejects(ensureCreditexSchemaGuards(database), /CREDITEX_SCHEMA_MIGRATIONS_REQUIRED/);
    const firstTrips = database.roundTrips;
    await assert.rejects(ensureCreditexSchemaGuards(database), /CREDITEX_SCHEMA_MIGRATIONS_REQUIRED/);
    assert.ok(database.roundTrips > firstTrips, 'Failure must not enter the success cache');
    assert.equal(database.writes, 0);
  }
});

test("matching snapshot fast path still rejects unexpected canonical SQL before caching readiness", async () => {
  const database = installedSchemaD1();
  const guard = CREDITEX_SCHEMA_GUARD_DEFINITIONS.find(guard => !JOB_DELETION_SCHEMA_GUARDS.some(replacement => replacement.name === guard.name));
  database.guards.set(guard.name, 'CREATE TRIGGER altered BEFORE DELETE ON compliance_cases BEGIN SELECT 1; END;');
  await assert.rejects(ensureCreditexSchemaGuards(database), /CREDITEX_SCHEMA_GUARD_MISMATCH/);
  assert.equal(database.writes, 0);
  database.guards.set(guard.name, guard.sql);
  await ensureCreditexSchemaGuards(database);
  assert.equal(database.roundTrips, 2);
});

test("known legacy deletion guards still upgrade and verify; unexpected replacements remain blocked", async () => {
  const replacement = JOB_DELETION_SCHEMA_GUARDS.find(guard => CREDITEX_SCHEMA_GUARD_DEFINITIONS.some(definition => definition.name === guard.name));
  const database = installedSchemaD1(undefined, { allowWrites: true });
  database.guards.set(replacement.name, replacement.legacySql);
  await ensureCreditexSchemaGuards(database);
  assert.equal(database.writes, 2);
  assert.equal(canonicalCreditexSchemaGuardSql(database.guards.get(replacement.name)), canonicalCreditexSchemaGuardSql(replacement.sql));
  const failed = installedSchemaD1(undefined, { allowWrites: true });
  failed.guards.set(replacement.name, 'CREATE TRIGGER unexpected BEFORE DELETE ON compliance_cases BEGIN SELECT 1; END;');
  await assert.rejects(ensureCreditexSchemaGuards(failed), /JOB_DELETION_SCHEMA_GUARD_MISMATCH/);
  assert.equal(failed.writes, 0);
});

test("missing guards must actually install before readiness and authoring receipts stay fail closed", async () => {
  const target = CREDITEX_SCHEMA_GUARD_DEFINITIONS.find(guard => !JOB_DELETION_SCHEMA_GUARDS.some(replacement => replacement.name === guard.name) && !CREDITEX_CALCULATOR_AUTHORING_SCHEMA_GUARD_DEFINITIONS.some(authoring => authoring.name === guard.name));
  for (const ignoreWrites of [false, true]) {
    const database = installedSchemaD1(undefined, { allowWrites: true, ignoreWrites });
    database.guards.delete(target.name);
    if (ignoreWrites) await assert.rejects(ensureCreditexSchemaGuards(database), /CREDITEX_SCHEMA_GUARDS_UNAVAILABLE/);
    else { await ensureCreditexSchemaGuards(database); assert.equal(database.writes, 1); assert.equal(database.guards.get(target.name), target.sql); }
  }
  const seeded = installedSchemaD1(undefined, { allowWrites: true, preseeded: 1 });
  seeded.guards.delete(CREDITEX_CALCULATOR_AUTHORING_SCHEMA_GUARD_DEFINITIONS[0].name);
  await assert.rejects(ensureCreditexSchemaGuards(seeded), /CREDITEX_CALCULATOR_AUTHORING_PRESEED_ROWS_BLOCKED/);
  assert.equal(seeded.writes, 0);
});

for (const [label, ensure] of [
  ['Creditex', ensureCreditexSchemaGuards],
  ['Creditex pilot', ensureCreditexPilotSchemaGuards],
  ['Creditex source custody', ensureCreditexOfficialSourceCustodySchemaGuards],
]) {
  test(`${label} guard verification cannot inherit another request's stalled I/O`, async () => {
    const parked = Promise.withResolvers();
    const database = installedSchemaD1(() => parked.promise);
    const interrupted = ensure(database).catch((error) => error);
    let timer;
    try {
      await Promise.race([
        ensure(database),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The new request inherited stalled I/O')), 1000); }),
      ]);
      const completedReads = database.reads;
      parked.reject(new Error('Original request disconnected'));
      assert.match((await interrupted).message, /Original request disconnected/);
      await ensure(database);
      assert.equal(database.reads, completedReads, 'A completed check stays cached even if an earlier request fails');
    } finally {
      clearTimeout(timer);
      parked.reject(new Error('Fixture cleanup'));
      await interrupted;
    }
  });

  test(`${label} guard verification retries failures and caches only success`, async () => {
    const database = installedSchemaD1(() => { throw new Error('D1 unavailable'); });
    await assert.rejects(ensure(database), /D1 unavailable/);
    await ensure(database);
    const completedReads = database.reads;
    await ensure(database);
    assert.equal(database.reads, completedReads);
  });
}
const MANUAL_FIELD_SCHEMA_GUARD_NAMES = [
  "compliance_manual_field_acceptance_insert_guard",
  "compliance_manual_field_acceptance_review_guard",
  "compliance_manual_field_acceptance_delete_guard",
  "compliance_manual_field_action_receipt_insert_guard",
  "compliance_manual_field_action_receipt_update_guard",
  "compliance_manual_field_action_receipt_delete_guard",
  "compliance_manual_field_upload_session_insert_guard",
  "compliance_manual_field_upload_session_update_guard",
  "compliance_manual_field_upload_session_delete_guard",
  "compliance_manual_evidence_test_capture_insert_guard",
  "compliance_manual_evidence_test_capture_update_guard",
  "compliance_manual_evidence_test_capture_delete_guard",
  "compliance_manual_field_integrity_receipt_insert_guard",
  "compliance_manual_field_integrity_receipt_update_guard",
  "compliance_manual_field_integrity_receipt_delete_guard",
];
const MANUAL_POLICY_SCHEMA_GUARD_NAMES = [
  "compliance_manual_policy_composition_insert_guard",
  "compliance_manual_policy_composition_immutable_guard",
  "compliance_manual_policy_composition_delete_guard",
  "compliance_manual_policy_insert_requester_guard",
  "compliance_manual_policy_insert_governed_chain_guard",
  "compliance_manual_policy_insert_source_guard",
  "compliance_manual_policy_immutable_guard",
  "compliance_manual_policy_transition_guard",
  "compliance_manual_policy_approval_guard",
  "compliance_manual_policy_approval_source_guard",
  "compliance_manual_policy_withdrawal_guard",
  "compliance_manual_policy_delete_guard",
];
const TRADE_COMPLIANCE_INTENT_SCHEMA_GUARD_NAMES = [
  "trade_compliance_intent_update_guard",
  "trade_compliance_intent_delete_guard",
];

function installGuards(database, names) {
  for (const name of names) {
    const definition = CREDITEX_SCHEMA_GUARD_DEFINITIONS.find(
      (candidate) => candidate.name === name,
    );
    assert.ok(definition, `Missing schema guard definition: ${name}`);
    database.exec(definition.sql);
  }
}

function governanceDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec(`
    CREATE TABLE admin_users (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      role text NOT NULL,
      status text NOT NULL
    );
    CREATE TABLE compliance_programs (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      program_code text NOT NULL,
      name text NOT NULL,
      scheme_kind text NOT NULL,
      jurisdiction text NOT NULL,
      administering_body text NOT NULL,
      official_source_url text NOT NULL,
      official_source_title text NOT NULL,
      official_source_version text NOT NULL,
      official_source_sha256 text NOT NULL,
      official_source_checked_at text NOT NULL,
      publish_state text NOT NULL,
      withdrawn_by_uid text NOT NULL DEFAULT '',
      updated_at text NOT NULL
    );
    CREATE TABLE compliance_activity_versions (
      id text PRIMARY KEY NOT NULL,
      program_id text NOT NULL,
      activity_key text NOT NULL,
      version integer NOT NULL,
      title text NOT NULL,
      service_category text NOT NULL,
      registry_activity_code text NOT NULL,
      specification_part text NOT NULL,
      product_category text NOT NULL,
      scenario_code text NOT NULL,
      scenario text NOT NULL,
      jurisdiction text NOT NULL,
      effective_from text NOT NULL,
      effective_to text NOT NULL,
      official_source_url text NOT NULL,
      official_source_title text NOT NULL,
      official_source_version text NOT NULL,
      official_source_sha256 text NOT NULL,
      official_source_checked_at text NOT NULL,
      requirements_snapshot text NOT NULL,
      calculation_approval_state text NOT NULL,
      publish_state text NOT NULL,
      withdrawn_by_uid text NOT NULL DEFAULT '',
      updated_at text NOT NULL
    );
    CREATE TABLE compliance_evidence_policy_versions (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL DEFAULT 'org-1',
      activity_version_id text NOT NULL DEFAULT 'activity-1',
      version integer NOT NULL DEFAULT 1,
      title text NOT NULL DEFAULT 'Evidence policy',
      official_source_url text NOT NULL DEFAULT 'https://regulator.example/policy',
      official_source_title text NOT NULL DEFAULT 'Evidence rules',
      official_source_version text NOT NULL DEFAULT '1',
      official_source_sha256 text NOT NULL DEFAULT '${HASH}',
      official_source_checked_at text NOT NULL DEFAULT '${NOW}',
      requirements_complete integer NOT NULL DEFAULT 1,
      publish_state text NOT NULL,
      withdrawn_by_uid text NOT NULL DEFAULT '',
      content_revision integer NOT NULL
    );
    CREATE TABLE compliance_evidence_requirements (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      policy_version_id text NOT NULL,
      title text NOT NULL,
      capture_timing text NOT NULL DEFAULT 'any'
    );
    CREATE TABLE compliance_users (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      firebase_uid text NOT NULL,
      email text NOT NULL,
      display_name text NOT NULL,
      role text NOT NULL,
      status text NOT NULL,
      governance_identity_verified integer NOT NULL DEFAULT 0
        CHECK (governance_identity_verified IN (0, 1)),
      governance_identity_verified_by_uid text NOT NULL DEFAULT '',
      governance_identity_verified_at text NOT NULL DEFAULT '',
      governance_identity_verification_basis text NOT NULL DEFAULT '',
      CHECK (
        (governance_identity_verified = 0
          AND governance_identity_verified_by_uid = ''
          AND governance_identity_verified_at = ''
          AND governance_identity_verification_basis = '')
        OR
        (governance_identity_verified = 1
          AND trim(governance_identity_verified_by_uid) <> ''
          AND governance_identity_verified_by_uid <> firebase_uid
          AND trim(governance_identity_verified_at) <> ''
          AND trim(governance_identity_verification_basis) <> '')
      )
    );
    CREATE TABLE compliance_governance_requests (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      target_type text NOT NULL,
      target_id text NOT NULL,
      action text NOT NULL,
      sealed_snapshot text NOT NULL,
      sealed_snapshot_sha256 text NOT NULL,
      status text NOT NULL,
      request_reason text NOT NULL,
      requested_by_uid text NOT NULL,
      requested_at text NOT NULL,
      reviewed_by_uid text NOT NULL,
      reviewed_at text NOT NULL,
      review_note text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL,
      CHECK (
        (status = 'pending' AND reviewed_by_uid = '' AND reviewed_at = ''
          AND review_note = '')
        OR
        (status IN ('approved', 'rejected')
          AND trim(reviewed_by_uid) <> ''
          AND reviewed_by_uid <> requested_by_uid
          AND trim(reviewed_at) <> ''
          AND trim(review_note) <> '')
        OR
        (status = 'superseded' AND reviewed_by_uid = ''
          AND trim(reviewed_at) <> '' AND trim(review_note) <> '')
      )
    );
  `);
  return database;
}

test("schema guard inventory remains quota-safe at forty statements per batch", () => {
  assert.equal(CREDITEX_SCHEMA_GUARD_DEFINITIONS.length, 300);
  assert.equal(
    new Set(CREDITEX_SCHEMA_GUARD_DEFINITIONS.map((item) => item.name)).size,
    300,
  );
  assert.equal(Math.ceil(CREDITEX_SCHEMA_GUARD_DEFINITIONS.length / 40), 8);
});

test("optional compliance handoff migration replaces the live guard with canonical fail-closed rules", () => {
  const migration = fs.readFileSync(
    new URL(
      "../drizzle/0118_optional_compliance_handoff.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    migration,
    /DROP TRIGGER IF EXISTS `compliance_cases_accepted_handoff_guard`/,
  );
  for (const name of [
    "compliance_cases_installer_actor_guard",
    "compliance_cases_accepted_handoff_guard",
  ]) {
    const definition = CREDITEX_SCHEMA_GUARD_DEFINITIONS.find(
      (candidate) => candidate.name === name,
    );
    assert.ok(definition, `Missing schema guard definition: ${name}`);
    const migrationStatement = migration
      .split("--> statement-breakpoint")
      .map((item) => item.trim())
      .find((item) => item.startsWith(
        `CREATE TRIGGER IF NOT EXISTS \`${name}\``,
      ));
    assert.ok(migrationStatement, `Missing migration trigger: ${name}`);
    assert.equal(
      canonicalCreditexSchemaGuardSql(migrationStatement),
      canonicalCreditexSchemaGuardSql(definition.sql),
    );
  }
  const handoffGuard = CREDITEX_SCHEMA_GUARD_DEFINITIONS.find(
    (candidate) =>
      candidate.name === "compliance_cases_accepted_handoff_guard",
  );
  assert.match(
    handoffGuard?.sql || "",
    /commercial_handoff_id` = ''[\s\S]*accepted_quote_version_id` = ''[\s\S]*accepted_scope_sha256` = ''/,
  );
  assert.match(
    handoffGuard?.sql || "",
    /COMPLIANCE_ACCEPTED_HANDOFF_INVALID/,
  );
});

test("manual field, policy and trade-intent migrations remain table-only with canonical runtime guards", () => {
  const migrationSources = [
    fs.readFileSync(
      new URL(
        "../drizzle/0112_creditex_manual_field_capture.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    fs.readFileSync(
      new URL(
        "../drizzle/0114_creditex_manual_policy_merge.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    fs.readFileSync(
      new URL(
        "../drizzle/0115_trade_creditex_job_intent.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  ];
  assert.doesNotMatch(migrationSources.join("\n"), /CREATE\s+TRIGGER/i);
  const expectedNames = [
    ...MANUAL_FIELD_SCHEMA_GUARD_NAMES,
    ...MANUAL_POLICY_SCHEMA_GUARD_NAMES,
    ...TRADE_COMPLIANCE_INTENT_SCHEMA_GUARD_NAMES,
  ];
  const definitions = CREDITEX_SCHEMA_GUARD_DEFINITIONS.filter(
    (definition) => expectedNames.includes(definition.name),
  );
  assert.deepEqual(
    new Set(definitions.map((definition) => definition.name)),
    new Set(expectedNames),
  );
  for (const definition of definitions) {
    assert.match(definition.sql, /^CREATE TRIGGER IF NOT EXISTS /);
    assert.match(canonicalCreditexSchemaGuardSql(definition.sql), /BEGIN /);
  }
});

test("lookup and parallel migrations remain table-only with runtime guards", () => {
  const migrationSources = [];
  for (const path of [
    "../drizzle/0104_creditex_operational_lookup_snapshots.sql",
    "../drizzle/0105_creditex_parallel_reconciliation.sql",
    "../drizzle/0108_creditex_dataforce_parallel_bindings.sql",
  ]) {
    migrationSources.push(
      fs.readFileSync(new URL(path, import.meta.url), "utf8"),
    );
  }
  assert.doesNotMatch(migrationSources.join("\n"), /CREATE\s+TRIGGER/i);
  const definitions = CREDITEX_SCHEMA_GUARD_DEFINITIONS.filter((item) => (
    item.name.startsWith("compliance_operational_lookup_")
    || item.name.startsWith("compliance_legacy_mapping_")
    || item.name.startsWith("compliance_parallel_")
  ));
  assert.equal(definitions.length, 27);
  for (const definition of definitions) {
    assert.match(definition.sql, /^CREATE TRIGGER IF NOT EXISTS /);
    assert.match(canonicalCreditexSchemaGuardSql(definition.sql), /BEGIN /);
  }
});

test("calculator authoring migration is table-only with runtime guards", () => {
  const migration = fs.readFileSync(
    new URL(
      "../drizzle/0110_creditex_calculator_authoring.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(migration, /CREATE\s+TRIGGER/i);
  assert.equal(
    CREDITEX_CALCULATOR_AUTHORING_SCHEMA_GUARD_DEFINITIONS.length,
    14,
  );
  assert.equal(
    new Set(
      CREDITEX_CALCULATOR_AUTHORING_SCHEMA_GUARD_DEFINITIONS
        .map((definition) => definition.name),
    ).size,
    14,
  );
  for (
    const definition of CREDITEX_CALCULATOR_AUTHORING_SCHEMA_GUARD_DEFINITIONS
  ) {
    assert.match(definition.sql, /^CREATE TRIGGER IF NOT EXISTS /);
    assert.match(canonicalCreditexSchemaGuardSql(definition.sql), /BEGIN /);
  }
});

function insertGovernanceRequest(database, {
  id,
  targetType = "program",
  targetId = "program-1",
  status = "pending",
  reviewedByUid = "",
  reviewedAt = "",
  reviewNote = "",
  requestedByUid = "requester-1",
}) {
  return database.prepare(`INSERT INTO compliance_governance_requests
    (id, organisation_id, target_type, target_id, action, sealed_snapshot,
     sealed_snapshot_sha256, status, request_reason, requested_by_uid,
     requested_at, reviewed_by_uid, reviewed_at, review_note,
     created_at, updated_at)
    VALUES (?, 'org-1', ?, ?, 'publish', '{}', ?, ?,
      'Independent publication review', ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id,
      targetType,
      targetId,
      HASH,
      status,
      requestedByUid,
      NOW,
      reviewedByUid,
      reviewedAt,
      reviewNote,
      NOW,
      NOW,
    );
}

test("governance requests start pending and terminal decisions are immutable", () => {
  const database = governanceDatabase();
  database.exec(`
    INSERT INTO admin_users (id, firebase_uid, role, status)
      VALUES ('platform-owner', 'platform-owner-uid', 'owner', 'active');
    INSERT INTO compliance_users
      (id, organisation_id, firebase_uid, email, display_name, role, status)
      VALUES
      ('requester', 'org-1', 'requester-1', 'alex.author@example.com',
        'Alex Author', 'admin', 'active'),
      ('reviewer', 'org-1', 'reviewer-1', 'riley.reviewer@example.com',
        'Riley Reviewer', 'admin', 'active'),
      ('reviewer-2', 'org-1', 'reviewer-2', 'sam.reviewer@example.com',
        'Sam Reviewer', 'admin', 'active'),
      ('shared-reviewer', 'org-1', 'shared-reviewer',
        'info+reviewer@example.com', 'Shared Reviewer', 'admin', 'active'),
      ('backoffice', 'org-1', 'backoffice', 'backoffice@example.com',
        'Backoffice Team', 'admin', 'active'),
      ('self-certifier', 'org-1', 'self-certifier',
        'self.certifier@example.com', 'Self Certifier', 'admin', 'active');
  `);
  installGuards(database, [
    "compliance_governance_requests_insert_state_guard",
    "compliance_governance_requests_original_no_update",
    "compliance_governance_requests_transition_guard",
    "compliance_governance_requests_terminal_no_update",
    "compliance_governance_requests_named_requester_guard",
    "compliance_governance_requests_named_reviewer_insert_guard",
    "compliance_governance_requests_named_reviewer_guard",
    "compliance_users_governance_identity_insert_guard",
    "compliance_users_governance_identity_no_rewrite",
  ]);

  database.prepare(`UPDATE admin_users SET status = 'suspended'
    WHERE id = 'platform-owner'`).run();
  assert.throws(
    () => database.prepare(`UPDATE compliance_users
      SET governance_identity_verified = 1,
        governance_identity_verified_by_uid = 'platform-owner-uid',
        governance_identity_verified_at = ?,
        governance_identity_verification_basis =
          'Attempted certification by a suspended owner.'
      WHERE id = 'requester'`).run(NOW),
    /COMPLIANCE_GOVERNANCE_IDENTITY_IMMUTABLE_OR_INVALID/,
  );
  database.prepare(`UPDATE admin_users SET status = 'active'
    WHERE id = 'platform-owner'`).run();
  for (const memberId of ["requester", "reviewer", "reviewer-2"]) {
    assert.equal(
      database.prepare(`UPDATE compliance_users
        SET governance_identity_verified = 1,
          governance_identity_verified_by_uid = 'platform-owner-uid',
          governance_identity_verified_at = ?,
          governance_identity_verification_basis =
            'Government-issued identity checked by an operations owner.'
        WHERE id = ?`).run(NOW, memberId).changes,
      1,
    );
  }
  for (const requestedByUid of ["shared-reviewer", "backoffice"]) {
    assert.throws(
      () => insertGovernanceRequest(database, {
        id: `unverified-${requestedByUid}`,
        requestedByUid,
      }),
      /COMPLIANCE_NAMED_ADMIN_REQUESTER_REQUIRED/,
    );
  }
  for (const [memberId, verifierUid] of [
    ["shared-reviewer", "backoffice"],
    ["backoffice", "shared-reviewer"],
  ]) {
    assert.throws(
      () => database.prepare(`UPDATE compliance_users
        SET governance_identity_verified = 1,
          governance_identity_verified_by_uid = ?,
          governance_identity_verified_at = ?,
          governance_identity_verification_basis = 'Cross certification'
        WHERE id = ?`).run(verifierUid, NOW, memberId),
      /COMPLIANCE_GOVERNANCE_IDENTITY_IMMUTABLE_OR_INVALID/,
    );
  }
  assert.throws(
    () => database.prepare(`UPDATE compliance_users
      SET governance_identity_verified = 1,
        governance_identity_verified_by_uid = 'self-certifier',
        governance_identity_verified_at = ?,
        governance_identity_verification_basis = 'Self attestation'
      WHERE id = 'self-certifier'`).run(NOW),
    /COMPLIANCE_GOVERNANCE_IDENTITY_IMMUTABLE_OR_INVALID/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_users
      SET governance_identity_verification_basis = 'Rewritten provenance'
      WHERE id = 'requester'`).run(),
    /COMPLIANCE_GOVERNANCE_IDENTITY_IMMUTABLE_OR_INVALID/,
  );

  assert.throws(
    () => insertGovernanceRequest(database, {
      id: "direct-approved",
      status: "approved",
      reviewedByUid: "reviewer-1",
      reviewedAt: NOW,
      reviewNote: "Approved before insert",
    }),
    /COMPLIANCE_GOVERNANCE_REQUEST_MUST_START_PENDING/,
  );
  assert.throws(
    () => insertGovernanceRequest(database, {
      id: "pending-with-review",
      reviewedByUid: "reviewer-1",
      reviewedAt: NOW,
      reviewNote: "Review fields must not exist yet",
    }),
    /COMPLIANCE_GOVERNANCE_REQUEST_MUST_START_PENDING/,
  );

  insertGovernanceRequest(database, { id: "pending-prepopulation" });
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET reviewed_by_uid = 'reviewer-1'
      WHERE id = 'pending-prepopulation'`).run(),
    /COMPLIANCE_GOVERNANCE_TRANSITION_INVALID/,
  );
  insertGovernanceRequest(database, { id: "self-review" });
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET status = 'approved', reviewed_by_uid = 'requester-1',
        reviewed_at = ?, review_note = 'Self review'
      WHERE id = 'self-review'`).run(NOW),
    /COMPLIANCE_GOVERNANCE_TRANSITION_INVALID/,
  );
  insertGovernanceRequest(database, { id: "missing-review-note" });
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET status = 'approved', reviewed_by_uid = 'reviewer-1',
        reviewed_at = ?, review_note = ''
      WHERE id = 'missing-review-note'`).run(NOW),
    /COMPLIANCE_GOVERNANCE_TRANSITION_INVALID/,
  );
  insertGovernanceRequest(database, { id: "shared-reviewer" });
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET status = 'approved', reviewed_by_uid = 'shared-reviewer',
        reviewed_at = ?, review_note = 'Shared mailbox review'
      WHERE id = 'shared-reviewer'`).run(NOW),
    /COMPLIANCE_NAMED_ADMIN_REVIEWER_REQUIRED/,
  );

  insertGovernanceRequest(database, { id: "approved-request" });
  assert.equal(database.prepare(`UPDATE compliance_governance_requests
    SET status = 'approved', reviewed_by_uid = 'reviewer-1',
      reviewed_at = ?, review_note = 'Independently approved', updated_at = ?
    WHERE id = 'approved-request'`).run(NOW, NOW).changes, 1);
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET id = 'renamed-approved-request'
      WHERE id = 'approved-request'`).run(),
    /COMPLIANCE_GOVERNANCE_REQUEST_IMMUTABLE/,
  );
  for (const statement of [
    `UPDATE compliance_governance_requests
      SET status = 'rejected' WHERE id = 'approved-request'`,
    `UPDATE compliance_governance_requests
      SET reviewed_by_uid = 'reviewer-2' WHERE id = 'approved-request'`,
    `UPDATE compliance_governance_requests
      SET reviewed_at = '2026-08-02T00:00:00.000Z'
      WHERE id = 'approved-request'`,
    `UPDATE compliance_governance_requests
      SET review_note = 'Rewritten decision' WHERE id = 'approved-request'`,
    `UPDATE compliance_governance_requests
      SET updated_at = '2026-08-02T00:00:00.000Z'
      WHERE id = 'approved-request'`,
  ]) {
    assert.throws(
      () => database.prepare(statement).run(),
      /COMPLIANCE_GOVERNANCE_DECISION_IMMUTABLE/,
    );
  }

  insertGovernanceRequest(database, { id: "rejected-request" });
  assert.equal(database.prepare(`UPDATE compliance_governance_requests
    SET status = 'rejected', reviewed_by_uid = 'reviewer-1',
      reviewed_at = ?, review_note = 'Independently rejected', updated_at = ?
    WHERE id = 'rejected-request'`).run(NOW, NOW).changes, 1);
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET review_note = 'Rewritten rejection'
      WHERE id = 'rejected-request'`).run(),
    /COMPLIANCE_GOVERNANCE_DECISION_IMMUTABLE/,
  );

  insertGovernanceRequest(database, { id: "superseded-request" });
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET status = 'superseded', reviewed_by_uid = 'reviewer-1',
        reviewed_at = ?, review_note = 'Invalid reviewed supersession'
      WHERE id = 'superseded-request'`).run(NOW),
    /COMPLIANCE_GOVERNANCE_TRANSITION_INVALID/,
  );
  assert.equal(database.prepare(`UPDATE compliance_governance_requests
    SET status = 'superseded', reviewed_at = ?,
      review_note = 'Content changed before review', updated_at = ?
    WHERE id = 'superseded-request'`).run(NOW, NOW).changes, 1);
  assert.throws(
    () => database.prepare(`UPDATE compliance_governance_requests
      SET review_note = 'Rewritten supersession'
      WHERE id = 'superseded-request'`).run(),
    /COMPLIANCE_GOVERNANCE_DECISION_IMMUTABLE/,
  );
});

test("only a verified named active admin can withdraw every governed rule type", () => {
  const database = governanceDatabase();
  database.exec(`
    INSERT INTO admin_users (id, firebase_uid, role, status)
      VALUES ('platform-owner', 'platform-owner-uid', 'owner', 'active');
    INSERT INTO compliance_users
      (id, organisation_id, firebase_uid, email, display_name, role, status,
       governance_identity_verified, governance_identity_verified_by_uid,
       governance_identity_verified_at, governance_identity_verification_basis)
      VALUES
      ('shared-info', 'org-1', 'shared-info', 'info@ausenergyassessments.com',
        'Shared operations inbox', 'admin', 'active', 0, '', '', ''),
      ('unverified-admin', 'org-1', 'unverified-admin',
        'backoffice@example.com', 'Backoffice Admin', 'admin', 'active',
        0, '', '', ''),
      ('verified-admin', 'org-1', 'verified-admin',
        'casey.admin@example.com', 'Casey Admin', 'admin', 'active', 1,
        'platform-owner-uid', '${NOW}', 'Identity checked by platform owner');
    INSERT INTO compliance_programs
      (id, organisation_id, program_code, name, scheme_kind, jurisdiction,
       administering_body, official_source_url, official_source_title,
       official_source_version, official_source_sha256,
       official_source_checked_at, publish_state, updated_at)
      VALUES ('program-1', 'org-1', 'PROGRAM', 'Program', 'certificate', 'AU',
        'Regulator', 'https://regulator.example/program', 'Program rules', '1',
        '${HASH}', '${NOW}', 'published', '${NOW}');
    INSERT INTO compliance_activity_versions
      (id, program_id, activity_key, version, title, service_category,
       registry_activity_code, specification_part, product_category,
       scenario_code, scenario, jurisdiction, effective_from, effective_to,
       official_source_url, official_source_title, official_source_version,
       official_source_sha256, official_source_checked_at,
       requirements_snapshot, calculation_approval_state, publish_state,
       updated_at)
      VALUES ('activity-1', 'program-1', 'activity', 1, 'Activity',
        'hot-water', 'A1', 'Part 1', 'heat-pump', 'S1', 'Scenario', 'AU',
        '2026-01-01', '', 'https://regulator.example/activity',
        'Activity rules', '1', '${HASH}', '${NOW}', '{}', 'not_assessed',
        'published', '${NOW}');
    INSERT INTO compliance_evidence_policy_versions
      (id, organisation_id, activity_version_id, publish_state,
       content_revision)
      VALUES ('policy-1', 'org-1', 'activity-1', 'published', 1);
  `);
  installGuards(database, [
    "compliance_programs_named_withdrawer_guard",
    "compliance_activity_versions_named_withdrawer_guard",
    "compliance_evidence_policies_named_withdrawer_guard",
  ]);

  assert.throws(
    () => database.prepare(`UPDATE compliance_programs
      SET publish_state = 'withdrawn', withdrawn_by_uid = 'shared-info'
      WHERE id = 'program-1'`).run(),
    /COMPLIANCE_NAMED_ADMIN_WITHDRAWER_REQUIRED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_activity_versions
      SET publish_state = 'withdrawn',
        withdrawn_by_uid = 'unverified-admin'
      WHERE id = 'activity-1'`).run(),
    /COMPLIANCE_NAMED_ADMIN_WITHDRAWER_REQUIRED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_evidence_policy_versions
      SET publish_state = 'withdrawn', withdrawn_by_uid = 'shared-info'
      WHERE id = 'policy-1'`).run(),
    /COMPLIANCE_NAMED_ADMIN_WITHDRAWER_REQUIRED/,
  );

  assert.equal(database.prepare(`UPDATE compliance_programs
    SET publish_state = 'withdrawn', withdrawn_by_uid = 'verified-admin'
    WHERE id = 'program-1'`).run().changes, 1);
  assert.equal(database.prepare(`UPDATE compliance_activity_versions
    SET publish_state = 'withdrawn', withdrawn_by_uid = 'verified-admin'
    WHERE id = 'activity-1'`).run().changes, 1);
  assert.equal(database.prepare(`UPDATE compliance_evidence_policy_versions
    SET publish_state = 'withdrawn', withdrawn_by_uid = 'verified-admin'
    WHERE id = 'policy-1'`).run().changes, 1);
});

test("evidence policy publication fails closed for unenforced capture timing", () => {
  const database = governanceDatabase();
  database.exec(`
    INSERT INTO compliance_evidence_policy_versions
      (id, organisation_id, activity_version_id, publish_state,
       content_revision)
      VALUES ('policy-1', 'org-1', 'activity-1', 'draft', 1);
    INSERT INTO compliance_evidence_requirements
      (id, organisation_id, policy_version_id, title, capture_timing)
      VALUES ('requirement-1', 'org-1', 'policy-1',
        'Installation photo', 'pre_install');
  `);
  installGuards(database, [
    "compliance_evidence_policies_capture_timing_update_guard",
  ]);

  for (const timing of [
    "pre_install",
    "during_install",
    "post_install",
    "periodic",
  ]) {
    database.prepare(`UPDATE compliance_evidence_requirements
      SET capture_timing = ? WHERE id = 'requirement-1'`).run(timing);
    assert.throws(
      () => database.prepare(`UPDATE compliance_evidence_policy_versions
        SET publish_state = 'published' WHERE id = 'policy-1'`).run(),
      /COMPLIANCE_CAPTURE_TIMING_UNSUPPORTED/,
      timing,
    );
  }

  database.prepare(`UPDATE compliance_evidence_requirements
    SET capture_timing = 'any' WHERE id = 'requirement-1'`).run();
  assert.equal(database.prepare(`UPDATE compliance_evidence_policy_versions
    SET publish_state = 'published' WHERE id = 'policy-1'`).run().changes, 1);
});

test("active evidence originals are distinct at the database boundary", () => {
  const evidenceDatabase = () => {
    const database = new DatabaseSync(":memory:");
    database.exec(`
      CREATE TABLE compliance_evidence_requirements (
        id text PRIMARY KEY NOT NULL,
        organisation_id text NOT NULL,
        maximum_count integer NOT NULL
      );
      CREATE TABLE compliance_case_evidence (
        id text PRIMARY KEY NOT NULL,
        organisation_id text NOT NULL,
        case_id text NOT NULL,
        requirement_id text NOT NULL,
        original_sha256 text NOT NULL,
        status text NOT NULL
      );
      INSERT INTO compliance_evidence_requirements
        (id, organisation_id, maximum_count)
        VALUES ('requirement-1', 'org-1', 2);
    `);
    return database;
  };
  const insertEvidence = (
    database,
    id,
    originalSha256,
    status = "received",
  ) => database.prepare(`INSERT INTO compliance_case_evidence
      (id, organisation_id, case_id, requirement_id, original_sha256, status)
      VALUES (?, 'org-1', 'case-1', 'requirement-1', ?, ?)`)
    .run(id, originalSha256, status);

  const guarded = evidenceDatabase();
  installGuards(guarded, [
    "compliance_case_evidence_duplicate_original_guard",
    "compliance_case_evidence_duplicate_original_update_guard",
  ]);
  insertEvidence(guarded, "active-1", HASH);
  assert.throws(
    () => insertEvidence(guarded, "active-duplicate", HASH),
    /COMPLIANCE_EVIDENCE_DUPLICATE_ORIGINAL/,
  );
  guarded.prepare(`UPDATE compliance_case_evidence
    SET status = 'rejected' WHERE id = 'active-1'`).run();
  assert.equal(
    insertEvidence(guarded, "corrected-after-rejection", HASH).changes,
    1,
  );
  guarded.prepare(`UPDATE compliance_case_evidence
    SET status = 'superseded'
    WHERE id = 'corrected-after-rejection'`).run();
  assert.equal(
    insertEvidence(guarded, "corrected-after-supersession", HASH).changes,
    1,
  );
  assert.throws(
    () => guarded.prepare(`UPDATE compliance_case_evidence
      SET status = 'received' WHERE id = 'active-1'`).run(),
    /COMPLIANCE_EVIDENCE_DUPLICATE_ORIGINAL/,
  );

  const distinctMaximum = evidenceDatabase();
  installGuards(distinctMaximum, [
    "compliance_case_evidence_maximum_count_guard",
    "compliance_case_evidence_maximum_count_update_guard",
  ]);
  insertEvidence(distinctMaximum, "legacy-duplicate-1", HASH);
  insertEvidence(distinctMaximum, "legacy-duplicate-2", HASH);
  assert.equal(
    insertEvidence(distinctMaximum, "second-distinct-original", "b".repeat(64))
      .changes,
    1,
  );
  assert.throws(
    () => insertEvidence(
      distinctMaximum,
      "third-distinct-original",
      "c".repeat(64),
    ),
    /COMPLIANCE_EVIDENCE_MAXIMUM_REACHED/,
  );
});

test("sealed snapshots block reviewed content changes and immutable identity bypasses", () => {
  const database = governanceDatabase();
  installGuards(database, [
    "compliance_programs_pending_content_guard",
    "compliance_activity_versions_pending_content_guard",
    "compliance_evidence_policy_pending_content_guard",
    "compliance_evidence_requirement_pending_insert_guard",
    "compliance_evidence_requirement_pending_update_guard",
    "compliance_evidence_requirement_pending_delete_guard",
    "compliance_evidence_requirement_published_no_update",
    "compliance_evidence_requirement_published_no_delete",
    "compliance_evidence_requirement_non_draft_no_insert",
  ]);
  database.prepare(`INSERT INTO compliance_programs
    (id, organisation_id, program_code, name, scheme_kind, jurisdiction,
     administering_body, official_source_url, official_source_title,
     official_source_version, official_source_sha256,
     official_source_checked_at, publish_state, updated_at)
    VALUES ('program-1', 'org-1', 'PROGRAM', 'Program', 'certificate', 'AU',
      'Regulator', 'https://regulator.example/program', 'Program rules', '1',
      ?, ?, 'draft', ?)`).run(HASH, NOW, NOW);
  database.prepare(`INSERT INTO compliance_activity_versions
    (id, program_id, activity_key, version, title, service_category,
     registry_activity_code, specification_part, product_category,
     scenario_code, scenario, jurisdiction, effective_from, effective_to,
     official_source_url, official_source_title, official_source_version,
     official_source_sha256, official_source_checked_at, requirements_snapshot,
     calculation_approval_state, publish_state, updated_at)
    VALUES ('activity-1', 'program-1', 'activity', 1, 'Activity', 'hot-water',
      'A1', 'Part 1', 'heat-pump', 'S1', 'Scenario', 'AU', '2026-01-01', '',
      'https://regulator.example/activity', 'Activity rules', '1', ?, ?, '{}',
      'not_assessed', 'draft', ?)`).run(HASH, NOW, NOW);
  database.prepare(`INSERT INTO compliance_evidence_policy_versions
    (id, organisation_id, activity_version_id, version, title,
     official_source_url, official_source_title, official_source_version,
     official_source_sha256, official_source_checked_at, requirements_complete,
     publish_state, content_revision)
    VALUES ('policy-1', 'org-1', 'activity-1', 1, 'Evidence policy',
      'https://regulator.example/policy', 'Evidence rules', '1', ?, ?, 1,
      'draft', 1)`).run(HASH, NOW);
  database.prepare(`INSERT INTO compliance_evidence_requirements
    (id, organisation_id, policy_version_id, title)
    VALUES ('requirement-1', 'org-1', 'policy-1', 'Installation photo')`).run();
  insertGovernanceRequest(database, {
    id: "program-request",
    targetType: "program",
    targetId: "program-1",
  });
  insertGovernanceRequest(database, {
    id: "activity-request",
    targetType: "activity",
    targetId: "activity-1",
  });
  insertGovernanceRequest(database, {
    id: "policy-request",
    targetType: "evidence_policy",
    targetId: "policy-1",
  });

  assert.throws(
    () => database.prepare(`UPDATE compliance_programs
      SET name = 'Changed program' WHERE id = 'program-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_programs
      SET id = 'renamed-program' WHERE id = 'program-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_activity_versions
      SET requirements_snapshot = '{"changed":true}'
      WHERE id = 'activity-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_activity_versions
      SET id = 'renamed-activity' WHERE id = 'activity-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.equal(database.prepare(`UPDATE compliance_programs
    SET updated_at = '2026-08-02T00:00:00.000Z'
    WHERE id = 'program-1'`).run().changes, 1);
  assert.equal(database.prepare(`UPDATE compliance_activity_versions
    SET updated_at = '2026-08-02T00:00:00.000Z'
    WHERE id = 'activity-1'`).run().changes, 1);

  for (const requestId of [
    "program-request",
    "activity-request",
    "policy-request",
  ]) {
    assert.equal(database.prepare(`UPDATE compliance_governance_requests
      SET status = 'approved', reviewed_by_uid = 'reviewer-1',
        reviewed_at = ?, review_note = 'Independently approved',
        updated_at = ?
      WHERE id = ?`).run(NOW, NOW, requestId).changes, 1);
  }
  assert.throws(
    () => database.prepare(`UPDATE compliance_programs
      SET name = 'Tampered after approval', publish_state = 'published'
      WHERE id = 'program-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_activity_versions
      SET title = 'Tampered after approval', publish_state = 'published'
      WHERE id = 'activity-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_evidence_policy_versions
      SET title = 'Tampered after approval', publish_state = 'published'
      WHERE id = 'policy-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`INSERT INTO compliance_evidence_requirements
      (id, organisation_id, policy_version_id, title)
      VALUES ('late-requirement', 'org-1', 'policy-1', 'Late evidence')`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`UPDATE compliance_evidence_requirements
      SET title = 'Changed after approval'
      WHERE id = 'requirement-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );
  assert.throws(
    () => database.prepare(`DELETE FROM compliance_evidence_requirements
      WHERE id = 'requirement-1'`).run(),
    /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
  );

  assert.equal(database.prepare(`UPDATE compliance_programs
    SET publish_state = 'published' WHERE id = 'program-1'`).run().changes, 1);
  assert.equal(database.prepare(`UPDATE compliance_activity_versions
    SET publish_state = 'published' WHERE id = 'activity-1'`).run().changes, 1);
  assert.equal(database.prepare(`UPDATE compliance_evidence_policy_versions
    SET publish_state = 'published' WHERE id = 'policy-1'`).run().changes, 1);
  for (const statement of [
    `UPDATE compliance_programs
      SET id = 'renamed-program' WHERE id = 'program-1'`,
    `UPDATE compliance_activity_versions
      SET id = 'renamed-activity' WHERE id = 'activity-1'`,
    `UPDATE compliance_evidence_policy_versions
      SET id = 'renamed-policy' WHERE id = 'policy-1'`,
  ]) {
    assert.throws(
      () => database.prepare(statement).run(),
      /COMPLIANCE_PENDING_REVIEW_MUST_BE_SUPERSEDED/,
    );
  }
  assert.throws(
    () => database.prepare(`UPDATE compliance_evidence_requirements
      SET title = 'Changed after publication'
      WHERE id = 'requirement-1'`).run(),
    /COMPLIANCE_(?:PENDING_REVIEW_MUST_BE_SUPERSEDED|EVIDENCE_REQUIREMENT_IMMUTABLE)/,
  );
});

test("evidence policy content revisions freeze after draft publication", () => {
  const database = governanceDatabase();
  installGuards(database, [
    "compliance_evidence_policy_content_revision_no_update",
  ]);
  database.exec(`
    INSERT INTO compliance_evidence_policy_versions
      (id, publish_state, content_revision)
      VALUES ('draft-policy', 'draft', 1);
    INSERT INTO compliance_evidence_policy_versions
      (id, publish_state, content_revision)
      VALUES ('published-policy', 'published', 4);
    INSERT INTO compliance_evidence_policy_versions
      (id, publish_state, content_revision)
      VALUES ('withdrawn-policy', 'withdrawn', 7);
  `);

  assert.equal(database.prepare(`UPDATE compliance_evidence_policy_versions
    SET content_revision = 2 WHERE id = 'draft-policy'`).run().changes, 1);
  assert.throws(
    () => database.prepare(`UPDATE compliance_evidence_policy_versions
      SET publish_state = 'published', content_revision = 3
      WHERE id = 'draft-policy'`).run(),
    /COMPLIANCE_EVIDENCE_POLICY_IMMUTABLE/,
  );
  for (const id of ["published-policy", "withdrawn-policy"]) {
    assert.throws(
      () => database.prepare(`UPDATE compliance_evidence_policy_versions
        SET content_revision = content_revision + 1 WHERE id = ?`).run(id),
      /COMPLIANCE_EVIDENCE_POLICY_IMMUTABLE/,
    );
  }
});
