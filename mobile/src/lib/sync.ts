import type { User } from 'firebase/auth';
import { DeviceEventEmitter } from 'react-native';
import { ApiError, apiRequest } from '@/lib/api';
import { firebaseAuth, firebaseSignOut } from '@/lib/auth';
import { clearFieldSession, getFieldPrincipal, type FieldPrincipal } from '@/lib/field-session';
import { clearBusinessSession, getBusinessSession, type BusinessChoice } from '@/lib/business-session';
import { APP_VERSION, MOBILE_PLATFORM } from '@/lib/config';
import {
  applyChanges,
  getSetting,
  prepareLocalDataOwner,
  purgeLocalData,
  purgeExpiredAddresses,
  queueCounts,
  queuedActions,
  resolveAction,
  setSetting,
} from '@/lib/database';
import { forgetPushToken, getDeviceId, revokeDeviceNotifications } from '@/lib/device';
import { stopShiftOutside } from '@/lib/shift-location';
import { persistDeviceRegistration } from '@/lib/device-registration';
import type { FieldAccessMode, FieldJobState, WorkPackAnswerConflictState, OfflineAction, SyncResponse } from '@/lib/types';
import { processUploadQueue } from '@/lib/uploads';
import { processRentalSaveQueue, purgeDeletedRentalJob, restoreRentalJobAccess } from '@/lib/rental-save-queue';
import { processActivityFormCompletionQueue } from '@/lib/activity-form-completion';

let activeSync: Promise<SyncOutcome> | null = null;
const MAX_SYNC_PAGES = 100;

export type SyncOutcome = {
  safetyPreview?: { ownerKey: string; records: NonNullable<SyncResponse['safetyChecks']> };
  lastSyncedAt: string;
  queuedActions: number;
  queuedUploads: number;
  conflicts: number;
  updateRequired: string;
  message: string;
};

function isFieldAccessMode(value: unknown): value is FieldAccessMode {
  return value === 'trade_team' || value === 'creditex_manual';
}

// A projection from the live access check, never a saved job or a source of
// customer details, attachments, permissions or sync cursors.
export type OpeningJob = {
  id: string; workNumber: string; title: string; stage: string; lifecycleStatus: string;
  scheduledStart: string; appointmentStartsAt: string;
};

function readOpeningJobs(rows: unknown): OpeningJob[] | undefined {
  if (!Array.isArray(rows) || rows.length > 500) return;
  const jobs: OpeningJob[] = [];
  const seen = new Set<string>();
  for (const item of rows) {
    if (!item || typeof item !== 'object') return;
    const { id, workNumber, title, stage, lifecycleStatus, scheduledStart, appointmentStartsAt } = item;
    if (typeof id !== 'string' || !id || seen.has(id) || typeof workNumber !== 'string' ||
        typeof title !== 'string' || typeof stage !== 'string' || typeof lifecycleStatus !== 'string' ||
        typeof scheduledStart !== 'string' || typeof appointmentStartsAt !== 'string') return;
    if (id.length > 180 || workNumber.length > 80 || title.length > 160 || stage.length > 32
      || lifecycleStatus.length > 32 || scheduledStart.length > 40 || appointmentStartsAt.length > 40) return;
    seen.add(id);
    if (stage !== 'cancelled' && lifecycleStatus !== 'cancelled') {
      jobs.push({ id, workNumber, title, stage, lifecycleStatus, scheduledStart, appointmentStartsAt });
    }
  }
  return jobs;
}

export type FieldAccessResponse = {
  ok?: boolean;
  mode: FieldAccessMode;
  modes?: FieldAccessMode[];
  fieldUsername?: string;
  ownerUid?: string;
  memberId?: string;
  isOwner?: boolean;
  openingJobs?: unknown;
  businessName?: string;
  displayName?: string;
  permissions?: { canCreateJobs: boolean; canManageCustomers: boolean; canViewCustomers: boolean };
};

export function readFieldAccess(response: FieldAccessResponse, opening: boolean) {
  const modes = [...new Set((response.modes?.length ? response.modes : [response.mode])
    .filter(isFieldAccessMode))];
  if (response.ok === false || !modes.length) {
    throw new ApiError('No active field access was returned.', 403, 'FIELD_ACCESS_REQUIRED');
  }
  const openingJobs = opening && modes.includes('trade_team') ? readOpeningJobs(response.openingJobs) : undefined;
  return { ...response, modes, openingJobs, fieldUsername: String(response.fieldUsername || '').trim() };
}

