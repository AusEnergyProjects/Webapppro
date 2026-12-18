import test from 'node:test';
import * as jsx from 'react/jsx-runtime';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { GEMS_CATEGORIES, searchGemsProducts } from '../src/lib/gems-products.ts';

function nativeModule(path, dependencies, fetch) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const exports = {};
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  new Function('require', 'exports', 'fetch', outputText)(id => {
    assert.ok(id in dependencies, id);
    return dependencies[id];
  }, exports, fetch);
  return exports;
}

function platformRequest(platform, fetch, origin = 'https://tlink.test') {
  const config = nativeModule('../src/lib/config.ts', {
    'expo-application': { nativeApplicationVersion: '1.3.4' }, 'expo-constants': { default: {} },
    'react-native': { Platform: { OS: platform, select: options => options[platform] } },
  });
  return nativeModule('../src/lib/api.ts', {
    'expo-crypto': {}, 'expo/fetch': {},
    '@/lib/config': { ...config, API_BASE_URL: origin },
    '@/lib/device': { getDeviceId: async () => 'gems-test-' + platform },
    '@/lib/auth': {}, '@/lib/field-session': {}, '@/lib/business-session': {},
  }, fetch).publicApiRequest;
}

function fixture(path, count = 1) {
  const params = new URL(path, 'https://tlink.test').searchParams;
  const productKind = params.get('productKind');
  const installationDate = params.get('installationDate');
  const registryCode = 'gems-products';
  const snapshotId = 'gems-current';
  return {
    ok: true, productKind, installationDate, matchCount: count,
    registry: { registryCode, snapshotId, status: 'current', lastCheckedAt: '2026-12-18T00:34:20Z' },
    products: Array.from({ length: Math.min(count, 25) }, (_, index) => ({
      id: String(index), productKind, snapshotId, registryCode,
      brand: 'Sample', model: 'M26+' + index, registrationNumber: 'TEST-' + index,
      eligibleFrom: '2025-01-10', eligibleTo: '2035-12-31', approvalStatus: 'approved',
      attributes: index === 0 ? { gemsAustralianMarketBasis: 'registration' } : {},
    })),
  };
}

for (const platform of ['ios', 'android']) {
  test(platform + ' public search covers all 11 GEMS categories for the Sydney date', t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-17T13:01:00Z') });
    const categories = new Set(GEMS_CATEGORIES.map(item => item.value));
    assert.equal(categories.size, 11);
    const request = platformRequest(platform, async (url, init) => {
      const { origin, pathname, searchParams } = new URL(url);
      assert.equal(origin + pathname, 'https://tlink.test/api/creditex/official-products');
      assert.equal(init.headers.get('x-aea-platform'), platform);
      assert.equal(init.headers.get('authorization'), null);
      assert.equal(init.headers.get('x-tlink-business'), null);
      assert.equal(init.credentials, 'omit');
      assert.equal(searchParams.get('installationDate'), '2026-12-18');
      assert.equal(searchParams.get('limit'), '25');
      assert.equal(searchParams.get('q'), 'M 26+&');
      assert.ok(categories.delete(searchParams.get('productKind')));
      return Response.json(fixture(url, 987));
    });
    return Promise.all(GEMS_CATEGORIES.map(async ({ value }) => {
      const result = await searchGemsProducts(value, '  M 26+& ', new AbortController().signal, request);
      assert.equal(result.matchCount, 987);
      assert.equal(result.products.length, 25);
      assert.equal(result.products[0].market, 'Australian registration');
      assert.equal(result.products[1].market, 'Listed for Australia');
      assert.equal(result.stale, false);
    })).then(() => assert.equal(categories.size, 0));
  });
}

test('empty results retain register freshness and Australian check date', async () => {
  const empty = await searchGemsProducts('chiller', 'unknown', new AbortController().signal, async path => {
    const response = fixture(path, 0);
    response.registry.status = 'stale';
    response.registry.lastCheckedAt = '2026-12-15T13:01:00Z';
    return response;
  });
  assert.deepEqual(empty.products, []);
  assert.equal(empty.matchCount, 0);
  assert.equal(empty.stale, true);
  assert.equal(empty.lastChecked, '2026-12-16');
});

