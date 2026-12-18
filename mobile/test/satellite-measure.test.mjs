import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function app(launch, changed = false) {
  const posts = [], opened = [];
  const modules = {
    './business-session': { businessSessionRevision: () => changed ? posts.length : 0 },
    './field-session': { getFieldPrincipal: async () => ({ localOwnerKey: 'field:business:person' }) },
    './api': { apiRequest: async (path, options, _, { expectedBusinessKey }) => {
      if (JSON.parse(options.body).address) assert.ok(expectedBusinessKey);
      assert.equal(path, '/api/trade-map/measure');
      assert.equal(options.method, 'POST');
      posts.push(JSON.parse(options.body));
      return { launch };
    } },
    './config': { API_BASE_URL: 'https://tlink.test' },
    'expo-web-browser': { openBrowserAsync: (url, options) => opened.push({ url, options }) },
  };
  const source = readFileSync(new URL('../src/lib/satellite-measure.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function('require', 'exports', outputText)(id => modules[id], exports);
  return { ...exports, posts, opened };
}

test('the app never passes hidden jobs, customer data or credentials in satellite links', async () => {
  const launch = 'v1.' + 'D'.repeat(16) + '.' + 'A'.repeat(65);
  const { openSatelliteMeasure, posts, opened } = app(launch);
  const job = { serviceAddress: '12 Main Street', customerName: 'Example', id: 'private-id' };
  await openSatelliteMeasure();
  await openSatelliteMeasure({ ...job, protectedJob: true }, 'firebase:team');
  await openSatelliteMeasure(job, 'firebase:team');
  await openSatelliteMeasure({ ...job, protectedJob: false }, 'field:business:person');
  assert.deepEqual(posts, [{ address: '' }, { address: '' }, { address: '' }, { address: job.serviceAddress }]);
  assert.equal(opened.length, 4);
  for (const { url, options } of opened) {
    assert.equal(url, 'https://tlink.test/direct-trade/dashboard/measure#' + launch);
    assert.equal(options.enableDefaultShareMenuItem, false);
    assert.equal(options.createTask, false);
  }
});

test('a missing or changed business cannot open a job address', async () => {
  const job = { protectedJob: false, serviceAddress: '12 Main Street' };
  for (const [key, changed] of [[undefined, false], ['firebase:team', true], ['field:other:person', false]]) {
    const { openSatelliteMeasure, opened, posts } = app('v1.' + 'D'.repeat(16) + '.' + 'A'.repeat(65), changed);
    await assert.rejects(openSatelliteMeasure(job, key), /business changed/);
    assert.deepEqual(opened, []);
    if (!key) assert.deepEqual(posts, []);
  }
});

test('malformed responses cannot start a browser session', async () => {
  for (const value of [undefined, 'https://example.test', 'v1.invalid.payload']) {
    const { openSatelliteMeasure, opened } = app(value);
    await assert.rejects(openSatelliteMeasure(), /Could not open/);
    assert.deepEqual(opened, []);
  }
});
