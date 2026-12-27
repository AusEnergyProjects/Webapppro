import assert from 'node:assert/strict';
import test from 'node:test';
import { teamOnboardingStep } from '../../src/lib/trade-team-onboarding.ts';
import { officeLinks, officeTeamPath } from '../src/lib/office.ts';
import { teamFilters, teamRequest, teamRoster, teamTraining } from '../src/lib/office-team.ts';

const grants = {
  canCreateJobs: ['Jobs', 'Create'], canManageJobs: ['Jobs', 'Edit'], canAssignJobs: ['Jobs', 'Assign'],
  canRescheduleJobs: ['Schedule', 'Reschedule'], canManageTeam: ['Team', 'Manage people'],
  canEditTeamPermissions: ['Team', 'Edit permissions'], canViewQuotes: ['Quotes', 'View'],
  canManageQuotes: ['Quotes', 'Edit'], canSendQuotes: ['Quotes', 'Send'], canViewInvoices: ['Invoices', 'View'],
  canManageInvoices: ['Invoices', 'Edit'], canManageForms: ['Business', 'Manage form templates'],
  canViewLeads: ['Leads', 'View'], canManageLeads: ['Leads', 'Manage'], canViewCustomers: ['Customers', 'View'],
  canManageCustomers: ['Customers', 'Edit'], canSearchCustomers: ['Customers', 'Search all'],
  canSendSms: ['Messages', 'Job SMS'], canReceiveCustomerQaNotifications: ['Messages', 'Customer Q&A alerts'],
  canViewPriceBook: ['Pricing', 'View price book'], canManagePriceBook: ['Pricing', 'Edit price book'],
  canApplyDiscounts: ['Pricing', 'Apply discounts'], canRunReports: ['Business', 'Run reports'],
  canViewFieldEvidence: ['Field evidence', 'View and sync'], canManageFieldEvidence: ['Field evidence', 'Edit forms and photos'],
};
const none = { jobScope: 'own', scheduleScope: 'own', ...Object.fromEntries(Object.keys(grants).map(key => [key, false])) };
const permissions = { ...none, canCreateJobs: true, canManageJobs: true, canViewQuotes: true };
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

test('a named role shows personal changes only to an owner or a current permissions editor', () => {
  const editor = { ...access, permissions: { ...permissions, canEditTeamPermissions: true } };
  const base = { ...none, canViewFieldEvidence: true, canManageFieldEvidence: true };
  const accessRole = { name: 'Subcontractor', id: 'private', permissions: base };
  const saved = { ...base, canViewQuotes: true, canManageQuotes: true, canSendQuotes: true };
  const response = { ...page, members: [{ ...member, accessRole, permissions: saved }] };
  for (const actor of [editor, { ...access, isOwner: true }]) {
    const result = teamRoster({ ...response, access: actor }, actor, 'all', 1).members[0];
    assert.deepEqual(result.role, { name: 'Subcontractor', changes: ['Quotes added · View, Edit, Send'] });
    assert.equal(result.rows.find(row => row.label === 'Invoices').on, '');
    assert.equal(result.rows.find(row => row.label === 'Pricing').on, '');
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
  assert.equal(teamRoster(response, editor, 'all', 1).members[0].role, undefined);
  const roster = (permissions, role = accessRole) => teamRoster({ ...page, access: editor,
    members: [{ ...member, permissions, accessRole: role }] }, editor, 'all', 1).members[0];
  assert.deepEqual(roster(base).role.changes, []);
  assert.deepEqual(roster({ ...base, jobScope: 'team', scheduleScope: 'team', canManageFieldEvidence: false }).role.changes,
    ['All team jobs', 'Whole team schedule', 'Field evidence removed · Edit forms and photos']);
  for (const bad of [null, { name: 'Anything', permissions: {} }, { name: '', permissions: base }]) {
    assert.throws(() => roster(saved, bad), /check the saved role/);
  }
});

test('crew position stays separate from the saved grants and an unknown position fails closed', () => {
  const read = crewPosition => teamRoster({ ...page, members: [{ ...member, crewPosition }] }, access, 'all', 1).members[0];
  for (const position of ['lead', 'member']) {
    const result = read(position);
    assert.equal(result.crewPosition, position);
    assert.equal(result.rows.find(row => row.label === 'Quotes').on, 'View');
  }
  assert.equal(read(undefined).crewPosition, undefined);
  assert.throws(() => read('unknown'), /record could not be checked/);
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
  assert.deepEqual(original.members[0].rows.slice(0, 2), [
    { label: 'Jobs', scope: 'Assigned', on: 'Create · Edit', off: 'Assign' },
    { label: 'Schedule', scope: 'Own', on: '', off: 'Reschedule' },
  ]);
  assert.deepEqual(original.members[0].rows.filter(row => ['Quotes', 'Invoices', 'Team'].includes(row.label)), [
    { label: 'Quotes', scope: '', on: 'View', off: 'Edit · Send' },
    { label: 'Invoices', scope: '', on: '', off: 'View · Edit' },
    { label: 'Team', scope: '', on: '', off: 'Manage people · Edit permissions' },
  ]);
});

function review(saved, status = 'all', change = {}) {
  return teamRoster({ ...page, roster: { ...page.roster, status }, members: [{ ...member, ...change, permissions: saved }] },
    access, status, 1).members[0].rows;
}

test('every saved grant is independent and a missing or non-boolean grant cannot be shown as off', () => {
  assert.equal(Object.keys(grants).length, 25);
  for (const [key, expected] of Object.entries(grants)) {
    const rows = review({ ...none, [key]: true });
    assert.deepEqual(rows.filter(row => row.on).map(row => [row.label, row.on]), [expected], key);
    assert.equal(rows.flatMap(row => row.off ? row.off.split(' · ') : []).length, 24);
    for (const malformed of [undefined, 'false']) {
      assert.throws(() => review({ ...none, [key]: malformed }), /record could not be checked/, key);
    }
  }
});

test('Extra access uses the server filter and confirms active members, both scopes and each extra grant', () => {
  const status = 'extended_access';
  assert.equal(new Map(teamFilters).get(status), 'Extra access');
  const query = new URL(teamRequest(status, 'Alex', 2), 'https://example.test').searchParams;
  assert.equal(query.get('status'), status);
  assert.equal(query.get('page'), '2');
  assert.equal(query.get('search'), 'Alex');
  assert.throws(() => teamRoster(page, access, status, 1), /team list/);
  for (const key of Object.keys(grants)) {
    const saved = { ...none, [key]: true };
    if (key === 'canViewFieldEvidence' || key === 'canManageFieldEvidence') {
      assert.throws(() => review(saved, status), /confirm extra access/);
    } else {
      assert.deepEqual(review(saved, status), review(saved), key);
    }
  }
  const field = { ...none, canViewFieldEvidence: true, canManageFieldEvidence: true };
  for (const saved of [none, field]) assert.throws(() => review(saved, status), /confirm extra access/);
  for (const [scope, index] of [['jobScope', 0], ['scheduleScope', 1]]) {
    assert.equal(review({ ...field, [scope]: 'team' }, status)[index].scope, 'Team');
    assert.throws(() => review({ ...field, [scope]: 'unknown' }), /record could not be checked/);
  }
  for (const change of [{ isOwner: true }, { status: 'suspended' }]) {
    assert.throws(() => review(permissions, status, change), /confirm extra access/);
  }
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
