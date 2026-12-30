import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';
import { normalizeTradeFormAnswers, tradeFormCompletion } from '../../../src/lib/trade-form-library.mjs';

import { ADDRESS_MAX_AGE_MS } from '@/lib/config';
import { deleteEncryptedBundle, encryptFileForQueue, purgeEncryptedFiles, purgeEncryptionKey } from '@/lib/encrypted-files';
import { completeEvidenceEnvelope, type EvidenceCaptureEnvelope } from '@/lib/evidence';
import { rentalJobWithResult, type RentalAssessmentResult } from '@/lib/rental-inspection';
import type {
  FieldAccessMode,
  FieldJob,
  FieldJobState,
  FieldActivityWorkPack,
  WorkPackAnswerConflictState,
  WorkPackAnswerConflictChoice,
  PendingWorkPackAnswerConflict,
  FieldWorkPackArtifactLink,
  FieldWorkPackReferenceAcknowledgementInput,
  FieldWorkPackSectionPatch,
  FieldWorkPackSignaturePacket,
  OfflineAction,
  OfflineActionType,
  QueueRow,
  SyncChange,
  UploadRow,
} from '@/lib/types';
import {
  clearFieldWorkPackSignatureAnswers,
  createFieldWorkPackReferenceDocumentAcknowledgement,
  mergeFieldWorkPackSectionPatches,
  purgeFieldWorkPackReferenceDocuments,
  projectedFieldActivityWorkPackCompletion,
} from '@/lib/work-packs';

const DATABASE_NAME = 'aea-field.db';
const DATABASE_KEY_NAME = 'aea-field-database-key-v1';
const DATABASE_OWNER_KEY = 'aea-field-database-owner-v1';
let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;
let purgePromise: Promise<void> | null = null;
let localOwnerEpoch = 0;
const localOwnerListeners = new Set<() => void>();

export type LocalDataOwner = { key: string; epoch: number };

export function rentalResultSettingKey(owner: LocalDataOwner, workOrderId: string) {
  return `rental-result:${encodeURIComponent(owner.key)}:${workOrderId}`;
}

export function subscribeLocalDataOwner(listener: () => void) {
  localOwnerListeners.add(listener);
  return () => { localOwnerListeners.delete(listener); };
}

export async function getLocalDataOwner(): Promise<LocalDataOwner> {
  const epoch = localOwnerEpoch;
  const key = await SecureStore.getItemAsync(DATABASE_OWNER_KEY);
  if (!key || epoch !== localOwnerEpoch || purgePromise) throw new Error('The local account changed. Sign in again before saving.');
  return { key, epoch };
}

export function assertLocalDataOwner(owner: LocalDataOwner) {
  if (owner.epoch !== localOwnerEpoch || purgePromise) throw new Error('The local account changed. Sign in again before saving.');
}

// Keep an in-flight worker bound to the database it opened, never a replacement account's database.
export async function rentalQueueSettings(owner: LocalDataOwner) {
  assertLocalDataOwner(owner);
  const db = await getDatabase();
  assertLocalDataOwner(owner);
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key LIKE 'rental-save:%' ORDER BY key",
  );
  assertLocalDataOwner(owner);
  return rows;
}

export async function readRentalSetting(owner: LocalDataOwner, key: string) {
  assertLocalDataOwner(owner);
  const db = await getDatabase();
  assertLocalDataOwner(owner);
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
  assertLocalDataOwner(owner);
  return row?.value || '';
}

export async function writeRentalSetting(owner: LocalDataOwner, key: string, value: string | null) {
  assertLocalDataOwner(owner);
  const db = await getDatabase();
  assertLocalDataOwner(owner);
  if (value === null) await db.runAsync('DELETE FROM settings WHERE key = ?', key);
  else await db.runAsync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  assertLocalDataOwner(owner);
}

function fieldLane(value: unknown): FieldAccessMode {
  return value === 'creditex_manual' ? 'creditex_manual' : 'trade_team';
}

