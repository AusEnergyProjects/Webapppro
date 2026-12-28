import type { BusinessChoice } from './business-session';
import type { FieldPrincipal } from './field-session';

export function activeOffice(user: FieldPrincipal | null, businesses: BusinessChoice[], approved: boolean, switching: boolean) {
  if (!approved || switching || user?.authMode !== 'firebase') return;
  return businesses.find(item => !item.manualOnly && item.ownerUid === user.ownerId &&
    (item.role === 'owner' || (item.role === 'member' && !!item.memberId && item.memberId === user.memberId)));
}

export type OfficeAccess = {
  isOwner: boolean; memberId: string; canManageTeam: boolean; crewId?: string;
  permissions: {
    jobScope: 'team' | 'own'; canCreateJobs: boolean; canManageJobs: boolean; canRescheduleJobs: boolean;
    canEditTeamPermissions: boolean;
    canViewCustomers: boolean; canSearchCustomers: boolean; canViewLeads: boolean;
    canViewQuotes: boolean; canManageQuotes: boolean; canViewInvoices: boolean; canManageInvoices: boolean;
    canRunReports: boolean; canViewPriceBook: boolean; canManageForms: boolean;
  };
};

export function checkOfficeAccess(access: OfficeAccess, memberId: string, owner: boolean) {
  if (!memberId || access?.memberId !== memberId || access.isOwner !== owner || !access.permissions
      || !['own', 'team'].includes(access.permissions.jobScope)) {
    throw new Error('Your team access has changed. Return to Schedule and check the selected business.');
  }
  return access;
}

export const officeFilters = {
  jobs: [['all', 'All jobs'], ['awaiting_schedule', 'To schedule'], ['attention', 'Needs attention'], ['completed', 'Finished or cancelled']],
  customers: [['all', 'Customers']],
  quotes: [['preparing', 'Preparing'], ['awaiting', 'Awaiting reply'], ['accepted', 'Accepted'], ['history', 'History']],
  invoices: [['issued', 'Issued'], ['overdue', 'Overdue'], ['part_paid', 'Part paid'], ['draft', 'Drafts'], ['paid', 'Paid']],
} as const;

export type Register = keyof typeof officeFilters;
export function officeRegisters(access: OfficeAccess): Register[] {
  const p = access.permissions;
  const tabs: Register[] = ['jobs'];
  if (p.canViewCustomers === true && p.canSearchCustomers === true) tabs.push('customers');
  if (p.canViewQuotes === true) tabs.push('quotes');
  if (p.canViewInvoices === true) tabs.push('invoices');
  return tabs;
}

export function officeRequest(register: Register, filter: string, search: string, cursors: string[]) {
  if (!officeFilters[register].some(([key]) => key === filter)) throw new Error('Choose a valid list.');
  const params = new URLSearchParams({ mode: 'index', resource: register === 'invoices' ? 'jobs' : register,
    page: String(cursors.length + 1), pageSize: '25', total: '0', search: search.trim().slice(0, 100) });
  if (register === 'jobs') params.set('filter', filter);
  if (register === 'invoices') { params.set('filter', 'all'); params.set('invoiceStatus', filter); }
  if (register === 'quotes') params.set('view', filter);
  if (register === 'customers') params.set('sort', 'name-asc');
  if (cursors.length) params.set('cursor', cursors[cursors.length - 1]);
  return '/api/trade-crm?' + params.toString();
}

export type OfficeJob = {
  id: string; workNumber: string; stage: string; title: string; revision: number;
  sourceType: string; customerSource: string; customerDisplayName: string; assigneeLabel: string; assigneeMemberId: string;
  scheduledStart: string; invoiceStatus: string; invoicedValueCents: number; paidValueCents: number;
  paymentDueAt: string; quoteStatus: string; siteArea: string;
};
export type OfficeCustomer = {
  id: string; customerNumber: string; displayName: string; email: string; phone: string;
  suburb: string; addressState: string; jobCount: number; latestJobNumber: string;
};
export type OfficeQuote = {
  id: string; workNumber: string; title: string; quoteNumber: string; status: string;
  totalCents: number | null; delivery: { label: string } | null;
};
export type OfficePage = {
  items: (OfficeJob | OfficeCustomer | OfficeQuote)[];
  pagination: { hasNext: boolean; nextCursor: string };
  access: { permissions: OfficeAccess['permissions'] };
};

export function isDirectJob(job: Pick<OfficeJob, 'sourceType' | 'customerSource'>) {
  return job.sourceType !== 'opportunity' && ['trade_owned', 'public_lead_released'].includes(job.customerSource);
}

export function scheduleSearchRequest(search: string, completed: boolean, cursor = '') {
  const params = new URLSearchParams({ mode: 'index', resource: 'jobs', filter: completed ? 'field_completed' : 'field_jobs',
    pageSize: '25', total: '0', search: search.trim().slice(0, 100) });
  if (cursor) params.set('cursor', cursor);
  return '/api/trade-crm?' + params.toString();
}

export type FieldHistory = { createdAt: string; updatedAt: string; scheduledStart: string; service: string };
export type ScheduleSearchResponse = Pick<OfficePage, 'pagination' | 'access'> & {
  items: (Pick<OfficeJob, 'id' | 'workNumber' | 'stage' | 'title' | 'sourceType' | 'customerSource' | 'customerDisplayName'>
    & { jobRegister?: { operationalStatus: string }; history?: FieldHistory })[];
};

