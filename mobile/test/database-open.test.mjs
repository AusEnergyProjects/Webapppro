import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/database.ts', import.meta.url), 'utf8');
const file = ts.createSourceFile('database.ts', source, ts.ScriptTarget.Latest);
const functions = file.statements.filter((node) => ts.isFunctionDeclaration(node)
  && ['openDatabase', 'fieldLane'].includes(node.name?.text)).map((node) => node.getText(file));
const code = ts.transpileModule(functions.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const calls = [];
  const db = {
    async execAsync(query) { calls.push(query); sql.exec(query); },
    async getAllAsync(query, ...args) { calls.push(query); return sql.prepare(query).all(...args); },
    async runAsync(query, ...args) { calls.push(query); return sql.prepare(query).run(...args); },
    async withTransactionAsync(work) {
      sql.exec('BEGIN');
      try { await work(); sql.exec('COMMIT'); }
      catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
  };
  const open = new Function('SQLite', 'DATABASE_NAME', 'databaseKey', `${code}; return openDatabase;`)(
    { openDatabaseAsync: async () => db }, 'fixture.db', async () => 'test',
  );
  return { sql, open, calls, changes: () => sql.prepare('SELECT total_changes() AS count').get().count };
}

test('legacy jobs and queues recover their lanes, upload IDs and dispatch markers', async (t) => {
  const { sql, open } = fixture(t);
  sql.exec(`
    CREATE TABLE jobs (id TEXT PRIMARY KEY, work_number TEXT, scheduled_start TEXT, payload TEXT);
    CREATE TABLE action_queue (id TEXT PRIMARY KEY, work_order_id TEXT, status TEXT, created_at TEXT);
    CREATE TABLE upload_queue (id TEXT PRIMARY KEY, work_order_id TEXT, status TEXT, created_at TEXT);
    INSERT INTO jobs (id, payload) VALUES ('a', '{"fieldLane":"creditex_manual"}'), ('b', '{}');
    INSERT INTO action_queue (id, work_order_id) VALUES ('1','a'), ('2','b'), ('3','missing');
    INSERT INTO upload_queue (id, work_order_id) SELECT id, work_order_id FROM action_queue;
  `);
  await open();
  for (const table of ['action_queue', 'upload_queue']) {
    const lanes = sql.prepare(`SELECT field_lane FROM ${table} ORDER BY id`).all().map((row) => row.field_lane);
    assert.deepEqual(lanes, ['creditex_manual', 'trade_team', 'trade_team']);
  }
  assert.equal(sql.prepare("SELECT count(*) AS n FROM action_queue WHERE dispatched_at <> ''").get().n, 3);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM upload_queue WHERE client_upload_id = id').get().n, 3);
});

test('partially repaired jobs and queues recover on reopening without changing valid or pending data', async (t) => {
  const { sql, open, changes } = fixture(t);
  await open();
  const insert = sql.prepare(`INSERT INTO jobs (id, field_lane, payload, work_number, stage, revision, cached_at)
    VALUES (?, ?, ?, '', 'scheduled', 1, '')`);
  insert.run('a', 'trade_team', '{"fieldLane":"creditex_manual"}');
  insert.run('b', 'creditex_manual', '{"fieldLane":"creditex_manual",}');
  insert.run('c', 'invalid', '{"fieldLane":"other"}');
  insert.run('d', 'creditex_manual', '{"fieldLane":"creditex_manual"}');
  sql.exec(`
    INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at, dispatched_at)
      VALUES ('1','a','trade_team','{}','retry','','','sent'), ('2','b','creditex_manual','{}','queued','','','');
    INSERT INTO upload_queue (id, work_order_id, field_lane, client_upload_id, local_uri, file_name,
      content_type, size_bytes, category, created_at, updated_at)
      VALUES ('3','missing','creditex_manual','keep','uri','name','type',1,'photo','','');
  `);
  const before = changes();
  await open();
  assert.equal(changes() - before, 6);
  assert.deepEqual(sql.prepare('SELECT field_lane FROM jobs ORDER BY id').all().map((row) => row.field_lane),
    ['creditex_manual', 'trade_team', 'trade_team', 'creditex_manual']);
  assert.deepEqual(sql.prepare('SELECT field_lane, status, dispatched_at FROM action_queue ORDER BY id').all()
    .map((row) => Object.values(row)), [['creditex_manual', 'retry', 'sent'], ['trade_team', 'queued', '']]);
  assert.deepEqual(Object.values(sql.prepare('SELECT field_lane, client_upload_id FROM upload_queue').get()),
    ['trade_team', 'keep']);
});

test('reopening 500 cached jobs and both queues makes no row writes or per-job bridge calls', async (t) => {
  const { sql, open, calls, changes } = fixture(t);
  await open();
  calls.length = 0;
  await open();
  const emptyCalls = calls.splice(0);
  sql.exec(`
    WITH RECURSIVE ids(id) AS (VALUES(1) UNION ALL SELECT id + 1 FROM ids WHERE id < 500)
    INSERT INTO jobs (id, field_lane, payload, work_number, stage, revision, cached_at)
      SELECT id, 'creditex_manual', '{"fieldLane":"creditex_manual"}', id, 'scheduled', 1, '' FROM ids;
    INSERT INTO action_queue (id, work_order_id, field_lane, payload, created_at, updated_at)
      SELECT id, id, field_lane, '{}', '', '' FROM jobs;
    INSERT INTO upload_queue (id, work_order_id, field_lane, client_upload_id, local_uri, file_name,
      content_type, size_bytes, category, created_at, updated_at)
      SELECT id, id, field_lane, id, 'uri', 'name', 'type', 1, 'photo', '', '' FROM jobs;
  `);
  const before = changes();
  await open();
  assert.equal(changes() - before, 0);
  assert.deepEqual(calls, emptyCalls);
  assert.ok(!calls.some((query) => /^\s*SELECT .* FROM jobs/i.test(query)));
});
