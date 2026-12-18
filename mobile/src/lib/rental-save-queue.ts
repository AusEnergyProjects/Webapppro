import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { rentalAssessorMetadataField } from '../../../src/lib/rental-assessor-workflow.mjs';

import { ApiError, apiRequest } from '@/lib/api';
import { firebaseAuth } from '@/lib/auth';
import { assertLocalDataOwner, getLocalDataOwner, readRentalSetting, rentalQueueSettings, rentalResultSettingKey,
  subscribeLocalDataOwner, writeRentalSetting, type LocalDataOwner } from '@/lib/database';
import { captureSessionId, type observeLocation, type observedTime } from '@/lib/evidence';
import { getFieldPrincipal } from '@/lib/field-session';
import { getBusinessSession } from '@/lib/business-session';
import { RENTAL_ADVERSE_OUTCOMES, type RentalAssessmentEvidence, type RentalAssessmentFinding, type RentalAssessmentItem,
  type RentalAssessmentModule, type RentalAssessmentResult } from '@/lib/rental-inspection';

import { purgeRentalDocuments, restoreRentalDocumentAccess } from '@/lib/rental-document-attachments';

const ENDPOINT = '/api/trade-rental-inspections';
const PREFIX = 'rental-save:';
const PHOTO_DIRECTORY = new Directory(Paths.document, 'rental-save-photos');
// Fifty new photos remain below 25 MiB, leaving room within the existing 32 MiB report limit.
const MAX_RENTAL_PHOTO_BYTES = 500 * 1024;
const RENTAL_IMAGE_ATTEMPTS = [[1600, 0.68], [1600, 0.56], [1400, 0.64], [1200, 0.64], [1000, 0.60]] as const;

export type RentalQueuedPhoto = {
  purpose?: string;
  uri: string; width: number; height: number;
  source?: 'in_app_camera' | 'native_file_upload';
  capture: ReturnType<typeof observedTime>;
  location: Awaited<ReturnType<typeof observeLocation>> | null;
  locationPending?: boolean;
  mediaId?: string;
  clientUploadId?: string;
  captureSessionId?: string;
  prepared?: { uri: string; name: string; envelope: string; size: number };
};
type PhotoCheckpoint = RentalQueuedPhoto & {
  clientUploadId: string;
  captureSessionId: string;
  prepared?: { uri: string; name: string; envelope: string; size: number };
  linked?: boolean;
};
export type RentalSaveInput = {
  workOrderId: string;
  body: Record<string, unknown>;
  module: RentalAssessmentModule;
  baseItem?: RentalAssessmentItem | null;
  baseFinding?: RentalAssessmentFinding | null;
  draftKey: string;
  draftSnapshot: unknown;
  sourceDraftSnapshot?: unknown;
  photos?: RentalQueuedPhoto[];
  purpose?: string;
};
export type RentalSaveRecord = Omit<RentalSaveInput, 'photos'> & {
  schemaVersion: 1;
  id: string;
  ownerKey: string;
  createdAt: number;
  status: 'queued' | 'syncing' | 'retry' | 'conflict' | 'succeeded';
  error: string;
  errorCode?: string;
  photos: PhotoCheckpoint[];
  savedItem?: RentalAssessmentItem;
  savedFinding?: RentalAssessmentFinding | null;
  answerSaved?: boolean;
  finish?: { reviewed: RentalAssessmentResult; dependencyIds: string[]; email: boolean; recipientEmail: string; issueReport?: boolean; confirmCredential?: boolean };
  photoRemoval?: { sourceSaveId?: string; uri?: string; evidenceId?: string; baseEvidence?: RentalAssessmentEvidence };
};
export type RentalSaveState = {
  records: RentalSaveRecord[];
  pending: number;
  conflicts: number;
  result: RentalAssessmentResult | null;
};

export class RentalSaveQueueError extends Error {
  constructor(message: string, public readonly code: string) { super(message); }
}
class RentalPhotoLocationPendingError extends Error {}

const listeners = new Map<string, Set<() => void>>();
const allListeners = new Set<() => void>();
const localGates = new Map<string, Promise<unknown>>();
const recordWriteGates = new Map<string, Promise<unknown>>();
const jobGates = new Map<string, Promise<unknown>>();
const imagePreparationGate = new Map<string, Promise<unknown>>();
const workers = new Map<string, Promise<void>>();
const finalizing = new Set<string>();
const requests = new Map<AbortController, string>();
const deletedJobs = new Map<string, symbol>();

subscribeLocalDataOwner(() => {
  for (const controller of requests.keys()) controller.abort();
  deletedJobs.clear();
  for (const subscribers of listeners.values()) for (const listener of subscribers) listener();
});

function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
function jobKey(owner: LocalDataOwner, workOrderId: string) { return `${owner.epoch}:${owner.key}:${workOrderId}`; }
function recordKey(record: RentalSaveRecord) { return `${PREFIX}${encodeURIComponent(record.ownerKey)}:${record.id}`; }
function photoLocationKey(workOrderId: string, uri: string) { return `rental-photo-location:${workOrderId}:${encodeURIComponent(uri)}`; }
function assertJobAvailable(owner: LocalDataOwner, workOrderId: string) {
  assertLocalDataOwner(owner);
  if (deletedJobs.has(jobKey(owner, workOrderId))) throw new RentalSaveQueueError('This job has been deleted.', 'RENTAL_JOB_DELETED');
}

/** Capture-time GPS can finish after the assessor has moved to the next check. */
export async function rememberRentalPhotoLocation(workOrderId: string, uri: string, location: NonNullable<RentalQueuedPhoto['location']>, owner: LocalDataOwner) {
  await serial(localGates, jobKey(owner, workOrderId), async () => {
    await checkOwner(owner);
    assertJobAvailable(owner, workOrderId);
    await writeRentalSetting(owner, photoLocationKey(workOrderId, uri), JSON.stringify(location));
  });
  emit(workOrderId);
  // A running worker may have just marked this photo as waiting for GPS. Resume after that attempt ends.
  void (workers.get(jobKey(owner, workOrderId)) || Promise.resolve()).catch(() => undefined)
    .then(() => processRentalSaveQueue(workOrderId)).catch(() => undefined);
}

async function serial<T>(gates: Map<string, Promise<unknown>>, key: string, task: () => Promise<T>): Promise<T> {
  const previous = gates.get(key) || Promise.resolve();
  const running = previous.catch(() => undefined).then(task);
  gates.set(key, running);
  try { return await running; }
  finally { if (gates.get(key) === running) gates.delete(key); }
}

async function ownerNow() {
  const owner = await getLocalDataOwner();
  await checkOwner(owner);
  return owner;
}

async function checkOwner(owner: LocalDataOwner) {
  assertLocalDataOwner(owner);
  const principal = await getFieldPrincipal();
  assertLocalDataOwner(owner);
  const business = firebaseAuth.currentUser ? await getBusinessSession(firebaseAuth.currentUser.uid) : null;
  const current = principal?.localOwnerKey || business?.principal.localOwnerKey || '';
  if (!current || current !== owner.key) throw new RentalSaveQueueError('The signed-in account changed. Your save has stopped.', 'RENTAL_OWNER_CHANGED');
}

function emit(workOrderId: string) {
  for (const listener of listeners.get(workOrderId) || []) listener();
  for (const listener of allListeners) listener();
}

export function subscribeAllRentalSaves(listener: () => void) {
  allListeners.add(listener);
  return () => { allListeners.delete(listener); };
}

export async function listPendingRentalSaves() {
  return (await recordsFor(await ownerNow())).filter((entry) => entry.status !== 'succeeded');
}

export function subscribeRentalSaves(workOrderId: string, listener: () => void) {
  const subscribers = listeners.get(workOrderId) || new Set<() => void>();
  subscribers.add(listener);
  listeners.set(workOrderId, subscribers);
  return () => { subscribers.delete(listener); if (!subscribers.size) listeners.delete(workOrderId); };
}

