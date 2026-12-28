import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(here, file), 'utf8');
const work = read('../src/app/(tabs)/work.tsx');
const quickCommercial = read('../src/app/new-commercial.tsx');
const commercial = read('../src/components/field-commercial-workspace.tsx');
const screen = read('../src/components/screen.tsx');
const accessRoute = read('../../src/app/api/field/access/route.ts');
const fieldPermissions = read('../../src/lib/trade-field-permissions.ts');
const quoteRoute = read('../../src/app/api/trade-quotes/route.ts');
const invoiceRoute = read('../../src/app/api/trade-quick-invoices/route.ts');

test('schedule plus menu offers permission-aware job, quote and invoice actions', () => {
  assert.match(work, /accessibilityLabel="Open new action menu"/);
  assert.match(work, /New job/);
  assert.match(work, /New quote/);
  assert.match(work, /New invoice/);
  assert.match(work, /apiRequest<\{ permissions: FieldPermissions \| null \}>\('\/api\/field\/access'\)/);
  assert.match(work, /user\?\.permissions\?\.canCreateJobs/);
  assert.match(work, /const canAddJob = sync\.online && commercialPermissions\?\.canCreateJobs/);
  assert.match(work, /Reconnect to save a job, quote or invoice/);
  assert.match(work, /commercialPermissions\?\.canManageQuotes/);
  assert.match(work, /commercialPermissions\?\.canManageInvoices/);
  assert.match(work, /pathname: '\/new-commercial'/);
  assert.doesNotMatch(work, /commercialJobs\.map/);
});

