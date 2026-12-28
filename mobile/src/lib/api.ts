import type { User } from 'firebase/auth';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';

import { API_BASE_URL, APP_VERSION, MOBILE_PLATFORM } from '@/lib/config';
import { getDeviceId } from '@/lib/device';
import { firebaseAuth } from '@/lib/auth';
import { getFieldPrincipal, getFieldSessionToken } from '@/lib/field-session';
import { businessSessionRevision, getBusinessSession } from '@/lib/business-session';

const JSON_REQUEST_TIMEOUT_MS = 20_000;
const REPORT_REQUEST_TIMEOUT_MS = 120_000;
const MULTIPART_REQUEST_TIMEOUT_MS = 120_000;

export type ApiRequestOptions = { operation?: 'report' | 'restore-access'; expectedBusinessKey?: string };

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly minimumVersion = '',
    public readonly payload: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}

async function bearer(user?: User | null) {
  const active = user || firebaseAuth.currentUser;
  if (!active) throw new ApiError('Sign in to continue.', 401, 'AUTH_REQUIRED');
  // Firebase refreshes expired tokens itself. Forcing a refresh on each call
  // signal adds an unnecessary network round trip to every ICE candidate.
  return active.getIdToken();
}

async function authenticatedHeaders(init: RequestInit, user?: User | null, discovery = false, expectedBusinessKey?: string, restoring = false) {
  const [deviceId, fieldToken] = await Promise.all([getDeviceId(), getFieldSessionToken()]);
  const headers = new Headers(init.headers);
  headers.delete('X-TLink-Business');
  if (restoring && (fieldToken || !expectedBusinessKey || !user || firebaseAuth.currentUser?.uid !== user.uid)) {
    throw new ApiError('Your sign-in changed. Open TLink again.', 409, 'BUSINESS_CHANGED');
  }
  if (!fieldToken && !discovery) {
    const active = user || firebaseAuth.currentUser;
    const session = active ? await getBusinessSession(active.uid, restoring) : null;
    if (!session) throw new ApiError('Choose a business to continue.', 409, 'BUSINESS_SELECTION_REQUIRED');
    if (expectedBusinessKey && session.principal.localOwnerKey !== expectedBusinessKey) {
      throw new ApiError('Your business changed. Reopen this item before continuing.', 409, 'BUSINESS_CHANGED');
    }
    if (!session.business.manualOnly) headers.set('X-TLink-Business', session.business.ownerUid);
  }
  if (fieldToken && expectedBusinessKey && (await getFieldPrincipal())?.localOwnerKey !== expectedBusinessKey) {
    throw new ApiError('Your business changed. Reopen this item before continuing.', 409, 'BUSINESS_CHANGED');
  }
  headers.set('Authorization', fieldToken
    ? `TLinkField ${fieldToken}`
    : `Bearer ${await bearer(user)}`);
  headers.set('x-aea-device-id', deviceId);
  headers.set('x-aea-platform', MOBILE_PLATFORM);
  headers.set('x-aea-app-version', APP_VERSION);
  return headers;
}

async function deviceHeaders(init: RequestInit) {
  const headers = new Headers(init.headers);
  headers.set('x-aea-device-id', await getDeviceId());
  headers.set('x-aea-platform', MOBILE_PLATFORM);
  headers.set('x-aea-app-version', APP_VERSION);
  return headers;
}