async function recordsFor(owner: LocalDataOwner, workOrderId?: string): Promise<RentalSaveRecord[]> {
  const rows = await rentalQueueSettings(owner);
  return rows.map(({ value }) => {
    const record = JSON.parse(value) as RentalSaveRecord;
    if (record.schemaVersion !== 1 || !record.id || !record.workOrderId || !record.draftKey || !record.ownerKey || !Array.isArray(record.photos)) {
      throw new RentalSaveQueueError('A saved rental answer could not be read. Keep this device and contact support.', 'RENTAL_QUEUE_INVALID');
    }
    return record;
  }).filter((record) => record.ownerKey === owner.key && (!workOrderId || record.workOrderId === workOrderId))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

async function persist(owner: LocalDataOwner, record: RentalSaveRecord) {
  await serial(recordWriteGates, jobKey(owner, record.workOrderId), async () => {
    await checkOwner(owner);
    assertJobAvailable(owner, record.workOrderId);
    await writeRentalSetting(owner, recordKey(record), JSON.stringify(record));
  });
  emit(record.workOrderId);
}

async function cachedResult(owner: LocalDataOwner, workOrderId: string) {
  const raw = await readRentalSetting(owner, rentalResultSettingKey(owner, workOrderId));
  return raw ? JSON.parse(raw) as RentalAssessmentResult : null;
}

async function cacheResult(owner: LocalDataOwner, workOrderId: string, result: RentalAssessmentResult) {
  if (!result.inspection) return;
  await serial(localGates, jobKey(owner, workOrderId), async () => {
    await checkOwner(owner);
    assertJobAvailable(owner, workOrderId);
    const previous = await cachedResult(owner, workOrderId);
    if (previous?.inspection && previous.inspection.id === result.inspection!.id
      && previous.inspection.revision > result.inspection!.revision) return;
    await writeRentalSetting(owner, rentalResultSettingKey(owner, workOrderId), JSON.stringify(result));
  });
  emit(workOrderId);
}

export async function cacheRentalResult(workOrderId: string, result: RentalAssessmentResult) {
  const snapshot = copy(result);
  const owner = await ownerNow();
  await cacheResult(owner, workOrderId, snapshot);
}

export async function loadRentalResult(workOrderId: string) {
  const owner = await ownerNow();
  const result = await request(owner, workOrderId);
  const latest = await cachedResult(owner, workOrderId);
  await checkOwner(owner);
  return latest || result;
}

export async function getRentalSaveState(workOrderId: string): Promise<RentalSaveState> {
  const owner = await ownerNow();
  const records = await recordsFor(owner, workOrderId);
  const result = await cachedResult(owner, workOrderId);
  await checkOwner(owner);
  return { records, result, pending: records.filter((r) => r.status !== 'succeeded').length,
    conflicts: records.filter((r) => r.status === 'conflict').length };
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]));
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => key in right && equal(left[key], right[key]));
}

export async function enqueueRentalSave(input: RentalSaveInput): Promise<RentalSaveRecord> {
  // Capture before the first await. Later UI edits cannot change queued answers, photos or their identities.
  const snapshot = copy(input);
  if (!snapshot.workOrderId || !snapshot.draftKey || !snapshot.module?.id || snapshot.body.moduleId !== snapshot.module.id
    || !['save_item', 'save_module_answers'].includes(String(snapshot.body.action))) {
    throw new RentalSaveQueueError('This answer cannot be queued without its assessment identity.', 'RENTAL_SAVE_INVALID');
  }
  if (snapshot.body.action === 'save_module_answers') {
    const patch = object(snapshot.body.answers);
    const fields = Object.keys(patch);
    if (!fields.length || fields.some((key) => {
      if (key === 'roomRoster' && snapshot.module.key === 'minimum_standards') return false;
      const original = snapshot.module.template.metadataFields.find((field) => field.key === key);
      const field = original && rentalAssessorMetadataField(original);
      return !field || field.source === 'team_profile' || field.source === 'automatic'
        || (field.phase === 'final' && patch[key] !== false);
    })) {
      throw new RentalSaveQueueError('Final declarations must be saved after the assessment has synced.', 'RENTAL_FINAL_ANSWERS_REQUIRE_SYNC');
    }
  }

  const owner = await ownerNow();
  assertJobAvailable(owner, snapshot.workOrderId);
  const record = await serial(localGates, jobKey(owner, snapshot.workOrderId), async () => {
    await checkOwner(owner);
    if (finalizing.has(jobKey(owner, snapshot.workOrderId))) throw pendingError();
    const existing = await recordsFor(owner, snapshot.workOrderId);
    for (const finish of existing.filter((entry) => entry.finish && entry.status !== 'succeeded')) {
      if (finish.finish?.issueReport === false && finish.module.id !== snapshot.module.id) continue;
      finish.status = 'conflict';
      finish.error = 'The assessment was edited after Finish was requested. Review it and finish again.';
      await persist(owner, finish);
    }
    const pending = existing.find((entry) => entry.draftKey === snapshot.draftKey && entry.status !== 'succeeded');
    if (pending) {
      if (equal(pending.body, snapshot.body) && equal(pending.draftSnapshot, snapshot.draftSnapshot)) return pending;
      throw new RentalSaveQueueError('This answer is already saved on the phone. Let it sync before changing it.', 'RENTAL_ANSWER_PENDING');
    }
    const created: RentalSaveRecord = { ...snapshot, schemaVersion: 1, id: Crypto.randomUUID(), ownerKey: owner.key,
      createdAt: Math.max(Date.now(), ...existing.map((entry) => entry.createdAt + 1)), status: 'queued', error: '',
      photos: (snapshot.photos || []).map((photo) => ({ ...photo, clientUploadId: photo.clientUploadId || Crypto.randomUUID(), captureSessionId: photo.captureSessionId || captureSessionId() })) };
    await persist(owner, created);
    return created;
  });
  void processRentalSaveQueue(snapshot.workOrderId).catch(() => undefined);
  return copy(record);
}

/** Remove only this assessment link. Uploaded originals remain in the job files. */
export async function enqueueRentalPhotoRemoval(input: { workOrderId: string; module: RentalAssessmentModule;
  evidenceId?: string; sourceSaveId?: string; uri?: string; reviewed?: RentalAssessmentResult }) {
  const snapshot = copy(input);
  if (!snapshot.module?.id || !snapshot.workOrderId || (!snapshot.evidenceId && (!snapshot.sourceSaveId || !snapshot.uri))) {
    throw new RentalSaveQueueError('The photo reference is unavailable. Reopen this assessment.', 'RENTAL_SAVE_INVALID');
  }
  if (!['draft', 'not_started'].includes(snapshot.module.status)) throw conflict('This assessment is completed or locked. Reopen it before removing a photo.');
  const owner = await ownerNow();
  const record = await serial(localGates, jobKey(owner, snapshot.workOrderId), async () => {
    await checkOwner(owner); assertJobAvailable(owner, snapshot.workOrderId);
    if (finalizing.has(jobKey(owner, snapshot.workOrderId))) throw pendingError();
    const records = await recordsFor(owner, snapshot.workOrderId);
    const reviewed = snapshot.reviewed || await cachedResult(owner, snapshot.workOrderId);
    const reviewedModule = reviewed?.modules?.find((entry) => entry.id === snapshot.module.id);
    const baseEvidence = reviewedModule?.revision === snapshot.module.revision
      ? reviewed?.evidence?.find((entry) => entry.id === snapshot.evidenceId && entry.moduleId === snapshot.module.id && entry.status === 'active') : undefined;
    const baseItem = baseEvidence && reviewed?.items?.find((entry) => entry.id === baseEvidence.itemId && entry.moduleId === snapshot.module.id);
    const baseFinding = baseItem && reviewed?.findings?.find((entry) => entry.itemId === baseItem.id);
    const prior = records.find((entry) => entry.photoRemoval && entry.status !== 'succeeded'
      && entry.photoRemoval.evidenceId === snapshot.evidenceId && entry.photoRemoval.sourceSaveId === snapshot.sourceSaveId
      && entry.photoRemoval.uri === snapshot.uri);
    if (prior) {
      if (prior.status === 'conflict') {
        prior.module = snapshot.module; prior.baseItem = baseItem; prior.baseFinding = baseItem ? baseFinding || null : undefined;
        prior.photoRemoval = { ...prior.photoRemoval, baseEvidence: baseItem ? baseEvidence : undefined };
        prior.status = 'queued'; prior.error = ''; prior.errorCode = ''; await persist(owner, prior);
      }
      return prior;
    }
    if (snapshot.sourceSaveId && !records.some((entry) => entry.id === snapshot.sourceSaveId
      && entry.module.id === snapshot.module.id && entry.photos.some((photo) => photo.uri === snapshot.uri))) {
      throw conflict('This photo finished syncing. Reopen its question and remove the saved photo.');
    }
    for (const finish of records.filter((entry) => entry.finish && entry.status !== 'succeeded')) {
      finish.status = 'conflict'; finish.error = 'The assessment evidence changed after Finish was requested. Review it and finish again.';
      await persist(owner, finish);
    }
    const created: RentalSaveRecord = { schemaVersion: 1, id: Crypto.randomUUID(), ownerKey: owner.key,
      workOrderId: snapshot.workOrderId, module: snapshot.module, body: { action: 'unlink_evidence' },
      draftKey: `remove-photo:${snapshot.evidenceId || snapshot.sourceSaveId + ':' + snapshot.uri}`, draftSnapshot: null,
      createdAt: Math.max(Date.now(), ...records.map((entry) => entry.createdAt + 1)), status: 'queued', error: '', photos: [],
      baseItem, baseFinding: baseItem ? baseFinding || null : undefined,
      photoRemoval: { evidenceId: snapshot.evidenceId, sourceSaveId: snapshot.sourceSaveId, uri: snapshot.uri,
        baseEvidence: baseItem ? baseEvidence : undefined } };
    await persist(owner, created); return created;
  });
  void processRentalSaveQueue(snapshot.workOrderId).catch(() => undefined);
  return copy(record);
}

