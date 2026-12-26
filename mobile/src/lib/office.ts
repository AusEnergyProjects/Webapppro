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

export function isDirectJob(job: OfficeJob) {
  return job.sourceType !== 'opportunity' && ['trade_owned', 'public_lead_released'].includes(job.customerSource);
}

export function canRecordReceipt(job: OfficeJob, access: OfficeAccess) {
  return access.permissions.canViewInvoices === true && access.permissions.canManageInvoices === true &&
    isDirectJob(job) && job.stage !== 'cancelled' && ['issued', 'overdue', 'part_paid', 'part_credited'].includes(job.invoiceStatus) &&
    Number.isSafeInteger(job.revision) && job.revision > 0 &&
    Number.isSafeInteger(job.paidValueCents) && Number.isSafeInteger(job.invoicedValueCents) &&
    job.paidValueCents >= 0 && job.invoicedValueCents > job.paidValueCents;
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

export function officeLinks(access: OfficeAccess) {
  const p = access.permissions;
  const links = [[access.isOwner ? 'Dashboard' : 'Team portal', ''], ['Full schedule', '?workspace=schedule'],
    ['Tasks', '?workspace=tasks']];
  if (p.canViewLeads) links.push(['Leads', '?workspace=leads']);
  if (access.isOwner || (p.canViewQuotes && p.canManageQuotes)) links.push(['Map', '?workspace=map']);
  if (access.isOwner || access.canManageTeam) links.push(['Manage team', '?workspace=team']);
  if (!access.isOwner && access.crewId) links.push(['My crew', '?workspace=crew']);
  if (p.canManageForms) links.push(['Forms', '?workspace=forms']);
  if (p.canViewPriceBook) links.push(['Price book', access.isOwner ? '?workspace=finance&financeView=pricebook' : '?workspace=pricebook']);
  if (p.canRunReports && !access.crewId) links.push(['Reports', access.isOwner ? '?workspace=finance&financeView=reports' : '?workspace=reports']);
  if (access.isOwner) links.push(['Quotes', '?workspace=finance&financeView=quotes'], ['Invoices', '?workspace=finance&financeView=invoices'],
    ['Business settings', '?workspace=account']);
  else links.push(['My profile', '?workspace=profile']);
  return links.map(([name, query]) => ({ name, path: '/direct-trade/' + (access.isOwner ? 'dashboard' : 'team') + query }));
}