function normaliseSha256(value: string) {
  const normalised = value.trim().toLowerCase().replace(/^sha256:/, '');
  return /^[0-9a-f]{64}$/.test(normalised) ? normalised : '';
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

async function fetchJson(url: string, init: RequestInit, options: ApiRequestOptions = {}) {
  const controller = new AbortController();
  const multipart = init.body instanceof FormData;
  const abort = () => controller.abort();
  init.signal?.addEventListener('abort', abort, { once: true });
  if (init.signal?.aborted) controller.abort();
  const timeout = setTimeout(() => controller.abort(), multipart ? MULTIPART_REQUEST_TIMEOUT_MS
    : options.operation === 'report' ? REPORT_REQUEST_TIMEOUT_MS : JSON_REQUEST_TIMEOUT_MS);
  try {
    const request = { ...init, signal: controller.signal };
    return await (multipart ? expoFetch(url, request) : fetch(url, request));
  } catch (error) {
    if (controller.signal.aborted && !init.signal?.aborted) {
      throw new ApiError(
        options.operation === 'report'
          ? 'The report service took too long to respond. Your finish request is saved and will check the result again.'
          : 'TLink took too long to reply. Check your connection and refresh the record before trying again.',
        408,
        'NETWORK_TIMEOUT',
      );
    }
    if (!controller.signal.aborted && error instanceof TypeError) {
      throw new ApiError('Your phone could not reach TLink. Check your connection and refresh before trying again.', 0, 'NETWORK_UNAVAILABLE');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    init.signal?.removeEventListener('abort', abort);
  }
}

export async function governedReferenceDocumentBytesSha256(bytes: Uint8Array) {
  const exactBytes = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(exactBytes).set(bytes);
  return bytesToHex(new Uint8Array(
    await digest(CryptoDigestAlgorithm.SHA256, exactBytes),
  ));
}

async function responseBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch { /* An upstream size limit or outage may return text instead of JSON. */ }
  if (response.status === 413) throw new ApiError(
    'The upload exceeds the server size limit. Your original remains on this phone.',
    413, 'UPLOAD_TOO_LARGE',
  );
  throw new ApiError(
    'TLink could not confirm the result. Queued work is retained on this phone. Refresh to check what reached TLink before trying again.',
    response.status, 'INVALID_SERVER_RESPONSE',
  );
}

export async function apiRequest<T>(path: string, init: RequestInit = {}, user?: User | null, options: ApiRequestOptions = {}) {
  const revision = businessSessionRevision();
  // Only read-only verification for the last signed-in business may use
  // its paused session. Unselected discovery never receives a business header.
  const restoring = options.operation === 'restore-access';
  if (restoring && ((path !== '/api/field/access' && path !== '/api/field/access?openingJobs=1'
    && path !== '/api/trade-businesses?restoreAccess=1')
    || (init.method ?? 'GET') !== 'GET' || init.body != null)) {
    throw new ApiError('Choose a business to continue.', 409, 'BUSINESS_SELECTION_REQUIRED');
  }
  const headers = await authenticatedHeaders(init, user,
    path === '/api/trade-businesses' || path === '/api/trade-businesses/restore-cache', options.expectedBusinessKey, restoring);
  const assertBusiness = () => {
    if (revision !== businessSessionRevision() || (restoring && firebaseAuth.currentUser?.uid !== user?.uid)) {
      throw new ApiError('Your business changed. Reopen this item before continuing.', 409, 'BUSINESS_CHANGED');
    }
  };
  assertBusiness();
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetchJson(`${API_BASE_URL}${path}`, { ...init, headers }, options);
  const body = await responseBody(response);
  assertBusiness();
  if (!response.ok) {
    const error = new ApiError(
      String(body.error || 'The request could not be completed.'),
      response.status,
      String(body.code || ''),
      String(body.minimumVersion || ''),
      body,
    );
    throw error;
  }
  return body as T;
}

/** Private assessment files use the same device and selected-business authority as their form. */
export async function downloadElectricalAssessmentFile(
  recordId: string, view: 'pdf' | 'evidence', expectedBusinessKey: string, evidenceId = '',
): Promise<{ bytes: Uint8Array; contentType: string }> {
  return downloadOfficialAssessmentFile('/api/trade-veu-electrical-assessments', 'PIESA', recordId, view, expectedBusinessKey, evidenceId);
}

export async function downloadSafetyCheckFile(
  recordId: string, view: 'pdf' | 'evidence', expectedBusinessKey: string, evidenceId = '',
): Promise<{ bytes: Uint8Array; contentType: string }> {
  return downloadOfficialAssessmentFile('/api/trade-safety-checks', 'SAFETY_CHECK', recordId, view, expectedBusinessKey, evidenceId);
}

export function downloadBusinessFormPdf(workOrderId: string, formId: string, version: number, businessKey: string) {
  if (!workOrderId || !Number.isSafeInteger(version) || version < 0) throw new Error("Choose a saved report.");
  return downloadOfficialAssessmentFile('/api/trade-job-forms', 'JOB_FORM', formId, 'pdf', businessKey, '', { workOrderId, version });
}

async function downloadOfficialAssessmentFile(
  endpoint: '/api/trade-veu-electrical-assessments' | '/api/trade-safety-checks' | '/api/trade-job-forms', code: 'PIESA' | 'SAFETY_CHECK' | 'JOB_FORM',
  recordId: string, view: 'pdf' | 'evidence', expectedBusinessKey: string, evidenceId: string, business?: { workOrderId: string; version: number },
): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(recordId) || !expectedBusinessKey || (view !== 'pdf' && view !== 'evidence')
    || (view === 'evidence' && !/^[A-Za-z0-9_-]{1,160}$/.test(evidenceId))) {
    throw new ApiError('This assessment file request is invalid.', 400, `${code}_FILE_REQUEST_INVALID`);
  }
  const revision = businessSessionRevision();
  const assertBusiness = () => {
    if (revision !== businessSessionRevision()) throw new ApiError('Your business changed. Reopen this assessment.', 409, 'BUSINESS_CHANGED');
  };
  const headers = await authenticatedHeaders({}, undefined, false, expectedBusinessKey);
  assertBusiness();
  const path = business ? `${endpoint}?mode=pdf&workOrderId=${encodeURIComponent(business.workOrderId)}&formId=${encodeURIComponent(recordId)}&version=${business.version}`
    : `${endpoint}?recordId=${encodeURIComponent(recordId)}&view=${view}${view === 'evidence' ? `&evidenceId=${encodeURIComponent(evidenceId)}` : ''}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REPORT_REQUEST_TIMEOUT_MS);
  try {
    const response = await expoFetch(`${API_BASE_URL}${path}`, { method: 'GET', headers, redirect: 'error', signal: controller.signal });
    assertBusiness();
    if (!response.ok) {
      const body = await responseBody(response);
      throw new ApiError(String(body.error || 'The assessment file could not be saved.'), response.status, String(body.code || `${code}_FILE_UNAVAILABLE`));
    }
    const contentType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    const maximum = 12 * 1024 * 1024;
    const advertised = response.headers.get('content-length');
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(contentType) || (view === 'pdf' && contentType !== 'application/pdf')
      || (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > maximum))) {
      throw new ApiError('The assessment file was not a supported document.', 409, `${code}_FILE_INVALID`);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new ApiError('The assessment document is empty.', 409, `${code}_FILE_INVALID`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        assertBusiness();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maximum) throw new ApiError('The assessment file is too large.', 413, `${code}_FILE_INVALID`);
        chunks.push(chunk.value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    assertBusiness();
    const actualType = new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-' ? 'application/pdf'
      : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
        : bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : '';
    if (bytes.length < 5 || actualType !== contentType || (advertised !== null && Number(advertised) !== bytes.length)) {
      throw new ApiError('The assessment document could not be verified.', 409, `${code}_FILE_INVALID`);
    }
    return { bytes, contentType };
  } catch (error) {
    if (controller.signal.aborted) throw new ApiError('The assessment file download took too long. Try saving the file again.', 408, 'NETWORK_TIMEOUT');
    throw error;
  } finally { clearTimeout(timeout); }
}

/** Rental photos remain private job evidence and are opened with the current business authority. */
export async function downloadRentalEvidencePhoto(
  jobMediaId: string, expectedBusinessKey: string, signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(jobMediaId) || !expectedBusinessKey) {
    throw new ApiError('This saved photo request is invalid.', 400, 'RENTAL_PHOTO_REQUEST_INVALID');
  }
  const revision = businessSessionRevision();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const assertSession = () => {
    if (revision !== businessSessionRevision()) throw new ApiError('Your business changed. Reopen this photo.', 409, 'BUSINESS_CHANGED');
    if (controller.signal.aborted) throw new ApiError('Photo preview cancelled.', 408, 'RENTAL_PHOTO_CANCELLED');
  };
  const timeout = setTimeout(abort, JSON_REQUEST_TIMEOUT_MS);
  try {
    assertSession();
    const headers = await authenticatedHeaders({}, undefined, false, expectedBusinessKey);
    assertSession();
    const response = await expoFetch(`${API_BASE_URL}/api/trade-field-work?preview=${encodeURIComponent(jobMediaId)}`, {
      method: 'GET', headers, redirect: 'error', signal: controller.signal,
    });
    assertSession();
    if (!response.ok) {
      const body = await responseBody(response);
      assertSession();
      throw new ApiError(String(body.error || 'This saved photo could not be opened.'), response.status, String(body.code || 'RENTAL_PHOTO_UNAVAILABLE'));
    }
    const contentType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    const maximum = 8 * 1024 * 1024;
    const advertised = response.headers.get('content-length');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)
      || (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > maximum))) {
      throw new ApiError('This saved photo has an unsupported format or size.', 413, 'RENTAL_PHOTO_INVALID');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new ApiError('This saved photo is empty.', 502, 'RENTAL_PHOTO_INVALID');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        assertSession();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maximum) throw new ApiError('This saved photo is too large.', 413, 'RENTAL_PHOTO_INVALID');
        chunks.push(chunk.value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const actualType = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
      : [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value) ? 'image/png'
        : bytes.length >= 12 && new TextDecoder().decode(bytes.subarray(0, 4)) === 'RIFF'
          && new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP' ? 'image/webp' : '';
    if (!size || actualType !== contentType || (advertised !== null && Number(advertised) !== size)) {
      throw new ApiError('This saved photo did not download completely or could not be verified.', 502, 'RENTAL_PHOTO_INVALID');
    }
    assertSession();
    return { bytes, contentType };
  } catch (error) {
    if (controller.signal.aborted) throw new ApiError(signal?.aborted ? 'Photo preview cancelled.'
      : 'This photo took too long to open. Try previewing it again.', 408, signal?.aborted ? 'RENTAL_PHOTO_CANCELLED' : 'NETWORK_TIMEOUT');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

/** In-memory authorization for one mounted calling session, never field-data storage. */
export type TeamCallAnswerAccess = { answerToken: string; callId: string; threadId: string };

export function createTeamCallRequest(lifetime: AbortSignal, invitation?: TeamCallAnswerAccess) {
  const revision = businessSessionRevision(), identity = firebaseAuth.currentUser?.uid;
  let prepared: Headers | null = null;
  let preparing: Promise<Headers> | null = null;
  const clear = () => { prepared = null; preparing = null; };
  lifetime.addEventListener('abort', clear, { once: true });
  const assertSession = () => {
    if (lifetime.aborted) throw new ApiError('This call session has closed.', 409, 'CALL_SESSION_CLOSED');
    // A cold lock-screen answer uses only the server's invitation capability.
    // Restoring the ordinary workspace after unlock must not cancel that call;
    // its provider fences the returned owner/member and aborts on account changes.
    if (!invitation && (revision !== businessSessionRevision() || identity !== firebaseAuth.currentUser?.uid)) {
      clear();
      throw new ApiError('Your account or business changed. Reopen the call.', 409, 'BUSINESS_CHANGED');
    }
  };
  return async function request<T>(query = '', init: RequestInit = {}): Promise<T> {
    assertSession();
    if (invitation) {
      if (!invitation.answerToken || invitation.answerToken.length > 4096
        || !/^[a-zA-Z0-9_-]{8,120}$/.test(invitation.callId)
        || !/^[a-zA-Z0-9_-]{8,120}$/.test(invitation.threadId)) {
        throw new ApiError('This call invitation is invalid.', 403, 'CALL_ACCESS_REQUIRED');
      }
      const params = new URLSearchParams(query);
      if ((params.has('callId') && params.get('callId') !== invitation.callId)
        || (params.has('threadId') && params.get('threadId') !== invitation.threadId)) {
        throw new ApiError('This invitation belongs to another call.', 403, 'CALL_ACCESS_REQUIRED');
      }
      if (init.body) {
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
        if (!body || !['join', 'leave', 'signal', 'ice'].includes(body.action) || body.callId !== invitation.callId) {
          throw new ApiError('This invitation cannot perform that operation.', 403, 'CALL_ACCESS_REQUIRED');
        }
      }
      params.set('callId', invitation.callId);
      params.set('threadId', invitation.threadId);
      query = params.toString();
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    lifetime.addEventListener('abort', abort, { once: true });
    init.signal?.addEventListener('abort', abort, { once: true });
    if (init.signal?.aborted) controller.abort();
    let cancel: (() => void) | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject(new ApiError('The call request was cancelled.', 408, 'CALL_REQUEST_CANCELLED'));
      controller.signal.addEventListener('abort', cancel, { once: true });
      if (controller.signal.aborted) cancel();
    });
    const check = () => {
      assertSession();
      if (controller.signal.aborted) throw new ApiError('The call request was cancelled.', 408, 'CALL_REQUEST_CANCELLED');
    };
    const perform = async () => {
      check();
      if (!prepared) {
        preparing ||= (invitation ? Promise.resolve(new Headers({
          'X-TLink-Call-Answer': invitation.answerToken,
          'x-aea-platform': MOBILE_PLATFORM,
          'x-aea-app-version': APP_VERSION,
        })) : authenticatedHeaders({})).then(headers => {
          assertSession(); prepared = headers; return headers;
        }).finally(() => { preparing = null; });
        await preparing;
      }
      check();
      const headers = new Headers(prepared || undefined);
      // Field sessions are verified by the server on every operation. Firebase
      // refreshes its bearer in memory without reopening the locked keychain.
      if (headers.get('Authorization')?.startsWith('Bearer ')) headers.set('Authorization', `Bearer ${await bearer()}`);
      check();
      if (init.body) headers.set('Content-Type', 'application/json');
      const response = await fetchJson(`${API_BASE_URL}/api/trade-team-calls${query ? `?${query}` : ''}`, {
        ...init, headers, signal: controller.signal,
      });
      const body = await responseBody(response);
      check();
      if (!response.ok) throw new ApiError(String(body.error || 'The call could not connect.'), response.status, String(body.code || ''));
      return body as T;
    };
    try { return await Promise.race([perform(), cancelled]); }
    finally {
      lifetime.removeEventListener('abort', abort);
      init.signal?.removeEventListener('abort', abort);
      if (cancel) controller.signal.removeEventListener('abort', cancel);
    }
  };
}

export async function publicApiRequest<T>(path: string, init: RequestInit = {}) {
  const headers = await deviceHeaders(init);
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetchJson(`${API_BASE_URL}${path}`, { ...init, headers });
  const body = await responseBody(response);
  if (!response.ok) throw new ApiError(
    String(body.error || 'The request could not be completed.'),
    response.status,
    String(body.code || ''),
    String(body.minimumVersion || ''),
    body,
  );
  return body as T;
}

/** Download private conversation media without exposing an authenticated URL to another app. */
export async function apiDownloadMessageMedia(id: string, signal?: AbortSignal): Promise<{
  bytes: Uint8Array;
  contentType: string;
}> {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) {
    throw new ApiError('This attachment is invalid.', 400, 'MESSAGE_MEDIA_INVALID');
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timeout = setTimeout(abort, JSON_REQUEST_TIMEOUT_MS);
  try {
    const init: RequestInit = { method: 'GET', signal: controller.signal, redirect: 'error' };
    const headers = await authenticatedHeaders(init);
    if (controller.signal.aborted) throw new Error('Attachment download cancelled.');
    const response = await expoFetch(`${API_BASE_URL}/api/trade-message-media?id=${encodeURIComponent(id)}`, { ...init, headers });
    if (!response.ok) {
      const body = await responseBody(response);
      throw new ApiError(String(body.error || 'This attachment could not be opened.'), response.status,
        String(body.code || 'MESSAGE_MEDIA_UNAVAILABLE'));
    }
    const contentType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    const types = new Set(['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mp4', 'audio/ogg']);
    const limit = 5 * 1024 * 1024;
    const advertised = response.headers.get('content-length');
    if (!types.has(contentType) || (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > limit))) {
      throw new ApiError('This attachment has an unsupported format or size.', 413, 'MESSAGE_MEDIA_INVALID');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new ApiError('This attachment is empty.', 502, 'MESSAGE_MEDIA_INVALID');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (controller.signal.aborted) throw new Error('Attachment download cancelled.');
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > limit) throw new ApiError('This attachment is too large.', 413, 'MESSAGE_MEDIA_INVALID');
        chunks.push(chunk.value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    if (size < 1 || (advertised !== null && Number(advertised) !== size)) {
      throw new ApiError('This attachment did not download completely. Try again.', 502, 'MESSAGE_MEDIA_INVALID');
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { bytes, contentType };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export type VerifiedGovernedDocument = Readonly<{
  bytes: Uint8Array;
  contentType: string;
  sha256: string;
  integrityReceipt: string;
}>;

export async function downloadAssignedWorkPackDocument(
  path: string,
  expected: Readonly<{
    sha256: string;
    contentType: string;
    sizeBytes: number;
  }>,
  user?: User | null,
): Promise<VerifiedGovernedDocument> {
  const assignedDocumentPath = path.startsWith(
    '/api/trade-team/work-packs/reference-document?',
  ) || path.startsWith('/api/trade-team/work-packs/final-record?');
  if (!assignedDocumentPath) {
    throw new ApiError(
      'This governed document link is invalid. Sync the job and try again.',
      400,
      'WORK_PACK_DOCUMENT_URL_INVALID',
    );
  }
  const expectedSha256 = normaliseSha256(expected.sha256);
  const expectedContentType = expected.contentType.trim().toLowerCase();
  if (
    !expectedSha256
    || !expectedContentType
    || !Number.isSafeInteger(expected.sizeBytes)
    || expected.sizeBytes < 1
    || expected.sizeBytes > 100 * 1024 * 1024
  ) {
    throw new ApiError(
      'This governed document record is incomplete. Sync the job and try again.',
      409,
      'WORK_PACK_DOCUMENT_BINDING_INVALID',
    );
  }
  const init: RequestInit = { method: 'GET' };
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: await authenticatedHeaders(init, user),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({
      error: 'The governed document could not be downloaded.',
    })) as Record<string, unknown>;
    throw new ApiError(
      String(body.error || 'The governed document could not be downloaded.'),
      response.status,
      String(body.code || 'WORK_PACK_DOCUMENT_DOWNLOAD_FAILED'),
    );
  }
  const responseSha256 = normaliseSha256(
    response.headers.get('x-creditex-sha256') || '',
  );
  const integrityReceipt = (
    response.headers.get('x-creditex-custody-receipt') || ''
  ).trim();
  const contentType = (response.headers.get('content-type') || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  const contentLength = Number(response.headers.get('content-length') || '');
  const retainedSize = Number(response.headers.get('x-creditex-size-bytes') || '');
  if (
    responseSha256 !== expectedSha256
    || !integrityReceipt
    || integrityReceipt.length > 500
    || contentType !== expectedContentType
    || contentLength !== expected.sizeBytes
    || retainedSize !== expected.sizeBytes
  ) {
    throw new ApiError(
      'The governed document did not match its approved record.',
      409,
      'WORK_PACK_DOCUMENT_HEADERS_MISMATCH',
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const actualSha256 = await governedReferenceDocumentBytesSha256(bytes);
  if (bytes.byteLength !== expected.sizeBytes || actualSha256 !== expectedSha256) {
    throw new ApiError(
      'The governed document bytes did not match the approved record.',
      409,
      'WORK_PACK_DOCUMENT_BYTES_MISMATCH',
    );
  }
  return Object.freeze({
    bytes,
    contentType,
    sha256: actualSha256,
    integrityReceipt,
  });
}
