import type { TeamOnboardingTraining } from '../../../src/lib/trade-team-onboarding.ts';
import { checkOfficeAccess, officeTeamPath, type OfficeAccess } from './office.ts';

export const teamFilters = [
  ['all', 'Everyone'], ['invited', 'Invited'], ['suspended', 'Suspended'],
  ['documents', 'Renewals'], ['extended_access', 'Extra access'],
] as const;

export type TeamFilter = typeof teamFilters[number][0];

export function teamRequest(status: TeamFilter, search: string, page: number) {
  const params = new URLSearchParams({
    page: String(page), pageSize: '20', assigneePageSize: '1', status, search: search.trim().slice(0, 100),
  });
  return '/api/trade-team?' + params.toString();
}

// Each switch is a separate saved grant. Show it as received, without inferring
// related permissions from the role or from a stronger grant.
const groups = [
  ['Jobs', [['canCreateJobs', 'Create'], ['canManageJobs', 'Edit'], ['canAssignJobs', 'Assign']], 'jobScope'],
  ['Schedule', [['canRescheduleJobs', 'Reschedule']], 'scheduleScope'],
  ['Field evidence', [['canViewFieldEvidence', 'View and sync'], ['canManageFieldEvidence', 'Edit forms and photos']]],
  ['Customers', [['canViewCustomers', 'View'], ['canManageCustomers', 'Edit'], ['canSearchCustomers', 'Search all']]],
  ['Messages', [['canSendSms', 'Job SMS'], ['canReceiveCustomerQaNotifications', 'Customer Q&A alerts']]],
  ['Leads', [['canViewLeads', 'View'], ['canManageLeads', 'Manage']]],
  ['Quotes', [['canViewQuotes', 'View'], ['canManageQuotes', 'Edit'], ['canSendQuotes', 'Send']]],
  ['Invoices', [['canViewInvoices', 'View'], ['canManageInvoices', 'Edit']]],
  ['Pricing', [['canViewPriceBook', 'View price book'], ['canManagePriceBook', 'Edit price book'], ['canApplyDiscounts', 'Apply discounts']]],
  ['Business', [['canRunReports', 'Run reports'], ['canManageForms', 'Manage form templates']]],
  ['Team', [['canManageTeam', 'Manage people'], ['canEditTeamPermissions', 'Edit permissions']]],
] as const;
type Grant = typeof groups[number][1][number][0];
type SavedPermissions = Record<Grant, boolean> & {
  jobScope: 'team' | 'own'; scheduleScope: 'team' | 'own';
};

type TeamMember = {
  id: string; email: string; displayName: string; status: 'active' | 'suspended'; isOwner: boolean;
  hasLogin: boolean; lastActiveAt: string; invitePending: boolean; permissions: SavedPermissions;
  fileCount: number; fileExpiryStatus?: 'expired' | 'expiring' | 'current' | 'no_expiry';
};

export type TeamResponse = {
  ok: boolean; access: OfficeAccess; members: TeamMember[];
  roster: { page: number; total: number; totalPages: number; status: TeamFilter };
};

function savedAccess(p: SavedPermissions) {
  const scopes = { jobScope: p.jobScope === 'team' ? 'Team' : 'Assigned', scheduleScope: p.scheduleScope === 'team' ? 'Team' : 'Own' };
  return groups.map(([label, grants, scope]) => {
    const on: string[] = [], off: string[] = [];
    for (const [key, name] of grants) (p[key] ? on : off).push(name);
    return { label, scope: scope ? scopes[scope] : '', on: on.join(' · '), off: off.join(' · ') };
  });
}

function hasExtraAccess(member: TeamMember) {
  const p = member.permissions;
  return !member.isOwner && member.status === 'active' && (p.jobScope === 'team' || p.scheduleScope === 'team'
    || groups.some(([, grants]) => grants.some(([key]) =>
      key !== 'canViewFieldEvidence' && key !== 'canManageFieldEvidence' && p[key])));
}