/** The assessor authorises completion of this snapshot, not any later office edits. */
export async function enqueueRentalFinish(input: { workOrderId: string; module: RentalAssessmentModule;
  reviewed: RentalAssessmentResult; email: boolean; recipientEmail: string; issueReport?: boolean; confirmCredential?: boolean }) {
  const snapshot = copy(input);
  const owner = await ownerNow();
  const record = await serial(localGates, jobKey(owner, input.workOrderId), async () => {
    await checkOwner(owner);
    if (finalizing.has(jobKey(owner, input.workOrderId))) throw pendingError();
    const existing = await recordsFor(owner, input.workOrderId);
    const prior = existing.find((entry) => entry.finish && entry.status !== 'succeeded'
      && (entry.module.id === snapshot.module.id || entry.finish.issueReport !== false));
    if (prior && prior.status !== 'conflict') return prior;
    if (existing.some((entry) => !entry.finish && entry.status === 'conflict'
      && (snapshot.issueReport !== false || entry.module.id === snapshot.module.id))) throw conflict('Open the saved answer that needs review before finishing. Your photos are retained.');
    if (prior) await writeRentalSetting(owner, recordKey(prior), null);
    const created: RentalSaveRecord = { schemaVersion: 1, id: Crypto.randomUUID(), ownerKey: owner.key,
      workOrderId: snapshot.workOrderId, module: snapshot.module,
      body: { action: 'finish_report', moduleId: snapshot.module.id }, draftKey: `finish:${snapshot.module.id}`,
      draftSnapshot: null, createdAt: Math.max(Date.now(), ...existing.map((entry) => entry.createdAt + 1)),
      status: 'queued', error: '', photos: [],
      finish: { reviewed: snapshot.reviewed, dependencyIds: existing.filter((entry) => !entry.finish
        && (snapshot.issueReport !== false || entry.module.id === snapshot.module.id)).map((entry) => entry.id),
        email: snapshot.email, recipientEmail: snapshot.recipientEmail, issueReport: snapshot.issueReport !== false, confirmCredential: snapshot.confirmCredential === true } };
    await persist(owner, created);
    return created;
  });
  void processRentalSaveQueue(input.workOrderId).catch(() => undefined);
  return copy(record);
}

function assertReviewedFinish(record: RentalSaveRecord, current: RentalAssessmentResult, dependencies: RentalSaveRecord[]) {
  const reviewed = record.finish!.reviewed;
  const inScope = (entry: { moduleId: string }) => record.finish!.issueReport !== false || entry.moduleId === record.module.id;
  const expectedItems = new Map((reviewed.items || []).filter(inScope).map((item) => [item.id, item.revision]));
  const expectedFindings = new Map((reviewed.findings || []).filter(inScope).map((finding) => [finding.id, finding.revision]));
  const scopedDependencies = dependencies.filter((entry) => record.finish!.issueReport !== false || entry.module.id === record.module.id);
  for (const dependency of scopedDependencies) {
    if (dependency.savedItem) expectedItems.set(dependency.savedItem.id, dependency.savedItem.revision);
    if (dependency.savedFinding) expectedFindings.set(dependency.savedFinding.id, dependency.savedFinding.revision);
  }
  if ((current.items || []).filter(inScope).length !== expectedItems.size || (current.items || []).filter(inScope).some((item) => expectedItems.get(item.id) !== item.revision)
    || (current.findings || []).filter(inScope).length !== expectedFindings.size || (current.findings || []).filter(inScope).some((finding) => expectedFindings.get(finding.id) !== finding.revision)) {
    throw conflict('An answer changed after you requested Finish. Review the assessment and finish again.');
  }
  const expectedEvidence = new Set((reviewed.evidence || []).filter((entry) => inScope(entry) && entry.status === 'active').map((entry) => entry.jobMediaId + ':' + entry.itemId));
  for (const dependency of scopedDependencies) for (const photo of dependency.photos) {
    if (photo.linked && dependency.savedItem) expectedEvidence.add(photo.mediaId + ':' + dependency.savedItem.id);
  }
  for (const dependency of scopedDependencies.filter((entry) => entry.photoRemoval && entry.status === 'succeeded')) {
    const removal = dependency.photoRemoval!;
    const removed = removal.baseEvidence || reviewed.evidence?.find((entry) => entry.id === removal.evidenceId);
    if (removed) expectedEvidence.delete(removed.jobMediaId + ':' + removed.itemId);
  }
  const activeEvidence = (current.evidence || []).filter((entry) => inScope(entry) && entry.status === 'active');
  if (activeEvidence.length !== expectedEvidence.size || activeEvidence.some((entry) => !expectedEvidence.has(entry.jobMediaId + ':' + entry.itemId))) {
    throw conflict('The report evidence changed after Finish was requested. Review it and finish again.');
  }
  for (const original of reviewed.modules || []) {
    if (record.finish!.issueReport === false && original.id !== record.module.id) continue;
    const latest = current.modules?.find((entry) => entry.id === original.id);
    if (!latest || !equal(original.template, latest.template)) throw conflict('The assessment scope changed. Review it and finish again.');
    const expected = { ...original.answers };
    for (const dependency of dependencies.filter((entry) => entry.module.id === original.id && entry.body.action === 'save_module_answers')) Object.assign(expected, object(dependency.body.answers));
    for (const field of original.template.metadataFields.map(rentalAssessorMetadataField)) {
      if (field.phase === 'final' || field.source === 'team_profile' || field.source === 'automatic') continue;
      if (!equal(expected[field.key] ?? '', latest.answers[field.key] ?? '')) throw conflict('Property details changed after Finish was requested. Review them and finish again.');
    }
  }
}

