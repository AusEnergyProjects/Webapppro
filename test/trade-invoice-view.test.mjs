import test from "node:test";
import assert from "node:assert/strict";
import { invoiceDueDay, invoiceDueHint, invoiceMatches, invoiceViewRows } from "../src/lib/trade-invoice-view.ts";

const issued = { workNumber: "TLJ-550", title: "Air con install", customerName: "Pat Sample",
  commercialReference: "Q-432/7", externalNumber: "INV-004", status: "issued", outstandingCents: 1, dueAt: "2026-10-04" };

test("invoice dates use local calendar days across midnight, leap day and daylight saving", () => {
  assert.equal(invoiceDueHint(issued, new Date(2026, 9, 3, 23, 59)), "Due tomorrow");
  assert.equal(invoiceDueHint(issued, new Date(2026, 9, 4, 0, 0)), "Due today");
  assert.equal(invoiceDueHint(issued, new Date(2026, 9, 5, 0, 0)), "1 day past due date");
  assert.equal(invoiceDueHint(issued, new Date(2026, 9, 9)), "5 days past due date");
  assert.equal(invoiceDueHint({ ...issued, dueAt: "2028-02-29" }, new Date(2028, 2, 1)), "1 day past due date");
  assert.equal(invoiceDueHint({ ...issued, dueAt: "2027-02-29" }, new Date()), "Check due date");
  assert.equal(invoiceDueHint({ ...issued, dueAt: "" }, new Date()), "No due date");
  assert.equal(invoiceDueHint({ ...issued, outstandingCents: 0 }, new Date(2026, 9, 8)), "");
  assert.equal(invoiceDueDay("unavailable"), null);
});

test("Unpaid sorts outstanding balances by date without changing source records or mixing drafts and paid jobs", () => {
  const undated = { ...issued, dueAt: "" }, partial = { ...issued, status: "part_paid", dueAt: "2026-09-01" };
  const paid = { ...issued, outstandingCents: 0, status: "paid" }, draft = { ...paid, status: "draft" };
  const input = Object.freeze([undated, paid, issued, draft, partial]);
  assert.deepEqual(invoiceViewRows(input, "unpaid"), [partial, issued, undated]);
  assert.deepEqual(invoiceViewRows(input, "draft"), [draft]);
  assert.deepEqual(invoiceViewRows(input, "paid"), [paid]);
  assert.deepEqual(invoiceViewRows(input, "action"), [undated, issued, draft, partial]);
  assert.deepEqual(invoiceViewRows(input, "all"), input);
});

test("invoice lookup includes the displayed commercial reference and ignores separators in identifiers", () => {
  for (const search of [" tlj550 ", "iNv 004", "Q-432/7", "q4327", "Pat sample", "con install"]) {
    assert.equal(invoiceMatches(issued, search), true, search);
  }
  assert.equal(invoiceMatches(issued, "different customer"), false);
  assert.equal(invoiceMatches(issued, "."), false);
});
