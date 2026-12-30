import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';

import { ApiError, apiRequest, publicApiRequest } from '@/lib/api';
import { businessPrincipal, clearBusinessSession, getBusinessSession, pauseBusinessSession, saveBusinessSession, updateBusinessPersonalName, verifiedBusinessPrincipal, type BusinessChoice } from '@/lib/business-session';
import { subscribeAllRentalSaves } from '@/lib/rental-save-queue';
import {
  accessStateForServerError,
  approvedAccess,
  checkingAccess,
  networkVerificationRequired,
  signedOutAccess,
  type FieldAccessState,
} from '@/lib/access';
import { firebaseAuth, firebaseSignOut } from '@/lib/auth';
import { registerBackgroundSync, unregisterBackgroundSync } from '@/lib/background';
import { stopShiftOutside } from '@/lib/shift-location';
import {
  addUpload,
  assertLocalDataOwner,
  getLocalDataOwner,
  getJob,
  listJobs,
  legacyLocalWork,
  migrateLegacyLocalOwner,
  prepareLocalDataOwner,
  purgeLocalData,
  queueAction,
  queueCounts,
} from '@/lib/database';
import { APP_VERSION, MOBILE_PLATFORM } from '@/lib/config';
import { forgetPushToken, getDeviceId, getDeviceName, getRememberedPushToken, notificationDeviceState, rememberPushToken, requestNotificationPermissionOnce } from '@/lib/device';
import { persistDeviceRegistration, waitForDeviceRegistrations } from '@/lib/device-registration';
import { disableNativeCalls, subscribeNativeCallToken } from '@/lib/native-system-calls';
import type { EvidenceCaptureEnvelope } from '@/lib/evidence';
import {
  clearFieldSession,
  getFieldPrincipal,
  getFieldSessionToken,
  saveFieldSession,
  updateFieldPrincipalDisplayName,
  type FieldPrincipal,
} from '@/lib/field-session';
import { isDeviceRevocation, isSyncInProgress, localSyncOutcome, matchesFieldAccess, readFieldAccess, resolveFieldAccessModes, revokedSignOut, runSync, verifyFieldAccess, waitForActiveSync, type FieldAccessResponse, type OpeningJob, type SyncOutcome } from '@/lib/sync';
import type { FieldAccessMode, FieldJob, OfflineAction } from '@/lib/types';

type UploadInput = {
  workOrderId: string;
  uri: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  category: string;
  caption: string;
  evidenceEnvelope: Omit<EvidenceCaptureEnvelope, 'integrity'>;
  clearSettingKey?: string;
};

type AppValue = {
  user: FieldPrincipal | null;
  loading: boolean;
  openingDay: Date | null;
  setOpeningDay: (date: Date | null) => void;
  access: FieldAccessState & { messagePolling?: { ownerKey: string; tradeTeam: boolean } };
  jobs: FieldJob[];
  sync: SyncOutcome & { running: boolean; online: boolean;
    opening?: { ownerKey: string; jobs: OpeningJob[] } };
  refreshLocal: () => Promise<void>;
  syncNow: () => Promise<void>;
  findJob: (id: string) => Promise<FieldJob | null>;
  saveAction: (action: Omit<OfflineAction, 'clientActionId'>) => Promise<void>;
  saveActionInBackground: (action: Omit<OfflineAction, 'clientActionId'>) => Promise<void>;
  saveUpload: (input: UploadInput) => Promise<void>;
  pinSignIn: (displayName: string, pin: string) => Promise<void>;
  signOut: () => Promise<void>;
  updatePersonalName: (name: string) => Promise<string>;
  waitForNotificationRegistrations: () => Promise<void>;
  businesses: BusinessChoice[];
  choosingBusiness: boolean;
  businessError: string;
  chooseBusiness: (choice: BusinessChoice) => Promise<void>;
  openBusinessChooser: () => Promise<void>;
  cancelBusinessChooser: () => void;
  retryBusinesses: () => Promise<void>;
};

const emptySync: AppValue['sync'] = {
  running: false,
  online: true,
  lastSyncedAt: '',
  queuedActions: 0,
  queuedUploads: 0,
  conflicts: 0,
  updateRequired: '',
  message: 'Preparing secure field work...',
};

const AppContext = createContext<AppValue | null>(null);
type LaunchCheck = {
  key: string;
  generation: number;
  result: PromiseSettledResult<Awaited<ReturnType<typeof verifyFieldAccess>>>;
};
const NETWORK_STATUS_TIMEOUT_MS = 1_500;

async function networkAvailable() {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const fallback = new Promise<null>((resolve) => {
    timeout = setTimeout(() => resolve(null), NETWORK_STATUS_TIMEOUT_MS);
  });
  const state = await Promise.race([NetInfo.fetch().catch(() => null), fallback]);
  if (timeout) clearTimeout(timeout);
  if (!state) return true;
  return state.isConnected !== false && state.isInternetReachable !== false;
}