async function databaseKey() {
  const existing = await SecureStore.getItemAsync(DATABASE_KEY_NAME);
  if (existing) return existing;
  const bytes = await Crypto.getRandomBytesAsync(32);
  const key = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(DATABASE_KEY_NAME, key, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return key;
}

async function openDatabase() {
  const key = await databaseKey();
  const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
  await db.execAsync(`PRAGMA key = '${key}';`);
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY NOT NULL,
      field_lane TEXT NOT NULL DEFAULT 'trade_team',
      work_number TEXT NOT NULL,
      scheduled_start TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL,
      protected_job INTEGER NOT NULL DEFAULT 0,
      has_address INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL,
      payload TEXT NOT NULL,
      cached_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_schedule_idx ON jobs(scheduled_start, work_number);
    CREATE TABLE IF NOT EXISTS action_queue (
      id TEXT PRIMARY KEY NOT NULL,
      work_order_id TEXT NOT NULL,
      field_lane TEXT NOT NULL DEFAULT 'trade_team',
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      retry_after TEXT NOT NULL DEFAULT '',
      error_code TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS action_queue_status_idx ON action_queue(status, created_at);
    CREATE INDEX IF NOT EXISTS action_queue_job_status_idx ON action_queue(work_order_id, status);
    CREATE TABLE IF NOT EXISTS upload_queue (
      id TEXT PRIMARY KEY NOT NULL,
      work_order_id TEXT NOT NULL,
      field_lane TEXT NOT NULL DEFAULT 'trade_team',
      client_upload_id TEXT NOT NULL DEFAULT '',
      local_uri TEXT NOT NULL,
      file_name TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      category TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      evidence_envelope TEXT NOT NULL DEFAULT '{}',
      session_id TEXT NOT NULL DEFAULT '',
      uploaded_parts TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS upload_queue_status_idx ON upload_queue(status, created_at);
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
  const jobColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(jobs)');
  if (!jobColumns.some((column) => column.name === 'field_lane')) {
    await db.execAsync("ALTER TABLE jobs ADD COLUMN field_lane TEXT NOT NULL DEFAULT 'trade_team';");
  }
  const actionColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(action_queue)');
  if (!actionColumns.some((column) => column.name === 'conflict_json')) {
    await db.execAsync("ALTER TABLE action_queue ADD COLUMN conflict_json TEXT NOT NULL DEFAULT ''; ");
  }
  if (!actionColumns.some((column) => column.name === 'dispatched_at')) {
    // Legacy rows may have reached the server even when no response was received.
    await db.withTransactionAsync(async () => {
      await db.execAsync("ALTER TABLE action_queue ADD COLUMN dispatched_at TEXT NOT NULL DEFAULT '';");
      await db.runAsync("UPDATE action_queue SET dispatched_at = ?", new Date().toISOString());
    });
  }
  if (!actionColumns.some((column) => column.name === 'field_lane')) {
    await db.execAsync("ALTER TABLE action_queue ADD COLUMN field_lane TEXT NOT NULL DEFAULT 'trade_team';");
  }
  const uploadColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(upload_queue)');
  if (!uploadColumns.some((column) => column.name === 'evidence_envelope')) {
    await db.execAsync("ALTER TABLE upload_queue ADD COLUMN evidence_envelope TEXT NOT NULL DEFAULT '{}';");
  }
  if (!uploadColumns.some((column) => column.name === 'field_lane')) {
    await db.execAsync("ALTER TABLE upload_queue ADD COLUMN field_lane TEXT NOT NULL DEFAULT 'trade_team';");
  }
  if (!uploadColumns.some((column) => column.name === 'client_upload_id')) {
    await db.execAsync("ALTER TABLE upload_queue ADD COLUMN client_upload_id TEXT NOT NULL DEFAULT '';");
  }
  // Repair interrupted upgrades in SQLite without copying every job to JS or
  // rewriting correct rows. Malformed and unknown payloads stay in the trade lane.
  const jobLane = `CASE
    WHEN json_extract(CASE WHEN json_valid(payload) THEN payload END, '$.fieldLane') = 'creditex_manual'
    THEN 'creditex_manual' ELSE 'trade_team' END`;
  const queuedLane = `COALESCE(
    (SELECT jobs.field_lane FROM jobs WHERE jobs.id = queued.work_order_id), 'trade_team'
  )`;
  await db.execAsync(`
    UPDATE jobs SET field_lane = ${jobLane} WHERE field_lane IS NOT ${jobLane};
    UPDATE action_queue AS queued SET field_lane = ${queuedLane} WHERE field_lane IS NOT ${queuedLane};
    UPDATE upload_queue AS queued SET field_lane = ${queuedLane} WHERE field_lane IS NOT ${queuedLane};
    UPDATE upload_queue SET client_upload_id = id WHERE client_upload_id = '';
    CREATE INDEX IF NOT EXISTS jobs_field_lane_schedule_idx
      ON jobs(field_lane, scheduled_start, work_number);
    CREATE INDEX IF NOT EXISTS action_queue_field_lane_status_idx
      ON action_queue(field_lane, status, created_at);
    CREATE INDEX IF NOT EXISTS upload_queue_field_lane_status_idx
      ON upload_queue(field_lane, status, created_at);
  `);
  return db;
}

export function getDatabase() {
  databasePromise ||= purgePromise ? purgePromise.then(openDatabase) : openDatabase();
  return databasePromise;
}

async function saveJob(db: SQLite.SQLiteDatabase, job: FieldJob, cachedAt: string) {
  const lane = fieldLane(job.fieldLane);
  const storedJob = { ...job, fieldLane: lane };
  await db.runAsync(
    `INSERT INTO jobs (id, field_lane, work_number, scheduled_start, stage, protected_job, has_address, revision, payload, cached_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET field_lane = excluded.field_lane,
        work_number = excluded.work_number,
        scheduled_start = excluded.scheduled_start, stage = excluded.stage,
        protected_job = excluded.protected_job, has_address = excluded.has_address,
        revision = excluded.revision, payload = excluded.payload, cached_at = excluded.cached_at`,
    job.id,
    lane,
    job.workNumber,
    job.scheduledStart || '',
    job.stage,
    job.protectedJob ? 1 : 0,
    job.serviceAddress ? 1 : 0,
    job.revision,
    JSON.stringify(storedJob),
    cachedAt,
  );
}

export async function applyChanges(
  changes: SyncChange[],
  bootstrap: boolean,
  serverTime: string,
  mode: FieldAccessMode,
) {
  const db = await getDatabase();
  const bootstrapIds = new Set(changes.filter((item) => item.operation === 'upsert').map((item) => item.entityId));
  await db.withTransactionAsync(async () => {
    if (bootstrap) await db.runAsync('DELETE FROM jobs WHERE field_lane = ?', mode);
    for (const change of changes.filter((item) => item.operation === 'delete')) {
      await db.runAsync('DELETE FROM jobs WHERE id = ? AND field_lane = ?', change.entityId, mode);
      await db.runAsync(
        'DELETE FROM action_queue WHERE work_order_id = ? AND field_lane = ?',
        change.entityId,
        mode,
      );
      const uploads = await db.getAllAsync<{ local_uri: string }>(
        'SELECT local_uri FROM upload_queue WHERE work_order_id = ? AND field_lane = ?',
        change.entityId,
        mode,
      );
      for (const upload of uploads) {
        deleteEncryptedBundle(upload.local_uri);
      }
      await db.runAsync(
        'DELETE FROM upload_queue WHERE work_order_id = ? AND field_lane = ?',
        change.entityId,
        mode,
      );
    }
    for (const change of changes.filter((item) => item.operation === 'upsert' && item.entity)) {
      const job = { ...(change.entity as FieldJob), fieldLane: mode };
      const pending = await db.getAllAsync<{ payload: string; updated_at: string }>(
        "SELECT payload, updated_at FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry') ORDER BY created_at, rowid",
        change.entityId, mode,
      );
      for (const row of pending) applyQueuedProjection(job, JSON.parse(row.payload) as OfflineAction, row.updated_at);
      await saveJob(db, job, serverTime);
    }
    if (bootstrap) {
      const uploads = await db.getAllAsync<{ work_order_id: string; local_uri: string }>(
        'SELECT work_order_id, local_uri FROM upload_queue WHERE field_lane = ?',
        mode,
      );
      for (const upload of uploads.filter((item) => !bootstrapIds.has(item.work_order_id))) deleteEncryptedBundle(upload.local_uri);
      const allowed = [...bootstrapIds];
      if (!allowed.length) {
        await db.runAsync('DELETE FROM action_queue WHERE field_lane = ?', mode);
        await db.runAsync('DELETE FROM upload_queue WHERE field_lane = ?', mode);
      } else {
        const placeholders = allowed.map(() => '?').join(', ');
        await db.runAsync(
          `DELETE FROM action_queue WHERE field_lane = ? AND work_order_id NOT IN (${placeholders})`,
          mode,
          ...allowed,
        );
        await db.runAsync(
          `DELETE FROM upload_queue WHERE field_lane = ? AND work_order_id NOT IN (${placeholders})`,
          mode,
          ...allowed,
        );
      }
    }
  });
}

export async function purgeExpiredAddresses() {
  const db = await getDatabase();
  const now = Date.now();
  // Only canonical UTC timestamps sort chronologically. Check legacy or malformed dates below as before.
  const rows = await db.getAllAsync<{ payload: string; cached_at: string }>(
    `SELECT payload, cached_at FROM jobs WHERE has_address = 1
      AND (cached_at <= ? OR cached_at IS NOT strftime('%Y-%m-%dT%H:%M:%fZ', cached_at))`,
    new Date(now - ADDRESS_MAX_AGE_MS).toISOString(),
  );
  for (const row of rows) {
    if (now - Date.parse(row.cached_at) < ADDRESS_MAX_AGE_MS) continue;
    const job = JSON.parse(row.payload) as FieldJob;
    job.serviceAddress = '';
    job.offlinePolicy.containsPersonalData = false;
    await saveJob(db, job, row.cached_at);
  }
}

export async function listJobs() {
  await purgeExpiredAddresses();
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ payload: string }>(
    `SELECT payload FROM jobs
      WHERE stage <> 'cancelled'
        AND COALESCE(json_extract(payload, '$.lifecycleStatus'), '') <> 'cancelled'
      ORDER BY scheduled_start = '', scheduled_start, work_number`,
  );
  const jobs = rows.map(row => JSON.parse(row.payload) as FieldJob);
  const rentals = jobs.filter(job => job.rentalInspection && job.fieldLane !== 'creditex_manual');
  if (!rentals.length) return jobs;
  const owner = await getLocalDataOwner();
  const keys = rentals.map(job => rentalResultSettingKey(owner, job.id));
  const saved = await db.getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM settings WHERE key IN (SELECT value FROM json_each(?))', JSON.stringify(keys),
  );
  assertLocalDataOwner(owner);
  const byKey = new Map(saved.map(row => [row.key, row.value]));
  return jobs.map(job => {
    if (!job.rentalInspection || job.fieldLane === 'creditex_manual') return job;
    const raw = byKey.get(rentalResultSettingKey(owner, job.id));
    return rentalJobWithResult(job, raw ? JSON.parse(raw) : null);
  });
}

async function withCachedRentalResult(job: FieldJob) {
  if (!job.rentalInspection || job.fieldLane === 'creditex_manual') return job;
  const owner = await getLocalDataOwner();
  const raw = await readRentalSetting(owner, rentalResultSettingKey(owner, job.id));
  assertLocalDataOwner(owner);
  const result: RentalAssessmentResult | null = raw ? JSON.parse(raw) : null;
  return rentalJobWithResult(job, result);
}

export async function getJob(id: string) {
  await purgeExpiredAddresses();
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM jobs WHERE id = ?', id);
  return row ? withCachedRentalResult(JSON.parse(row.payload) as FieldJob) : null;
}

async function workOrderFieldLane(
  db: SQLite.SQLiteDatabase,
  workOrderId: string,
  requested?: FieldAccessMode,
) {
  if (requested) return fieldLane(requested);
  const row = await db.getFirstAsync<{ field_lane: string }>(
    'SELECT field_lane FROM jobs WHERE id = ?',
    workOrderId,
  );
  if (!row) {
    throw new Error('This job is no longer available on this device.');
  }
  return fieldLane(row?.field_lane);
}

function applyQueuedForm(job: FieldJob, action: OfflineAction, savedAt: string) {
  if (action.type !== 'save_job_form' || !action.formId || !action.answers) return;
  const form = job.forms.find((item) => item.id === action.formId);
  if (!form) return;
  form.answers = normalizeTradeFormAnswers(form.template, action.answers);
  const completion = tradeFormCompletion(form.template, form.answers);
  form.missing = completion.missing;
  form.ready = completion.ready;
  form.status = action.complete && completion.ready ? 'complete' : 'draft';
  form.completedAt = form.status === 'complete' ? savedAt : '';
  form.updatedAt = savedAt;
}

function applyQueuedProjection(job: FieldJob, action: OfflineAction, savedAt: string) {
  applyQueuedForm(job, action, savedAt);
  if (action.type === 'set_task_status' && action.taskId && action.status) {
    const task = job.tasks?.find(item => item.id === action.taskId);
    if (task) { task.status = action.status; task.completedAt = action.status === 'done' ? savedAt : ''; }
  }
  // Project this visit only; the server confirms the parent job status.
  if (action.type === 'advance_field_job' && action.transition && action.appointmentId
    && action.appointmentId === job.appointmentId && action.baseAppointmentRevision === job.appointmentRevision) {
    const states = { start_travel: 'en_route', arrive: 'arrived', start_work: 'in_progress', finish: 'completed' } as const;
    job.appointmentStatus = states[action.transition];
    job.appointmentRevision = (job.appointmentRevision || 0) + 1;
  }
}

async function persistQueuedAction(
  db: SQLite.SQLiteDatabase, incoming: OfflineAction, merged: OfflineAction,
  existing: { id: string; payload: string } | undefined, now: string,
) {
  if (existing) {
    const result = await db.runAsync(
      "UPDATE action_queue SET payload = ?, status = 'queued', retry_after = '', updated_at = ? WHERE id = ? AND payload = ? AND dispatched_at = '' AND status IN ('queued', 'retry')",
      JSON.stringify(merged), now, existing.id, existing.payload,
    );
    if (result.changes === 1) return merged;
  }
  await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
  incoming.clientActionId, incoming.workOrderId, incoming.fieldLane || 'trade_team', JSON.stringify(incoming), now, now);
  return incoming;
}

