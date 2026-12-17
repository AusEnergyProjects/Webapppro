import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import ts from 'typescript';

const read = file => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
const source = read('lib/trade-expenses.ts');
const screen = read('app/expenses.tsx');
const compile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const owner = { key: 'firebase:user%25:business:owner', epoch: 1 };
const receipt = '/9j/2Q==';
const expense = { kind: 'expense', description: 'Safety boots', amount: '100.05', date: '2026-02-28', receipt };
const trip = { kind: 'trip', description: 'Collect materials', amount: '14.3', date: '2026-02-01', receipt: null };

function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('other', 'not json');
  t.after(() => db.close());
  const session = { current: owner };
  const sqlite = {
    getAllAsync: async (sql, ...values) => db.prepare(sql).all(...values),
    getFirstAsync: async (sql, ...values) => db.prepare(sql).get(...values),
    runAsync: async (sql, ...values) => db.prepare(sql).run(...values),
  };
  const access = {
    getDatabase: async () => sqlite,
    getLocalDataOwner: async () => session.current,
    assertLocalDataOwner: expected => {
      if (expected.epoch !== session.current.epoch) throw Error('Session ended');
    },
  };
  const imports = {
    'expo-crypto': { randomUUID },
    '@/lib/database': access,
    '@/lib/schedule': { localWorkDate: () => '2026-12-18' },
  };
  const api = {};
  new Function('exports', 'require', compile(source))(api, key => imports[key]);
  const methods = screen.slice(screen.indexOf('async function takeReceipt('), screen.indexOf('export default function'));
  function native(mocks) {
    const scope = { ...api, ...access, randomUUID, ...mocks };
    return new Function(...Object.keys(scope), compile(methods) + '\nreturn { takeReceipt, exportMonth };')(...Object.values(scope));
  }
  return { ...api, db, session, sqlite, native };
}

test('keeps dollars and business kilometres separate, loads one photo, amends dates and rejects stale writes', async t => {
  const log = setup(t);
  await log.saveExpense(owner, expense);
  await log.saveExpense(owner, trip);
  await log.saveExpense(owner, { ...expense, amount: '0,15', receipt: null, date: '2026-02-02' });
  const rows = await log.expenseMonth(owner, '2026-02');
  const [boots] = rows;
  assert.deepEqual(log.expenseTotals(rows), { expense: 10020, trip: 1430 });
  assert.equal(log.decimal(10020), '100.20');
  assert.equal(boots.hasReceipt, true);
  assert.equal('receipt' in boots, false);
  assert.equal(await log.receiptPhoto(owner, boots), receipt);
  await log.saveExpense(owner, { ...expense, receipt: null, date: '2026-03-02', amount: '18.44' }, boots);
  await assert.rejects(log.saveExpense(owner, expense, boots), /entry changed/);
  await assert.rejects(log.deleteExpense(owner, boots), /entry changed/);
  const [changed] = await log.expenseMonth(owner, '2026-03');
  assert.equal(changed.id, boots.id);
  assert.equal(changed.revision, 2);
  assert.equal(changed.hundredths, 1844);
  assert.equal(await log.receiptPhoto(owner, changed), null);
  await log.deleteExpense(owner, changed);
  assert.deepEqual(await log.expenseMonth(owner, '2026-03'), []);
  assert.deepEqual(log.expenseTotals(await log.expenseMonth(owner, '2026-02')), { expense: 15, trip: 1430 });
  assert.equal(log.db.prepare('SELECT value FROM settings WHERE key=?').get('other').value, 'not json');
});

test('invalid dates, fractional cents, unsafe amounts, empty descriptions and invalid receipts never persist', async t => {
  const log = setup(t);
  for (const changes of [
    { date: '2026-02-29' }, { date: '2026-12-19' }, { date: '2026-00-00' }, { description: '  ' },
    { kind: 'trip' }, { kind: 'unknown' }, { receipt: 'base64' }, { receipt: receipt + 'a'.repeat(1_500_000) },
    ...['0', '0.00', '1.011', '-3.52', '1,123', '1e10', 'Infinity', 'NaN', '1000000000', ''].map(amount => ({ amount })),
  ]) await assert.rejects(log.saveExpense(owner, { ...expense, ...changes }), log.ExpenseError);
  assert.deepEqual(await log.expenseMonth(owner, '2026-02'), []);
});

