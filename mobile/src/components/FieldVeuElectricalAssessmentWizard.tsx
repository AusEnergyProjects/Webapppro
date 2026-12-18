import { useBusinessApi } from '@/lib/use-business-api';
import { ApiError, downloadElectricalAssessmentFile, downloadSafetyCheckFile } from '@/lib/api';
import { useApp } from '@/providers/app-provider';
import { activitySignatureStrokesAreValid } from '@/lib/activity-form-completion';
import { prepareSafetyCheckPhoto } from '@/lib/safety-check-photo';
import type { FieldWorkPackSignatureDraft, FieldWorkPackSignerRole } from '@/lib/types';
import type { PiesaPresentation } from '../../../src/lib/veu-electrical-assessment';
import type { SafetyCheckPresentation } from '../../../src/lib/job-safety-check';
import type { ActivityAnswers, ActivityDeclaration } from '../../../src/lib/trade-activity-form-types';
import { activityOptionLabel, activityRepeatCount, activityRepeatItemLabel, boundActivityDeclaration,
  expandedActivityFields, fieldConditionMet, mergeActivityAnswers, removeLastActivityRepeat, type ExpandedActivityField } from '../../../src/lib/trade-activity-form-flow';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import { KeyboardAwareScrollView } from './keyboard-aware-scroll-view';
import { FieldButton } from './field-button';
import { FieldDatePicker } from './field-date-picker';
import { FieldSelect } from './field-select';
import { SignatureCapture } from './SignatureCapture';
import { colours, radius, spacing } from '@/lib/theme';

type OfficialAssessmentPresentation = PiesaPresentation | SafetyCheckPresentation;
type Result = { record: OfficialAssessmentPresentation; canManage?: boolean };
type WizardProps = {
  workOrderId: string; recordId: string; online: boolean; onReturnToJob: () => void; onChanged: () => Promise<void>;
};
type PendingEvidence = { fieldKey: string; uri: string; name: string };
const sameAnswers = (left: ActivityAnswers, right: ActivityAnswers) => JSON.stringify(Object.entries(left).sort()) === JSON.stringify(Object.entries(right).sort());
const freshSignature = (declaration: ActivityDeclaration, signerName: string): FieldWorkPackSignatureDraft => ({
  signerRoleKey: declaration.key, signerName, signerCapacity: declaration.title, identity: {}, strokes: [], capturedAt: '',
});

/** The official schema and completion rules are owned by the assessment service. */
export function FieldVeuElectricalAssessmentWizard(props: WizardProps) {
  return <FieldOfficialAssessmentWizard {...props} service="piesa" />;
}

