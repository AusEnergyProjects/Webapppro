import { randomUUID } from 'expo-crypto';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { AppState, DeviceEventEmitter, Platform } from 'react-native';

import { apiRequest } from '@/lib/api';
import { API_BASE_URL } from '@/lib/config';
import { clearMileageOutside, finishMileage, trackMileage } from '@/lib/shift-mileage';
import { updateShiftReminders } from '@/lib/shift-reminders';
import { scheduleError, shiftDay, shiftWindow, type ShiftSchedule } from '@/lib/shift-schedule';

const PLAN_KEY = 'tlink.shift-schedule.v1';
const TASK = 'tlink-shift-location-v1';
const KEY = 'tlink.shift-location.v1';
const PATH = '/api/trade-fleet/mobile';
const STORE = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const INTERVAL = 30_000;
export const SHIFT_CHANGED = 'tlink:shift-location-changed';
export const SHIFT_HOURS = [1, 4, 8, 12] as const;
export type ShiftHours = typeof SHIFT_HOURS[number];
export type Shift = { id: string; endsAt: number; day?: number; localOnly?: boolean; mileageId?: string };
type SavedPlan = { owner: string; plan: ShiftSchedule; skipDay?: number };
export type ScheduleStatus = { plan: ShiftSchedule; paused: boolean };
type Session = Shift & { token: string; owner: string; startedAt: number };
type RemoteShift = Shift & { vehicle: string | null; background: boolean };
type Fix = { action: 'point'; lat: number; lng: number; accuracy: number; capturedAt: number };

// Start and stop may race a permission sheet, logout or a late native event.
// Only serialise local changes. A slow network must never delay a local stop.
let generation = 0;
let transition = Promise.resolve();
function serial<T>(work: () => Promise<T>) {
  const result = transition.then(work);
  transition = result.then(() => undefined, () => undefined);
  return result;
}

function validShift(value: Shift) {
  return typeof value?.id === 'string' && value.id.length > 0 && Number.isSafeInteger(value.endsAt);
}

async function readPlan(): Promise<SavedPlan | null> {
  const stored = await SecureStore.getItemAsync(PLAN_KEY, STORE);
  if (!stored) return null;
  let value: SavedPlan;
  try { value = JSON.parse(stored); } catch { return null; }
  if (!value || typeof value.owner !== 'string' || !value.owner || scheduleError(value.plan)
    || (value.skipDay !== undefined && !Number.isInteger(value.skipDay))) return null;
  return value;
}

function savePlan(value: SavedPlan) {
  return SecureStore.setItemAsync(PLAN_KEY, JSON.stringify(value), STORE);
}

async function readSession(): Promise<Session | null> {
  const stored = await SecureStore.getItemAsync(KEY, STORE);
  if (!stored) return null;
  let value: Session;
  try { value = JSON.parse(stored); } catch { return null; }
  return validShift(value) && typeof value.owner === 'string' && value.owner
    && typeof value.token === 'string' && Number.isSafeInteger(value.startedAt)
    && (value.localOnly ? value.day && value.mileageId === value.id && value.token === '' : value.token)
    && (value.day === undefined || Number.isSafeInteger(value.day))
    && value.endsAt > value.startedAt && value.endsAt - value.startedAt <= 12 * 3_600_000
    ? value : null;
}

async function send(session: Session, payload: Fix | { action: 'stop' }) {
  if (session.localOnly) return 'sent';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    // No Firebase, field token, business headers, cookies, SQLite or offline queue.
    const response = await fetch(API_BASE_URL + PATH + '/fix', {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, id: session.id }),
    });
    if ([401, 403, 409, 410].includes(response.status)) return 'ended';
    if (response.ok && (await response.json())?.ok === true) return 'sent';
  } catch { /* Never retain a fix for retry. The next native update will be fresh. */ }
  finally { clearTimeout(timeout); }
  return 'missed';
}

async function unregister() {
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
}

function publicShift({ id, endsAt, day, localOnly, mileageId }: Session): Shift {
  return day ? { id, endsAt, day, localOnly, mileageId } : { id, endsAt };
}

async function withinShift(session: Session) {
  const now = Date.now();
  if (session.endsAt <= now || now < session.startedAt) return false;
  if (!session.day) return true;
  const saved = await readPlan();
  const window = saved && shiftWindow(saved.plan, now);
  return saved?.owner === session.owner && saved.skipDay === session.day && window?.day === session.day
    && window.endsAt === session.endsAt && saved.plan.share === !session.localOnly
    && saved.plan.mileage === Boolean(session.mileageId);
}

function mileageProblem() {
  DeviceEventEmitter.emit(SHIFT_CHANGED, { result: 'mileage-error' });
}