async function processFinish(owner: LocalDataOwner, record: RentalSaveRecord, initial: RentalAssessmentResult) {
  const finish = record.finish!;
  const gate = jobKey(owner, record.workOrderId);
  finalizing.add(gate);
  try {
    let result = initial;
    if (await finishAlreadyConfirmed(record, result)) return;
    const dependencies = (await recordsFor(owner, record.workOrderId)).filter((entry) => finish.dependencyIds.includes(entry.id));
    assertReviewedFinish(record, result, dependencies);
    let assessmentModule = result.modules?.find((entry) => entry.id === record.module.id);
    if (!assessmentModule) throw conflict('The assessment is no longer available.');
    if (assessmentModule.status !== 'complete') {
      // Only declarations explicitly authorised in the Finish dialog may be saved.
      const answers = Object.fromEntries(assessmentModule.template.metadataFields.filter((field) =>
        (['coverageConfirmed', 'assessorDeclaration'].includes(field.key) || finish.confirmCredential === true && field.key === 'credentialConfirmed') && field.type === 'checkbox').map((field) => [field.key, true]));
      if (Object.entries(answers).some(([key, value]) => assessmentModule!.answers[key] !== value)) {
        result = await request(owner, record.workOrderId, { action: 'save_module_answers', moduleId: assessmentModule.id,
          expectedRevision: assessmentModule.revision, answers });
        assessmentModule = result.modules!.find((entry) => entry.id === record.module.id)!;
      }
      const completion = result.completion?.[assessmentModule.id];
      if (!completion?.complete) throw conflict(completion?.blockers[0]?.label || 'Review the outstanding property checks.');
      result = await request(owner, record.workOrderId, { action: 'complete_module', moduleId: assessmentModule.id, expectedRevision: assessmentModule.revision });
    }
    let reportId = result.reports?.find((entry) => entry.status === 'issued'
      && (!result.correction || entry.id === result.inspection?.issuedReportId))?.id;
    if (finish.issueReport !== false && !reportId && result.inspection?.status === 'issuing') {
      throw new ApiError('Your report is still being prepared. Finishing will retry automatically.', 503, 'RENTAL_REPORT_ISSUING');
    }
    if (finish.issueReport !== false && !reportId && result.permissions?.canIssue && result.modules?.every((entry) => entry.status === 'complete')) {
      result = await request(owner, record.workOrderId, { action: 'issue_report', expectedInspectionRevision: result.inspection?.revision,
        ...(finish.reviewed.correction ? { correctionId: finish.reviewed.correction.id, expectedRecipientEmail: finish.email ? finish.recipientEmail : undefined } : {}) });
      reportId = result.issuedReport?.reportId || result.reports?.find((entry) => entry.status === 'issued'
        && (!result.correction || entry.id === result.inspection?.issuedReportId))?.id;
      if (!reportId) throw new Error('The report is still being prepared. Delivery will retry.');
    }
    if (finish.email) {
      if (!reportId) throw conflict('The other required assessment modules must be completed before the report can be emailed.');
      const correction = finish.reviewed.correction;
      if (correction && (result.inspection?.id !== correction.id || result.inspection.issuedReportId !== reportId
        || reportId === correction.sourceReportId)) {
        throw conflict('The new report version could not be confirmed. Review it before emailing.');
      }
      // Issuance closes canIssue. Existing report-sharing access remains current;
      // the email endpoint independently checks the report, assessor and recipient.
      if (!result.permissions?.canRevokeLink) throw new ApiError('Your current Team access does not allow report delivery.', 403, 'REPORT_PERMISSION_REQUIRED');
      // Current servers submit the revision during issuance. Older servers and interrupted sends still need this step.
      if (!correction || !await finishAlreadyConfirmed(record, result)) {
        result = await request(owner, record.workOrderId, { action: 'email_report', reportId, expectedRecipientEmail: finish.recipientEmail });
      }
    }
    await cacheResult(owner, record.workOrderId, result);
  } finally { finalizing.delete(gate); }
}

async function finishAlreadyConfirmed(record: RentalSaveRecord, result: RentalAssessmentResult) {
  const finish = record.finish;
  if (!finish || !result.inspection || result.inspection.id !== finish.reviewed.inspection?.id
    || result.inspection.revision < (finish.reviewed.inspection?.revision || 0)
    || !result.modules?.some((entry) => entry.id === record.module.id && entry.status === 'complete')) return false;
  if (finish.issueReport === false && !finish.email) return true;
  const reportId = result.inspection.issuedReportId;
  if (result.inspection.status !== 'issued' || !reportId || !result.reports?.some((entry) => entry.id === reportId && entry.status === 'issued')) return false;
  if (!finish.email) return true;
  const delivery = result.reportDelivery;
  if (delivery?.status !== 'accepted' || delivery.reportId !== reportId || !delivery.recipientSha256) return false;
  const recipientHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, finish.recipientEmail.trim().toLowerCase());
  return delivery.recipientSha256 === recipientHash;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function conflict(message = 'This answer changed elsewhere. Review the saved answer before retrying.') {
  return new RentalSaveQueueError(message, 'RENTAL_SAVE_CONFLICT');
}

