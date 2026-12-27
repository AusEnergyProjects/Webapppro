import type { User } from 'firebase/auth';
import { ApiError, apiRequest } from '@/lib/api';
import { firebaseAuth, firebaseSignOut } from '@/lib/auth';
import { clearFieldSession, getFieldPrincipal } from '@/lib/field-session';
import { clearBusinessSession, getBusinessSession } from '@/lib/business-session';
import { APP_VERSION, MOBILE_PLATFORM } from '@/lib/config';
import {
  applyChanges,
  getSetting,
  prepareLocalDataOwner,
  purgeExpiredAddresses,
  queueCounts,
  queuedActions,
  resolveAction,
  setSetting,
} from '@/lib/database';
import { forgetPushToken, getDeviceId } from '@/lib/device';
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

export async function verifyFieldAccess(expectedBusinessKey?: string, restoringUser?: User) {
  const response = await apiRequest<{
    mode: FieldAccessMode;
    modes?: FieldAccessMode[];
    fieldUsername?: string;
    ownerUid?: string;
    memberId?: string;
    isOwner?: boolean;
    businessName?: string;
    displayName?: string;
    permissions?: { canCreateJobs: boolean; canManageCustomers: boolean; canViewCustomers: boolean };
  }>('/api/field/access', { cache: 'no-store' }, restoringUser,
    { expectedBusinessKey, operation: restoringUser ? 'restore-access' : undefined });
  const modes = [...new Set((response.modes?.length ? response.modes : [response.mode])
    .filter(isFieldAccessMode))];
  if (!modes.length) {
    throw new ApiError('No active field access was returned.', 403, 'FIELD_ACCESS_REQUIRED');
  }
  return { ...response, modes, fieldUsername: String(response.fieldUsername || '').trim() };
}

export async function verifyFieldAccessModes() {
  return (await verifyFieldAccess()).modes;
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
      body: JSON.stringify(registration),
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

async function fetchChanges(mode: FieldAccessMode) {
  const setting = cursorSetting(mode);
  let cursor = await getSetting(setting);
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
    const response = await apiRequest<SyncResponse>(`${syncPath(mode)}?${params}`);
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

async function revokedSignOut() {
  await forgetPushToken();
  await clearFieldSession();
  await clearBusinessSession();
  await firebaseSignOut();
}

async function performSync(verifiedModes?: FieldAccessMode[]): Promise<SyncOutcome> {
  const currentUser = firebaseAuth.currentUser;
  const fieldPrincipal = await getFieldPrincipal();
  if (!currentUser && !fieldPrincipal) throw new ApiError('Sign in to continue.', 401, 'AUTH_REQUIRED');
  const business = currentUser ? await getBusinessSession(currentUser.uid) : null;
  const principal = fieldPrincipal || business?.principal;
  if (!principal) throw new ApiError('Choose a business before syncing.', 409, 'BUSINESS_SELECTION_REQUIRED');
  await prepareLocalDataOwner(principal.localOwnerKey);
  try {
    const modes = verifiedModes?.length ? [...new Set(verifiedModes)] : await verifyFieldAccessModes();
    await setSetting('field_access_mode', modes[0]);
    await purgeExpiredAddresses();
    let safetyPreview: SyncOutcome['safetyPreview'];
    for (const mode of modes) {
      await registerDevice(mode, principal.localOwnerKey);
      if (mode === 'trade_team') await processActivityFormCompletionQueue();
      // A large photo backlog must not hold up new assignments, ordinary actions or the next job.
      if (mode === 'trade_team') void processRentalSaveQueue().catch(() => {
        // The rental queue retains each failed answer and its error for retry or review.
      });
      // Work-pack artifact commits and prepared-revision signature captures
      // reference exact uploaded bytes by stable clientUploadId. Complete the
      // uploads before sending either authoritative action.
      await processUploadQueue(mode);
      await sendActions(mode);
      const records = await fetchChanges(mode);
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
    if (error instanceof ApiError && ['DEVICE_REVOKED', 'DEVICE_REAUTHORISATION_REQUIRED'].includes(error.code)) {
      await revokedSignOut();
      throw new ApiError('This device was signed out remotely. Its local work has been removed.', 403, 'DEVICE_REVOKED');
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

export async function waitForActiveSync() { await activeSync; }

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