async function clearLocal(session: Session | null, reason?: 'stop') {
  try {
    // A manual shift can run across the start of scheduled hours. Record a stop
    // before dropping its session so foreground refresh cannot start a new one.
    const now = Date.now();
    if (reason === 'stop' && session && !session.day && session.endsAt > now) {
      const saved = await readPlan();
      if (saved?.owner === session.owner) {
        const window = shiftWindow(saved.plan, now);
        if (window && saved.skipDay !== window.day) await savePlan({ ...saved, skipDay: window.day });
      }
    }
    await SecureStore.deleteItemAsync(KEY, STORE);
  } finally {
    await unregister();
  }
  DeviceEventEmitter.emit(SHIFT_CHANGED);
  if (session?.mileageId) await finishMileage(session.owner, session.mileageId).catch(mileageProblem);
}

function stopLocalSession(keepOwner?: string, onlyId?: string) {
  return serial(async () => {
    const current = await readSession().catch(async error => {
      // Even locked storage must not leave native location updates running.
      await unregister();
      throw error;
    });
    if (onlyId && current && current.id !== onlyId) return null;
    if (current && current.owner === keepOwner && current.endsAt > Date.now()) return null;
    if (current) await clearLocal(current, 'stop');
    else await unregister();
    return current;
  });
}

async function endSession(keepOwner?: string, onlyId?: string) {
  const stopped = await stopLocalSession(keepOwner, onlyId);
  return stopped && stopped.endsAt > Date.now() ? send(stopped, { action: 'stop' }) : null;
}

export async function stopShiftOutside(keepOwner?: string) {
  if (Platform.OS === 'web') return;
  generation++;
  const stop = endSession(keepOwner);
  const cleanup = serial(async () => {
    const saved = await readPlan();
    if (saved && saved.owner !== keepOwner) {
      await SecureStore.deleteItemAsync(PLAN_KEY, STORE);
      await updateShiftReminders(null).catch(reminderProblem);
    }
    await clearMileageOutside(keepOwner);
  });
  await Promise.all([stop, cleanup]);
}

// Another wake-up path when the OS delays fixes, e.g. while stationary.
export function expireShift() {
  return serial(async () => {
    const current = await readSession();
    if (current && !await withinShift(current)) await clearLocal(current);
  });
}

export async function stopShift(owner: string | null, id: string) {
  generation++;
  const result = await endSession(undefined, id);
  // The locked workspace may end this device's shift using its narrow token.
  // Never try a business request until an approved owner is available.
  if (owner === null) return result === 'sent' ? 'confirmed' : result === null ? 'changed' : 'device-only';
  if (result !== 'sent' && result !== 'ended') {
    const response = await apiRequest<{ ok: boolean }>(PATH,
      { method: 'POST', body: JSON.stringify({ action: 'stop', id }) }, undefined, { expectedBusinessKey: owner });
    if (!response.ok) throw new Error('The business map did not confirm the stop. Try again.');
  }
  return 'confirmed';
}

export async function getShiftStatus(owner: string) {
  const result = await apiRequest<{ ok: boolean; business: string; mine: RemoteShift | null }>(
    PATH, {}, undefined, { expectedBusinessKey: owner });
  if (!result.ok || typeof result.business !== 'string' || !result.business.trim()
    || (result.mine !== null && !validShift(result.mine))) {
    throw new Error('Could not check sharing for this business. Try again.');
  }
  return result;
}

async function hasShiftPermission() {
  if (!(await Location.getForegroundPermissionsAsync()).granted) return false;
  return Platform.OS === 'ios' ? (await Location.getBackgroundPermissionsAsync()).granted
    : (await Notifications.getPermissionsAsync()).granted;
}

// On launch or resume, never silently restart a service the user or OS stopped.
export async function localShift(owner: string | null): Promise<Shift | null> {
  const session = await serial(readSession);
  if (!session) return null;
  if ((owner !== null && session.owner !== owner) || !await serial(() => withinShift(session))
    || !await Location.hasStartedLocationUpdatesAsync(TASK) || !await hasShiftPermission()) {
    await endSession(undefined, session.id);
    return null;
  }
  return publicShift(session);
}

export class ShiftPermissionError extends Error {}

async function requestShiftPermission() {
  if (!await Location.hasServicesEnabledAsync()) throw new ShiftPermissionError('Turn on Location Services on your phone to start the shift.');
  if (!(await Location.requestForegroundPermissionsAsync()).granted) {
    throw new ShiftPermissionError('Allow location access while using TLink, then try again.');
  }
  if (Platform.OS === 'ios') {
    if (!(await Location.requestBackgroundPermissionsAsync()).granted) {
      throw new ShiftPermissionError('Set TLink location access to Always in Settings to continue your shift with the screen locked.');
    }
  } else if (!(await Notifications.getPermissionsAsync()).granted && !(await Notifications.requestPermissionsAsync()).granted) {
    throw new ShiftPermissionError('Allow notifications so you can see when TLink is using your location.');
  }
}