export async function queueAction(action: OfflineAction, expectedOwner?: LocalDataOwner) {
  if (expectedOwner) assertLocalDataOwner(expectedOwner);
  const db = await getDatabase();
  if (expectedOwner) assertLocalDataOwner(expectedOwner);
  const now = new Date().toISOString();
  const lane = await workOrderFieldLane(db, action.workOrderId, action.fieldLane);
  const phaseError = workPackActionPhaseError(action);
  if (phaseError) throw new Error(phaseError);
  let queuedAction: OfflineAction = { ...action, fieldLane: lane };
  if (action.type === 'work_pack_commit' && action.caseInstanceId) {
    const candidates = await db.getAllAsync<{ id: string; payload: string; dispatched_at: string }>(
      "SELECT id, payload, dispatched_at FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry')",
      action.workOrderId,
      lane,
    );
    const existing = candidates.map((candidate) => ({
      ...candidate,
      action: JSON.parse(candidate.payload) as OfflineAction,
    })).find((candidate) => !candidate.dispatched_at && candidate.action.type === 'work_pack_commit'
      && candidate.action.caseInstanceId === action.caseInstanceId);
    if (existing) {
      if (
        existing.action.expectedResponseSha256 !== action.expectedResponseSha256
        || existing.action.baseRevision !== action.baseRevision
      ) {
        throw new Error('This work pack has a newer saved base. Sync it before adding another change.');
      }
      queuedAction = mergeQueuedWorkPackCommit(existing.action, { ...action, fieldLane: lane });
      queuedAction = await persistQueuedAction(db, { ...action, fieldLane: lane }, queuedAction, existing, now);
    } else {
      await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      action.clientActionId, action.workOrderId, lane, JSON.stringify(queuedAction), now, now);
    }
  } else if (action.type === 'work_pack_capture_signatures' && action.caseInstanceId) {
    const candidates = await db.getAllAsync<{ id: string; payload: string; dispatched_at: string }>(
      "SELECT id, payload, dispatched_at FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry')",
      action.workOrderId,
      lane,
    );
    const parsed = candidates.map((candidate) => ({
      ...candidate,
      action: JSON.parse(candidate.payload) as OfflineAction,
    }));
    const wrongPhase = parsed.find((candidate) =>
      candidate.action.caseInstanceId === action.caseInstanceId
      && ['work_pack_commit', 'work_pack_prepare_signing'].includes(candidate.action.type));
    if (wrongPhase) {
      throw new Error('Sync the saved work-pack changes and prepared version before signing.');
    }
    const existing = parsed.find((candidate) =>
      !candidate.dispatched_at && candidate.action.type === 'work_pack_capture_signatures'
      && candidate.action.caseInstanceId === action.caseInstanceId);
    if (existing) {
      queuedAction = mergeQueuedWorkPackSignatureCapture(
        existing.action,
        { ...action, fieldLane: lane },
      );
      queuedAction = await persistQueuedAction(db, { ...action, fieldLane: lane }, queuedAction, existing, now);
    } else {
      await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      action.clientActionId, action.workOrderId, lane, JSON.stringify(queuedAction), now, now);
    }
  } else if (action.type === 'work_pack_update_customer_context' && action.caseInstanceId) {
    const candidates = await db.getAllAsync<{ id: string; payload: string; dispatched_at: string }>(
      "SELECT id, payload, dispatched_at FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry')",
      action.workOrderId,
      lane,
    );
    const existing = candidates.map((candidate) => ({
      ...candidate,
      action: JSON.parse(candidate.payload) as OfflineAction,
    })).find((candidate) => !candidate.dispatched_at && candidate.action.type === 'work_pack_update_customer_context'
      && candidate.action.caseInstanceId === action.caseInstanceId);
    if (existing) {
      queuedAction = mergeQueuedWorkPackCustomerContext(
        existing.action,
        { ...action, fieldLane: lane },
      );
      queuedAction = await persistQueuedAction(db, { ...action, fieldLane: lane }, queuedAction, existing, now);
    } else {
      await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      action.clientActionId, action.workOrderId, lane, JSON.stringify(queuedAction), now, now);
    }
  } else if (
    action.caseInstanceId
    && [
      'work_pack_select_scenario',
      'work_pack_select_official_products',
      'work_pack_run_calculator',
    ].includes(action.type)
  ) {
    const candidates = await db.getAllAsync<{ id: string; payload: string; dispatched_at: string }>(
      "SELECT id, payload, dispatched_at FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry')",
      action.workOrderId,
      lane,
    );
    const parsed = candidates.map((candidate) => ({
      ...candidate,
      action: JSON.parse(candidate.payload) as OfflineAction,
    }));
    const differentPendingStep = parsed.find((candidate) =>
      candidate.action.caseInstanceId === action.caseInstanceId
      && candidate.action.type.startsWith('work_pack_')
      && (
        candidate.action.type !== action.type
        || candidate.action.dependencyKey !== action.dependencyKey
      ));
    if (differentPendingStep) {
      throw new Error('Sync the current work-pack change before choosing another governed setup item.');
    }
    const existing = parsed.find((candidate) =>
      !candidate.dispatched_at && candidate.action.type === action.type
      && candidate.action.caseInstanceId === action.caseInstanceId
      && candidate.action.dependencyKey === action.dependencyKey);
    if (existing) {
      if (
        existing.action.expectedResponseSha256 !== action.expectedResponseSha256
        || existing.action.baseRevision !== action.baseRevision
      ) {
        throw new Error('This work pack has a newer saved base. Sync it before changing this setup item.');
      }
      queuedAction = {
        ...action,
        fieldLane: lane,
        clientActionId: existing.action.clientActionId,
      };
      queuedAction = await persistQueuedAction(db, { ...action, fieldLane: lane }, queuedAction, existing, now);
    } else {
      await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      action.clientActionId, action.workOrderId, lane, JSON.stringify(queuedAction), now, now);
    }
  } else if (action.type === 'save_job_form' && action.formId) {
    const candidates = await db.getAllAsync<{ id: string; payload: string; dispatched_at: string }>(
      "SELECT id, payload, dispatched_at FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry')",
      action.workOrderId,
      lane,
    );
    const existing = candidates.map((row) => ({ ...row, action: JSON.parse(row.payload) as OfflineAction }))
      .find((row) => !row.dispatched_at && row.action.type === 'save_job_form' && row.action.formId === action.formId);
    if (existing) {
      queuedAction = {
        ...action,
        fieldLane: lane,
        clientActionId: existing.action.clientActionId,
        baseRevision: existing.action.baseRevision,
      };
      queuedAction = await persistQueuedAction(db, { ...action, fieldLane: lane }, queuedAction, existing, now);
    } else {
      await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      action.clientActionId, action.workOrderId, lane, JSON.stringify(queuedAction), now, now);
    }
  } else if (action.type === 'advance_field_job' && action.transition === 'finish') {
    await db.runAsync(`DELETE FROM action_queue
      WHERE work_order_id = ? AND field_lane = ? AND status IN ('conflict', 'rejected')
        AND json_valid(payload)
        AND json_extract(payload, '$.type') = 'advance_field_job'
        AND json_extract(payload, '$.transition') = 'finish'`, action.workOrderId, lane);
    const candidates = await db.getAllAsync<{ payload: string }>(
      "SELECT payload FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry')",
      action.workOrderId,
      lane,
    );
    const existing = candidates.map((candidate) => JSON.parse(candidate.payload) as OfflineAction)
      .find((candidate) => candidate.type === 'advance_field_job' && candidate.transition === 'finish'
        && (candidate.appointmentId || '') === (action.appointmentId || ''));
    if (existing) {
      return;
    } else {
      await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      action.clientActionId, action.workOrderId, lane, JSON.stringify(queuedAction), now, now);
    }
  } else {
    await db.runAsync(`INSERT INTO action_queue (id, work_order_id, field_lane, payload, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
    action.clientActionId, action.workOrderId, lane, JSON.stringify(queuedAction), now, now);
  }
  const row = await db.getFirstAsync<{ payload: string }>(
    'SELECT payload FROM jobs WHERE id = ? AND field_lane = ?',
    action.workOrderId,
    lane,
  );
  if (!row) return;
  const job = JSON.parse(row.payload) as FieldJob;
  if (action.type === 'set_job_stage' && action.stage) job.stage = action.stage;
  if (action.type === 'advance_field_job' && action.transition
    && (!action.appointmentId || (action.appointmentId === job.appointmentId
      && action.baseAppointmentRevision === job.appointmentRevision))) {
    const states = { start_travel: 'en_route', arrive: 'arrived', start_work: 'in_progress', finish: 'completed' } as const;
    if (action.transition !== 'finish' || ['scheduled', 'en_route', 'arrived', 'in_progress'].includes(job.appointmentStatus)) {
      job.appointmentStatus = states[action.transition];
    }
    if (action.appointmentId) job.appointmentRevision = (job.appointmentRevision || 0) + 1;
    if (action.transition === 'start_work') job.stage = 'in_progress';
    // Parent completion comes from the server acknowledgement. A queued or
    // discarded finish must not leave the job appearing completed locally.
  }
  if (action.type === 'set_task_status' && action.taskId && action.status) {
    const task = job.tasks.find((item) => item.id === action.taskId);
    if (task) {
      task.status = action.status;
      task.completedAt = action.status === 'done' ? now : '';
    }
  }
  applyQueuedForm(job, queuedAction, now);
  if (action.type === 'work_pack_commit' && action.caseInstanceId) {
    const pack = job.activityWorkPacks?.find(
      (item) => item.instance.id === action.caseInstanceId,
    );
    if (pack && (
      action.sectionPatches?.length
      || action.referenceAcknowledgements?.length
      || action.dependencyResolutions
    )) {
      const referencePatches = (action.referenceAcknowledgements || []).flatMap(
        (acknowledgement) => {
          const document = pack.referenceDocuments.find((item) =>
            item.sectionKey === acknowledgement.sectionKey
            && item.repeatInstanceKey === acknowledgement.repeatInstanceKey
            && item.promptKey === acknowledgement.promptKey
            && item.sourceArtifactId === acknowledgement.sourceArtifactId
          );
          if (!document) return [];
          return [{
            sectionKey: acknowledgement.sectionKey,
            repeatInstanceKey: acknowledgement.repeatInstanceKey,
            remove: false,
            answers: {
              [acknowledgement.promptKey]:
                createFieldWorkPackReferenceDocumentAcknowledgement(
                  document,
                  acknowledgement.acknowledgedAt,
                ),
            },
          } satisfies FieldWorkPackSectionPatch];
        },
      );
      const changed = mergeFieldWorkPackSectionPatches(
        pack.response,
        pack.definition.schema.sections,
        [...(action.sectionPatches || []), ...referencePatches],
        action.dependencyResolutions,
      );
      pack.response = clearFieldWorkPackSignatureAnswers(
        changed,
        pack.definition.schema.sections,
      );
      pack.signatures = [];
      pack.completion = projectedFieldActivityWorkPackCompletion(pack);
    }
  }
  if (queuedAction.type === 'work_pack_update_customer_context' && queuedAction.caseInstanceId) {
    const pack = job.activityWorkPacks?.find(
      (item) => item.instance.id === queuedAction.caseInstanceId,
    );
    const context = pack?.customerContext;
    if (pack && context?.editable) {
      pack.customerContext = {
        ...context,
        ...queuedAction.customerPatch,
        ...queuedAction.sitePatch,
        ...queuedAction.contactPatch,
      };
      pack.response = clearFieldWorkPackSignatureAnswers(
        pack.response,
        pack.definition.schema.sections,
      );
      pack.signatures = [];
      pack.completion = projectedFieldActivityWorkPackCompletion(pack);
      job.customerName = [
        pack.customerContext.firstName,
        pack.customerContext.lastName,
      ].filter(Boolean).join(' ');
      job.customerPhone = pack.customerContext.phone;
      job.serviceAddress = [
        pack.customerContext.addressLine1,
        pack.customerContext.addressLine2,
        pack.customerContext.suburb,
        pack.customerContext.state,
        pack.customerContext.postcode,
      ].filter(Boolean).join(', ');
    }
  }
  await saveJob(db, job, now);
}

function patchKey(patch: Pick<FieldWorkPackSectionPatch, 'sectionKey' | 'repeatInstanceKey'>) {
  return `${patch.sectionKey}:${patch.repeatInstanceKey}`;
}

function mergeSectionPatches(
  previous: readonly FieldWorkPackSectionPatch[] = [],
  next: readonly FieldWorkPackSectionPatch[] = [],
) {
  const merged = new Map<string, FieldWorkPackSectionPatch>();
  for (const patch of [...previous, ...next]) {
    const key = patchKey(patch);
    const current = merged.get(key);
    merged.set(key, patch.remove
      ? { ...patch, remove: true, answers: {} }
      : {
          ...patch,
          remove: false,
          answers: {
            ...(current?.remove ? {} : current?.answers || {}),
            ...patch.answers,
          },
        });
  }
  return [...merged.values()];
}

function mergeUniqueByUploadId<T extends FieldWorkPackArtifactLink | FieldWorkPackSignaturePacket>(
  previous: readonly T[] = [],
  next: readonly T[] = [],
) {
  return [...new Map([...previous, ...next].map((item) => [item.clientUploadId, item])).values()];
}

function mergeReferenceAcknowledgements(
  previous: readonly FieldWorkPackReferenceAcknowledgementInput[] = [],
  next: readonly FieldWorkPackReferenceAcknowledgementInput[] = [],
) {
  return [...new Map([...previous, ...next].map((item) => [
    `${item.sectionKey}:${item.repeatInstanceKey}:${item.promptKey}`,
    item,
  ])).values()];
}

function workPackUploadIds(action: OfflineAction) {
  if (action.type === 'work_pack_commit') {
    return [...new Set((action.artifactLinks || [])
      .map((item) => item.clientUploadId).filter(Boolean))];
  }
  if (action.type === 'work_pack_capture_signatures') {
    return [...new Set((action.signaturePackets || [])
      .map((item) => item.clientUploadId).filter(Boolean))];
  }
  return [];
}

function workPackActionPhaseError(action: OfflineAction) {
  if (!action.type.startsWith('work_pack_')) return '';
  const hasCommitChanges = Boolean(
    action.sectionPatches?.length
    || action.artifactLinks?.length
    || action.referenceAcknowledgements?.length
    || Object.keys(action.dependencyResolutions || {}).length,
  );
  const hasSignatures = Boolean(action.signaturePackets?.length);
  const hasCustomerChanges = Boolean(
    action.customerContextBinding
    || action.baseCustomerRevision
    || action.baseSiteRevision
    || action.baseContactRevision
    || Object.keys(action.customerPatch || {}).length
    || Object.keys(action.sitePatch || {}).length
    || Object.keys(action.contactPatch || {}).length,
  );
  if (action.type === 'work_pack_commit') {
    if (hasSignatures) return 'Save answers and files before preparing and capturing signatures.';
    return hasCustomerChanges ? 'Save customer corrections in their own step.' : '';
  }
  if (action.type === 'work_pack_capture_signatures') {
    if (hasCommitChanges) return 'Sync answers and files before capturing signatures.';
    return hasCustomerChanges ? 'Sync customer corrections before capturing signatures.' : '';
  }
  if (action.type === 'work_pack_update_customer_context') {
    return hasCommitChanges || hasSignatures
      ? 'This work-pack action contains changes from the wrong step.'
      : '';
  }
  if (action.type === 'work_pack_select_scenario') {
    if (hasCommitChanges || hasSignatures || hasCustomerChanges) {
      return 'Save answers, files and customer corrections before choosing a scenario.';
    }
    return action.dependencyKey && action.scenarioCode
      ? ''
      : 'Choose a governed scenario before saving.';
  }
  if (action.type === 'work_pack_select_official_products') {
    if (hasCommitChanges || hasSignatures || hasCustomerChanges) {
      return 'Save answers, files and customer corrections before choosing products.';
    }
    return action.dependencyKey && action.selections?.length
      ? ''
      : 'Choose at least one exact approved product before saving.';
  }
  if (action.type === 'work_pack_run_calculator') {
    if (hasCommitChanges || hasSignatures || hasCustomerChanges) {
      return 'Save answers, files and customer corrections before running the calculator.';
    }
    return action.dependencyKey
      ? ''
      : 'Choose the governed calculator before running it.';
  }
  if (action.type === 'work_pack_prepare_signing' || action.type === 'work_pack_finalize') {
    return hasCommitChanges || hasSignatures || hasCustomerChanges
      ? 'This work-pack action contains changes from the wrong step.'
      : '';
  }
  return 'This work-pack action is not supported by this app version.';
}

export function mergeQueuedWorkPackCommit(
  previous: OfflineAction,
  next: OfflineAction,
): OfflineAction {
  if (
    previous.type !== 'work_pack_commit'
    || next.type !== 'work_pack_commit'
    || previous.workOrderId !== next.workOrderId
    || previous.caseInstanceId !== next.caseInstanceId
    || previous.expectedResponseSha256 !== next.expectedResponseSha256
    || previous.baseRevision !== next.baseRevision
  ) {
    throw new Error('Only changes for the same work-pack base can be coalesced.');
  }
  return {
    ...previous,
    fieldLane: next.fieldLane || previous.fieldLane,
    signaturePackets: undefined,
    sectionPatches: mergeSectionPatches(previous.sectionPatches, next.sectionPatches),
    dependencyResolutions: {
      ...previous.dependencyResolutions,
      ...next.dependencyResolutions,
    },
    artifactLinks: mergeUniqueByUploadId(previous.artifactLinks, next.artifactLinks),
    referenceAcknowledgements: mergeReferenceAcknowledgements(
      previous.referenceAcknowledgements,
      next.referenceAcknowledgements,
    ),
  };
}

export function mergeQueuedWorkPackSignatureCapture(
  previous: OfflineAction,
  next: OfflineAction,
): OfflineAction {
  if (
    previous.type !== 'work_pack_capture_signatures'
    || next.type !== 'work_pack_capture_signatures'
    || previous.workOrderId !== next.workOrderId
    || previous.caseInstanceId !== next.caseInstanceId
    || previous.expectedResponseSha256 !== next.expectedResponseSha256
    || previous.baseRevision !== next.baseRevision
  ) {
    throw new Error('Only signatures for the same prepared work-pack version can be coalesced.');
  }
  return {
    ...previous,
    fieldLane: next.fieldLane || previous.fieldLane,
    sectionPatches: undefined,
    dependencyResolutions: undefined,
    artifactLinks: undefined,
    referenceAcknowledgements: undefined,
    signaturePackets: mergeUniqueByUploadId(
      previous.signaturePackets,
      next.signaturePackets,
    ),
  };
}

export function mergeQueuedWorkPackCustomerContext(
  previous: OfflineAction,
  next: OfflineAction,
): OfflineAction {
  if (
    previous.type !== 'work_pack_update_customer_context'
    || next.type !== 'work_pack_update_customer_context'
    || previous.workOrderId !== next.workOrderId
    || previous.caseInstanceId !== next.caseInstanceId
    || previous.expectedResponseSha256 !== next.expectedResponseSha256
    || previous.baseRevision !== next.baseRevision
    || previous.baseCustomerRevision !== next.baseCustomerRevision
    || previous.baseSiteRevision !== next.baseSiteRevision
    || previous.baseContactRevision !== next.baseContactRevision
  ) {
    throw new Error('Only corrections for the same work-pack customer base can be coalesced.');
  }
  return {
    ...previous,
    fieldLane: next.fieldLane || previous.fieldLane,
    customerPatch: { ...previous.customerPatch, ...next.customerPatch },
    sitePatch: { ...previous.sitePatch, ...next.sitePatch },
    contactPatch: { ...previous.contactPatch, ...next.contactPatch },
  };
}

export async function queuedActions(mode: FieldAccessMode, limit = 50) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const rows = await db.getAllAsync<QueueRow & { queue_order: number }>(
    `UPDATE action_queue SET dispatched_at = CASE WHEN dispatched_at = '' THEN ? ELSE dispatched_at END
      WHERE id IN (SELECT id FROM action_queue WHERE field_lane = ? AND status IN ('queued', 'retry')
      AND (retry_after = '' OR retry_after <= ?) ORDER BY created_at, rowid LIMIT ?)
      RETURNING *, rowid AS queue_order`,
    now, mode, now, limit,
  );
  return rows.sort((left, right) => left.created_at.localeCompare(right.created_at) || left.queue_order - right.queue_order);
}

export async function resolveAction(
  id: string,
  result: { status: string; code?: string; error?: string; retryAfterSeconds?: number; currentRevision?: number; jobState?: FieldJobState } & Partial<WorkPackAnswerConflictState>,
) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const row = await db.getFirstAsync<{ payload: string }>(
    'SELECT payload FROM action_queue WHERE id = ?',
    id,
  );
  if (result.status === 'applied' || result.status === 'duplicate') {
    const uploadIds = row ? workPackUploadIds(JSON.parse(row.payload) as OfflineAction) : [];
    await db.withTransactionAsync(async () => {
      for (const clientUploadId of uploadIds) {
        await db.runAsync(
          "DELETE FROM upload_queue WHERE client_upload_id = ? AND status = 'completed'",
          clientUploadId,
        );
      }
      await db.runAsync('DELETE FROM action_queue WHERE id = ?', id);
      if (row && result.jobState) {
        const action = JSON.parse(row.payload) as OfflineAction;
        const cached = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM jobs WHERE id = ? AND field_lane = ?', action.workOrderId, action.fieldLane || 'trade_team');
        if (cached) {
          const job = JSON.parse(cached.payload) as FieldJob;
          if (Number.isSafeInteger(result.jobState.revision) && result.jobState.revision >= job.revision) {
            Object.assign(job, result.jobState);
            const pending = await db.getAllAsync<{ payload: string; updated_at: string }>(
              "SELECT payload, updated_at FROM action_queue WHERE work_order_id = ? AND field_lane = ? AND status IN ('queued', 'retry') ORDER BY created_at, rowid",
              action.workOrderId, action.fieldLane || 'trade_team');
            for (const queued of pending) applyQueuedProjection(job, JSON.parse(queued.payload) as OfflineAction, queued.updated_at);
            await saveJob(db, job, now);
          }
        }
      }
    });
    return;
  }
  if (result.status === 'conflict' && result.code === 'REVISION_CONFLICT' && row) {
    const action = JSON.parse(row.payload) as OfflineAction;
    const currentRevision = Number(result.currentRevision);
    if (action.type === 'advance_field_job' && action.transition === 'finish' && !action.appointmentId
      && Number.isInteger(currentRevision) && currentRevision >= 1) {
      const clientActionId = `act-${Crypto.randomUUID()}`;
      const rebased = { ...action, clientActionId, baseRevision: currentRevision };
      await db.runAsync(`UPDATE action_queue SET id = ?, payload = ?, status = 'queued', attempts = attempts + 1,
        dispatched_at = '', retry_after = '', error_code = '', error_message = '', updated_at = ? WHERE id = ?`,
      clientActionId, JSON.stringify(rebased), now, id);
      return;
    }
  }
  const status = result.status === 'conflict' ? 'conflict' : result.status === 'rejected' ? 'rejected' : 'retry';
  const retryAfter = result.retryAfterSeconds
    ? new Date(Date.now() + result.retryAfterSeconds * 1000).toISOString()
    : '';
  await db.runAsync(
    `UPDATE action_queue SET status = ?, attempts = attempts + 1, retry_after = ?,
      error_code = ?, error_message = ?, conflict_json = ?, updated_at = ? WHERE id = ?`,
    status,
    retryAfter,
    result.code || '',
    result.error || '',
    result.code === 'WORK_PACK_ANSWER_CONFLICT' && result.conflicts && result.currentInstance && result.mergedPatches
      ? JSON.stringify({ conflicts: result.conflicts, currentInstance: result.currentInstance, mergedPatches: result.mergedPatches }) : '',
    now,
    id,
  );
}

export async function retryConflict(id: string, action: OfflineAction) {
  const db = await getDatabase();
  const problem = await db.getFirstAsync<{ error_code: string }>('SELECT error_code FROM action_queue WHERE id = ?', id);
  if (['WORK_PACK_ANSWER_CONFLICT', 'VISIT_REVISION_CONFLICT', 'VISIT_SELECTION_REQUIRED'].includes(problem?.error_code || '')) {
    throw new Error('Open the job and review the specific changes before trying again.');
  }
  const now = new Date().toISOString();
  const lane = await workOrderFieldLane(db, action.workOrderId, action.fieldLane);
  const queuedAction = { ...action, fieldLane: lane };
  const result = await db.runAsync(
    `UPDATE action_queue
      SET id = ?, work_order_id = ?, field_lane = ?, payload = ?, status = 'queued', attempts = 0,
        dispatched_at = '', retry_after = '', error_code = '', error_message = '', created_at = ?, updated_at = ?
      WHERE id = ? AND work_order_id = ? AND field_lane = ? AND status = 'conflict'`,
    action.clientActionId,
    action.workOrderId,
    lane,
    JSON.stringify(queuedAction),
    now,
    now,
    id,
    action.workOrderId,
    lane,
  );
  if (result.changes !== 1) {
    throw new Error('This saved change was updated before it could be retried.');
  }
}

export async function discardAction(id: string) {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM action_queue WHERE id = ?', id);
}

export async function listProblemActions() {
  const db = await getDatabase();
  return db.getAllAsync<QueueRow>(
    "SELECT * FROM action_queue WHERE status IN ('conflict', 'rejected') ORDER BY updated_at DESC",
  );
}

/** Keep only the server-verified local delta and values explicitly chosen by the worker. */
export function resolvedWorkPackAnswerPatches(state: WorkPackAnswerConflictState, choices: readonly WorkPackAnswerConflictChoice[]) {
  const key = (value: { sectionKey: string; repeatInstanceKey?: string; promptKey: string }) => JSON.stringify([value.sectionKey, value.repeatInstanceKey || '', value.promptKey]);
  const selected = new Map(choices.map(choice => [key(choice), choice.use]));
  if (selected.size !== state.conflicts.length || choices.length !== state.conflicts.length
    || state.conflicts.some(conflict => !['local', 'saved'].includes(selected.get(key(conflict)) || ''))) {
    throw new Error('Choose Mine or Saved for every changed answer.');
  }
  let patches: FieldWorkPackSectionPatch[] = state.mergedPatches.map(patch => ({ ...patch,
    repeatInstanceKey: patch.repeatInstanceKey || '', remove: patch.remove === true, answers: { ...patch.answers } }));
  for (const conflict of state.conflicts) {
    if (selected.get(key(conflict)) === 'saved') continue;
    const repeatInstanceKey = conflict.repeatInstanceKey || '';
    if (!conflict.promptKey && repeatInstanceKey) {
      if (conflict.local !== null && (!conflict.local || typeof conflict.local !== 'object' || Array.isArray(conflict.local))) {
        throw new Error('The saved item needs to be refreshed before resolving it.');
      }
      patches = mergeSectionPatches(patches, [{ sectionKey: conflict.sectionKey, repeatInstanceKey,
        remove: conflict.local === null, answers: conflict.local === null ? {} : conflict.local as Record<string, unknown> }]);
    } else {
      patches = mergeSectionPatches(patches, [{ sectionKey: conflict.sectionKey, repeatInstanceKey,
        remove: false, answers: { [conflict.promptKey]: conflict.local } }]);
    }
  }
  return patches;
}

export async function resolveWorkPackAnswerConflict(id: string, current: FieldActivityWorkPack, choices: readonly WorkPackAnswerConflictChoice[]) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<QueueRow>("SELECT * FROM action_queue WHERE id = ? AND status = 'conflict' AND error_code = 'WORK_PACK_ANSWER_CONFLICT'", id);
  if (!row?.conflict_json) throw new Error('This saved conflict changed. Reopen the job and review it.');
  const action = JSON.parse(row.payload) as OfflineAction;
  const state = JSON.parse(row.conflict_json) as WorkPackAnswerConflictState;
  if (current.instance.workOrderId !== row.work_order_id || action.type !== 'work_pack_commit') {
    throw new Error('This form does not belong to the saved job.');
  }
  if (current.instance.id !== state.currentInstance.id || current.instance.responseSha256 !== state.currentInstance.responseSha256) {
    // Resend the original immutable draft to obtain a fresh comparison, without applying these outdated choices.
    await db.runAsync("UPDATE action_queue SET status='queued', retry_after='' WHERE id=? AND payload=? AND conflict_json=? AND status='conflict'", id, row.payload, row.conflict_json);
    throw new Error('This form changed again. Your original draft is syncing so you can review the latest choices.');
  }
  const patches = resolvedWorkPackAnswerPatches(state, choices);
  const now = new Date().toISOString();
  const next: OfflineAction = { ...action, clientActionId: 'act-' + Crypto.randomUUID(), caseInstanceId: current.instance.id,
    expectedResponseSha256: current.instance.responseSha256, sectionPatches: patches };
  if (Object.keys(action.dependencyResolutions || {}).length || action.artifactLinks?.length || action.referenceAcknowledgements?.length) {
    throw new Error('Review the separate governed file or dependency change before retrying.');
  }
  const result = patches.length
    ? await db.runAsync(`UPDATE action_queue SET id=?, payload=?, status='queued', attempts=0, dispatched_at='', retry_after='',
      error_code='', error_message='', conflict_json='', created_at=?, updated_at=?
      WHERE id=? AND payload=? AND conflict_json=? AND status='conflict'`,
      next.clientActionId, JSON.stringify(next), now, now, id, row.payload, row.conflict_json)
    : await db.runAsync("DELETE FROM action_queue WHERE id=? AND payload=? AND conflict_json=? AND status='conflict'", id, row.payload, row.conflict_json);
  if (!result.changes) throw new Error('This saved conflict changed. Reopen the job and review it.');
}

export async function jobWorkPackIssues(workOrderId: string) {
  const db = await getDatabase();
  const rows = await db.getAllAsync<QueueRow>(
    "SELECT * FROM action_queue WHERE work_order_id = ? AND status IN ('conflict', 'rejected') ORDER BY updated_at DESC",
    workOrderId,
  );
  const problems: Record<string, string> = {};
  const conflicts: PendingWorkPackAnswerConflict[] = [];
  for (const row of rows) {
    try {
      const action = JSON.parse(row.payload) as OfflineAction;
      if (!action.caseInstanceId || !action.type.startsWith('work_pack_')) continue;
      problems[action.caseInstanceId] ??= row.error_message
        || (row.status === 'conflict'
          ? 'The server has a newer work-pack or customer record.'
          : 'This saved work-pack change was rejected.');
      if (row.error_code !== 'WORK_PACK_ANSWER_CONFLICT' || !row.conflict_json) continue;
      const state = JSON.parse(row.conflict_json) as WorkPackAnswerConflictState;
      if (!state.currentInstance?.id || !Array.isArray(state.conflicts) || !Array.isArray(state.mergedPatches)) continue;
      conflicts.push({ ...state, actionId: row.id, instanceKey: action.workPackInstanceKey || '', caseInstanceId: action.caseInstanceId });
    } catch {
      // Invalid queue rows remain visible in the generic Sync problem list.
    }
  }
  return { problems, conflicts };
}

export async function listPendingWorkPackActions(workOrderId: string) {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ payload: string }>(
    `SELECT payload FROM action_queue
      WHERE work_order_id = ? AND status IN ('queued', 'retry')
      ORDER BY created_at`,
    workOrderId,
  );
  const pending: Record<string, OfflineActionType[]> = {};
  for (const row of rows) {
    try {
      const action = JSON.parse(row.payload) as OfflineAction;
      if (!action.caseInstanceId || !action.type.startsWith('work_pack_')) continue;
      const actions = pending[action.caseInstanceId] || [];
      if (!actions.includes(action.type)) actions.push(action.type);
      pending[action.caseInstanceId] = actions;
    } catch {
      // Invalid rows remain isolated in the generic Sync problem list.
    }
  }
  return pending;
}

type AddUploadInput = Omit<
  UploadRow,
  'field_lane' | 'client_upload_id' | 'evidence_envelope' | 'session_id' | 'uploaded_parts' | 'status' | 'attempts' | 'error_message' | 'created_at'
> & {
  evidenceEnvelope: Omit<EvidenceCaptureEnvelope, 'integrity'>;
  clearSettingKey?: string;
};

export async function addUpload(input: AddUploadInput, expectedOwner?: LocalDataOwner) {
  if (expectedOwner) assertLocalDataOwner(expectedOwner);
  const encrypted = await encryptFileForQueue(input.local_uri, input.id);
  if (expectedOwner) {
    try { assertLocalDataOwner(expectedOwner); }
    catch (error) { deleteEncryptedBundle(encrypted.bundle); throw error; }
  }
  const db = await getDatabase();
  if (expectedOwner) assertLocalDataOwner(expectedOwner);
  const now = new Date().toISOString();
  const lane = await workOrderFieldLane(db, input.work_order_id);
  const evidenceEnvelope = completeEvidenceEnvelope(input.evidenceEnvelope, {
    digestHex: encrypted.sha256Hex,
    byteLength: encrypted.sizeBytes,
  });
  try {
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO upload_queue
          (id, work_order_id, field_lane, client_upload_id, local_uri, file_name, content_type, size_bytes, category, caption,
           evidence_envelope, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.id,
        input.work_order_id,
        lane,
        input.id,
        encrypted.bundle,
        input.file_name,
        input.content_type,
        encrypted.sizeBytes,
        input.category,
        input.caption,
        JSON.stringify(evidenceEnvelope),
        now,
        now,
      );
      if (input.clearSettingKey) {
        await db.runAsync(
          "INSERT INTO settings (key, value) VALUES (?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          input.clearSettingKey,
        );
      }
    });
  } catch (error) {
    deleteEncryptedBundle(encrypted.bundle);
    throw error;
  }
}

export async function queuedUploads(mode: FieldAccessMode) {
  const db = await getDatabase();
  return db.getAllAsync<UploadRow>(
    "SELECT * FROM upload_queue WHERE field_lane = ? AND status IN ('queued', 'uploading', 'retry') ORDER BY created_at LIMIT 10",
    mode,
  );
}

export async function listProblemUploads() {
  const db = await getDatabase();
  return db.getAllAsync<UploadRow>(
    "SELECT * FROM upload_queue WHERE status = 'rejected' ORDER BY updated_at DESC",
  );
}

// Read only the evidence references needed to avoid asking for a second copy.
// The upload dispatcher reads a limited batch and cannot represent the whole job.
export type JobUploadStatus = {
  caseId: string | null;
  policyId: string | null;
  requirementId: string | null;
  status: Exclude<UploadRow['status'], 'completed'>;
};

export async function getJobUploadStatus(workOrderId: string) {
  const db = await getDatabase();
  return db.getAllAsync<JobUploadStatus>(`SELECT status,
      json_extract(envelope, '$.identifiers.complianceCaseId') AS caseId,
      json_extract(envelope, '$.identifiers.evidencePolicyVersionId') AS policyId,
      json_extract(envelope, '$.identifiers.evidenceRequirementId') AS requirementId
    FROM (
      SELECT u.status, CASE WHEN json_valid(u.evidence_envelope) THEN u.evidence_envelope ELSE '{}' END AS envelope
      FROM upload_queue u JOIN jobs j ON j.id = u.work_order_id AND j.field_lane = u.field_lane
      WHERE u.work_order_id = ? AND u.status IN ('queued', 'uploading', 'retry', 'rejected')
    )`, workOrderId);
}

export async function updateUpload(id: string, values: Partial<Pick<UploadRow, 'client_upload_id' | 'session_id' | 'uploaded_parts' | 'status' | 'attempts' | 'error_message'>>) {
  const db = await getDatabase();
  const current = await db.getFirstAsync<UploadRow>('SELECT * FROM upload_queue WHERE id = ?', id);
  if (!current) return;
  await db.runAsync(
    `UPDATE upload_queue SET client_upload_id = ?, session_id = ?, uploaded_parts = ?, status = ?, attempts = ?,
      error_message = ?, updated_at = ? WHERE id = ?`,
    values.client_upload_id ?? current.client_upload_id,
    values.session_id ?? current.session_id,
    values.uploaded_parts ?? current.uploaded_parts,
    values.status ?? current.status,
    values.attempts ?? current.attempts,
    values.error_message ?? current.error_message,
    new Date().toISOString(),
    id,
  );
}

export async function completeUpload(id: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ local_uri: string }>('SELECT local_uri FROM upload_queue WHERE id = ?', id);
  if (row) {
    deleteEncryptedBundle(row.local_uri);
  }
  const workPackLink = await db.getFirstAsync<{ found: number }>(`SELECT 1 found
    FROM action_queue
    WHERE status IN ('queued', 'retry', 'conflict')
      AND instr(payload, ?) > 0
    LIMIT 1`, `"clientUploadId":"${id}"`);
  if (workPackLink) {
    await db.runAsync(`UPDATE upload_queue
      SET local_uri = '', status = 'completed', error_message = '', updated_at = ?
      WHERE id = ?`, new Date().toISOString(), id);
    return;
  }
  await db.runAsync('DELETE FROM upload_queue WHERE id = ?', id);
}

export async function discardUpload(id: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ local_uri: string }>(
    'SELECT local_uri FROM upload_queue WHERE id = ?',
    id,
  );
  if (row?.local_uri) deleteEncryptedBundle(row.local_uri);
  await db.runAsync('DELETE FROM upload_queue WHERE id = ?', id);
}

export async function queueCounts() {
  const db = await getDatabase();
  const actions = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) count FROM action_queue WHERE status IN ('queued', 'retry')");
  const uploads = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) count FROM upload_queue WHERE status IN ('queued', 'uploading', 'retry')");
  // A validation error stops automatic submission, but the form must still
  // block a business change until the worker resolves it.
  const activityCompletions = await db.getFirstAsync<{ count: number; errors: number }>(`SELECT
    COALESCE(SUM(CASE WHEN json_extract(value, '$.finishRequested') = 1 THEN 1 ELSE 0 END), 0) count,
    COALESCE(SUM(CASE WHEN TRIM(COALESCE(json_extract(value, '$.finishError'), '')) <> '' THEN 1 ELSE 0 END), 0) errors
    FROM settings
    WHERE key LIKE 'activity-form:%'
      AND json_valid(value)
      AND COALESCE(json_extract(value, '$.record.status'), '') <> 'submitted_for_creditex_review'`);
  const conflicts = await db.getFirstAsync<{ count: number }>(`SELECT
    (SELECT COUNT(*) FROM action_queue WHERE status IN ('conflict', 'rejected'))
    + (SELECT COUNT(*) FROM upload_queue WHERE status = 'rejected') count`);
  const rentalSaves = await db.getFirstAsync<{ count: number; errors: number }>(`SELECT COUNT(*) count,
    COALESCE(SUM(CASE WHEN json_extract(value, '$.status') = 'conflict' THEN 1 ELSE 0 END), 0) errors
    FROM settings WHERE key LIKE 'rental-save:%' AND json_valid(value)
      AND json_extract(value, '$.status') <> 'succeeded'`);
  const rentalPhotos = await db.getFirstAsync<{ count: number }>(`SELECT COUNT(*) count
    FROM settings, json_each(CASE WHEN json_valid(settings.value) THEN settings.value ELSE '{}' END, '$.photos') photo
    WHERE settings.key LIKE 'rental-save:%' AND json_valid(settings.value)
      AND json_extract(settings.value, '$.status') <> 'succeeded'
      AND COALESCE(json_extract(photo.value, '$.linked'), 0) <> 1`);
  const rentalDocuments = await db.getFirstAsync<{ count: number }>(`SELECT COALESCE(SUM(json_array_length(value)), 0) count
    FROM settings WHERE key LIKE 'rental-documents:%' AND json_valid(value)`);
  return {
    actions: (actions?.count || 0) + (activityCompletions?.count || 0) + (rentalSaves?.count || 0),
    uploads: (uploads?.count || 0) + (rentalPhotos?.count || 0) + (rentalDocuments?.count || 0),
    conflicts: (conflicts?.count || 0) + (activityCompletions?.errors || 0) + (rentalSaves?.errors || 0),
  };
}

export async function getSetting(key: string, owner?: LocalDataOwner) {
  const db = await getDatabase();
  if (owner) assertLocalDataOwner(owner);
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
  if (owner) assertLocalDataOwner(owner);
  return row?.value || '';
}

export async function setSetting(key: string, value: string, owner?: LocalDataOwner) {
  const db = await getDatabase();
  if (owner) assertLocalDataOwner(owner);
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value,
  );
  if (owner) assertLocalDataOwner(owner);
}

export async function listActivityFormCacheSettings() {
  const db = await getDatabase();
  return db.getAllAsync<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key LIKE 'activity-form:%' ORDER BY key",
  );
}

export type PendingActivityCompletion = {
  workOrderId: string;
  intentId: string;
  retrying: number;
  error: string;
};

export async function listPendingActivityCompletions() {
  const db = await getDatabase();
  return db.getAllAsync<PendingActivityCompletion>(`SELECT
    json_extract(value, '$.record.workOrderId') workOrderId,
    json_extract(value, '$.record.intentId') intentId,
    CASE WHEN json_extract(value, '$.finishRequested') = 1 THEN 1 ELSE 0 END retrying,
    TRIM(COALESCE(json_extract(value, '$.finishError'), '')) error
    FROM settings
    WHERE key LIKE 'activity-form:%' AND json_valid(value)
      AND COALESCE(json_extract(value, '$.record.status'), '') <> 'submitted_for_creditex_review'
      AND key = 'activity-form:' || workOrderId || ':' || intentId
      AND (retrying = 1 OR error <> '')
    ORDER BY retrying, key`);
}

export async function listLocallyFinishedActivityIntentIds(workOrderId: string) {
  const rows = await (await getDatabase()).getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM settings WHERE key LIKE ? ORDER BY key',
    `activity-form:${workOrderId}:%`,
  );
  const complete: string[] = [];
  const waiting: string[] = [];
  const needsReview: string[] = [];
  for (const row of rows) {
    try {
      const cache = JSON.parse(row.value) as {
        record?: { workOrderId?: unknown; intentId?: unknown; status?: unknown };
        finishRequested?: unknown;
        finishError?: unknown;
      };
      if (cache.record?.workOrderId !== workOrderId || typeof cache.record.intentId !== 'string') continue;
      const id = cache.record.intentId;
      if (row.key !== `activity-form:${workOrderId}:${id}`) continue;
      if (cache.record.status === 'submitted_for_creditex_review') complete.push(id);
      else if (cache.finishRequested === true) waiting.push(id);
      else if (typeof cache.finishError === 'string' && cache.finishError.trim()) needsReview.push(id);
    } catch {
      // Ignore malformed legacy settings. The server record remains authoritative.
    }
  }
  return { complete, waiting, needsReview };
}

export type JobCompletionQueueState = {
  finish: null | { status: string; errorCode: string; errorMessage: string };
};

export async function getJobCompletionQueueState(workOrderId: string): Promise<JobCompletionQueueState> {
  const db = await getDatabase();
  const finish = await db.getFirstAsync<{ status: string; error_code: string; error_message: string }>(`SELECT status, error_code, error_message
    FROM action_queue
    WHERE work_order_id = ?
      AND json_valid(payload)
      AND json_extract(payload, '$.type') = 'advance_field_job'
      AND json_extract(payload, '$.transition') = 'finish'
    ORDER BY CASE status WHEN 'queued' THEN 0 WHEN 'retry' THEN 1 WHEN 'conflict' THEN 2 ELSE 3 END,
      updated_at DESC
    LIMIT 1`, workOrderId);
  return {
    finish: finish ? {
      status: finish.status,
      errorCode: finish.error_code,
      errorMessage: finish.error_message,
    } : null,
  };
}

// Sign-in, connectivity and background sync can request the same owner concurrently.
let preparingOwner: { key: string; ready: Promise<void> } | null = null;

export async function prepareLocalDataOwner(firebaseUid: string) {
  const ownerUid = firebaseUid.trim();
  if (!ownerUid) throw new Error('A signed-in account is required before opening local field data.');
  if (preparingOwner) {
    if (preparingOwner.key !== ownerUid) throw new Error('The local account is changing. Try again when it is ready.');
    return preparingOwner.ready;
  }
  const ready = prepareOwnerStorage(ownerUid);
  preparingOwner = { key: ownerUid, ready };
  try {
    await ready;
  } finally {
    preparingOwner = null;
  }
}

async function prepareOwnerStorage(ownerUid: string) {
  const currentOwnerUid = await SecureStore.getItemAsync(DATABASE_OWNER_KEY);
  if (currentOwnerUid === ownerUid) return;
  if (currentOwnerUid) {
    const pending = await queueCounts();
    if (pending.actions || pending.uploads || pending.conflicts) {
      throw new Error('Sync or resolve the saved work for your current business before switching. Your work is still on this device.');
    }
  }
  await purgeLocalData();
  await SecureStore.setItemAsync(DATABASE_OWNER_KEY, ownerUid, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

/** Old app builds stored one Firebase account without its business identifier. */
export async function legacyLocalWork(firebaseUid: string) {
  const oldKey = `firebase:${firebaseUid}`;
  if (await SecureStore.getItemAsync(DATABASE_OWNER_KEY) !== oldKey) return null;
  const counts = await queueCounts();
  if (!counts.actions && !counts.uploads && !counts.conflicts) return null;
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ id: string; field_lane: string }>(`SELECT id, field_lane FROM jobs
    UNION SELECT work_order_id id, field_lane FROM action_queue
    UNION SELECT work_order_id id, field_lane FROM upload_queue
    UNION SELECT json_extract(value, '$.workOrderId') id, 'trade_team' field_lane FROM settings
      WHERE key LIKE 'rental-save:%' AND json_valid(value)
    UNION SELECT json_extract(value, '$.record.workOrderId') id, 'trade_team' field_lane FROM settings
      WHERE key LIKE 'activity-form:%' AND json_valid(value)
    UNION SELECT json_extract(document.value, '$.workOrderId') id, 'trade_team' field_lane
      FROM settings, json_each(CASE WHEN settings.key LIKE 'rental-documents:%' AND json_valid(settings.value) THEN settings.value ELSE '[]' END) document
      WHERE settings.key LIKE 'rental-documents:%'`);
  const ids = [...new Set(rows.map(row => row.id).filter(Boolean))];
  if (!ids.length) throw new Error('Your earlier saved work needs recovery before changing business. Keep this app installed so the files are retained.');
  return { oldKey, workOrderIds: ids, lanes: [...new Set(rows.map(row => row.field_lane))] };
}

function changeRentalOwner(value: unknown, previousKey: string, nextKey: string): unknown {
  if (Array.isArray(value)) return value.map(entry => changeRentalOwner(entry, previousKey, nextKey));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key,
    key === 'ownerKey' && entry === previousKey ? nextKey : changeRentalOwner(entry, previousKey, nextKey)]));
}

/** Call only after the server proves every retained job belongs to the selected business. */
export async function migrateLegacyLocalOwner(firebaseUid: string, nextKey: string) {
  const previousKey = `firebase:${firebaseUid}`;
  if (await SecureStore.getItemAsync(DATABASE_OWNER_KEY) !== previousKey) return;
  if (!nextKey.startsWith(`firebase:${encodeURIComponent(firebaseUid)}:`) || nextKey === previousKey) throw new Error('A verified business is required to recover saved work.');
  localOwnerEpoch++;
  for (const listener of localOwnerListeners) listener();
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const settings = await db.getAllAsync<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key LIKE 'rental-save:%' OR key LIKE 'rental-result:%' OR key LIKE 'rental-documents:%'");
    for (const row of settings) {
      let value: unknown;
      try { value = JSON.parse(row.value); }
      catch { throw new Error('A saved rental record needs recovery. Its files have been retained.'); }
      const newKey = row.key.replace(`:${encodeURIComponent(previousKey)}:`, `:${encodeURIComponent(nextKey)}:`);
      await db.runAsync('DELETE FROM settings WHERE key = ?', row.key);
      await db.runAsync('INSERT INTO settings (key, value) VALUES (?, ?)', newKey,
        JSON.stringify(changeRentalOwner(value, previousKey, nextKey)));
    }
  });
  await SecureStore.setItemAsync(DATABASE_OWNER_KEY, nextKey, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

function purgeRentalLocalPhotos() {
  const documents = new Directory(Paths.document);
  for (const name of ['rental-save-photos', 'rental-original-photos', 'rental-professional-documents']) {
    const directory = new Directory(documents, name);
    if (directory.exists) directory.delete();
  }
  // Earlier rental captures used individual UUID files directly in documents. Delete only that exact owned pattern.
  if (documents.exists) for (const entry of documents.list()) {
    if (entry instanceof File && /^rental-photo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|heic)$/i.test(entry.name)) entry.delete();
  }
}

export async function purgeLocalData(expectedOwnerKey?: string) {
  // A revoked login may still be waiting to prepare its own storage. Never
  // erase queued work belonging to the previous business on this phone.
  if (expectedOwnerKey !== undefined) {
    const epoch = localOwnerEpoch;
    if (!expectedOwnerKey || await SecureStore.getItemAsync(DATABASE_OWNER_KEY) !== expectedOwnerKey
      || epoch !== localOwnerEpoch || (preparingOwner && preparingOwner.key !== expectedOwnerKey)) return;
  }
  if (purgePromise) return purgePromise;
  localOwnerEpoch += 1;
  for (const listener of localOwnerListeners) listener();
  const activeDatabase = databasePromise;
  databasePromise = null;
  purgePromise = (async () => {
    if (activeDatabase) {
      const db = await activeDatabase;
      await db.closeAsync();
    }
    purgeRentalLocalPhotos();
    if (Platform.OS === 'ios') {
      // iOS gives missing, open and undeletable files the same error code.
      // A failed listing or deletion must leave ownership and keys intact.
      const path = SQLite.defaultDatabaseDirectory;
      if (!path) throw new Error('The local database directory is unavailable.');
      const directory = new Directory(path.startsWith('/') ? `file://${path}` : path);
      directory.create({ idempotent: true, intermediates: true });
      if (directory.list().some(entry => entry.name === DATABASE_NAME)) {
        await SQLite.deleteDatabaseAsync(DATABASE_NAME);
      }
    } else {
      try {
        await SQLite.deleteDatabaseAsync(DATABASE_NAME);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ERR_DATABASE_NOT_FOUND')) throw error;
      }
    }
    await SecureStore.deleteItemAsync(DATABASE_KEY_NAME);
    await SecureStore.deleteItemAsync(DATABASE_OWNER_KEY);
    purgeEncryptedFiles();
    purgeFieldWorkPackReferenceDocuments();
    await purgeEncryptionKey();
  })().finally(() => {
    purgePromise = null;
  });
  return purgePromise;
}
