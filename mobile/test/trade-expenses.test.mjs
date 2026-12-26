import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import ts from 'typescript';
import { localWorkDate } from '../src/lib/schedule.ts';

const read = file => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
const source = read('lib/trade-expenses.ts');
const mileageSource = read('lib/shift-mileage.ts');
const screen = read('app/expenses.tsx');
const compile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const owner = { key: 'firebase:user%25:business:owner', epoch: 1 };
const receipt = '/9j/2Q==';
const expense = { kind: 'expense', description: 'Safety boots', amount: '100.05', date: '2026-02-28', receipt };
const trip = { kind: 'trip', description: 'Collect materials', amount: '14.3', date: '2026-02-01', receipt: null };
const shift = randomUUID();
const start = new Date(2026, 1, 1, 7).getTime();
const end = new Date(2026, 1, 1, 19).getTime();
function fix(seconds, metres, accuracy = 5) {
  return { timestamp: start + seconds * 1000,
    coords: { latitude: -37.811231 + metres / 111194.93, longitude: 144.961255, accuracy } };
}

function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('other', 'not json');
  t.after(() => db.close());
  const session = { current: owner, now: start + 60_000, secure: null, full: false, notices: [] };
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
    '@/lib/schedule': { localWorkDate: date => date ? localWorkDate(date) : '2026-12-18' },
    'react-native': { DeviceEventEmitter: { emit: event => session.notices.push(event) } },
    'expo-secure-store': {
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'device-only',
      getItemAsync: async () => session.secure,
      setItemAsync: async (_, data, options) => {
        assert.equal(options.keychainAccessible, 'device-only');
        if (session.full) throw new Error('Disk full');
        session.secure = data;
      },
      deleteItemAsync: async () => { session.secure = null; },
    },
  };
  function restart() {
    const mileage = {};
    new Function('exports', 'require', 'Date', compile(mileageSource))(mileage, key => {
      assert.ok(['expo-secure-store', 'react-native', '@/lib/schedule'].includes(key), 'Unexpected background dependency ' + key);
      return imports[key];
    }, class extends Date { static now() { return session.now; } });
    return mileage;
  }
  imports['@/lib/shift-mileage'] = restart();
  const api = {};
  new Function('exports', 'require', compile(source))(api, key => imports[key]);
  const methods = screen.slice(screen.indexOf('async function takeReceipt('), screen.indexOf('export default function'));
  function native(mocks) {
    const scope = { ...api, ...access, randomUUID, ...mocks };
    return new Function(...Object.keys(scope), compile(methods) + '\nreturn { takeReceipt, exportMonth };')(...Object.values(scope));
  }
  return { ...api, db, session, sqlite, native, mileage: imports['@/lib/shift-mileage'], restart };
}

test('a shift contributes one editable trip, with no saved route, duplicate fixes or private data in the export', async t => {
  const log = setup(t);
  const { trackMileage, mileageMetres, finishMileage, MILEAGE_READY } = log.mileage;
  const fixes = [
    fix(-1, 60), fix(0, 0), fix(1, 5), fix(5, 135, null), fix(10, 90, 80), fix(15, 1900),
    fix(20, 100), fix(20, 30), fix(21, 1000), fix(25, 106), fix(24, 20), fix(30, 200), fix(31, NaN),
    fix(32, 214, -1), fix(35, 319, 0), fix(60.1, 440),
  ];
  await Promise.all([trackMileage(owner.key, shift, start, end, fixes), trackMileage(owner.key, shift, start, end, fixes)]);
  assert.equal(Math.round(await mileageMetres(owner.key, shift)), 200);
  assert.doesNotMatch(log.session.secure, /latitude|longitude|coords|37\.81|144\.96/);
  assert.deepEqual(await log.expenseMonth(owner, '2026-02'), []);
  await finishMileage(owner.key, shift);
  await finishMileage(owner.key, shift);
  assert.deepEqual(log.session.notices, [MILEAGE_READY]);
  const rows = await log.expenseMonth(owner, '2026-02');
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.kind, 'trip');
  assert.equal(row.date, '2026-02-01');
  assert.equal(row.hundredths, 20);
  assert.equal(row.hasReceipt, false);
  const csv = log.expenseCsv(rows, new Map());
  assert.match(csv, /Trip,"Estimated shift travel \(review before export\)",,0\.20/);
  assert.doesNotMatch(csv, /37\.81|144\.96|firebase|owner/);
  await log.saveExpense(owner, { ...trip, date: '2026-03-01', amount: '0.18' }, row);
  await trackMileage(owner.key, shift, start, end, fixes);
  await finishMileage(owner.key, shift);
  assert.deepEqual(await log.expenseMonth(owner, '2026-02'), []);
  const [edited] = await log.expenseMonth(owner, '2026-03');
  assert.equal(edited.hundredths, 18);
  await log.deleteExpense(owner, edited);
  await trackMileage(owner.key, shift, start, end, fixes);
  await finishMileage(owner.key, shift);
  assert.deepEqual(await log.expenseMonth(owner, '2026-02'), []);
  assert.deepEqual(await log.expenseMonth(owner, '2026-03'), []);
});

