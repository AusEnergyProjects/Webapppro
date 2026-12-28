import { ApprovedQuoteAction } from '@/components/approved-quote-action';
import { draftWorkNote } from '@/lib/work-note';
import { JobToolsButton } from '@/components/trade-tools';
import { JobFormManagement, CompletedJobForm, useJobForms } from '@/components/job-form-management';
import { useBusinessApi } from '@/lib/use-business-api';
import { normalizeTradeFormAnswers, tradeFormCompletion, visibleTradeFormFields } from '../../../../src/lib/trade-form-library.mjs';
import { useFormTimeTracking, useJobTimeTracking, WorkTimeStatus } from '@/components/work-time-tracking';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Application from 'expo-application';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  ActivityWorkPackWizard,
  type ActivityWorkPackPromptContext,
} from '@/components/ActivityWorkPackWizard';
import { ActivityFieldFormWizard, type ActivityFieldSummary } from '@/components/ActivityFieldFormWizard';
import { FieldDatePicker } from '@/components/field-date-picker';
import { FieldButton } from '@/components/field-button';
import { FieldCommercialWorkspace } from '@/components/field-commercial-workspace';
import { FieldFormLibrary } from '@/components/field-form-library';
import { FieldVeuElectricalAssessmentPicker, type FieldElectricalAssessmentState } from '@/components/field-veu-electrical-assessment-picker';
import { FieldVeuElectricalAssessmentWizard } from '@/components/FieldVeuElectricalAssessmentWizard';
import { FieldSafetyCheckPicker, SafetyCheckPreviewButtons, syncedSafetyChecks, type FieldSafetyCheckState } from '@/components/FieldSafetyCheckPicker';
import { FieldSafetyCheckWizard } from '@/components/FieldSafetyCheckWizard';
import { FieldSwmsFiles, FieldSwmsForm, type SwmsPayload } from '@/components/field-swms-form';
import { RentalInspectionWorkflow } from '@/components/rental-inspection-workflow';
import { subscribeRentalSaves } from '@/lib/rental-save-queue';
import { Screen } from '@/components/screen';
import { firebaseAuth } from '@/lib/auth';
import { downloadAssignedWorkPackDocument, governedReferenceDocumentBytesSha256 } from '@/lib/api';
import {
  complianceCasesForJob,
  type GovernedEvidenceSelection,
} from '@/lib/compliance';
import {
  addUpload,
  discardUpload,
  getJobCompletionQueueState,
  getJobUploadStatus,
  getLocalDataOwner,
  getSetting,
  listLocallyFinishedActivityIntentIds,
  listPendingWorkPackActions,
  jobWorkPackIssues,
  resolveWorkPackAnswerConflict,
  setSetting,
  type JobCompletionQueueState,
  type JobUploadStatus,
  type LocalDataOwner,
} from '@/lib/database';
import { draftQuestionIndex, nextJobStep, type JobNextStep } from '@/lib/job-guidance';
import { activityIntentComplete } from '@/lib/activity-field-completion';
import { APP_VERSION } from '@/lib/config';
import { getDeviceId } from '@/lib/device';
import { localWorkDate } from '@/lib/schedule';
import {
  buildEvidenceEnvelope,
  cameraPermissionState,
  captureSessionId,
  evidenceIdentifiers,
  observeLocation,
  observedTime,
  serialisableAsset,
  type PendingPhotoCapture,
} from '@/lib/evidence';
import { colours, radius, spacing } from '@/lib/theme';
import type {
  ComplianceEvidenceRequirement,
  FieldComplianceIntent,
  FieldActivityWorkPack,
  PendingWorkPackAnswerConflict,
  WorkPackAnswerConflictChoice,
  FieldForm,
  FieldJob,
  FieldJobCompliance,
  FieldWorkPackCustomerContext,
  FieldWorkPackDeviceAttestation,
  FieldWorkPackReferenceDocumentProjection,
  FieldWorkPackOfficialProduct,
  FieldWorkPackOfficialProductSelection,
  FieldWorkPackSignatureAttestation,
  FieldWorkPackSignatureDraft,
  FieldWorkPackSignerIdentity,
} from '@/lib/types';
import {
  createFieldWorkPackSignaturePdf,
  fieldWorkPackFinalRecordCacheFile,
  fieldWorkPackSha256,
  fieldWorkPackReferenceDocumentCacheFile,
  FIELD_WORK_PACK_DEVICE_ATTESTATION_CONTRACT,
  FIELD_WORK_PACK_SIGNATURE_PAYLOAD_CONTRACT,
  FIELD_WORK_PACK_SIGNATURE_ATTESTATION_CONTRACT,
  FIELD_WORK_PACK_SIGNER_IDENTITY_CONTRACT,
  signatureDraftReady,
  workPackPromptResponseKey,
  type FieldWorkPackSectionPatch,
} from '@/lib/work-packs';
import { useApp } from '@/providers/app-provider';

const PENDING_PHOTO_SETTING = 'pending_evidence_photo_v1';
const MAX_EVIDENCE_BYTES = 50 * 1024 * 1024;
const ALLOWED_EVIDENCE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const DEFAULT_DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

type WorkPackUploadLink = {
  caseInstanceId: string;
  sectionKey: string;
  repeatInstanceKey: string;
  promptKey: string;
};

type PendingWorkPackPhotoCapture = PendingPhotoCapture & {
  workPackLink?: WorkPackUploadLink;
};

function readable(value: string) { return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()); }

function lifecycleLabel(job: FieldJob, activityRecords: readonly ActivityFieldSummary[] = []) {
  const serverStatus = job.lifecycleStatus || job.stage;
  const effectiveStatus = ['unscheduled', 'scheduled', 'backlog', 'ready'].includes(serverStatus)
    && activityRecords.some((record) => record.status !== 'not_started' || record.lifecycleStatus === 'partial')
    ? 'partial'
    : serverStatus;
  const status = readable(effectiveStatus);
  return effectiveStatus === 'audited' && job.auditOutcome
    ? `${status} | ${readable(job.auditOutcome)}`
    : status;
}

function jobFinishLocalBlockers(job: FieldJob) {
  if (job.collaborativeJob && (job.remainingActiveVisits || 0) > 1) return [];
  return [
    job.tasks.some((item) => item.status !== 'done') ? 'assigned tasks' : '',
    job.forms.some((item) => item.status !== 'complete') ? 'required forms' : '',
    job.rentalInspection && job.rentalInspection.status !== 'issued' ? 'the issued rental assessment report' : '',
    job.openIssues ? 'open issues' : '',
  ].filter(Boolean);
}

function jobHasNoRequiredForms(job: FieldJob, assessment: FieldElectricalAssessmentState | null, safety: FieldSafetyCheckState | null) {
  return job.fieldLane !== 'creditex_manual'
    && !job.forms.length
    && !job.rentalInspection
    && !job.complianceIntents?.length
    && !job.activityWorkPacks?.length
    && !complianceCasesForJob(job).length
    && assessment?.workOrderId === job.id
    && assessment.state === 'empty'
    && safety?.workOrderId === job.id
    && safety.state === 'empty';
}

function jobCompletionMessage(job: FieldJob, state: JobCompletionQueueState | null) {
  if (!state) return 'Checking completion status...';
  if (state.finish && ['queued', 'retry'].includes(state.finish.status)) {
    return 'Completion saved on this device. Waiting for TLink to confirm it. Check Sync for progress.';
  }
  if (state.finish) {
    return `Completion was not accepted. ${state.finish.errorMessage || 'Open Sync to review the saved action before trying again.'}`;
  }
  if (job.stage === 'completed') return 'Job completed and synced to TLink.';
  if (job.appointmentStatus === 'completed' && job.collaborativeJob) {
    return 'Your visit is complete. Other visits or job requirements still need to finish.';
  }
  return 'No forms are required. Complete the job when the work is finished. Files can be uploaded before or after completion.';
}

async function openVerifiedWorkPackDocument(
  cacheFile: File,
  path: string,
  expected: Readonly<{
    sha256: string;
    contentType: string;
    sizeBytes: number;
  }>,
) {
  const expectedSha256 = expected.sha256.trim().toLowerCase().replace(/^sha256:/, '');
  let verified = false;
  if (cacheFile.exists && cacheFile.size === expected.sizeBytes) {
    verified = await governedReferenceDocumentBytesSha256(await cacheFile.bytes())
      === expectedSha256;
  }
  if (!verified) {
    if (cacheFile.exists) cacheFile.delete();
    const downloaded = await downloadAssignedWorkPackDocument(path, expected);
    cacheFile.write(downloaded.bytes);
    verified = cacheFile.exists
      && cacheFile.size === expected.sizeBytes
      && await governedReferenceDocumentBytesSha256(await cacheFile.bytes())
        === expectedSha256;
  }
  if (!verified) {
    if (cacheFile.exists) cacheFile.delete();
    throw new Error('The exact approved document could not be verified on this device.');
  }
  const openUri = Platform.OS === 'android' ? cacheFile.contentUri : cacheFile.uri;
  if (!openUri) throw new Error('This device cannot open the approved document.');
  await Linking.openURL(openUri);
}

function boundSignatureStrokes(draft: FieldWorkPackSignatureDraft) {
  const origin = draft.strokes[0]?.points[0]?.capturedAtMs || Date.now();
  return draft.strokes.map((stroke) => ({
    points: stroke.points.map((point) => ({
      x: point.x,
      y: point.y,
      pressure: point.pressure,
      capturedAtOffsetMs: Math.max(0, point.capturedAtMs - origin),
    })),
  }));
}

function plannedDateLabel(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Date not set';
}

function maximumReached(requirement: ComplianceEvidenceRequirement) {
  return requirement.maximumCount > 0 && requirement.submittedCount >= requirement.maximumCount;
}

function captureBlocker(requirement: ComplianceEvidenceRequirement, mode: 'camera' | 'document') {
  const configuredBlocker = requirement.compatibility?.blockers?.[0];
  if (!requirement.compatibility?.captureSupported || configuredBlocker) {
    return configuredBlocker || 'This governed evidence requirement is not supported by this field app version.';
  }
  if (!requirement.captureModes?.includes(mode)) {
    return mode === 'camera'
      ? 'This requirement must be supplied as an original document.'
      : 'This requirement must be captured with the in-app camera.';
  }
  if (maximumReached(requirement)) {
    return `The policy maximum of ${requirement.maximumCount} submitted file${requirement.maximumCount === 1 ? '' : 's'} has been reached.`;
  }
  return '';
}

function evidenceCategory(selection?: GovernedEvidenceSelection) {
  const requirement = selection?.requirement;
  const timing = requirement?.captureTiming.toLowerCase() || '';
  if (timing.includes('before') || timing.startsWith('pre_')) return 'before' as const;
  if (timing.includes('after') || timing.startsWith('post_')) return 'after' as const;
  return 'progress' as const;
}

function evidenceCaption(selection?: GovernedEvidenceSelection) {
  if (!selection) return '';
  const { complianceCase, requirement } = selection;
  return `${complianceCase.activityCode} | ${requirement.code}: ${requirement.title}`.slice(0, 300);
}

function evidenceBusyKey(
  mode: 'photo' | 'document',
  selection?: GovernedEvidenceSelection,
) {
  return selection
    ? `${mode}:${selection.complianceCase.caseId}:${selection.requirement.id}`
    : `${mode}:general`;
}

function pendingEvidenceBusyKey(pending: PendingPhotoCapture) {
  const { complianceCaseId, evidenceRequirementId } = pending.identifiers;
  return evidenceRequirementId
    ? `photo:${complianceCaseId || 'unbound'}:${evidenceRequirementId}`
    : 'photo:general';
}

function gpsPreflightBlocker(location: PendingPhotoCapture['preCaptureLocation']) {
  if (location.state !== 'captured') {
    return 'Allow precise location and turn on location services before taking the photo.';
  }
  if (location.mocked === true) {
    return 'Mocked device locations cannot be used for governed evidence. Use the physical device at the installation site.';
  }
  if (
    location.accuracyMetres === null
    || !Number.isFinite(location.accuracyMetres)
    || location.accuracyMetres < 0
    || location.accuracyMetres > 100
  ) {
    return 'Location accuracy must be reported within 100 metres before taking the photo. Move to a clearer area and try again.';
  }
  return '';
}

function pendingPhoto(value: string) {
  if (!value) return null;
  try {
    return JSON.parse(value) as PendingWorkPackPhotoCapture;
  } catch {
    return null;
  }
}

function workPackUploadLink(context: ActivityWorkPackPromptContext): WorkPackUploadLink {
  return {
    caseInstanceId: context.pack.instance.id,
    sectionKey: context.section.sectionKey,
    repeatInstanceKey: context.repeatInstanceKey,
    promptKey: context.prompt.promptKey,
  };
}

function workPackCaptureCategory(context: ActivityWorkPackPromptContext) {
  const stage = context.prompt.stageKey.toLowerCase();
  if (stage.includes('before') || stage.startsWith('pre')) return 'before' as const;
  if (stage.includes('after') || stage.startsWith('post')) return 'after' as const;
  return 'progress' as const;
}

function workPackCaption(context: ActivityWorkPackPromptContext) {
  return `${context.pack.definition.title} | ${context.prompt.label}`.slice(0, 300);
}