export async function verifyFieldAccess(expectedBusinessKey?: string, restoringUser?: User, opening = false) {
  const response = await apiRequest<FieldAccessResponse>(opening ? '/api/field/access?openingJobs=1' : '/api/field/access',
    { cache: 'no-store' }, restoringUser, { expectedBusinessKey, operation: restoringUser ? 'restore-access' : undefined });
  return readFieldAccess(response, opening);
}

export function matchesFieldAccess(principal: FieldPrincipal, choice: BusinessChoice | undefined,
  verified: Pick<FieldAccessResponse, 'memberId' | 'ownerUid' | 'isOwner'> & { modes: FieldAccessMode[] }) {
  if (principal.authMode === 'firebase' && choice?.manualOnly) {
    return verified.modes.length === 1 && verified.modes[0] === 'creditex_manual' && !verified.ownerUid;
  }
  const owner = principal.authMode === 'firebase' && choice?.role === 'owner';
  // The owner can acquire their first team record during verification. A
  // worker's member ID is part of the encrypted cache identity.
  return verified.modes.includes('trade_team') && verified.ownerUid === principal.ownerId
    && Boolean(verified.memberId) && (owner || verified.memberId === principal.memberId)
    && verified.isOwner === owner;
}

export async function verifyFieldAccessModes(principal?: FieldPrincipal, business?: BusinessChoice) {
  const verified = await verifyFieldAccess(principal?.localOwnerKey);
  if (principal && !matchesFieldAccess(principal, business, verified)) {
    throw new ApiError('Your team access changed. Open TLink to check your account.', 403, 'TEAM_ACCESS_RECORD_REQUIRED');
  }
  return verified.modes;
}

export async function resolveFieldAccessModes() {
  const modes = await verifyFieldAccessModes();
  await setSetting('field_access_mode', modes[0]);
  return modes;
}

export async function resolveFieldAccessMode() {
  const [mode] = await resolveFieldAccessModes();
  if (!mode) {
    throw new ApiError('No active field access was returned.', 403, 'FIELD_ACCESS_REQUIRED');
  }
  return mode;
}

function cursorSetting(mode: FieldAccessMode) {
  return `sync_cursor_${mode}`;
}

/** Apply a successful server deletion immediately, without waiting behind photo uploads. */
export async function removeDeletedFieldJob(workOrderId: string) {
  await purgeDeletedRentalJob(workOrderId);
  await applyChanges([{ entityId: workOrderId, entityType: 'job', operation: 'delete',
    sequence: 0, revision: 0 }], false, new Date().toISOString(), 'trade_team');
}

function actionForServer(row: { payload: string }) {
  const serverAction = { ...(JSON.parse(row.payload) as OfflineAction) };
  delete serverAction.fieldLane;
  delete serverAction.workPackInstanceKey;
  return serverAction;
}

function devicePath(mode: FieldAccessMode) {
  return mode === 'creditex_manual'
    ? '/api/creditex/manual-field/devices'
    : '/api/trade-team/devices';
}

function syncPath(mode: FieldAccessMode) {
  return mode === 'creditex_manual'
    ? '/api/creditex/manual-field/sync'
    : '/api/trade-team/sync';
}

async function registerDevice(mode: FieldAccessMode, expectedBusinessKey: string) {
  await persistDeviceRegistration(async registration => {
    await apiRequest(devicePath(mode), {
      method: 'POST',
      body: JSON.stringify(mode === 'trade_team' ? { ...registration, registrationOnly: true } : registration),
    }, undefined, { expectedBusinessKey });
  });
}

async function sendActions(mode: FieldAccessMode) {
  const rows = await queuedActions(mode);
  if (!rows.length) return;
  const actions = rows.map(actionForServer);
  const response = await apiRequest<{
    results: ({ clientActionId: string; status: string; code?: string; error?: string; retryAfterSeconds?: number; currentRevision?: number; jobState?: FieldJobState } & Partial<WorkPackAnswerConflictState>)[];
  }>(syncPath(mode), {
    method: 'POST',
    body: JSON.stringify({
      deviceId: await getDeviceId(),
      platform: MOBILE_PLATFORM,
      appVersion: APP_VERSION,
      actions,
    }),
  });
  for (const result of response.results) await resolveAction(result.clientActionId, result);
}

