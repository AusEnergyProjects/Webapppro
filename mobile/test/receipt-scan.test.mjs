import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

import { receiptSuggestions } from '../src/lib/receipt-scan.ts';

const today = '2026-12-29';
const parse = text => receiptSuggestions(text, today);

test('extracts Australian purchase dates and cents without taking merchant text, card, subtotal or change', () => {
  const receipt = [
    'TOOLS & SUPPLIES', 'ABN 11 222 333 444', 'Transaction date: 5/06/26 4:05:55 pm',
    'Subtotal $1000.00', 'GST $100.01', 'TOTAL INCL. GST    AUD $1,100.01',
    'Card **** 4567', 'Amount paid: 1100.01', 'Cash $1200.00', 'Change $99.99',
  ];
  assert.deepEqual(parse(receipt.join('\r\n')), { date: '2026-06-05', amount: '1100.01' });
  assert.deepEqual(parse('2024-02-29\nGRAND TOTAL:\n A$0.02'), { date: '2024-02-29', amount: '0.02' });
  assert.deepEqual(parse('Date 1.2.2026\nTOTAL PAID $ 15.20'), { date: '2026-02-01', amount: '15.20' });
  assert.deepEqual(parse('29-12-26\nTotal: $999,999,999.99'), { date: today, amount: '999999999.99' });
});

test('discards only the ambiguous field and never guesses dates or missing cents', () => {
  assert.deepEqual(parse('1/1/2026\n2/1/2026\nTOTAL $30.50'), { amount: '30.50' });
  assert.deepEqual(parse('1/1/2026\nTOTAL $30.50\nTOTAL $40.50'), { date: '2026-01-01' });
  for (const date of ['29/02/25', '31/04/2026', '13/13/2026', '12/25/26', '30/12/26', '2026-02-29',
    'Expiry: 7/12/2026', 'Due date\n7/12/2026', 'Invoice # 2026-01-01', '03/04-26']) {
    assert.deepEqual(parse(date), {}, date);
  }
  for (const price of ['1O.50', '0.00', '$1', '344', '2.8', '1,20.00', '-1.23', '(1.23)', '3.555',
    '1234567890.00', '1.23 4.56', '$9.99 CR', '$5.00\nRefund', '$5.00\nVOID', '$5.00\nUS$ 3.20',
    '$5.00\nNZD', '$5.00\n€5.70', 'GST $4.23', 'savings $4.23']) {
    assert.deepEqual(parse('Total ' + price), {}, price);
  }
  assert.deepEqual(parse('Subtotal $30.50\nGST $3.05\nCash $40.00\nChange $9.50'), {});
});

test('bounds untrusted OCR output and suggests no free text or commands', () => {
  for (const text of [null, false, ['Total $1.23'], { amount: '1.23' }, 'Total $1.23\u202e',
    'Total $1.23\n\u0000', 'Total $1.23\n' + 'x'.repeat(16_384), 'TOTAL $5.00=1+1', 'TOTAL =1+1']) {
    assert.deepEqual(parse(text), {});
  }
  assert.deepEqual(parse('=HYPERLINK("https://invalid.test")\nTotal $8.01\n<xml>\nSECRET'), { amount: '8.01' });
});

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const screen = read('src/app/expenses.tsx');
const compile = (start, end, method, scope) => {
  const body = screen.slice(screen.indexOf(start), screen.indexOf(end, screen.indexOf(start)));
  const js = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(...Object.keys(scope), js + '; return ' + method)(...Object.values(scope));
};
const photo = '/9j/2Q==';
const owner = { key: 'work', epoch: 1 };

function scanWith(reader) {
  return compile('async function scanReceipt(', 'export default function', 'scanReceipt', {
    ExpenseError: class ExpenseError extends Error {},
    requireOptionalNativeModule: name => {
      assert.equal(name, 'TLinkReceipts');
      return reader;
    },
    assertLocalDataOwner: expected => {
      if (expected.epoch !== owner.epoch) throw Error('Account changed');
    },
    validateReceipt: value => assert.equal(value, photo, 'invalid photo'),
    receiptSuggestions,
    localWorkDate: () => today,
    fetch: () => assert.fail('network call'),
    saveExpense: () => assert.fail('automatic entry'),
  });
}

test('explicit offline scan returns suggestions only, with manual entry for unavailable or unclear recognition', async () => {
  const scan = scanWith({ readText: async value => {
    assert.equal(value, photo);
    return 'TOTAL: $52.05\nSecret merchant text';
  } });
  assert.deepEqual(await scan(owner, photo), { amount: '52.05' });
  await assert.rejects(scanWith(null)(owner, photo), /unavailable.*by hand/);
  await assert.rejects(scanWith({ readText: async () => 'Unclear' })(owner, photo), /Retake.*by hand/);
});

test('denies invalid input before OCR and discards a result if the business changes while reading', async () => {
  let reads = 0;
  const session = { ...owner };
  const scan = scanWith({ readText: async () => {
    reads++;
    session.epoch++;
    return 'TOTAL $9.90';
  } });
  await assert.rejects(scan(session, 'invalid'), /invalid photo/);
  await assert.rejects(scan(session, photo), /Account changed/);
  await assert.rejects(scan(session, photo), /Account changed/);
  assert.equal(reads, 1);
});

test('an individual correction stays in the draft and replacing or removing a receipt clears prior suggestions', () => {
  const initial = { changed: false, draft: { receipt: photo, amount: '', date: today }, scan: { amount: '5.50', date: '2026-12-10' } };
  let editor = initial;
  const change = compile('function change(', 'function photographReceipt(', 'change', {
    setEditor: edit => { editor = edit(editor); }, setError: () => {},
  });
  change({ amount: editor.scan.amount });
  assert.equal(editor.draft.date, today);
  assert.equal(editor.draft.amount, '5.50');
  assert.equal(editor.scan.date, '2026-12-10');
  change({ receipt: null });
  assert.equal(editor.scan, undefined);
  editor = initial;
  change({ receipt: 'replacement' });
  assert.equal(editor.scan, undefined);
});

test('offline readers ship with the expected model and add no permissions or remote SDK', () => {
  const root = 'modules/tlink-receipts/';
  const assets = root + 'android/src/main/assets/tlink-receipts/';
  const model = readFileSync(new URL('../' + assets + 'eng.traineddata', import.meta.url));
  assert.equal(createHash('sha256').update(model).digest('hex'), '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2');
  assert.doesNotMatch(read(root + 'android/src/main/AndroidManifest.xml'), /permission/);
  assert.doesNotMatch(read(root + 'android/build.gradle'), /mlkit|firebase|play-services/);
  const ios = read(root + 'ios/TLinkReceiptsModule.swift');
  const android = read(root + 'android/src/main/java/au/com/australianenergyassessments/receipts/TLinkReceiptsModule.kt');
  assert.match(ios, /VNRecognizeTextRequest/);
  assert.match(android, /TessBaseAPI/);
  assert.doesNotMatch(ios + android, /URLSession|java\.net|OkHttp|Log\.|print\(|https?:\/\//);
});