export function teamRoster(data: TeamResponse, actor: OfficeAccess, status: TeamFilter, page: number) {
  const access = checkOfficeAccess(data.access, actor.memberId, actor.isOwner);
  const path = officeTeamPath(access);
  if (!officeTeamPath(actor) || !path) throw new Error('Your team access has changed. Reopen Business to check your permissions.');
  const roster = data.roster;
  if (data.ok !== true || !Array.isArray(data.members) || roster?.page !== page || roster.status !== status ||
      !Number.isSafeInteger(roster.total) || roster.total < 0 || !Number.isSafeInteger(roster.totalPages) || roster.totalPages < 1) {
    throw new Error('Could not confirm this team list. Refresh it or choose Everyone.');
  }
  const members = data.members.map(member => {
    const p = member?.permissions;
    if (typeof member?.id !== 'string' || !member.id || typeof member.displayName !== 'string' || typeof member.email !== 'string' ||
        !['active', 'suspended'].includes(member.status) || typeof member.isOwner !== 'boolean' ||
        typeof member.hasLogin !== 'boolean' || typeof member.invitePending !== 'boolean' ||
        !Number.isSafeInteger(member.fileCount) || member.fileCount < 0 ||
        !['own', 'team'].includes(p?.jobScope) || !['own', 'team'].includes(p.scheduleScope) ||
        groups.some(([, grants]) => grants.some(([key]) => typeof p[key] !== 'boolean'))) {
      throw new Error('A team record could not be checked. Refresh the list before making changes.');
    }
    const expiry = member.status === 'active' ? member.fileExpiryStatus : undefined;
    const renewal = expiry === 'expired' ? 'Expired document' : expiry === 'expiring' ? 'Expires within 30 days' : '';
    if (status === 'documents' && !renewal) throw new Error('Could not confirm document renewals. Choose Everyone and check Team in your browser.');
    if (status === 'extended_access' && !hasExtraAccess(member)) {
      throw new Error('Could not confirm extra access. Choose Everyone and check Team in your browser.');
    }
    return {
      id: member.id, name: member.displayName || member.email || 'Team member', status: member.status, isOwner: member.isOwner,
      hasLogin: member.hasLogin, lastActiveAt: member.lastActiveAt, invitePending: member.invitePending,
      email: member.email, fileCount: member.fileCount, renewal, rows: savedAccess(p),
    };
  });
  return {
    path, canEditPermissions: access.isOwner || access.permissions.canEditTeamPermissions === true,
    supportsRenewals: data.members.some(member => member.fileExpiryStatus !== undefined),
    members, total: roster.total, pages: roster.totalPages,
  };
}

export type TeamTrainingResponse = {
  ok: boolean; actor: Pick<OfficeAccess, 'memberId' | 'isOwner'>; team: TeamOnboardingTraining[];
};

// Keep only the setup summary. The API also returns the signed-in person's full course material.
export function teamTraining(data: TeamTrainingResponse, actor: OfficeAccess) {
  if (!officeTeamPath(actor) || data.ok !== true || data.actor?.memberId !== actor.memberId ||
      data.actor.isOwner !== actor.isOwner || !Array.isArray(data.team)) throw new Error('Training unavailable.');
  const items = new Map<string, TeamOnboardingTraining>();
  for (const person of data.team) {
    if (!person?.memberId || typeof person.officeOnly !== 'boolean' || !Array.isArray(person.modules) ||
      person.modules.some(course => typeof course?.status !== 'string' || typeof course.expiresAt !== 'string'
        || typeof course.businessServiceEnabled !== 'boolean')) continue;
    const modules = person.modules.map(({ status, expiresAt, businessServiceEnabled }) => ({ status, expiresAt, businessServiceEnabled }));
    items.set(person.memberId, { memberId: person.memberId, officeOnly: person.officeOnly, modules });
  }
  return items;
}
