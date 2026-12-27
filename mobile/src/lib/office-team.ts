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
  crewPosition?: 'lead' | 'member';
  accessRole?: { name: string; permissions: SavedPermissions };
  fileCount: number; fileExpiryStatus?: 'expired' | 'expiring' | 'current' | 'no_expiry';
};

export type TeamResponse = {
  ok: boolean; access: OfficeAccess; members: TeamMember[];
  roster: { page: number; total: number; totalPages: number; status: TeamFilter };
};

function validPermissions(p: SavedPermissions | undefined) {
  return !!p && ['own', 'team'].includes(p.jobScope) && ['own', 'team'].includes(p.scheduleScope)
    && groups.every(([, grants]) => grants.every(([key]) => typeof p[key] === 'boolean'));
}

// Compare against the role at assignment. Changing a business template later
// does not change any member's grants.
function roleSummary(role: TeamMember['accessRole'], p: SavedPermissions) {
  if (role === undefined) return;
  if (typeof role?.name !== 'string' || !role.name.trim() || role.name.length > 60 || !validPermissions(role.permissions)) {
    throw new Error('Could not check the saved role. Refresh Team or open Permissions in your browser.');
  }
  const changes: string[] = [];
  const base = role.permissions;
  if (base.jobScope !== p.jobScope) changes.push(p.jobScope === 'team' ? 'All team jobs' : 'Assigned jobs only');
  if (base.scheduleScope !== p.scheduleScope) changes.push(p.scheduleScope === 'team' ? 'Whole team schedule' : 'Own schedule only');
  for (const [label, grants] of groups) {
    const added: string[] = [], removed: string[] = [];
    for (const [key, name] of grants) {
      if (p[key] !== base[key]) (p[key] ? added : removed).push(name);
    }
    if (added.length) changes.push(label + ' added · ' + added.join(', '));
    if (removed.length) changes.push(label + ' removed · ' + removed.join(', '));
  }
  return { name: role.name.trim(), changes };
}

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
  const canEditPermissions = access.isOwner || access.permissions.canEditTeamPermissions === true;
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
        (member.crewPosition !== undefined && !['lead', 'member'].includes(member.crewPosition)) || !validPermissions(p)) {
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
      crewPosition: member.crewPosition, role: canEditPermissions ? roleSummary(member.accessRole, p) : undefined,
      email: member.email, fileCount: member.fileCount, renewal, rows: savedAccess(p),
    };
  });
  return {
    path, canEditPermissions,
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