export function FieldOfficialAssessmentWizard({ workOrderId, recordId, online, onReturnToJob, onChanged, service, onRevision, requireAttached }: WizardProps & {
  requireAttached?: boolean;
  service: 'piesa' | 'safety';
  onRevision?: (recordId: string) => void;
}) {
  const endpoint = service === 'piesa' ? '/api/trade-veu-electrical-assessments' : '/api/trade-safety-checks';
  const apiRequest = useBusinessApi(), { user } = useApp(), navigation = useNavigation();
  const [record, setRecord] = useState<OfficialAssessmentPresentation | null>(null), [answers, setAnswers] = useState<ActivityAnswers>({});
  const [canManage, setCanManage] = useState(false), [loadedFor, setLoadedFor] = useState(''), [page, setPage] = useState('');
  const loadKey = JSON.stringify([recordId, workOrderId, online]);
  const loading = online && loadedFor !== loadKey;
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [signatures, setSignatures] = useState<Record<string, FieldWorkPackSignatureDraft>>({});
  const [signatureDrawing, setSignatureDrawing] = useState(false);
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<PendingEvidence | null>(null);
  const current = useRef({ record, answers, busy: '', alive: true });
  const signatureDrawingChanged = useCallback((drawing: boolean) => { if (current.current.alive) setSignatureDrawing(drawing); }, []);
  const signatureDraftChanged = useCallback((draft: FieldWorkPackSignatureDraft) => setSignatures(previous => ({ ...previous, [draft.signerRoleKey]: draft })), []);
  const offeredPrefills = useRef(new Set<string>());
  const scroll = useRef<ScrollView>(null);
  const mutation = useRef({ identity: '', requestId: '' });
  const dirty = Boolean(record && !sameAnswers(record.answers, answers));
  const ink = Object.values(signatures).some(signature => signature.strokes.length > 0);
  const writable = online && canManage && record?.status === 'draft';
  const answersWritable = writable && (service === 'piesa' || !record?.signatures.length);

  function confirmLeave(leave: () => void) {
    if (current.current.busy) { Alert.alert('Please wait', 'Wait for the assessment request to finish.'); return; }
    const unsavedAnswers = current.current.record && !sameAnswers(current.current.record.answers, current.current.answers);
    if (unsavedAnswers || ink || pending) Alert.alert('Unsaved assessment', 'Continue the assessment to save your answers, signature or evidence. Discard only if you do not need these unsaved changes.', [
      { text: 'Keep working', style: 'cancel' }, { text: 'Discard unsaved changes', style: 'destructive', onPress: () => {
        if (pending) { const file = new File(pending.uri); if (file.exists) file.delete(); }
        leave();
      } },
    ]);
    else leave();
  }
  usePreventRemove(Boolean(busy || dirty || ink || pending), ({ data }) => confirmLeave(() => navigation.dispatch(data.action)));
  const adopt = useCallback((next: OfficialAssessmentPresentation, saved = false, includePrefills = false) => {
    if (!next || next.id !== recordId || next.workOrderId !== workOrderId || !['draft', 'complete'].includes(next.status)
      || (service === 'safety' ? !('kind' in next) || !['electrical', 'electrical_visual', 'gas'].includes(next.kind) : 'kind' in next)
      || !Number.isSafeInteger(next.revision) || !Array.isArray(next.form?.fields) || !Array.isArray(next.form.declarations)
      || !next.answers || typeof next.answers !== 'object' || Array.isArray(next.answers) || !next.signerFields
      || !Array.isArray(next.evidence) || !Array.isArray(next.signatures) || !Array.isArray(next.missing)
      || typeof next.ready !== 'boolean' || !next.signingScopes?.before || !next.signingScopes.after
      || typeof next.reportUrl !== 'string' || !Array.isArray(next.delivery)
      || next.jobProgress !== undefined && (!next.jobProgress || typeof next.jobProgress.changed !== 'boolean' || typeof next.jobProgress.stage !== 'string'
        || next.jobProgress.revision !== undefined && !Number.isSafeInteger(next.jobProgress.revision)
        || next.jobProgress.pending !== undefined && typeof next.jobProgress.pending !== 'boolean'
        || !Array.isArray(next.jobProgress.blockers) || next.jobProgress.blockers.some(item => !item || typeof item.key !== 'string' || typeof item.label !== 'string' || typeof item.target !== 'string'))
      || !('kind' in next) && next.prefillAnswers !== undefined && (!next.prefillAnswers || typeof next.prefillAnswers !== 'object' || Array.isArray(next.prefillAnswers))
      || !('kind' in next) && next.businessContactSuggestion !== undefined && (!next.businessContactSuggestion || typeof next.businessContactSuggestion.name !== 'string' || typeof next.businessContactSuggestion.phone !== 'string')) throw new Error('This assessment does not match the selected job.');
    const previous = current.current.record;
    const completedElsewhere = next.status === 'complete' && previous?.status === 'draft' && !saved && !sameAnswers(previous.answers, current.current.answers);
    const merge = previous && !saved && next.status === 'draft' ? mergeActivityAnswers(previous.answers, current.current.answers, next.answers) : { merged: next.answers, conflicts: [] };
    if (!saved && includePrefills && next.status === 'draft' && !('kind' in next)) {
      merge.merged = { ...merge.merged };
      for (const [key, value] of Object.entries(next.prefillAnswers || {})) {
        // A deliberately cleared suggestion must stay cleared on refresh.
        if (!offeredPrefills.current.has(key) && (merge.merged[key] === undefined || merge.merged[key] === '')) merge.merged[key] = value;
        offeredPrefills.current.add(key);
      }
    }
    current.current.record = next; current.current.answers = merge.merged;
    setRecord(next); setAnswers(merge.merged);
    setSignatures(existing => Object.fromEntries(Object.entries(existing).filter(([key]) => {
      const declaration = next.form.declarations.find(item => item.key === key);
      return declaration && previous?.signingScopes[declaration.phase] === next.signingScopes[declaration.phase]
        && !next.signatures.some(signature => signature.declarationKey === key);
    })));
    if (previous?.signingScopes.before !== next.signingScopes.before || previous?.signingScopes.after !== next.signingScopes.after) setAccepted({});
    if (merge.conflicts.length) setError('These answers also changed elsewhere. Your unsaved answers are retained; review them before saving.');
    if (completedElsewhere) setNotice('This assessment was completed elsewhere. The official completed answers are shown; your unsaved changes were not applied.');
    setPage(previousPage => next.status === 'complete' ? 'review' : previousPage || next.form.fields[0]?.section || 'review');
  }, [recordId, workOrderId, service]);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!online) throw new Error('Connect to load and complete this assessment.');
    const view = service === 'safety' && requireAttached ? '&view=attached' : '';
    const result = await apiRequest<Result>(`${endpoint}?recordId=${encodeURIComponent(recordId)}${view}`, { signal });
    if (signal?.aborted || !current.current.alive) return;
    adopt(result.record, false, result.canManage === true); setCanManage(result.canManage === true);
  }, [online, apiRequest, recordId, adopt, endpoint, service, requireAttached]);
  useEffect(() => {
    const state = current.current; state.alive = true;
    const controller = new AbortController();
    void refresh(controller.signal).catch(caught => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'The assessment could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedFor(loadKey); });
    return () => { state.alive = false; controller.abort(); };
  }, [refresh, loadKey]);

  async function perform(label: string, task: () => Promise<void>) {
    if (current.current.busy || !current.current.alive) return;
    current.current.busy = label; setBusy(label); setError(''); setNotice('');
    try { await task(); }
    catch (caught) { if (current.current.alive) setError(caught instanceof ApiError && caught.code === 'NETWORK_TIMEOUT'
      ? 'The service did not confirm this request. Your unsaved work stays here. Refresh the saved assessment before trying again.'
      : caught instanceof Error ? caught.message : 'The assessment request failed. Refresh its saved state before trying again.'); }
    finally { current.current.busy = ''; if (current.current.alive) setBusy(''); }
  }
  async function editCompleted() {
    const source = current.current.record;
    if (!online || !canManage || !onRevision || !source || !('kind' in source) || source.status !== 'complete') return;
    const { record: draft } = await apiRequest<Result>(endpoint, { method: 'POST',
      body: JSON.stringify({ action: 'revise', recordId: source.id, baseRevision: source.revision }) });
    if (!current.current.alive) return;
    if (!draft?.id || draft.id === source.id || draft.workOrderId !== workOrderId || draft.status !== 'draft'
      || !('kind' in draft) || draft.kind !== source.kind || draft.amendment?.sourceId !== source.id
      || draft.amendment.number !== (source.amendment?.number ?? 0) + 1) {
      throw new Error('Could not confirm the new version. Open Forms and choose the latest check.');
    }
    onRevision(draft.id);
  }

  async function mutate(action: string, payload: object, method = 'POST') {
    const previous = current.current.record;
    if (!online || !canManage || !previous || previous.status !== 'draft' && !['retry_delivery', 'recover_progress'].includes(action)) throw new Error('Connect with assessment access to save this form.');
    if (action === 'recover_progress' && previous.status !== 'complete') throw new Error('Complete and retain the assessment PDF before updating job progress.');
    if (service === 'safety' && previous.signatures.length && action === 'save') throw new Error('Signed answers are locked. The saved signature and answers remain unchanged.');
    const body = { ...payload, recordId: previous.id, ...(service === 'piesa' && action === 'retry_delivery' ? {} : { baseRevision: previous.revision }) };
    const identity = JSON.stringify({ method, body });
    if (mutation.current.identity !== identity) mutation.current = { identity, requestId: Crypto.randomUUID() };
    const result = await apiRequest<Result>(endpoint, { method, body: JSON.stringify({ ...body, requestId: mutation.current.requestId }) }, undefined, ['complete', 'retry_delivery', 'recover_progress'].includes(action) ? { operation: 'report' } : {});
    if (!current.current.alive) return;
    if (['save', 'sign', 'attest_initial'].includes(action) && (!result.record || result.record.revision <= previous.revision)) {
      throw new Error('Saving was not confirmed. Your unsaved work remains here. Refresh the saved assessment before trying again.');
    }
    if (action === 'remove_evidence' && (!('evidenceId' in payload) || !result.record
      || result.record.revision <= previous.revision || result.record.evidence.some(file => file.id === payload.evidenceId))) {
      throw new Error('Could not confirm removal. Refresh this check before signing.');
    }
    if (action === 'sign' && (!('declarationKey' in payload) || !('scopeSha256' in payload) || !('signerName' in payload)
      || !result.record.signatures.some(signature => signature.declarationKey === payload.declarationKey
        && signature.scopeSha256 === payload.scopeSha256 && signature.signerName === payload.signerName))) {
      throw new Error('The signature was not confirmed. Its unsaved ink remains here. Refresh the saved assessment before retrying.');
    }
    if (action === 'attest_initial' && ('kind' in result.record || !('scopeSha256' in payload)
      || result.record.initialAttestation?.scopeSha256 !== result.record.signingScopes.before || result.record.answers.initial_correct !== true)) {
      throw new Error('The initial declaration was not confirmed. Refresh the saved assessment before retrying.');
    }
    if (action === 'complete' && (result.record?.status !== 'complete' || !result.record.reportUrl)) throw new Error('Completion was not confirmed. Refresh the saved assessment before trying again.');
    if (action === 'recover_progress' && (result.record?.status !== 'complete' || result.record.revision !== previous.revision
      || !result.record.reportUrl || result.record.reportUrl !== previous.reportUrl || !result.record.jobProgress)) throw new Error('Job progress was not confirmed. The completed assessment and PDF remain saved. Refresh before trying again.');
    adopt(result.record, true); setNotice(action === 'complete' ? 'Assessment completed. Its PDF is saved with this job.'
      : action === 'recover_progress' ? 'Job progress checked. The completed assessment and PDF remain saved.' : 'Saved.');
  }
  async function save() {
    const previous = current.current.record;
    if (!previous || sameAnswers(previous.answers, current.current.answers)) return;
    await mutate('save', { answers: current.current.answers }, 'PATCH');
  }
  function showPage(next: string) {
    setPage(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  async function moveTo(next: string) {
    if (!record) return;
    const destination = pages.indexOf(next), previous = pages.indexOf(page);
    if (destination < 0 || destination === previous) return;
    if (writable) {
      await save();
      if (!current.current.alive) return;
      const saved = current.current.record;
      if (!saved || saved.status !== 'draft') return;
      if (destination > previous) {
        const savedFields = expandedActivityFields(saved.form, saved.answers);
        const missing = saved.missing.find(item => {
          if (item.kind === 'signature') return destination > pages.indexOf('signatures');
          const field = savedFields.find(candidate => candidate.key === item.key);
          return field ? pages.indexOf(field.section) < destination : destination >= pages.indexOf('signatures');
        });
        if (missing) {
          showPage(savedFields.find(field => field.key === missing.key)?.section || 'signatures');
          throw new Error(`Complete ${missing.label} before continuing. Your answers are saved.`);
        }
        if (pending) throw new Error('Upload the retained evidence before continuing. Your answers are saved.');
      }
    } else if (dirty) throw new Error('Reconnect with assessment access to save your answers before changing sections.');
    if (current.current.alive) showPage(next);
  }
  async function confirmInitial() {
    await save();
    const saved = current.current.record;
    if (!current.current.alive || !saved || saved.status !== 'draft' || 'kind' in saved) return;
    if (saved.answers.initial_correct === true && saved.initialAttestation?.scopeSha256 === saved.signingScopes.before) return;
    await mutate('attest_initial', { action: 'attest_initial', scopeSha256: saved.signingScopes.before, accepted: true });
  }
  function edit(key: string, value: string | number | boolean) {
    const next = { ...current.current.answers };
    if (value === '') delete next[key]; else next[key] = value;
    current.current.answers = next; setAnswers(next); setNotice('');
  }
  async function retainEvidence(field: ExpandedActivityField, uri: string, name: string) {
    const original = new File(uri);
    const maximumMb = service === 'piesa' ? 8 : field.type === 'photo' || /\.(jpe?g|png)$/i.test(name) ? 2 : 6;
    if (!original.exists || original.size < 5 || original.size > maximumMb * 1024 * 1024) throw new Error(`Choose an evidence file under ${maximumMb} MB.`);
    if (service === 'safety' && record && (record.evidence.length >= 24 || record.evidence.reduce((sum, item) => sum + item.size, 0) + original.size > 12 * 1024 * 1024)) throw new Error('Keep evidence within 24 files and 12 MB in total so it can be attached to the email.');
    const kept = new File(Paths.document, `${service}-${Crypto.randomUUID()}-${name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100)}`);
    try {
      await original.copy(kept);
      if (!kept.exists || kept.size !== original.size) throw new Error('The file could not be copied completely. Choose it again.');
    } catch (error) {
      if (kept.exists) kept.delete();
      throw error;
    }
    if (!current.current.alive) { kept.delete(); return; }
    const item = { fieldKey: field.key, uri: kept.uri, name };
    setPending(item); await upload(item);
  }
  async function retainPhoto(field: ExpandedActivityField, uri: string, name: string) {
    if (service === 'piesa') return retainEvidence(field, uri, name);
    const prepared = await prepareSafetyCheckPhoto(uri);
    try {
      if (!current.current.alive) return;
      await retainEvidence(field, prepared.uri, name.replace(/\.[^.]*$/, '') + '.jpg');
    } finally { if (prepared.exists) prepared.delete(); }
  }
  async function capture(field: ExpandedActivityField, source: 'camera' | 'library' | 'files') {
    await save();
    if (source === 'camera') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) throw new Error('Allow camera access in your phone settings to take evidence photos.');
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false, exif: true, cameraType: ImagePicker.CameraType.back });
      if (!result.canceled && result.assets[0]) await retainPhoto(field, result.assets[0].uri, result.assets[0].fileName || 'Assessment-photo.jpg');
    } else if (source === 'library' && service === 'safety' && field.type === 'photo') {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, allowsMultipleSelection: false, quality: 1, exif: true });
      if (!result.canceled && result.assets[0]) await retainPhoto(field, result.assets[0].uri, result.assets[0].fileName || 'Assessment-photo.jpg');
    } else {
      const type = field.type === 'photo'
        ? service === 'safety' ? ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'] : ['image/jpeg', 'image/png']
        : service === 'safety' ? ['application/pdf'] : ['application/pdf', 'image/jpeg', 'image/png'];
      const result = await DocumentPicker.getDocumentAsync({ type, copyToCacheDirectory: true, multiple: false });
      if (!result.canceled && result.assets[0]) {
        const file = result.assets[0];
        if (field.type === 'photo' || file.mimeType?.startsWith('image/') || /\.(jpe?g|png|heic|heif)$/i.test(file.name)) await retainPhoto(field, file.uri, file.name);
        else await retainEvidence(field, file.uri, file.name);
      }
    }
  }
  async function upload(item: PendingEvidence) {
    const previous = current.current.record;
    if (!online || !canManage || !previous || previous.status !== 'draft' || service === 'safety' && previous.signatures.length) throw new Error('Reconnect with unsigned form access to upload this retained evidence.');
    const file = new File(item.uri);
    if (!file.exists) throw new Error('This retained file is unavailable. Take or choose it again.');
    const digest = new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, await file.bytes()));
    const sha256 = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
    const identity = JSON.stringify({ operation: 'upload', recordId: previous.id, revision: previous.revision, fieldKey: item.fieldKey, uri: item.uri });
    if (mutation.current.identity !== identity) mutation.current = { identity, requestId: Crypto.randomUUID() };
    const body = new FormData(); body.append('action', 'upload'); body.append('recordId', previous.id);
    body.append('baseRevision', String(previous.revision)); body.append('fieldKey', item.fieldKey); body.append('requestId', mutation.current.requestId); body.append('file', file);
    const result = await apiRequest<Result>(endpoint, { method: 'POST', body });
    if (!current.current.alive) return;
    if (!result.record || result.record.revision <= previous.revision || !result.record.evidence.some(evidence => evidence.fieldKey === item.fieldKey
      && evidence.sha256 === sha256 && evidence.size === file.size && !previous.evidence.some(saved => saved.id === evidence.id))) {
      throw new Error('The photo or document upload was not confirmed. Its retained copy stays on your phone. Refresh the saved assessment before retrying.');
    }
    adopt(result.record, true); setPending(null); file.delete(); setNotice('Evidence saved.');
  }
  async function saveFile(view: 'pdf' | 'evidence', evidenceId = '') {
    const value = current.current.record, ownerKey = user?.localOwnerKey;
    if (!value || !ownerKey) throw new Error('Reopen this job with your current business access.');
    const downloaded = await (service === 'piesa' ? downloadElectricalAssessmentFile : downloadSafetyCheckFile)(value.id, view, ownerKey, evidenceId);
    if (!current.current.alive) return;
    const extension = downloaded.contentType === 'application/pdf' ? 'pdf' : downloaded.contentType === 'image/png' ? 'png' : 'jpg';
    let directory: Directory;
    try { directory = await Directory.pickDirectoryAsync(); }
    catch (caught) {
      if (caught instanceof Error && /cancelled|canceled/i.test(caught.message)) return;
      throw caught;
    }
    if (!current.current.alive) return;
    const file = directory.createFile(`${value.recordNumber}-${evidenceId || value.revision}-${Crypto.randomUUID()}.${extension}`, downloaded.contentType);
    try {
      file.write(downloaded.bytes);
      if (!file.exists || file.size !== downloaded.bytes.byteLength) throw new Error('The document was not saved completely. Choose a folder with write access and try again.');
    } catch (caught) { if (file.exists) file.delete(); throw caught; }
    setNotice(`Saved ${file.name} in the folder you selected.`);
  }

  function removeEvidence(id: string, fileName: string) {
    if (!answersWritable || service !== 'safety' || pending || busy) return;
    Alert.alert('Remove evidence?', `Remove ${fileName} from this draft? Saved reports stay unchanged.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void perform('remove', async () => {
        await save();
        const saved = current.current.record;
        if (!current.current.alive || !saved || saved.signatures.length || !saved.evidence.some(file => file.id === id)) return;
        await mutate('remove_evidence', { action: 'remove_evidence', evidenceId: id });
      }) },
    ]);
  }

  const amendment = record && 'kind' in record ? record.amendment : undefined;
  const version = 1 + (amendment?.number ?? 0);
  const fields = record ? expandedActivityFields(record.form, answers) : [];
  const inspectionDate = amendment && fields.find(field => field.key === 'inspection_date' && field.type === 'date');
  const sections = record ? [...new Set((service === 'safety' ? fields : record.form.fields).map(field => field.section))] : [];
  const pages = [...sections, 'signatures', 'review'];
  const sectionFields = fields.filter(field => field.section === page);
  const [guidance, setGuidance] = useState(false);
  const declarations = record?.form.declarations.filter(item => fieldConditionMet(item.condition, answers, record.form)) || [];
  const disabled = !writable || Boolean(busy), fieldsDisabled = !answersWritable || Boolean(busy);
  const signatureReady = !dirty && !pending && !record?.missing.some(item => item.kind !== 'signature');
  function renderField(field: ExpandedActivityField) {
    const label = `${field.label}${field.required ? ' *' : ''}${field.repeatGroup ? ` · ${activityRepeatItemLabel(field.repeatGroup)} ${field.repeatIndex + 1}` : ''}`;
    const evidence = record?.evidence.filter(item => item.fieldKey === field.key) || [];
    return <View key={field.key} style={styles.question}>
      {!['boolean', 'select', 'date'].includes(field.type) || service === 'piesa' && field.key === 'initial_correct' ? <Text style={styles.label}>{label}</Text> : null}{field.help && (service === 'piesa' || guidance || field.type !== 'select' || field.requiredValue !== undefined) ? <Text style={styles.help}>{field.help}</Text> : null}
      {service === 'piesa' && field.key === 'initial_correct' ? <>
        <Text style={styles.help}>{answers.initial_correct === true && !dirty ? 'Initial assessment declaration confirmed.' : 'Review the initial assessment, then confirm this declaration. Your answers save automatically.'}</Text>
        <FieldButton disabled={disabled || Boolean(pending) || answers.initial_correct === true && !dirty} onPress={() => void perform('attest', confirmInitial)}>Confirm initial assessment declaration</FieldButton>
      </> : field.type === 'boolean' || field.type === 'select' ? <FieldSelect label={label} inline={service === 'safety'} value={field.type === 'boolean' ? answers[field.key] === true ? 'yes' : answers[field.key] === false ? 'no' : '' : String(answers[field.key] ?? '')} disabled={fieldsDisabled}
        options={field.type === 'boolean' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : field.options.map(option => ({ value: option, label: activityOptionLabel(option, field.optionLabels?.[option]) }))}
        onChange={value => edit(field.key, field.type === 'boolean' ? value === 'yes' : value)} />
        : field.type === 'date' ? <FieldDatePicker label={label} value={String(answers[field.key] || '')} disabled={fieldsDisabled} onChange={value => edit(field.key, value)} />
          : field.type === 'photo' || field.type === 'document' ? <>
            {field.type === 'photo' && evidence.length ? <Text style={styles.help}>Photo attached. Keep it or add more.</Text> : null}
            {field.type === 'photo' ? <FieldButton variant="secondary" disabled={fieldsDisabled || Boolean(pending)} onPress={() => void perform('camera', () => capture(field, 'camera'))}>{evidence.length ? 'Take another photo' : 'Take evidence photo'}</FieldButton> : null}
            <FieldButton variant="secondary" disabled={fieldsDisabled || Boolean(pending)} onPress={() => void perform('document', () => capture(field, service === 'safety' && field.type === 'photo' ? 'library' : 'files'))}>Choose {field.type === 'photo' ? 'evidence photo' : 'document'}</FieldButton>
            {service === 'safety' && field.type === 'photo' ? <FieldButton variant="secondary" disabled={fieldsDisabled || Boolean(pending)} onPress={() => void perform('document', () => capture(field, 'files'))}>Upload from Files</FieldButton> : null}
            {evidence.map(item => <View key={item.id}>
              <FieldButton variant="quiet" disabled={Boolean(busy) || !online} onPress={() => void perform('file', () => saveFile('evidence', item.id))}>Save evidence · {item.fileName}</FieldButton>
              {service === 'safety' && answersWritable ? <FieldButton variant="quiet" disabled={Boolean(busy || pending)}
                onPress={() => removeEvidence(item.id, item.fileName)}>Remove evidence</FieldButton> : null}
            </View>)}
          </> : <TextInput accessibilityLabel={field.label} value={String(answers[field.key] ?? '')} editable={!fieldsDisabled} multiline={field.multiline || field.key.includes('notes')} keyboardType={field.type === 'number' ? 'decimal-pad' : 'default'} style={styles.input}
            onChangeText={value => edit(field.key, field.type === 'number' && value !== '' && Number.isFinite(Number(value)) ? Number(value) : value)} />}
      {field.repeatGroup && field.repeatIndex === activityRepeatCount(record!.form, answers, field.repeatGroup) - 1 && fields.filter(item => item.repeatGroup === field.repeatGroup && item.repeatIndex === field.repeatIndex).at(-1)?.key === field.key ? <>
        <FieldButton variant="secondary" disabled={fieldsDisabled || activityRepeatCount(record!.form, answers, field.repeatGroup) >= 20} onPress={() => edit(`$repeat.${field.repeatGroup}`, activityRepeatCount(record!.form, answers, field.repeatGroup!) + 1)}>Add another {activityRepeatItemLabel(field.repeatGroup)}</FieldButton>
        {field.repeatIndex > 0 ? <FieldButton variant="quiet" disabled={fieldsDisabled || service === 'safety' &&
          fields.some(item => item.repeatGroup === field.repeatGroup && item.repeatIndex === field.repeatIndex &&
            record?.evidence.some(file => file.fieldKey === item.key))} onPress={() => {
          const next = removeLastActivityRepeat(record!.form, current.current.answers, field.repeatGroup!);
          current.current.answers = next; setAnswers(next); setNotice('');
        }}>Remove last {activityRepeatItemLabel(field.repeatGroup)}</FieldButton> : null}
      </> : null}
    </View>;
  }
  function renderDeclaration(declaration: ActivityDeclaration) {
    if (!record) return null;
    const saved = record.signatures.find(item => item.declarationKey === declaration.key);
    const fieldKey = record.signerFields[declaration.key], signerName = fieldKey ? String(answers[fieldKey] || '').trim() : '';
    const draft = signatures[declaration.key] || freshSignature(declaration, signerName);
    const role: FieldWorkPackSignerRole = { roleKey: declaration.key, label: declaration.title.replace(/\s+signature$/i, ''), capacity: declaration.title,
      identitySource: declaration.role === 'customer' ? 'customer_context' : 'manual_verified', minimumSignatures: 1, maximumSignatures: 1, identityRequirements: [] };
    return <View key={declaration.key} style={styles.question}><Text style={styles.title}>{declaration.title}</Text>
      {saved ? <Text style={styles.help}>Signed by {saved.signerName} · {new Date(saved.signedAt).toLocaleString('en-AU')}</Text> : <>
        <Text style={styles.label}>{signerName || 'Enter the signer’s name in the assessment first.'}</Text>
        <Text style={styles.help}>{boundActivityDeclaration(declaration, answers)}</Text>
        {!signatureReady ? <><Text style={styles.help}>Complete these required items before signing:</Text>
          {record.missing.filter(item => item.kind !== 'signature').map(item => <FieldButton key={`${item.kind}:${item.key}`} variant="quiet" disabled={Boolean(busy)} onPress={() => void perform('section', () => moveTo(fields.find(field => field.key === item.key)?.section || page))}>{item.label}</FieldButton>)}
        </> : !accepted[declaration.key] ? <Text style={styles.help}>Tick the declaration below to enable the signature box.</Text> : null}
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: accepted[declaration.key] || false }} disabled={disabled || !signatureReady} onPress={() => setAccepted(previous => ({ ...previous, [declaration.key]: !previous[declaration.key] }))}>
          <Text style={styles.label}>{accepted[declaration.key] ? '☑' : '☐'} I am the named signer and have read and agree to this declaration.</Text>
        </Pressable>
        <SignatureCapture signerRole={role} declaration={boundActivityDeclaration(declaration, answers)} showDeclaration={false} value={draft} disabled={disabled || !signatureReady || !accepted[declaration.key] || !signerName} onChange={signatureDraftChanged} onDrawingChange={signatureDrawingChanged} />
        <FieldButton disabled={disabled || !signatureReady || !accepted[declaration.key] || !signerName || !activitySignatureStrokesAreValid(draft.strokes)} onPress={() => void perform('sign', async () => {
          if (!activitySignatureStrokesAreValid(draft.strokes)) throw new Error('Draw your actual signature before saving.');
          await mutate('sign', { action: 'sign', declarationKey: declaration.key, signerName, accepted: true, scopeSha256: record.signingScopes[declaration.phase], strokes: draft.strokes.map(stroke => ({ points: stroke.points.map(point => ({ x: point.x, y: point.y })) })) });
        })}>Save {declaration.role === 'customer' ? 'owner' : 'kind' in record && record.kind === 'gas' ? 'gasfitter' : 'electrician'} signature</FieldButton>
      </>}
    </View>;
  }

  return <KeyboardAwareScrollView ref={scroll} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" scrollEnabled={!signatureDrawing || page !== 'signatures' || !writable || Boolean(busy)}>
    <FieldButton variant="secondary" disabled={Boolean(busy)} onPress={() => {
      if (dirty && writable && !ink && !pending) void perform('leave', async () => { await save(); if (current.current.alive) onReturnToJob(); });
      else confirmLeave(onReturnToJob);
    }}>Back to job</FieldButton>
    <Text style={styles.title}>{record?.form.title || (service === 'piesa' ? 'Pre-installation electrical safety assessment (Insulation)' : 'Official safety check')}</Text>
    {record ? <Text style={styles.help}>V{version} · {record.recordNumber} · {record.status === 'complete' ? 'Completed' : dirty ? 'Unsaved answers' : 'Saved'}</Text> : null}
    {!online ? <Text style={styles.error}>Connect to save answers, upload evidence, sign or complete this assessment. Unsaved answers stay here while this screen remains open.</Text> : null}
    {loading ? <Text style={styles.help}>Loading the official assessment...</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}{notice ? <Text accessibilityLiveRegion="polite" style={styles.success}>{notice}</Text> : null}
    {!loading && online ? <FieldButton variant="quiet" disabled={Boolean(busy)} onPress={() => void perform('refresh', () => refresh())}>Refresh saved assessment</FieldButton> : null}
    {record ? <>
      {!canManage && record.status === 'draft' ? <Text style={styles.help}>This assessment is view only for your current access.</Text> : null}
      {record.status === 'complete' ? <>
        {canManage && onRevision && 'kind' in record ? <>
          <FieldButton disabled={!!busy || !online || loading} loading={busy === 'revise'}
            onPress={() => void perform('revise', editCompleted)}>Edit V{version}</FieldButton>
          <Text style={styles.help}>Changes go into V{version + 1}. V{version} stays on file.</Text>
        </> : <Text style={styles.help}>This signed report is read only.</Text>}
      </> : <>
      {amendment && answersWritable ? <>
        <Text style={styles.help}>Editing V{version} from V{version - 1}. For a return visit, update the inspection date, findings and photos. Sign again before sending.</Text>
        {inspectionDate && inspectionDate.section !== page ? <FieldButton variant="secondary" disabled={Boolean(busy)}
          onPress={() => void perform('section', () => moveTo(inspectionDate.section))}>Change inspection date</FieldButton> : null}
      </> : null}
      <View style={styles.navigation}>
        <FieldButton style={styles.shortcut} disabled={Boolean(busy)} onPress={() => void perform('section', () => moveTo('signatures'))}>Sign off</FieldButton>
        <FieldButton style={styles.shortcut} variant="secondary" disabled={Boolean(busy)} onPress={() => void perform('section', () => moveTo('review'))}>Finish &amp; email PDF</FieldButton>
      </View>
      {!amendment ? <Text style={styles.help}>{service === 'piesa' ? 'Sign the declarations, then review and complete the PIESA to prepare and email its PDF. Any missing answers are shown before you can finish.' : 'Complete the checks, attach evidence and sign before sending the PDF.'}</Text> : null}
      </>}
      {service === 'safety' && record.signatures.length && record.status === 'draft' ? <Text style={styles.help}>Signed answers and evidence are locked. Save the remaining signatures and finish this check.</Text> : null}
      <FieldSelect label="Assessment section" value={page} disabled={Boolean(busy)} options={pages.map(section => ({ value: section, label: section === 'signatures' ? 'Sign off' : section === 'review' ? 'Review & finish' : section }))} onChange={next => void perform('section', () => moveTo(next))} />
      {sections.includes(page) ? <>{service === 'piesa' ? <Text style={styles.title}>{page}</Text> : <>
        <Text style={styles.help}>Step {pages.indexOf(page) + 1} of {pages.length}</Text>
        {sectionFields.some(field => field.help && field.type === 'select' && field.requiredValue === undefined)
          ? <FieldButton variant="quiet" onPress={() => setGuidance(value => !value)}>{guidance ? 'Hide guidance' : 'Show guidance'}</FieldButton> : null}
      </>}
        {!('kind' in record) && record.businessContactSuggestion && fields.some(field => field.section === page && field.key === 'initial_rec_name') ? <>
          <Text style={styles.help}>Your business contact is {record.businessContactSuggestion.name}{record.businessContactSuggestion.phone ? ` · ${record.businessContactSuggestion.phone}` : ''}. Use these details only if they are the Registered Electrical Contractor for this assessment. Check and enter the REC registration number yourself.</Text>
          <FieldButton variant="secondary" disabled={disabled || Boolean(answers.initial_rec_name && (answers.initial_rec_phone || !record.businessContactSuggestion.phone))} onPress={() => {
            const suggestion = record.businessContactSuggestion!;
            if (!current.current.answers.initial_rec_name) edit('initial_rec_name', suggestion.name);
            if (!current.current.answers.initial_rec_phone && suggestion.phone) edit('initial_rec_phone', suggestion.phone);
          }}>Use business contact details</FieldButton>
        </> : null}
        {sectionFields.map(renderField)}{!sectionFields.length ? <Text style={styles.help}>This section does not apply to the saved assessment choices.</Text> : null}</> : page === 'signatures' ? declarations.map(renderDeclaration) : <>
        <Text style={styles.title}>{record.status === 'complete' ? 'Completed assessment' : record.ready && !dirty ? 'Ready to complete' : 'Still required'}</Text>
        {record.missing.map(item => <FieldButton key={`${item.kind}:${item.key}`} variant="quiet" disabled={Boolean(busy)} onPress={() => void perform('section', () => moveTo(fields.find(field => field.key === item.key)?.section || 'signatures'))}>{item.label}</FieldButton>)}
        {record.status === 'draft' ? <FieldButton disabled={disabled || dirty || Boolean(pending) || !record.ready} onPress={() => void perform('complete', async () => {
          await mutate('complete', { action: 'complete' });
          if (current.current.record?.status === 'complete') { try { await onChanged(); } catch { setNotice('Assessment completed and PDF retained. Refresh the job to update its progress.'); } }
        })}>{busy === 'complete' ? 'Preparing PDF...' : amendment ? `Resubmit V${version} and email PDF` : 'Complete assessment and email PDF'}</FieldButton> : <>
          <View style={styles.question}>
            <Text style={styles.title}>Job progress</Text>
            <Text style={styles.help}>{record.jobProgress?.stage === 'completed' ? 'Job completed in TLink.'
              : record.jobProgress?.stage === 'cancelled' ? 'This job is cancelled. Its completed assessment and PDF remain saved.'
                : record.jobProgress?.pending ? 'Assessment and PDF saved. Job progress still needs updating.'
                  : record.jobProgress ? 'Assessment and PDF saved. The job still has items to finish.'
                    : 'Assessment and PDF saved. Check the job progress below or return to the job to see its current status.'}</Text>
            {record.jobProgress?.blockers.map(item => <Text key={item.key} style={styles.help}>{item.label}</Text>)}
            {canManage && !['completed', 'cancelled'].includes(record.jobProgress?.stage || '') ? <FieldButton variant="secondary" disabled={Boolean(busy) || !online} onPress={() => void perform('progress', async () => {
              await mutate('recover_progress', { action: 'recover_progress' });
              try { await onChanged(); } catch { setNotice('Job progress checked. Refresh the job to see its current status. The assessment and PDF remain saved.'); }
            })}>{busy === 'progress' ? 'Updating job progress...' : 'Update job progress'}</FieldButton> : null}
          </View>
          <FieldButton disabled={Boolean(busy) || !online} onPress={() => void perform('pdf', () => saveFile('pdf'))}>Save completed assessment PDF on phone</FieldButton>
          <Text style={styles.help}>The completed PDF is retained in this job&apos;s Files.</Text>
          {record.delivery.map(delivery => <View key={delivery.role} style={styles.question}><Text style={styles.label}>{delivery.role === 'customer' ? 'Customer copy' : 'Business copy'} · {delivery.status.replaceAll('_', ' ')}</Text><Text style={styles.help}>{delivery.message}</Text></View>)}
          {canManage && record.delivery.some(delivery => ['failed', 'blocked', 'queued'].includes(delivery.status)) ? <FieldButton variant="secondary" disabled={Boolean(busy) || !online} onPress={() => void perform('delivery', () => mutate('retry_delivery', { action: 'retry_delivery' }))}>Retry email delivery</FieldButton> : null}
        </>}
      </>}
      {pending ? <View style={styles.question}><Text style={styles.error}>This evidence is retained on your phone and still needs uploading: {pending.name}</Text><FieldButton disabled={disabled} onPress={() => void perform('upload', () => upload(pending))}>Retry evidence upload</FieldButton></View> : null}
      {record.status === 'draft' ? <Text style={styles.help}>{busy === 'next' || busy === 'back' || busy === 'section' ? 'Saving and checking this section...' : 'Answers save automatically when you use Next or Back.'}</Text> : null}
      <View style={styles.navigation}><FieldButton variant="secondary" disabled={Boolean(busy) || pages.indexOf(page) <= 0 || !online && dirty} onPress={() => void perform('back', () => moveTo(pages[Math.max(0, pages.indexOf(page) - 1)]))}>Back</FieldButton>
        <FieldButton variant="secondary" disabled={Boolean(busy) || pages.indexOf(page) >= pages.length - 1 || !online && dirty} onPress={() => void perform('next', () => moveTo(pages[Math.min(pages.length - 1, pages.indexOf(page) + 1)]))}>{page === 'signatures' ? 'Review & finish' : page === sections.at(-1) ? 'Continue to sign off' : 'Next'}</FieldButton></View>
    </> : null}
  </KeyboardAwareScrollView>;
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md }, title: { color: colours.ink, fontSize: 21, fontWeight: '800' },
  label: { color: colours.ink, fontWeight: '700', fontSize: 16 }, help: { color: colours.muted, lineHeight: 22 },
  question: { paddingVertical: spacing.md, gap: spacing.sm, borderTopColor: colours.line, borderTopWidth: 1 },
  input: { minHeight: 50, padding: spacing.md, color: colours.ink, backgroundColor: colours.surfaceRaised, borderColor: colours.line, borderWidth: 1, borderRadius: radius.sm },
  error: { color: colours.red, lineHeight: 22 }, success: { color: colours.green, lineHeight: 22 }, navigation: { flexDirection: 'row', gap: spacing.md }, shortcut: { flex: 1 },
});