async function fetchChanges(mode: FieldAccessMode, returning?: { registrationOwner: string; cursor: string }) {
  const setting = cursorSetting(mode);
  let cursor = returning?.cursor || await getSetting(setting);
  let hasMore = true;
  let pages = 0;
  let safetyChecks: SyncResponse['safetyChecks'];
  while (hasMore) {
    pages += 1;
    if (pages > MAX_SYNC_PAGES) {
      throw new ApiError('TLink stopped a repeating sync. Try again.', 409, 'SYNC_PAGE_LIMIT');
    }
    const params = new URLSearchParams({
      deviceId: await getDeviceId(),
      platform: MOBILE_PLATFORM,
      appVersion: APP_VERSION,
      limit: '200',
    });
    if (cursor) params.set('cursor', cursor);
    if (mode === 'trade_team' && pages === 1) params.set('includeSafetyPreview', '1');
    const download = () => apiRequest<SyncResponse>(`${syncPath(mode)}?${params}`, {}, undefined,
      { expectedBusinessKey: returning?.registrationOwner });
    let response: SyncResponse;
    if (returning && pages === 1) {
      // A returning device can ask for its delta while refreshing push details.
      // The server checks the device on both requests. Never apply a response,
      // remove a job or advance the cursor until both checks have succeeded.
      const [registered, changes] = await Promise.allSettled([registerDevice(mode, returning.registrationOwner), download()]);
      if (changes.status === 'rejected' && isDeviceRevocation(changes.reason)) throw changes.reason;
      if (registered.status === 'rejected') throw registered.reason;
      if (changes.status === 'rejected') {
        // An old cursor can survive a new device ID. Only the explicit
        // not-registered response can be resolved by the write that just finished.
        if (!(changes.reason instanceof ApiError) || changes.reason.code !== 'DEVICE_NOT_REGISTERED') throw changes.reason;
        response = await download();
      } else response = changes.value;
    } else response = await download();
    if (pages === 1 && mode === 'trade_team' && Array.isArray(response.safetyChecks)) safetyChecks = response.safetyChecks;
    // Authoritative removals must also retire retained rental drafts, finish requests and photos.
    // Do this before advancing the cursor, so interrupted cleanup is replayed on the next sync.
    if (mode === 'trade_team') for (const change of response.changes) {
      if (change.operation === 'delete') await purgeDeletedRentalJob(change.entityId);
      else if (change.entity) await restoreRentalJobAccess(change.entityId);
    }
    await applyChanges(response.changes, response.bootstrap, response.serverTime, mode);
    const nextCursor = response.nextCursor;
    if (response.hasMore && nextCursor === cursor) {
      throw new ApiError('TLink stopped a repeating sync. Try again.', 409, 'SYNC_CURSOR_STALLED');
    }
    cursor = nextCursor;
    await setSetting(setting, cursor);
    hasMore = response.hasMore;
  }
  return safetyChecks;
}

export function isDeviceRevocation(error: unknown) {
  return error instanceof ApiError && error.status === 403
    && (error.code === 'DEVICE_REVOKED' || error.code === 'DEVICE_REAUTHORISATION_REQUIRED');
}

// Called only after an explicit device denial, including a headless background
// sync. A late denial cannot retire a replacement business or another user.
export async function revokedSignOut(ownerKey: string) {
  const uid = firebaseAuth.currentUser?.uid;
  const field = await getFieldPrincipal();
  const business = !field && uid ? await getBusinessSession(uid, true) : null;
  if ((field || business?.principal)?.localOwnerKey !== ownerKey || firebaseAuth.currentUser?.uid !== uid) return;
  const retirement = (async () => {
    const work = await Promise.allSettled([
      stopShiftOutside(), revokeDeviceNotifications(), forgetPushToken(), purgeLocalData(ownerKey),
    ]);
    // A filesystem or location-service failure must never leave a revoked login usable.
    const identity = await Promise.allSettled([clearFieldSession(), clearBusinessSession()]);
    const [signOut] = await Promise.allSettled([firebaseSignOut()]);
    return [...work, ...identity, signOut].every(item => item.status === 'fulfilled');
  })();
  DeviceEventEmitter.emit('tlink:device-revoked', { ownerKey, retirement });
  return retirement;
}