export default function JobScreen() {
  const apiRequest = useBusinessApi();
  const { id, openCommercial, reviewActivity } = useLocalSearchParams<{ id: string; openCommercial?: string; reviewActivity?: string }>();
  const requestedActivity = useRef(reviewActivity);
  useJobTimeTracking(String(id || ''));
  const {
    user,
    findJob,
    saveAction,
    saveActionInBackground,
    saveUpload,
    sync,
    syncNow,
  } = useApp();
  const [syncedJob, setJob] = useState<FieldJob | null>(null);
  const [loadingJob, setLoadingJob] = useState(true);
  const [jobLoadError, setJobLoadError] = useState('');
  const [savedMessage, setSavedMessage] = useState('');
  const [workPackProblems, setWorkPackProblems] = useState<Record<string, string>>({});
  const [answerConflicts, setAnswerConflicts] = useState<PendingWorkPackAnswerConflict[]>([]);
  const [pendingWorkPackActions, setPendingWorkPackActions] = useState<Record<string, string[]>>({});
  const [duration, setDuration] = useState('');
  const [notes, setNotes] = useState('');
  const [showDoneTasks, setShowDoneTasks] = useState(false);
  const [showDoneForms, setShowDoneForms] = useState(false);
  const [busy, setBusy] = useState('');
  const [activeFormId, setActiveFormId] = useState<string | null>(() => openCommercial === 'quote' || openCommercial === 'invoice' ? openCommercial : null);
  const [swmsDraft, setSwmsDraft] = useState<SwmsPayload | null>(null);
  const [activityRecords, setActivityRecords] = useState<ActivityFieldSummary[]>([]);
  const [localActivity, setLocalActivity] = useState<Awaited<ReturnType<typeof listLocallyFinishedActivityIntentIds>>>({
    complete: [], waiting: [], needsReview: [],
  });
  const locallyFinishedActivityIntentIds = localActivity.complete;
  const [activityLoadError, setActivityLoadError] = useState('');
  const [electricalAssessmentState, setElectricalAssessmentState] = useState<FieldElectricalAssessmentState | null>(null);
  const [electricalAssessmentId, setElectricalAssessmentId] = useState<string | null>(null);
  const [safetyCheckState, setSafetyCheckState] = useState<FieldSafetyCheckState | null>(null);
  const [safetyCheckId, setSafetyCheckId] = useState<string | null>(null);
  // Opening a completed business form before its first index response must
  // not cancel the request for the latest version and edit permissions.
  const viewingBusinessReport = syncedJob?.forms.some(form => form.id === activeFormId && form.status === 'complete');
  const jobForms = useJobForms(syncedJob, sync.online, (!activeFormId || viewingBusinessReport === true) && !safetyCheckId && !electricalAssessmentId, viewingBusinessReport);
  const job = jobForms.visible;
  const [completionQueue, setCompletionQueue] = useState<{ workOrderId: string; state: JobCompletionQueueState } | null>(null);
  const [uploadQueue, setUploadQueue] = useState<{ workOrderId: string; rows: JobUploadStatus[] } | null>(null);
  const finishingJob = useRef(false);
  const savingTime = useRef(false);
  const recoveringPhoto = useRef(false);
  const launchingCamera = useRef(false);
  const pickingDocument = useRef(false);

  const load = useCallback(async (refreshActivityForms = true) => {
    const workOrderId = String(id);
    try {
    const [nextJob, { problems, conflicts: nextAnswerConflicts }, pendingActions, finishedActivityIntents, nextCompletionQueue, uploads] = await Promise.all([
      findJob(workOrderId),
      jobWorkPackIssues(workOrderId),
      listPendingWorkPackActions(workOrderId),
      listLocallyFinishedActivityIntentIds(workOrderId),
      getJobCompletionQueueState(workOrderId),
      getJobUploadStatus(workOrderId),
    ]);
    setJob(nextJob);
    setCompletionQueue({ workOrderId, state: nextCompletionQueue });
    setUploadQueue({ workOrderId, rows: uploads });
    setAnswerConflicts(nextAnswerConflicts);
    setLoadingJob(false);
    setJobLoadError('');
    setWorkPackProblems(problems);
    setPendingWorkPackActions(pendingActions);
    setLocalActivity(finishedActivityIntents);
    const reviewId = requestedActivity.current;
    if (reviewId && nextJob) {
      requestedActivity.current = undefined;
      if (nextJob.fieldLane !== 'creditex_manual' && nextJob.complianceIntents?.some(intent => intent.id === reviewId)
        && finishedActivityIntents.needsReview.includes(reviewId)) setActiveFormId(reviewId);
    }
    if (!refreshActivityForms) return;
    if (nextJob?.complianceIntents?.length && nextJob.fieldLane !== 'creditex_manual') {
      try {
        const response = await apiRequest<{ records: ActivityFieldSummary[] }>("/api/trade-activity-forms?workOrderId=" + encodeURIComponent(workOrderId));
        setActivityRecords(response.records); setActivityLoadError('');
      } catch { setActivityLoadError('Connect to refresh activity form progress. Saved drafts remain available.'); }
    } else { setActivityRecords([]); setActivityLoadError(''); }
    } catch {
      setLoadingJob(false);
      setJobLoadError('This job could not be loaded from your device. Try again.');
    }
  }, [apiRequest, findJob, id]);

  const processPendingPhoto = useCallback(async (pending: PendingWorkPackPhotoCapture) => {
    if (!pending.asset || recoveringPhoto.current) return;
    recoveringPhoto.current = true;
    const busyKey = pendingEvidenceBusyKey(pending);
    setBusy(busyKey);
    let linkedClientUploadId = '';
    try {
      const location = pending.preCaptureLocation;
      const locationPermission = pending.preCaptureLocationPermission;
      const gpsBlocker = pending.gpsRequired
        ? gpsPreflightBlocker(location)
        : '';
      if (gpsBlocker) {
        Alert.alert(
          'Location evidence is required',
          `${gpsBlocker} This photo remains pending on this device and its original pre-capture observation will not be replaced.`,
        );
        return;
      }
      const file = new File(pending.asset.uri);
      if (!file.exists || file.size < 1) throw new Error('The captured photo is no longer available on this device.');
      if (file.size > MAX_EVIDENCE_BYTES) throw new Error('The captured photo is larger than the 50 MB evidence limit.');
      const contentType = pending.asset.mimeType || file.type || 'image/jpeg';
      if (!ALLOWED_EVIDENCE_TYPES.has(contentType) || !contentType.startsWith('image/')) {
        throw new Error('The original camera file is not a supported JPEG, PNG or WebP image.');
      }
      const envelope = await buildEvidenceEnvelope({
        captureSessionId: pending.captureSessionId,
        source: 'in_app_camera',
        identifiers: pending.identifiers,
        cameraPermission: pending.cameraPermission,
        locationPermission,
        location,
        asset: pending.asset,
        observedTime: {
          captureObservedAtUtc: pending.captureObservedAtUtc,
          utcOffsetMinutes: pending.utcOffsetMinutes,
          timeZone: pending.timeZone,
        },
      });
      const extension = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
      if (pending.workPackLink) {
        const currentJob = await findJob(pending.identifiers.jobId);
        const pack = currentJob?.activityWorkPacks?.find(
          (item) => item.instance.id === pending.workPackLink?.caseInstanceId,
        );
        if (!currentJob || !pack) {
          throw new Error('This governed work pack is no longer assigned to this device. Sync before retrying.');
        }
        const clientUploadId = `upload-${Crypto.randomUUID()}`;
        linkedClientUploadId = clientUploadId;
        await addUpload({
          id: clientUploadId,
          work_order_id: currentJob.id,
          local_uri: pending.asset.uri,
          file_name: pending.asset.fileName || `work-pack-photo-${Date.now()}.${extension}`,
          content_type: contentType,
          size_bytes: file.size,
          category: pending.category,
          caption: pending.caption,
          evidenceEnvelope: envelope,
          clearSettingKey: PENDING_PHOTO_SETTING,
        });
        await saveAction({
          type: 'work_pack_commit',
          workOrderId: currentJob.id,
          baseRevision: currentJob.revision,
          caseInstanceId: pack.instance.id,
          expectedResponseSha256: pack.instance.responseSha256,
          artifactLinks: [{
            ...pending.workPackLink,
            clientUploadId,
            deviceId: await getDeviceId(),
          }],
        });
      } else {
        await saveUpload({
          workOrderId: pending.identifiers.jobId,
          uri: pending.asset.uri,
          fileName: pending.asset.fileName || `job-photo-${Date.now()}.${extension}`,
          contentType,
          sizeBytes: file.size,
          category: pending.category,
          caption: pending.caption,
          evidenceEnvelope: envelope,
          clearSettingKey: PENDING_PHOTO_SETTING,
        });
      }
      if (pending.identifiers.jobId === id) {
        if (pending.identifiers.evidenceRequirementId) await load(false);
        setSavedMessage('Photo saved on this device. Check Sync for upload progress.');
      }
      return linkedClientUploadId;
    } catch (error) {
      if (linkedClientUploadId) await discardUpload(linkedClientUploadId);
      Alert.alert(
        'Evidence is still pending',
        error instanceof Error ? error.message : 'The photo could not be secured for upload. Reopen the job and try again.',
      );
    } finally {
      setBusy('');
      recoveringPhoto.current = false;
    }
  }, [findJob, id, load, saveAction, saveUpload]);

  const recoverPendingPhoto = useCallback(async () => {
    if (recoveringPhoto.current) return;
    let pending = pendingPhoto(await getSetting(PENDING_PHOTO_SETTING));
    if (!pending) return;
    if (!pending.asset) {
      const result = await ImagePicker.getPendingResultAsync();
      if (!result) {
        await setSetting(PENDING_PHOTO_SETTING, '');
        return;
      }
      if (!('canceled' in result)) {
        await setSetting(PENDING_PHOTO_SETTING, '');
        Alert.alert('Camera result unavailable', result.message || 'The camera did not return a usable photo.');
        return;
      }
      if (result.canceled || !result.assets?.[0]) {
        await setSetting(PENDING_PHOTO_SETTING, '');
        return;
      }
      pending = {
        ...pending,
        asset: serialisableAsset(result.assets[0]),
      };
      await setSetting(PENDING_PHOTO_SETTING, JSON.stringify(pending));
    }
    await processPendingPhoto(pending);
  }, [processPendingPhoto]);

  useFocusEffect(useCallback(() => {
    void load();
    void recoverPendingPhoto();
  }, [load, recoverPendingPhoto]));

  // Focus loads the job once. Only subsequent queue changes or a completed
  // sync need another read of the device database.
  const queueKey = [sync.running, sync.conflicts, sync.queuedActions, sync.queuedUploads].join(':');
  const lastQueue = useRef(queueKey);
  useEffect(() => {
    if (lastQueue.current === queueKey) return;
    if (sync.running) { lastQueue.current = queueKey; return; }
    const reload = setTimeout(() => {
      lastQueue.current = queueKey;
      void load();
    }, 0);
    return () => clearTimeout(reload);
  }, [load, queueKey, sync.running]);

  useEffect(() => {
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeRentalSaves(String(id), () => {
      if (refresh) clearTimeout(refresh);
      refresh = setTimeout(() => { void load(false); }, 100);
    });
    return () => { unsubscribe(); if (refresh) clearTimeout(refresh); };
  }, [id, load]);

  async function toggleTask(taskId: string) {
    if (!job) return;
    const task = job.tasks.find((item) => item.id === taskId);
    if (!task) return;
    setBusy(`task:${taskId}`);
    try {
      await saveAction({ type: 'set_task_status', workOrderId: job.id, taskId, baseRevision: task.revision, status: task.status === 'done' ? 'pending' : 'done' });
      await load(false);
    } catch (error) {
      Alert.alert('Task could not be saved', error instanceof Error ? error.message : 'Try again.');
    } finally { setBusy(''); }
  }

  async function completeJob() {
    if (!job || busy || finishingJob.current) return;
    finishingJob.current = true;
    setBusy('finish');
    setSavedMessage('');
    try {
      const [savedJob, currentQueue] = await Promise.all([
        findJob(job.id), getJobCompletionQueueState(job.id),
      ]);
      const currentJob = jobForms.project(savedJob);
      if (!currentJob || currentJob.id !== job.id) throw new Error('This job is no longer available. Sync to check your assignment.');
      setCompletionQueue({ workOrderId: job.id, state: currentQueue });
      if (currentQueue.finish && ['queued', 'retry'].includes(currentQueue.finish.status)) {
        setSavedMessage(jobCompletionMessage(currentJob, currentQueue));
        return;
      }
      if (['completed', 'cancelled'].includes(currentJob.stage)) {
        if (currentQueue.finish) throw new Error('Refresh this job in Sync to review the completion that was not accepted.');
        setSavedMessage(currentJob.stage === 'completed' ? 'Job completed and synced to TLink.' : 'Cancelled jobs cannot be completed.');
        return;
      }
      if (!jobHasNoRequiredForms(currentJob, electricalAssessmentState, safetyCheckState)) {
        throw new Error('Complete this job through its required forms. Connect to check the current forms if they are not shown.');
      }
      const blockers = jobFinishLocalBlockers(currentJob);
      if (blockers.length) throw new Error(`Complete ${blockers.join(', ')} before finishing the job.`);
      const activeVisit = Boolean(currentJob.appointmentId)
        && ['scheduled', 'en_route', 'arrived', 'in_progress'].includes(currentJob.appointmentStatus);
      if (activeVisit && (!Number.isSafeInteger(currentJob.appointmentRevision) || Number(currentJob.appointmentRevision) < 1)) {
        throw new Error('Sync this visit before completing it. Its current revision is not available on this device.');
      }
      await saveAction({
        type: 'advance_field_job', transition: 'finish', workOrderId: currentJob.id,
        baseRevision: currentJob.revision,
        ...(activeVisit ? { appointmentId: currentJob.appointmentId, baseAppointmentRevision: currentJob.appointmentRevision } : {}),
      });
      const [updatedJob, updatedQueue] = await Promise.all([
        findJob(job.id), getJobCompletionQueueState(job.id),
      ]);
      setCompletionQueue({ workOrderId: job.id, state: updatedQueue });
      if (!updatedJob || updatedJob.id !== job.id) throw new Error('The completion was saved, but this job is no longer available. Check Sync for its result.');
      setJob(updatedJob);
      setSavedMessage(jobCompletionMessage(updatedJob, updatedQueue));
    } catch (error) {
      Alert.alert('Job completion needs attention', error instanceof Error ? error.message : 'Check Sync before trying again.');
    } finally {
      finishingJob.current = false;
      setBusy('');
    }
  }

  async function addTime() {
    if (!job || savingTime.current) return;
    if (job.fieldLane === 'creditex_manual') {
      return Alert.alert(
        'Time entry unavailable',
        'Manual compliance test jobs do not support time entries.',
      );
    }
    const minutes = Number(duration);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return Alert.alert('Check the time', 'Enter the number of minutes worked, from 1 to 1440.');
    savingTime.current = true;
    setBusy('time');
    setSavedMessage('');
    try {
      await saveActionInBackground({ type: 'add_time_entry', workOrderId: job.id, baseRevision: job.revision, workDate: localWorkDate(), durationMinutes: minutes, notes: notes.trim() });
      setDuration(''); setNotes('');
      setActiveFormId(null);
      setSavedMessage(`${minutes} minute${minutes === 1 ? '' : 's'} saved on this device. Check Sync for progress.`);
    } catch (error) {
      Alert.alert('Time could not be saved', error instanceof Error ? error.message : 'Your entry is still here. Try again.');
    } finally { savingTime.current = false; setBusy(''); }
  }

  async function saveForm(form: FieldForm, answers: Record<string, string | boolean>, complete: boolean) {
    if (!job) throw new Error('This job is no longer available.');
    const clean = normalizeTradeFormAnswers(form.template, answers);
    const { missing } = tradeFormCompletion(form.template, clean);
    if (complete && missing.length) throw new Error(`Finish the required fields: ${missing.join(', ')}`);
    setBusy(`form:${form.id}`);
    try {
      await (complete ? saveActionInBackground : saveAction)({ type: 'save_job_form', workOrderId: job.id, formId: form.id, baseRevision: form.revision, answers: clean, complete });
      await load(false);
    } finally { setBusy(''); }
  }

  async function capturePhoto(selection?: GovernedEvidenceSelection) {
    if (!job || launchingCamera.current) return;
    const requirement = selection?.requirement;
    let identifiers;
    try {
      identifiers = evidenceIdentifiers(job, selection);
    } catch (error) {
      return Alert.alert(
        'Sync this requirement',
        error instanceof Error ? error.message : 'This governed evidence requirement is not ready for capture.',
      );
    }
    if (requirement) {
      const blocker = captureBlocker(requirement, 'camera');
      if (blocker) return Alert.alert('Camera capture is unavailable', blocker);
    }
    launchingCamera.current = true;
    setSavedMessage('');
    setBusy(evidenceBusyKey('photo', selection));
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Camera access needed', 'Allow camera access in device settings to add a job photo.');
        return;
      }
      const preCaptureLocation = await observeLocation(true);
      const gpsBlocker = requirement?.gpsRequired
        ? gpsPreflightBlocker(preCaptureLocation.location)
        : '';
      if (gpsBlocker) {
        Alert.alert(
          'Location evidence is required',
          gpsBlocker,
        );
        return;
      }
      let pending: PendingPhotoCapture = {
        captureSessionId: captureSessionId(),
        ...observedTime(),
        identifiers,
        category: evidenceCategory(selection),
        caption: evidenceCaption(selection),
        gpsRequired: requirement?.gpsRequired || false,
        cameraPermission: cameraPermissionState(permission),
        preCaptureLocationPermission: preCaptureLocation.permission,
        preCaptureLocation: preCaptureLocation.location,
      };
      await setSetting(PENDING_PHOTO_SETTING, JSON.stringify(pending));
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
        exif: true,
        cameraType: ImagePicker.CameraType.back,
      });
      if (result.canceled || !result.assets[0]) {
        await setSetting(PENDING_PHOTO_SETTING, '');
        return;
      }
      pending = {
        ...pending,
        asset: serialisableAsset(result.assets[0]),
      };
      await setSetting(PENDING_PHOTO_SETTING, JSON.stringify(pending));
      launchingCamera.current = false;
      await processPendingPhoto(pending);
    } catch (error) {
      Alert.alert('Camera evidence is pending', error instanceof Error ? error.message : 'The camera did not return a usable photo.');
    } finally {
      launchingCamera.current = false;
      setBusy('');
    }
  }

  async function chooseDocument(selection?: GovernedEvidenceSelection) {
    if (!job || pickingDocument.current) return;
    const requirement = selection?.requirement;
    let identifiers;
    try {
      identifiers = evidenceIdentifiers(job, selection);
    } catch (error) {
      return Alert.alert(
        'Sync this requirement',
        error instanceof Error ? error.message : 'This governed evidence requirement is not ready for capture.',
      );
    }
    if (requirement) {
      const blocker = captureBlocker(requirement, 'document');
      if (blocker) return Alert.alert('Document capture is unavailable', blocker);
    }
    pickingDocument.current = true;
    setBusy(evidenceBusyKey('document', selection));
    setSavedMessage('');
    try {
    const configuredTypes = requirement?.allowedContentTypes?.filter((contentType) => ALLOWED_EVIDENCE_TYPES.has(contentType)) || [];
    const result = await DocumentPicker.getDocumentAsync({
      type: configuredTypes.length ? configuredTypes : DEFAULT_DOCUMENT_TYPES,
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    const file = new File(asset.uri);
    if (!file.exists || file.size < 1) return Alert.alert('File is unavailable', 'Choose the original file again.');
    if (file.size > MAX_EVIDENCE_BYTES) return Alert.alert('File is too large', 'Choose a photo or PDF no larger than 50 MB.');
    const contentType = asset.mimeType || file.type || 'application/pdf';
    if (!ALLOWED_EVIDENCE_TYPES.has(contentType)) return Alert.alert('File type is not supported', 'Choose the original JPEG, PNG, WebP or PDF file.');
    if (configuredTypes.length && !configuredTypes.includes(contentType)) {
      return Alert.alert('File type is not allowed', 'Choose a file type listed for this governed evidence requirement.');
    }
    const envelope = await buildEvidenceEnvelope({
      captureSessionId: captureSessionId(),
      source: 'document_picker',
      identifiers,
    });
      await saveUpload({
        workOrderId: job.id,
        uri: asset.uri,
        fileName: asset.name,
        contentType,
        sizeBytes: file.size,
        category: requirement ? evidenceCategory(selection) : 'document',
        caption: evidenceCaption(selection),
        evidenceEnvelope: envelope,
      });
      if (selection) await load(false);
      setSavedMessage('Document saved on this device. Check Sync for upload progress.');
    } catch (error) {
      Alert.alert('File was not saved', error instanceof Error ? error.message : 'Choose the original file and try again.');
    } finally {
      pickingDocument.current = false;
      setBusy('');
    }
  }

  async function captureWorkPackPhoto(context: ActivityWorkPackPromptContext) {
    if (!job || launchingCamera.current) throw new Error('The camera is already open.');
    const requirement = context.prompt.fileRequirement;
    if (!requirement || context.prompt.type !== 'photo') {
      throw new Error('This governed prompt is not configured for camera capture.');
    }
    launchingCamera.current = true;
    const busyKey = `work-pack-artifact:${context.pack.instance.id}:${context.prompt.promptKey}`;
    setBusy(busyKey);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) throw new Error('Allow camera access in device settings before taking this governed photo.');
      const preCaptureLocation = await observeLocation(requirement.gpsRequired);
      const gpsBlocker = requirement.gpsRequired
        ? gpsPreflightBlocker(preCaptureLocation.location)
        : '';
      if (gpsBlocker) throw new Error(gpsBlocker);
      let pending: PendingWorkPackPhotoCapture = {
        captureSessionId: captureSessionId(),
        ...observedTime(),
        identifiers: evidenceIdentifiers(job),
        category: workPackCaptureCategory(context),
        caption: workPackCaption(context),
        gpsRequired: requirement.gpsRequired,
        cameraPermission: cameraPermissionState(permission),
        preCaptureLocationPermission: preCaptureLocation.permission,
        preCaptureLocation: preCaptureLocation.location,
        workPackLink: workPackUploadLink(context),
      };
      await setSetting(PENDING_PHOTO_SETTING, JSON.stringify(pending));
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
        exif: true,
        cameraType: ImagePicker.CameraType.back,
      });
      if (result.canceled || !result.assets[0]) {
        await setSetting(PENDING_PHOTO_SETTING, '');
        throw new Error('The governed photo was cancelled.');
      }
      const asset = result.assets[0];
      const contentType = asset.mimeType || 'image/jpeg';
      if (!requirement.allowedContentTypes.includes(contentType)) {
        await setSetting(PENDING_PHOTO_SETTING, '');
        throw new Error('The captured file type is not allowed by this exact governed prompt.');
      }
      pending = { ...pending, asset: serialisableAsset(asset) };
      await setSetting(PENDING_PHOTO_SETTING, JSON.stringify(pending));
      launchingCamera.current = false;
      const clientUploadId = await processPendingPhoto(pending);
      await load();
      if (!clientUploadId) throw new Error('The governed upload was not queued.');
      return clientUploadId;
    } finally {
      launchingCamera.current = false;
      setBusy('');
    }
  }

  async function chooseWorkPackDocument(context: ActivityWorkPackPromptContext) {
    if (!job) throw new Error('This job is no longer available.');
    const requirement = context.prompt.fileRequirement;
    if (!requirement || context.prompt.type !== 'document') {
      throw new Error('This governed prompt is not configured for document capture.');
    }
    const configuredTypes = requirement.allowedContentTypes.filter(
      (contentType) => ALLOWED_EVIDENCE_TYPES.has(contentType),
    );
    if (!configuredTypes.length) {
      throw new Error('This prompt has no file type supported by the installed field app.');
    }
    const result = await DocumentPicker.getDocumentAsync({
      type: configuredTypes,
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) throw new Error('The governed document was cancelled.');
    const asset = result.assets[0];
    const file = new File(asset.uri);
    const contentType = asset.mimeType || file.type || '';
    if (!file.exists || file.size < 1 || file.size > MAX_EVIDENCE_BYTES) {
      throw new Error('Choose an original file from 1 byte to 50 MB.');
    }
    if (!configuredTypes.includes(contentType)) {
      throw new Error('The selected file type is not allowed by this exact governed prompt.');
    }
    const captureId = captureSessionId();
    const envelope = await buildEvidenceEnvelope({
      captureSessionId: captureId,
      source: 'document_picker',
      identifiers: evidenceIdentifiers(job),
    });
    const clientUploadId = `upload-${Crypto.randomUUID()}`;
    const busyKey = `work-pack-artifact:${context.pack.instance.id}:${context.prompt.promptKey}`;
    setBusy(busyKey);
    try {
      await addUpload({
        id: clientUploadId,
        work_order_id: job.id,
        local_uri: asset.uri,
        file_name: asset.name,
        content_type: contentType,
        size_bytes: file.size,
        category: 'document',
        caption: workPackCaption(context),
        evidenceEnvelope: envelope,
      });
      await saveAction({
        type: 'work_pack_commit',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: context.pack.instance.id,
        expectedResponseSha256: context.pack.instance.responseSha256,
        artifactLinks: [{
          ...workPackUploadLink(context),
          clientUploadId,
          deviceId: await getDeviceId(),
        }],
      });
      return clientUploadId;
    } catch (error) {
      await discardUpload(clientUploadId);
      throw error;
    } finally {
      setBusy('');
    }
  }

  async function saveWorkPackSections(
    pack: FieldActivityWorkPack,
    patches: FieldWorkPackSectionPatch[],
  ) {
    if (!job) throw new Error('This job is no longer available.');
    setBusy(`work-pack-save:${pack.instance.id}`);
    try {
      await saveAction({
        type: 'work_pack_commit',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: pack.instance.id,
        expectedResponseSha256: pack.instance.responseSha256,
        sectionPatches: patches,
        workPackInstanceKey: pack.instance.instanceKey,
      });
      await load();
    } finally {
      setBusy('');
    }
  }

  async function resolveWorkPackAnswers(problem: PendingWorkPackAnswerConflict, choices: readonly WorkPackAnswerConflictChoice[]) {
    if (!sync.online) throw new Error('Reconnect to check the latest answers before resolving this change.');
    setBusy('work-pack-resolve:' + problem.currentInstance.id);
    try {
      const result = await apiRequest<{ workPack: FieldActivityWorkPack }>(
        '/api/trade-team/work-packs?caseInstanceId=' + encodeURIComponent(problem.currentInstance.id));
      await resolveWorkPackAnswerConflict(problem.actionId, result.workPack, choices);
    } finally {
      await syncNow();
      await load();
      setBusy('');
    }
  }

  async function findWorkPackOfficialProducts(
    pack: FieldActivityWorkPack,
    dependencyKey: string,
    search: string,
  ) {
    if (!sync.online) {
      throw new Error('Reconnect once to search the current approved product register. Saved form answers remain available offline.');
    }
    const query = new URLSearchParams({
      caseInstanceId: pack.instance.id,
      officialProductDependencyKey: dependencyKey,
      search: search.trim(),
      limit: '30',
    });
    const response = await apiRequest<{
      ok: true;
      officialProducts: FieldWorkPackOfficialProduct[];
    }>(`/api/trade-team/work-packs?${query.toString()}`);
    return response.officialProducts;
  }

  async function selectWorkPackOfficialProducts(
    pack: FieldActivityWorkPack,
    dependencyKey: string,
    selections: FieldWorkPackOfficialProductSelection[],
  ) {
    if (!job) throw new Error('This job is no longer available.');
    setBusy(`work-pack-products:${pack.instance.id}:${dependencyKey}`);
    try {
      await saveAction({
        type: 'work_pack_select_official_products',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: pack.instance.id,
        expectedResponseSha256: pack.instance.responseSha256,
        dependencyKey,
        selections,
      });
      await load();
    } finally {
      setBusy('');
    }
  }

  async function selectWorkPackScenario(
    pack: FieldActivityWorkPack,
    dependencyKey: string,
    scenarioCode: string,
  ) {
    if (!job) throw new Error('This job is no longer available.');
    setBusy(`work-pack-scenario:${pack.instance.id}:${dependencyKey}`);
    try {
      await saveAction({
        type: 'work_pack_select_scenario',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: pack.instance.id,
        expectedResponseSha256: pack.instance.responseSha256,
        dependencyKey,
        scenarioCode,
      });
      await load();
    } finally {
      setBusy('');
    }
  }

  async function runWorkPackCalculator(
    pack: FieldActivityWorkPack,
    dependencyKey: string,
  ) {
    if (!job) throw new Error('This job is no longer available.');
    setBusy(`work-pack-calculator:${pack.instance.id}:${dependencyKey}`);
    try {
      await saveAction({
        type: 'work_pack_run_calculator',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: pack.instance.id,
        expectedResponseSha256: pack.instance.responseSha256,
        dependencyKey,
      });
      await load();
    } finally {
      setBusy('');
    }
  }

  async function openWorkPackReferenceDocument(
    context: ActivityWorkPackPromptContext,
    document: FieldWorkPackReferenceDocumentProjection,
  ) {
    if (!job) throw new Error('This job is no longer available.');
    const responseKey = workPackPromptResponseKey(
      context.section,
      context.repeatInstanceKey,
      context.prompt,
    );
    if (
      context.prompt.type !== 'reference_document'
      || document.responseKey !== responseKey
      || document.sectionKey !== context.section.sectionKey
      || document.repeatInstanceKey !== context.repeatInstanceKey
      || document.promptKey !== context.prompt.promptKey
      || document.sourceBindingTargetKey
        !== context.prompt.referenceDocument?.sourceBindingTargetKey
    ) {
      throw new Error('This approved document does not belong to the selected question. Sync and try again.');
    }
    const cacheFile = fieldWorkPackReferenceDocumentCacheFile(document);
    setBusy(`work-pack-reference:${context.pack.instance.id}:${context.prompt.promptKey}`);
    try {
      await openVerifiedWorkPackDocument(
        cacheFile,
        document.openUrl,
        {
          sha256: document.sourceArtifactSha256,
          contentType: document.contentType,
          sizeBytes: document.sizeBytes,
        },
      );
    } finally {
      setBusy('');
    }
  }

  async function acknowledgeWorkPackReferenceDocument(
    context: ActivityWorkPackPromptContext,
    document: FieldWorkPackReferenceDocumentProjection,
    acknowledgedAt: string,
  ) {
    if (!job) throw new Error('This job is no longer available.');
    if (
      context.prompt.type !== 'reference_document'
      || document.sectionKey !== context.section.sectionKey
      || document.repeatInstanceKey !== context.repeatInstanceKey
      || document.promptKey !== context.prompt.promptKey
      || document.sourceBindingTargetKey
        !== context.prompt.referenceDocument?.sourceBindingTargetKey
    ) {
      throw new Error('This acknowledgement does not belong to the selected document. Sync and try again.');
    }
    setBusy(`work-pack-reference-ack:${context.pack.instance.id}:${context.prompt.promptKey}`);
    try {
      await saveAction({
        type: 'work_pack_commit',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: context.pack.instance.id,
        expectedResponseSha256: context.pack.instance.responseSha256,
        referenceAcknowledgements: [{
          sectionKey: context.section.sectionKey,
          repeatInstanceKey: context.repeatInstanceKey,
          promptKey: context.prompt.promptKey,
          sourceArtifactId: document.sourceArtifactId,
          acknowledgedAt,
        }],
      });
      await load();
    } finally {
      setBusy('');
    }
  }

  async function captureWorkPackSignature(
    context: ActivityWorkPackPromptContext,
    draft: FieldWorkPackSignatureDraft,
  ) {
    if (!job || !context.prompt.attestation) {
      throw new Error('The governed signature declaration is unavailable. Sync before signing.');
    }
    if (context.pack.instance.status !== 'ready_to_sign') {
      throw new Error('Save and sync this form before collecting signatures.');
    }
    const role = context.pack.definition.schema.signerRoles.find(
      (item) => item.roleKey === context.prompt.signerRoleKey,
    );
    if (!role || !signatureDraftReady(role, draft)) {
      throw new Error('Complete the governed signer identity and draw the signature before binding it.');
    }
    const signerBinding = context.pack.signerBindings.find(
      (binding) => binding.roleKey === role.roleKey,
    );
    if (
      !signerBinding
      || signerBinding.capacity !== role.capacity
      || signerBinding.identitySource !== role.identitySource
    ) {
      throw new Error('Signer details are not available. Sync before signing.');
    }
    const signedAt = draft.capturedAt || new Date().toISOString();
    const fullPromptKey = workPackPromptResponseKey(
      context.section,
      context.repeatInstanceKey,
      context.prompt,
    );
    const signerIdentity: FieldWorkPackSignerIdentity = {
      contract: FIELD_WORK_PACK_SIGNER_IDENTITY_CONTRACT,
      roleKey: role.roleKey,
      capacity: role.capacity,
      identitySource: role.identitySource,
      signerName: signerBinding.signerName,
      signerUid: signerBinding.signerUid,
      fields: { ...signerBinding.fields },
    };
    if (
      ['assigned_worker', 'authenticated_actor'].includes(role.identitySource)
      && !signerIdentity.signerUid
    ) {
      throw new Error('The assigned technician identity is unavailable. Sync before signing.');
    }
    if (
      ['customer_context', 'manual_verified'].includes(role.identitySource)
      && signerIdentity.signerUid
    ) {
      throw new Error('Signer details no longer match this job. Sync before signing.');
    }
    const signerIdentitySha256 = await fieldWorkPackSha256(signerIdentity);
    const attestation = {
      contract: FIELD_WORK_PACK_SIGNATURE_ATTESTATION_CONTRACT,
      promptKey: fullPromptKey,
      signerRoleKey: role.roleKey,
      text: context.prompt.attestation.text,
      version: context.prompt.attestation.version,
      sourceBindingTargetKey: context.prompt.attestation.sourceBindingTargetKey,
      signerIdentity,
      signerIdentitySha256,
      definitionSha256: context.pack.signatureBindings.definitionSha256,
      prefillSha256: context.pack.signatureBindings.prefillSha256,
      responseSha256: context.pack.signatureBindings.responseSha256,
      declarationsSha256: context.pack.signatureBindings.declarationsSha256,
    } satisfies FieldWorkPackSignatureAttestation;
    const attestationSha256 = await fieldWorkPackSha256(attestation);
    const payload = {
      contract: FIELD_WORK_PACK_SIGNATURE_PAYLOAD_CONTRACT,
      instanceKey: context.pack.instance.instanceKey,
      caseInstanceId: context.pack.instance.id,
      promptKey: fullPromptKey,
      signerRoleKey: role.roleKey,
      signerName: signerBinding.signerName,
      signerCapacity: role.capacity,
      signerIdentitySha256,
      attestationSha256,
      definitionSha256: context.pack.signatureBindings.definitionSha256,
      prefillSha256: context.pack.signatureBindings.prefillSha256,
      responseSha256: context.pack.signatureBindings.responseSha256,
      declarationsSha256: context.pack.signatureBindings.declarationsSha256,
      strokes: boundSignatureStrokes(draft),
      signedAt,
    } as const;
    const signaturePayloadSha256 = await fieldWorkPackSha256(payload);
    const clientUploadId = `upload-${Crypto.randomUUID()}`;
    const signatureFile = new File(Paths.cache, `${clientUploadId}.pdf`);
    const signaturePdf = createFieldWorkPackSignaturePdf(payload);
    const sessionId = captureSessionId();
    const envelope = await buildEvidenceEnvelope({
      captureSessionId: sessionId,
      source: 'document_picker',
      identifiers: evidenceIdentifiers(job),
    });
    const deviceId = await getDeviceId();
    const capturedByUid = firebaseAuth.currentUser?.uid || '';
    const appId = Application.applicationId?.trim() || '';
    const appVersion = Application.nativeApplicationVersion?.trim() || APP_VERSION;
    const appBuild = Application.nativeBuildVersion?.trim() || '';
    if (!capturedByUid || !appId || !appBuild) {
      throw new Error('Install and sign in to the current TLink app before signing.');
    }
    const deviceContext = {
      appName: Application.applicationName || '',
      platform: Platform.OS,
      platformVersion: String(Platform.Version),
      isPhysicalDevice: Device.isDevice,
      manufacturer: Device.manufacturer || '',
      modelName: Device.modelName || '',
      osName: Device.osName || '',
      osVersion: Device.osVersion || '',
    };
    const deviceAttestation = {
      contract: FIELD_WORK_PACK_DEVICE_ATTESTATION_CONTRACT,
      deviceId,
      appId,
      appVersion,
      appBuild,
      sessionId,
      capturedByUid,
      signedAt,
      deviceContext,
    } satisfies FieldWorkPackDeviceAttestation;
    const deviceAttestationSha256 = await fieldWorkPackSha256(deviceAttestation);
    let actionQueued = false;
    setBusy(`work-pack-signature:${context.pack.instance.id}:${context.prompt.promptKey}`);
    try {
      signatureFile.write(signaturePdf);
      if (!signatureFile.exists || signatureFile.size < 1) {
        throw new Error('The exact signature record could not be secured on this device.');
      }
      const signatureSha256 = await governedReferenceDocumentBytesSha256(
        await signatureFile.bytes(),
      );
      await addUpload({
        id: clientUploadId,
        work_order_id: job.id,
        local_uri: signatureFile.uri,
        file_name: `governed-signature-${context.prompt.promptKey}.pdf`,
        content_type: 'application/pdf',
        size_bytes: signatureFile.size,
        category: 'document',
        caption: `Governed signature | ${context.prompt.label}`.slice(0, 300),
        evidenceEnvelope: envelope,
      });
      await saveAction({
        type: 'work_pack_capture_signatures',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: context.pack.instance.id,
        expectedResponseSha256: context.pack.instance.responseSha256,
        signaturePackets: [{
          sectionKey: context.section.sectionKey,
          repeatInstanceKey: context.repeatInstanceKey,
          promptKey: context.prompt.promptKey,
          clientUploadId,
          signerIdentity,
          signerIdentitySha256,
          attestation,
          attestationSha256,
          deviceAttestation,
          deviceAttestationSha256,
          signatureSha256,
          signaturePayloadSha256,
          signaturePayload: payload,
        }],
      });
      actionQueued = true;
      await load();
    } catch (error) {
      if (signatureFile.exists) signatureFile.delete();
      if (!actionQueued) await discardUpload(clientUploadId);
      throw error;
    } finally {
      setBusy('');
    }
  }

  async function updateWorkPackCustomerContext(
    pack: FieldActivityWorkPack,
    next: FieldWorkPackCustomerContext,
  ) {
    const binding = pack.customerContextBinding;
    if (
      !job
      || !pack.customerContext.editable
      || !binding?.editable
      || !binding.customerId
      || !binding.siteId
      || !binding.contactId
      || !/^sha256:[0-9a-f]{64}$/.test(binding.contextSha256)
    ) {
      throw new Error('Customer correction is not permitted for this protected record.');
    }
    setBusy(`work-pack-customer:${pack.instance.id}`);
    try {
      await saveAction({
        type: 'work_pack_update_customer_context',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: pack.instance.id,
        expectedResponseSha256: pack.instance.responseSha256,
        customerContextBinding: binding,
        baseCustomerRevision: binding.customerRevision,
        baseSiteRevision: binding.siteRevision,
        baseContactRevision: binding.contactRevision,
        customerPatch: { firstName: next.firstName, lastName: next.lastName },
        sitePatch: {
          addressLine1: next.addressLine1,
          addressLine2: next.addressLine2,
          suburb: next.suburb,
          state: next.state,
          postcode: next.postcode,
        },
        contactPatch: { phone: next.phone, email: next.email },
      });
      await load();
    } finally {
      setBusy('');
    }
  }

  async function prepareWorkPackSigning(pack: FieldActivityWorkPack) {
    if (!job) throw new Error('This job is no longer available.');
    if (!['not_started', 'in_progress'].includes(pack.instance.status)) {
      throw new Error('This work pack is not waiting for signing preparation. Sync and review its current state.');
    }
    setBusy(`work-pack-prepare-signing:${pack.instance.id}`);
    try {
      await saveAction({
        type: 'work_pack_prepare_signing',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: pack.instance.id,
        expectedResponseSha256: pack.instance.responseSha256,
      });
      await load();
    } finally {
      setBusy('');
    }
  }

  async function finalizeWorkPack(pack: FieldActivityWorkPack) {
    if (!job) throw new Error('This job is no longer available.');
    setBusy(`work-pack-finalize:${pack.instance.id}`);
    try {
      await saveActionInBackground({
        type: 'work_pack_finalize',
        workOrderId: job.id,
        baseRevision: job.revision,
        caseInstanceId: pack.instance.id,
        expectedResponseSha256: pack.instance.responseSha256,
      });
      await load(false);
    } finally {
      setBusy('');
    }
  }

  async function openWorkPackFinalRecord(pack: FieldActivityWorkPack) {
    const record = pack.finalRecord;
    if (
      pack.instance.status !== 'completed'
      || !record
      || record.caseInstanceId !== pack.instance.id
      || record.contentType !== 'application/pdf'
    ) {
      throw new Error('The completed activity PDF is not ready. Sync this job and try again.');
    }
    const cacheFile = fieldWorkPackFinalRecordCacheFile(record);
    setBusy(`work-pack-final-record:${pack.instance.id}`);
    try {
      await openVerifiedWorkPackDocument(
        cacheFile,
        record.downloadUrl,
        {
          sha256: record.pdfSha256,
          contentType: record.contentType,
          sizeBytes: record.sizeBytes,
        },
      );
    } finally {
      setBusy('');
    }
  }

  if (!job) return <Screen><View style={styles.empty}><MaterialCommunityIcons name={loadingJob ? 'briefcase-outline' : 'briefcase-remove-outline'} size={42} color={colours.muted} /><Text style={styles.title}>{loadingJob ? 'Opening job...' : 'Job is not available'}</Text><Text style={styles.body}>{loadingJob ? 'Loading the saved job from your device.' : jobLoadError || 'It may have been unassigned or removed during sync.'}</Text>{jobLoadError ? <FieldButton onPress={() => void load()}>Try again</FieldButton> : null}</View></Screen>;

  const completed = job.tasks.filter((task) => task.status === 'done').length;
  const fieldForms = job.forms || [];
  const completedForms = fieldForms.filter(form => form.status === 'complete').length;
  const complianceIntents = job.complianceIntents || [];
  const complianceCases = complianceCasesForJob(job);
  const finishBlockers = jobFinishLocalBlockers(job);
  const formlessJob = jobHasNoRequiredForms(job, electricalAssessmentState, safetyCheckState);
  const completionState = completionQueue?.workOrderId === job.id ? completionQueue.state : null;
  const completionPending = Boolean(completionState?.finish && ['queued', 'retry'].includes(completionState.finish.status));
  const completionProblem = Boolean(completionState?.finish && !completionPending);
  const completionLabel = job.collaborativeJob && (job.remainingActiveVisits || 0) > 1 ? 'Complete visit' : 'Complete job';
  const uploads = uploadQueue?.workOrderId === job.id ? uploadQueue.rows : [];
  const waitingFiles = uploads.filter(row => row.status !== 'rejected').length;
  const syncLabel = !sync.online ? 'Offline. Saved work will sync when you reconnect.' : sync.conflicts ? 'Open Sync to review saved work.'
    : sync.running ? 'Syncing' : sync.queuedActions || sync.queuedUploads ? 'Work saved on this phone. Waiting to sync.' : 'Saved';
  const creditexManual = job.fieldLane === 'creditex_manual';
  const checkingForms = !creditexManual && sync.online && !jobForms.index && !jobForms.error;
  const checkButtons = checkingForms ? syncedSafetyChecks(sync.safetyPreview, user?.localOwnerKey, job.id) : [];
  const syntheticManual = job.recordMode === 'synthetic_test' && creditexManual;
  if (!creditexManual && electricalAssessmentId) return <Screen scroll={false} style={{ padding: 0 }}><FieldVeuElectricalAssessmentWizard key={`${job.id}:${electricalAssessmentId}`} workOrderId={job.id} recordId={electricalAssessmentId} online={sync.online} onReturnToJob={() => { setElectricalAssessmentId(null); void load(); }} onChanged={async () => { await syncNow(); await load(); }} /></Screen>;
  const safetyEntry = safetyCheckId && jobForms.index?.forms.find(item => item.key === 'safety:' + safetyCheckId);
  const mayReviseCheck = !['cancelled', 'imported'].includes(job.stage)
    && !(safetyEntry && (safetyEntry.removed || safetyEntry.status === 'Previous report'));
  if (!creditexManual && safetyCheckId) return <Screen scroll={false} style={{ padding: 0 }}><FieldSafetyCheckWizard key={`${job.id}:${safetyCheckId}`} workOrderId={job.id} recordId={safetyCheckId} requireAttached={!activeFormId} onRevision={mayReviseCheck ? setSafetyCheckId : undefined} online={sync.online} onReturnToJob={() => { setSafetyCheckId(null); void load(); }} onChanged={async () => { await syncNow(); await load(); }} /></Screen>;
  if (!creditexManual && complianceIntents.some((intent) => intent.id === activeFormId)) return <Screen scroll={false} style={{ padding: 0 }}><ActivityFieldFormWizard key={activeFormId} workOrderId={job.id} intentId={activeFormId!} variantId={complianceIntents.find((intent) => intent.id === activeFormId)?.variantId || ''} online={sync.online} onReturnToJob={() => { setActiveFormId(null); void load(); }} onChanged={async () => { await syncNow(); await load(); }} /></Screen>;
  const versionLabels = new Map(jobForms.index?.forms.map(item => [item.key, ` · V${item.versionNumber ?? item.amendmentNumber + 1}`]));
  const rentalVersion = jobForms.index?.forms.find(item => item.key.startsWith('rental:'))?.versionNumber;
  const selectedBusinessForm = fieldForms.find((form) => form.id === activeFormId);
  if (selectedBusinessForm?.status === 'complete') {
    const entry = jobForms.index?.forms.find(item => item.key === 'business:' + selectedBusinessForm.id && item.status === 'Complete');
    const onBack = () => setActiveFormId(null);
    if (!creditexManual && sync.online && !jobForms.reportReady && !jobForms.index) return <Screen>
      <Text style={styles.meta}>{jobForms.error || 'Opening latest version…'}</Text>
      {jobForms.error ? <FieldButton onPress={jobForms.refresh}>Try again</FieldButton> : null}
      <FieldButton variant="secondary" onPress={onBack}>Back to job</FieldButton>
    </Screen>;
    return <Screen>
      {!creditexManual && sync.online && !jobForms.reportReady && (jobForms.error ? <>
        <Text accessibilityRole="alert" style={styles.meta}>{jobForms.error}</Text>
        <FieldButton onPress={jobForms.refresh}>Refresh forms</FieldButton>
      </> : <Text style={styles.meta}>Checking latest version…</Text>)}
      <CompletedJobForm key={selectedBusinessForm.id} workOrderId={job.id} form={selectedBusinessForm} entry={entry}
      recipient={jobForms.reportReady ? jobForms.index?.businessReportRecipient : undefined}
      canManage={Boolean(jobForms.reportReady && jobForms.index?.canManage && !['cancelled','imported'].includes(job.stage))} online={sync.online} onBack={onBack}>
      {(form,revising,save,pending,version) => <JobFieldForm key={form.id + (revising ? ':edit' : ':view') + version} workOrderId={job.id} displayVersion={version}
        busy={pending} form={revising ? {...form,status:'draft'} : form} revising={revising} onReturnToJob={onBack}
        onSave={async (_form,answers,complete) => { if (revising && complete) await save(answers); }} />}
    </CompletedJobForm></Screen>;
  }
  if (selectedBusinessForm) return <Screen><JobFieldForm key={JSON.stringify([job.id, selectedBusinessForm.id, selectedBusinessForm.templateVersion])} form={selectedBusinessForm} workOrderId={job.id} busy={busy === 'form:' + selectedBusinessForm.id} onSave={saveForm} onReturnToJob={() => setActiveFormId(null)} /></Screen>;
  if (job.rentalInspection && activeFormId === 'rental') return <Screen scroll={false} style={{ padding: 0 }}><RentalInspectionWorkflow workOrderId={job.id} summary={job.rentalInspection} online={sync.online} onReturnToJob={() => { setActiveFormId(null); void load(false); }} onChanged={async () => { await load(false); await syncNow(); await load(false); }} /></Screen>;
  const finishedActivities = new Set(complianceIntents.filter(intent => activityIntentComplete(
    intent.id, activityRecords, job.activityWorkPacks || [], creditexManual ? [] : locallyFinishedActivityIntentIds,
  )).map(intent => intent.id));
  const guide: JobNextStep | undefined = !activeFormId && !completionPending && !creditexManual && !jobLoadError
    ? completionProblem ? { label: 'Review completion', detail: 'TLink could not confirm completion. Check the reason and correct the saved work.', target: { kind: 'sync' } }
      : nextJobStep(job, complianceCases, uploads, {
        needsReview: localActivity.needsReview,
        unfinished: complianceIntents.filter(intent => !finishedActivities.has(intent.id) && !localActivity.waiting.includes(intent.id)).map(intent => intent.id),
      }, sync.online && !jobForms.error ? jobForms.index : undefined)
    : undefined;
  function openStep(target: JobNextStep['target']) {
    if (busy) return;
    switch (target.kind) {
      case 'sync': return router.push('/(tabs)/sync');
      case 'safety': return setSafetyCheckId(target.id);
      case 'electrical': return setElectricalAssessmentId(target.id);
      case 'form': return setActiveFormId(target.id);
      case 'camera': return void capturePhoto(target.selection);
      case 'document': return void chooseDocument(target.selection);
    }
  }
  const formsFirst = !guide && Boolean(job.rentalInspection || fieldForms.length > completedForms || complianceIntents.length
    || checkButtons.length || jobForms.index?.forms.some(item => !item.removed && item.key.startsWith('safety:')));
  const jobActions = !activeFormId ? <View style={styles.card}>
        <Text style={styles.cardTitle}>Job actions</Text>
        {!job.protectedJob && (job.customerPhone || job.serviceAddress) ? <View style={styles.row}>{job.customerPhone ? <><Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`tel:${job.customerPhone.replace(/[^+\d]/g, '')}`)} style={[styles.contactAction, styles.flex]}><Text style={styles.contactActionText}>Call</Text></Pressable><Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`sms:${job.customerPhone.replace(/[^+\d]/g, '')}`)} style={[styles.contactAction, styles.flex]}><Text style={styles.contactActionText}>Text</Text></Pressable></> : null}{job.serviceAddress ? <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(job.serviceAddress)}`)} style={[styles.contactAction, styles.flex]}><Text style={styles.contactActionText}>Directions</Text></Pressable> : null}</View> : null}
        <View style={styles.row}>
          <FieldButton style={styles.flex} variant="secondary" onPress={() => setActiveFormId('files')}>Files</FieldButton>
          {!creditexManual ? <FieldButton style={styles.flex} variant="secondary" disabled={Boolean(busy)} onPress={() => setActiveFormId('time')}>Add time</FieldButton> : null}
        </View>
        {!syntheticManual && !complianceCases.length ? <View style={styles.row}>
          <FieldButton style={styles.flex} variant="secondary" disabled={Boolean(busy)} loading={busy === 'photo:general'} onPress={() => void capturePhoto()}>Take photo</FieldButton>
          <FieldButton style={styles.flex} variant="secondary" disabled={Boolean(busy)} loading={busy === 'document:general'} onPress={() => void chooseDocument()}>Upload file</FieldButton>
        </View> : null}
        {complianceCases.length > 0 ? <Text style={styles.meta}>Use Files to match each photo or document to its requirement.</Text> : null}
        {!creditexManual ? <JobToolsButton job={job} /> : null}
        {job.description ? <Text style={styles.body}>{job.description}</Text> : null}
      </View> : null;
  return (
    <Screen scrollKey={activeFormId || 'overview'}>
      <View style={styles.hero}>
        <View style={styles.badges}><View style={styles.jobNumber}><Text style={styles.jobNumberText}>{job.workNumber}</Text></View><View style={styles.stage}><Text style={styles.stageText}>{completionPending ? 'Completion pending' : completionProblem ? 'Completion not accepted' : lifecycleLabel(job, activityRecords)}</Text></View>{syntheticManual ? <View style={styles.syntheticBadge}><Text style={styles.syntheticBadgeText}>SYNTHETIC TEST ONLY</Text></View> : null}</View>
        <Text style={styles.title}>{job.title || 'Field job'}</Text>
        <Text style={styles.body}>{job.protectedJob ? job.siteArea || 'Protected service area' : [job.customerName, job.serviceAddress || job.siteArea || 'No address yet'].filter(Boolean).join(' | ')}</Text>
        {job.appointmentStartsAt ? <Text style={styles.meta}>{new Date(job.appointmentStartsAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}</Text> : null}
      </View>

      {savedMessage ? <Text accessibilityLiveRegion="polite" style={styles.meta}>{savedMessage}</Text> : null}
      {waitingFiles > 0 ? <Text accessibilityLiveRegion="polite" style={styles.meta}>{waitingFiles} {waitingFiles === 1 ? 'file' : 'files'} saved on this phone. {sync.online ? 'Upload pending.' : 'Upload will resume when you reconnect.'}</Text> : null}
      {jobLoadError ? <Text accessibilityLiveRegion="polite" style={styles.warningText}>{jobLoadError}</Text> : null}

      {job.protectedJob || syntheticManual ? <View style={[styles.privacy, job.protectedJob && styles.protected]}>
        <MaterialCommunityIcons name={job.protectedJob ? 'shield-lock-outline' : 'map-marker-check-outline'} size={26} color={colours.green} />
        <View style={styles.flex}><Text style={styles.cardTitle}>{syntheticManual ? 'Compliance test' : 'Protected job'}</Text><Text style={styles.body}>{syntheticManual ? 'Use only the supplied test alias and synthetic postcode. This lane cannot create certificates, registry submissions, trades or settlements.' : 'Contact the customer through Australian Energy Assessments. Their contact details and street address are private.'}</Text></View>
      </View> : null}

      {guide ? <View style={styles.guide}>
        <Text style={styles.label}>NEXT STEP</Text>
        <Text style={styles.taskTitle}>{guide.detail}</Text>
        <FieldButton disabled={Boolean(busy)} onPress={() => openStep(guide.target)}>{guide.label}</FieldButton>
      </View> : null}
      {!activeFormId && job.tasks.length > 0 ? <View style={styles.card}>
        <Text style={styles.cardTitle}>Tasks · {completed} of {job.tasks.length} done</Text>
        {job.tasks.filter(task => showDoneTasks || task.status !== 'done').map(task => (
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: task.status === 'done' }} key={task.id}
            disabled={busy !== ''} onPress={() => void toggleTask(task.id)} style={({ pressed }) => [styles.task, pressed && styles.pressed]}>
            <MaterialCommunityIcons name={task.status === 'done' ? 'checkbox-marked-circle' : 'checkbox-blank-circle-outline'} size={28} color={task.status === 'done' ? colours.green : colours.muted} />
            <View style={styles.flex}>
              <Text style={[styles.taskTitle, task.status === 'done' && styles.taskDone]}>{task.title}</Text>
              {task.dueAt ? <Text style={styles.meta}>Due {new Date(task.dueAt).toLocaleDateString('en-AU')}</Text> : null}
            </View>
          </Pressable>
        ))}
        {completed > 0 && <FieldButton variant="quiet" onPress={() => setShowDoneTasks(shown => !shown)}>
          {showDoneTasks ? 'Hide completed tasks' : 'Show completed tasks (' + completed + ')'}
        </FieldButton>}
      </View> : null}
      {!formsFirst ? jobActions : null}
      {!activeFormId && !creditexManual && !syntheticManual && <ApprovedQuoteAction key={job.id} job={job} />}

      {!activeFormId ? <View style={styles.card}>
        <Text style={styles.cardTitle}>Forms</Text>
        {checkButtons.length > 0 ? <SafetyCheckPreviewButtons records={checkButtons} onOpen={setSafetyCheckId} />
          : checkingForms ? <Text style={styles.meta}>Loading forms…</Text> : null}
        {!creditexManual && jobForms.index ? <FieldVeuElectricalAssessmentPicker key={job.id} workOrderId={job.id} online={sync.online} mode="attached" index={jobForms.index} onStateChange={setElectricalAssessmentState} onOpen={setElectricalAssessmentId} onChanged={async () => { await syncNow(); await load(); }} /> : null}
        {!creditexManual && jobForms.index ? <FieldSafetyCheckPicker key={`safety:${job.id}`} workOrderId={job.id} online={sync.online} mode="attached" index={jobForms.index} onStateChange={setSafetyCheckState} onOpen={setSafetyCheckId} onChanged={async () => { await syncNow(); await load(); }} /> : null}
        {activityLoadError ? <Text style={styles.meta}>{activityLoadError}</Text> : null}
        {complianceIntents.map((intent) => {
          const pack = (job.activityWorkPacks || []).find((item) => item.instance.complianceIntentId === intent.id);
          const done = finishedActivities.has(intent.id);
          const activityRecord = activityRecords.find((record) => record.intentId === intent.id);
          const needsReview = !creditexManual && localActivity.needsReview.includes(intent.id);
          const waiting = !creditexManual && localActivity.waiting.includes(intent.id);
          const status = needsReview ? 'Needs review. Open to correct and finish.'
            : waiting ? 'Saved on this phone. Waiting for confirmation.'
            : done ? 'Complete' : activityRecord?.id || pack ? 'Continue form' : 'Start form';
          const confirmed = done && !needsReview && !waiting;
          return <Pressable key={intent.id} accessibilityRole="button" onPress={() => setActiveFormId(intent.id)} style={styles.formRow}>
            <MaterialCommunityIcons name={confirmed ? 'check-circle-outline' : waiting ? 'clock-outline' : 'alert-circle-outline'} size={27} color={confirmed ? colours.green : colours.amber} />
            <View style={styles.flex}><Text style={styles.taskTitle}>{intent.programCode} {intent.activityCode} | {intent.activityTitle}</Text><Text style={styles.meta}>{activityRecord?.recordNumber ? `${activityRecord.recordNumber} | ` : ''}{status}</Text></View>
            <MaterialCommunityIcons name="chevron-right" size={24} color={colours.green} />
          </Pressable>;
        })}
        {job.rentalInspection ? <Pressable accessibilityRole="button" onPress={() => setActiveFormId('rental')} style={styles.formRow}><MaterialCommunityIcons name={job.rentalInspection.status === 'issued' ? 'check-circle-outline' : 'home-search-outline'} size={27} color={colours.green} /><View style={styles.flex}><Text style={styles.taskTitle}>Rental assessment{rentalVersion ? ` · V${rentalVersion}` : ''}</Text><Text style={styles.meta}>{job.rentalInspection.progress.completeModules}/{job.rentalInspection.progress.moduleTotal} complete</Text></View><MaterialCommunityIcons name="chevron-right" size={24} color={colours.green} /></Pressable> : null}
        {fieldForms.filter(form => showDoneForms || form.status !== 'complete').map((form) => <Pressable key={form.id} accessibilityRole="button" onPress={() => setActiveFormId(form.id)} style={styles.formRow}><MaterialCommunityIcons name={form.status === 'complete' ? 'check-circle-outline' : 'alert-circle-outline'} size={27} color={form.status === 'complete' ? colours.green : colours.amber} /><View style={styles.flex}><Text style={styles.taskTitle}>{form.name}{versionLabels.get('business:' + form.id)}</Text><Text style={styles.meta}>{form.status === 'complete' ? 'Complete' : form.missing.length ? `${form.missing.length} required fields remaining` : 'Ready to complete'}</Text></View><MaterialCommunityIcons name="chevron-right" size={24} color={colours.green} /></Pressable>)}
        {completedForms > 0 && <FieldButton variant="quiet" onPress={() => setShowDoneForms(shown => !shown)}>
          {showDoneForms ? 'Hide completed business forms' : 'Show completed business forms (' + completedForms + ')'}
        </FieldButton>}
        {!complianceIntents.length && !fieldForms.length && !job.rentalInspection && (creditexManual || electricalAssessmentState?.workOrderId === job.id && electricalAssessmentState.state === 'empty' && safetyCheckState?.workOrderId === job.id && safetyCheckState.state === 'empty') ? <Text style={styles.body}>No forms are attached to this job.</Text> : null}
        {!creditexManual && !['completed', 'cancelled'].includes(job.stage) ? <FieldButton variant="secondary" onPress={() => setActiveFormId('form-library')}>Add form</FieldButton> : null}
        {!creditexManual && sync.online && !['imported','cancelled'].includes(job.stage) ?
          <JobFormManagement forms={jobForms} /> : null}
      </View> : null}

      {formsFirst ? jobActions : null}
      {!creditexManual ? <FieldCommercialWorkspace workOrderId={job.id} selected={activeFormId} onSelect={setActiveFormId} online={sync.online} protectedJob={job.protectedJob} /> : null}

      {complianceIntents.some((intent) => intent.id === activeFormId) ? <View style={styles.card}>
        {complianceIntents.filter((intent) => intent.id === activeFormId).map((intent, index) => {
          const pack = (job.activityWorkPacks || []).find(
            (item) => item.instance.complianceIntentId === intent.id,
          );
          const answerProblem = pack ? answerConflicts.find(problem => problem.instanceKey
            ? problem.instanceKey === pack.instance.instanceKey
            : [problem.caseInstanceId, problem.currentInstance.id].includes(pack.instance.id)) : undefined;
          return pack ? <ActivityWorkPackWizard
            key={pack.instance.id}
            pack={pack}
            onReturnToJob={() => setActiveFormId(null)}
            conflict={answerProblem ? 'Another worker changed these answers. Choose which values to keep.' : workPackProblems[pack.instance.id]}
            answerConflicts={answerProblem?.conflicts}
            onResolveAnswerConflicts={answerProblem ? choices => resolveWorkPackAnswers(answerProblem, choices) : undefined}
            pendingActions={pendingWorkPackActions[pack.instance.id] || []}
            busy={busy}
            onSaveSections={(patches) => saveWorkPackSections(pack, patches)}
            onCaptureArtifact={(context) => context.prompt.type === 'photo'
              ? captureWorkPackPhoto(context)
              : chooseWorkPackDocument(context)}
            onOpenReferenceDocument={openWorkPackReferenceDocument}
            onAcknowledgeReferenceDocument={acknowledgeWorkPackReferenceDocument}
            onCaptureSignature={captureWorkPackSignature}
            onPrepareSigning={() => prepareWorkPackSigning(pack)}
            onFinalize={() => finalizeWorkPack(pack)}
            onOpenFinalRecord={() => openWorkPackFinalRecord(pack)}
            onUpdateCustomerContext={(next) => updateWorkPackCustomerContext(pack, next)}
            onFindOfficialProducts={(dependencyKey, search) =>
              findWorkPackOfficialProducts(pack, dependencyKey, search)}
            onSelectOfficialProducts={(dependencyKey, selections) =>
              selectWorkPackOfficialProducts(pack, dependencyKey, selections)}
            onSelectScenario={(dependencyKey, scenarioCode) =>
              selectWorkPackScenario(pack, dependencyKey, scenarioCode)}
            onRunCalculator={(dependencyKey) => runWorkPackCalculator(pack, dependencyKey)}
          /> : <><FieldButton variant="secondary" onPress={() => setActiveFormId(null)}>Job</FieldButton><UnlinkedComplianceWorkPack
            key={intent.id}
            intent={intent}
            index={index}
            total={complianceIntents.length}
          /></>;
        })}
      </View> : null}

      {!creditexManual && activeFormId === 'form-library' ? <FieldFormLibrary workOrderId={job.id} serviceCategory={job.serviceCategory} online={sync.online} onBack={() => setActiveFormId(null)} onOpenElectricalAssessment={setElectricalAssessmentId} onOpenSafetyCheck={setSafetyCheckId} onChanged={async () => { await syncNow(); await load(); }} /> : null}

      {!creditexManual && activeFormId === 'swms' && swmsDraft?.record?.workOrderId === job.id ? <FieldSwmsForm key={swmsDraft.record.id} initial={{ ...swmsDraft, record: swmsDraft.record }} online={sync.online} onBack={() => { setSwmsDraft(null); setActiveFormId('files'); }} onChanged={async () => { await syncNow(); await load(); }} /> : null}

      {activeFormId === 'files' ? <View style={styles.card}>
        <FieldButton variant="secondary" onPress={() => setActiveFormId(null)}>Back to job</FieldButton>
        {!creditexManual ? <FieldVeuElectricalAssessmentPicker key={job.id} workOrderId={job.id} online={sync.online} mode="files" onOpen={setElectricalAssessmentId} onChanged={async () => { await syncNow(); await load(); }} /> : null}
        {!creditexManual ? <FieldSafetyCheckPicker key={`safety:${job.id}`} workOrderId={job.id} online={sync.online} mode="files" onOpen={setSafetyCheckId} onChanged={async () => { await syncNow(); await load(); }} /> : null}
        <Text style={styles.label}>FIELD EVIDENCE</Text><Text style={styles.cardTitle}>Photos and documents</Text>
        <Text style={styles.body}>Photos and documents save securely on this device and upload when connected. Use the matching requirement below for program evidence.</Text>
        {syntheticManual ? <Text style={styles.warningText}>Manual program testing only. A physical-device report and server-verified retained bytes are required before a prompt counts as complete. Compliance review is still separate.</Text> : null}
        <Text style={styles.meta}>These records support audit review. They are not a government or scheme acceptance decision.</Text>
        {complianceCases.length > 1 ? <Text style={styles.multiCaseNotice}>This job has {complianceCases.length} governed activities. Capture each requirement inside its matching case below.</Text> : null}
        {complianceCases.map((complianceCase, index) => (
          <ComplianceCaseEvidence
            key={complianceCase.caseId}
            complianceCase={complianceCase}
            index={index}
            total={complianceCases.length}
            busy={busy}
            onPhoto={(selection) => void capturePhoto(selection)}
            onDocument={(selection) => void chooseDocument(selection)}
          />
        ))}
        {!syntheticManual ? <><Text style={styles.inputLabel}>{complianceCases.length ? 'General job files' : 'Job files'}</Text>
        <View style={styles.row}><FieldButton variant="secondary" loading={busy === 'photo:general'} style={styles.flex} onPress={() => void capturePhoto()}>Take photo</FieldButton><FieldButton variant="secondary" loading={busy === 'document:general'} style={styles.flex} onPress={() => void chooseDocument()}>Add document</FieldButton></View></> : null}
        {complianceCases.length ? <Text style={styles.meta}>General job files remain separate and are not submitted against a governed requirement.</Text> : null}
        <Text style={styles.meta}>{job.media.length} field file{job.media.length === 1 ? '' : 's'} already synced</Text>
        {job.media.map(file => <View key={file.id}><Text style={styles.taskTitle}>{file.fileName}</Text>{file.caption ? <Text style={styles.meta}>{file.caption}</Text> : null}</View>)}
        {!creditexManual ? <FieldSwmsFiles key={job.id} workOrderId={job.id} online={sync.online} onOpen={data => { setSwmsDraft(data); setActiveFormId('swms'); }} /> : null}
      </View> : null}

      {!creditexManual && activeFormId === 'time' ? <View style={styles.card}>
        <FieldButton variant="secondary" disabled={Boolean(busy)} onPress={() => setActiveFormId(null)}>Back to job</FieldButton>
        <Text style={styles.cardTitle}>Add manual time</Text>
        <Text style={styles.body}>For work outside your forms. This entry stays separate from automatic form timing.</Text>
        {!job.protectedJob && <Text style={styles.meta}>Use keyboard dictation in Work note, for example “45 minutes, replaced inlet valve”. Review the time before saving.</Text>}
        <View style={styles.row}>{[15, 30, 60, 120].map((minutes) => <FieldButton key={minutes} variant="secondary" style={styles.flex} disabled={Boolean(busy)} onPress={() => setDuration(String(minutes))}>{minutes < 60 ? `${minutes}m` : `${minutes / 60}h`}</FieldButton>)}</View>
        <Text style={styles.inputLabel}>Minutes worked</Text><TextInput accessibilityLabel="Minutes worked" editable={!busy} style={styles.input} value={duration} onChangeText={setDuration} keyboardType="number-pad" placeholder="For example, 90" />
        <Text style={styles.inputLabel}>Work note, optional</Text><TextInput accessibilityLabel="Work note, optional" editable={!busy} style={[styles.input, styles.notes]} multiline value={notes} onChangeText={setNotes} placeholder={job.protectedJob ? 'Describe the work only. Do not add customer contact details.' : 'Briefly describe completed work'} maxLength={500} />
        {!job.protectedJob && !duration && Boolean(notes.trim()) && draftWorkNote(notes) && <FieldButton variant="secondary" disabled={Boolean(busy)}
          onPress={() => {
            const draft = draftWorkNote(notes);
            if (draft) { setDuration(String(draft.minutes)); setNotes(draft.note); }
          }}>Use time from note</FieldButton>}
        <FieldButton loading={busy === 'time'} disabled={!duration || Boolean(busy)} onPress={() => void addTime()}>Save time entry</FieldButton>
      </View> : null}

      {!activeFormId && !creditexManual ? <View style={styles.card}>
        <Text style={styles.cardTitle}>Work progress</Text>
        <Text style={styles.body}>{(formlessJob && !completionProblem) || completionPending ? jobCompletionMessage(job, completionState) : 'Work activity is recorded as you complete job forms.'}</Text>
        {completionProblem ? <Text accessibilityLiveRegion="polite" style={styles.warningText}>{jobCompletionMessage(job, completionState)}</Text> : null}
        {finishBlockers.length ? <Text style={styles.meta}>{`Complete ${finishBlockers.join(', ')} to finish the job.`}</Text> : !formlessJob && !completionPending && !completionProblem ? <Text style={styles.meta}>{job.stage === 'completed' ? 'All required work is complete.' : 'TLink confirms completion after the required forms and server checks finish syncing.'}</Text> : null}
        {formlessJob && !['completed', 'cancelled'].includes(job.stage) && (!job.collaborativeJob || ['scheduled', 'en_route', 'arrived', 'in_progress'].includes(job.appointmentStatus)) ? <FieldButton disabled={Boolean(busy) || completionPending || !completionState || Boolean(finishBlockers.length)} loading={busy === 'finish'} onPress={() => void completeJob()}>{completionLabel}</FieldButton> : null}
        <WorkTimeStatus />
      </View> : null}

      <Pressable accessibilityRole="button" accessibilityLabel={syncLabel + ' Open Sync'} onPress={() => router.push('/(tabs)/sync')} style={styles.syncLine}><MaterialCommunityIcons name={sync.conflicts ? 'cloud-alert-outline' : !sync.online ? 'cloud-off-outline' : sync.running || sync.queuedActions || sync.queuedUploads ? 'cloud-upload-outline' : 'cloud-check-outline'} size={20} color={sync.conflicts ? colours.amber : colours.green} /><Text style={[styles.body, styles.flex]}>{syncLabel}</Text></Pressable>
    </Screen>
  );
}

function UnlinkedComplianceWorkPack({
  intent,
  index,
  total,
}: {
  intent: FieldComplianceIntent;
  index: number;
  total: number;
}) {
  const activityLabel = [intent.activityCode, intent.activityTitle]
    .filter(Boolean)
    .join(' | ') || 'Selected government activity';
  return <View style={[styles.workPackBlock, styles.workPackSetup]}>
    <View style={styles.caseSequence}>
      <Text style={styles.caseSequenceText}>ACTIVITY {index + 1} OF {total}</Text>
    </View>
    <View style={styles.complianceHeading}>
      <MaterialCommunityIcons
        name="shield-alert-outline"
        size={25}
        color={colours.amber}
      />
      <View style={styles.flex}>
        <Text style={styles.taskTitle}>{activityLabel}</Text>
        <Text style={styles.meta}>{[intent.programCode, intent.programName].filter(Boolean).join(' | ')}</Text>
        <Text style={styles.meta}>Planned {plannedDateLabel(intent.plannedDate || intent.plannedStart)} | {readable(intent.status)}</Text>
      </View>
    </View>
    <>
      <Text style={styles.setupRequired}>CREDITEX RELEASE BLOCK</Text>
      <Text style={styles.body}>This activity does not yet have its complete approved form, documents and calculation controls. Dispatch or Creditex must resolve it before regulated work starts. Syncing alone will not clear this block.</Text>
      <Text style={styles.warningText}>Do not start the regulated activity yet. The job cannot finish until its activity form appears here.</Text>
    </>
  </View>;
}

function ComplianceCaseEvidence({
  complianceCase,
  index,
  total,
  busy,
  onPhoto,
  onDocument,
}: {
  complianceCase: FieldJobCompliance;
  index: number;
  total: number;
  busy: string;
  onPhoto: (selection: GovernedEvidenceSelection) => void;
  onDocument: (selection: GovernedEvidenceSelection) => void;
}) {
  return <View style={styles.complianceBlock}>
    <View style={styles.caseSequence}>
      <Text style={styles.caseSequenceText}>GOVERNED ACTIVITY {index + 1} OF {total}</Text>
    </View>
    <View style={styles.complianceHeading}>
      <MaterialCommunityIcons name="certificate-outline" size={25} color={colours.green} />
      <View style={styles.flex}>
        <Text style={styles.taskTitle}>{complianceCase.activityCode} | {complianceCase.activityTitle}</Text>
        <Text style={styles.meta}>Case {complianceCase.caseNumber || complianceCase.caseId} | Evidence policy {complianceCase.evidencePolicyVersionId || 'not assigned'}</Text>
        <Text style={styles.meta}>Case {readable(complianceCase.status || 'not started')} | Evidence {readable(complianceCase.evidenceStatus || 'not started')}</Text>
      </View>
    </View>
    {complianceCase.requirements.length ? complianceCase.requirements.map((requirement) => {
      const selection = { complianceCase, requirement };
      const atMaximum = maximumReached(requirement);
      const captureModes = requirement.captureModes || [];
      const compatibilityBlockers = requirement.compatibility?.blockers || [
        'This requirement was saved by an older field contract. Sync the job before capturing evidence.',
      ];
      const maximumLabel = requirement.maximumCount > 0
        ? `Maximum ${requirement.maximumCount}`
        : 'No policy maximum';
      return (
        <View key={requirement.id} style={styles.requirement}>
          <View style={styles.requirementHeading}>
            <View style={styles.flex}>
              <Text style={styles.taskTitle}>{requirement.code} | {requirement.title}</Text>
              <Text style={styles.meta}>
                {readable(requirement.captureTiming || 'timing not specified')} | Accepted {requirement.acceptedCount || 0}/{requirement.minimumCount} | Submitted {requirement.submittedCount || 0} | {maximumLabel} | {readable(requirement.status || 'pending')}
              </Text>
            </View>
            {requirement.gpsRequired ? <View style={styles.gpsBadge}><Text style={styles.gpsBadgeText}>GPS required</Text></View> : null}
          </View>
          {requirement.description ? <Text style={styles.body}>{requirement.description}</Text> : null}
          <Text style={styles.meta}>
            {requirement.originalRequired ? 'Original file required. ' : ''}
            {requirement.metadataRequired ? 'Camera metadata required. ' : ''}
            {requirement.dateStampRequired ? 'Capture date and time required. ' : ''}
            {readable(requirement.evidenceType || 'evidence')} evidence. Compliance review remains required.
          </Text>
          {requirement.allowedContentTypes?.length
            ? <Text style={styles.meta}>Allowed file types: {requirement.allowedContentTypes.join(', ')}</Text>
            : <Text style={styles.meta}>Allowed file types: standard field JPEG, PNG, WebP or PDF as compatible with this evidence type.</Text>}
          {compatibilityBlockers.map((blocker) => (
            <Text key={blocker} style={styles.warningText}>{blocker}</Text>
          ))}
          {atMaximum
            ? <Text style={styles.warningText}>The policy maximum has been submitted. Wait for compliance review before adding another file.</Text>
            : null}
          {!compatibilityBlockers.length && !atMaximum && captureModes.length ? (
            <View style={styles.row}>
              {captureModes.includes('camera') ? (
                <FieldButton
                  variant="secondary"
                  loading={busy === evidenceBusyKey('photo', selection)}
                  style={styles.flex}
                  onPress={() => onPhoto(selection)}
                >
                  Take {requirement.code} photo
                </FieldButton>
              ) : null}
              {captureModes.includes('document') ? (
                <FieldButton
                  variant="secondary"
                  loading={busy === evidenceBusyKey('document', selection)}
                  style={styles.flex}
                  onPress={() => onDocument(selection)}
                >
                  Add {requirement.code} file
                </FieldButton>
              ) : null}
            </View>
          ) : null}
          {!compatibilityBlockers.length && captureModes.includes('camera') && (requirement.gpsRequired || requirement.metadataRequired)
            ? <Text style={styles.meta}>Use the requirement photo button so the app can capture the required location or camera metadata.</Text>
            : null}
        </View>
      );
    }) : <Text style={styles.body}>No governed evidence requirements have been assigned to this case. Do not treat general uploads as compliance evidence.</Text>}
  </View>;
}

function useJobQuestion(form: FieldForm, workOrderId: string, revising: boolean, fields: FieldForm['template']['fields']) {
  const { user } = useApp();
  const ownerKey = user?.localOwnerKey;
  const owner = useRef<LocalDataOwner | null>(null);
  const key = !revising && form.status === 'draft' && ownerKey
    ? 'job-form-step:' + JSON.stringify([workOrderId, form.id, form.templateKey, form.templateVersion]) : '';
  const [saved, setSaved] = useState<string | null>(key ? null : '');
  const [warning, setWarning] = useState('');
  const [chosen, setChosen] = useState<number | null>(null);
  useEffect(() => {
    if (!key) return;
    let active = true;
    async function restore() {
      const session = await getLocalDataOwner();
      if (session.key !== ownerKey) throw new Error('Business changed.');
      const value = await getSetting(key, session);
      if (active) { owner.current = session; setSaved(value); }
    }
    void restore().catch(() => {
      if (active) { setSaved(''); setWarning('Could not restore your last question. Check your answers in Sections.'); }
    });
    return () => { active = false; owner.current = null; };
  }, [key, ownerKey]);
  function select(index: number) {
    setChosen(index);
    if (!key || !owner.current || !fields[index]) return;
    const position = form.template.fields.findIndex(field => field.key === fields[index].key);
    if (position >= 0) void setSetting(key, String(position), owner.current)
      .catch(() => setWarning('Could not remember this question. Use Sections to find it next time.'));
  }
  const index = chosen ?? (key && saved !== null ? draftQuestionIndex(form, fields, saved) : 0);
  return { index, select, warning, loading: Boolean(key && saved === null) };
}

function JobFieldForm({ form, workOrderId, busy, onSave, onReturnToJob, revising = false, displayVersion = 1 }: { revising?: boolean; displayVersion?: number; form: FieldForm; workOrderId: string; busy: boolean; onReturnToJob: () => void; onSave: (form: FieldForm, answers: Record<string, string | boolean>, complete: boolean) => Promise<void> }) {
  const [answers, setAnswers] = useState<Record<string, string | boolean>>(form.answers || {});
  const [overview, setOverview] = useState(revising);
  const fields: FieldForm['template']['fields'] = visibleTradeFormFields(form.template, answers);
  const { index: questionIndex, select: setQuestionIndex, warning, loading } = useJobQuestion(form, workOrderId, revising, fields);
  const activeQuestionIndex = Math.min(questionIndex, Math.max(0, fields.length - 1));
  const leaving = useRef(false);
  const timing = useFormTimeTracking({ formKind: 'job_form', formId: form.id, workOrderId,
    pageKey: fields[activeQuestionIndex]?.key || 'form', pageTitle: fields[activeQuestionIndex]?.label || form.name,
    enabled: !loading && !revising && !overview && form.status !== 'complete' });
  const dirty = form.status !== 'complete' && JSON.stringify(answers) !== JSON.stringify(form.answers || {});
  async function leave() {
    if (busy || leaving.current) return;
    if (revising && dirty) {
      Alert.alert('Discard revision?', 'The issued report will stay unchanged.', [
        { text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: onReturnToJob },
      ]);
      return;
    }
    leaving.current = true;
    try { if (dirty) await onSave(form, answers, false); onReturnToJob(); }
    catch (error) { Alert.alert('Form not saved', error instanceof Error ? error.message : 'Try again before leaving this form.'); }
    finally { leaving.current = false; }
  }
  function backToSectionsOrJob() {
    if (!overview) { setOverview(true); return; }
    void leave();
  }
  function change(key: string, value: string | boolean) {
    timing.activity();
    setAnswers((current) => {
      const next = { ...current, [key]: value };
      const visible = new Set(visibleTradeFormFields(form.template, next).map((field: FieldForm['template']['fields'][number]) => field.key));
      return Object.fromEntries(Object.entries(next).filter(([fieldKey]) => visible.has(fieldKey)));
    });
  }
  function showMissingAnswer() {
    const clean = normalizeTradeFormAnswers(form.template, answers);
    const missing = fields.findIndex(field => field.required && !clean[field.key]);
    if (missing < 0) return false;
    setQuestionIndex(missing);
    setOverview(false);
    Alert.alert('Answer required', 'Complete “' + fields[missing].label + '” to finish this form.');
    return true;
  }
  function submitRevision() {
    if (busy || !dirty || showMissingAnswer()) return;
    void onSave(form, normalizeTradeFormAnswers(form.template, answers), true).catch(error => Alert.alert('Form not saved', error instanceof Error ? error.message : 'Try again.'));
  }
  usePreventRemove(true, () => backToSectionsOrJob());
  if (loading) return <Text style={styles.meta}>Opening your draft…</Text>;
  return <View style={styles.formBlock}>
    {warning ? <Text accessibilityLiveRegion="polite" style={styles.warningText}>{warning}</Text> : null}
    <WorkTimeStatus />
    <FieldButton variant="secondary" disabled={overview && busy} onPress={backToSectionsOrJob}>{overview ? revising ? 'Cancel revision' : form.status === 'complete' ? 'Back to job' : 'Save and return to job' : 'Sections'}</FieldButton>
    <View style={styles.formRow}>
      <MaterialCommunityIcons name={form.status === 'complete' ? 'check-decagram-outline' : 'clipboard-text-outline'} size={25} color={form.status === 'complete' ? colours.green : colours.muted} />
      <View style={styles.flex}><Text style={styles.taskTitle}>{form.name}</Text><Text style={styles.meta}>{form.jurisdiction} · V{displayVersion} · {form.status === 'complete' ? 'Complete' : revising ? 'Editing' : form.ready ? 'Ready to complete' : `${form.missing.length} required`}</Text></View>
    </View>
    {revising && (overview || activeQuestionIndex !== fields.length - 1) &&
      <FieldButton loading={busy} disabled={busy || !dirty} onPress={submitRevision}>Resubmit V{displayVersion}</FieldButton>}
    {overview ? <View style={styles.formBody}><Text style={styles.taskTitle}>Sections</Text>{fields.map((field, index) => <FieldButton key={field.key} variant="secondary" onPress={() => { setQuestionIndex(index); setOverview(false); }}>{field.label}</FieldButton>)}</View> : <View style={styles.formBody}><Text style={styles.meta}>Question {activeQuestionIndex + 1} of {fields.length}</Text>{activeQuestionIndex === 0 && form.template.guidance ? <Text style={styles.body}>{form.template.guidance}</Text> : null}{fields.slice(activeQuestionIndex, activeQuestionIndex + 1).map((field) => <View key={field.key} style={styles.formField}>
      <Text style={styles.inputLabel}>{field.label}{field.required ? ' *' : ''}</Text>
      {field.type === 'checkbox' ? <Pressable disabled={busy || form.status === 'complete'} accessibilityRole="checkbox" accessibilityState={{ checked: answers[field.key] === true }} onPress={() => change(field.key, answers[field.key] !== true)} style={[styles.checkbox, answers[field.key] === true && styles.checkboxSelected]}><MaterialCommunityIcons name={answers[field.key] === true ? 'checkbox-marked-circle' : 'checkbox-blank-circle-outline'} size={25} color={colours.green} /><Text style={styles.body}>{answers[field.key] === true ? 'Confirmed' : 'Tap to confirm'}</Text></Pressable>
        : field.type === 'select' ? <View style={styles.optionList}>{(field.options || []).map((option) => <Pressable key={option} disabled={busy || form.status === 'complete'} onPress={() => change(field.key, option)} style={[styles.option, answers[field.key] === option && styles.optionSelected]}><Text style={styles.optionText}>{option}</Text></Pressable>)}</View>
        : field.type === 'signature' ? <View style={styles.signatureBlocked}><MaterialCommunityIcons name="alert-circle-outline" size={20} color={colours.amber} /><Text style={[styles.body, styles.flex]}>This form cannot collect a signature on this phone. Save your answers and ask your office how to complete the signature.</Text></View>
        : field.type === 'date' ? <FieldDatePicker label={field.label} value={String(answers[field.key] || '')} disabled={busy || form.status === 'complete'} onChange={(value) => change(field.key, value)} /> : <TextInput editable={!busy && form.status !== 'complete'} style={[styles.input, field.type === 'textarea' && styles.notes]} multiline={field.type === 'textarea'} keyboardType={field.type === 'number' ? 'decimal-pad' : 'default'} value={String(answers[field.key] || '')} onChangeText={(value) => change(field.key, value)} maxLength={field.maxLength || 240} placeholder={field.type === 'number' ? 'Enter a number' : 'Enter technical job information'} />}
    </View>)}<View style={styles.formActions}><FieldButton variant="secondary" style={styles.flex} disabled={busy || activeQuestionIndex === 0} onPress={() => setQuestionIndex(activeQuestionIndex - 1)}>Previous</FieldButton><FieldButton loading={busy} style={styles.flex} disabled={busy || !fields.length || ((form.status === 'complete' || (revising && !dirty)) && activeQuestionIndex === fields.length - 1)} onPress={() => void (async () => {
      if (revising && activeQuestionIndex === fields.length - 1) return submitRevision();
      const field = fields[activeQuestionIndex];
      if (form.status !== 'complete') {
        const clean = normalizeTradeFormAnswers(form.template, answers);
        if (field?.required && (clean[field.key] === undefined || clean[field.key] === '' || (field.type === 'checkbox' && clean[field.key] !== true))) return Alert.alert('Answer required', 'Complete this question before continuing.');
        const complete = activeQuestionIndex === fields.length - 1;
        if (complete && showMissingAnswer()) return;
        await onSave(form, answers, complete);
        if (complete && !revising) { timing.markCompleted(); return; }
      }
      setQuestionIndex(Math.min(fields.length - 1, activeQuestionIndex + 1));
    })().catch((error) => Alert.alert('Form not saved', error instanceof Error ? error.message : 'Try again.'))}>{activeQuestionIndex === fields.length - 1 ? form.status === 'complete' ? 'Complete' : revising ? `Resubmit V${displayVersion}` : 'Complete form' : 'Next'}</FieldButton></View></View>}
  </View>;
}

const styles = StyleSheet.create({
  hero: { gap: spacing.xs },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  guide: { backgroundColor: colours.mint, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  jobNumber: { backgroundColor: colours.forest, borderRadius: 7, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  jobNumberText: { color: colours.white, fontSize: 12, fontWeight: '800' },
  stage: { backgroundColor: colours.mint, borderRadius: 999, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  stageText: { color: colours.ink, fontSize: 12, fontWeight: '700' },
  signatureBlocked: { alignItems: 'center', backgroundColor: colours.amberSoft, borderColor: colours.amber, borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: spacing.sm, padding: spacing.sm },
  syntheticBadge: { backgroundColor: '#fff0bf', borderRadius: 999, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  syntheticBadgeText: { color: '#674b00', fontSize: 11, fontWeight: '900' },
  title: { color: colours.ink, fontSize: 23, lineHeight: 29, fontWeight: '800' },
  body: { color: colours.muted, lineHeight: 21 },
  privacy: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colours.surface, borderWidth: 1, borderColor: colours.line },
  protected: { backgroundColor: colours.mint, borderColor: colours.mintStrong },
  flex: { flex: 1 },
  card: { backgroundColor: colours.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colours.line, gap: spacing.sm },
  cardTitle: { color: colours.ink, fontSize: 19, fontWeight: '800' },
  cardHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: colours.green, fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  progress: { color: colours.green, fontSize: 18, fontWeight: '800' },
  primaryAction: { minHeight: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colours.green, borderRadius: radius.md },
  primaryActionText: { color: colours.white, fontSize: 18, fontWeight: '800' },
  contactAction: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colours.green, borderRadius: radius.sm },
  contactActionText: { color: colours.green, fontWeight: '800' },
  pressed: { opacity: 0.7 },
  task: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: 1, borderTopColor: colours.line, paddingVertical: spacing.sm },
  todayItem: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: 1, borderTopColor: colours.line, paddingVertical: spacing.sm },
  taskTitle: { color: colours.ink, fontSize: 16, fontWeight: '600' },
  taskDone: { color: colours.muted, textDecorationLine: 'line-through' },
  formRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: 1, borderTopColor: colours.line, paddingVertical: spacing.sm },
  formBlock: { borderTopWidth: 1, borderTopColor: colours.line },
  formBody: { backgroundColor: colours.surface, borderRadius: radius.sm, gap: spacing.sm, padding: spacing.md },
  formField: { gap: 6 },
  checkbox: { alignItems: 'center', borderColor: colours.line, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.sm },
  checkboxSelected: { backgroundColor: colours.mint, borderColor: colours.green },
  optionList: { gap: 7 },
  option: { borderColor: colours.line, borderRadius: radius.sm, borderWidth: 1, minHeight: 46, justifyContent: 'center', paddingHorizontal: spacing.md },
  optionSelected: { backgroundColor: colours.mint, borderColor: colours.green },
  optionText: { color: colours.ink, fontWeight: '700' },
  formActions: { flexDirection: 'row', gap: spacing.sm, paddingTop: spacing.xs },
  complianceBlock: { backgroundColor: colours.mint, borderColor: colours.mintStrong, borderRadius: radius.md, borderWidth: 1, gap: spacing.sm, padding: spacing.md },
  workPackBlock: { borderRadius: radius.md, borderWidth: 1, gap: spacing.sm, padding: spacing.md },
  workPackLinked: { backgroundColor: colours.mint, borderColor: colours.mintStrong },
  workPackSetup: { backgroundColor: '#fff8e7', borderColor: colours.amber },
  workPackReady: { color: colours.green, fontSize: 13, fontWeight: '800' },
  setupRequired: { color: '#674b00', fontSize: 12, fontWeight: '900', letterSpacing: 0.7 },
  complianceHeading: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  caseSequence: { alignSelf: 'flex-start', backgroundColor: colours.forest, borderRadius: 999, paddingHorizontal: spacing.sm, paddingVertical: 5 },
  caseSequenceText: { color: colours.white, fontSize: 10, fontWeight: '900', letterSpacing: 0.7 },
  multiCaseNotice: { backgroundColor: '#fff8e7', borderColor: colours.amber, borderRadius: radius.sm, borderWidth: 1, color: colours.ink, fontSize: 13, fontWeight: '700', lineHeight: 19, padding: spacing.sm },
  requirement: { backgroundColor: colours.surface, borderColor: colours.line, borderRadius: radius.sm, borderWidth: 1, gap: spacing.xs, padding: spacing.md },
  requirementHeading: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.sm },
  gpsBadge: { backgroundColor: colours.forest, borderRadius: 999, paddingHorizontal: spacing.sm, paddingVertical: 5 },
  gpsBadgeText: { color: colours.white, fontSize: 11, fontWeight: '800' },
  meta: { color: colours.muted, fontSize: 12, lineHeight: 17 },
  warningText: { color: colours.red, fontSize: 12, fontWeight: '700', lineHeight: 17 },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  inputLabel: { color: colours.ink, fontWeight: '700', marginTop: spacing.xs },
  input: { minHeight: 50, borderWidth: 1, borderColor: colours.line, borderRadius: radius.sm, paddingHorizontal: spacing.md, fontSize: 16, color: colours.ink, backgroundColor: colours.surfaceRaised },
  notes: { minHeight: 90, textAlignVertical: 'top', paddingTop: spacing.md },
  syncLine: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.sm, padding: spacing.md },
  empty: { alignItems: 'center', padding: spacing.xl, gap: spacing.sm },
});
