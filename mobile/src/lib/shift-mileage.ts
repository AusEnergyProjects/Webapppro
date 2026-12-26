import type { LocationObject } from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { DeviceEventEmitter } from 'react-native';

import { localWorkDate } from '@/lib/schedule';

const KEY = 'tlink.shift-mileage.v1';
const STORE = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
export const MILEAGE_READY = 'tlink:mileage-ready';
const ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

type Trip = { id: string; date: string; metres: number };
type ActiveTrip = Trip & { endsAt: number; lastAt: number };
type Ledger = { owner: string; startedAt: number; active: ActiveTrip | null; ready: Trip[] };
type Point = { latitude: number; longitude: number; accuracy: number; at: number };

// Keep a single GPS fix in memory. A restart deliberately leaves a gap rather than
// drawing a straight line through a journey we could not observe.
let previous: { owner: string; id: string; point: Point; seenAt: number } | undefined;
let pending = Promise.resolve();

function serial<T>(work: () => Promise<T>) {
  const result = pending.then(work);
  pending = result.then(() => undefined, () => undefined);
  return result;
}

function validTrip(trip: Trip) {
  return ID.test(trip?.id) && /^\d{4}-\d{2}-\d{2}$/.test(trip.date) &&
    Number.isFinite(trip.metres) && trip.metres >= 0;
}

async function read() {
  let data: Ledger;
  try {
    const raw = await SecureStore.getItemAsync(KEY, STORE);
    if (!raw) return null;
    data = JSON.parse(raw);
  } catch {
    throw new Error('Could not open your saved mileage. Unlock this phone and try again.');
  }
  if (!data || typeof data.owner !== 'string' || !data.owner || !Number.isSafeInteger(data.startedAt) ||
      !Array.isArray(data.ready) || !data.ready.every(validTrip) ||
      (data.active !== null && (!validTrip(data.active) || !Number.isSafeInteger(data.active.lastAt) ||
        !Number.isSafeInteger(data.active.endsAt) || data.active.endsAt <= data.startedAt))) {
    throw new Error('Could not read your saved mileage. Check this shift in Expenses & mileage.');
  }
  return data;
}

async function write(data: Ledger) {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(data), STORE);
  } catch {
    throw new Error('Could not save your mileage. Check phone storage and review the trip in Expenses & mileage.');
  }
}

function complete(data: Ledger) {
  if (!data.active) return;
  const { id, date, metres } = data.active;
  if (metres > 0) data.ready.push({ id, date, metres });
  data.active = null;
  previous = undefined;
}

function distance(a: Point, b: Point) {
  const radians = Math.PI / 180;
  const h = Math.sin((b.latitude - a.latitude) * radians / 2) ** 2 +
    Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) *
    Math.sin((b.longitude - a.longitude) * radians / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

// The background task can run while the SQLCipher key is locked. Only a distance
// and the shift metadata go to device-only secure storage, never the route.
export function trackMileage(owner: string, sessionId: string, startedAt: number, endsAt: number,
  locations: readonly LocationObject[]): Promise<void> {
  return serial(async () => {
    const now = Date.now();
    if (!owner || !ID.test(sessionId) || !Number.isSafeInteger(startedAt) || !Number.isSafeInteger(endsAt)
        || now < startedAt || now >= endsAt || !locations.length) return;
    const data: Ledger = await read() ?? { owner, startedAt: 0, active: null, ready: [] };
    if (data.owner !== owner) throw new Error('Your business changed. Reopen TLink before tracking mileage.');
    let changed = false;
    if (data.active?.id !== sessionId) {
      // A late callback must never reopen a stopped shift, even after import.
      if (startedAt <= data.startedAt || (data.active && startedAt < data.active.endsAt)) return;
      complete(data);
      data.startedAt = startedAt;
      data.active = { id: sessionId, date: localWorkDate(new Date(startedAt)), metres: 0, endsAt, lastAt: startedAt - 1 };
      changed = true;
    }
    const trip = data.active;
    if (data.startedAt !== startedAt || trip.endsAt !== endsAt) return;
    const last = previous?.owner === owner && previous.id === sessionId ? previous : undefined;
    let point = last?.point;
    let seenAt = last?.seenAt ?? trip.lastAt;
    for (const location of locations) {
      const at = Math.trunc(location?.timestamp);
      if (!Number.isSafeInteger(at) || at <= seenAt || at > now || now - at > 60_000 || !location.coords) continue;
      const { latitude, longitude, accuracy } = location.coords;
      if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude)
          || Math.abs(longitude) > 180 || !Number.isFinite(accuracy) || accuracy === null || accuracy <= 0 || accuracy > 35) continue;
      // Jitter should not move the distance anchor or allow an older fix to count.
      seenAt = at;
      const next = { at, latitude, longitude, accuracy };
      if (point && at - point.at <= 120_000) {
        const metres = distance(point, next);
        // Ignore movement inside the combined error circles and implausible road speeds.
        if (metres < Math.max(15, point.accuracy + accuracy) || metres > (at - point.at) * 0.05) continue;
        trip.metres += metres;
      }
      trip.lastAt = at;
      point = next;
      changed = true;
    }
    if (changed) await write(data);
    if (point) previous = { owner, id: sessionId, point, seenAt };
  });
}

export function finishMileage(owner: string, sessionId: string): Promise<void> {
  return serial(async () => {
    if (previous?.owner === owner && previous.id === sessionId) previous = undefined;
    const data = await read();
    if (data?.owner !== owner || data.active?.id !== sessionId) return;
    complete(data);
    await write(data);
    DeviceEventEmitter.emit(MILEAGE_READY);
  });
}

export function mileageMetres(owner: string, sessionId: string): Promise<number> {
  return serial(async () => {
    const data = await read();
    if (data?.owner !== owner) return 0;
    return data.active?.id === sessionId ? data.active.metres : data.ready.find(trip => trip.id === sessionId)?.metres ?? 0;
  });
}

export function clearMileageOutside(keepOwner?: string): Promise<void> {
  return serial(async () => {
    if (previous?.owner !== keepOwner) previous = undefined;
    if (keepOwner) {
      const data = await read();
      if (!data || data.owner === keepOwner) return;
    }
    await SecureStore.deleteItemAsync(KEY, STORE);
  });
}

export function importMileage(owner: string, save: (trip: Trip) => Promise<void>): Promise<void> {
  return serial(async () => {
    const data = await read();
    if (data?.owner !== owner) return;
    // The OS may have stopped the location task without a final wake-up.
    if (data.active && data.active.endsAt <= Date.now()) complete(data);
    else if (!data.ready.length) return;
    for (const trip of data.ready) await save(trip);
    data.ready = [];
    await write(data);
  });
}