function reminderProblem() {
  DeviceEventEmitter.emit(SHIFT_CHANGED, { result: 'reminder-error' });
}

export function refreshShiftReminders() {
  return serial(async () => {
    const saved = await readPlan();
    await updateShiftReminders(saved?.plan ?? null, saved?.skipDay);
  });
}

export async function scheduleStatus(owner: string): Promise<ScheduleStatus | null> {
  return serial(async () => {
    const saved = await readPlan();
    if (saved?.owner !== owner) return null;
    // Restore the weekly reminder after a one-day pause before start time.
    if (saved.skipDay && saved.skipDay < shiftDay(Date.now())) {
      delete saved.skipDay;
      await savePlan(saved);
      await updateShiftReminders(saved.plan).catch(reminderProblem);
    }
    return { plan: saved.plan, paused: saved.skipDay === shiftDay(Date.now()) };
  });
}

export async function setShiftSchedule(owner: string, plan: ShiftSchedule | null, pauseToday = false) {
  const revision = ++generation;
  if (plan) {
    const error = scheduleError(plan);
    if (error) throw new Error(error);
    if (!pauseToday) {
      await requestShiftPermission();
      if (Platform.OS === 'ios' && !(await Notifications.getPermissionsAsync()).granted) {
        await Notifications.requestPermissionsAsync();
      }
    }
  }
  return serial(async () => {
    if (revision !== generation || AppState.currentState !== 'active') {
      throw new Error('Keep this business open in TLink while you change your schedule.');
    }
    if (await readSession()) throw new Error('Stop this shift first, then change your schedule.');
    const saved = await readPlan();
    if (saved && saved.owner !== owner) throw new Error('Open the correct business and try again.');
    const skipDay = pauseToday ? shiftDay(Date.now()) : undefined;
    if (plan) await savePlan({ owner, plan, skipDay });
    else await SecureStore.deleteItemAsync(PLAN_KEY, STORE);
    return updateShiftReminders(plan, skipDay).catch(() => false);
  });
}

export async function startScheduledShift(owner: string): Promise<Shift | null> {
  const revision = generation;
  const pending = await serial(async () => {
    if (AppState.currentState !== 'active' || await readSession()) return null;
    const saved = await readPlan();
    if (!saved || saved.owner !== owner) return null;
    const window = shiftWindow(saved.plan, Date.now());
    if (!window || saved.skipDay === window.day) return null;
    return { ...window, plan: saved.plan };
  });
  if (!pending || revision !== generation) return null;
  if (!await hasShiftPermission() || !await Location.hasServicesEnabledAsync()) {
    throw new ShiftPermissionError('Scheduled shift has not started. Check location and notification permissions in Settings.');
  }
  if (revision !== generation) return null;
  return beginShift(owner, pending, ++generation);
}

export function startShift(owner: string, hours: ShiftHours): Promise<Shift> {
  return beginShift(owner, hours, ++generation);
}