async function performSync(verifiedModes?: FieldAccessMode[]): Promise<SyncOutcome> {
  const currentUser = firebaseAuth.currentUser;
  const fieldPrincipal = await getFieldPrincipal();
  if (!currentUser && !fieldPrincipal) throw new ApiError('Sign in to continue.', 401, 'AUTH_REQUIRED');
  const business = currentUser ? await getBusinessSession(currentUser.uid) : null;
  const principal = fieldPrincipal || business?.principal;
  if (!principal) throw new ApiError('Choose a business before syncing.', 409, 'BUSINESS_SELECTION_REQUIRED');
  try {
    const modes = verifiedModes?.length ? [...new Set(verifiedModes)] : await verifyFieldAccessModes(principal, business?.business);
    await prepareLocalDataOwner(principal.localOwnerKey);
    await setSetting('field_access_mode', modes[0]);
    await purgeExpiredAddresses();
    let safetyPreview: SyncOutcome['safetyPreview'];
    for (const mode of modes) {
      const pending = mode === 'trade_team' ? await queueCounts() : null;
      const cursor = pending && !pending.actions && !pending.uploads && !pending.conflicts
        ? await getSetting(cursorSetting(mode)) : '';
      if (!cursor) {
        await registerDevice(mode, principal.localOwnerKey);
        if (mode === 'trade_team') await processActivityFormCompletionQueue();
        // Rental photos upload independently. Work-pack actions and signatures
        // must wait for their exact uploaded bytes before the authoritative read.
        if (mode === 'trade_team') void processRentalSaveQueue().catch(() => {
          // The rental queue retains each failed answer and its error for review.
        });
        await processUploadQueue(mode);
        await sendActions(mode);
      }
      const records = await fetchChanges(mode, cursor ? { registrationOwner: principal.localOwnerKey, cursor } : undefined);
      if (records) safetyPreview = { ownerKey: principal.localOwnerKey, records };
    }
    const lastSyncedAt = new Date().toISOString();
    await setSetting('last_synced_at', lastSyncedAt);
    const counts = await queueCounts();
    return {
      lastSyncedAt,
      safetyPreview,
      queuedActions: counts.actions,
      queuedUploads: counts.uploads,
      conflicts: counts.conflicts,
      updateRequired: '',
      message: counts.conflicts ? 'Work is saved. Review the items that changed elsewhere.'
        : counts.actions || counts.uploads ? 'Work is saved on this device. Some answers or photos are still waiting to sync.'
          : 'All field work is safely synced.',
    };
  } catch (error) {
    if (isDeviceRevocation(error)) {
      await revokedSignOut(principal.localOwnerKey);
      throw new ApiError('This phone was signed out remotely. Sign in again to check access.', 403, 'DEVICE_REVOKED');
    }
    if (error instanceof ApiError && error.status === 426) {
      const counts = await queueCounts();
      return {
        lastSyncedAt: await getSetting('last_synced_at'),
        queuedActions: counts.actions,
        queuedUploads: counts.uploads,
        conflicts: counts.conflicts,
        updateRequired: error.minimumVersion || 'current',
        message: 'Update TLink before syncing. Your saved work is still secure on this device.',
      };
    }
    throw error;
  }
}

export function runSync(verifiedModes?: FieldAccessMode[]) {
  activeSync ||= performSync(verifiedModes).finally(() => { activeSync = null; });
  return activeSync;
}

export function isSyncInProgress() { return activeSync !== null; }

export async function waitForActiveSync() { return activeSync; }

export async function localSyncOutcome(message?: string) {
  const counts = await queueCounts();
  return {
    lastSyncedAt: await getSetting('last_synced_at'),
    queuedActions: counts.actions,
    queuedUploads: counts.uploads,
    conflicts: counts.conflicts,
    updateRequired: '',
    message: message || (counts.conflicts ? 'Open Sync to review the saved items that need attention.'
      : counts.actions || counts.uploads ? 'Work is saved on this device and will sync when connected.' : 'All field work is safely synced.'),
  } satisfies SyncOutcome;
}