test('another user or business cannot open, alter, delete or read an entry even if a database survives a switch', async t => {
  const log = setup(t);
  await log.saveExpense(owner, expense);
  const [row] = await log.expenseMonth(owner, '2026-02');
  for (const key of ['firebase:user%25:another:owner', 'firebase:another:business:owner', 'field:business:user']) {
    const other = { key, epoch: 1 };
    log.session.current = other;
    await assert.rejects(log.expenseMonth(owner, '2026-02'), /Account changed/);
    assert.deepEqual(await log.expenseMonth(other, '2026-02'), []);
    await assert.rejects(log.receiptPhoto(other, row), /entry changed/);
    await assert.rejects(log.saveExpense(other, expense, row), /entry changed/);
    await assert.rejects(log.deleteExpense(other, row), /entry changed/);
  }
  log.session.current = owner;
  const query = log.sqlite.getFirstAsync;
  log.sqlite.getFirstAsync = async (...args) => {
    const result = await query(...args);
    log.session.current = { ...owner, epoch: 2 };
    return result;
  };
  await assert.rejects(log.receiptPhoto(owner, row), /Session ended/);
  await assert.rejects(log.saveExpense(owner, expense), /Session ended/);
});

test('CSV quoting, spreadsheet safety and receipt links exclude owner keys and embedded photo data', async t => {
  const log = setup(t);
  await log.saveExpense(owner, { ...expense, description: '=calc("a,b")' });
  await log.saveExpense(owner, trip);
  const rows = await log.expenseMonth(owner, '2026-02');
  assert.throws(() => log.expenseCsv(rows, new Map()), /incomplete/);
  const csv = log.expenseCsv(rows, new Map([[rows[0].id, 'receipt.jpg']]));
  assert.match(csv, /"'\=calc\(""a,b""\)",100\.05,,"receipt\.jpg"/);
  assert.match(csv, /Trip,"Collect materials",,14\.30,""/);
  assert.doesNotMatch(csv, /firebase|\/9j\/|business:owner/);
});

test('exports receipt bytes and a linked CSV, rolls back incomplete copies and stops after logout', async t => {
  const log = setup(t);
  await log.saveExpense(owner, expense);
  const rows = await log.expenseMonth(owner, '2026-02');
  const files = new Map();
  const alerts = [];
  let failed = false;
  const folder = {
    createFile(name) {
      return {
        exists: true, name: 'PRIVATE-URI',
        write(data) {
          if (failed && name.endsWith('.csv')) throw Error('Disk full');
          files.set(name, data);
          this.size = data.length;
        },
        base64Sync: () => files.get(name),
        delete: () => files.delete(name),
      };
    },
  };
  const Directory = { pickDirectoryAsync: async () => folder };
  const { exportMonth } = log.native({ Directory, Alert: { alert: (...args) => alerts.push(args) } });
  await exportMonth(owner, '2026-02', rows);
  const [[name, bytes], [, csv]] = [...files];
  assert.equal(bytes, receipt);
  assert.ok(csv.includes(name));
  assert.ok(!csv.includes('PRIVATE-URI'));
  assert.equal(alerts.length, 1);
  failed = true;
  await assert.rejects(exportMonth(owner, '2026-02', rows), /Disk full/);
  assert.equal(files.size, 2);
  Directory.pickDirectoryAsync = async () => { log.session.current = { ...owner, epoch: 3 }; return folder; };
  await assert.rejects(exportMonth(owner, '2026-02', rows), /Session ended/);
  assert.equal(alerts.length, 1);
  assert.equal(files.size, 2);
});

test('receipt camera discards temporary files after success, invalid photos or an account change during processing', async t => {
  const log = setup(t);
  const removed = [];
  let photo = receipt;
  let invalidate = false;
  const { takeReceipt } = log.native({
    ImagePicker: {
      requestCameraPermissionsAsync: async () => ({ granted: true }),
      launchCameraAsync: async () => ({ assets: [{ uri: 'file:///cache/capture.jpg', width: 800, height: 900 }] }),
      CameraType: { back: 'back' },
    },
    File: class {
      constructor(uri) { this.uri = uri; this.exists = true; }
      delete() { removed.push(this.uri); }
    },
    Paths: { cache: { uri: 'file:///cache/' } },
    ImageManipulator: { manipulate: () => ({
      renderAsync: async () => ({
        saveAsync: async () => {
          if (invalidate) log.session.current = { ...owner, epoch: 2 };
          return { uri: 'file:///cache/scaled.jpg', base64: photo };
        },
        release() {},
      }),
      release() {},
    }) },
    SaveFormat: { JPEG: 'jpeg' },
  });
  assert.equal(await takeReceipt(owner), receipt);
  photo = null;
  await assert.rejects(takeReceipt(owner), /Could not read/);
  invalidate = true;
  await assert.rejects(takeReceipt(owner), /Session ended/);
  assert.deepEqual(removed, Array(3).fill(['file:///cache/scaled.jpg', 'file:///cache/capture.jpg']).flat());
});
