import { randomUUID } from 'expo-crypto';

import { assertLocalDataOwner, getDatabase, getLocalDataOwner, type LocalDataOwner } from '@/lib/database';
import { localWorkDate } from '@/lib/schedule';
import { importMileage } from '@/lib/shift-mileage';

export type ExpenseDraft = {
  kind: 'expense' | 'trip';
  date: string;
  description: string;
  amount: string;
  receipt: string | null;
};

export type ExpenseRow = Omit<ExpenseDraft, 'amount' | 'receipt'> & {
  id: string;
  revision: number;
  hundredths: number;
  hasReceipt: boolean;
};

export class ExpenseError extends Error {}

export function decimal(value: number) {
  return Math.floor(value / 100) + '.' + String(value % 100).padStart(2, '0');
}

function validDate(date: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

export function validateReceipt(photo: string) {
  if (photo.length > 1_500_000 || photo.length % 4 || !photo.startsWith('/9j/') || /[^A-Za-z0-9+/=]/.test(photo)) {
    throw new ExpenseError('Take a closer photo of the receipt and try again.');
  }
}

function entryValues(draft: ExpenseDraft) {
  const { kind, date, receipt } = draft;
  if (kind !== 'expense' && kind !== 'trip') throw new ExpenseError('Choose an expense or a trip.');
  if (!validDate(date) || date > localWorkDate()) throw new ExpenseError('Choose today or an earlier date.');
  const description = draft.description.trim();
  if (!description || description.length > 120 || /[\r\n\t]/.test(description)) {
    throw new ExpenseError(kind === 'trip' ? 'Enter the business purpose of the trip.' : 'Enter what you paid for.');
  }
  const parts = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(draft.amount.trim());
  const hundredths = parts ? Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0')) : 0;
  if (!hundredths) throw new ExpenseError('Enter a positive number with up to two decimal places.');
  if (receipt !== null) {
    if (kind !== 'expense') throw new ExpenseError('Only expenses can have a receipt.');
    validateReceipt(receipt);
  }
  return { kind, date, description, hundredths, receipt };
}

// The existing SQLCipher database and its key are purged on sign-out or business change.
// Keep each photo inside its entry so edits and deletions affect both in one statement.
async function database(owner: LocalDataOwner) {
  assertLocalDataOwner(owner);
  const current = await getLocalDataOwner();
  if (current.key !== owner.key || current.epoch !== owner.epoch) throw new Error('Account changed');
  const db = await getDatabase();
  assertLocalDataOwner(owner);
  return db;
}

function monthKey(owner: LocalDataOwner, month: string) {
  if (!validDate(month + '-01')) throw new Error('Invalid month');
  return 'trade-expenses:v1:' + encodeURIComponent(owner.key) + ':' + month;
}

function recordKey(owner: LocalDataOwner, row: { date: string; id: string }) {
  if (!/^[a-f0-9-]{36}$/i.test(row.id)) throw new Error('Invalid entry');
  return monthKey(owner, row.date.slice(0, 7)) + ':' + row.id;
}

export async function expenseMonth(owner: LocalDataOwner, month: string): Promise<ExpenseRow[]> {
  const prefix = monthKey(owner, month) + ':';
  const db = await database(owner);
  // Finish the hand-off before exposing estimates for edits. If interrupted after
  // an insert, retrying the same shift UUID cannot duplicate or replace its row.
  try {
    await importMileage(owner.key, async ({ id, date, metres }) => {
      const entry = { id, date, kind: 'trip', description: 'Estimated shift travel (review before export)',
        hundredths: Math.round(metres / 10), receipt: null, revision: 1 };
      assertLocalDataOwner(owner);
      await db.runAsync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
        recordKey(owner, entry), JSON.stringify(entry));
      assertLocalDataOwner(owner);
    });
  } catch {
    assertLocalDataOwner(owner);
    throw new ExpenseError('Could not add your tracked kilometres. Check phone storage and try again before signing out.');
  }
  assertLocalDataOwner(owner);
  // Only return summaries to the list. Load a single receipt on demand.
  const rows = await db.getAllAsync<{key: string; summary: string; photo: number}>(
    "SELECT key, json_remove(value, '$.receipt') AS summary, json_type(value, '$.receipt') = 'text' AS photo " +
    "FROM settings WHERE key >= ? AND key < ? ORDER BY json_extract(value, '$.date') DESC, key",
    prefix, prefix + '~',
  );
  assertLocalDataOwner(owner);
  return rows.map(({ key, summary, photo }) => {
    const { id, revision, kind, description, date, hundredths } = JSON.parse(summary);
    if (typeof id !== 'string' || typeof date !== 'string' || !validDate(date) || key !== recordKey(owner, { date, id })
      || !Number.isSafeInteger(revision) || revision < 1 || !Number.isSafeInteger(hundredths) || hundredths <= 0
      || typeof description !== 'string' || !description || /[\r\n\t]/.test(description)
      || (kind !== 'expense' && kind !== 'trip') || (kind === 'trip' && photo)) throw new Error('Invalid entry');
    return { id, revision, kind, description, date, hundredths, hasReceipt: Boolean(photo) };
  });
}