function shouldRevalidateFieldAccess(error: unknown): error is ApiError {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

function isConfirmedFieldAccessLoss(error: unknown): error is ApiError {
  return error instanceof ApiError && (
    (error.status === 401 && error.code === 'AUTH_REQUIRED')
    || (error.status === 403 && error.code === 'FIELD_ACCESS_REQUIRED')
  );
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<FieldPrincipal | null>(null);
  const [loading, setLoading] = useState(true);
  // The router can replace the entry screen as soon as access is granted.
  // Keep the pending date here until Schedule has mounted.
  const [openingDay, setOpeningDay] = useState<Date | null>(null);
  const [access, setAccess] = useState<AppValue['access']>(signedOutAccess);
  const [jobs, setJobs] = useState<FieldJob[]>([]);
  const [sync, setSync] = useState(emptySync);
  const [businesses, setBusinesses] = useState<BusinessChoice[]>([]);
  const [choosingBusiness, setChoosingBusiness] = useState(false);
  const [businessError, setBusinessError] = useState('');
  const switching = useRef(false);
  const selecting = useRef(false);
  const localWrites = useRef(0);
  const authGeneration = useRef(0);
  const notificationRegistrations = useRef(new Set<Promise<void>>());
  const lastNetwork = useRef<NetInfoState | null>(null);

  const waitForNotificationRegistrations = useCallback(async () => {
    await waitForActiveSync().catch(() => undefined);
    await Promise.allSettled([...notificationRegistrations.current]);
    await waitForDeviceRegistrations();
  }, []);

  const stopNotificationRegistration = useCallback(async () => {
    DeviceEventEmitter.emit('tlink:call-identity-invalidated');
    await Promise.allSettled([...notificationRegistrations.current]);
    await waitForDeviceRegistrations();
    await disableNativeCalls();
  }, []);

  const refreshLocal = useCallback(async () => {
    const generation = authGeneration.current;
    const nextJobs = await listJobs();
    const local = await localSyncOutcome();
    if (generation !== authGeneration.current || switching.current) return;
    setJobs(nextJobs);
    setSync((value) => ({ ...value, ...local }));
  }, []);

  // A background sync can revoke a PIN session without any Firebase change.
  // Remove protected routes immediately, before native storage is retired.
  useEffect(() => {
    const revoked = DeviceEventEmitter.addListener('tlink:device-revoked', ({ ownerKey, retirement }: { ownerKey: string; retirement: Promise<boolean> }) => {
      if (user && user.localOwnerKey !== ownerKey) return;
      switching.current = true;
      const generation = ++authGeneration.current;
      DeviceEventEmitter.emit('tlink:call-identity-invalidated');
      setAccess(signedOutAccess);
      setUser(null);
      setChoosingBusiness(false);
      setBusinesses([]);
      setJobs([]);
      setSync(emptySync);
      setLoading(true);
      void unregisterBackgroundSync().catch(() => undefined);
      void retirement.then(complete => {
        if (generation !== authGeneration.current) return;
        setLoading(false);
        setAccess({ ...signedOutAccess, code: 'DEVICE_REVOKED', message: complete
          ? 'This phone was signed out remotely. Ask your manager to restore access before signing in again.'
          : 'Access was removed. Local sign-out could not finish. Reopen TLink and contact support.' });
      });
    });
    return () => revoked.remove();
  }, [user]);

  const handleAccessError = useCallback(async (error: unknown, ownerKey?: string) => {
    if (!shouldRevalidateFieldAccess(error)) return false;
    const generation = authGeneration.current;
    const retire = async (key: string) => {
      setAccess(checkingAccess);
      setJobs([]);
      setSync(emptySync);
      await waitForActiveSync().catch(() => undefined);
      if (generation === authGeneration.current && !switching.current) await revokedSignOut(key);
      return true;
    };
    if (ownerKey && isDeviceRevocation(error)) return retire(ownerKey);
    let confirmedLoss: ApiError;
    try {
      await apiRequest('/api/field/access');
      return false;
    } catch (accessError) {
      if (generation !== authGeneration.current || switching.current) return true;
      if (ownerKey && isDeviceRevocation(accessError)) return retire(ownerKey);
      if (!isConfirmedFieldAccessLoss(accessError)) return false;
      confirmedLoss = accessError;
    }
    switching.current = true;
    authGeneration.current++;
    const nextAccess = accessStateForServerError(confirmedLoss.status, confirmedLoss.code, confirmedLoss.message);
    setAccess(nextAccess);
    setJobs([]);
    setSync({ ...emptySync, message: nextAccess.message });
    await Promise.allSettled([stopShiftOutside(), unregisterBackgroundSync(), waitForActiveSync(), stopNotificationRegistration()]);
    const local = await getLocalDataOwner().catch(() => null);
    if (ownerKey && local?.key === ownerKey) await purgeLocalData();
    await forgetPushToken().catch(() => undefined);
    await clearFieldSession();
    await clearBusinessSession();
    await firebaseSignOut().catch(() => undefined);
    return true;
  }, [stopNotificationRegistration]);

  const syncNow = useCallback(async (launch?: LaunchCheck, afterSave = false, opening = false) => {
    if (switching.current) return;
    const generation = authGeneration.current;
    // A save can arrive after the running sync took its queue snapshot. Joining
    // that same promise would leave the new work waiting for another app open.
    if (afterSave && isSyncInProgress()) {
      const previous = await waitForActiveSync().catch(() => null);
      // The existing caller handles access loss, outages and mandatory updates.
      if (!previous || previous.updateRequired || switching.current || generation !== authGeneration.current) return;
      if (!previous.queuedActions && !previous.queuedUploads) {
        // A local write can finish between the last count and the sync resolving.
        const pending = await queueCounts().catch(() => null);
        if (pending && !pending.actions && !pending.uploads) return;
        if (switching.current || generation !== authGeneration.current) return;
      }
    }
    const fieldPrincipal = await getFieldPrincipal();
    const currentUser = firebaseAuth.currentUser;
    if (!fieldPrincipal && !currentUser) return;
    const business = currentUser ? await getBusinessSession(currentUser.uid) : null;
    const principal = fieldPrincipal || business?.principal;
    if (!principal || switching.current || generation !== authGeneration.current) return;
    const localOwnerKey = principal.localOwnerKey;
    const checked = !fieldPrincipal && launch?.key === localOwnerKey && launch.generation === generation
      ? launch.result : undefined;
    const network = lastNetwork.current;
    const online = checked?.status === 'fulfilled' || (network?.isConnected && network.isInternetReachable) || await networkAvailable();
    if (generation !== authGeneration.current || switching.current) return;
    if (!online) {
      const local = await prepareLocalDataOwner(localOwnerKey)
        .then(() => localSyncOutcome())
        .catch(() => ({
          ...emptySync,
          message: 'Reconnect so TLink can prepare secure field work on this device.',
        }));
      if (generation !== authGeneration.current || switching.current) return;
      setSync((value) => ({ ...value, ...local, opening: undefined, running: false, online: false }));
      setAccess((value) => value.status === 'approved' ? value : networkVerificationRequired);
      return;
    }
    setSync((value) => ({ ...value, opening: undefined, running: true, online: true, message: 'Syncing secure field work...' }));
    let storageReady = false;
    try {
      if (checked?.status === 'rejected') throw checked.reason;
      const verified = checked?.value ?? await verifyFieldAccess(principal.localOwnerKey, undefined, opening);
      if (generation !== authGeneration.current || switching.current) return;
      if (!matchesFieldAccess(principal, business?.business, verified)) {
        // A valid response for another team must never open this worker's saved jobs.
        authGeneration.current++;
        setJobs([]);
        setSync(emptySync);
        setAccess(accessStateForServerError(403, 'TEAM_ACCESS_RECORD_REQUIRED',
          'Your team access changed. Sign in again or ask your manager to check your account.'));
        return;
      }
      if (fieldPrincipal && verified.displayName && verified.displayName !== principal.displayName) {
        const updatedPrincipal = await updateFieldPrincipalDisplayName(verified.displayName, localOwnerKey,
          () => generation === authGeneration.current && !switching.current);
        if (generation !== authGeneration.current || switching.current) return;
        if (updatedPrincipal) setUser(updatedPrincipal);
      }
      if (!fieldPrincipal && currentUser && business) {
        if (firebaseAuth.currentUser?.uid !== currentUser.uid) return;
        const updated = verifiedBusinessPrincipal(principal, verified);
        if (updated.memberId !== principal.memberId || updated.displayName !== principal.displayName
            || updated.businessName !== principal.businessName
            || JSON.stringify(updated.permissions) !== JSON.stringify(principal.permissions)) {
          await saveBusinessSession(currentUser.uid, business.business, updated,
            () => generation === authGeneration.current && !switching.current && firebaseAuth.currentUser?.uid === currentUser.uid);
          if (generation !== authGeneration.current || switching.current || firebaseAuth.currentUser?.uid !== currentUser.uid) return;
          setUser(updated);
        }
      }
      // Approval mounts screens and notification handlers that immediately use SQLite.
      await prepareLocalDataOwner(localOwnerKey);
      if (generation !== authGeneration.current || switching.current) return;
      storageReady = true;
      const preview = verified.openingJobs;
      if (preview?.length && verified.ownerUid === principal.ownerId && verified.memberId === principal.memberId
        && verified.modes.includes('trade_team') && AppState.currentState === 'active') {
        setSync(value => ({ ...value, opening: { ownerKey: localOwnerKey, jobs: preview } }));
      }
      setAccess({ ...approvedAccess, messagePolling: { ownerKey: localOwnerKey, tradeTeam: verified.modes.includes('trade_team') } });
      const result = await runSync(verified.modes);
      if (generation !== authGeneration.current || switching.current) return;
      const refreshed = await listJobs();
      if (generation !== authGeneration.current || switching.current) return;
      setJobs(refreshed);
      setSync((value) => ({ ...value, ...result, opening: undefined, running: false, online: true }));
    } catch (error) {
      if (generation !== authGeneration.current || switching.current) return;
      if (!storageReady && error instanceof ApiError && [401, 403].includes(error.status)) {
        // The access request itself was refused. Hide the previous session
        // even if a subsequent confirmation is interrupted by poor reception.
        authGeneration.current++;
        setJobs([]);
        setSync(emptySync);
        setAccess(accessStateForServerError(error.status, error.code, error.message));
      }
      if (error instanceof ApiError && error.code.startsWith('BUSINESS_')) {
        switching.current = true;
        setAccess(checkingAccess);
        setChoosingBusiness(true);
        setBusinessError(error.message);
        setJobs([]);
        setSync(emptySync);
        pauseBusinessSession(true);
        await Promise.allSettled([stopShiftOutside(), stopNotificationRegistration(), unregisterBackgroundSync()]);
        return;
      }
      if (await handleAccessError(error, localOwnerKey)) return;
      const message = error instanceof Error ? error.message : 'Sync paused. Saved work remains on this device.';
      // Reading counts would create a database while the next sign-in is trying to purge it.
      const counts = storageReady ? await queueCounts().catch(() => null) : null;
      if (generation !== authGeneration.current || switching.current) return;
      setSync((value) => ({
        ...value,
        opening: undefined,
        running: false,
        online: true,
        queuedActions: counts ? counts.actions : value.queuedActions,
        queuedUploads: counts ? counts.uploads : value.queuedUploads,
        conflicts: counts ? counts.conflicts : value.conflicts,
        message,
      }));
      setAccess((value) => value.status === 'approved' ? value : networkVerificationRequired);
    }
  }, [handleAccessError, stopNotificationRegistration]);

  const activateBusiness = useCallback(async (identity: FirebaseUser, choice: BusinessChoice, launch?: LaunchCheck) => {
    const generation = authGeneration.current;
    const current = () => generation === authGeneration.current && firebaseAuth.currentUser?.uid === identity.uid;
    const principal = businessPrincipal(identity.uid, identity.email || '', choice);
    // Read the previous owner while retiring a shift. A failed read must still
    // wait for cleanup before the chooser allows another activation.
    const [retired, local, session] = await Promise.allSettled([
      stopShiftOutside(principal.localOwnerKey), legacyLocalWork(identity.uid), getBusinessSession(identity.uid, true),
    ]);
    if (!current()) return;
    if (retired.status === 'rejected') throw retired.reason;
    if (local.status === 'rejected') throw local.reason;
    if (session.status === 'rejected') throw session.reason;
    const legacy = local.value;
    const previous = session.value;
    if (legacy) {
      if (legacy.lanes.some(lane => lane !== (choice.manualOnly ? 'creditex_manual' : 'trade_team'))) {
        throw new Error('This phone has saved work in more than one workspace. The files are retained; contact TLink support before changing business.');
      }
      for (let start = 0; start < legacy.workOrderIds.length; start += 500) {
        const proof = await apiRequest<{ ownerUid: string; memberId: string }>('/api/trade-businesses/restore-cache', {
          method: 'POST', body: JSON.stringify({ ownerUid: choice.ownerUid, workOrderIds: legacy.workOrderIds.slice(start, start + 500) }),
        }, identity);
        if (proof.ownerUid !== choice.ownerUid || (choice.role !== 'owner' && proof.memberId !== choice.memberId)) {
          throw new Error('The saved work belongs to a different business. Choose that business to finish syncing.');
        }
      }
      await migrateLegacyLocalOwner(identity.uid, principal.localOwnerKey);
    }
    if (previous && previous.business.ownerUid !== choice.ownerUid && !previous.business.manualOnly) {
      await stopNotificationRegistration();
      // A fresh app launch also needs to retire the last business's push delivery.
      pauseBusinessSession(false);
      try {
        await apiRequest('/api/trade-team/devices', { method: 'POST', body: JSON.stringify({
          deviceId: await getDeviceId(), platform: MOBILE_PLATFORM, appVersion: APP_VERSION,
          deviceName: getDeviceName(), pushToken: '', pushProvider: MOBILE_PLATFORM === 'ios' ? 'apns' : 'fcm',
          voipPushToken: '', nativeCallCapable: false,
        }) });
      } catch (error) {
        // Revoked membership cannot receive authorised push delivery or unregister its old device.
        if (!(error instanceof ApiError && [401, 403].includes(error.status))) throw error;
      } finally { pauseBusinessSession(true); }
      await Notifications.dismissAllNotificationsAsync();
      await Notifications.clearLastNotificationResponseAsync();
    }
    if (!current()) return;
    await prepareLocalDataOwner(principal.localOwnerKey);
    if (!current()) return;
    // A matching launch already has the live permissions. Persist the verified
    // principal once, after preparing its storage, instead of writing defaults first.
    const verified = launch?.generation === generation && launch.key === principal.localOwnerKey
      && launch.result.status === 'fulfilled' ? launch.result.value : undefined;
    const selected = verified && verified.ownerUid === choice.ownerUid && verified.memberId === choice.memberId
      && verified.isOwner === (choice.role === 'owner') ? verifiedBusinessPrincipal(principal, verified) : principal;
    await saveBusinessSession(identity.uid, choice, selected, current);
    if (!current()) return;
    pauseBusinessSession(false);
    switching.current = false;
    setChoosingBusiness(false);
    setBusinessError('');
    setUser(selected);
    setJobs([]);
    setAccess(checkingAccess);
    // Background task registration is independent of the foreground access
    // gate. The checking screen remains until sync verifies this session.
    if (verified) setLoading(false);
    void syncNow(launch);
    await registerBackgroundSync().catch(() => undefined);
  }, [stopNotificationRegistration, syncNow]);

  const loadBusinesses = useCallback(async (identity: FirebaseUser, previousKey?: string, retiring?: Promise<void>) => {
    switching.current = true;
    pauseBusinessSession(true);
    setLoading(true);
    setBusinessError('');
    setAccess(checkingAccess);
    const generation = authGeneration.current;
    const current = () => generation === authGeneration.current && firebaseAuth.currentUser?.uid === identity.uid;
    try {
      // Only a returning login sends its last business. The server can use one
      // current membership list to choose and check that exact workspace.
      type Discovery = { businesses: BusinessChoice[]; requiresSelection?: boolean; access?: FieldAccessResponse };
      const discover = () => apiRequest<Discovery>('/api/trade-businesses', {}, identity);
      let denial: ApiError | undefined;
      const request = previousKey
        ? apiRequest<Discovery>('/api/trade-businesses?restoreAccess=1', { cache: 'no-store' }, identity,
            { operation: 'restore-access', expectedBusinessKey: previousKey }).catch(error => {
              // A revoked membership can leave other choices available. Retain
              // the denial if discovery still selects the same workspace.
              if (!current() || !(error instanceof ApiError) || ![401, 403].includes(error.status)
                || !['AUTH_REQUIRED', 'FIELD_ACCESS_REQUIRED', 'BUSINESS_ACCESS_REQUIRED', 'TEAM_ACCESS_RECORD_REQUIRED'].includes(error.code)) throw error;
              denial = error;
              return discover();
            })
        : discover();
      // Finish the old sync before touching a tenant's cache or allowing a retry.
      const [discovery, , retired] = await Promise.allSettled([
        request,
        unregisterBackgroundSync().catch(() => undefined).then(waitForActiveSync),
        retiring,
      ]);
      if (!current()) return;
      if (retired.status === 'rejected') throw retired.reason;
      if (discovery.status === 'rejected') throw discovery.reason;
      const result = discovery.value;
      setBusinesses(result.businesses);
      if (result.businesses.length === 1) {
        const choice = result.businesses[0];
        let launch: LaunchCheck | undefined;
        if (previousKey && businessPrincipal(identity.uid, identity.email || '', choice).localOwnerKey === previousKey) {
          const access = result.access;
          if (denial) {
            launch = { key: previousKey, generation, result: { status: 'rejected', reason: denial } };
          } else if (!result.requiresSelection && access && access.ownerUid === choice.ownerUid &&
              access.memberId === choice.memberId && access.isOwner === (choice.role === 'owner')) {
            const verified = readFieldAccess(access, true);
            if (verified.modes.length !== 1 || verified.modes[0] !== 'trade_team') {
              throw new Error('Choose your business to verify your access again.');
            }
            launch = { key: previousKey, generation, result: { status: 'fulfilled', value: verified } };
          }
        }
        await activateBusiness(identity, choice, launch);
      } else if (!result.businesses.length) {
        // Existing assigned compliance-only accounts retain their separate field lane.
        await activateBusiness(identity, { ownerUid: `compliance:${identity.uid}`, memberId: identity.uid,
          businessName: 'Compliance work', displayName: identity.displayName || identity.email || 'Team member', role: 'member', manualOnly: true });
      } else {
        await stopShiftOutside();
        if (current()) setChoosingBusiness(true);
      }
    } catch (error) {
      if (!current()) return;
      if (previousKey && isDeviceRevocation(error)) {
        await revokedSignOut(previousKey);
        return;
      }
      setChoosingBusiness(true);
      setBusinessError(error instanceof Error ? error.message : 'Reconnect to choose your business.');
    } finally { if (current()) setLoading(false); }
  }, [activateBusiness]);

  const chooseBusiness = useCallback(async (choice: BusinessChoice) => {
    const identity = firebaseAuth.currentUser;
    if (selecting.current || !identity || !businesses.some(item => item.ownerUid === choice.ownerUid && item.memberId === choice.memberId)) return;
    selecting.current = true;
    setLoading(true);
    try { await activateBusiness(identity, choice); }
    catch (error) { setBusinessError(error instanceof Error ? error.message : 'This business could not be opened.'); }
    finally { selecting.current = false; setLoading(false); }
  }, [activateBusiness, businesses]);

  const openBusinessChooser = useCallback(async () => {
    if (!firebaseAuth.currentUser || user?.authMode !== 'firebase' || switching.current) return;
    if (localWrites.current) { setBusinessError('Finish saving your current work before changing business.'); return; }
    setBusinessError('');
    switching.current = true;
    setAccess(checkingAccess);
    // Keep the old tenant header in place until its requests and device registration finish.
    await unregisterBackgroundSync().catch(() => undefined);
    try {
      await waitForActiveSync();
      const counts = await queueCounts();
      if (counts.actions || counts.uploads || counts.conflicts) throw new Error('Open Sync and finish or resolve your saved work before changing business.');
      await stopShiftOutside();
      await stopNotificationRegistration();
      await apiRequest('/api/trade-team/devices', { method: 'POST', body: JSON.stringify({
        deviceId: await getDeviceId(), platform: MOBILE_PLATFORM, appVersion: APP_VERSION,
        deviceName: getDeviceName(), pushToken: '', pushProvider: MOBILE_PLATFORM === 'ios' ? 'apns' : 'fcm',
        voipPushToken: '', nativeCallCapable: false,
      }) });
      await Notifications.dismissAllNotificationsAsync();
      await Notifications.clearLastNotificationResponseAsync();
      pauseBusinessSession(true);
      authGeneration.current++;
      setChoosingBusiness(true);
      setAccess(checkingAccess);
      setJobs([]);
      await loadBusinesses(firebaseAuth.currentUser);
    } catch (error) {
      switching.current = false;
      pauseBusinessSession(false);
      setAccess(approvedAccess);
      setBusinessError(error instanceof Error ? error.message : 'Business could not be changed. Try again.');
      await registerBackgroundSync().catch(() => undefined);
      // The failed switch may already have retired this business's device.
      void syncNow();
    }
  }, [loadBusinesses, stopNotificationRegistration, syncNow, user?.authMode]);

  const cancelBusinessChooser = useCallback(() => {
    if (!user) return;
    pauseBusinessSession(false);
    switching.current = false;
    setChoosingBusiness(false);
    setBusinessError('');
    void registerBackgroundSync().catch(() => undefined);
    void syncNow();
  }, [syncNow, user]);

  const retryBusinesses = useCallback(async () => {
    if (firebaseAuth.currentUser) await loadBusinesses(firebaseAuth.currentUser);
  }, [loadBusinesses]);

  useEffect(() => {
    let disposed = false;
    let restoreOnUnlock = false;
    const restore = async (nextUser: FirebaseUser | null) => {
    const generation = ++authGeneration.current;
    // A VoIP push can launch the process while private field storage is locked.
    // Calls authenticate separately; restore the full workspace on foreground.
    if (AppState.currentState !== 'active') { restoreOnUnlock = true; return; }
    restoreOnUnlock = false;
    const fieldPrincipal = await getFieldPrincipal();
    if (disposed || generation !== authGeneration.current) return;
    const previous = !fieldPrincipal && nextUser ? await getBusinessSession(nextUser.uid, true) : null;
    if (disposed || generation !== authGeneration.current) return;
    const retiring = stopShiftOutside(fieldPrincipal?.localOwnerKey || previous?.principal.localOwnerKey);
    if (!fieldPrincipal && nextUser) {
      setUser(null);
      setJobs([]);
      await loadBusinesses(nextUser, previous?.business.manualOnly ? undefined : previous?.principal.localOwnerKey, retiring);
      return;
    }
    await retiring;
    if (disposed || generation !== authGeneration.current) return;
    setUser(fieldPrincipal);
    setChoosingBusiness(false);
    if (!fieldPrincipal) {
      switching.current = true;
      await Promise.allSettled([...notificationRegistrations.current]);
      await waitForDeviceRegistrations();
      if (generation !== authGeneration.current) return;
      await disableNativeCalls();
      if (generation !== authGeneration.current) return;
      switching.current = false;
      pauseBusinessSession(false);
      await clearBusinessSession();
      if (generation !== authGeneration.current) return;
      setJobs([]);
      setSync(emptySync);
      setAccess(signedOutAccess);
      setLoading(false);
      return;
    }
    setJobs([]);
    setAccess(checkingAccess);
    setLoading(false);
    void registerBackgroundSync().catch(() => undefined);
    void syncNow(undefined, false, true);
    };
    const hydrate = async (nextUser: FirebaseUser | null) => {
      const expectedGeneration = authGeneration.current + 1;
      try { await restore(nextUser); }
      catch (error) {
        if (disposed || expectedGeneration !== authGeneration.current) return;
        restoreOnUnlock = true;
        setLoading(false);
        setAccess(networkVerificationRequired);
        setSync(value => ({ ...value, message: error instanceof Error ? error.message : 'Unlock your phone to open saved field work.' }));
      }
    };
    const unsubscribe = onAuthStateChanged(firebaseAuth, hydrate);
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active' && restoreOnUnlock) void hydrate(firebaseAuth.currentUser);
    });
    return () => { disposed = true; unsubscribe(); foreground.remove(); };
  }, [loadBusinesses, syncNow]);

  const signedIn = Boolean(user) && !choosingBusiness;

  const registerNotificationDevice = useCallback(async (options?: { pushToken?: string; refreshNativeCalls?: boolean }) => {
    if (!signedIn || access.status !== 'approved' || switching.current) return;
    const generation = authGeneration.current;
    const expectedBusinessKey = user?.localOwnerKey;
    const registration = persistDeviceRegistration(async registration => {
      const modes = await resolveFieldAccessModes();
      if (generation !== authGeneration.current || switching.current) return;
      const results = await Promise.allSettled(modes.map(mode => apiRequest(mode === 'creditex_manual'
        ? '/api/creditex/manual-field/devices' : '/api/trade-team/devices', {
        method: 'POST', body: JSON.stringify(registration),
      }, undefined, { expectedBusinessKey })));
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    }, options, () => generation === authGeneration.current && !switching.current);
    notificationRegistrations.current.add(registration);
    try {
      await registration;
    } catch (error) {
      notificationRegistrations.current.delete(registration);
      if (generation !== authGeneration.current || switching.current) return;
      if (await handleAccessError(error, expectedBusinessKey)) return;
      setSync(value => ({ ...value, message: 'Notification registration failed. Open Account and retry notifications when connected.' }));
    } finally { notificationRegistrations.current.delete(registration); }
  }, [access.status, handleAccessError, signedIn, user?.localOwnerKey]);

  useEffect(() => {
    if (!signedIn || access.status !== 'approved') return;
    let cancelled = false;
    const generation = authGeneration.current;
    const prepare = async (foreground: boolean) => {
      if (AppState.currentState !== 'active' || switching.current) return;
      // An ordinary foreground sync reads current notification settings and
      // registers the device. A sync already running may have sampled the old
      // settings, so in that case queue a separate registration behind it.
      const alreadySyncing = foreground && isSyncInProgress();
      if (foreground) void syncNow();
      const prompted = await requestNotificationPermissionOnce();
      if (!alreadySyncing && !prompted) return;
      if (!cancelled && generation === authGeneration.current && !switching.current) await registerNotificationDevice();
    };
    const request = (foreground: boolean) => void prepare(foreground).catch(() => {
      if (!cancelled) setSync(value => ({ ...value, message: 'Open Account to enable message and call notifications.' }));
    });
    request(false);
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') request(true); });
    return () => { cancelled = true; foreground.remove(); };
  }, [access.status, registerNotificationDevice, signedIn, syncNow]);

  useEffect(() => {
    if (!signedIn) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeAllRentalSaves(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void refreshLocal(); }, 100);
    });
    return () => { unsubscribe(); if (timer) clearTimeout(timer); };
  }, [signedIn, refreshLocal]);

  useEffect(() => {
    const network = NetInfo.addEventListener((state) => {
      const online = state.isConnected !== false && state.isInternetReachable !== false;
      // NetInfo may replay an equivalent snapshot as a new object on resume.
      const previous = lastNetwork.current;
      lastNetwork.current = state;
      if (previous && previous.isConnected === state.isConnected &&
          previous.isInternetReachable === state.isInternetReachable && previous.type === state.type) return;
      setSync((value) => value.online === online ? value : { ...value, online, opening: undefined });
      if (online && signedIn && (!previous || previous.isConnected === false ||
        previous.isInternetReachable === false || previous.type !== state.type)) void syncNow();
    });
    const response = Notifications.addNotificationResponseReceivedListener(() => { void syncNow(); });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active' && signedIn && access.status !== 'approved') void syncNow();
      if (state !== 'active') setSync(value => value.opening ? { ...value, opening: undefined } : value);
    });
    const token = Notifications.addPushTokenListener(async (nextToken) => {
      if (!signedIn || switching.current) return;
      const generation = authGeneration.current;
      const state = await notificationDeviceState().catch(() => null);
      if (generation !== authGeneration.current || switching.current) return;
      const pushToken = state?.granted && !state.muted ? String(nextToken.data) : '';
      if (pushToken) await rememberPushToken(pushToken);
      else await forgetPushToken();
      if (generation !== authGeneration.current || switching.current) return;
      await registerNotificationDevice({ pushToken, refreshNativeCalls: false });
    });
    const nativeToken = subscribeNativeCallToken(() => {
      if (!signedIn || switching.current) return;
      const generation = authGeneration.current;
      void getRememberedPushToken().then(pushToken => {
        if (generation !== authGeneration.current || switching.current) return;
        return registerNotificationDevice({ pushToken, refreshNativeCalls: false });
      }).catch(() => undefined);
    });
    return () => { network(); response.remove(); foreground.remove(); token.remove(); nativeToken(); };
  }, [access.status, registerNotificationDevice, signedIn, syncNow]);

  const savedWorkOwner = useCallback(async () => {
    const expected = user?.localOwnerKey;
    if (switching.current || !expected) throw new Error('Choose your business before saving work.');
    const owner = await getLocalDataOwner();
    if (owner.key !== expected || switching.current) throw new Error('Your business changed. Reopen this job before saving.');
    return owner;
  }, [user?.localOwnerKey]);

  const saveAction = useCallback(async (action: Omit<OfflineAction, 'clientActionId'>) => {
    const owner = await savedWorkOwner();
    localWrites.current++;
    try {
      await queueAction({ ...action, clientActionId: `act-${Crypto.randomUUID()}` }, owner);
      assertLocalDataOwner(owner);
      await refreshLocal();
    } finally { localWrites.current--; }
    if (sync.online) await syncNow(undefined, true);
  }, [refreshLocal, savedWorkOwner, sync.online, syncNow]);

  const saveActionInBackground = useCallback(async (action: Omit<OfflineAction, 'clientActionId'>) => {
    const owner = await savedWorkOwner();
    localWrites.current++;
    try {
      await queueAction({ ...action, clientActionId: `act-${Crypto.randomUUID()}` }, owner);
      assertLocalDataOwner(owner);
      await refreshLocal();
    } finally { localWrites.current--; }
    if (sync.online) void syncNow(undefined, true);
  }, [refreshLocal, savedWorkOwner, sync.online, syncNow]);

  const saveUpload = useCallback(async (input: UploadInput) => {
    const owner = await savedWorkOwner();
    localWrites.current++;
    try {
      await addUpload({
      id: `upload-${Crypto.randomUUID()}`,
      work_order_id: input.workOrderId,
      local_uri: input.uri,
      file_name: input.fileName,
      content_type: input.contentType,
      size_bytes: input.sizeBytes,
      category: input.category,
      caption: input.caption,
      evidenceEnvelope: input.evidenceEnvelope,
      clearSettingKey: input.clearSettingKey,
      }, owner);
      assertLocalDataOwner(owner);
      await refreshLocal();
    } finally { localWrites.current--; }
    if (sync.online) void syncNow(undefined, true);
  }, [refreshLocal, savedWorkOwner, sync.online, syncNow]);

  const pinSignIn = useCallback(async (displayName: string, pin: string) => {
    const response = await publicApiRequest<{
      token: string;
      principal: Omit<FieldPrincipal, 'authMode' | 'localOwnerKey'>;
    }>('/api/field/session', {
      method: 'POST',
      body: JSON.stringify({
        displayName,
        pin,
        deviceId: await getDeviceId(),
        platform: MOBILE_PLATFORM,
        appVersion: APP_VERSION,
        deviceName: getDeviceName(),
      }),
    });
    await stopShiftOutside();
    const principal = await saveFieldSession(response.token, response.principal);
    switching.current = false;
    pauseBusinessSession(false);
    setChoosingBusiness(false);
    setUser(principal);
    setAccess(checkingAccess);
    setLoading(false);
    void registerBackgroundSync().catch(() => undefined);
    void syncNow();
  }, [syncNow]);

  const signOut = useCallback(async () => {
    DeviceEventEmitter.emit('tlink:call-identity-invalidated');
    switching.current = true;
    authGeneration.current++;
    await stopShiftOutside();
    await unregisterBackgroundSync().catch(() => undefined);
    await waitForActiveSync().catch(() => undefined);
    await stopNotificationRegistration();
    const fieldToken = await getFieldSessionToken();
    if (fieldToken) {
      await apiRequest('/api/field/session', { method: 'DELETE' }).catch(() => undefined);
    } else {
      const modes = await resolveFieldAccessModes().catch(() => (
        ['trade_team', 'creditex_manual'] satisfies FieldAccessMode[]
      ));
      const deviceId = await getDeviceId();
      await Promise.allSettled(modes.map((mode) =>
        mode === 'creditex_manual'
          ? apiRequest('/api/creditex/manual-field/devices', {
            method: 'DELETE',
            body: JSON.stringify({ deviceId }),
          })
          : apiRequest('/api/trade-team/devices', {
            method: 'POST',
            body: JSON.stringify({
              deviceId,
              platform: MOBILE_PLATFORM,
              appVersion: APP_VERSION,
              deviceName: getDeviceName(),
              pushToken: '',
              voipPushToken: '',
              nativeCallCapable: false,
              pushProvider: MOBILE_PLATFORM === 'ios' ? 'apns' : 'fcm',
            }),
          })
      ));
    }
    await Notifications.unregisterForNotificationsAsync()
      .catch(() => undefined);
    await Promise.allSettled([Notifications.dismissAllNotificationsAsync(), Notifications.clearLastNotificationResponseAsync()]);
    await purgeLocalData();
    await forgetPushToken();
    await clearFieldSession();
    await clearBusinessSession();
    await firebaseSignOut();
    setUser(null);
    setJobs([]);
    setBusinesses([]);
    setSync(emptySync);
    setAccess(signedOutAccess);
  }, [stopNotificationRegistration]);

  const updatePersonalName = useCallback(async (name: string) => {
    if (!user || switching.current) throw new Error('Open your business before updating your name.');
    const generation = authGeneration.current;
    const identityUid = firebaseAuth.currentUser?.uid;
    const isCurrent = () => generation === authGeneration.current && !switching.current
      && (user.authMode === 'field_pin' || firebaseAuth.currentUser?.uid === identityUid);
    const result = await apiRequest<{ ok: boolean; name: string; isOwner: boolean }>('/api/trade-personal-profile', {
      method: 'PATCH', body: JSON.stringify({ name }),
    }, undefined, { expectedBusinessKey: user.localOwnerKey });
    if (!isCurrent()) throw new Error('Your business changed. Reopen Account to update your name.');
    const displayName = result.name || user.businessName;
    if (user.authMode === 'field_pin') await updateFieldPrincipalDisplayName(displayName, user.localOwnerKey, isCurrent);
    else {
      if (!identityUid) throw new Error('Your business changed. Reopen Account to update your name.');
      await updateBusinessPersonalName(identityUid, user.localOwnerKey, result.name, isCurrent);
    }
    if (!isCurrent()) throw new Error('Your business changed. Reopen Account to update your name.');
    setUser(current => current?.localOwnerKey === user.localOwnerKey ? { ...current, displayName } : current);
    return result.name;
  }, [user]);

  const requestSync = useCallback(() => syncNow(), [syncNow]);
  const value = useMemo<AppValue>(() => ({
    user,
    loading,
    openingDay,
    setOpeningDay,
    access,
    jobs,
    sync,
    refreshLocal,
    syncNow: requestSync,
    findJob: getJob,
    saveAction,
    saveActionInBackground,
    saveUpload,
    pinSignIn,
    signOut,
    updatePersonalName,
    waitForNotificationRegistrations,
    businesses, choosingBusiness, businessError, chooseBusiness, openBusinessChooser, cancelBusinessChooser, retryBusinesses,
  }), [user, loading, openingDay, access, jobs, sync, refreshLocal, requestSync, saveAction, saveActionInBackground, saveUpload, pinSignIn, signOut, updatePersonalName,
    businesses, choosingBusiness, businessError, chooseBusiness, openBusinessChooser, cancelBusinessChooser, retryBusinesses, waitForNotificationRegistrations]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider.');
  return value;
}

export function readableAuthError(error: unknown) {
  if (error instanceof ApiError) return error.message;
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
  if (code.includes('invalid-credential')) return 'The email or password is not correct.';
  if (code.includes('too-many-requests')) return 'Too many attempts. Wait a little and try again.';
  if (code.includes('network-request-failed')) return 'No connection. Sign in again when reception returns.';
  return 'Sign in could not be completed. Check the details and try again.';
}
