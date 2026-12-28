import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldHistoryRecord } from '../src/lib/office.ts';

test('opening online history requires the exact visible job and only returns a read-only summary', () => {
  const page = { access: { permissions: { jobScope: 'own' } }, pagination: { hasNext: false },
    items: [{ id: 'a', workNumber: 'TL-1', stage: 'completed', sourceType: 'opportunity', title: 'private',
      history: { createdAt: '2026-01-01', updatedAt: '2026-02-01', service: 'Electrical', address: 'private' } }] };
  assert.deepEqual(fieldHistoryRecord(page, 'a'), { id: 'a', status: 'completed', workNumber: 'TL-1',
    title: 'Protected job', createdAt: '2026-01-01', updatedAt: '2026-02-01', scheduledStart: '', service: 'Electrical' });
  assert.throws(() => fieldHistoryRecord(page, 'b'), /no longer available/);
  assert.throws(() => fieldHistoryRecord({ ...page, items: [] }, 'a'), /no longer available/);
  page.items[0].stage = 'cancelled';
  assert.throws(() => fieldHistoryRecord(page, 'a'), /no longer available/);
});
import { checkOfficeAccess, invoiceDueLabel, officeRegisters, officeRequest, officeLinks, isDirectJob, receiptPayload, canRecordReceipt, scheduleSearchPage, scheduleSearchRequest } from '../src/lib/office.ts';

test('schedule uses the job register with scoped filters, literal search and cursor paging', () => {
  const request = new URL(scheduleSearchRequest(' Zoe+trade@example.com ', true, 'p+?&'), 'https://example.test');
  assert.equal(request.pathname, '/api/trade-crm');
  assert.deepEqual(Object.fromEntries(request.searchParams), {
    mode: 'index', resource: 'jobs', filter: 'field_completed', pageSize: '25', total: '0',
    search: 'Zoe+trade@example.com', cursor: 'p+?&',
  });
  assert.match(scheduleSearchRequest('Smith', false), /filter=field_jobs/);
});

test('online summaries exclude cancelled and imported work, preserve masking and discard contact details', () => {
  const base = { id: 'a', workNumber: 'TL-1', stage: 'completed', sourceType: 'direct', customerSource: 'trade_owned',
    customerDisplayName: 'Test customer', jobRegister: { operationalStatus: 'completed', email: 'private@example.com' } };
  const page = { access: { permissions: { jobScope: 'own', canViewCustomers: true } }, pagination: { hasNext: true, nextCursor: 'two' },
    items: [base, { ...base, id: 'b', stage: 'cancelled' }, { ...base, id: 'c', stage: 'imported' },
      { ...base, id: 'd', stage: 'backlog', jobRegister: { operationalStatus: 'audited' } },
      { ...base, id: 'e', sourceType: 'opportunity' }, { ...base, id: 'f', customerSource: 'platform_private' },
      { ...base, id: 'g', stage: 'scheduled', jobRegister: { operationalStatus: 'scheduled' } }] };
  const result = scheduleSearchPage(page, true);
  assert.deepEqual(result.items.map(item => item.id), ['a', 'd', 'e', 'f']);
  assert.equal(result.next, 'two');
  assert.deepEqual(result.items.map(item => item.title), ['Test customer', 'Test customer', 'Protected job', 'Protected job']);
  assert.ok(!JSON.stringify(result).includes('private@example.com'));
  assert.ok(!JSON.stringify(scheduleSearchPage({ ...page, access: { permissions: { jobScope: 'own' } } }, true)).includes('Test customer'));
  assert.deepEqual(scheduleSearchPage(page, false).items.map(item => item.id), ['a', 'd', 'e', 'f', 'g']);
  assert.throws(() => scheduleSearchPage({ ...page, access: {} }, true), /unavailable/);
  assert.throws(() => scheduleSearchPage({ ...page, pagination: { hasNext: true } }, true), /unavailable/);
});

const access = { memberId: 'office', isOwner: false, canManageTeam: false,
  permissions: { jobScope: 'own', canViewInvoices: true, canManageInvoices: true } };
const job = { id: 'J1', revision: 3, customerSource: 'trade_owned', sourceType: 'direct', stage: 'completed',
  invoiceStatus: 'part_paid', invoicedValueCents: 50000, paidValueCents: 11111 };

test('only outstanding, visible invoices have a calendar deadline, even with read-only access', () => {
  const visible = { ...job, paymentDueAt: '2028-02-29' };
  const viewer = { ...access, permissions: { canViewInvoices: true, canManageInvoices: false } };
  assert.match(invoiceDueLabel(visible, viewer), /^Due 29 Feb 2028$/);
  assert.equal(canRecordReceipt(visible, viewer), false);
  for (const patch of [{ paymentDueAt: '2027-02-29' }, { paymentDueAt: 'bad' }, { invoiceStatus: 'draft' },
    { invoiceStatus: 'paid' }, { stage: 'cancelled' }, { paidValueCents: 50000 }, { sourceType: 'opportunity' }]) {
    assert.equal(invoiceDueLabel({ ...visible, ...patch }, access), '');
  }
  assert.equal(invoiceDueLabel(visible, { ...access, permissions: {} }), '');
});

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