test('long gaps, process restarts, stale points and the end boundary do not bridge unobserved travel', async t => {
  const log = setup(t);
  await log.mileage.trackMileage(owner.key, shift, start, end, [fix(0, 0), fix(30, 100)]);
  log.session.now = start + 230_000;
  await log.mileage.trackMileage(owner.key, shift, start, end, [fix(85, 355), fix(200, 950), fix(230, 1050)]);
  const afterRestart = log.restart();
  log.session.now += 40_000;
  await afterRestart.trackMileage(owner.key, shift, start, end, [fix(240, 1300), fix(260, 1400)]);
  assert.equal(Math.round(await afterRestart.mileageMetres(owner.key, shift)), 300);
  log.session.now = end;
  await afterRestart.trackMileage(owner.key, shift, start, end, [fix(43_200, 2500)]);
  const [row] = await log.expenseMonth(owner, '2026-02');
  assert.equal(row.hundredths, 30);
  assert.equal(await afterRestart.mileageMetres(owner.key, shift), 0);
});

test('paused or ended sessions do not contribute to a later recording and other businesses cannot import them', async t => {
  const log = setup(t);
  const { trackMileage, mileageMetres, finishMileage, clearMileageOutside } = log.mileage;
  await trackMileage(owner.key, shift, start, end, [fix(0, 0), fix(30, 100)]);
  await finishMileage(owner.key, shift);
  const resumed = randomUUID();
  await trackMileage(owner.key, resumed, start + 31_000, end, [fix(35, 210), fix(55, 410)]);
  await clearMileageOutside(owner.key);
  assert.equal(Math.round(await mileageMetres(owner.key, resumed)), 200);
  const other = { key: 'field:another:user', epoch: 2 };
  log.session.current = other;
  assert.equal(await mileageMetres(other.key, shift), 0);
  assert.deepEqual(await log.expenseMonth(other, '2026-02'), []);
  await clearMileageOutside(other.key);
  assert.equal(log.session.secure, null);
  await trackMileage(other.key, randomUUID(), start, end, [fix(35, 430), fix(55, 600)]);
  await clearMileageOutside();
  assert.equal(log.session.secure, null);
});

test('failed storage and interrupted imports can be retried without losing or duplicating a trip', async t => {
  const log = setup(t);
  const { trackMileage, finishMileage } = log.mileage;
  const record = () => trackMileage(owner.key, shift, start, end, [fix(0, 0), fix(30, 300)]);
  log.session.full = true;
  await assert.rejects(record(), /Could not save your mileage/);
  log.session.full = false;
  await record();
  await finishMileage(owner.key, shift);
  log.session.full = true;
  await assert.rejects(log.expenseMonth(owner, '2026-02'), /Could not add your tracked kilometres/);
  log.session.full = false;
  const rows = await log.expenseMonth(owner, '2026-02');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].hundredths, 30);
});

test('out-of-hours, invalid and stationary readings never create mileage', async t => {
  const log = setup(t);
  const { trackMileage, finishMileage } = log.mileage;
  await trackMileage(owner.key, shift, start + 70_000, end, [fix(0, 0), fix(30, 100)]);
  await trackMileage(owner.key, shift, start, log.session.now, [fix(0, 0), fix(30, 100)]);
  assert.equal(log.session.secure, null);
  await trackMileage(owner.key, shift, start, end, [fix(-3, 200), fix(0, 0), fix(4, 13),
    fix(10, 22, 20), fix(20, 7), fix(46, 110, null), fix(59, 0)]);
  await finishMileage(owner.key, shift);
  assert.deepEqual(await log.expenseMonth(owner, '2026-02'), []);
});

test('an ended shift survives on device until Expenses opens even if another shift has started', async t => {
  const log = setup(t);
  await log.mileage.trackMileage(owner.key, shift, start, end, [fix(0, 0), fix(30, 500)]);
  const tomorrow = randomUUID();
  const day = 24 * 3_600_000;
  log.session.now += day;
  await log.mileage.trackMileage(owner.key, tomorrow, start + day, end + day, [fix(86400, 300), fix(86430, 450)]);
  assert.deepEqual(log.expenseTotals(await log.expenseMonth(owner, '2026-02')), { expense: 0, trip: 50 });
  await log.mileage.finishMileage(owner.key, tomorrow);
  const rows = await log.expenseMonth(owner, '2026-02');
  assert.deepEqual(rows.map(row => [row.date, row.hundredths]), [['2026-02-02', 15], ['2026-02-01', 50]]);
});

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
