import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as schedule from '../src/lib/shift-schedule.ts';

const source = ts.transpileModule(readFileSync(new URL('../src/lib/shift-reminders.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const plan = { days: [1, 3, 0], start: 435, end: 1140, share: true, mileage: false };

function harness(muted = false) {
  const pending = new Map([['unrelated', {}], ['tlink.shift.start.6', {}]]);
  const notifications = {
    getAllScheduledNotificationsAsync: async () => [...pending.keys()].map(identifier => ({ identifier })),
    cancelScheduledNotificationAsync: async id => pending.delete(id),
    scheduleNotificationAsync: async request => pending.set(request.identifier, request.trigger),
    getPermissionsAsync: async () => ({ granted: true }),
    SchedulableTriggerInputTypes: { WEEKLY: 'weekly', DATE: 'date' },
  };
  const api = {};
  const deps = { '@/lib/shift-schedule': schedule, 'expo-notifications': notifications,
    '@/lib/device': { notificationsMuted: async () => muted } };
  const Monday = class extends Date {
    constructor(...args) { super(...(args.length ? args : [2027, 0, 4, 6, 30])); }
  };
  new Function('require', 'exports', 'Date', source)(key => deps[key], api, Monday);
  return { pending, update: api.updateShiftReminders };
}

test('weekly shift alerts use device time and Expo weekday numbers without changing unrelated alerts', async () => {
  const { pending, update } = harness();
  assert.equal(await update(plan), true);
  assert.equal(pending.size, 4);
  assert.deepEqual(pending.get('tlink.shift.start.1'), { type: 'weekly', weekday: 2, hour: 7, minute: 15 });
  assert.equal(pending.get('tlink.shift.start.0').weekday, 1);
  await update(null);
  assert.deepEqual([...pending.keys()], ['unrelated']);
});

test('a pause before the reminder skips this morning, and muting removes all shift reminders', async () => {
  const { pending, update } = harness();
  await update(plan, 20270104);
  const trigger = pending.get('tlink.shift.start.1');
  assert.equal(trigger.type, 'date');
  assert.equal(trigger.date.getTime(), new Date(2027, 0, 11, 7, 15).getTime());
  assert.equal(pending.get('tlink.shift.start.3').type, 'weekly');
  const muted = harness(true);
  assert.equal(await muted.update(plan), false);
  assert.deepEqual([...muted.pending.keys()], ['unrelated']);
});
