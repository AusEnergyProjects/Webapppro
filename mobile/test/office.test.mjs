import test from 'node:test';
import assert from 'node:assert/strict';
import { checkOfficeAccess, officeRegisters, officeRequest, officeLinks, isDirectJob, receiptPayload, canRecordReceipt } from '../src/lib/office.ts';

const access = { memberId: 'office', isOwner: false, canManageTeam: false,
  permissions: { jobScope: 'own', canViewInvoices: true, canManageInvoices: true } };
const job = { id: 'J1', revision: 3, customerSource: 'trade_owned', sourceType: 'direct', stage: 'completed',
  invoiceStatus: 'part_paid', invoicedValueCents: 50000, paidValueCents: 11111 };

test('office requires the same role and member, access is never inferred from a job title', () => {
  assert.equal(checkOfficeAccess(access, 'office', false), access);
  for (const wrong of [undefined, { ...access, memberId: 'other' }, { ...access, permissions: {} }, { ...access, isOwner: true }]) {
    assert.throws(() => checkOfficeAccess(wrong, 'office', false), /access has changed/);
  }
  assert.deepEqual(officeRegisters(access), ['jobs', 'invoices']);
  const canView = { ...access, permissions: { canViewCustomers: true, canViewQuotes: true } };
  assert.deepEqual(officeRegisters(canView), ['jobs', 'quotes']);
  const manager = { ...access, canManageTeam: true, permissions: { ...canView.permissions, canSearchCustomers: true, canRunReports: true } };
  assert.deepEqual(officeRegisters(manager), ['jobs','customers','quotes']);
  const paths = officeLinks(manager).map(link => link.path);
  assert.ok(paths.includes('/direct-trade/team?workspace=team'));
  assert.ok(paths.includes('/direct-trade/team?workspace=reports'));
  assert.ok(!paths.some(path => /leads|dashboard|map/.test(path)));
  assert.ok(!officeLinks({ ...manager, crewId: 'own-crew' }).some(link => link.path.includes('reports')));
});

test('search and cursor cannot change resource, page, permission or invoice status', () => {
  const url = (tab, filter, query = '', cursors = []) => new URL(officeRequest(tab, filter, query, cursors), 'https://test.invalid').searchParams;
  const p = url('invoices','part_paid','  A&B&filter=lost ',['x?=+&/']);
  assert.equal(p.get('resource'),'jobs');
  assert.equal(p.get('filter'),'all');
  assert.equal(p.get('search'),'A&B&filter=lost');
  assert.equal(p.get('page'),'2');
  assert.equal(p.get('cursor'),'x?=+&/');
  assert.equal(p.get('invoiceStatus'),'part_paid');
  assert.equal(url('quotes','accepted').get('view'),'accepted');
  assert.equal(url('jobs','awaiting_schedule').get('filter'),'awaiting_schedule');
  assert.equal(url('customers','all').get('sort'),'name-asc');
  assert.throws(() => url('invoices','cancelled'));
});

test('partial payment records only the new receipt and checks the exact prior balance and revision', () => {
  assert.deepEqual(receiptPayload(job,access,'123.4'), { action: 'record_invoice_payment', workOrderId: 'J1', paidValueCents: 23451,
    expectedRevision: 3, expectedInvoiceStatus: 'part_paid', expectedPaidValueCents: 11111, expectedInvoicedValueCents: 50000 });
  assert.equal(receiptPayload(job,access,'388.89').paidValueCents,50000);
  for (const invalid of ['0','-0.01','1e2','13.400','388.90','', '5x']) assert.throws(()=>receiptPayload(job,access,invalid));
});

test('fail closed for protected, cancelled, paid, corrupt or unissued records and read-only staff', () => {
  assert.equal(canRecordReceipt(job,{...access,permissions:{canViewInvoices:true}}),false);
  for (const patch of [{stage:'cancelled'},{invoiceStatus:'paid'},{invoiceStatus:'draft'},{revision:0},{invoicedValueCents:0},
    {paidValueCents:-1},{sourceType:'opportunity'},{customerSource:'platform_private'},{customerSource:undefined}]) {
    assert.throws(()=>receiptPayload({...job,...patch},access,'2'));
  }
  assert.equal(isDirectJob({...job,sourceType:'opportunity'}),false);
  assert.equal(isDirectJob({...job,customerSource:'public_lead_released'}),true);
});