async function beginShift(owner: string, request: ShiftHours | { day: number; endsAt: number; plan: ShiftSchedule }, revision: number): Promise<Shift> {
  const checkVisible = () => {
    if (revision !== generation || AppState.currentState !== 'active') {
      throw new Error('Keep this business open in TLink while you start sharing.');
    }
  };
  checkVisible();
  if (typeof request === 'number') await requestShiftPermission();
  checkVisible();
  const startedAt = Date.now();
  const scheduled = typeof request !== 'number';
  const mileageId = scheduled && request.plan.mileage ? randomUUID() : undefined;
  let session: Session;
  if (scheduled && !request.plan.share) {
    if (!mileageId) throw new Error('Select mileage or manager sharing for this shift.');
    session = { id: mileageId, token: '', localOnly: true, endsAt: request.endsAt, owner, startedAt, day: request.day, mileageId };
  } else {
    const timing = scheduled ? { endsAt: request.endsAt } : { hours: request };
    const response = await apiRequest<Shift & { token: string; ok: boolean }>(PATH, {
      method: 'POST', body: JSON.stringify({ action: 'start', consent: true, ...timing }),
    }, undefined, { expectedBusinessKey: owner });
    if (!response.ok || !validShift(response) || typeof response.token !== 'string' || !response.token) {
      throw new Error('Could not verify the shift. Check the time on your phone and try again.');
    }
    const endsAt = Math.min(response.endsAt, scheduled ? request.endsAt : startedAt + request * 3_600_000);
    session = { id: response.id, endsAt, token: response.token, owner, startedAt,
      ...(scheduled ? { day: request.day, mileageId } : {}) };
  }
  const { id, endsAt } = session;
  try {
    await serial(async () => {
      checkVisible();
      if (endsAt <= Date.now()) throw new Error('That shift already ended. Check the time on your phone.');
      if (await readSession()) throw new Error('Stop the current shift before starting another.');
      try {
        if (scheduled) {
          const saved = await readPlan();
          if (!saved || saved.owner !== owner || saved.skipDay === request.day
            || shiftWindow(saved.plan, Date.now())?.endsAt !== endsAt || request.day !== shiftDay(Date.now())
            || saved.plan.share !== request.plan.share || saved.plan.mileage !== request.plan.mileage) {
            throw new Error('The schedule changed. Check your days and times before starting.');
          }
          // Claim this day before starting. A Stop, revocation, crash or interrupted
          // native service must not silently restart when the app reopens.
          await savePlan({ ...saved, skipDay: request.day });
        }
        await SecureStore.setItemAsync(KEY, JSON.stringify(session), STORE);
        checkVisible();
        await Location.startLocationUpdatesAsync(TASK, {
          accuracy: Location.Accuracy.High,
          distanceInterval: 0,
          timeInterval: INTERVAL,
          pausesUpdatesAutomatically: false,
          showsBackgroundLocationIndicator: true,
          ...(Platform.OS === 'android' ? { foregroundService: {
            notificationTitle: session.localOnly ? 'TLink is recording mileage' : 'TLink is sharing your location',
            notificationBody: session.localOnly ? 'Open TLink to stop recording.' : 'Open TLink to stop sharing with your managers.',
            notificationColor: '#54e3b2',
            killServiceOnDestroy: true,
          } } : {}),
        });
        if (revision !== generation) throw new Error('Your business changed. Sharing stopped.');
        if (!await withinShift(session)) throw new Error('The shift ended. Check your phone’s date and time.');
      } catch (error) {
        await clearLocal(session);
        throw error;
      }
    });
  } catch (error) {
    await send(session, { action: 'stop' });
    throw error;
  }
  // Android can initially deliver a cached position from before consent.
  // Get a fresh fix while visible, without blocking the Stop control.
  if (AppState.currentState === 'active') {
    void Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
      .then(location => report([location], false, id), () => undefined);
  }
  return publicShift(session);
}

function newestFix(locations: Location.LocationObject[], since: number, now: number) {
  let latest: Fix | null = null;
  for (const location of locations) {
    const capturedAt = Math.trunc(location?.timestamp);
    if (!Number.isSafeInteger(capturedAt) || capturedAt < since || now - capturedAt > 60_000
      || capturedAt > now || (latest && capturedAt <= latest.capturedAt) || !location.coords) continue;
    const { latitude: lat, longitude: lng, accuracy } = location.coords;
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180
      || accuracy == null || !Number.isFinite(accuracy) || accuracy <= 0) continue;
    latest = { action: 'point', lat, lng, accuracy, capturedAt };
  }
  return latest;
}

// A native callback supplies the first fix as well as subsequent updates. Keep
// only a timestamp in memory to limit faster iOS callbacks while moving.
let lastAttempt: { id: string; at: number } | undefined;
async function report(locations: Location.LocationObject[] | undefined, error: boolean, expectedId?: string) {
  const session = await serial(async () => {
    const current = await readSession();
    if (expectedId && current?.id !== expectedId) return null;
    if (!current || !await withinShift(current)) {
      await clearLocal(current);
      return null;
    }
    // A queued fix can outlive unregistration if locked storage retained the token.
    if (!await Location.hasStartedLocationUpdatesAsync(TASK)) return null;
    if (!error && current.mileageId && Array.isArray(locations)) {
      await trackMileage(current.owner, current.mileageId, current.startedAt, current.endsAt, locations).catch(mileageProblem);
    }
    return current;
  });
  if (!session) return;
  if (error) {
    if (!await hasShiftPermission()) await endSession(undefined, session.id);
    return;
  }
  if (session.localOnly || !Array.isArray(locations)) return;
  const now = Date.now();
  if (now >= session.endsAt || (lastAttempt?.id === session.id && now - lastAttempt.at < INTERVAL - 1_000)) return;
  const fix = newestFix(locations, session.startedAt, now);
  if (!fix) return;
  lastAttempt = { id: session.id, at: now };
  const result = await send(session, fix);
  if (result === 'ended') {
    await stopLocalSession(undefined, session.id);
  } else {
    DeviceEventEmitter.emit(SHIFT_CHANGED, { id: session.id, result });
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  await report(data?.locations, Boolean(error));
});