function staleEntry() {
  return new ExpenseError('This entry changed. Reopen the log to see the latest version.');
}

export async function receiptPhoto(owner: LocalDataOwner, entry: ExpenseRow) {
  const db = await database(owner);
  assertLocalDataOwner(owner);
  const row = await db.getFirstAsync<{photo: string | null}>(
    "SELECT json_extract(value, '$.receipt') AS photo FROM settings WHERE key = ? AND json_extract(value, '$.revision') = ?",
    recordKey(owner, entry), entry.revision,
  );
  assertLocalDataOwner(owner);
  if (!row || (row.photo !== null) !== entry.hasReceipt) throw staleEntry();
  if (row.photo !== null) validateReceipt(row.photo);
  return row.photo;
}

export async function saveExpense(owner: LocalDataOwner, draft: ExpenseDraft, previous?: ExpenseRow) {
  if (previous && previous.kind !== draft.kind) throw new ExpenseError('The entry type has changed.');
  const values = entryValues(draft);
  const entry = { ...values, id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1 };
  const key = recordKey(owner, entry);
  const db = await database(owner);
  assertLocalDataOwner(owner);
  const result = previous
    ? await db.runAsync("UPDATE settings SET key = ?, value = ? WHERE key = ? AND json_extract(value, '$.revision') = ?",
      key, JSON.stringify(entry), recordKey(owner, previous), previous.revision)
    : await db.runAsync('INSERT INTO settings (key, value) VALUES (?, ?)', key, JSON.stringify(entry));
  assertLocalDataOwner(owner);
  if (result.changes !== 1) throw staleEntry();
}

export async function deleteExpense(owner: LocalDataOwner, row: ExpenseRow) {
  const db = await database(owner);
  assertLocalDataOwner(owner);
  const result = await db.runAsync("DELETE FROM settings WHERE key = ? AND json_extract(value, '$.revision') = ?",
    recordKey(owner, row), row.revision);
  assertLocalDataOwner(owner);
  if (result.changes !== 1) throw staleEntry();
}

export function expenseTotals(rows: ExpenseRow[]) {
  const totals = { expense: 0, trip: 0 };
  for (const row of rows) {
    totals[row.kind] += row.hundredths;
    if (!Number.isSafeInteger(totals[row.kind])) throw new Error('Total exceeds display range');
  }
  return totals;
}

function csvText(value: string) {
  const safe = /^[\s\uFEFF]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function expenseCsv(rows: ExpenseRow[], photos: Map<string, string>) {
  const lines = ['Date,Type,Description,Amount (AUD),Business kilometres,Receipt'];
  for (const row of rows) {
    const name = photos.get(row.id);
    if (row.hasReceipt && !name) throw new ExpenseError('The receipt export was incomplete.');
    const amount = decimal(row.hundredths);
    lines.push([row.date, row.kind === 'expense' ? 'Expense' : 'Trip', csvText(row.description),
      row.kind === 'expense' ? amount : '', row.kind === 'trip' ? amount : '', csvText(name || '')].join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
