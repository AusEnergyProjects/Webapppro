import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/database.ts', import.meta.url), 'utf8');
const file = ts.createSourceFile('database.ts', source, ts.ScriptTarget.Latest);
const purge = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'purgeExpiredAddresses');
const js = ts.transpileModule(purge.getText(file).replace(/^export /, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

test('job reads skip fresh address payloads but still expire exact, legacy and invalid timestamps', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE jobs (payload TEXT, cached_at TEXT, has_address INTEGER)');
  const add = db.prepare('INSERT INTO jobs VALUES (?, ?, ?)');
  for (const [id, stamp] of [
    ['fresh', '2026-01-02T00:00:00.001Z'], ['boundary', '2026-01-02T00:00:00.000Z'],
    ['old', '2026-01-01T23:59:59.999Z'], ['invalid', 'invalid'],
    ['local-old', '2026-01-02T09:00:00+10:00'], ['local-fresh', '2026-01-01T22:00:00-03:00'],
    ['private', 'invalid'],
  ]) add.run(JSON.stringify({ id, serviceAddress: 'Street', offlinePolicy: { containsPersonalData: true } }), stamp, id === 'private' ? 0 : 1);
  const writes = [];
  const reads = [];
  const database = { async getAllAsync(sql, ...args) {
    const rows = db.prepare(sql).all(...args);
    reads.push(...rows.map(row => JSON.parse(row.payload).id));
    return rows;
  } };
  class Clock extends Date { static now() { return Date.parse('2026-01-03T00:00:00Z'); } }
  const run = new Function('getDatabase', 'saveJob', 'ADDRESS_MAX_AGE_MS', 'Date', js + ';return purgeExpiredAddresses;')(
    async () => database, async (_, job) => writes.push(job), 86400000, Clock);
  await run();
  assert.equal(reads.includes('fresh'), false);
  assert.deepEqual(writes.map(job => job.id).sort(), ['boundary', 'invalid', 'local-old', 'old']);
  assert.ok(writes.every(job => job.serviceAddress === '' && !job.offlinePolicy.containsPersonalData));
});
