import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { AppState, DeviceEventEmitter, Platform } from 'react-native';

import { apiRequest } from '@/lib/api';
import { API_BASE_URL } from '@/lib/config';

const TASK = 'tlink-shift-location-v1';
const KEY = 'tlink.shift-location.v1';
const PATH = '/api/trade-fleet/mobile';
const STORE = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const INTERVAL = 30_000;
export const SHIFT_CHANGED = 'tlink:shift-location-changed';
export const SHIFT_HOURS = [1, 4, 8, 12] as const;
export type ShiftHours = typeof SHIFT_HOURS[number];
export type Shift = { id: string; endsAt: number };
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

async function readSession(): Promise<Session | null> {
  const stored = await SecureStore.getItemAsync(KEY, STORE);
  if (!stored) return null;
  let value: Session;
  try { value = JSON.parse(stored); } catch { return null; }
  return validShift(value) && typeof value.owner === 'string' && value.owner
    && typeof value.token === 'string' && value.token && Number.isSafeInteger(value.startedAt)
    && value.endsAt > value.startedAt && value.endsAt - value.startedAt <= 12 * 3_600_000
    ? value : null;
}

async function send(session: Session, payload: Fix | { action: 'stop' }) {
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

async function clearLocal() {
  try {
    await SecureStore.deleteItemAsync(KEY, STORE);
  } finally {
    await unregister();
  }
  DeviceEventEmitter.emit(SHIFT_CHANGED);
}

async function endSession(keepOwner?: string, onlyId?: string) {
  const stopped = await serial(async () => {
    const current = await readSession();
    if (onlyId && current && current.id !== onlyId) return null;
    if (current && current.owner === keepOwner && current.endsAt > Date.now()) return null;
    if (current) await clearLocal();
    else await unregister();
    return current;
  });
  return stopped && stopped.endsAt > Date.now() ? send(stopped, { action: 'stop' }) : null;
}

export async function stopShiftOutside(keepOwner?: string) {
  if (Platform.OS === 'web') return;
  generation++;
  await endSession(keepOwner);
}

// Another wake-up path when the OS delays fixes, e.g. while stationary.
export function expireShift() {
  return serial(async () => {
    const current = await readSession();
    if (current && current.endsAt <= Date.now()) await clearLocal();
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
  if ((owner !== null && session.owner !== owner) || session.endsAt <= Date.now()
    || !await Location.hasStartedLocationUpdatesAsync(TASK) || !await hasShiftPermission()) {
    await endSession(undefined, session.id);
    return null;
  }
  return { id: session.id, endsAt: session.endsAt };
}

export class ShiftPermissionError extends Error {}

async function requestShiftPermission() {
  if (!await Location.hasServicesEnabledAsync()) throw new ShiftPermissionError('Turn on Location Services to share your shift.');
  if (!(await Location.requestForegroundPermissionsAsync()).granted) {
    throw new ShiftPermissionError('Allow location access while using TLink, then try again.');
  }
  if (Platform.OS === 'ios') {
    if (!(await Location.requestBackgroundPermissionsAsync()).granted) {
      throw new ShiftPermissionError('Set TLink location access to Always in Settings to share with the screen locked.');
    }
  } else if (!(await Notifications.getPermissionsAsync()).granted && !(await Notifications.requestPermissionsAsync()).granted) {
    throw new ShiftPermissionError('Allow notifications so you can see when TLink is sharing your location.');
  }
}

export async function startShift(owner: string, hours: ShiftHours): Promise<Shift> {
  const revision = ++generation;
  const checkVisible = () => {
    if (revision !== generation || AppState.currentState !== 'active') {
      throw new Error('Keep this business open in TLink while you start sharing.');
    }
  };
  checkVisible();
  await requestShiftPermission();
  checkVisible();
  const startedAt = Date.now();
  const response = await apiRequest<Shift & { token: string; ok: boolean }>(PATH, {
    method: 'POST', body: JSON.stringify({ action: 'start', consent: true, hours }),
  }, undefined, { expectedBusinessKey: owner });
  if (!response.ok || !validShift(response) || typeof response.token !== 'string' || !response.token) {
    throw new Error('Could not verify the shift. Check the time on your phone and try again.');
  }
  const { id, token } = response;
  const endsAt = Math.min(response.endsAt, startedAt + hours * 3_600_000);
  const session = { id, endsAt, token, owner, startedAt };
  try {
    await serial(async () => {
      checkVisible();
      if (endsAt <= Date.now()) throw new Error('That shift already ended. Check the time on your phone.');
      if (await readSession()) throw new Error('Stop the current shift before starting another.');
      try {
        await SecureStore.setItemAsync(KEY, JSON.stringify(session), STORE);
        checkVisible();
        await Location.startLocationUpdatesAsync(TASK, {
          accuracy: Location.Accuracy.High,
          distanceInterval: 0,
          timeInterval: INTERVAL,
          pausesUpdatesAutomatically: false,
          showsBackgroundLocationIndicator: true,
          ...(Platform.OS === 'android' ? { foregroundService: {
            notificationTitle: 'TLink is sharing your location',
            notificationBody: 'Open TLink to stop sharing with your managers.',
            notificationColor: '#54e3b2',
            killServiceOnDestroy: true,
          } } : {}),
        });
        if (revision !== generation) throw new Error('Your business changed. Sharing stopped.');
      } catch (error) {
        await clearLocal();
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
  return { id, endsAt };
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
    if (!current || current.endsAt <= Date.now()) {
      await clearLocal();
      return null;
    }
    return current;
  });
  if (!session) return;
  if (error) {
    if (!await hasShiftPermission()) await endSession(undefined, session.id);
    return;
  }
  if (!Array.isArray(locations)) return;
  const now = Date.now();
  if (now >= session.endsAt || (lastAttempt?.id === session.id && now - lastAttempt.at < INTERVAL - 1_000)) return;
  const fix = newestFix(locations, session.startedAt, now);
  if (!fix) return;
  lastAttempt = { id: session.id, at: now };
  const result = await send(session, fix);
  if (result === 'ended') {
    await serial(async () => {
      if ((await readSession())?.id === session.id) await clearLocal();
    });
  } else {
    DeviceEventEmitter.emit(SHIFT_CHANGED, { id: session.id, result });
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  await report(data?.locations, Boolean(error));
});
