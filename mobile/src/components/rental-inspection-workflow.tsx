import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useFormTimeTracking, WorkTimeStatus } from '@/components/work-time-tracking';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { pendingRentalDocuments, retainRentalDocument, uploadRentalDocument, discardRentalDocument, type PendingRentalDocument } from '@/lib/rental-document-attachments';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from '@/components/keyboard-aware-scroll-view';
import { FieldButton } from '@/components/field-button';
import { FieldSelect } from '@/components/field-select';
import { FieldDatePicker } from '@/components/field-date-picker';
import { RentalPhotoPreview, type RentalPhotoPreviewTarget } from '@/components/rental-photo-preview';
import { assertLocalDataOwner, getLocalDataOwner, readRentalSetting, writeRentalSetting, type LocalDataOwner } from '@/lib/database';
import { observeLocation, observedTime } from '@/lib/evidence';
import { RENTAL_ADVERSE_OUTCOMES, newRentalItem,
  rentalObservationsComplete, rentalAccessLimitations, rentalCompletionTarget, rentalPendingCompletionBlockers,
  type RentalAssessmentItem, type RentalAssessmentResult,
  type RentalAssessmentModule, type RentalAssessmentSection } from '@/lib/rental-inspection';
import { colours, radius, spacing } from '@/lib/theme';
import type { FieldRentalInspectionSummary } from '@/lib/types';
import { rentalApplianceCapture, rentalApplianceChange, removeLastRentalAppliance, rentalQuotation, rentalAssessorFields, rentalFindingDescriptionLabel, rentalObservationBlockers, rentalSharedObservationResponse, rentalObservationNumberIsValid, rentalObservationFieldIsVisible } from '../../../src/lib/rental-quotation.mjs';
import { RENTAL_ASSESSMENT_TEMPLATE_VERSION } from '../../../src/lib/trade-rental-assessment.mjs';
import { RENTAL_ASSESSOR_TITLE, rentalAssessorMetadataField, rentalAssessorOutcomePatch, rentalWindowIsFixed,
  rentalAssessorCheckPresentation, rentalAssessorEvidenceRequirement, rentalAssessorSections,
  RENTAL_SHOWER_CHOICES, rentalShowerChoicePatch, rentalShowerChoiceValue } from '../../../src/lib/rental-assessor-workflow.mjs';
import { acknowledgeRentalSave, loadRentalResult, restoreRentalSaveForEditing, enqueueRentalSave, enqueueRentalFinish, enqueueRentalPhotoRemoval, resolveRentalPhotoRemoval, getRentalSaveState,
  processRentalSaveQueue, rememberRentalPhotoLocation, requestWhenRentalSynced, subscribeRentalSaves,
  type RentalSaveRecord, type RentalQueuedPhoto } from '@/lib/rental-save-queue';

type Props = { workOrderId: string; summary: FieldRentalInspectionSummary; online: boolean; onChanged: () => Promise<void>; onReturnToJob: () => void };
type Photo = RentalQueuedPhoto;
type Draft = { outcome: string; locationLabel: string; publicNotes: string; internalNotes: string;
  findingTitle: string; findingDescription: string; findingObservation?: string; scopeSummary: string;
  quantity: string; unitLabel: string; quotation: Record<string, string>;
  severity: string; immediateAction: string; notified: boolean; response: Record<string, unknown>; photos: Photo[] };