function missingCredentialCode(code = '', message = '') {
  if (['RENTAL_MODULE_CREDENTIAL_REQUIRED', 'RENTAL_ITEM_CREDENTIAL_REQUIRED'].includes(code)) return code;
  if (code) return '';
  // Older releases retained only these server messages. Never infer recovery from a general credential/CAS error.
  if (message === 'The assigned assessor needs a current matching credential and supporting team document before this module can be completed.') return 'RENTAL_MODULE_CREDENTIAL_REQUIRED';
  if (/^[^\r\n]+: marking this result as meeting the standard needs the assigned assessor's current (?:electrician licence|gasfitting credential|smoke alarm qualification)\. Choose Specialist verification needed to save observations and photos for a professional to check\.$/.test(message)) return 'RENTAL_ITEM_CREDENTIAL_REQUIRED';
  return '';
}

function canRetryCredentialSave(record: RentalSaveRecord) {
  return !record.finish && record.body.action === 'save_item' && Boolean(missingCredentialCode(record.errorCode, record.error));
}
function pendingError() {
  return new RentalSaveQueueError('Answers or photos are still saving. Let them sync before completing or changing this assessment.', 'RENTAL_SAVES_PENDING');
}

async function request(owner: LocalDataOwner, workOrderId: string, body?: Record<string, unknown>) {
  await checkOwner(owner);
  assertJobAvailable(owner, workOrderId);
  const controller = new AbortController();
  requests.set(controller, jobKey(owner, workOrderId));
  try {
    const result = await apiRequest<RentalAssessmentResult>(body ? ENDPOINT : `${ENDPOINT}?workOrderId=${encodeURIComponent(workOrderId)}`,
      body ? { method: 'POST', body: JSON.stringify({ ...body, workOrderId }), signal: controller.signal }
        : { signal: controller.signal }, undefined,
      body && ['issue_report', 'email_report'].includes(String(body.action)) ? { operation: 'report' } : {});
    await checkOwner(owner);
    assertJobAvailable(owner, workOrderId);
    await cacheResult(owner, workOrderId, result);
    return result;
  } finally { requests.delete(controller); }
}

function currentModule(record: RentalSaveRecord, result: RentalAssessmentResult) {
  const assessmentModule = result.modules?.find((entry) => entry.id === record.module.id);
  if (!assessmentModule || assessmentModule.key !== record.module.key || !equal(assessmentModule.template, record.module.template)) throw conflict('The assessment template changed. Review this locally saved answer before continuing.');
  if (!['draft', 'not_started'].includes(assessmentModule.status)) throw conflict('This assessment is completed or locked. Reopen it before changing this answer.');
  return assessmentModule;
}

function currentItem(record: RentalSaveRecord, result: RentalAssessmentResult) {
  return result.items?.find((item) => item.moduleId === record.module.id && item.sectionKey === record.body.sectionKey
    && item.checkKey === record.body.checkKey && item.instanceKey === record.body.instanceKey);
}

function matchesFields(current: unknown, expected: unknown, keys: string[]) {
  const left = object(current), right = object(expected);
  return keys.every((key) => equal(left[key] ?? '', right[key] ?? ''));
}

function answerMatches(record: RentalSaveRecord, item: RentalAssessmentItem | undefined, finding: RentalAssessmentFinding | undefined) {
  if (!item || !matchesFields(item, record.body, ['locationLabel', 'outcome', 'publicNotes', 'internalNotes', 'sortOrder'])) return false;
  // Credential details are supplied by the server, never inferred by the offline worker.
  const response = { ...object(record.body.response) }, savedResponse = { ...item.response };
  for (const key of ['credentialVerified', 'credentialNumber', 'credentialType']) { delete response[key]; delete savedResponse[key]; }
  if (!equal(response, savedResponse)) return false;
  if (!RENTAL_ADVERSE_OUTCOMES.has(item.outcome)) return !finding || finding.status === 'compliant';
  const desired = object(record.body.finding);
  if (!finding || !matchesFields(finding, desired, ['title', 'description', 'standardReference', 'severity', 'tradeCategory', 'recommendedAction', 'scopeSummary', 'quantityMilli', 'unitLabel', 'internalNotes'])) return false;
  const details = object(desired.details);
  return Object.keys(details).every((key) => equal(finding.details[key], details[key]));
}

function metadataReplayRule(assessmentModule: RentalAssessmentModule, key: string, value: unknown) {
  const original = assessmentModule.template.metadataFields.find((field) => field.key === key);
  const field = original && rentalAssessorMetadataField(original);
  if (field?.source === 'team_profile' || field?.source === 'automatic'
    || (assessmentModule.key === 'minimum_standards' && key === 'credentialConfirmed')) return 'derived';
  return field?.phase === 'final' && value === true ? 'invalidate' : null;
}

function metadataEqual(assessmentModule: RentalAssessmentModule, key: string, left: unknown, right: unknown) {
  // Server normalisation fills absent fields after the first save. That is not another assessor's edit.
  const empty = assessmentModule.template.metadataFields.find((field) => field.key === key)?.type === 'checkbox' ? false : '';
  return equal(left ?? empty, right ?? empty);
}

async function saveAnswer(owner: LocalDataOwner, record: RentalSaveRecord, result: RentalAssessmentResult) {
  const assessmentModule = currentModule(record, result);
  if (record.body.action === 'save_module_answers') {
    const patch = { ...object(record.body.answers) };
    const invalidated = new Set<string>();
    for (const key of Object.keys(patch)) {
      const rule = metadataReplayRule(assessmentModule, key, patch[key]);
      if (rule === 'derived') {
        delete patch[key];
      } else if (rule === 'invalidate') {
        // Older frozen forms allowed these into the background queue. Require a fresh declaration after delivery.
        patch[key] = false;
        invalidated.add(key);
      }
    }
    const keys = Object.keys(patch);
    if (!keys.every((key) => metadataEqual(assessmentModule, key, assessmentModule.answers[key], patch[key]))) {
      if (keys.some((key) => !invalidated.has(key) && !metadataEqual(assessmentModule, key, assessmentModule.answers[key], record.module.answers[key]) && !metadataEqual(assessmentModule, key, assessmentModule.answers[key], patch[key]))) throw conflict('An assessment detail changed elsewhere. Review it before saving.');
      result = await request(owner, record.workOrderId, { ...record.body, answers: patch, expectedRevision: assessmentModule.revision });
    }
    record.answerSaved = true;
    await persist(owner, record);
    return result;
  }
  let item = currentItem(record, result);
  let finding = result.findings?.find((entry) => entry.itemId === item?.id);
  if (record.answerSaved) {
    if (!item || item.revision !== record.savedItem?.revision || (finding?.revision || 0) !== (record.savedFinding?.revision || 0)) throw conflict();
  } else {
    if (!answerMatches(record, item, finding)) {
      if ((item?.revision || 0) !== (record.baseItem?.revision || 0) || (finding?.revision || 0) !== (record.baseFinding?.revision || 0)
        || (record.baseItem?.id && item?.id !== record.baseItem.id) || (record.baseFinding?.id && finding?.id !== record.baseFinding.id)) throw conflict();
      result = await request(owner, record.workOrderId, { ...record.body, expectedModuleRevision: assessmentModule.revision,
        expectedItemRevision: item?.revision || 0 });
      item = currentItem(record, result);
      finding = result.findings?.find((entry) => entry.itemId === item?.id);
      if (!item) throw new Error('The saved answer was not returned. It remains queued for verification.');
    }
    record.savedItem = item;
    record.savedFinding = finding || null;
    record.answerSaved = true;
    await persist(owner, record);
  }
  return result;
}

async function preparePhoto(owner: LocalDataOwner, record: RentalSaveRecord, photo: PhotoCheckpoint) {
  // Image decoding is memory intensive. Other jobs can upload while one native image is prepared.
  return serial(imagePreparationGate, 'rental-images', () => preparePhotoCheckpoint(owner, record, photo));
}

async function preparePhotoCheckpoint(owner: LocalDataOwner, record: RentalSaveRecord, photo: PhotoCheckpoint) {
  await checkOwner(owner);
  assertJobAvailable(owner, record.workOrderId);
  if (photo.prepared) {
    if (!new File(photo.prepared.uri).exists) throw conflict('A prepared photo is missing on this phone. Retake it after reviewing the saved answer.');
    return photo.prepared;
  }
  if (photo.locationPending) {
    const capturedLocation = await readRentalSetting(owner, photoLocationKey(record.workOrderId, photo.uri));
    if (capturedLocation) {
      photo.location = JSON.parse(capturedLocation) as NonNullable<RentalQueuedPhoto['location']>;
      photo.locationPending = false;
      await persist(owner, record);
    } else if (Date.now() - Date.parse(photo.capture.captureObservedAtUtc) < 120000) {
      throw new RentalPhotoLocationPendingError('Photo saved. Location is still being recorded. You can keep assessing.');
    }
  }
  const observation = photo.location;
  const location = observation?.location;
  const captureTime = Date.parse(photo.capture.captureObservedAtUtc);
  const locationTime = Date.parse(location?.observedAtUtc || '');
  if (!observation || !location || location.state !== 'captured' || location.mocked === true || location.accuracyMetres === null
    || location.accuracyMetres > 100 || !Number.isFinite(captureTime) || !Number.isFinite(locationTime)
    || Math.abs(locationTime - captureTime) > 120000) throw conflict(photo.source === 'native_file_upload'
      ? 'The file needs a location within 100 m accuracy when added. Enable precise location and select the photo again.'
      : 'The photo needs a capture-time location within 100 m accuracy. Review it and take a new photo.');
  if (!Number.isFinite(photo.width) || !Number.isFinite(photo.height) || photo.width <= 0 || photo.height <= 0) {
    throw conflict('The photo dimensions are unavailable. The original remains on this phone; review and retake the photo.');
  }
  for (const [maximumEdge, compress] of RENTAL_IMAGE_ATTEMPTS) {
    await checkOwner(owner);
    const image = ImageManipulator.manipulate(photo.uri);
    let rendered: Awaited<ReturnType<typeof image.renderAsync>> | undefined;
    let candidate: File | undefined;
    try {
      if (Math.max(photo.width, photo.height) > maximumEdge) {
        image.resize(photo.width >= photo.height ? { width: maximumEdge, height: null } : { width: null, height: maximumEdge });
      }
      rendered = await image.renderAsync();
      await checkOwner(owner);
      assertJobAvailable(owner, record.workOrderId);
      const prepared = await rendered.saveAsync({ compress, format: SaveFormat.JPEG });
      candidate = new File(prepared.uri);
      await checkOwner(owner);
      assertJobAvailable(owner, record.workOrderId);
      if (!candidate.exists || candidate.size < 1 || candidate.size > MAX_RENTAL_PHOTO_BYTES) continue;
      PHOTO_DIRECTORY.create({ intermediates: true, idempotent: true });
      const retained = new File(PHOTO_DIRECTORY, `${photo.clientUploadId}.jpg`);
      // No upload can start before its checkpoint. A leftover uncheckpointed target can safely be replaced.
      try {
        await candidate.copy(retained, { overwrite: true });
        await checkOwner(owner);
        assertJobAvailable(owner, record.workOrderId);
        if (retained.size !== candidate.size) throw new Error('The prepared photo could not be retained. The original remains on this phone.');
      } catch (error) {
        if (retained.exists) retained.delete();
        throw error;
      }
      photo.prepared = { uri: retained.uri, name: `${photo.clientUploadId}.jpg`, size: retained.size,
        envelope: JSON.stringify({ schemaVersion: 1, kind: 'tlink-rental-inspection-photo', captureSessionId: photo.captureSessionId,
          source: photo.source || 'in_app_camera', capture: photo.capture, locationPermission: observation.permission, location,
          processing: { privacySafeDerivative: true, exifCopied: false, outputFormat: 'image/jpeg', widthPixels: prepared.width,
            heightPixels: prepared.height, maximumWidthPixels: 1600 } }) };
      // This durable checkpoint precedes the first request. Retries send the exact JPEG and envelope again.
      await persist(owner, record);
      return photo.prepared;
    } finally {
      if (candidate?.exists) candidate.delete();
      rendered?.release();
      image.release();
    }
  }
  throw conflict('This photo could not fit the report size limit at readable quality. The original remains on this phone. Take a closer overview or label photo.');
}

async function uploadPhoto(owner: LocalDataOwner, record: RentalSaveRecord, photo: PhotoCheckpoint) {
  const prepared = await preparePhoto(owner, record, photo);
  await checkOwner(owner);
  const form = new FormData();
  form.append('workOrderId', record.workOrderId);
  form.append('category', 'progress');
  form.append('caption', (photo.purpose || record.purpose || '').slice(0, 300));
  form.append('clientUploadId', photo.clientUploadId);
  form.append('evidenceEnvelope', prepared.envelope);
  form.append('file', new File(prepared.uri), prepared.name);
  const controller = new AbortController();
  requests.set(controller, jobKey(owner, record.workOrderId));
  try {
    const uploaded = await apiRequest<{ uploadedMediaId?: string }>('/api/trade-field-work', { method: 'POST', body: form, signal: controller.signal });
    await checkOwner(owner);
    if (!uploaded.uploadedMediaId) throw new Error('The photo upload did not return its file reference. It remains queued.');
    photo.mediaId = uploaded.uploadedMediaId;
    await persist(owner, record);
  } finally { requests.delete(controller); }
}

async function removalRequested(owner: LocalDataOwner, record: RentalSaveRecord, photo: PhotoCheckpoint) {
  return (await recordsFor(owner, record.workOrderId)).some((entry) => entry.status !== 'succeeded'
    && entry.photoRemoval?.sourceSaveId === record.id && entry.photoRemoval.uri === photo.uri);
}

function withoutPhoto(snapshot: unknown, uri: string | undefined) {
  const draft = object(snapshot);
  return Array.isArray(draft.photos) ? { ...draft, photos: draft.photos.filter((photo) => object(photo).uri !== uri) } : snapshot;
}

async function forgetRemovedPhoto(owner: LocalDataOwner, source: RentalSaveRecord, uri: string | undefined) {
  source.photos = source.photos.filter((entry) => entry.uri !== uri);
  source.draftSnapshot = withoutPhoto(source.draftSnapshot, uri);
  if (source.sourceDraftSnapshot !== undefined) source.sourceDraftSnapshot = withoutPhoto(source.sourceDraftSnapshot, uri);
  // The answer remains queued; retry its existing safeguards after the mistaken photo is removed.
  if (source.status !== 'succeeded') { source.status = 'queued'; source.error = ''; source.errorCode = ''; }
  await persist(owner, source);
}

async function processPhotoRemoval(owner: LocalDataOwner, record: RentalSaveRecord, result: RentalAssessmentResult) {
  const removal = record.photoRemoval!;
  if (result.permissions?.canEdit !== true) throw new ApiError('Your current Team access does not allow removing assessment photos.', 403, 'RENTAL_EDIT_PERMISSION_REQUIRED');
  const assessmentModule = currentModule(record, result);
  const records = await recordsFor(owner, record.workOrderId);
  const source = removal.sourceSaveId ? records.find((entry) => entry.id === removal.sourceSaveId) : undefined;
  if (removal.sourceSaveId && !source) throw conflict('The saved photo changed. Reopen its question before removing it.');
  const photo = source?.photos.find((entry) => entry.uri === removal.uri);
  const evidence = removal.evidenceId ? result.evidence?.find((entry) => entry.id === removal.evidenceId)
    : result.evidence?.find((entry) => entry.jobMediaId === photo?.mediaId && entry.itemId === source?.savedItem?.id && entry.status === 'active');
  if (evidence && evidence.moduleId !== record.module.id) throw conflict('This photo belongs to another assessment.');
  if (evidence?.status === 'active') {
    // Module revisions also advance for other questions and photos. Protect the selected answer and
    // evidence instead, then send the fresh module revision to the server's compare-and-swap guard.
    const anchor = source || records.find((entry) => entry.savedItem?.id === evidence.itemId
      && entry.photos.some((photo) => photo.linked && photo.mediaId === evidence.jobMediaId));
    const expectedItem = removal.baseEvidence ? record.baseItem : anchor?.savedItem;
    const expectedFinding = removal.baseEvidence ? record.baseFinding : anchor?.savedFinding;
    if (removal.baseEvidence && !equal(evidence, removal.baseEvidence)) throw conflict('This photo reference changed. Reopen its question.');
    if (expectedItem) {
      const item = result.items?.find((entry) => entry.id === expectedItem.id);
      const finding = result.findings?.find((entry) => entry.itemId === expectedItem.id);
      if (evidence.itemId !== expectedItem.id || item?.revision !== expectedItem.revision
        || (finding?.id || '') !== (expectedFinding?.id || '') || (finding?.revision || 0) !== (expectedFinding?.revision || 0)) throw conflict();
      if (assessmentModule.template.metadataFields.map(rentalAssessorMetadataField).some((field) => field.phase === 'final'
        && !metadataEqual(assessmentModule, field.key, assessmentModule.answers[field.key], record.module.answers[field.key]))) {
        throw conflict('The assessment declaration changed before the photo was removed. Review it before retrying.');
      }
    } else if (removal.evidenceId && assessmentModule.revision !== record.module.revision) {
      // Older saved removals have no target snapshot. An explicit reselect records the current target.
      throw conflict('This assessment changed before the photo was removed. Review the latest photos and try again.');
    }
    if (!removal.baseEvidence) {
      removal.baseEvidence = evidence;
      record.baseItem = expectedItem;
      record.baseFinding = expectedItem ? expectedFinding || null : undefined;
      await persist(owner, record);
    }
    result = await request(owner, record.workOrderId, { action: 'unlink_evidence', evidenceId: evidence.id,
      expectedModuleRevision: assessmentModule.revision });
  } else if (removal.evidenceId && !evidence) throw conflict('This photo reference changed. Reopen its question.');
  if (source) await forgetRemovedPhoto(owner, source, removal.uri);
  await cacheResult(owner, record.workOrderId, result);
}

async function processRecord(owner: LocalDataOwner, record: RentalSaveRecord) {
  const confirmed = record.finish ? await cachedResult(owner, record.workOrderId) : null;
  if (confirmed && await finishAlreadyConfirmed(record, confirmed)) {
    record.status = 'succeeded'; record.error = ''; record.errorCode = '';
    await persist(owner, record);
    return;
  }
  record.status = 'syncing'; record.error = ''; record.errorCode = '';
  await persist(owner, record);
  let result = await request(owner, record.workOrderId);
  if (record.photoRemoval) {
    await processPhotoRemoval(owner, record, result);
    record.status = 'succeeded'; record.error = ''; record.errorCode = '';
    await persist(owner, record); return;
  }
  if (record.finish) {
    await processFinish(owner, record, result);
    record.status = 'succeeded'; record.error = '';
    await persist(owner, record);
    return;
  }
  result = await saveAnswer(owner, record, result);
  for (const photo of record.photos) {
    if (await removalRequested(owner, record, photo)) continue;
    if (!photo.mediaId) await uploadPhoto(owner, record, photo);
    if (await removalRequested(owner, record, photo)) continue;
    // Another device may have edited during a slow upload. Obtain a fresh CAS revision and recheck the saved item.
    result = await request(owner, record.workOrderId);
    const assessmentModule = currentModule(record, result);
    const item = currentItem(record, result);
    const finding = result.findings?.find((entry) => entry.itemId === item?.id);
    if (!item || item.id !== record.savedItem?.id || item.revision !== record.savedItem.revision
      || (finding?.revision || 0) !== (record.savedFinding?.revision || 0)) throw conflict();
    const linked = result.evidence?.some((entry) => entry.itemId === item.id && entry.jobMediaId === photo.mediaId && entry.status === 'active');
    if (!linked && photo.linked) throw conflict('A previously saved photo was removed elsewhere. Review the evidence before continuing.');
    if (!linked) {
      result = await request(owner, record.workOrderId, { action: 'link_evidence', itemId: item.id,
        jobMediaId: photo.mediaId, purpose: photo.purpose || record.purpose || '', expectedModuleRevision: assessmentModule.revision });
    }
    photo.linked = true;
    await persist(owner, record);
  }
  await cacheResult(owner, record.workOrderId, result);
  record.status = 'succeeded'; record.error = '';
  await persist(owner, record);
}

async function processJob(owner: LocalDataOwner, workOrderId: string) {
  const attempted = new Set<string>();
  while (true) {
    await checkOwner(owner);
    const records = await recordsFor(owner, workOrderId);
    const record = records.find((entry) => !attempted.has(entry.id)
      && (['queued', 'syncing', 'retry'].includes(entry.status)
        || (entry.status === 'conflict' && canRetryCredentialSave(entry))
        || (entry.status === 'conflict' && entry.photoRemoval
          && entry.error === 'This assessment changed before the photo was removed. Review the latest photos and try again.')
        || (entry.status === 'conflict' && entry.finish
          && entry.error === 'The report evidence changed after Finish was requested. Review it and finish again.'
          && records.some((dependency) => entry.finish!.dependencyIds.includes(dependency.id)
            && dependency.photoRemoval && dependency.status === 'succeeded'))
        || (entry.status === 'conflict' && entry.finish && entry.error === 'The other required assessment modules must be completed before the report can be emailed.')
        || (entry.status === 'conflict' && entry.body.action === 'save_module_answers' && entry.error === 'An assessment detail changed elsewhere. Review it before saving.')
        || (entry.status === 'conflict' && entry.body.action === 'save_module_answers' && !entry.photos.length
          && Object.keys(object(entry.body.answers)).length > 0
          && Object.entries(object(entry.body.answers)).every(([key, value]) => metadataReplayRule(entry.module, key, value))))
      && (!entry.finish || !records.some((other) => other.id !== entry.id && other.status !== 'succeeded'
        && (entry.finish!.issueReport !== false ? !other.finish || other.finish.issueReport === false
          : !other.finish && other.module.id === entry.module.id))));
    if (!record) return;
    attempted.add(record.id);
    try {
      await processRecord(owner, record);
      if (record.photoRemoval?.sourceSaveId) attempted.delete(record.photoRemoval.sourceSaveId);
    }
    catch (error) {
      await checkOwner(owner);
      if (deletedJobs.has(jobKey(owner, workOrderId))) return;
      record.status = error instanceof RentalSaveQueueError || (error instanceof ApiError && [400, 409, 413, 422].includes(error.status)) ? 'conflict' : 'retry';
      record.error = error instanceof Error ? error.message : 'The answer is saved locally. Retry when connected.';
      const code = error instanceof RentalSaveQueueError || error instanceof ApiError ? error.code : '';
      const credentialCode = missingCredentialCode(code, record.error);
      record.errorCode = credentialCode || code;
      if (credentialCode && record.body.action === 'save_item') record.error += ' Check Team qualifications and supporting documents, then Sync to retry. Your answer and photos are retained.';
      await persist(owner, record);
      if (error instanceof ApiError && [401, 403, 426].includes(error.status)) throw error;
      if (record.status === 'retry' && !(error instanceof RentalPhotoLocationPendingError)
        && !(await recordsFor(owner, workOrderId)).some((entry) => entry.photoRemoval?.sourceSaveId === record.id && entry.status !== 'succeeded')) return;
    }
  }
}

/** Only call after the server confirms this job was deleted. Other jobs and the customer remain untouched. */
export async function purgeDeletedRentalJob(workOrderId: string) {
  const owner = await ownerNow();
  const key = jobKey(owner, workOrderId);
  const deletion = Symbol(workOrderId);
  deletedJobs.set(key, deletion);
  for (const [controller, requestJob] of requests) if (requestJob === key) controller.abort();
  await purgeRentalDocuments(owner, workOrderId, deletion);
  await serial(localGates, key, () => serial(recordWriteGates, key, async () => {
    await checkOwner(owner);
    const records = await recordsFor(owner, workOrderId);
    const photoUris = new Set<string>();
    for (const record of records) for (const photo of record.photos) {
      photoUris.add(photo.uri);
      if (photo.prepared?.uri) photoUris.add(photo.prepared.uri);
    }
    const wizardKey = 'rental-wizard:' + workOrderId;
    const wizard = object(JSON.parse(await readRentalSetting(owner, wizardKey) || '{}'));
    for (const draft of Object.values(object(wizard.drafts))) {
      const photos = object(draft).photos;
      if (Array.isArray(photos)) for (const photo of photos) {
        const uri = object(photo).uri;
        if (typeof uri === 'string') photoUris.add(uri);
      }
    }
    const directories = ['rental-original-photos', 'rental-save-photos'].map((name) => new Directory(Paths.document, name).uri.replace(/\/+$/, '') + '/');
    for (const uri of photoUris) {
      assertLocalDataOwner(owner);
      if (directories.some((directory) => uri.startsWith(directory) && !uri.slice(directory.length).includes('/'))) {
        const file = new File(uri);
        if (file.exists) file.delete();
      }
      await writeRentalSetting(owner, photoLocationKey(workOrderId, uri), null);
    }
    for (const record of records) await writeRentalSetting(owner, recordKey(record), null);
    await writeRentalSetting(owner, rentalResultSettingKey(owner, workOrderId), null);
    await writeRentalSetting(owner, wizardKey, null);
  }));
  emit(workOrderId);
}

/** An authoritative reassignment can reopen a purged job after its old worker has stopped. */
export async function restoreRentalJobAccess(workOrderId: string) {
  const owner = await ownerNow();
  const key = jobKey(owner, workOrderId);
  const deletion = deletedJobs.get(key);
  if (!deletion) return;
  const restore = async () => {
    assertLocalDataOwner(owner);
    if (deletedJobs.get(key) !== deletion) return;
    await restoreRentalDocumentAccess(owner, workOrderId, deletion);
    assertLocalDataOwner(owner);
    if (deletedJobs.get(key) !== deletion) return;
    deletedJobs.delete(key);
    emit(workOrderId);
  };
  const worker = workers.get(key);
  if (worker) void worker.catch(() => undefined).then(restore).catch(() => undefined);
  else await restore();
}

export async function processRentalSaveQueue(workOrderId?: string): Promise<void> {
  const owner = await ownerNow();
  const records = await recordsFor(owner, workOrderId);
  const jobs = [...new Set(records.filter((record) => record.status !== 'succeeded').map((record) => record.workOrderId))];
  await Promise.all(jobs.map((id) => {
    const key = jobKey(owner, id);
    let worker = workers.get(key);
    if (!worker) {
      worker = serial(jobGates, key, () => processJob(owner, id)).finally(() => { workers.delete(key); });
      workers.set(key, worker);
    }
    return worker;
  }));
}

export async function acknowledgeRentalSave(id: string) {
  const owner = await ownerNow();
  const record = (await recordsFor(owner)).find((entry) => entry.id === id);
  if (!record || record.status !== 'succeeded') return;
  if ((await recordsFor(owner, record.workOrderId)).some((entry) => entry.status !== 'succeeded' && entry.finish?.dependencyIds.includes(id))) return;
  if ((await recordsFor(owner, record.workOrderId)).some((entry) => entry.status !== 'succeeded' && entry.photoRemoval?.sourceSaveId === id)) return;
  await serial(localGates, jobKey(owner, record.workOrderId), async () => {
    await checkOwner(owner);
    if ((await recordsFor(owner, record.workOrderId)).some((entry) => entry.status !== 'succeeded'
      && (entry.finish?.dependencyIds.includes(id) || entry.photoRemoval?.sourceSaveId === id))) return;
    await writeRentalSetting(owner, recordKey(record), null);
  });
  emit(record.workOrderId);
}

export async function discardRentalSave(id: string) {
  const owner = await ownerNow();
  const record = (await recordsFor(owner)).find((entry) => entry.id === id);
  if (!record) return;
  await serial(jobGates, jobKey(owner, record.workOrderId), async () => {
    await serial(localGates, jobKey(owner, record.workOrderId), async () => {
      await checkOwner(owner);
      await writeRentalSetting(owner, recordKey(record), null);
    });
  });
  emit(record.workOrderId);
}

/** Resolve only the photo removal selected by the assessor, after reviewing its current photo. */
export async function resolveRentalPhotoRemoval(id: string, decision: 'remove' | 'keep', reviewed: RentalAssessmentResult): Promise<'queued' | 'cancelled' | 'already_removed'> {
  const owner = await ownerNow();
  const original = (await recordsFor(owner)).find((entry) => entry.id === id);
  if (!original?.photoRemoval) throw new RentalSaveQueueError('This photo removal is no longer waiting. Return to Finish.', 'RENTAL_SAVE_INVALID');
  let resolution: 'queued' | 'cancelled' | 'already_removed' = 'queued';
  await serial(jobGates, jobKey(owner, original.workOrderId), async () => {
    // Fetch after the worker settles, including an unlink whose response was lost.
    const current = await request(owner, original.workOrderId);
    await serial(localGates, jobKey(owner, original.workOrderId), async () => {
      await checkOwner(owner); assertJobAvailable(owner, original.workOrderId);
      const records = await recordsFor(owner, original.workOrderId);
      const record = records.find((entry) => entry.id === id);
      if (!record?.photoRemoval || record.status === 'succeeded') { resolution = 'already_removed'; return; }
      if (record.status !== 'conflict') throw pendingError();
      const removal = record.photoRemoval;
      const source = records.find((entry) => entry.id === removal.sourceSaveId);
      const photo = source?.photos.find((entry) => entry.uri === removal.uri);
      const target = (result: RentalAssessmentResult) => removal.evidenceId
        ? result.evidence?.find((entry) => entry.id === removal.evidenceId)
        : result.evidence?.find((entry) => entry.moduleId === record.module.id && entry.jobMediaId === photo?.mediaId && entry.itemId === source?.savedItem?.id);
      const evidence = target(current);
      if (evidence && evidence.moduleId !== record.module.id) throw conflict('This photo belongs to another assessment.');
      if (evidence && evidence.status !== 'active') {
        if (source) await forgetRemovedPhoto(owner, source, removal.uri);
        record.status = 'succeeded'; record.error = ''; record.errorCode = '';
        await persist(owner, record); resolution = 'already_removed'; return;
      }
      if (decision === 'keep') {
        // Cancelling this intent does not remove its source answer, photo or any other saved action.
        for (const finish of records.filter((entry) => entry.status !== 'succeeded' && entry.finish?.dependencyIds.includes(id))) {
          finish.finish!.dependencyIds = finish.finish!.dependencyIds.filter((dependency) => dependency !== id);
          finish.status = 'conflict'; finish.error = 'Photo removal cancelled. Tap Finish again to send the report.';
          await persist(owner, finish);
        }
        await writeRentalSetting(owner, recordKey(record), null);
        resolution = 'cancelled'; return;
      }
      if (current.permissions?.canEdit !== true) throw new ApiError('Your current Team access does not allow removing assessment photos.', 403, 'RENTAL_EDIT_PERMISSION_REQUIRED');
      currentModule(record, current);
      const assessmentModule = reviewed.modules?.find((entry) => entry.id === record.module.id);
      const reviewedEvidence = target(reviewed);
      if (!assessmentModule || !equal(assessmentModule.template, record.module.template)) throw conflict('Reopen this photo removal to load its latest photo.');
      if (removal.evidenceId && (!evidence || !reviewedEvidence)) throw conflict('This photo is no longer available. Cancel its removal and return to Finish.');
      if (evidence && (!equal(evidence, reviewedEvidence) || (removal.baseEvidence
        && ['id', 'moduleId', 'itemId', 'jobMediaId'].some((key) => object(evidence)[key] !== object(removal.baseEvidence)[key])))) {
        throw conflict('This photo changed. Open its preview again before choosing what to remove.');
      }
      const item = evidence && reviewed.items?.find((entry) => entry.id === evidence.itemId && entry.moduleId === record.module.id);
      if (evidence && !item) throw conflict('This photo no longer belongs to an available answer. Cancel its removal and return to Finish.');
      if (!removal.evidenceId && (!source || !photo)) throw conflict('This photo finished syncing. Reopen its saved photo before removing it.');
      record.module = copy(assessmentModule);
      record.baseItem = item || undefined;
      record.baseFinding = item ? copy(reviewed.findings?.find((entry) => entry.itemId === item.id) || null) : undefined;
      removal.baseEvidence = item ? copy(evidence) : undefined;
      record.status = 'queued'; record.error = ''; record.errorCode = '';
      await persist(owner, record);
    });
  });
  emit(original.workOrderId);
  return resolution;
}

/** Restore the latest durable answer before cancelling its request, after any worker has settled. */
export async function restoreRentalSaveForEditing(id: string,
  restore: (record: RentalSaveRecord, result: RentalAssessmentResult) => Promise<void>) {
  const owner = await ownerNow();
  const original = (await recordsFor(owner)).find((entry) => entry.id === id);
  if (!original) return;
  const key = jobKey(owner, original.workOrderId);
  await serial(jobGates, key, () => serial(localGates, key, async () => {
    await checkOwner(owner);
    assertJobAvailable(owner, original.workOrderId);
    const records = await recordsFor(owner, original.workOrderId);
    const record = records.find((entry) => entry.id === id);
    if (!record) return;
    if (record.finish || record.photoRemoval || !['save_item', 'save_module_answers'].includes(String(record.body.action))) {
      throw new RentalSaveQueueError('Open the assessment to review this saved action.', 'RENTAL_SAVE_INVALID');
    }
    const result = await cachedResult(owner, record.workOrderId);
    await checkOwner(owner);
    if (!result) throw conflict('Reopen this assessment before editing the saved answer.');
    if (result.permissions?.canEdit !== true) throw new ApiError('Your current Team access does not allow editing this assessment.', 403, 'RENTAL_EDIT_PERMISSION_REQUIRED');
    currentModule(record, result);
    await restore(copy(record), copy(result));
    await checkOwner(owner);
    assertJobAvailable(owner, record.workOrderId);
    for (const finish of records.filter((entry) => entry.finish && entry.status !== 'succeeded'
      && (entry.finish!.issueReport !== false || entry.module.id === record.module.id))) {
      finish.status = 'conflict';
      finish.error = 'The assessment was edited after Finish was requested. Review it and finish again.';
      await persist(owner, finish);
    }
    await writeRentalSetting(owner, recordKey(record), null);
  }));
  emit(original.workOrderId);
}

export async function requestWhenRentalSynced(workOrderId: string, body: Record<string, unknown>) {
  const snapshot = copy(body);
  const owner = await ownerNow();
  const key = jobKey(owner, workOrderId);
  // A rejected Finish may itself need a photo. Keep every other pending write
  // ahead of the link, and require fresh sign-off after changing the evidence.
  const blocksChange = (record: RentalSaveRecord) => record.status !== 'succeeded'
    && !(snapshot.action === 'link_evidence' && record.finish && record.status === 'conflict');
  if ((await recordsFor(owner, workOrderId)).some(blocksChange)) throw pendingError();
  return serial(jobGates, key, async () => {
    await serial(localGates, key, async () => {
      await checkOwner(owner);
      const records = await recordsFor(owner, workOrderId);
      if (records.some(blocksChange)) throw pendingError();
      if (snapshot.action === 'link_evidence') for (const record of records) {
        if (!record.finish || record.status !== 'conflict') continue;
        record.error = 'The assessment evidence changed after Finish was requested. Review it and finish again.';
        await persist(owner, record);
      }
      finalizing.add(key);
    });
    try {
      const current = await request(owner, workOrderId);
      const item = current.items?.find((entry) => entry.id === snapshot.itemId);
      const evidence = current.evidence?.find((entry) => entry.id === snapshot.evidenceId);
      const assessmentModule = current.modules?.find((entry) => entry.id === (snapshot.moduleId || item?.moduleId || evidence?.moduleId));
      // Direct actions must remain tied to what the assessor reviewed. Never replace stale supplied CAS values silently.
      for (const [field, revision] of Object.entries({ expectedInspectionRevision: current.inspection?.revision,
        expectedModuleRevision: assessmentModule?.revision, expectedRevision: assessmentModule?.revision ?? current.inspection?.revision })) {
        if (snapshot[field] !== undefined && snapshot[field] !== revision) throw conflict('This assessment changed while saving. Review the latest details and try again.');
      }
      return await request(owner, workOrderId, snapshot);
    } finally { finalizing.delete(key); }
  });
}
