import assert from 'node:assert/strict';
import test from 'node:test';
import { teamOnboardingStep } from '../../src/lib/trade-team-onboarding.ts';
import { officeLinks, officeTeamPath } from '../src/lib/office.ts';
import { teamRequest, teamRoster, teamTraining } from '../src/lib/office-team.ts';

const permissions = {
  jobScope: 'own', scheduleScope: 'own', canCreateJobs: true, canManageJobs: true, canAssignJobs: false,
  canRescheduleJobs: false, canManageTeam: false, canEditTeamPermissions: false, canViewQuotes: true,
  canManageQuotes: false, canSendQuotes: false, canViewInvoices: false, canManageInvoices: false,
};
const access = { memberId: 'manager', isOwner: false, canManageTeam: true, permissions };
const member = { id: 'one', displayName: 'Example', email: 'worker@example.test', hasLogin: true, invitePending: false,
  permissions, status: 'active', isOwner: false, fileCount: 2, phone: 'private', fieldUsername: 'private' };
const page = { ok: true, access, roster: { page: 1, total: 1, totalPages: 1, status: 'all' }, members: [member] };

test('the phone exposes role-specific Team editors without sending identifiers or search terms to the browser', () => {
  for (const isOwner of [true, false]) {
    const actor = { ...access, isOwner };
    const list = teamRoster({ ...page, access: actor }, actor, 'all', 1);
    assert.equal(list.path, '/direct-trade/' + (isOwner ? 'dashboard' : 'team') + '?workspace=team');
    assert.equal(list.path, officeLinks(actor).find(link => link.name === 'Manage team').path);
    assert.equal(list.canEditPermissions, isOwner);
    assert.doesNotMatch(JSON.stringify(list), /private/);
  }
  const editor = { ...access, permissions: { ...permissions, canEditTeamPermissions: true } };
  assert.equal(teamRoster({ ...page, access: editor }, editor, 'all', 1).canEditPermissions, true);
});

test('old grants, other accounts, crew scope and malformed permissions cannot open Team', () => {
  for (const bad of [{ canManageTeam: false }, { canManageTeam: 'true' }, { crewId: 'restricted' }]) {
    const denied = { ...access, ...bad };
    assert.equal(officeTeamPath(denied), null);
    assert.ok(!officeLinks(denied).some(link => link.name === 'Manage team'));
    assert.throws(() => teamRoster({ ...page, access: denied }, access, 'all', 1), /access has changed/);
    assert.throws(() => teamRoster(page, denied, 'all', 1), /access has changed/);
  }
  for (const bad of [{ memberId: 'other' }, { isOwner: true }]) {
    assert.throws(() => teamRoster({ ...page, access: { ...access, ...bad } }, access, 'all', 1), /access has changed/);
  }
  for (const bad of [{ status: 'archived' }, { permissions: { ...permissions, canManageTeam: 'false' } }, { fileCount: -1 }]) {
    assert.throws(() => teamRoster({ ...page, members: [{ ...member, ...bad }] }, access, 'all', 1), /record could not be checked/);
  }
});

test('roster search is server-paged and literal, with mismatched pages and unsupported filters rejected', () => {
  const url = new URL(teamRequest('invited', ' Team+test@example.test&status=all ', 3), 'https://example.test');
  assert.equal(url.pathname, '/api/trade-team');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    page: '3', pageSize: '20', assigneePageSize: '1', status: 'invited', search: 'Team+test@example.test&status=all',
  });
  assert.throws(() => teamRoster(page, access, 'documents', 1), /team list/);
  assert.throws(() => teamRoster(page, access, 'all', 2), /team list/);
  const original = teamRoster(page, access, 'all', 1);
  assert.equal(original.supportsRenewals, false);
  assert.deepEqual(original.members[0].rows, [
    ['Jobs', 'Assigned · Create · Edit'], ['Schedule', 'Own'], ['Quotes', 'View'],
    ['Invoices', 'No access'], ['Team', 'No management access'],
  ]);
});

test('renewals highlight only active staff with a current warning from the server', () => {
  const expired = { ...member, fileExpiryStatus: 'expired' };
  const expiring = { ...member, id: 'two', fileExpiryStatus: 'expiring' };
  const result = teamRoster({ ...page, members: [expired, expiring, { ...expired, id: 'three', status: 'suspended' },
    { ...member, id: 'four', fileExpiryStatus: 'current' }] }, access, 'all', 1);
  assert.equal(result.supportsRenewals, true);
  assert.deepEqual(result.members.map(item => item.renewal), ['Expired document', 'Expires within 30 days', '', '']);
  const warnings = { ...page, roster: { ...page.roster, status: 'documents' } };
  assert.throws(() => teamRoster(warnings, access, 'documents', 1), /document renewals/);
  assert.equal(teamRoster({ ...warnings, members: [expired] }, access, 'documents', 1).members[0].renewal, 'Expired document');
});

test('the shared training check handles expiry, incomplete rosters, invitations and revoked access', () => {
  const now = Date.parse('2026-12-27T11:00:00Z');
  const course = { status: 'passed', expiresAt: new Date(now).toISOString(), businessServiceEnabled: true, reference: 'private' };
  const person = { memberId: member.id, officeOnly: false, modules: [course] };
  const response = { ok: true, actor: access, team: [person], submissions: ['private'] };
  const training = teamTraining(response, access).get(member.id);
  assert.doesNotMatch(JSON.stringify(training), /private/);
  assert.equal(teamOnboardingStep(member, training, now).label, 'Training to complete');
  assert.equal(teamOnboardingStep(member, training, now - 1).label, 'Training current');
  assert.equal(teamOnboardingStep({ ...member, hasLogin: false, invitePending: true }, training, now).kind, 'join');
  assert.equal(teamOnboardingStep(member, undefined, now).label, 'Joined');
  assert.equal(teamTraining({ ...response, team: [{ ...person, modules: [{ ...course, businessServiceEnabled: 'yes' }] }] }, access).size, 0);
  assert.throws(() => teamTraining({ ...response, actor: { ...access, memberId: 'someone-else' } }, access), /unavailable/);
  assert.throws(() => teamTraining(response, { ...access, canManageTeam: false }), /unavailable/);
});