test('invalid requests and mismatched, partial or ineligible results never display as matches', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T00:00:00Z') });
  const signal = new AbortController().signal;
  const never = () => assert.fail('Unexpected fetch');
  await assert.rejects(searchGemsProducts('constructor', '', signal, never), /verify/);
  await assert.rejects(searchGemsProducts('chiller', 'a'.repeat(121), signal, never), /verify/);
  for (const change of [
    data => { data.installationDate = '2026-12-17'; },
    data => { data.registry.status = 'unavailable'; },
    data => { data.matchCount = 2; },
    data => { data.products[0].snapshotId = 'old'; },
    data => { data.products[0].productKind = 'television'; },
    data => { data.products[0].approvalStatus = 'cancelled'; },
    data => { data.products[0].eligibleFrom = '2026-12-19'; },
    data => { data.products[0].eligibleTo = '2026-12-17'; },
    data => { data.products[0].eligibleTo = '2027-02-30'; },
  ]) {
    await assert.rejects(searchGemsProducts('chiller', '', signal, async path => {
      const data = fixture(path);
      change(data);
      return data;
    }), /verify/);
  }
});

test('an outage, timeout or abandoned query never becomes an empty success', async t => {
  const controller = new AbortController();
  const search = fetch => searchGemsProducts('chiller', '', controller.signal, platformRequest('ios', fetch));
  await assert.rejects(search(async () => Response.json({ error: 'Offline' }, { status: 503 })), { status: 503 });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = async (_url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  const timeout = search(pending);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(20000);
  await assert.rejects(timeout, { code: 'NETWORK_TIMEOUT' });
  const cancelled = search(pending);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
});

test('Schedule opens the product picker, clears an unrelated query, opens the calculator and closes', async () => {
  const states = new Map();
  let state;
  let cursor = 0;
  function render(element) {
    cursor = 0;
    if (!states.has(element)) states.set(element, []);
    state = states.get(element);
    return element.type(element.props);
  }
  const react = {
    useEffect() {},
    useState(initial) {
      const values = state;
      const i = cursor++;
      if (!(i in values)) values[i] = initial;
      return [values[i], value => { values[i] = typeof value === 'function' ? value(values[i]) : value; }];
    },
  };
  function child(element, type) {
    const found = element.props.children.find(node => node?.type === type);
    assert.ok(found, 'Missing ' + type);
    return found;
  }
  const shared = {
    'react/jsx-runtime': jsx,
    '@expo/vector-icons/MaterialCommunityIcons': { default: 'Icon' },
    '@/lib/theme': { colours: {}, radius: {}, spacing: {} },
  };
  let opened;
  const search = nativeModule('../src/components/gems-products.tsx', {
    ...shared, react,
    'react-native': {
      StyleSheet: { create: values => values }, Modal: 'Modal', Pressable: 'Pressable', TextInput: 'TextInput',
      Text: 'Text', View: 'View', Linking: { openURL: url => { opened = url; } },
    },
    '@/lib/config': { API_BASE_URL: 'https://tlink.test' }, '@/lib/api': {},
    '@/lib/gems-products': { GEMS_CATEGORIES, searchGemsProducts },
    '@/components/keyboard-aware-scroll-view': { KeyboardAwareScrollView: 'Scroll' },
    '@/components/field-button': { FieldButton: 'FieldButton' }, '@/components/screen': { Screen: 'Screen' },
    '@/components/field-select': { FieldSelect: 'FieldSelect' },
  });
  const access = { status: 'approved' };
  const { default: FieldTabs } = nativeModule('../src/app/(tabs)/_layout.tsx', {
    ...shared, '@/components/gems-products': search,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'expo-router': { Tabs: Object.assign(() => {}, { Screen: 'Tab' }), Redirect: 'Redirect' },
    '@/providers/app-provider': { useApp: () => ({ access, sync: {} }) },
  });
  const schedule = FieldTabs().props.children.find(node => node.props.name === 'work');
  const button = schedule.props.options.headerRight();
  child(render(button), 'Pressable').props.onPress();
  const modal = child(render(button), 'Modal');
  const picker = modal.props.children;
  const controls = () => child(render(picker), 'Scroll');
  child(controls(), 'TextInput').props.onChangeText('AGW0503');
  assert.equal(child(controls(), 'TextInput').props.value, 'AGW0503');
  for (const { value } of GEMS_CATEGORIES.slice(1)) {
    child(controls(), 'FieldSelect').props.onChange(value);
    const category = controls();
    assert.equal(child(category, 'FieldSelect').props.value, value);
    assert.equal(child(category, 'TextInput').props.value, '');
  }
  await child(controls(), 'Pressable').props.onPress();
  assert.equal(opened, 'https://tlink.test/calculator');
  child(child(render(picker), 'View'), 'FieldButton').props.onPress();
  assert.equal(render(button).props.children[1], null);
  child(render(button), 'Pressable').props.onPress();
  modal.props.onRequestClose();
  assert.equal(render(button).props.children[1], null);
  access.status = 'revoked';
  assert.equal(FieldTabs().type, 'Redirect');
});
