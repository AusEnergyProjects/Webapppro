import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import withOptimisation from '../plugins/with-android-release-optimisation.js';

const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo;

async function apply(name, modResults) {
  const config = withOptimisation({ name: app.name, slug: app.slug });
  return (await config.mods.android[name]({ ...config, modRequest: {}, modResults })).modResults;
}

test('release prebuild enables R8 once and retains unrelated Gradle properties', async () => {
  assert.ok(app.plugins.includes('./plugins/with-android-release-optimisation'));
  const unrelated = { type: 'property', key: 'expo.sqlite.useSQLCipher', value: 'true' };
  const key = 'android.enableMinifyInReleaseBuilds';
  for (const input of [[unrelated], [unrelated, { type: 'property', key, value: 'false' }]]) {
    const first = await apply('gradleProperties', input);
    const second = await apply('gradleProperties', first);
    assert.deepEqual(second, [unrelated, { type: 'property', key, value: 'true' }]);
  }
});

test('release rules allow optimisation without removing app keep rules on repeated prebuilds', async () => {
  const contents = 'proguardFiles getDefaultProguardFile("proguard-android.txt"), "proguard-rules.pro"';
  const first = await apply('appBuildGradle', { language: 'groovy', contents });
  const second = await apply('appBuildGradle', first);
  assert.equal(second.contents, 'proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "../../plugins/android-release.pro", "proguard-rules.pro"');
  await assert.rejects(apply('appBuildGradle', { contents: 'unexpected release template' }), /Android release rules/);
});

test('optimised releases preserve Expo error codes and the manifest-loaded background worker', () => {
  const rules = readFileSync(new URL('../plugins/android-release.pro', import.meta.url), 'utf8');
  assert.match(rules, /^-keep class expo\.modules\.\*\* extends expo\.modules\.kotlin\.exception\.CodedException$/m);
  assert.match(rules, /-keep class expo\.modules\.adapters\.react\.apploader\.RNHeadlessAppLoader\s*\{\s*public <init>\(\);\s*\}/);
});

test('release builds retain Expo reflection and nested descriptors for the location service options', () => {
  const rules = readFileSync(new URL('../plugins/android-release.pro', import.meta.url), 'utf8');
  assert.match(rules, /^-keep @interface expo\.modules\.kotlin\.records\.Field \{ \*; \}$/m);
  assert.match(rules, /^-keep @interface expo\.modules\.kotlin\.records\.Required \{ \*; \}$/m);
  assert.match(rules, /^-keep class expo\.modules\.kotlin\.records\.ReflectionRecordConversionStrategy\*\* \{ \*; \}$/m);
});