type Cursor = { sectionKey: string; checkIndex: number; instanceKey: string };
type Page = 'earlier' | 'categories' | 'answer' | 'details' | 'finding' | 'safety' | 'metadata' | 'review' | 'photo-removal';
type Cache = { drafts: Record<string, Draft>; answers: Record<string, Record<string, unknown>> };
const emptyCache: Cache = { drafts: {}, answers: {} };
const readable = (s: string) => s.replaceAll('_', ' ');
const draftPrefix = (module: RentalAssessmentModule) => [module.id, module.template.assessmentScope || 'legacy', module.template.templateVersion || 1].join(':') + ':';
const itemKey = (module: RentalAssessmentModule, cursor: Cursor) => draftPrefix(module) + [cursor.sectionKey, cursor.checkIndex, cursor.instanceKey].join(':');
function isDraft(value: unknown): value is Draft {
  if (!value || typeof value !== 'object') return false;
  return 'outcome' in value && typeof value.outcome === 'string' && 'photos' in value && Array.isArray(value.photos)
    && 'response' in value && typeof value.response === 'object' && 'findingDescription' in value && typeof value.findingDescription === 'string';
}
function initialDraft(item: RentalAssessmentItem, data: RentalAssessmentResult): Draft {
  const finding = data.findings?.find((f) => f.itemId === item.id);
  const description = finding?.description || item.publicNotes || '';
  const observation = findingChoices(item.outcome).includes(description) ? description : '';
  return { outcome: item.outcome, locationLabel: item.locationLabel, publicNotes: item.publicNotes, internalNotes: item.internalNotes,
    findingTitle: finding?.title || '', findingDescription: observation ? '' : description, ...(observation ? { findingObservation: observation } : {}),
    scopeSummary: finding?.scopeSummary || '', severity: finding?.severity || 'required',
    quantity: finding ? String(finding.quantityMilli / 1000) : '', unitLabel: finding?.unitLabel || 'each', quotation: rentalQuotation(finding?.details.quotation),
    immediateAction: String(finding?.details.immediateAction || ''), notified: finding?.details.responsiblePeopleNotified === true,
    response: item.response, photos: [] };
}
function draftContent(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify(value.map((entry) => draftContent(entry)));
  if (value && typeof value === 'object') return JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, draftContent(entry)]));
  return JSON.stringify(value) ?? '';
}
function sameSubmittedDraft(local: Draft, submitted: unknown) {
  if (!isDraft(submitted)) return false;
  // GPS and upload checkpoints may advance after Next. They are not edits to an answer.
  const content = (draft: Draft) => ({ ...draft, photos: draft.photos.map(({ uri, width, height, capture }) => ({ uri, width, height, capture })) });
  return draftContent(content(local)) === draftContent(content(submitted));
}
function sameQueuedDraft(local: Draft, save: RentalSaveRecord, data: RentalAssessmentResult) {
  if (save.sourceDraftSnapshot !== undefined) return sameSubmittedDraft(local, save.sourceDraftSnapshot);
  if (sameSubmittedDraft(local, save.draftSnapshot)) return true;
  if (save.body.action !== 'save_item') return false;
  // Older queue snapshots included inherited equipment details. Reproduce only
  // the existing sharing rule from saved observations, retaining any real edit.
  const instanceKey = String(save.body.instanceKey || '');
  const normalized = { ...local, locationLabel: instanceKey === 'property' ? 'Property' : local.locationLabel };
  const shared = rentalSharedObservationResponse({ target: { moduleId: save.module.id, checkKey: String(save.body.checkKey || ''),
    instanceKey, locationLabel: normalized.locationLabel }, candidates: data.items || [], currentResponse: local.response });
  return sameSubmittedDraft({ ...normalized, response: shared.response }, save.draftSnapshot);
}
function unfinishedDrafts(module: RentalAssessmentModule, data: RentalAssessmentResult, cache: Cache, saves: RentalSaveRecord[]) {
  return Object.entries(cache.drafts).filter(([key, local]) => {
    if (!key.startsWith(draftPrefix(module))) return false;
    if (saves.some((save) => save.draftKey === key && sameQueuedDraft(local, save, data))) return false;
    if (local.photos.length) return true;
    const [sectionKey, index, ...instance] = key.slice(draftPrefix(module).length).split(':');
    const group = module.template.sections.find((section) => section.key === sectionKey);
    const check = group?.checks[Number(index)];
    const saved = data.items?.find((item) => item.moduleId === module.id && item.sectionKey === sectionKey && item.checkKey === check?.key && item.instanceKey === instance.join(':'));
    if (!saved) return true;
    const baseline = initialDraft(saved, data);
    const values = (draft: Draft) => ({ outcome: draft.outcome, locationLabel: saved.instanceKey === 'property' ? 'Property' : draft.locationLabel.trim(),
      publicNotes: draft.publicNotes.trim(), internalNotes: draft.internalNotes.trim(), response: draft.response,
      ...(RENTAL_ADVERSE_OUTCOMES.has(draft.outcome) ? { findingTitle: draft.findingTitle.trim() || `${group?.title}: ${readable(draft.outcome)}`,
        findingDescription: findingDescription(draft), scopeSummary: draft.scopeSummary.trim(), severity: draft.severity,
        quotation: draft.quotation, immediateAction: draft.immediateAction.trim(), notified: draft.notified } : {}) });
    return draftContent(values(local)) !== draftContent(values(baseline));
  });
}
function unfinishedMetadata(module: RentalAssessmentModule, cache: Cache, saves: RentalSaveRecord[]) {
  return Object.entries(cache.answers[module.id] || {}).filter(([key, value]) => {
    if (['coverageConfirmed', 'assessorDeclaration', 'credentialConfirmed'].includes(key)
      || draftContent(value) === draftContent(module.answers[key])) return false;
    return !saves.some((save) => save.module.id === module.id && save.status !== 'conflict' && save.body.action === 'save_module_answers'
      && save.body.answers && typeof save.body.answers === 'object' && !Array.isArray(save.body.answers)
      && Object.entries(save.body.answers).some(([answerKey, answerValue]) => answerKey === key && draftContent(value) === draftContent(answerValue)));
  });
}
function RentalTextField({ label, value, onChange, editable, multiline = false, maxLength }: {
  label: string; value: string; onChange: (value: string) => void; editable: boolean; multiline?: boolean; maxLength?: number;
}) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput editable={editable}
    style={[styles.input, multiline && styles.notes]} value={value} onChangeText={onChange} multiline={multiline} maxLength={maxLength ?? (multiline ? 4000 : 500)} /></View>;
}
type ObservationField = ReturnType<typeof rentalAssessorFields>[number];
function RentalObservationInput({ field, value, editable, onChange }: {
  field: ObservationField; value: unknown; editable: boolean; onChange: (value: string) => void;
}) {
  const text = String(value ?? '');
  const label = field.label + (field.required || field.requiredForQuote ? ' *' : '');
  const decimal = field.input === 'number' && field.step !== 1;
  if (field.input === 'select') {
    const options = field.options || [];
    return <View style={styles.field}><FieldSelect label={label} value={text} disabled={!editable} onChange={onChange}
      options={text && !options.some((option) => option.value === text) ? [...options, { value: text, label: text }] : options} />{field.help ? <Text style={styles.small}>{field.help}</Text> : null}</View>;
  }
  return <View style={styles.field}><Text style={styles.label}>{label}{field.unit ? ' (' + field.unit + ')' : ''}</Text>
    <TextInput accessibilityLabel={field.label} editable={editable} style={[styles.input, field.input === 'textarea' && styles.notes]}
      value={text} onChangeText={(value) => onChange(decimal && /^(?:\d+,\d*|,\d+)$/.test(value.trim()) ? value.trim().replace(',', '.') : value)} multiline={field.input === 'textarea'}
      keyboardType={field.step === 1 ? 'number-pad' : decimal ? Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'decimal-pad' : 'default'}
      inputMode={field.step === 1 ? 'numeric' : decimal ? Platform.OS === 'ios' ? undefined : 'decimal' : 'text'}
      maxLength={field.input === 'number' ? 12 : 500} />{field.help ? <Text style={styles.small}>{field.help}</Text> : null}</View>;
}
function findingChoices(outcome: string): string[] {
  if (outcome === 'specialist_verification_required') return ['Unable to confirm from the available evidence', 'Label unreadable', 'Could not safely check'];
  if (outcome === 'not_accessible') return ['Access blocked', 'Area locked', 'Unsafe to access', 'Occupant did not allow access'];
  if (outcome === 'exemption_evidence_pending') return ['Supporting document not available', 'Exemption evidence not provided'];
  return ['Missing', 'Not working when checked', 'Visible damage', 'Worn or deteriorated', 'Gaps visible'];
}
function findingDescription(draft: Draft): string {
  return [draft.findingObservation?.trim(), draft.findingDescription.trim()].filter(Boolean).join(': ');
}
export function RentalInspectionWorkflow({ workOrderId, summary, online, onChanged, onReturnToJob }: Props) {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<RentalAssessmentResult>({});
  const [moduleId, setModuleId] = useState('');
  const [cursor, setCursor] = useState<Cursor>({ sectionKey: '', checkIndex: 0, instanceKey: 'property' });
  const [page, setPage] = useState<Page>('categories');
  const [metadataIndex, setMetadataIndex] = useState(0);
  const [firstSetupModuleId, setFirstSetupModuleId] = useState('');
  const [detailIndex, setDetailIndex] = useState(0);
  const [cache, setCache] = useState<Cache>(emptyCache);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [guidanceOpen, setGuidanceOpen] = useState(false);
  const [editEquipmentKey, setEditEquipmentKey] = useState('');
  const [saves, setSaves] = useState<RentalSaveRecord[]>([]);
  const [documents, setDocuments] = useState<PendingRentalDocument[]>([]);
  const [photoPreview, setPhotoPreview] = useState<{ photo: RentalPhotoPreviewTarget; owner: LocalDataOwner } | null>(null);
  const [photoRemovalReviewId, setPhotoRemovalReviewId] = useState('');
  const [photoRemovalNotice, setPhotoRemovalNotice] = useState('');
  const closePhotoPreview = useCallback(() => setPhotoPreview(null), []);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const scroll = useRef<ScrollView>(null);
  const cacheRef = useRef(cache);
  const cacheKey = 'rental-wizard:' + workOrderId;
  const pendingWrite = useRef(Promise.resolve());
  const localOwner = useRef<LocalDataOwner | null>(null);
  function openPhotoPreview(photo: RentalPhotoPreviewTarget) {
    const owner = localOwner.current;
    if (owner) setPhotoPreview({ photo, owner });
  }
  const loadedCacheKey = useRef('');
  const promptedModules = useRef(new Set<string>());
  const selectedModuleId = useRef(moduleId);
  const onChangedRef = useRef(onChanged);
  useEffect(() => { onChangedRef.current = onChanged; }, [onChanged]);
  const applyResult = useCallback((result: RentalAssessmentResult) => {
    setData((current) => current.inspection?.id === result.inspection?.id
      && (current.inspection?.revision || 0) > (result.inspection?.revision || 0) ? current : result);
    setModuleId((selected) => result.modules?.some((entry) => entry.id === selected) ? selected : result.modules?.[0]?.id || '');
  }, []);
  const openInitialSetup = useCallback((result: RentalAssessmentResult, records: RentalSaveRecord[], selectedId = selectedModuleId.current) => {
    const assessmentModule = result.modules?.find((entry) => entry.id === selectedId) || result.modules?.[0];
    if (!assessmentModule || promptedModules.current.has(assessmentModule.id)) return;
    promptedModules.current.add(assessmentModule.id);
    const field = assessmentModule.template.metadataFields.find((entry) => entry.key === 'homeStarCommissioned');
    const existingWork = result.items?.some((entry) => entry.moduleId === assessmentModule.id)
      || unfinishedDrafts(assessmentModule, result, cacheRef.current, records).length > 0
      || records.some((entry) => entry.module.id === assessmentModule.id && entry.status !== 'succeeded')
      || Object.keys(cacheRef.current.answers[assessmentModule.id] || {}).length > 0;
    if (result.permissions?.canEdit !== true || assessmentModule.status === 'complete' || assessmentModule.key !== 'minimum_standards'
      || !field || typeof assessmentModule.answers.homeStarCommissioned === 'boolean' || existingWork) return;
    setFirstSetupModuleId(assessmentModule.id); setMetadataIndex(0); setPage('metadata');
  }, []);
  useEffect(() => { selectedModuleId.current = moduleId; }, [moduleId]);
  useEffect(() => { cacheRef.current = cache; }, [cache]);
  const persist = useCallback((value = cacheRef.current) => {
    const owner = localOwner.current;
    if (!owner) return Promise.reject(new Error('The assessment is still opening. Try again.'));
    pendingWrite.current = pendingWrite.current.catch(() => undefined).then(() => writeRentalSetting(owner, cacheKey, JSON.stringify(value)));
    return pendingWrite.current;
  }, [cacheKey]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let live = true;
    void (async () => {
      let saved: Awaited<ReturnType<typeof getRentalSaveState>> | undefined;
      try {
        if (loadedCacheKey.current !== cacheKey) {
          const owner = await getLocalDataOwner();
          const stored = await readRentalSetting(owner, cacheKey);
          if (live) localOwner.current = owner;
          if (stored) {
            const local: Cache = JSON.parse(stored);
            if (local && local.drafts && local.answers && typeof local.drafts === 'object' && !Array.isArray(local.drafts)
              && typeof local.answers === 'object' && !Array.isArray(local.answers) && live) { setCache(local); cacheRef.current = local; }
          }
          if (live) loadedCacheKey.current = cacheKey;
        }
        const pendingDocuments = await pendingRentalDocuments(workOrderId);
        if (live) setDocuments(pendingDocuments);
        saved = await getRentalSaveState(workOrderId);
        if (live) { setSaves(saved.records); if (saved.result) { applyResult(saved.result); setLoaded(true); if (!online) openInitialSetup(saved.result, saved.records); } }
        if (!online) return;
        const result = await loadRentalResult(workOrderId);
        if (live) { applyResult(result); openInitialSetup(result, saved.records); }
        void processRentalSaveQueue(workOrderId).catch(() => { /* The queue retains failed saves and their error. */ });
      } catch (e) { if (live) { if (saved?.result) openInitialSetup(saved.result, saved.records); setError(e instanceof Error ? e.message : 'Could not open the assessment.'); } }
      finally { if (live) setLoaded(true); }
    })();
    return () => { live = false; };
  }, [workOrderId, cacheKey, online, applyResult, openInitialSetup]);
  useEffect(() => {
    if (!loaded || !data.modules) return;
    const remaining: Cache['answers'] = {};
    for (const [id, patch] of Object.entries(cacheRef.current.answers)) {
      const assessmentModule = data.modules.find((entry) => entry.id === id);
      if (!assessmentModule) { remaining[id] = patch; continue; }
      const dirty = Object.fromEntries(Object.entries(patch).filter(([fieldKey, value]) => {
        const original = assessmentModule.template.metadataFields.find((entry) => entry.key === fieldKey);
        const field = original && rentalAssessorMetadataField(original);
        return field && field.source !== 'team_profile' && field.source !== 'automatic' && field.phase !== 'profile' && fieldKey !== 'roomRoster'
          && !['coverageConfirmed', 'assessorDeclaration', 'credentialConfirmed'].includes(fieldKey)
          && JSON.stringify(value) !== JSON.stringify(assessmentModule.answers[fieldKey]);
      }));
      if (Object.keys(dirty).length) remaining[id] = dirty;
    }
    if (JSON.stringify(remaining) === JSON.stringify(cacheRef.current.answers)) return;
    const nextCache = { ...cacheRef.current, answers: remaining };
    cacheRef.current = nextCache; setCache(nextCache);
    void persist(nextCache).catch(() => setError('Could not save the latest property details on this phone.'));
  }, [data.modules, loaded, persist]);
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    let revision = 0;
    const acknowledged = new Set<string>();
    async function refresh() {
      const ticket = ++revision;
      try {
        const state = await getRentalSaveState(workOrderId);
        if (!live || ticket !== revision) return;
        setSaves(state.records);
        if (state.result) applyResult(state.result);
        const removedUris = new Set(state.records.filter((entry) => entry.status === 'succeeded' && entry.photoRemoval?.uri)
          .map((entry) => entry.photoRemoval!.uri));
        if (removedUris.size && Object.values(cacheRef.current.drafts).some((draft) => draft.photos.some((photo) => removedUris.has(photo.uri)))) {
          const nextCache = { ...cacheRef.current, drafts: Object.fromEntries(Object.entries(cacheRef.current.drafts)
            .map(([draftKey, draft]) => [draftKey, { ...draft, photos: draft.photos.filter((photo) => !removedUris.has(photo.uri)) }])) };
          cacheRef.current = nextCache; setCache(nextCache); await persist(nextCache);
        }
        for (const record of state.records.filter((entry) => entry.status === 'succeeded' && !acknowledged.has(entry.id))) {
          if (state.records.some((entry) => entry.status !== 'succeeded' && entry.photoRemoval?.sourceSaveId === record.id)) continue;
          // Recover an interrupted local clear, without deleting edits made after submission.
          const local = cacheRef.current.drafts[record.draftKey];
          if (local && sameQueuedDraft(local, record, state.result || {})) {
            const nextCache = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts } };
            delete nextCache.drafts[record.draftKey];
            cacheRef.current = nextCache; setCache(nextCache); await persist(nextCache);
          }
          acknowledged.add(record.id);
          await acknowledgeRentalSave(record.id);
          if (!state.pending) void onChangedRef.current().catch(() => { /* Saved assessment remains available in its local cache. */ });
        }
      } catch (e) { if (live) setError(e instanceof Error ? e.message : 'Could not read the saved assessment.'); }
    }
    const unsubscribe = subscribeRentalSaves(workOrderId, () => { void refresh(); });
    void refresh();
    return () => { live = false; unsubscribe(); };
  }, [workOrderId, loaded, applyResult, persist]);
  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => { void persist().catch(() => setError('The draft could not be saved on this phone. Keep this screen open and retry.')); }, 200);
    return () => clearTimeout(timer);
  }, [cache, loaded, persist]);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [page, cursor, metadataIndex, detailIndex]);
  const hasDraft = (data.modules || []).some((assessmentModule) => unfinishedDrafts(assessmentModule, data, cache, saves).length > 0
    || unfinishedMetadata(assessmentModule, cache, saves).length > 0);
  const active = data.modules?.find((m) => m.id === moduleId) || data.modules?.[0];
  const sections: RentalAssessmentSection[] = active ? rentalAssessorSections(active.template) : [];
  // A retired page is reachable only to recover its existing draft or queued photos.
  const section = sections.find((s) => s.key === cursor.sectionKey) || active?.template.sections.find((s) => s.key === cursor.sectionKey);
  const check = section?.checks[cursor.checkIndex];
  const simpleReview = check?.key === 'outlet_lighting_protection' && check.verificationBasis === 'licensed_electrician_video_review';
  const showerCheck = check && ['showerhead_rating', 'shower_2027_readiness'].includes(check.key);
  const storedItem = data.items?.find((i) => i.moduleId === active?.id && i.sectionKey === cursor.sectionKey && i.checkKey === check?.key && i.instanceKey === cursor.instanceKey);
  const item = active && section && check ? storedItem || newRentalItem(active, section, check, cursor.instanceKey) : undefined;
  const key = active ? itemKey(active, cursor) : '';
  const pendingSaves = saves.filter((entry) => entry.status !== 'succeeded');
  const credentialConfirmation = active?.key !== 'minimum_standards' ? active?.template.metadataFields.find((field) => field.key === 'credentialConfirmed' && field.type === 'checkbox') : undefined;
  const completionBlockers = active ? rentalPendingCompletionBlockers(data, active, pendingSaves)
    .filter((blocker) => !(credentialConfirmation && blocker.key === 'metadata:credentialConfirmed')) : [];
  const finishRequest = pendingSaves.find((entry) => entry.finish && (entry.module.id === active?.id || entry.finish.issueReport !== false));
  const pendingPhotos = pendingSaves.reduce((total, entry) => total + entry.photos.filter((photo) => !photo.linked).length, 0);
  const syncingPhotos = pendingSaves.filter((entry) => entry.status === 'syncing').reduce((total, entry) => total + entry.photos.filter((photo) => !photo.linked).length, 0);
  const saveStatus = pendingSaves.some((entry) => entry.status === 'conflict') ? 'Review saved item'
    : syncingPhotos ? `${syncingPhotos} ${syncingPhotos === 1 ? 'photo' : 'photos'} syncing`
      : finishRequest ? 'Finish queued' : pendingSaves.some((entry) => entry.status === 'syncing') ? 'Syncing answers'
        : pendingSaves.length ? 'Saved on phone' : '';
  const queuedAnswer = [...pendingSaves].reverse().find((entry) => entry.draftKey === key);
  const canReviewQueuedAnswer = data.permissions?.canEdit === true && active?.status !== 'complete'
    && Boolean(queuedAnswer && ['queued', 'conflict'].includes(queuedAnswer.status));
  const queuedDraft = queuedAnswer && isDraft(queuedAnswer.draftSnapshot) ? queuedAnswer.draftSnapshot : undefined;
  const pendingAnswers: Record<string, unknown> = {};
  for (const entry of pendingSaves) {
    if (entry.body.action === 'save_module_answers' && entry.body.moduleId === active?.id
      && entry.body.answers && typeof entry.body.answers === 'object' && !Array.isArray(entry.body.answers)) Object.assign(pendingAnswers, entry.body.answers);
  }
  const answers = active ? { ...active.answers, ...pendingAnswers, ...cache.answers[active.id] } : {};
  const savedDraft = item ? cache.drafts[key] || queuedDraft || initialDraft(item, data) : undefined;
  const candidates: Parameters<typeof rentalSharedObservationResponse>[0]['candidates'] = [...(data.items || [])];
  for (const record of saves) {
    const body = record.body;
    if (body.action !== 'save_item' || !isDraft(record.draftSnapshot)) continue;
    candidates.push({ moduleId: String(body.moduleId), sectionKey: String(body.sectionKey), checkKey: String(body.checkKey), instanceKey: String(body.instanceKey),
      locationLabel: record.draftSnapshot.locationLabel, outcome: record.draftSnapshot.outcome, response: record.draftSnapshot.response });
  }
  if (active) for (const [savedKey, savedDraft] of Object.entries(cache.drafts)) {
    if (!savedKey.startsWith(draftPrefix(active))) continue;
    const [sectionKey, index, ...instance] = savedKey.slice(draftPrefix(active).length).split(':');
    const savedCheck = sections.find((entry) => entry.key === sectionKey)?.checks[Number(index)];
    if (savedCheck) candidates.push({ moduleId: active.id, sectionKey, checkKey: savedCheck.key, instanceKey: instance.join(':'),
      locationLabel: savedDraft.locationLabel, outcome: savedDraft.outcome, response: savedDraft.response });
  }
  const observationCandidates = candidates.map((candidate) => candidate.moduleId === active?.id && candidate.instanceKey === 'property'
    ? { ...candidate, locationLabel: 'Property' } : candidate);
  const propertySteps = sections.flatMap((group) => group.checks.map((_entry, checkIndex) => ({ section: group, checkIndex })));
  const earlierItems = active?.key === 'minimum_standards' ? (data.items || []).filter((entry) => entry.moduleId === active.id && (entry.instanceKey !== 'property'
    || active.template.historicalChecks?.some((previous) => previous.sectionKey === entry.sectionKey && previous.check.key === entry.checkKey))) : [];
  const activeDrafts = active ? unfinishedDrafts(active, data, cache, saves) : [];
  const earlierDrafts = active?.key === 'minimum_standards' ? activeDrafts.filter(([draftKey]) => {
    if (!draftKey.startsWith(draftPrefix(active))) return false;
    const [sectionKey, , ...instance] = draftKey.slice(draftPrefix(active).length).split(':');
    return instance.join(':') !== 'property' || !sections.some((entry) => entry.key === sectionKey);
  }) : [];
  const baseDraft = savedDraft ? { ...savedDraft, locationLabel: cursor.instanceKey === 'property' ? 'Property' : savedDraft.locationLabel } : undefined;
  const presentation = check ? rentalAssessorCheckPresentation(check, { assessmentScope: active?.template.assessmentScope, outcome: baseDraft?.outcome, publicNotes: baseDraft?.publicNotes, response: baseDraft?.response }) : undefined;
  const version = Number(active?.template.templateVersion || 1);
  const photoRequirement = check ? rentalAssessorEvidenceRequirement(check, baseDraft?.outcome || '', baseDraft?.response, version) : { minimumFiles: 0, minimumPhotos: 0, reason: '' };
  const sharedObservation = rentalSharedObservationResponse({
    target: { moduleId: active?.id || '', sectionKey: section?.key, checkKey: check?.key || '', instanceKey: cursor.instanceKey, locationLabel: baseDraft?.locationLabel },
    candidates: observationCandidates, currentResponse: baseDraft?.response || {},
  });
  const draft = baseDraft ? { ...baseDraft, response: sharedObservation.response } : undefined;
  const appliances = rentalApplianceCapture(check?.key || '', version, draft?.outcome || '', draft?.response || {});
  const responseFields = draft && draft.outcome && draft.outcome !== 'not_applicable' && check ? rentalAssessorFields(check, { templateVersion: Number(active?.template.templateVersion || 1) }).filter((entry) =>
    (!showerCheck || entry.key !== 'welsRating')
    && (!entry.legacy || active?.key !== 'minimum_standards' && String(draft.response[entry.key] ?? '').trim())
    && rentalObservationFieldIsVisible(entry, { outcome: draft.outcome, response: draft.response })
    && (!entry.shared || !sharedObservation.recordedKeys.includes(entry.key) || editEquipmentKey === key)) : [];
  const detailField = responseFields[detailIndex];
  const editable = data.permissions?.canEdit === true && active?.status !== 'complete'
    && (!['answer', 'details', 'finding', 'safety'].includes(page) || !queuedAnswer);
  const canReopenCompleted = data.permissions?.canEdit === true && active?.status === 'complete'
    && !['issuing', 'issued', 'superseded', 'withdrawn'].includes(data.inspection?.status || '');
  const activeHasDraft = activeDrafts.length > 0;
  const observationsReady = active ? rentalObservationsComplete(data, active.id) && !activeHasDraft && !pendingSaves.length : false;
  const metadata = active?.template.metadataFields.map(rentalAssessorMetadataField).filter((f) => f.key !== 'roomRoster' && f.phase !== 'profile' && f.source !== 'team_profile' && f.source !== 'automatic' && !(active.key === 'minimum_standards' && f.key === 'credentialConfirmed')
    && !['coverageConfirmed', 'assessorDeclaration', 'credentialConfirmed'].includes(f.key)
    && (f.phase !== 'final' || observationsReady)).sort((a, b) => Number(b.key === 'homeStarCommissioned') - Number(a.key === 'homeStarCommissioned')) || [];
  const accessSuggestion = active ? rentalAccessLimitations(data.items || [], active.id) : '';
  const field = metadata[metadataIndex];
  const timing = useFormTimeTracking({ formKind: 'rental_inspection', formId: data.inspection?.id || '', workOrderId,
    pageKey: [active?.key || 'inspection', page, page === 'metadata' ? field?.key : page === 'review' ? '' : `${section?.key || ''}:${check?.key || ''}:${page === 'details' ? detailField?.key || '' : ''}`].filter(Boolean).join(':'),
    pageTitle: page === 'metadata' ? field?.label || 'Assessment details' : page === 'review' ? 'Review and complete' : detailField && page === 'details' ? detailField.label : check?.prompt || section?.title || 'Assessment',
    enabled: loaded && editable && !(finishRequest?.finish?.issueReport && finishRequest.status !== 'conflict') && Boolean(active) && !['categories', 'earlier', 'photo-removal'].includes(page) });
  const queuedMetadata = pendingSaves.find((entry) => entry.draftKey === `metadata:${active?.id}:${field?.key}`);
  const report = data.reports?.find((r) => r.status === 'issued' && (!data.correction || r.id === data.inspection?.issuedReportId));
  const sourceVersion = data.correction && data.reports?.find(entry => entry.id === data.correction?.sourceReportId)?.revision;
  const reportVersion = report?.revision || (sourceVersion ? sourceVersion + 1 : 1);
  const allComplete = data.modules?.every((m) => m.status === 'complete') === true;
  const remainingModules = (data.modules || []).filter((entry) => entry.id !== active?.id && entry.status !== 'complete'
    && (!saves.some((save) => save.module.id === entry.id && save.finish && save.status !== 'conflict')
      || saves.some((save) => save.module.id === entry.id && save.status === 'conflict')
      || unfinishedDrafts(entry, data, cache, saves).length > 0
      || unfinishedMetadata(entry, cache, saves).length > 0));
  const issueReport = remainingModules.length === 0;
  const canEmailReport = Boolean(data.deliveryRecipient?.email) && data.deliveryReview?.status !== 'held'
    && !data.formattingRevisionPending && (report ? data.permissions?.canRevokeLink === true : issueReport && data.permissions?.canIssue === true);
  const finishActionLabel = canEmailReport ? 'Finish and email report' : issueReport ? 'Finish assessment' : `Finish ${active?.title || 'assessment'}`;
  const photoRemovals = saves.filter((entry) => entry.photoRemoval && entry.status !== 'conflict');
  const revisionLabel = `Resubmit V${reportVersion}${canEmailReport ? ' and email PDF' : ''}`;
  const removedMedia = new Set(photoRemovals.flatMap((entry) => {
    const source = saves.find((save) => save.id === entry.photoRemoval?.sourceSaveId);
    return source?.photos.filter((photo) => photo.uri === entry.photoRemoval?.uri).map((photo) => photo.mediaId) || [];
  }));
  const evidence = item ? data.evidence?.filter((e) => e.moduleId === active?.id && e.itemId === item.id && e.status === 'active'
    && !photoRemovals.some((entry) => entry.photoRemoval?.evidenceId === e.id) && !removedMedia.has(e.jobMediaId)) || [] : [];
  const removedPhotos = storedItem && editable ? data.evidence?.filter((entry) =>
    entry.moduleId === active?.id && entry.itemId === storedItem.id && entry.status === 'superseded'
    && entry.contentType.startsWith('image/') && !evidence.some((linked) => linked.jobMediaId === entry.jobMediaId)) || [] : [];
  const visiblePhotos = draft?.photos.map((photo) => queuedAnswer?.photos.find((checkpoint) => checkpoint.uri === photo.uri) || photo)
    .filter((photo) => !photoRemovals.some((entry) => entry.photoRemoval?.uri === photo.uri)
      && (!photo.mediaId || !evidence.some((entry) => entry.jobMediaId === photo.mediaId))) || [];
  const photoPurposes = new Set([...evidence.filter((entry) => entry.contentType.startsWith('image/')).map((entry) => entry.purpose),
    ...visiblePhotos.map((photo) => photo.purpose)]);
  const photoChangesPending = pendingSaves.some((entry) => !entry.finish || entry.status !== 'conflict');
  const retainedPhotos = Boolean(storedItem && data.correction && data.retainedPhotoItemIds?.includes(storedItem.id)
    && evidence.some((entry) => entry.contentType.startsWith('image/'))
    && !pendingSaves.some((save) => save.photoRemoval && save.status !== 'conflict'));
  const missingPurposes = retainedPhotos ? [] : appliances.photos.filter((purpose) => !photoPurposes.has(purpose));
  const photosReady = retainedPhotos || !missingPurposes.length && evidence.length + visiblePhotos.length >= photoRequirement.minimumFiles
    && evidence.filter((entry) => entry.contentType.startsWith('image/')).length + visiblePhotos.length >= photoRequirement.minimumPhotos;
  function appliancePhoto(purpose: string) {
    if (retainedPhotos) return null;
    if (photoPurposes.has(purpose)) return <Text key={purpose} style={styles.small}>{purpose} (attached)</Text>;
    return <View key={purpose} style={styles.pendingPhoto}>
      <Text style={styles.label}>{purpose}</Text>
      <FieldButton variant="secondary" disabled={!editable || Boolean(busy)} onPress={() => choosePhotoSource(purpose)}>Add photo</FieldButton>
    </View>;
  }
  function choosePhotoSource(purpose?: string) {
    if (!editable || busyRef.current) return;
    Alert.alert('Add photo', purpose || 'Select a photo source.', [
      { text: 'Take photo', onPress: () => void capture('camera', purpose) },
      { text: 'Upload from gallery', onPress: () => void capture('gallery', purpose) },
      { text: 'Upload from Files', onPress: () => void capture('files', purpose) },
      ...(Platform.OS === 'ios' ? [{ text: 'Cancel', style: 'cancel' as const }] : []),
    ], { cancelable: true });
  }
  function reusePhoto(jobMediaId: string, newPurpose?: string) {
    if (!online || !editable || !active || !storedItem || photoChangesPending) return;
    const removed = removedPhotos.find((entry) => entry.jobMediaId === jobMediaId);
    const attached = evidence.find((entry) => entry.jobMediaId === jobMediaId && entry.contentType.startsWith('image/'));
    if (!removed && (!attached || appliances.photos.includes(attached.purpose) || !newPurpose)) return;
    if (newPurpose && !missingPurposes.includes(newPurpose)) return;
    const purpose = newPurpose || removed?.purpose || check?.prompt || '';
    Alert.alert(newPurpose ? 'Use this photo?' : 'Restore photo?', newPurpose
      ? 'Confirm this photo shows ' + purpose + '. The previous report stays unchanged.'
      : 'Add this photo back to the current answer. The previous report stays unchanged.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Use photo', onPress: () => void perform('reuse', async () => {
        await persist();
        await request({ action: 'link_evidence', itemId: storedItem.id, jobMediaId, purpose, expectedModuleRevision: active.revision });
      }) },
    ]);
  }
  const removalReview = saves.find((entry) => entry.id === photoRemovalReviewId && entry.photoRemoval);
  const removalSource = saves.find((entry) => entry.id === removalReview?.photoRemoval?.sourceSaveId);
  const removalPhoto = removalSource?.photos.find((entry) => entry.uri === removalReview?.photoRemoval?.uri);
  const removalEvidence = removalReview?.photoRemoval?.evidenceId
    ? data.evidence?.find((entry) => entry.id === removalReview.photoRemoval?.evidenceId)
    : removalPhoto?.mediaId ? data.evidence?.find((entry) => entry.moduleId === removalReview?.module.id && entry.itemId === removalSource?.savedItem?.id && entry.jobMediaId === removalPhoto.mediaId) : undefined;
  const removalItem = data.items?.find((entry) => entry.id === removalEvidence?.itemId && entry.moduleId === removalReview?.module.id);
  const removalModule = data.modules?.find((entry) => entry.id === removalReview?.module.id);
  const removalCheck = removalModule?.template.sections.find((entry) => entry.key === (removalItem?.sectionKey || removalSource?.body.sectionKey))
    ?.checks.find((entry) => entry.key === (removalItem?.checkKey || removalSource?.body.checkKey));
  const removalAlreadyDone = removalReview?.status === 'succeeded' || Boolean(removalEvidence && removalEvidence.status !== 'active');
  const canResolveRemoval = Boolean(removalReview?.status === 'conflict' && data.permissions?.canEdit === true
    && removalModule && ['draft', 'not_started'].includes(removalModule.status) && (removalEvidence?.status === 'active' || removalPhoto));
  const canRemovePhotos = data.permissions?.canEdit === true && Boolean(active && ['draft', 'not_started'].includes(active.status))
    && !['issued', 'issuing'].includes(data.inspection?.status || '');
  function change(values: Partial<Draft>) {
    timing.activity();
    if (!draft) return;
    const next = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts, [key]: { ...(cacheRef.current.drafts[key] || draft), response: draft.response,
      ...(values.outcome && values.outcome !== draft.outcome ? { findingObservation: '' } : {}), ...values } } };
    cacheRef.current = next; setCache(next);
  }
  async function request(body: Record<string, unknown>) {
    if (!online) throw new Error('Reconnect to save this assessment. Your draft stays on this phone.');
    const result = await requestWhenRentalSynced(workOrderId, body);
    if (!result.ok) throw new Error(result.error || 'The assessment could not be saved.');
    applyResult(result);
    return result;
  }
  async function perform(name: string, action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(name); setError('');
    try { await action(); } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.');
    }
    finally { busyRef.current = false; if (mounted.current) setBusy(''); }
  }
  async function editCompletedAnswers() {
    if (!active || !canReopenCompleted || !online || hasDraft || pendingSaves.length) return;
    await perform('reopen', async () => {
      await request({ action: 'reopen_module', moduleId: active.id, expectedRevision: active.revision });
      const nextCache = { ...cacheRef.current, answers: { ...cacheRef.current.answers } };
      delete nextCache.answers[active.id];
      cacheRef.current = nextCache; setCache(nextCache);
      setFirstSetupModuleId(''); setPage('categories');
      await persist(nextCache);
      void onChanged().catch(() => { /* The reopened assessment is already saved on the server. */ });
    });
  }
  async function editIssuedReport() {
    if (!report || data.permissions?.canCorrectReport !== true || !online || hasDraft || pendingSaves.length) return;
    await perform('correct-report', async () => {
      const result = await request({ action: 'begin_report_correction', reportId: report.id,
        expectedInspectionRevision: data.inspection?.revision });
      const selectedId = result.modules?.[0]?.id || '';
      setModuleId(selectedId); selectedModuleId.current = selectedId;
      setFirstSetupModuleId(''); setPage('categories');
      void onChanged().catch(() => { /* The separate correction draft is already retained. */ });
    });
  }
  function discardCorrectionDraft() {
    if (!data.correction || data.permissions?.canEdit !== true || !online || pendingSaves.length) return;
    Alert.alert('Discard correction draft?', 'The issued report stays unchanged. This correction will be retained as discarded history.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard draft', style: 'destructive', onPress: () => void perform('discard-correction', async () => {
        const result = await request({ action: 'discard_report_correction', expectedInspectionRevision: data.inspection?.revision });
        const selectedId = result.modules?.[0]?.id || '';
        setModuleId(selectedId); selectedModuleId.current = selectedId;
        setFirstSetupModuleId(''); setPage('review');
        void onChanged().catch(() => { /* The original issued report remains saved. */ });
      }) },
    ]);
  }
  async function leave() {
    await perform('leave', async () => { await persist(); onReturnToJob(); });
  }
  function backToSectionsOrJob() {
    if (page === 'photo-removal') { setPage('review'); return; }
    if (page !== 'categories') { setFirstSetupModuleId(''); setPage('categories'); return; }
    if (busyRef.current) return Alert.alert('Saving on phone', 'Your latest change is being saved. Try again in a moment.');
    void leave();
  }
  function openCheck(s: RentalAssessmentSection, index = 0, instanceKey?: string) {
    const target = s.checks[index];
    const prior = active?.key === 'minimum_standards' ? undefined : data.items?.find((i) => i.moduleId === active?.id && i.sectionKey === s.key && i.checkKey === target.key);
    setCursor({ sectionKey: s.key, checkIndex: index, instanceKey: instanceKey || prior?.instanceKey || (active?.key === 'minimum_standards' || target.repeatBy === 'property' ? 'property' : 'first') });
    setGuidanceOpen(false); setError(''); setPage('answer');
  }
  function advanceQuestion() {
    if (!section || !check) return;
    if (active?.key !== 'minimum_standards' && check.repeatBy !== 'property') {
      const entries = repeatInstances(section, cursor.checkIndex);
      const index = entries.findIndex((entry) => entry.value === cursor.instanceKey);
      if (index >= 0 && entries[index + 1]) return openCheck(section, cursor.checkIndex, entries[index + 1].value);
    }
    const stepIndex = propertySteps.findIndex((entry) => entry.section.key === section.key && entry.checkIndex === cursor.checkIndex);
    if (stepIndex < 0) { setPage('categories'); return; }
    const target = propertySteps[stepIndex + 1];
    if (target) openCheck(target.section, target.checkIndex);
    else { setMetadataIndex(Math.max(0, metadata.findIndex((entry) => entry.key !== 'homeStarCommissioned'))); setPage(editable && metadata.length ? 'metadata' : 'review'); }
  }
  function changeAnswer(fieldKey: string, value: unknown) {
    timing.activity();
    if (!active) return;
    const nextCache = { ...cacheRef.current, answers: { ...cacheRef.current.answers, [active.id]: { ...cacheRef.current.answers[active.id], [fieldKey]: value } } };
    cacheRef.current = nextCache; setCache(nextCache);
  }
  function repeatInstances(s: RentalAssessmentSection, index: number) {
    if (!active || active.key === 'minimum_standards') return [];
    const prefix = draftPrefix(active) + [s.key, index].join(':') + ':';
    const saved = (data.items || []).filter((entry) => entry.moduleId === active.id && entry.sectionKey === s.key && entry.checkKey === s.checks[index].key)
      .map((entry) => ({ value: entry.instanceKey, label: entry.locationLabel || 'Recorded item' }));
    const localDrafts = { ...Object.fromEntries(pendingSaves.filter((entry) => isDraft(entry.draftSnapshot))
      .map((entry) => [entry.draftKey, entry.draftSnapshot])), ...cache.drafts };
    for (const [draftKey, local] of Object.entries(localDrafts)) {
      if (!isDraft(local) || !draftKey.startsWith(prefix)) continue;
      const value = draftKey.slice(prefix.length);
      if (!saved.some((entry) => entry.value === value)) saved.push({ value, label: local.locationLabel || 'Unsaved item' });
    }
    return saved;
  }
  async function addServiceItem() {
    if (!active || active.key === 'minimum_standards' || !section || !check || check.repeatBy === 'property') return;
    await perform('draft', async () => {
      await persist();
      const nextCursor = { sectionKey: section.key, checkIndex: cursor.checkIndex, instanceKey: Crypto.randomUUID() };
      const nextCache = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts,
        [itemKey(active, nextCursor)]: initialDraft(newRentalItem(active, section, check, nextCursor.instanceKey), data) } };
      await persist(nextCache); setCache(nextCache); cacheRef.current = nextCache;
      openCheck(section, cursor.checkIndex, nextCursor.instanceKey);
    });
  }
  async function capture(source: 'camera' | 'gallery' | 'files' = 'camera', purpose?: string) {
    if (!editable || !draft) return;
    await perform(source, async () => {
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('Camera access needed', 'Allow TLink to use the camera in Settings.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Open settings', onPress: () => void Linking.openSettings() }]);
          return;
        }
      }
      // GPS runs alongside the camera. Weak indoor reception must never hold the Next button.
      const locationCapture = source === 'camera' ? observeLocation(true) : null;
      const selected = source === 'files'
        ? await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'], copyToCacheDirectory: true, multiple: false })
        : source === 'gallery'
          ? await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, allowsMultipleSelection: false, quality: 1, exif: true })
          : await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1, exif: true, cameraType: ImagePicker.CameraType.back });
      if (selected.canceled || !selected.assets[0]) return;
      const asset = selected.assets[0];
      // Imported photos record selection time and location only, never original capture details.
      const captureTime = observedTime();
      const photoLocation = locationCapture || observeLocation(true);
      const dimensions = 'width' in asset && asset.width > 0 && asset.height > 0 ? asset : await Image.getSize(asset.uri)
        .catch(() => { throw new Error('This photo could not be opened. Choose a JPEG or PNG file.'); });
      const suffix = ['image/heic', 'image/heif'].includes(asset.mimeType || '') ? '.heic'
        : asset.mimeType === 'image/png' ? '.png' : asset.mimeType === 'image/webp' ? '.webp' : '.jpg';
      const owner = localOwner.current;
      if (!owner) throw new Error('Sign in again before taking photos.');
      assertLocalDataOwner(owner);
      const originals = new Directory(Paths.document, 'rental-original-photos');
      await originals.create({ intermediates: true, idempotent: true });
      assertLocalDataOwner(owner);
      const retained = new File(originals, 'rental-photo-' + Crypto.randomUUID() + suffix);
      try { await new File(asset.uri).copy(retained); assertLocalDataOwner(owner); }
      catch (error) { if (retained.exists) await retained.delete(); throw error; }
      // A failed GPS fix must not lose the retained photo.
      const photo: Photo = { purpose, uri: retained.uri, width: dimensions.width, height: dimensions.height, capture: captureTime, location: null, locationPending: true,
        source: source === 'camera' ? 'in_app_camera' : 'native_file_upload' };
      const currentDraft = cacheRef.current.drafts[key] || draft;
      const next = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts, [key]: { ...currentDraft, photos: [...currentDraft.photos, photo] } } };
      setCache(next); cacheRef.current = next; await persist(next);
      const capturedDraftKey = key;
      void photoLocation.then(async (location) => {
        // This checkpoint survives Next, navigation and a process restart. Never attach a later location to another photo.
        await rememberRentalPhotoLocation(workOrderId, photo.uri, location, owner);
        if (!mounted.current) return;
        const current = cacheRef.current.drafts[capturedDraftKey];
        if (!current?.photos.some((entry) => entry.uri === photo.uri)) return;
        const next = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts, [capturedDraftKey]: { ...current,
          photos: current.photos.map((entry) => entry.uri === photo.uri ? { ...entry, location, locationPending: false } : entry) } } };
        cacheRef.current = next; setCache(next); await persist(next);
      }).catch(() => { if (mounted.current) setError('The photo is saved. Its location needs review in Sync. You can keep assessing.'); });
    });
  }
  async function updatePhoto(uri: string, values: Partial<Photo>) {
    const currentDraft = cacheRef.current.drafts[key];
    if (!currentDraft) throw new Error('The photo draft is no longer available.');
    const next = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts, [key]: { ...currentDraft,
      photos: currentDraft.photos.map((photo) => photo.uri === uri ? { ...photo, ...values, ...(values.location && !photo.mediaId ? { clientUploadId: undefined, captureSessionId: undefined, prepared: undefined } : {}) } : photo) } } };
    setCache(next); cacheRef.current = next; await persist(next);
  }
  async function removePhoto(uri: string) {
    if (!canRemovePhotos || !active) return;
    await perform('remove', async () => {
      const currentDraft = cacheRef.current.drafts[key] || draft;
      if (!currentDraft) return;
      const source = [...saves].reverse().find((save) => save.draftKey === key && save.photos.some((photo) => photo.uri === uri));
      const photo = currentDraft.photos.find((entry) => entry.uri === uri);
      const linked = photo?.mediaId && evidence.find((entry) => entry.jobMediaId === photo.mediaId);
      if (source || linked) {
        await enqueueRentalPhotoRemoval({ workOrderId, module: active, reviewed: data,
          ...(source ? { sourceSaveId: source.id, uri } : { evidenceId: linked ? linked.id : undefined }) });
        setSaves((await getRentalSaveState(workOrderId)).records);
      }
      const next = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts, [key]: { ...currentDraft,
        photos: currentDraft.photos.filter((photo) => photo.uri !== uri) } } };
      setCache(next); cacheRef.current = next; await persist(next);
    });
  }
  function removeSavedPhoto(evidenceId: string) {
    if (!canRemovePhotos || !active) return;
    Alert.alert('Remove photo from this assessment?', 'This removes the selected photo from the assessment. The original stays in the job files.', [
      { text: 'Keep photo', style: 'cancel' }, { text: 'Remove photo', style: 'destructive', onPress: () => void perform('remove', async () => {
        await enqueueRentalPhotoRemoval({ workOrderId, module: active, reviewed: data, evidenceId });
        setSaves((await getRentalSaveState(workOrderId)).records);
      }) },
    ]);
  }
  async function refreshPhotoGps(index: number) {
    if (!draft) return;
    await perform('gps', async () => {
      const photo = visiblePhotos[index];
      const stale = photo?.source === 'native_file_upload'
        ? 'Location was unavailable when this photo was added. Remove it and select it again with precise location enabled.'
        : 'This photo is too old for a fresh capture-location match. Remove it, then take a new photo with location enabled.';
      if (!photo || Date.now() - Date.parse(photo.capture.captureObservedAtUtc) > 120000) throw new Error(stale);
      const location = await observeLocation(true);
      if (location.location.state !== 'captured') throw new Error('Location is still unavailable. Enable precise location in Settings.');
      // A later observation must not be represented as the location at capture.
      if (Math.abs(Date.parse(location.location.observedAtUtc) - Date.parse(photo.capture.captureObservedAtUtc)) > 120000) throw new Error(stale);
      const owner = localOwner.current;
      if (!owner) throw new Error('The assessment is still opening.');
      await rememberRentalPhotoLocation(workOrderId, photo.uri, location, owner);
      await updatePhoto(photo.uri, { location, locationPending: false });
    });
  }
  async function saveAnswer(advance = true) {
    if (!active || !item || !draft || !section || !check) return;
    if (!draft.outcome) throw new Error('Choose an answer.');
    if (active.key !== 'minimum_standards' && check.repeatBy !== 'property' && !draft.locationLabel.trim()) throw new Error('Add the appliance, circuit or alarm location.');
    for (const responseField of rentalAssessorFields(check, { templateVersion: Number(active.template.templateVersion || 1) }).filter((entry) => entry.input === 'number' && rentalObservationFieldIsVisible(entry, { outcome: draft.outcome, response: draft.response }))) {
      const value = String(draft.response[responseField.key] ?? '').trim();
      if (value && !rentalObservationNumberIsValid(value, responseField.key)) {
        throw new Error(responseField.step === 1
          ? 'Enter a whole number between ' + responseField.min + ' and ' + responseField.max + ' ' + responseField.unit + ' for ' + responseField.label.toLowerCase() + '.'
          : 'Enter a zero or positive number for ' + responseField.label.toLowerCase() + '.');
      }
    }
    if (draft.outcome === 'not_applicable' && !draft.publicNotes.trim()) throw new Error('Explain why this check does not apply.');
    const adverse = RENTAL_ADVERSE_OUTCOMES.has(draft.outcome);
    if (adverse && !simpleReview && !findingDescription(draft)) throw new Error(check.responseType === 'outcome' ? 'Choose what you noticed above. Additional details are optional.' : 'Add a short note about what you saw or could not check.');
    if (adverse && !simpleReview && draft.severity === 'immediate_safety_risk' && (!draft.immediateAction.trim() || !draft.notified)) throw new Error('Record the make-safe action and notification.');
    const existingFinding = data.findings?.find((finding) => finding.itemId === item.id);
    const body = { action: 'save_item', moduleId: active.id, expectedModuleRevision: active.revision,
      expectedItemRevision: item.revision, sectionKey: section.key, checkKey: check.key, instanceKey: item.instanceKey,
      locationLabel: draft.locationLabel.trim(), outcome: draft.outcome, response: draft.response, publicNotes: draft.publicNotes.trim(), internalNotes: draft.internalNotes.trim(), sortOrder: item.sortOrder,
      finding: adverse && (!simpleReview || draft.publicNotes.trim() || findingDescription(draft)) ? { ...existingFinding, title: draft.findingTitle.trim() || section.title + ': ' + readable(draft.outcome), description: simpleReview ? draft.publicNotes.trim() || findingDescription(draft) : findingDescription(draft),
        scopeSummary: draft.scopeSummary.trim(), severity: draft.severity, recommendedAction: draft.scopeSummary.trim(),
        quantityMilli: existingFinding?.quantityMilli || 0, unitLabel: existingFinding?.unitLabel || 'each',
        details: { ...existingFinding?.details, quotation: draft.quotation, immediateAction: draft.immediateAction.trim(), responsiblePeopleNotified: draft.notified } } : undefined };
    const photos = draft.photos.filter((photo) => !saves.some((save) => save.status !== 'conflict' && save.photoRemoval?.uri === photo.uri));
    if (draft.outcome !== 'not_applicable') for (const extra of check.masterQuestion?.extras || []) {
      if (extra.required && !String(draft.response[extra.key] || '').trim()) throw new Error('Answer ' + extra.label);
    }
    const photoCount = evidence.filter((entry) => entry.contentType.startsWith('image/')).length + photos.length;
    const version = Number(active.template.templateVersion || 1);
    const appliances = rentalApplianceCapture(check.key, version, draft.outcome, draft.response);
    if (appliances.blockers.length) throw new Error(appliances.blockers[0]);
    const missingPhoto = appliances.photos.find((purpose) => !photos.some((photo) => photo.purpose === purpose)
      && !evidence.some((entry) => entry.contentType.startsWith('image/') && entry.purpose === purpose));
    // Corrections may be edited in any order. The server checks every missing
    // photo and purpose before allowing the revised assessment to be completed.
    const revisiting = active.key === 'minimum_standards' && Boolean(data.correction || storedItem);
    if (missingPhoto && !revisiting) throw new Error('Add the required photo: ' + missingPhoto);
    const requirement = rentalAssessorEvidenceRequirement(check, draft.outcome, draft.response, version);
    if (!revisiting && !check.requiredPdfCount && (evidence.length + photos.length < requirement.minimumFiles || photoCount < requirement.minimumPhotos)) {
      throw new Error(requirement.reason);
    }
    const enforceQuoteCapture = Number(active.template.templateVersion || 0) >= 4;
    if (adverse || enforceQuoteCapture) {
      const blockers = rentalObservationBlockers({ checkKey: check.key, outcome: draft.outcome, response: draft.response, finding: body.finding, enforceQuoteCapture });
      if (blockers.length) throw new Error(blockers[0]);
    }
    // Missing GPS is retained for Sync to explain and resolve. It must not trap the assessor on this check.
    // Next waits only for durable device storage. Network delivery belongs to the queue.
    const record = await enqueueRentalSave({ workOrderId, body, module: active, baseItem: storedItem || null,
      baseFinding: existingFinding || null, draftKey: key, draftSnapshot: { ...draft, photos },
      sourceDraftSnapshot: { ...(cacheRef.current.drafts[key] || draft), photos }, photos, purpose: check.prompt });
    setSaves((current) => [...current.filter((entry) => entry.id !== record.id), record]);
    const nextCache = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts }, answers: { ...cacheRef.current.answers } };
    delete nextCache.drafts[key];
    await persist(nextCache);
    cacheRef.current = nextCache; setCache(nextCache);
    if (advance) advanceQuestion();
  }
  async function next() {
    if (!draft || !check) return;
    if (!editable) return advanceQuestion();
    if (!draft.outcome) return setError('Choose an answer.');
    if (page === 'answer' && check.responseType !== 'outcome' && responseFields.length) { setDetailIndex(0); setPage('details'); return; }
    if (page === 'details') {
      if (editable && detailField?.required && ['meets', 'does_not_meet'].includes(draft.outcome) && !String(draft.response[detailField.key] ?? '').trim()) return setError('Record this result before continuing.');
      if (check.responseType !== 'outcome' && detailIndex + 1 < responseFields.length) { setDetailIndex(detailIndex + 1); return; }
    }
    if (!simpleReview && check.responseType !== 'outcome' && (page === 'answer' || page === 'details') && RENTAL_ADVERSE_OUTCOMES.has(draft.outcome)) {
      change({ findingDescription: draft.findingDescription.trim() ? draft.findingDescription : draft.publicNotes || String(draft.response.limitationReason || ''),
        quotation: { ...rentalQuotation(draft.quotation), measurements: draft.quotation?.measurements || String(draft.response.measurement || ''), specification: draft.quotation?.specification || [draft.response.make, draft.response.model].filter(Boolean).join(' ') },
        quantity: draft.quantity ?? String((data.findings?.find((finding) => finding.itemId === item?.id)?.quantityMilli || 0) / 1000),
        unitLabel: draft.unitLabel || data.findings?.find((finding) => finding.itemId === item?.id)?.unitLabel || 'each' });
      setPage('finding'); return;
    }
    if (!simpleReview && (page === 'finding' || (page === 'answer' && RENTAL_ADVERSE_OUTCOMES.has(draft.outcome)))) {
      if (editable && !findingDescription(draft)) return setError(check.responseType === 'outcome' ? 'Choose what you noticed above. Additional details are optional.' : 'Add a short note about what you saw or could not check.');
      if (draft.severity === 'immediate_safety_risk') { setPage('safety'); return; }
    }
    if (editable) await perform('save', saveAnswer); else advanceQuestion();
  }
  async function attachProfessionalPdf() {
    if (!online || !active || !item || !check || !section) throw new Error('Connect before attaching a professional PDF.');
    await saveAnswer(false);
    await processRentalSaveQueue(workOrderId);
    if ((await getRentalSaveState(workOrderId)).pending) throw new Error('Resolve the pending answers in Sync before attaching the professional PDF.');
    const current = await loadRentalResult(workOrderId);
    const saved = current.items?.find((entry) => entry.moduleId === active.id && entry.sectionKey === section.key && entry.checkKey === check.key && entry.instanceKey === item.instanceKey);
    if (!saved) throw new Error('Sync the saved answer before attaching its PDF.');
    applyResult(current);
    const selected = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', multiple: false, copyToCacheDirectory: true });
    if (selected.canceled) { applyResult(current); return; }
    const pending = await retainRentalDocument(workOrderId, saved, selected.assets[0]);
    setDocuments(await pendingRentalDocuments(workOrderId));
    try { applyResult(await uploadRentalDocument(workOrderId, pending.id)); }
    finally { setDocuments(await pendingRentalDocuments(workOrderId)); }
  }
  async function retryProfessionalPdf(document: PendingRentalDocument) {
    if (!online) throw new Error('Connect to upload the retained PDF.');
    try { applyResult(await uploadRentalDocument(workOrderId, document.id)); }
    finally { setDocuments(await pendingRentalDocuments(workOrderId)); }
  }
  async function saveMetadata() {
    if (!active || !field) return;
    const firstQuestion = field.key === 'homeStarCommissioned' && firstSetupModuleId === active.id;
    function advance() {
      if (firstQuestion) {
        setFirstSetupModuleId('');
        const first = propertySteps[0];
        if (first) openCheck(first.section, first.checkIndex); else setPage('categories');
      } else if (metadataIndex + 1 < metadata.length) setMetadataIndex(metadataIndex + 1); else setPage('review');
    }
    if (queuedMetadata) { advance(); return; }
    if (field?.required && (field.type === 'checkbox' ? answers[field.key] !== true : !String(answers[field.key] || '').trim())) return setError('Complete this answer before continuing.');
    const value = answers[field.key] === undefined && firstQuestion ? false : answers[field.key];
    if (value === undefined) { advance(); return; }
    await perform('metadata', async () => {
      const body = { action: 'save_module_answers', moduleId: active.id, expectedRevision: active.revision, answers: { [field.key]: value } };
      if (field.phase === 'final') await request(body);
      else {
        const record = await enqueueRentalSave({ workOrderId, body, module: active, draftKey: `metadata:${active.id}:${field.key}`, draftSnapshot: body.answers });
        setSaves((current) => [...current.filter((entry) => entry.id !== record.id), record]);
      }
      const remaining = { ...cacheRef.current.answers[active.id] }; delete remaining[field.key];
      const nextCache = { ...cacheRef.current, answers: { ...cacheRef.current.answers } };
      if (Object.keys(remaining).length) nextCache.answers[active.id] = remaining; else delete nextCache.answers[active.id];
      await persist(nextCache); cacheRef.current = nextCache; setCache(nextCache);
      advance();
    });
  }
  async function reviewQueuedAnswer() {
    const record = page === 'metadata' ? queuedMetadata : queuedAnswer;
    if (!record || !active) return;
    await perform('restore', async () => {
      if (online) await loadRentalResult(workOrderId);
      await restoreRentalSaveForEditing(record.id, async (latest, result) => {
        if (result) applyResult(result);
        const metadataAnswers = latest.body.action === 'save_module_answers' && latest.body.answers && typeof latest.body.answers === 'object' && !Array.isArray(latest.body.answers) ? latest.body.answers : {};
        // The queue may have uploaded more photos since its answer snapshot.
        // A link to a different question must never hide this question's photo.
        const saved = result.items?.find((entry) => entry.moduleId === latest.module.id && entry.sectionKey === latest.body.sectionKey
          && entry.checkKey === latest.body.checkKey && entry.instanceKey === latest.body.instanceKey);
        const photos = new Map(isDraft(latest.draftSnapshot) ? latest.draftSnapshot.photos.map((photo) => [photo.uri, photo]) : []);
        for (const checkpoint of latest.photos) photos.set(checkpoint.uri, checkpoint);
        const retained = [...photos.values()].filter((photo) => !saved || !photo.mediaId || !result.evidence?.some((entry) =>
          entry.moduleId === saved.moduleId && entry.itemId === saved.id && entry.jobMediaId === photo.mediaId && entry.status === 'active'));
        const restored = isDraft(latest.draftSnapshot)
          ? { ...cacheRef.current, drafts: { ...cacheRef.current.drafts, [key]: { ...latest.draftSnapshot, photos: retained } } }
          : { ...cacheRef.current, answers: { ...cacheRef.current.answers, [active.id]: { ...cacheRef.current.answers[active.id], ...metadataAnswers } } };
        await persist(restored); cacheRef.current = restored; setCache(restored);
      });
      const latest = await getRentalSaveState(workOrderId);
      setSaves(latest.records); if (latest.result) applyResult(latest.result);
      setError('Your answer is back in the form. Review it against the latest job before saving again.');
      if (page !== 'metadata') setPage('answer');
    });
  }
  async function openPhotoRemovalReview(record: RentalSaveRecord) {
    await perform('review-photo', async () => {
      setPhotoRemovalNotice('');
      if (!online) throw new Error('Reconnect to load this photo. Your answers and photos are saved.');
      const latest = await loadRentalResult(workOrderId);
      const state = await getRentalSaveState(workOrderId);
      applyResult(latest); setSaves(state.records);
      const pending = state.records.find((entry) => entry.id === record.id && entry.photoRemoval);
      if (!pending || pending.status === 'succeeded') { setPage('review'); setPhotoRemovalNotice(`Photo removal is resolved. Tap ${finishActionLabel}.`); return; }
      setModuleId(pending.module.id); setPhotoRemovalReviewId(pending.id); setPage('photo-removal');
    });
  }
  async function resolveReviewedPhotoRemoval(decision: 'remove' | 'keep') {
    if (!removalReview) return;
    await perform('resolve-photo', async () => {
      if (!online) throw new Error('Reconnect to confirm this photo choice. Your answers and photos are saved.');
      const resolution = await resolveRentalPhotoRemoval(removalReview.id, decision, data);
      void processRentalSaveQueue(workOrderId).catch(() => { /* The retained queue error appears with its recovery action. */ });
      const state = await getRentalSaveState(workOrderId);
      setSaves(state.records); if (state.result) applyResult(state.result);
      if (state.records.some((entry) => entry.id === removalReview.id && entry.status === 'conflict')) {
        setError('This photo could not be removed. Open its preview again, or choose Keep this photo to cancel the removal.'); return;
      }
      setPhotoRemovalReviewId(''); setPage('review');
      setPhotoRemovalNotice(resolution === 'cancelled' ? `Photo removal cancelled. Tap ${finishActionLabel}.`
        : state.records.some((entry) => entry.id === removalReview.id && entry.status !== 'succeeded')
          ? `Photo removal is saved and will sync. Tap ${finishActionLabel}.` : `Photo removed. Tap ${finishActionLabel}.`);
    });
  }
  function openQueuedAnswer(record: RentalSaveRecord) {
    if (record.photoRemoval) { void openPhotoRemovalReview(record); return; }
    const assessmentModule = data.modules?.find((entry) => entry.id === record.body.moduleId);
    if (!assessmentModule) return;
    setModuleId(assessmentModule.id);
    if (record.body.action === 'save_module_answers') {
      if (record.body.answers && typeof record.body.answers === 'object' && 'roomRoster' in record.body.answers) { setPage('categories'); setError(record.error); return; }
      const fields = assessmentModule.template.metadataFields.map(rentalAssessorMetadataField).filter((entry) => entry.key !== 'roomRoster'
        && entry.phase !== 'profile' && entry.source !== 'team_profile' && entry.source !== 'automatic'
        && !['coverageConfirmed', 'assessorDeclaration'].includes(entry.key)
        && !(assessmentModule.key === 'minimum_standards' && entry.key === 'credentialConfirmed'));
      const fieldKey = Object.keys(record.body.answers || {})[0];
      setMetadataIndex(Math.max(0, fields.findIndex((entry) => entry.key === fieldKey))); setPage('metadata');
    } else {
      const section = assessmentModule.template.sections.find((entry) => entry.key === record.body.sectionKey);
      if (!section) return;
      setCursor({ sectionKey: section.key, checkIndex: Math.max(0, section.checks.findIndex((entry) => entry.key === record.body.checkKey)), instanceKey: String(record.body.instanceKey || 'property') });
      setPage('answer');
    }
    setError('');
  }
  function openCompletionIssue(blockerKey: string) {
    if (!active) return;
    const target = rentalCompletionTarget(active, data.items || [], blockerKey);
    if (target?.kind === 'check') {
      const group = sections.find((entry) => entry.key === target.sectionKey);
      if (group) openCheck(group, target.checkIndex, target.instanceKey);
    } else if (target?.kind === 'metadata') {
      const index = metadata.findIndex((entry) => entry.key === target.fieldKey);
      if (index >= 0) { setMetadataIndex(index); setPage('metadata'); setError(''); }
      else setError('Finish the remaining checks and let their photos sync. The final declaration will then be ready.');
    } else setError(data.completion?.[active.id]?.blockers.find((entry) => entry.key === blockerKey)?.label || 'Review the property checks before finishing.');
  }
  async function finishAssessment() {
    if (!active) return;
    const conflict = pendingSaves.find((entry) => !entry.finish && entry.status === 'conflict' && (issueReport || entry.module.id === active.id));
    if (conflict?.photoRemoval) { await openPhotoRemovalReview(conflict); return; }
    if (finishRequest && finishRequest.status !== 'conflict') {
      void processRentalSaveQueue(workOrderId).catch(() => { /* Sync displays the retained error. */ });
      return;
    }
    if (earlierDrafts.some(([draftKey]) => draftKey.endsWith(':property'))) {
      setError('An earlier saved answer needs review. Use the saved-answer button below.'); return;
    }
    if (conflict) { openQueuedAnswer(conflict); setError('Check this saved answer, then tap Edit saved answer to correct it before finishing.'); return; }
    const blockers = completionBlockers;
    if (blockers.length) { setError('Finish needs this answer: ' + blockers[0].label + ' Tap the answer above to complete it.'); return; }
    if (activeHasDraft) { setError('An answer has unsaved changes. Open the saved-answer button below and press Next to save it.'); return; }
    if (unfinishedMetadata(active, cache, saves).length) { setError('Save the property details before finishing. Use Review property details below.'); return; }
    if (data.correction && issueReport && !report && data.deliveryReview?.status !== 'held' && !canEmailReport) {
      setError('Check the customer email and your report access before resubmitting. Your changes are saved.');
      return;
    }
    const email = canEmailReport;
    Alert.alert(data.correction && issueReport && !data.inspection?.issuedReportId ? `${revisionLabel}?`
      : email ? 'Finish and email report?' : issueReport ? 'Finish assessment?' : `Finish ${active.title}?`,
      'I have checked the property, recorded areas I could not access, and confirm this assessment is complete and accurate to the best of my knowledge.'
      + (credentialConfirmation ? `\n\n${credentialConfirmation.label}` : '')
      + (email ? `\n\nThe completed report will be emailed to ${data.deliveryRecipient!.email} after its photos sync.` : issueReport ? '\n\nYour finish request will be saved on this phone and completed after photos sync.' : '\n\nThis finishes the selected assessment only. Complete the remaining assessments before creating the report.'), [
      { text: 'Review', style: 'cancel' },
      { text: email ? 'Confirm and email' : 'Confirm and finish', onPress: () => void perform('complete', async () => {
        await persist();
        const record = await enqueueRentalFinish({ workOrderId, module: active, reviewed: data, email, issueReport, confirmCredential: Boolean(credentialConfirmation), recipientEmail: data.deliveryRecipient?.email || '' });
        if (issueReport) timing.markCompleted();
        setSaves((current) => [...current.filter((entry) => entry.id !== record.id), record]);
        setPage('review');
        void onChanged().catch(() => { /* The durable finish request remains in Sync. */ });
      }) },
    ]);
  }
  function previous() {
    if (page === 'photo-removal') { setPage('review'); return; }
    setError('');
    if (page === 'metadata' && field?.key === 'homeStarCommissioned' && firstSetupModuleId === active?.id) { setFirstSetupModuleId(''); return setPage('categories'); }
    if (page === 'safety') return setPage(check?.responseType === 'outcome' ? 'answer' : 'finding');
    if (page === 'finding') { if (check?.responseType !== 'outcome' && responseFields.length) { setDetailIndex(responseFields.length - 1); return setPage('details'); } return setPage('answer'); }
    if (page === 'details') { if (detailIndex > 0) return setDetailIndex(detailIndex - 1); return setPage('answer'); }
    if (page === 'metadata' && metadataIndex > 0) return setMetadataIndex(metadataIndex - 1);
    if (page === 'answer' && section) {
      if (active?.key !== 'minimum_standards' && check?.repeatBy !== 'property') {
        const entries = repeatInstances(section, cursor.checkIndex);
        const index = entries.findIndex((entry) => entry.value === cursor.instanceKey);
        if (index > 0) return openCheck(section, cursor.checkIndex, entries[index - 1].value);
      }
      const stepIndex = propertySteps.findIndex((entry) => entry.section.key === section.key && entry.checkIndex === cursor.checkIndex);
      const prior = propertySteps[stepIndex - 1];
      if (prior) return openCheck(prior.section, prior.checkIndex);
    }
    setPage('categories');
  }
  // The form is inside the job route. Replaying the native back action would
  // remove that entire route, skipping both its sections and the job overview.
  usePreventRemove(true, () => backToSectionsOrJob());
  return <View style={styles.shell}>
    <WorkTimeStatus />
    <View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel={page === 'categories' ? 'Back to job' : 'Back to assessment sections'} disabled={page === 'categories' && Boolean(busy)} onPress={backToSectionsOrJob} style={styles.job}><MaterialCommunityIcons name="arrow-left" size={22} color={colours.green} /><Text style={styles.link}>{page === 'categories' ? 'Job' : 'Sections'}</Text></Pressable><Text style={styles.reference}>{data.inspection?.inspectionNumber || summary.inspectionNumber}</Text><Text style={styles.status}>{busy ? 'Saving on phone...' : saveStatus || (hasDraft ? 'Draft on phone' : 'Saved')}</Text></View>
    <KeyboardAwareScrollView ref={scroll} style={styles.scroll} contentContainerStyle={styles.content}
      keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
      {!loaded ? <Text style={styles.body}>Opening assessment...</Text> : !active ? <Text style={styles.body}>{error || (!online ? 'Reconnect once to open this assessment. Your draft is saved on this phone.' : 'This assessment is not available.')}</Text> : <>
      {!online ? <Text style={styles.small}>Working offline. Answers and photos stay on this phone and sync when reception returns.</Text> : null}
      {report ? <Text style={styles.body}>V{reportVersion} · Completed</Text>
        : data.correction ? <Text style={styles.body}>Editing V{reportVersion}. The previous report stays on file.</Text> : null}
      {data.deliveryReview?.status === 'held' ? <Text style={styles.small}>The business owner has paused email for review. You can still save the report.</Text> : null}
      {data.correction && data.permissions?.canEdit && page === 'categories' ? <FieldButton variant="quiet" disabled={Boolean(busy) || !online || pendingSaves.length > 0} onPress={discardCorrectionDraft}>Discard correction draft</FieldButton> : null}
      {report && data.permissions?.canCorrectReport ? <FieldButton variant="secondary" disabled={Boolean(busy) || !online || hasDraft || pendingSaves.length > 0} loading={busy === 'correct-report'} onPress={() => void editIssuedReport()}>Edit report</FieldButton> : null}
      {report && !data.permissions?.canCorrectReport ? <Text style={styles.small}>Only the assigned assessor with form and report access can edit this report.</Text> : null}
      {canReopenCompleted ? <View style={styles.syncNotice}>
        <Text style={styles.body}>This assessment is complete. Edit answers to reopen it, then finish again after your changes. Saved answers and photos stay attached.</Text>
        <FieldButton variant="secondary" disabled={Boolean(busy) || !online || hasDraft || pendingSaves.length > 0} loading={busy === 'reopen'} onPress={() => void editCompletedAnswers()}>Edit answers</FieldButton>
      </View> : null}
      {pendingSaves.length ? <View style={styles.syncNotice}><Text style={styles.small}>{pendingSaves.some((entry) => entry.photoRemoval && entry.status === 'conflict') ? 'Your answers are saved. A photo removal needs your choice before you can finish.' : finishRequest ? 'Your finish request is saved. You can return to the job while it completes.' : `${pendingSaves.length} saved ${pendingSaves.length === 1 ? 'answer' : 'answers'}. You can keep assessing while they sync.`}{pendingPhotos ? ` ${pendingPhotos} ${pendingPhotos === 1 ? 'photo remains' : 'photos remain'} on this phone until linked to the report.` : ''}</Text>
        {pendingSaves.filter((entry) => entry.error).slice(0, 1).map((record) => <View key={record.id}><Text accessibilityRole="alert" style={styles.error}>{record.photoRemoval && record.status === 'conflict' ? 'A photo has not been removed yet. Choose Remove or Keep before finishing.' : record.error}</Text>
          {page !== 'photo-removal' ? <FieldButton variant="quiet" disabled={Boolean(busy)} onPress={() => record.finish ? setPage('review') : openQueuedAnswer(record)}>{record.finish ? 'Review finish request' : record.photoRemoval ? 'Choose what to do with this photo' : 'Open saved answer'}</FieldButton> : null}
          {record.status !== 'conflict' ? <FieldButton variant="quiet" disabled={!online} onPress={() => { void processRentalSaveQueue(workOrderId).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not sync. Your answers remain on this phone.')); }}>Retry sync</FieldButton> : null}
        </View>)}
      </View> : null}
      {page === 'review' && photoRemovalNotice ? <Text style={styles.body}>{photoRemovalNotice}</Text> : null}
      {page === 'photo-removal' ? <>
        <Text style={styles.title}>Remove or keep this photo?</Text>
        {removalCheck?.prompt || removalEvidence?.caption ? <Text style={styles.body}>{removalCheck?.prompt || removalEvidence?.caption}</Text> : null}
        <Text style={styles.body}>{removalAlreadyDone ? 'This photo has already been removed.' : removalEvidence || removalPhoto
          ? 'This is the photo you previously chose to remove. Preview it, then choose below. Your answers will stay saved.'
          : 'This photo could not be found. Cancel the removal to return to Finish. Your other photos stay saved.'}</Text>
        {removalEvidence || removalPhoto ? <View style={styles.pendingPhoto}>
          {removalPhoto?.uri ? <Image source={{ uri: removalPhoto.uri }} style={styles.thumbnail} alt="Photo selected for removal" accessibilityLabel="Photo selected for removal" /> : null}
          <FieldButton variant="secondary" disabled={Boolean(busy)} onPress={() => openPhotoPreview({ jobMediaId: removalEvidence?.jobMediaId || removalPhoto?.mediaId,
            uri: removalPhoto?.uri, contentType: removalEvidence?.contentType, title: 'Photo selected for removal' })}>Preview this photo</FieldButton>
        </View> : null}
        {removalAlreadyDone ? <FieldButton disabled={Boolean(busy) || !online} onPress={() => void resolveReviewedPhotoRemoval('keep')}>Return to Finish</FieldButton> : <>
          <FieldButton disabled={Boolean(busy) || !online || !canResolveRemoval} loading={busy === 'resolve-photo'} onPress={() => void resolveReviewedPhotoRemoval('remove')}>Remove this photo</FieldButton>
          <FieldButton variant="secondary" disabled={Boolean(busy) || !online} onPress={() => void resolveReviewedPhotoRemoval('keep')}>{removalEvidence || removalPhoto ? 'Keep this photo' : 'Cancel removal'}</FieldButton>
        </>}
      </> : page === 'categories' ? <>
        <Text style={styles.title}>{active.key === 'minimum_standards' ? RENTAL_ASSESSOR_TITLE : active.title}</Text>
        {data.modules && data.modules.length > 1 ? <FieldSelect label="Assessment" value={active.id} disabled={Boolean(busy)} options={data.modules.map((m) => ({ value: m.id, label: m.title }))} onChange={(id) => { setModuleId(id); selectedModuleId.current = id; setFirstSetupModuleId(''); openInitialSetup(data, saves, id); }} /> : null}
        {editable && !data.correction && active.key === 'minimum_standards' && (active.template.assessmentScope !== 'current_minimum_standards' || Number(active.template.templateVersion || 1) < RENTAL_ASSESSMENT_TEMPLATE_VERSION) ? <>
          <FieldButton disabled={Boolean(busy) || hasDraft || earlierDrafts.length > 0 || pendingSaves.length > 0 || !online} onPress={() => void perform('scope', async () => { await request({ action: 'set_assessment_scope', moduleId: active.id, scope: 'current_minimum_standards', expectedInspectionRevision: data.inspection?.revision, expectedModuleRevision: active.revision }); })}>{active.template.assessmentScope === 'current_minimum_standards' ? 'Update assessment questions' : 'Open the complete rental assessment'}</FieldButton>
          {hasDraft || earlierDrafts.length || pendingSaves.length ? <Text style={styles.small}>Finish or sync your edited answers before updating the assessment questions.</Text> : <Text style={styles.small}>Add the appliance and photo questions. Saved answers and evidence stay attached.</Text>}
        </> : null}
        <Text style={styles.body}>{data.correction
          ? 'Saved photos stay with their answers. Edit only what changed. Review any missing photos before finishing.'
          : 'Check the whole property once in each category. Add photos and total measurements where shown.'}</Text>
        {earlierItems.length || earlierDrafts.length ? <FieldButton variant="quiet" onPress={() => setPage('earlier')}>Earlier saved observations</FieldButton> : null}
        {sections.filter((entry) => propertySteps.some((step) => step.section.key === entry.key)).map((s) => {
          const steps = propertySteps.filter((step) => step.section.key === s.key);
          const count = steps.filter(({ checkIndex }) => { const c = s.checks[checkIndex];
          if (pendingSaves.some((entry) => entry.body.moduleId === active.id && entry.body.sectionKey === s.key && entry.body.checkKey === c.key && (active.key !== 'minimum_standards' || entry.body.instanceKey === 'property'))) return true;
          const entries = data.items?.filter((i) => i.moduleId === active.id && i.sectionKey === s.key && i.checkKey === c.key && (active.key !== 'minimum_standards' || i.instanceKey === 'property')) || [];
          const pending = activeDrafts.some(([draftKey]) => active.key === 'minimum_standards' ? draftKey === itemKey(active, { sectionKey: s.key, checkIndex, instanceKey: 'property' }) : draftKey.startsWith(draftPrefix(active) + [s.key, checkIndex].join(':') + ':'));
          return !pending && entries.length > 0 && entries.every((entry) => {
            const requirement = rentalAssessorEvidenceRequirement(c, entry.outcome, entry.response, version);
            const capture = rentalApplianceCapture(c.key, version, entry.outcome, entry.response);
            if (capture.blockers.length) return false;
            if (data.correction && data.retainedPhotoItemIds?.includes(entry.id)) return Boolean(entry.outcome);
            if (capture.photos.some((purpose) => !data.evidence?.some((e) => e.itemId === entry.id && e.status === 'active'
              && e.contentType.startsWith('image/') && e.purpose === purpose))) return false;
            return entry.outcome && (data.evidence?.filter((e) => e.itemId === entry.id && e.status === 'active').length || 0) >= requirement.minimumFiles
              && (data.evidence?.filter((e) => e.itemId === entry.id && e.status === 'active' && e.contentType.startsWith('image/')).length || 0) >= requirement.minimumPhotos;
          });
        }).length;
          return <Pressable key={s.key} disabled={Boolean(busy)} onPress={() => openCheck(s, steps[0].checkIndex)} style={styles.category}><MaterialCommunityIcons name={count === steps.length ? 'check-circle-outline' : 'camera-outline'} size={23} color={colours.green} /><View style={styles.flex}><Text style={styles.categoryTitle}>{s.title}</Text><Text style={styles.small}>{count}/{steps.length} recorded</Text></View><MaterialCommunityIcons name="chevron-right" size={24} color={colours.green} /></Pressable>; })}
        <FieldButton variant="secondary" disabled={Boolean(busy)} onPress={() => { setMetadataIndex(0); setPage(active.status === 'complete' || !metadata.length ? 'review' : 'metadata'); }}>Review and finish</FieldButton>
      </> : page === 'earlier' ? <>
        <Text style={styles.title}>Earlier saved observations</Text>
        <Text style={styles.body}>These records and their evidence are retained. The property checks are answered separately for the whole dwelling.</Text>
        {earlierDrafts.length ? <Text style={styles.small}>Earlier unfinished answers and photos remain on this phone. Use Finish saved answer to include them in the report.</Text> : null}
        {earlierDrafts.map(([draftKey, previousDraft]) => <FieldButton key={draftKey} variant="secondary" onPress={() => {
          const [sectionKey, index, ...instance] = draftKey.slice(draftPrefix(active).length).split(':');
          const group = active.template.sections.find((entry) => entry.key === sectionKey);
          if (group) openCheck(group, Number(index), instance.join(':'));
        }}>Finish saved answer: {previousDraft.locationLabel || 'Earlier observation'}</FieldButton>)}
        {earlierItems.map((entry) => <View key={entry.id} style={styles.photo}>
          <Text style={styles.label}>{entry.locationLabel || 'Earlier observation'} | {sections.find((group) => group.key === entry.sectionKey)?.title || entry.sectionKey}</Text>
          {active.template.historicalChecks?.find((previous) => previous.sectionKey === entry.sectionKey && previous.check.key === entry.checkKey)?.check.prompt ? <Text style={styles.small}>{active.template.historicalChecks.find((previous) => previous.sectionKey === entry.sectionKey && previous.check.key === entry.checkKey)?.check.prompt}</Text> : null}
          <Text style={styles.body}>{readable(entry.outcome)}{entry.publicNotes ? ': ' + entry.publicNotes : ''}</Text>
          {Object.entries(entry.response).filter(([responseKey, value]) => responseKey !== 'roomId' && value !== '' && value !== null).map(([responseKey, value]) => <Text key={responseKey} style={styles.small}>{readable(responseKey)}: {String(value)}</Text>)}
          {(data.evidence || []).filter((photo) => photo.itemId === entry.id && photo.status === 'active').map((photo) => <Text key={photo.id} style={styles.small}>Evidence retained: {photo.caption || photo.fileName}</Text>)}
        </View>)}
      </> : page === 'metadata' && field ? <>
        <Text style={styles.small}>{firstSetupModuleId === active.id && field.key === 'homeStarCommissioned' ? 'Start the assessment' : field.phase === 'final' ? 'Final declaration' : 'Property details'} · {metadataIndex + 1} of {metadata.length}</Text>
        <Text style={styles.title}>{active.key === 'minimum_standards' && field.key === 'coverageConfirmed' ? 'I have checked the property and recorded any areas I could not access.' : field.label}</Text>
        {field.help ? <Text style={styles.body}>{field.help}</Text> : null}
        {field.key === 'areasNotAccessed' && accessSuggestion && !String(answers[field.key] || '').trim() ? <FieldButton variant="secondary" disabled={!editable || Boolean(busy) || Boolean(queuedMetadata)} onPress={() => changeAnswer(field.key, accessSuggestion)}>Use recorded access limitations</FieldButton> : null}
        {field.type === 'checkbox' ? field.key === 'homeStarCommissioned' ? <View style={styles.options}>
          <FieldButton variant={answers[field.key] === true ? 'primary' : 'secondary'} disabled={!editable || Boolean(busy) || Boolean(queuedMetadata)} onPress={() => changeAnswer(field.key, true)}>Yes</FieldButton>
          <FieldButton variant={answers[field.key] !== true ? 'primary' : 'secondary'} disabled={!editable || Boolean(busy) || Boolean(queuedMetadata)} onPress={() => changeAnswer(field.key, false)}>No</FieldButton>
        </View> : <FieldButton variant={answers[field.key] === true ? 'primary' : 'secondary'} disabled={!editable || Boolean(busy) || Boolean(queuedMetadata)} onPress={() => changeAnswer(field.key, answers[field.key] !== true)}>{answers[field.key] === true ? 'Confirmed' : 'I confirm'}</FieldButton>
          : field.type === 'select' ? field.options.map((option) => <Pressable key={option.value} disabled={!editable || Boolean(busy) || Boolean(queuedMetadata)} onPress={() => changeAnswer(field.key, option.value)} style={[styles.category, answers[field.key] === option.value && styles.selected]}><Text style={styles.categoryTitle}>{option.label}</Text></Pressable>)
          : field.type === 'date' ? <FieldDatePicker label="Date" value={String(answers[field.key] || '')} disabled={!editable || Boolean(busy) || Boolean(queuedMetadata)} onChange={(value) => changeAnswer(field.key, value)} />
          : <TextInput editable={editable && !busy && !queuedMetadata} style={[styles.input, field.type === 'textarea' && styles.notes]} placeholder={field.required ? 'Enter details' : 'Optional'} value={String(answers[field.key] || '')} onChangeText={(v) => changeAnswer(field.key, v)} multiline={field.type === 'textarea'} maxLength={4000} />}
      </> : page === 'review' ? <>
        <Text style={styles.title}>{report ? 'Assessment report' : 'Review and finish'}</Text>
        {activeDrafts.map(([draftKey, previousDraft]) => {
          const [sectionKey, index, ...instance] = draftKey.slice(draftPrefix(active).length).split(':');
          const group = active.template.sections.find((entry) => entry.key === sectionKey);
          return <FieldButton key={draftKey} variant="secondary" disabled={Boolean(busy)} onPress={() => {
            if (group) openCheck(group, Number(index), instance.join(':'));
            else setError('This saved answer belongs to an earlier form version. Its photos remain on this phone; contact support to recover it.');
          }}>Review saved answer: {group?.title || previousDraft.locationLabel || 'Earlier observation'}</FieldButton>;
        })}
        {unfinishedMetadata(active, cache, saves).length ? <FieldButton variant="secondary" disabled={Boolean(busy)} onPress={() => { setMetadataIndex(0); setPage('metadata'); }}>Review property details</FieldButton> : null}
        {active.status === 'complete' ? <Text style={styles.body}>{active.title} is complete.</Text> : null}
        {remainingModules.length ? <><Text style={styles.small}>Complete these assessments before creating and emailing the report:</Text>{remainingModules.map((assessmentModule) => <FieldButton key={assessmentModule.id} variant="secondary" disabled={Boolean(busy)} onPress={() => { setModuleId(assessmentModule.id); selectedModuleId.current = assessmentModule.id; setFirstSetupModuleId(''); setError(''); setPage('categories'); openInitialSetup(data, saves, assessmentModule.id); }}>{assessmentModule.title}</FieldButton>)}</> : null}
        {(active.template.metadataFields || []).map(rentalAssessorMetadataField).filter((f) => f.source === 'team_profile').map((f) => <Text key={f.key} style={styles.body}>{f.label}: {String(active.answers[f.key] || 'Not recorded in Team profile')}</Text>)}
        {active.status !== 'complete' ? <>
          {completionBlockers.map((blocker) => <FieldButton key={blocker.key} variant="secondary" disabled={Boolean(busy)} onPress={() => openCompletionIssue(blocker.key)}>{blocker.label}</FieldButton>)}
          {pendingSaves.length ? <Text style={styles.small}>Photos are saved on this phone. You can finish and leave this screen while they upload. If the app is closed, sync resumes when it can run again.</Text> : null}
          <FieldButton disabled={Boolean(busy)} loading={busy === 'complete'} onPress={() => void finishAssessment()}>{finishRequest && finishRequest.status !== 'conflict' ? 'Finish saved | Retry sync' : data.correction && issueReport ? revisionLabel : finishActionLabel}</FieldButton>
        </> : null}
        {!report && allComplete && data.permissions?.canIssue ? <FieldButton disabled={Boolean(busy)} loading={busy === 'complete'} onPress={() => void finishAssessment()}>{data.correction ? revisionLabel : canEmailReport ? 'Create and email report' : 'Create report'}</FieldButton> : null}
        {report && canEmailReport && data.reportDelivery?.status !== 'accepted' ? <FieldButton disabled={Boolean(busy)} loading={busy === 'complete'} onPress={() => void finishAssessment()}>{finishRequest ? 'Retry report email' : 'Email report to client'}</FieldButton> : null}
        {data.reportDelivery?.status === 'accepted' ? <Text style={styles.body}>Report email accepted for delivery{data.reportDelivery.recipientEmail ? ` to ${data.reportDelivery.recipientEmail}` : ''}.</Text> : null}
        {finishRequest ? <><Text style={styles.body}>{finishRequest.status === 'conflict' ? finishRequest.error : finishRequest.finish?.email ? `Finish is saved. The report will be emailed to ${finishRequest.finish.recipientEmail} when sync and validation finish.` : 'Finish is saved and will complete when sync and validation finish.'}</Text><FieldButton variant="secondary" disabled={Boolean(busy)} onPress={() => void leave()}>Return to job</FieldButton></> : null}
        {report ? <><Text style={styles.body}>V{report.revision} · {report.reportNumber}</Text>{report.link?.shareUrl ? <><FieldButton onPress={() => void Share.share({ message: report.link?.shareUrl || '', url: report.link?.shareUrl })}>Share report</FieldButton><FieldButton variant="secondary" onPress={() => void Linking.openURL(report.link?.shareUrl || '')}>Open report</FieldButton></> : <Text style={styles.body}>The report is retained in this job. Ask the owner to manage its sharing link.</Text>}</> : null}
        {data.correction ? data.reports?.filter((entry) => entry.status === 'issued' && entry.id !== report?.id).map((entry) => <View key={entry.id}><Text style={styles.body}>V{entry.revision} · {entry.reportNumber}</Text>{entry.link?.shareUrl ? <FieldButton variant="secondary" onPress={() => void Linking.openURL(entry.link?.shareUrl || '')}>Open previous report</FieldButton> : <Text style={styles.small}>Retained in the job report history.</Text>}</View>) : null}
      </> : draft && item && section && check ? <>
        <Text style={styles.small}>{section.title + ' | ' + (cursor.checkIndex + 1) + ' of ' + section.checks.length}</Text>
        <Text style={styles.title}>{presentation?.prompt || check.prompt}</Text>
        {queuedAnswer ? <View style={styles.syncNotice}>
          <Text style={styles.body}>{queuedAnswer.status === 'conflict' ? 'This saved answer needs review. Restore it to change any answer or photo.' : 'This answer is saved on your phone and is waiting to sync.'}</Text>
          {canReviewQueuedAnswer ? <FieldButton disabled={Boolean(busy)} onPress={() => void reviewQueuedAnswer()}>Edit saved answer</FieldButton> : null}
        </View> : null}
        {presentation?.help ? <Text style={styles.small}>{presentation.help}</Text> : null}
        {page === 'answer' ? <>
          {active.key !== 'minimum_standards' && check.repeatBy !== 'property' ? <>
            {active.template.safetyVisitVersion === 1 && check.repeatBy !== 'property' ? <Text style={styles.small}>Use the same distinct location name in every check for this alarm or appliance.</Text> : null}
            {repeatInstances(section, cursor.checkIndex).length > 1 ? <FieldSelect label="Recorded appliances or items" value={cursor.instanceKey} disabled={Boolean(busy)} options={repeatInstances(section, cursor.checkIndex)} onChange={(instance) => openCheck(section, cursor.checkIndex, instance)} /> : null}
            <RentalTextField label="Appliance, circuit or alarm location" value={draft.locationLabel} editable={editable && !busy} onChange={(value) => change({ locationLabel: value })} />
          </> : null}
          {check.requiredPdfCount && editable ? <FieldButton disabled={Boolean(busy) || !online} onPress={() => void perform('professional-pdf', attachProfessionalPdf)}>Save answer and attach professional PDF</FieldButton> : null}
          {documents.filter((entry) => entry.itemId === item?.id).map((entry) => <View key={entry.id}><Text style={styles.small}>PDF retained: {entry.name}</Text><FieldButton disabled={Boolean(busy) || !online} onPress={() => void perform('professional-pdf', () => retryProfessionalPdf(entry))}>Retry retained PDF</FieldButton><FieldButton variant="quiet" disabled={Boolean(busy)} onPress={() => void perform('remove-pdf', async () => { await discardRentalDocument(workOrderId, entry.id); setDocuments(await pendingRentalDocuments(workOrderId)); })}>Remove retained PDF</FieldButton></View>)}
          {check.assessmentPhase === 'energy_readiness_2027' ? <Text style={styles.small}>2027 energy readiness · {check.trigger}</Text> : null}
          {!showerCheck && draft.outcome === 'specialist_verification_required' ? <Text style={styles.small}>Earlier result was not confirmed.{editable ? ' Select a result to update it.' : ''}</Text> : null}
          <View style={styles.options}>{(showerCheck ? RENTAL_SHOWER_CHOICES : presentation?.outcomeOptions || []).map((option) => <Pressable key={option.value} disabled={!editable || Boolean(busy)} onPress={() => change(showerCheck ? rentalShowerChoicePatch(check, option.value, draft.response, draft.publicNotes) : rentalAssessorOutcomePatch(check, option.value, draft.publicNotes))} style={[styles.option, (showerCheck ? rentalShowerChoiceValue(draft) : draft.outcome) === option.value && styles.selected]}><Text style={styles.categoryTitle}>{option.label}</Text></Pressable>)}</View>
          {draft.outcome === 'not_applicable' && check.key !== 'vents_2027_readiness' && !(check.key === 'window_operation_security' && rentalWindowIsFixed(draft.outcome, draft.publicNotes)) ? <RentalTextField label="Why does this not apply?" value={draft.publicNotes} editable={editable && !busy} onChange={(v) => change({ publicNotes: v })} /> : null}
          {check.credentialGate && !['assigned_assessor', 'qualified_assessor'].includes(check.credentialGate) ? <Text style={styles.small}>Only record a pass if the required credentials and evidence are available.</Text> : null}
          {check.responseType === 'outcome' && draft.outcome && draft.outcome !== 'not_applicable' ? <>
            {sharedObservation.recordedKeys.length ? <View style={styles.syncNotice}>
              <Text style={styles.small}>Equipment details already recorded{sharedObservation.recordedKeys.map((fieldKey) => String(draft.response[fieldKey] ?? '')).filter(Boolean).length ? ': ' + sharedObservation.recordedKeys.map((fieldKey) => String(draft.response[fieldKey] ?? '')).filter(Boolean).join(' · ') : '.'}</Text>
              <Pressable disabled={!editable || Boolean(busy)} onPress={() => setEditEquipmentKey(editEquipmentKey === key ? '' : key)}><Text style={styles.link}>{editEquipmentKey === key ? 'Keep recorded details' : 'Edit equipment details'}</Text></Pressable>
            </View> : null}
            {responseFields.map((responseField) => <RentalObservationInput key={responseField.key} field={responseField} value={draft.response[responseField.key]} editable={editable && !busy}
              onChange={(value) => change({ response: { ...draft.response, [responseField.key]: value } })} />)}
            {appliances.units.map((unit) => {
              const update = (field: string, value: string) => change({ response: rentalApplianceChange(draft.response, field, value) });
              return <View key={unit.status} style={styles.photo}>
                <Text style={styles.categoryTitle}>{unit.name}</Text>
                <FieldSelect label="Can the existing model number be identified?" disabled={!editable || Boolean(busy)}
                  options={unit.statuses.map((value) => ({ value, label: value }))} value={String(draft.response[unit.status] || '')} onChange={(value) => update(unit.status, value)} />
                {unit.identified && appliancePhoto(unit.labelPhoto)}
                {unit.identified && <RentalTextField label="Model number" maxLength={120} editable={editable && !busy}
                  value={String(draft.response[unit.model] || '')} onChange={(value) => update(unit.model, value)} />}
                {appliances.multiple && unit.present && <>
                  <RentalTextField label="Room or location" maxLength={120} editable={editable && !busy}
                    value={String(draft.response[unit.location] || '')} onChange={(value) => update(unit.location, value)} />
                  <FieldSelect label="Is this a reverse-cycle air conditioner (RCAC)?" disabled={!editable || Boolean(busy)}
                    options={['Yes', 'No', 'Unknown'].map((value) => ({ value, label: value }))} value={String(draft.response[unit.rcac] || '')} onChange={(value) => update(unit.rcac, value)} />
                </>}
              </View>;
            })}
            {appliances.canAdd && <FieldButton variant="secondary" disabled={!editable || Boolean(busy)} onPress={() =>
              change({ response: { ...draft.response, ['modelIdentified' + (appliances.units.length + 1)]: '' } })}>Add another appliance</FieldButton>}
            {appliances.units.length > 1 && <FieldButton variant="quiet" disabled={!editable || Boolean(busy)} onPress={() =>
              change({ response: removeLastRentalAppliance(draft.response) })}>Remove last appliance</FieldButton>}
            {appliances.photos.filter((purpose) => !appliances.units.some((unit) => unit.labelPhoto === purpose)).map(appliancePhoto)}
          </> : null}
          {check.responseType === 'outcome' && !simpleReview && RENTAL_ADVERSE_OUTCOMES.has(draft.outcome) ? <>
            <Text style={styles.label}>{rentalFindingDescriptionLabel(draft.outcome)}</Text>
            <View style={styles.options}>{findingChoices(draft.outcome).map((choice) => <Pressable key={choice} disabled={!editable || Boolean(busy)}
              onPress={() => change({ findingObservation: choice })} style={[styles.option, draft.findingObservation === choice && styles.selected]}><Text style={styles.categoryTitle}>{choice}</Text></Pressable>)}</View>
            <RentalTextField label="Additional details (optional)" value={draft.findingDescription} editable={editable && !busy} onChange={(value) => change({ findingDescription: value })} />
            <FieldButton variant={draft.severity === 'immediate_safety_risk' ? 'primary' : 'secondary'} disabled={!editable || Boolean(busy)} onPress={() => change({ severity: draft.severity === 'immediate_safety_risk' ? 'required' : 'immediate_safety_risk' })}>{draft.severity === 'immediate_safety_risk' ? 'Immediate danger flagged' : 'Flag an immediate danger'}</FieldButton>
          </> : null}
          <View style={styles.photo}>
            {retainedPhotos ? <Text style={styles.body}>Photos from the previous report are included. No retake needed.</Text>
              : photoRequirement.minimumFiles || photoRequirement.minimumPhotos ? photosReady
              ? <Text style={styles.body}>Evidence attached. Keep it or add more.</Text>
              : <><Text style={styles.body}>{photoRequirement.reason}</Text>
                {presentation?.photoGuidance || check.photoGuidance ? <Text style={styles.small}>{presentation?.photoGuidance || check.photoGuidance}</Text> : null}
                {editable && active.key === 'minimum_standards' && (data.correction || storedItem) ? <Text style={styles.small}>You can continue now and add missing evidence before finishing.</Text> : null}</>
              : <Text style={styles.small}>No photo required for this answer.</Text>}
            {photosReady ? <FieldButton variant="secondary" disabled={!editable || Boolean(busy)} onPress={() => choosePhotoSource()}>Add optional photo</FieldButton> : <>
              <FieldButton variant="secondary" disabled={!editable || Boolean(busy)} loading={busy === 'camera'} onPress={() => void capture()}>Take photo</FieldButton>
              <FieldButton variant="secondary" disabled={!editable || Boolean(busy)} loading={busy === 'gallery'} onPress={() => void capture('gallery')}>Upload from gallery</FieldButton>
              <FieldButton variant="secondary" disabled={!editable || Boolean(busy)} loading={busy === 'files'} onPress={() => void capture('files')}>Upload from Files</FieldButton>
            </>}
            {evidence.length || visiblePhotos.length || photoRequirement.minimumFiles || photoRequirement.minimumPhotos ? <Text style={styles.small}>{evidence.length} linked · {visiblePhotos.length} on this phone{photosReady ? '' : photoRequirement.minimumPhotos ? ' · ' + photoRequirement.minimumPhotos + ' photos required' : photoRequirement.minimumFiles ? ' · ' + photoRequirement.minimumFiles + ' evidence file required' : ''}</Text> : null}
          {evidence.filter((entry) => entry.contentType.startsWith('image/')).map((entry, index) => <View key={entry.id} style={styles.pendingPhoto}>
            <Text style={styles.label}>{entry.purpose || `Saved photo ${index + 1}`}</Text>
            {entry.capture?.capturedAtUtc ? <Text style={styles.small}>{entry.capture.source === 'in_app_camera' ? 'Taken ' : 'Added from device '}{new Date(entry.capture.capturedAtUtc).toLocaleString()}</Text> : null}
            {!entry.purpose && entry.caption ? <Text style={styles.small}>{entry.caption}</Text> : null}
            <FieldButton variant="secondary" onPress={() => openPhotoPreview({ jobMediaId: entry.jobMediaId, contentType: entry.contentType, title: `Saved photo ${index + 1}` })}>Preview photo</FieldButton>
            {editable && missingPurposes.length > 0 && !appliances.photos.includes(entry.purpose) ? missingPurposes.map((purpose) =>
              <FieldButton key={purpose} variant="secondary" disabled={!online || Boolean(busy) || photoChangesPending}
                onPress={() => reusePhoto(entry.jobMediaId, purpose)}>Use this photo for {purpose}</FieldButton>) : null}
            <FieldButton variant="quiet" disabled={!canRemovePhotos || Boolean(busy)} onPress={() => removeSavedPhoto(entry.id)}>Remove photo</FieldButton>
          </View>)}
          {removedPhotos.map((entry, index) => <View key={entry.id} style={styles.pendingPhoto}>
            <Text style={styles.label}>Removed photo {index + 1}</Text>
            <Text style={styles.small}>{entry.purpose || entry.caption || 'Previously attached to this answer'}</Text>
            <FieldButton variant="secondary" onPress={() => openPhotoPreview({ jobMediaId: entry.jobMediaId, contentType: entry.contentType, title: `Removed photo ${index + 1}` })}>Preview removed photo</FieldButton>
            <FieldButton variant="secondary" disabled={!online || Boolean(busy) || photoChangesPending} onPress={() => reusePhoto(entry.jobMediaId)}>Restore photo</FieldButton>
            {missingPurposes.filter((purpose) => purpose !== entry.purpose).map((purpose) =>
              <FieldButton key={purpose} variant="secondary" disabled={!online || Boolean(busy) || photoChangesPending}
                onPress={() => reusePhoto(entry.jobMediaId, purpose)}>Use this photo for {purpose}</FieldButton>)}
          </View>)}
          {editable && (removedPhotos.length || missingPurposes.length && evidence.length) && (!online || photoChangesPending)
            ? <Text style={styles.small}>Connect and sync saved answers to reuse a photo.</Text> : null}
          {visiblePhotos.map((p, index) => <View key={p.uri} style={styles.pendingPhoto}>
            {p.purpose ? <Text style={styles.label}>{p.purpose}</Text> : null}
            <Image source={{ uri: p.uri }} style={styles.thumbnail} alt={`Pending photo ${index + 1}`} accessibilityLabel={`Pending photo ${index + 1}`} />
            <FieldButton variant="secondary" onPress={() => openPhotoPreview({ jobMediaId: p.mediaId, uri: p.uri, title: `Photo on this phone ${index + 1}` })}>Preview photo</FieldButton>
            <Text style={styles.small}>Photo {index + 1} {p.source === 'native_file_upload' ? 'added from device' : 'saved'} {new Date(p.capture.captureObservedAtUtc).toLocaleTimeString()} · {p.mediaId ? 'Uploaded, ready to link' : p.location?.location.state === 'captured' ? 'GPS ' + Math.round(p.location.location.accuracyMetres || 0) + ' m' : p.locationPending ? 'Recording GPS; you can press Next' : 'GPS needs review; you can keep assessing'}</Text>
            {p.source === 'native_file_upload' ? <Text style={styles.small}>Time and location record when you added the file.</Text> : null}
            {editable && missingPurposes.length > 0 && !appliances.photos.includes(p.purpose || '') ? missingPurposes.map((purpose) =>
              <FieldButton key={purpose} variant="secondary" disabled={Boolean(busy)} onPress={() => void perform('reuse', () => updatePhoto(p.uri, { purpose }))}>Use this photo for {purpose}</FieldButton>) : null}
            {!p.mediaId && (p.location?.location.state !== 'captured' || p.location.location.accuracyMetres === null || p.location.location.accuracyMetres > 100 || p.location.location.mocked) ? <FieldButton variant="quiet" disabled={Boolean(busy)} onPress={() => void refreshPhotoGps(index)}>Retry GPS</FieldButton> : null}
            <FieldButton variant="quiet" disabled={!canRemovePhotos || Boolean(busy)} onPress={() => void removePhoto(p.uri)}>Remove pending photo</FieldButton>
          </View>)}</View>
          <Pressable onPress={() => setGuidanceOpen(!guidanceOpen)}><Text style={styles.link}>{guidanceOpen ? 'Hide guidance' : 'Standard and guidance'}</Text></Pressable>
          {guidanceOpen ? <><Text style={styles.body}>{check.help}</Text>{check.effectiveFrom ? <Text style={styles.small}>Applies from {check.effectiveFrom}. {check.trigger}</Text> : null}{check.sourceUrl ? <Pressable onPress={() => void Linking.openURL(check.sourceUrl || '')}><Text style={styles.link}>Official source</Text></Pressable> : null}{check.masterQuestion?.notes !== false && <RentalTextField label="Optional report note" value={draft.publicNotes} editable={editable && !busy} onChange={(v) => change({ publicNotes: v })} multiline />}</> : null}
          {active.key !== 'minimum_standards' && check.repeatBy !== 'property' ? <FieldButton variant="quiet" disabled={!editable || Boolean(busy)} onPress={() => void addServiceItem()}>Add another {readable(check.repeatBy)}</FieldButton> : null}
          {active.key !== 'minimum_standards' && check.repeatBy !== 'property' && !storedItem && !queuedAnswer && cache.drafts[key] && !draft.photos.length && !evidence.length ? <FieldButton variant="quiet" disabled={!editable || Boolean(busy)} onPress={() => Alert.alert('Discard unsaved item?', 'This removes this unfinished item from the draft.', [{ text: 'Keep item', style: 'cancel' }, { text: 'Discard item', style: 'destructive', onPress: () => void perform('discard', async () => {
            const currentDraft = cacheRef.current.drafts[key];
            if (!currentDraft || currentDraft.photos.length || (await getRentalSaveState(workOrderId)).records.some((record) => record.draftKey === key)) return;
            const nextCache = { ...cacheRef.current, drafts: { ...cacheRef.current.drafts } }; delete nextCache.drafts[key];
            await persist(nextCache); cacheRef.current = nextCache; setCache(nextCache); setPage('categories');
          }) }])}>Discard unsaved item</FieldButton> : null}
        </> : page === 'details' && detailField ? <>
          <Text style={styles.small}>Test details · {detailIndex + 1} of {responseFields.length}</Text>
          <RentalObservationInput field={detailField} value={draft.response[detailField.key]} editable={editable && !busy} onChange={(value) => change({ response: { ...draft.response, [detailField.key]: value } })} />
        </> : page === 'finding' ? <>
          <RentalTextField label={rentalFindingDescriptionLabel(draft.outcome)} value={draft.findingDescription} editable={editable && !busy} onChange={(v) => change({ findingDescription: v })} multiline />
          <Text style={styles.small}>A short description is enough. The photos and measurements already recorded will appear with this note in the report.</Text>
          <FieldButton variant={draft.severity === 'immediate_safety_risk' ? 'primary' : 'secondary'} disabled={!editable || Boolean(busy)} onPress={() => change({ severity: draft.severity === 'immediate_safety_risk' ? 'required' : 'immediate_safety_risk' })}>{draft.severity === 'immediate_safety_risk' ? 'Immediate danger flagged' : 'Flag an immediate danger'}</FieldButton>
        </> : page === 'safety' ? <>
          <RentalTextField label="What was done to make it safe?" value={draft.immediateAction} editable={editable && !busy} onChange={(v) => change({ immediateAction: v })} multiline />
          <FieldButton variant={draft.notified ? 'primary' : 'secondary'} disabled={!editable || Boolean(busy)} onPress={() => change({ notified: !draft.notified })}>{draft.notified ? 'Notification confirmed' : 'Confirm responsible people were notified'}</FieldButton>
        </> : null}
      </> : null}
      </>}
      {page === 'metadata' && queuedMetadata?.status === 'conflict' ? <FieldButton variant="secondary" disabled={Boolean(busy)} onPress={() => void reviewQueuedAnswer()}>Edit saved answer</FieldButton> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </KeyboardAwareScrollView>
    {page !== 'categories' ? <View style={[styles.footer, { paddingBottom: Math.max(12, insets.bottom) }]}><FieldButton variant="secondary" style={styles.flex} disabled={Boolean(busy)} onPress={previous}>Previous</FieldButton>
      {page === 'photo-removal' ? <FieldButton style={styles.flex} variant="secondary" disabled={Boolean(busy)} onPress={() => setPage('review')}>Back to Finish</FieldButton> : page === 'earlier' ? <FieldButton style={styles.flex} variant="secondary" onPress={() => setPage('categories')}>Sections</FieldButton> : page === 'metadata' ? <FieldButton style={styles.flex} disabled={Boolean(busy)} loading={busy === 'metadata'} onPress={() => { if (editable) void saveMetadata(); else if (metadataIndex + 1 < metadata.length) setMetadataIndex(metadataIndex + 1); else setPage('review'); }}>Next</FieldButton> : page === 'review' ? <FieldButton style={styles.flex} variant="secondary" onPress={() => setPage('categories')}>Sections</FieldButton> : <FieldButton style={styles.flex} disabled={Boolean(busy) || queuedAnswer?.status === 'syncing'} loading={busy === 'save' || busy === 'restore'} onPress={() => { if (canReviewQueuedAnswer) void reviewQueuedAnswer(); else void next(); }}>{canReviewQueuedAnswer ? 'Edit saved answer' : queuedAnswer?.status === 'syncing' ? 'Syncing answer...' : 'Next'}</FieldButton>}
    </View> : null}
    {photoPreview ? <RentalPhotoPreview photo={photoPreview.photo} owner={photoPreview.owner} online={online} onClose={closePhotoPreview} /> : null}
  </View>;
}
const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: colours.cream }, header: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderBottomWidth: 1, borderColor: colours.line },
  job: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }, reference: { flex: 1, color: colours.muted, fontSize: 12 }, status: { color: colours.muted, fontSize: 11 },
  scroll: { flex: 1 }, content: { padding: spacing.md, gap: 14, paddingBottom: 24 }, flex: { flex: 1 }, title: { color: colours.ink, fontSize: 21, fontWeight: '700', lineHeight: 28 },
  body: { color: colours.muted, fontSize: 14, lineHeight: 20 }, small: { color: colours.muted, fontSize: 12, lineHeight: 18 }, label: { color: colours.ink, fontWeight: '600' },
  field: { gap: 8 }, input: { color: colours.ink, backgroundColor: colours.surface, borderWidth: 1, borderColor: colours.line, borderRadius: radius.sm, padding: 12, minHeight: 48 },
  notes: { minHeight: 72, maxHeight: 120, textAlignVertical: 'top' }, category: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: colours.line, borderRadius: radius.sm, padding: 14, backgroundColor: colours.surface },
  categoryTitle: { color: colours.ink, fontSize: 15, fontWeight: '600' }, options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { minWidth: '46%', flexGrow: 1, flexBasis: '46%', minHeight: 54, justifyContent: 'center', padding: 12, borderRadius: radius.sm, borderWidth: 1, borderColor: colours.line, backgroundColor: colours.surface },
  selected: { borderColor: colours.green, backgroundColor: colours.mintStrong }, link: { color: colours.green, fontSize: 15, fontWeight: '600', paddingVertical: 8 },
  photo: { gap: 8, backgroundColor: colours.surface, padding: 12, borderRadius: radius.sm }, footer: { flexDirection: 'row', gap: 12, padding: 12, paddingBottom: 20, borderTopWidth: 1, borderColor: colours.line, backgroundColor: colours.forest },
  pendingPhoto: { gap: 4, borderTopWidth: 1, borderColor: colours.line, paddingTop: 10 }, thumbnail: { width: 120, height: 90, resizeMode: 'cover', borderRadius: radius.sm },
  syncNotice: { gap: 4, padding: 10, borderLeftWidth: 3, borderLeftColor: colours.green, backgroundColor: colours.surface },
  error: { color: colours.red, fontSize: 14, lineHeight: 20 },
});