// Discard register details immediately. Only these summaries live in memory
// while the search is open. The field sync remains the only local job writer.
export function scheduleSearchPage(page: ScheduleSearchResponse, completed: boolean) {
  if (!Array.isArray(page?.items) || !['own', 'team'].includes(page.access?.permissions?.jobScope)
    || typeof page.pagination?.hasNext !== 'boolean' || (page.pagination.hasNext
      && (typeof page.pagination.nextCursor !== 'string' || !page.pagination.nextCursor))) {
    throw new Error('Job search is unavailable.');
  }
  const items = page.items.flatMap(job => {
    const status = job?.jobRegister?.operationalStatus || job?.stage;
    if (![job?.id, job?.workNumber, job?.stage, status].every(value => typeof value === 'string' && value)) {
      throw new Error('Incomplete job search result.');
    }
    if (['cancelled', 'imported'].includes(job.stage) || ['cancelled', 'imported'].includes(status)
      || (completed && job.stage !== 'completed' && !['completed', 'audited'].includes(status))) return [];
    const label = (page.access.permissions.canViewCustomers && job.customerDisplayName) || job.title;
    return [{ id: job.id, workNumber: job.workNumber, status,
      title: isDirectJob(job) ? (typeof label === 'string' && label || 'Field job') : 'Protected job' }];
  });
  return { items, next: page.pagination.hasNext ? page.pagination.nextCursor : '' };
}

export type ScheduleSearchPage = ReturnType<typeof scheduleSearchPage>;

export function fieldHistoryRecord(page: ScheduleSearchResponse, id: string) {
  const item = scheduleSearchPage(page, false).items.find(job => job.id === id);
  const history = page.items.find(job => job.id === id)?.history;
  if (!item || !history || !Number.isFinite(Date.parse(history.createdAt)) || !Number.isFinite(Date.parse(history.updatedAt))) {
    throw new Error('This record is no longer available. Refresh Jobs or ask your manager to check your assignment.');
  }
  const { createdAt, updatedAt, scheduledStart, service } = history;
  return { ...item, createdAt, updatedAt, scheduledStart: Number.isFinite(Date.parse(scheduledStart)) ? scheduledStart : '',
    service: typeof service === 'string' ? service : '' };
}

function outstandingInvoice(job: OfficeJob, access: OfficeAccess) {
  return access.permissions.canViewInvoices === true &&
    isDirectJob(job) && job.stage !== 'cancelled' && ['issued', 'overdue', 'part_paid', 'part_credited'].includes(job.invoiceStatus) &&
    Number.isSafeInteger(job.paidValueCents) && Number.isSafeInteger(job.invoicedValueCents) &&
    job.paidValueCents >= 0 && job.invoicedValueCents > job.paidValueCents;
}

export function canRecordReceipt(job: OfficeJob, access: OfficeAccess) {
  return outstandingInvoice(job, access) && access.permissions.canManageInvoices === true &&
    Number.isSafeInteger(job.revision) && job.revision > 0;
}

// A payment deadline is a calendar date, independent of the phone's time zone.
export function invoiceDueLabel(job: OfficeJob, access: OfficeAccess) {
  if (!outstandingInvoice(job, access) || !/^\d{4}-\d{2}-\d{2}$/.test(job.paymentDueAt)) return '';
  const date = new Date(job.paymentDueAt + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== job.paymentDueAt) return '';
  return 'Due ' + date.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// The API accepts a cumulative balance. People enter just this receipt.
export function receiptPayload(job: OfficeJob, access: OfficeAccess, amount: string) {
  if (!canRecordReceipt(job, access)) throw new Error('Refresh this invoice to check its balance and your access.');
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(amount.trim());
  const cents = match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : 0;
  if (cents < 1) throw new Error('Enter the amount received in dollars and cents, for example 125.50.');
  const paidValueCents = job.paidValueCents + cents;
  if (paidValueCents > job.invoicedValueCents) throw new Error('The payment is more than the amount owing. Check the amount or refresh the invoice.');
  return { action: 'record_invoice_payment', workOrderId: job.id, paidValueCents,
    expectedRevision: job.revision, expectedInvoiceStatus: job.invoiceStatus,
    expectedPaidValueCents: job.paidValueCents, expectedInvoicedValueCents: job.invoicedValueCents };
}

function officePortal(access: OfficeAccess) {
  return '/direct-trade/' + (access.isOwner ? 'dashboard' : 'team');
}

const teamWorkspace = '?workspace=team';

export function officeTeamPath(access: OfficeAccess) {
  return !access.crewId && (access.isOwner === true || access.canManageTeam === true)
    ? officePortal(access) + teamWorkspace : null;
}

export function officeLinks(access: OfficeAccess) {
  const p = access.permissions;
  const links = [[access.isOwner ? 'Dashboard' : 'Team portal', ''], ['Full schedule', '?workspace=schedule'],
    ['Tasks', '?workspace=tasks']];
  if (p.canViewLeads) links.push(['Leads', '?workspace=leads']);
  if (access.isOwner || (p.canViewQuotes && p.canManageQuotes)) links.push(['Map', '?workspace=map']);
  if (officeTeamPath(access)) links.push(['Manage team', teamWorkspace]);
  if (!access.isOwner && access.crewId) links.push(['My crew', '?workspace=crew']);
  if (p.canManageForms) links.push(['Forms', '?workspace=forms']);
  if (p.canViewPriceBook) links.push(['Price book', access.isOwner ? '?workspace=finance&financeView=pricebook' : '?workspace=pricebook']);
  if (p.canRunReports && !access.crewId) links.push(['Reports', access.isOwner ? '?workspace=finance&financeView=reports' : '?workspace=reports']);
  if (access.isOwner) links.push(['Quotes', '?workspace=finance&financeView=quotes'], ['Invoices', '?workspace=finance&financeView=invoices'],
    ['Business settings', '?workspace=account']);
  else links.push(['My profile', '?workspace=profile']);
  return links.map(([name, query]) => ({ name, path: officePortal(access) + query }));
}
