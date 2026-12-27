import type { TeamOnboardingTraining } from '../../../src/lib/trade-team-onboarding.ts';
import { checkOfficeAccess, officeTeamPath, type OfficeAccess } from './office.ts';

export const teamFilters = {
  all: 'Everyone', invited: 'Invited', suspended: 'Suspended', documents: 'Renewals',
};

export type TeamFilter = keyof typeof teamFilters;

export function teamRequest(status: TeamFilter, search: string, page: number) {
  const params = new URLSearchParams({
    page: String(page), pageSize: '20', assigneePageSize: '1', status, search: search.trim().slice(0, 100),
  });
  return '/api/trade-team?' + params.toString();
}

type SavedPermissions = Pick<OfficeAccess['permissions'], 'jobScope' | 'canCreateJobs' | 'canManageJobs' |
  'canRescheduleJobs' | 'canViewQuotes' | 'canManageQuotes' | 'canViewInvoices' | 'canManageInvoices' |
  'canEditTeamPermissions'> & {
  canAssignJobs: boolean; canSendQuotes: boolean; canManageTeam: boolean; scheduleScope: 'team' | 'own';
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

function savedAccess(member: TeamMember) {
  if (member.isOwner) return [['Business owner', 'Full access']];
  const p = member.permissions;
  const jobs = [p.jobScope === 'team' ? 'Team' : 'Assigned', p.canCreateJobs && 'Create', p.canManageJobs && 'Edit',
    p.canAssignJobs && 'Assign'].filter(Boolean);
  return [
    ['Jobs', jobs.join(' · ')],
    ['Schedule', (p.scheduleScope === 'team' ? 'Team' : 'Own') + (p.canRescheduleJobs ? ' · Reschedule' : '')],
    ['Quotes', p.canSendQuotes ? 'Edit and send' : p.canManageQuotes ? 'Edit' : p.canViewQuotes ? 'View' : 'No access'],
    ['Invoices', p.canManageInvoices ? 'Edit' : p.canViewInvoices ? 'View' : 'No access'],
    ['Team', p.canEditTeamPermissions ? 'Edit permissions' : p.canManageTeam ? 'Manage people' : 'No management access'],
  ];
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
        [p.canCreateJobs, p.canManageJobs, p.canAssignJobs, p.canRescheduleJobs, p.canViewQuotes, p.canManageQuotes,
          p.canSendQuotes, p.canViewInvoices, p.canManageInvoices, p.canEditTeamPermissions, p.canManageTeam]
          .some(value => typeof value !== 'boolean')) {
      throw new Error('A team record could not be checked. Refresh the list before making changes.');
    }
    const expiry = member.status === 'active' ? member.fileExpiryStatus : undefined;
    const renewal = expiry === 'expired' ? 'Expired document' : expiry === 'expiring' ? 'Expires within 30 days' : '';
    if (status === 'documents' && !renewal) throw new Error('Could not confirm document renewals. Choose Everyone and check Team in your browser.');
    return {
      id: member.id, name: member.displayName || member.email || 'Team member', status: member.status,
      hasLogin: member.hasLogin, lastActiveAt: member.lastActiveAt, invitePending: member.invitePending,
      email: member.email, fileCount: member.fileCount, renewal, rows: savedAccess(member),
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