test('next visit opens the right job and offers phone and maps only with usable, unprotected details', async () => {
  const component = work.slice(work.indexOf('function NextVisit('), work.indexOf('function JobCard('));
  const compiled = ts.transpileModule(component, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
  const contact = {};
  new Function('exports', ts.transpileModule(read('../src/lib/appointment-actions.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText)(contact);
  const routes = [], links = [], alerts = [];
  const scope = {
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    Text: 'text', Pressable: 'button', MaterialCommunityIcons: 'icon', View: 'view', styles: {}, colours: {},
    router: { push: route => routes.push(route) }, Linking: { openURL: async url => links.push(url) },
    Alert: { alert: message => alerts.push(message) }, appointmentContactLinks: contact.appointmentContactLinks,
    dayLabel: () => 'Today', effectiveJobStart: () => '',
  };
  const render = Function(...Object.keys(scope), compiled + '\nreturn NextVisit;')(...Object.values(scope));
  const job = { id: '42', title: 'Private address', workNumber: 'TL-123', protectedJob: false,
    customerPhone: '04 1234 5678', serviceAddress: '14 Queen St & Lane' };
  const buttons = row => row.children.filter(child => child?.type === 'button');
  const [open, call, directions] = buttons(render({ job }));
  assert.deepEqual(links, []);
  open.props.onPress();
  call.props.onPress();
  directions.props.onPress();
  assert.deepEqual(routes, ['/job/42']);
  assert.deepEqual(links, ['tel:0412345678', 'https://www.google.com/maps/dir/?api=1&destination=14%20Queen%20St%20%26%20Lane']);
  const protectedRow = render({ job: { ...job, protectedJob: true } });
  assert.equal(buttons(protectedRow).length, 1);
  assert.match(JSON.stringify(protectedRow), /TL-123/);
  assert.doesNotMatch(JSON.stringify(protectedRow), /Private address|Queen|1234 5678/);
  assert.equal(buttons(render({ job: { ...job, serviceAddress: '', customerPhone: '' } })).length, 1);
  scope.Linking.openURL = async () => { throw new Error('No dialler'); };
  call.props.onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(alerts, ['Could not open the phone app']);
});

test('the create sheet uses fresh grants, isolates closed sheets and never offers assigned-only staff a standalone quote', async () => {
  const component = work.slice(work.indexOf('function NewActions('), work.indexOf('const styles = StyleSheet.create'));
  const compiled = ts.transpileModule(component, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
  function mount(request, online = true) {
    const state = [], routes = [];
    let cursor, effect;
    const scope = {
      React: { createElement: (type, props, ...children) => ({ type, props, children }) },
      Text: 'text', Pressable: 'button', MaterialCommunityIcons: 'icon', View: 'view', Modal: 'modal', ScrollView: 'scroll',
      styles: {}, colours: {}, StyleSheet: {}, router: { push: value => routes.push(value) },
      useBusinessApi: () => request,
      useApp: () => ({ user: { permissions: { canCreateJobs: true } }, sync: { online } }),
      useState(initial) {
        const i = cursor++;
        if (!(i in state)) state[i] = initial;
        return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next; }];
      },
      useEffect(callback) { effect = callback; },
    };
    const sheet = Function(...Object.keys(scope), compiled + '\nreturn NewActions;')(...Object.values(scope));
    const render = () => { cursor = 0; return sheet({ onClose() {} }); };
    const start = render();
    return { start, cleanup: effect(), render, routes };
  }
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const grants = { canCreateJobs: true, canManageQuotes: true, canCreateQuickQuotes: true, canManageInvoices: true };
  const own = mount(async () => ({ permissions: { ...grants, canCreateQuickQuotes: false } }));
  assert.doesNotMatch(JSON.stringify(own.start), /New job|New quote|New invoice/);
  await settle();
  const assigned = JSON.stringify(own.render());
  assert.match(assigned, /New job/);
  assert.match(assigned, /New invoice/);
  assert.doesNotMatch(assigned, /New quote/);
  const team = mount(async () => ({ permissions: grants }));
  const closed = mount(async () => ({ permissions: grants }));
  closed.cleanup();
  const denied = mount(async () => ({ permissions: null }));
  const failed = mount(async () => { throw new Error('network'); });
  const offline = mount(() => assert.fail('No offline requests'), false);
  await settle();
  assert.match(JSON.stringify(team.render()), /New quote/);
  for (const menu of [closed, denied, failed]) assert.doesNotMatch(JSON.stringify(menu.render()), /New job|New quote|New invoice/);
  assert.match(JSON.stringify(failed.render()), /try again/);
  assert.doesNotMatch(JSON.stringify(offline.render()), /New quote|New invoice/);
});

test('commercial quick actions are search-first and reuse the native line editor', () => {
  assert.match(quickCommercial, /Name, mobile, email or address/);
  assert.match(quickCommercial, /if \(term\.length < 2\)/);
  assert.match(quickCommercial, /find_quick_quote_customers/);
  assert.match(quickCommercial, /result\.matches\.slice\(0, 10\)/);
  assert.match(quickCommercial, /resource=jobs&search=\$\{encodeURIComponent\(term\)\}&pageSize=25&total=0&commercial=invoice/);
  assert.match(quickCommercial, /item\.customerSource !== 'platform_private' && item\.stage !== 'cancelled'/);
  assert.match(quickCommercial, /\.slice\(0, 10\)/);
  assert.match(quickCommercial, /action: 'create_quick_quote_job'/);
  assert.match(quickCommercial, /'\/api\/trade-address-suggestions'/);
  assert.match(quickCommercial, /action: 'predict'/);
  assert.match(quickCommercial, /action: 'resolve'/);
  assert.match(quickCommercial, /accessibilityLabel=\{`Use address \$\{prediction\.label\}`\}/);
  assert.match(quickCommercial, /addressEntryMode: addressProvenance\.entryMode/);
  assert.match(quickCommercial, />Google Maps<\/Text>/);
  assert.doesNotMatch(quickCommercial, /showProperty|Add optional mobile or property|Mobile, optional|Search street address, optional|Suburb, optional/);
  assert.match(quickCommercial, /<FieldInput label="Mobile"/);
  assert.match(quickCommercial, /<FieldInput label="Search street address"/);
  assert.match(quickCommercial, /<FieldInput label="Suburb"/);
  assert.match(quickCommercial, /phone\.replace\(\/\\D\/g, ''\)\.length < 8/);
  assert.match(quickCommercial, /AUSTRALIAN_STATES\.has\(addressState\.trim\(\)\.toUpperCase\(\)\)/);
  assert.match(quickCommercial, /selectedCustomer\?\.phone \|\| phone/);
  assert.match(quickCommercial, /<FieldCommercialWorkspace/);
  assert.match(quickCommercial, /stage !== 'editor'/);
  assert.match(quickCommercial, /Retry work types/);
  assert.match(commercial, /kind === 'quote' \? '\/api\/trade-quotes' : '\/api\/trade-quick-invoices'/);
  assert.match(screen, /import \{ KeyboardAwareScrollView \} from '@\/components\/keyboard-aware-scroll-view'/);
  assert.match(screen, /<KeyboardAwareScrollView/);
  assert.doesNotMatch(screen, /scrollResponderScrollNativeHandleToKeyboard|automaticallyAdjustKeyboardInsets/);
});

test('server projections and document routes remain the authority for boss and team grants', () => {
  assert.match(accessRoute, /permissions = tradeFieldPermissions\(trade\)/);
  assert.match(fieldPermissions, /canManageQuotes: access\.isOwner \|\| \(access\.canViewQuotes && access\.canManageQuotes\)/);
  assert.match(fieldPermissions, /canManageInvoices: access\.isOwner \|\| \(access\.canViewInvoices && access\.canManageInvoices\)/);
  assert.match(quoteRoute, /if \(permission === "manage" && !canManageQuotes\(access\)\) throw new Error\("QUOTE_MANAGEMENT_REQUIRED"\)/);
  assert.match(invoiceRoute, /if \(manage \? !access\.canManageInvoices && !access\.isOwner : !access\.canViewInvoices && !access\.isOwner\)/);
});
