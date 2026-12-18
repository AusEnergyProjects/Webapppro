"use client";

import { useTradeBusinessFetch, useTradeSupportReadOnly } from "./TradeBusinessProvider";

import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { User } from "firebase/auth";
import { rentalApplianceCapture, rentalApplianceChange, removeLastRentalAppliance, RENTAL_QUOTATION_FIELDS, rentalQuotation, rentalAssessorFields, rentalFindingDescriptionLabel, rentalSharedObservationResponse, rentalObservationNumberIsValid, rentalObservationFieldIsVisible, rentalObservationBlockers } from "@/lib/rental-quotation.mjs";
import { RENTAL_ASSESSMENT_TEMPLATE_VERSION, rentalCheckIsReadiness } from "@/lib/trade-rental-assessment.mjs";
import { RENTAL_SHOWER_CHOICES, rentalAssessorSections, rentalShowerChoicePatch, rentalShowerChoiceValue, rentalAssessorCheckPresentation, rentalAssessorEvidenceRequirement, rentalAssessorOutcomePatch, rentalWindowIsFixed, rentalAssessorMetadataField } from "@/lib/rental-assessor-workflow.mjs";
import { chooseTradePhoto, prepareTradeEvidenceFile } from "./prepareTradeEvidenceFile";
import styles from "./TradeRentalInspectionPanel.module.css";
import { useFormTimeTracking, WorkTimeStatus } from "./TradeWorkTimeTracking";

type MetadataField = {
  key: string;
  label: string;
  type: "text" | "textarea" | "date" | "select" | "checkbox";
  required: boolean;
  help: string;
  placeholder: string;
  options: Array<{ value: string; label: string }>;
  phase?: string;
  source?: string;
};

type AssessmentCheck = {
  key: string;
  prompt: string;
  required: boolean;
  requiredEvidenceCount: number;
  responseType: string;
  requiredPdfCount?: number;
  repeatBy: string;
  photoGuidance: string;
  help: string;
  credentialGate: string;
  verificationBasis?: string;
  assessmentPhase?: string;
  trigger?: string;
  masterQuestion?: Pick<import("@/lib/rental-form-types").RentalQuestion, "notes" | "extras">;
  responseFields?: Array<{ key: string; label: string; required: boolean }>;
};

type AssessmentSection = {
  key: string;
  title: string;
  summary: string;
  checks: AssessmentCheck[];
};

type ModuleTemplate = {
  assessmentScope?: string;
  templateVersion?: number;
  key: string;
  title: string;
  credentialGate: string;
  reportBoundary: string;
  metadataFields: MetadataField[];
  sections: AssessmentSection[];
  historicalChecks?: Array<{ sectionKey: string; sectionTitle: string; sectionSummary: string; check: AssessmentCheck }>;
};

type AssessmentModule = {
  id: string;
  key: string;
  required: boolean;
  status: string;
  title: string;
  requiredCapability: string;
  template: ModuleTemplate;
  answers: Record<string, unknown>;
  revision: number;
  completedAt: string;
};

type AssessmentItem = {
  id: string;
  moduleId: string;
  itemKey: string;
  sectionKey: string;
  checkKey: string;
  instanceKey: string;
  locationLabel: string;
  outcome: string;
  response: Record<string, unknown>;
  publicNotes: string;
  internalNotes: string;
  requiredEvidenceCount: number;
  sortOrder: number;
  revision: number;
};

type AssessmentFinding = {
  id: string;
  moduleId: string;
  itemId: string;
  title: string;
  description: string;
  standardReference: string;
  status: string;
  severity: string;
  tradeCategory: string;
  recommendedAction: string;
  scopeSummary: string;
  quantityMilli: number;
  unitLabel: string;
  details: Record<string, unknown>;
  internalNotes: string;
  revision: number;
};

type AssessmentEvidence = {
  id: string;
  moduleId: string;
  itemId: string;
  jobMediaId: string;
  purpose: string;
  caption: string;
  status: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  capture: null | {
    source: string;
    capturedAtUtc: string;
    locationCaptured: boolean;
    latitude: number | null;
    longitude: number | null;
    accuracyMetres: number | null;
  };
};

type CompletionBlocker = { key: string; label: string };
type AppliancePhoto = { purpose: string; file: File };
type PendingPhotos = { revision: number; photos: AppliancePhoto[]; error: string };
type AssessmentItemDraft = { item: LocalItem; body: Record<string, unknown>; photos: AppliancePhoto[] };
type AssessmentItemDraftProvider = () => AssessmentItemDraft;
type AssessmentResult = {
  ok?: boolean;
  inspection?: {
    id: string;
    inspectionNumber: string;
    status: string;
    rulesEffectiveFrom: string;
    property: { property?: Record<string, unknown>; appointment?: Record<string, unknown> };
    assessor: Record<string, unknown>;
    revision: number;
  };
  modules?: AssessmentModule[];
  items?: AssessmentItem[];
  findings?: AssessmentFinding[];
  evidence?: AssessmentEvidence[];
  evidenceCounts?: Record<string, number>;
  evidenceBudget?: { usedBytes: number; maxBytes: number; remainingBytes: number };
  retainedPhotoItemIds?: string[];
  completion?: Record<string, { complete: boolean; blockers: CompletionBlocker[] }>;
  reports?: Array<{ id: string; reportNumber: string; revision: number; status: string; issuedAt: string; pdfSizeBytes: number;
    internalPdfUrl: string;
    link: null | { id: string; status: string; expiresAt: string; viewCount: number; downloadCount: number; shareUrl: string; pdfUrl: string } }>;
  issuedReport?: { reportId: string; reportNumber: string; issuedAt: string; expiresAt: string; shareUrl: string; pdfUrl: string };
  correction?: { id: string; sourceReportId: string; status: string } | null;
  permissions?: { canCorrectReport: boolean; canEdit: boolean; canIssue: boolean; canRevokeLink: boolean; isAssignedAssessor: boolean; canManageDeliveryReview: boolean; canCorrectReportFormatting: boolean };
  formattingRevisionPending?: boolean;
  deliveryReview?: { status: "held" | "released"; message: string } | null;
  deliveryRecipient?: { email: string; name: string } | null;
  reportDelivery?: { status: "held" | "accepted" | "sending" | "failed" | "reconciliation_required"; reportId: string; message: string; at?: string } | null;
  blockers?: CompletionBlocker[];
  error?: string;
};

type LocalItem = AssessmentItem & { localOnly?: boolean };
type AssessmentGroup = { key: string; title: string; summary: string; dwelling: boolean; entries: Array<{ section: AssessmentSection; check: AssessmentCheck }> };

function assessmentGroups(assessmentModule: AssessmentModule) {
  const dwelling = assessmentModule.key === "minimum_standards";
  return { groups: rentalAssessorSections(assessmentModule.template).map((section) => ({
    key: section.key, title: section.title,
    summary: dwelling ? "Answer once for the property. Add photos and total measurements where work is needed." : section.summary,
    dwelling, entries: section.checks.map((check) => ({ section, check })),
  })) };
}

function groupItems(group: AssessmentGroup, section: AssessmentSection, check: AssessmentCheck, items: AssessmentItem[]) {
  return items.filter((item) => item.sectionKey === section.key && item.checkKey === check.key
    && (!group.dwelling || item.instanceKey === "property"));
}

function earlierObservationItems(module: AssessmentModule, section: AssessmentSection, check: AssessmentCheck, items: AssessmentItem[]) {
  if (module.key !== "minimum_standards") return [];
  const earlier = items.filter((item) => item.sectionKey === section.key && item.checkKey === check.key && item.instanceKey !== "property")
    .map((item) => ({ item, section, check }));
  if (check.key === "showerhead_rating") {
    for (const sourceSection of module.template.sections) {
      const sourceCheck = sourceSection.checks.find((candidate) => candidate.key === "shower_2027_readiness");
      if (sourceCheck) earlier.push(...items.filter((item) => item.sectionKey === sourceSection.key && item.checkKey === sourceCheck.key)
        .map((item) => ({ item, section: sourceSection, check: sourceCheck })));
    }
  }
  if (section.checks[0]?.key === check.key) for (const previous of module.template.historicalChecks || []) {
    if (previous.sectionKey !== section.key) continue;
    const earlierSection = { key: previous.sectionKey, title: previous.sectionTitle, summary: previous.sectionSummary, checks: [previous.check] };
    earlier.push(...items.filter((item) => item.sectionKey === previous.sectionKey && item.checkKey === previous.check.key)
      .map((item) => ({ item, section: earlierSection, check: previous.check })));
  }
  return earlier;
}

function blockerSection(blocker: CompletionBlocker, groups: AssessmentGroup[], items: AssessmentItem[]) {
  if (blocker.key.includes("shower_2027_readiness")) {
    const mainShower = groups.find((group) => group.entries.some(({ check }) => check.key === "showerhead_rating"));
    if (mainShower) return mainShower.key;
  }
  const direct = groups.find((group) => group.entries.some(({ section, check }) => blocker.key === `check:${section.key}:${check.key}`));
  if (direct) return direct.key;
  const item = items.find((candidate) => candidate.itemKey && (blocker.key.endsWith(`:${candidate.itemKey}`) || blocker.key.includes(`:${candidate.itemKey}:`)));
  if (item?.checkKey === "shower_2027_readiness") {
    const mainShower = groups.find((group) => group.entries.some(({ check }) => check.key === "showerhead_rating"));
    if (mainShower) return mainShower.key;
  }
  return item ? groups.find((group) => group.entries.some(({ section, check }) => section.key === item.sectionKey && check.key === item.checkKey))?.key : undefined;
}
type FieldMedia = { id: string; fileName: string; createdAt: string };
type FieldUploadResult = { ok?: boolean; media?: FieldMedia[]; error?: string };

const severityOptions = [
  ["immediate_safety_risk", "Immediate safety risk"],
  ["urgent", "Urgent"],
  ["required", "Required work"],
  ["recommended", "Recommended improvement"],
  ["information", "Information only"],
] as const;


const adverseOutcomes = new Set([
  "does_not_meet",
  "specialist_verification_required",
  "not_accessible",
  "exemption_evidence_pending",
]);

function dateLabel(value: string) {
  if (!value) return "Not completed";
  return new Date(value).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Melbourne" });
}

function bytesLabel(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function browserEvidenceEnvelope(file: File) {
  const observed = new Date();
  const capture = {
    captureObservedAtUtc: observed.toISOString(),
    utcOffsetMinutes: -observed.getTimezoneOffset(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown",
  };
  if (!file.type.startsWith("image/")) {
    return {
      schemaVersion: 1,
      kind: "tlink-rental-inspection-document",
      captureSessionId: `capture-${crypto.randomUUID()}`,
      source: "web_file_upload",
      capture,
      location: { state: "not_required", observedAtUtc: "", latitude: null, longitude: null, accuracyMetres: null },
    };
  }
  if (!("geolocation" in navigator)) throw new Error("This browser cannot record the GPS location required for assessment photos. Use the TLink field app or a device with location enabled.");
  const position = await new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(
    resolve,
    (error) => {
      if (error.code === 1) return reject(new Error("Location access is off. Allow location for TLink in your browser settings and check that device location services are on. Then retry the photo."));
      if (error.code === 2) return reject(new Error("A GPS position is unavailable. Move to an area with a clearer signal and try the photo again."));
      if (error.code === 3) return reject(new Error("GPS took too long. Move to an open area and try the photo again."));
      return reject(new Error("The GPS location required for this assessment photo could not be recorded. Check location access and try again."));
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15_000,
    },
  ));
  if (!Number.isFinite(position.coords.accuracy) || position.coords.accuracy < 0 || position.coords.accuracy > 100) {
    throw new Error("The GPS position is not accurate enough for an assessment photo. Move to a clearer location and try again (100 m maximum).");
  }
  return {
    schemaVersion: 1,
    kind: "tlink-rental-inspection-photo",
    captureSessionId: `capture-${crypto.randomUUID()}`,
    source: "web_file_upload",
    capture,
    location: {
      state: "captured",
      observedAtUtc: new Date(position.timestamp).toISOString(),
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracyMetres: position.coords.accuracy,
      altitudeMetres: position.coords.altitude,
      altitudeAccuracyMetres: position.coords.altitudeAccuracy,
      headingDegrees: position.coords.heading,
      speedMetresPerSecond: position.coords.speed,
    },
    processing: {
      privacySafeDerivative: file.type.startsWith("image/"),
      exifCopied: false,
    },
  };
}

function propertyAddress(result: AssessmentResult) {
  const property = result.inspection?.property?.property || {};
  return [property.addressLine1, property.addressLine2, property.suburb, property.state, property.postcode]
    .filter(Boolean).join(", ");
}

function initialItem(module: AssessmentModule, section: AssessmentSection, check: AssessmentCheck): LocalItem {
  return {
    id: "",
    moduleId: module.id,
    itemKey: "",
    sectionKey: section.key,
    checkKey: check.key,
    instanceKey: module.key === "minimum_standards" || check.repeatBy === "property" ? "property" : "first",
    locationLabel: module.key === "minimum_standards" ? "Property" : "",
    outcome: "",
    response: {},
    publicNotes: "",
    internalNotes: "",
    requiredEvidenceCount: check.requiredEvidenceCount,
    sortOrder: 0,
    revision: 0,
    localOnly: true,
  };
}

function localRepeatedItem(module: AssessmentModule, section: AssessmentSection, check: AssessmentCheck): LocalItem {
  return {
    ...initialItem(module, section, check),
    instanceKey: crypto.randomUUID(),
  };
}

function metadataAnswerPatch(fields: MetadataField[], values: FormData, previous: Record<string, unknown>) {
  const answers: Record<string, unknown> = {};
  for (const field of fields) {
    const value = field.type === "checkbox" ? values.has(field.key) : String(values.get(field.key) || "");
    if (value !== (previous[field.key] ?? (field.type === "checkbox" ? false : ""))) answers[field.key] = value;
  }
  return answers;
}

function MetadataForm({ module, busy, readOnly, onSave, onDirtyChange, phase = "setup" }: {
  module: AssessmentModule;
  busy: boolean;
  readOnly: boolean;
  onSave: (answers: Record<string, unknown>) => Promise<void>;
  onDirtyChange?: (key: string, dirty: boolean) => void;
  phase?: "setup" | "final";
}) {
  const fields = useMemo(() => (module.template.metadataFields || []).map(rentalAssessorMetadataField)
    .filter((field) => field.source === "assessment" && field.phase === phase && !(module.key === "minimum_standards" && field.key === "credentialConfirmed"))
    .sort((a, b) => Number(b.key === "homeStarCommissioned") - Number(a.key === "homeStarCommissioned")), [module.template.metadataFields, module.key, phase]);
  const formRef = useRef<HTMLFormElement>(null);
  const dirtyKey = `${module.id}:${phase}`;
  useEffect(() => {
    if (readOnly) onDirtyChange?.(dirtyKey, false);
    else if (!busy && formRef.current) onDirtyChange?.(dirtyKey, Object.keys(metadataAnswerPatch(fields, new FormData(formRef.current), module.answers)).length > 0);
  }, [busy, dirtyKey, fields, module.answers, onDirtyChange, readOnly]);
  useEffect(() => () => onDirtyChange?.(dirtyKey, false), [dirtyKey, onDirtyChange]);
  if (!fields.length) return null;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const answers = metadataAnswerPatch(fields, values, module.answers);
    if (Object.keys(answers).length) await onSave(answers);
  }
  return <details id={`rental-${phase}-details`} className={styles.moduleDetails} open={phase === "final" || module.status === "not_started"}>
    <summary>
      <span>{phase === "final" ? "Finish the assessment" : "Property details"}</span>
      <strong>Review</strong>
    </summary>
    <form ref={formRef} onSubmit={submit} onChange={(event) => onDirtyChange?.(dirtyKey, Object.keys(metadataAnswerPatch(fields, new FormData(event.currentTarget), module.answers)).length > 0)} className={styles.metadataForm}>
      {fields.map((field) => {
        const value = module.answers[field.key];
        if (field.type === "checkbox") return <label className={styles.checkField} key={field.key}>
          <input type="checkbox" name={field.key} defaultChecked={value === true} disabled={readOnly || busy} />
          <span>{module.key === "minimum_standards" && field.key === "coverageConfirmed" ? "I have checked the property and recorded any areas I could not access." : field.label}{field.required ? " *" : ""}{field.help && <small>{field.help}</small>}</span>
        </label>;
        return <label key={field.key}>
          <span>{field.label}{field.required ? " *" : ""}</span>
          {field.type === "textarea"
            ? <textarea name={field.key} defaultValue={String(value || "")} rows={3} maxLength={4000} placeholder={field.placeholder} disabled={readOnly || busy} />
            : field.type === "select"
              ? <select name={field.key} defaultValue={String(value || "")} disabled={readOnly || busy}>
                <option value="">Choose one</option>
                {field.options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
              </select>
              : <input name={field.key} type={field.type} defaultValue={String(value || "")} maxLength={500} placeholder={field.placeholder} disabled={readOnly || busy} />}
          {field.help && <small>{field.help}</small>}
        </label>;
      })}
      {!readOnly && <button className={styles.primaryButton} disabled={busy}>{busy ? "Saving..." : phase === "final" ? "Save final declaration" : "Save property details"}</button>}
    </form>
  </details>;
}

function AssessmentItemCard({
  module,
  section,
  check,
  item,
  finding,
  evidence: questionFiles,
  retainedPhotos = false,
  observationCandidates,
  onObservationChange,
  busy,
  readOnly,
  onSave,
  onUpload,
  onPreviewPhoto,
  onUsePhoto,
  onUnlink,
  onDirtyChange,
  onRegisterDraft,
  historical = false,
}: {
  module: AssessmentModule;
  section: AssessmentSection;
  check: AssessmentCheck;
  item: LocalItem;
  finding?: AssessmentFinding;
  evidence: AssessmentEvidence[];
  retainedPhotos?: boolean;
  observationCandidates: AssessmentItem[];
  onObservationChange: (item: AssessmentItem) => void;
  busy: string;
  readOnly: boolean;
  onSave: (body: Record<string, unknown>, photos: AppliancePhoto[]) => Promise<void>;
  onUpload: (item: AssessmentItem, file: File, purpose: string) => Promise<boolean>;
  onPreviewPhoto?: (jobMediaId: string, signal: AbortSignal) => Promise<Blob>;
  onUsePhoto?: (photo: AssessmentEvidence, purpose: string) => Promise<void>;
  onUnlink: (item: AssessmentItem, evidenceId: string) => Promise<void>;
  onDirtyChange: (itemKey: string, dirty: boolean) => void;
  onRegisterDraft: (itemKey: string, provider: AssessmentItemDraftProvider | null) => void;
  historical?: boolean;
}) {
  const [outcome, setOutcome] = useState(item.outcome || "");
  const [publicNotes, setPublicNotes] = useState(finding?.description || item.publicNotes);
  const [severity, setSeverity] = useState(finding?.severity || "required");
  const isAdverse = adverseOutcomes.has(outcome);
  const simpleReview = check.key === "outlet_lighting_protection" && check.verificationBasis === "licensed_electrician_video_review";
  const readiness = rentalCheckIsReadiness(check, module.template.assessmentScope);
  const [responseValues, setResponseValues] = useState<Record<string, unknown>>(item.response);
  const presentation = rentalAssessorCheckPresentation(check, { assessmentScope: module.template.assessmentScope, outcome, publicNotes, response: responseValues });
  const fixedWindow = check.key === "window_operation_security" && rentalWindowIsFixed(outcome, publicNotes);
  const version = Number(module.template.templateVersion || 1);
  const quotation = rentalQuotation(finding?.details.quotation);
  const responseFields = rentalAssessorFields(check, { templateVersion: Number(module.template.templateVersion || 1) });
  const shower = ["showerhead_rating", "shower_2027_readiness"].includes(check.key);
  const [editEquipment, setEditEquipment] = useState(false);
  const dwelling = module.key === "minimum_standards";
  const [locationLabel, setLocationLabel] = useState(dwelling && !historical ? "Property" : item.locationLabel);
  const shared = rentalSharedObservationResponse({ target: { ...item, locationLabel },
    candidates: dwelling && !historical ? observationCandidates.map((candidate) => candidate.moduleId === module.id && candidate.instanceKey === "property" ? { ...candidate, locationLabel: "Property" } : candidate) : observationCandidates,
    currentResponse: responseValues });
  const capture = rentalApplianceCapture(check.key, version, outcome, shared.response);
  const evidenceRequirement = rentalAssessorEvidenceRequirement(check, outcome, shared.response, version);
  const evidence = questionFiles.filter(entry => entry.status === "active");
  const linkedPhotos = evidence.filter(entry => entry.contentType.startsWith("image/"));
  const attached = (purpose: string) => linkedPhotos.some(entry => entry.purpose === purpose);
  const photosReady = linkedPhotos.length > 0 && (retainedPhotos || linkedPhotos.length >= evidenceRequirement.minimumPhotos
    && capture.photos.every(attached));
  const photosOnly = module.key === "minimum_standards" && check.key === "ceiling_2027_readiness";
  const [selectedNames, setSelectedNames] = useState<Record<string, string>>({});
  const unassigned = questionFiles.filter(photo => photo.itemId === item.id && photo.jobMediaId
    && photo.contentType.startsWith("image/") && (photo.status === "superseded"
      || (photo.status === "active" && !capture.photos.includes(photo.purpose))));
  const [choice, setChoice] = useState<{ id: string; purpose: string } | null>(null);
  const [preview, setPreview] = useState<{ url: string; error: string } | null>(null);
  const chosen = unassigned.find(photo => photo.id === choice?.id);
  const chosenId = chosen?.jobMediaId;
  useEffect(() => {
    if (!onPreviewPhoto || !chosenId) return;
    const controller = new AbortController();
    let url = "";
    void onPreviewPhoto(chosenId, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setPreview({ url, error: "" });
    }).catch(() => {
      if (!controller.signal.aborted) setPreview({ url: "", error: "Could not open this photo. Try again." });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [chosenId, onPreviewPhoto, choice]);
  const equipmentFields = responseFields.filter((field) => field.shared);
  const equipmentKeys = equipmentFields.map((field) => field.key);
  if (version >= 5 && shared.response.model && !equipmentKeys.includes("model") && shared.recordedKeys.includes("model")) equipmentKeys.push("model");
  const hasRecordedEquipmentValue = (value: unknown) => typeof value === "number" ? Number.isFinite(value) : typeof value === "string" && Boolean(value.trim());
  const ownEquipmentRecorded = Boolean(item.id) && equipmentKeys.some((key) => hasRecordedEquipmentValue(item.response[key]));
  const recordedKeys = ownEquipmentRecorded ? equipmentFields.filter((field) => !field.captureVersion
    || hasRecordedEquipmentValue(item.response[field.key]) || shared.recordedKeys.includes(field.key)).map((field) => field.key) : shared.recordedKeys;
  const visibleFields = responseFields.filter((field) => {
    if (shower && field.key === "welsRating" || outcome === "not_applicable" && field.key.startsWith("extra_")) return false;
    const value = String(shared.response[field.key] ?? "").trim();
    if (field.shared && recordedKeys.includes(field.key) && !editEquipment) return false;
    if (field.legacy && (!historical || !value)) return false;
    return rentalObservationFieldIsVisible(field, { outcome, response: shared.response });
  });
  const needsSpecialistCredential = outcome === "meets" && ["licensed_electrician", "licensed_gasfitter", "suitably_qualified_smoke_alarm_worker"].includes(check.credentialGate)
    && check.credentialGate !== module.template.credentialGate;
  const repeated = !dwelling && check.repeatBy !== "property";
  const itemBusy = busy === `item:${item.instanceKey}`;
  const uploadBusy = busy === `upload:${item.id}`;
  const dirtyKey = item.id || `${module.id}:${section.key}:${check.key}:${item.instanceKey}`;
  const formRef = useRef<HTMLFormElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const photoUploadInFlight = useRef(false);
  const [uploadError, setUploadError] = useState(false);
  const [saveError, setSaveError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (saveError) errorRef.current?.focus();
  }, [saveError]);

  function responseFromForm(values: FormData) {
    const formLocation = String(values.get("locationLabel") ?? locationLabel).trim().replace(/\s+/g, " ").toLowerCase();
    const locationChanged = formLocation !== locationLabel.trim().replace(/\s+/g, " ").toLowerCase();
    const response: Record<string, unknown> = { ...(locationChanged ? responseValues : shared.response) };
    for (const field of responseFields) if (values.has(field.key) && !(locationChanged && field.shared && !Object.hasOwn(responseValues, field.key))) response[field.key] = String(values.get(field.key) || "");
    return response;
  }

  function appliancePhotos(form: HTMLFormElement) {
    const values = new FormData(form);
    return capture.photos.flatMap((purpose) => {
      const file = values.get(purpose);
      return !attached(purpose) && file instanceof File && file.name ? [{ purpose, file }] : [];
    });
  }

  function appliancePhoto(purpose: string) {
    if (retainedPhotos) return null;
    const linked = attached(purpose);
    const choosePhoto = (camera: boolean) => chooseTradePhoto(formRef.current?.elements.namedItem(purpose), camera);
    return <div className={styles.photoSlot} role="group" aria-label={purpose} key={purpose}>
      <strong>{purpose}{linked ? " (attached)" : ""}</strong>
      {!linked && !readOnly && <>
        {onPreviewPhoto && onUsePhoto && unassigned.length > 0 && <div className={styles.reusePhoto}>
          <span>Use a saved photo from this answer</span>
          {unassigned.map((photo, index) => <button key={photo.id} type="button" className={styles.secondaryButton}
            disabled={Boolean(busy)} onClick={() => { setPreview(null); setChoice({ id: photo.id, purpose }); }}>
            Preview {index + 1} · {photo.fileName}{photo.status === "superseded" ? " (removed)" : ""}
          </button>)}
          {choice?.purpose === purpose && chosen && (!preview ? <small role="status">Opening photo...</small>
            : preview.error ? <small role="alert">{preview.error}</small> : <>
              {/* Authenticated object URLs are local to this browser. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.url} alt={chosen.fileName} />
              <button type="button" className={styles.primaryButton} disabled={Boolean(busy)} onClick={async () => {
                try {
                  await onUsePhoto(chosen, purpose);
                  setChoice(null);
                  setSelectedNames({ ...selectedNames, [purpose]: "" });
                } catch (error) {
                  setSaveError(error instanceof Error ? error.message : "This photo could not be linked.");
                }
              }}>Use this photo</button>
            </>)}
        </div>}
        <input type="file" name={purpose} accept="image/*" hidden disabled={Boolean(busy)}
          onChange={event => setSelectedNames({ ...selectedNames, [purpose]: event.currentTarget.files?.[0]?.name || "" })} />
        <div className={styles.photoActions}>
          <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => choosePhoto(true)}>Take photo</button>
          <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => choosePhoto(false)}>Upload from device</button>
        </div>
        {selectedNames[purpose] && <small role="status">{selectedNames[purpose]} · Uploads on save</small>}
      </>}
    </div>;
  }

  function mutationBody(form: HTMLFormElement) {
    if (!form.reportValidity()) throw new Error("Finish the required fields in this answer before saving the section.");
    if (!outcome) throw new Error("Choose an assessment result before saving the section.");
    const values = new FormData(form);
    const response = responseFromForm(values);
    for (const field of responseFields) if (field.input === "number" && rentalObservationFieldIsVisible(field, { outcome, response }) && !rentalObservationNumberIsValid(response[field.key], field.key)) {
      throw new Error(field.step === 1
        ? `Enter a whole number between ${field.min} and ${field.max} ${field.unit} for ${field.label.toLowerCase()}.`
        : `Enter a valid number for ${field.label.toLowerCase()}.`);
    }
    if (needsSpecialistCredential && !dwelling) {
      response.credentialType = String(values.get("credentialType") || "");
      response.credentialNumber = String(values.get("credentialNumber") || "");
      response.credentialVerified = values.has("credentialVerified");
    }
    const findingBody = isAdverse && (!simpleReview || String(values.get("publicNotes") || "").trim()) ? {
      title: finding?.title || `${section.title}: ${readiness && outcome === "does_not_meet" ? "upgrade observation" : "assessment observation"}`,
      description: String(values.get("publicNotes") || ""),
      standardReference: finding?.standardReference || "",
      severity,
      tradeCategory: finding?.tradeCategory || "",
      recommendedAction: finding?.recommendedAction || "",
      scopeSummary: finding?.scopeSummary || "",
      quantityMilli: finding?.quantityMilli || 0,
      unitLabel: finding?.unitLabel || "each",
      internalNotes: String(values.get("findingInternalNotes") || ""),
      details: {
        ...finding?.details,
        quotation,
        immediateAction: String(values.get("immediateAction") || ""),
        responsiblePeopleNotified: values.has("responsiblePeopleNotified"),
        notificationRecipient: String(values.get("notificationRecipient") || ""),
        notificationTime: String(values.get("notificationTime") || ""),
      },
    } : undefined;
    const applianceIssues = rentalApplianceCapture(check.key, version, outcome, response).blockers;
    if (applianceIssues.length) throw new Error(applianceIssues[0]);
    const enforceQuoteCapture = Number(module.template.templateVersion || 0) >= 4;
    if (isAdverse || enforceQuoteCapture) {
      const blockers = rentalObservationBlockers({ checkKey: check.key, outcome, response, finding: findingBody, enforceQuoteCapture });
      if (blockers.length) throw new Error(blockers[0]);
    }
    return {
      action: "save_item",
      moduleId: module.id,
      expectedModuleRevision: module.revision,
      expectedItemRevision: item.revision,
      sectionKey: section.key,
      checkKey: check.key,
      instanceKey: item.instanceKey,
      locationLabel: dwelling && !historical ? "Property" : String(values.get("locationLabel") || locationLabel),
      outcome,
      response,
      publicNotes: isAdverse && !simpleReview ? item.publicNotes : String(values.get("publicNotes") || ""),
      internalNotes: String(values.get("internalNotes") || ""),
      sortOrder: item.sortOrder,
      finding: findingBody,
    };
  }

  useEffect(() => {
    const provider = () => {
      const form = formRef.current;
      if (!form) throw new Error("This assessment answer is not ready to save.");
      return { item, body: mutationBody(form), photos: appliancePhotos(form) };
    };
    onRegisterDraft(dirtyKey, provider);
    return () => onRegisterDraft(dirtyKey, null);
  });

  useEffect(() => () => onDirtyChange(dirtyKey, false), [dirtyKey, onDirtyChange]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await onSave(mutationBody(form), appliancePhotos(form));
      setSaveError("");
      onDirtyChange(dirtyKey, false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "The assessment answer could not be saved.");
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item.id) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const file = values.get("file");
    if (!(file instanceof File) || !file.name) return;
    const uploaded = await onUpload(item, file, String(values.get("purpose") || check.prompt));
    setUploadError(!uploaded);
    if (uploaded) form.reset();
  }

  async function uploadPickedPhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file || !item.id || readOnly || busy || photoUploadInFlight.current) return;
    photoUploadInFlight.current = true;
    try {
      const purpose = input.form ? String(new FormData(input.form).get("purpose") || check.prompt) : check.prompt;
      setUploadError(!await onUpload(item, file, purpose));
    } finally {
      input.value = "";
      photoUploadInFlight.current = false;
    }
  }

  const response = item.response || {};
  const reportNote = <label>
    <span>{isAdverse && !simpleReview ? rentalFindingDescriptionLabel(outcome) : "Report detail"}{isAdverse && !simpleReview || outcome === "not_applicable" ? " *" : ""}</span>
    <textarea name="publicNotes" required={isAdverse && !simpleReview || outcome === "not_applicable"} rows={2} maxLength={isAdverse ? 8000 : 4000} value={publicNotes} onChange={(event) => setPublicNotes(event.target.value)} placeholder={outcome === "not_applicable" ? "Why does this check not apply?" : "Briefly describe the issue and where it can be found."} disabled={readOnly} />
    <small>Included in the report for the agent, owner and trades.</small>
  </label>;
  return <article className={`${styles.itemCard} ${outcome ? styles.answered : ""}`}>
    <header>
      <div>
        <span>{historical ? `Earlier observation: ${item.locationLabel || "Location not recorded"}` : repeated ? "Item check" : "Property check"}{presentation.phaseLabel ? ` · ${presentation.phaseLabel}` : ""}</span>
        <h5>{presentation.prompt}</h5>
      </div>
      <strong>{item.id ? `Saved v${item.revision}` : "Not saved"}</strong>
    </header>
    <form ref={formRef} className={styles.itemForm} onSubmit={submit} onChange={(event) => {
      setSaveError("");
      onDirtyChange(dirtyKey, true);
      const values = new FormData(event.currentTarget);
      const response = responseFromForm(values);
      const choice = String(values.get("showerChoice") || "");
      const showerPatch = shower && choice ? rentalShowerChoicePatch(check, choice, response, publicNotes) : null;
      onObservationChange({ ...item, locationLabel: String(values.get("locationLabel") || locationLabel),
        outcome: showerPatch?.outcome || String(values.get("outcome") || outcome), response: showerPatch?.response || response,
        publicNotes: showerPatch?.publicNotes ?? publicNotes });
    }}>
      {dwelling ? <input type="hidden" name="locationLabel" value={locationLabel} /> : repeated && <label>
        <span>Exact location *</span>
        <input name="locationLabel" required value={locationLabel} onChange={(event) => setLocationLabel(event.target.value)} maxLength={300} placeholder="For example, Bedroom 2 north window" disabled={readOnly} />
      </label>}
      <fieldset className={styles.outcomes} disabled={readOnly}>
        <legend>{shower ? "WELS rating *" : "Result *"}</legend>
        {!shower && outcome === "specialist_verification_required" && <p>Earlier result was not confirmed.{!readOnly && " Select a result to update it."}</p>}
        {shower ? RENTAL_SHOWER_CHOICES.map(({ value, label }) => <label className={rentalShowerChoiceValue({ outcome, response: shared.response }) === value ? styles.selectedOutcome : ""} key={value}>
          <input type="radio" name="showerChoice" value={value} checked={rentalShowerChoiceValue({ outcome, response: shared.response }) === value} onChange={() => {
            const patch = rentalShowerChoicePatch(check, value, shared.response, publicNotes);
            setOutcome(patch.outcome);
            setResponseValues(patch.response);
            setPublicNotes(patch.publicNotes);
          }} />
          <span>{label}</span>
        </label>) : presentation.outcomeOptions.map(({ value, label }) => <label className={outcome === value ? styles.selectedOutcome : ""} key={value}>
          <input type="radio" name="outcome" value={value} checked={outcome === value} onChange={() => {
            const patch = rentalAssessorOutcomePatch(check, value, publicNotes);
            setOutcome(patch.outcome);
            if (patch.publicNotes !== undefined) setPublicNotes(patch.publicNotes);
          }} />
          <span>{label}</span>
        </label>)}
      </fieldset>

      <aside className={styles.guidance}>
        <strong>{retainedPhotos ? "Previous photos included. No retake needed." : evidenceRequirement.minimumFiles === 0 ? "Photos are optional for this answer" : photosReady && evidenceRequirement.minimumPhotos > 0 ? "Required photos attached" : "What to photograph"}</strong>
        {!retainedPhotos && (!photosReady || !evidenceRequirement.minimumPhotos) && <p>{evidenceRequirement.reason}</p>}
        <small>{presentation.help}</small>
      </aside>

      {fixedWindow ? <><input type="hidden" name="publicNotes" value={publicNotes} /><p>{publicNotes}</p></>
        : isAdverse && !simpleReview || outcome === "not_applicable" ? reportNote
          : check.masterQuestion?.notes === false ? null : <details className={styles.technicalDetails}><summary>Add a report note, optional</summary>{reportNote}</details>}

      {recordedKeys.length > 0 && <aside className={styles.guidance}>
        <strong>Equipment details already recorded</strong>
        <p>{equipmentKeys.map((key) => String(shared.response[key] || "")).filter(Boolean).join(" · ") || "Optional label details were left blank."}</p>
        {!readOnly && <button type="button" className={styles.secondaryButton} onClick={() => setEditEquipment((current) => !current)}>{editEquipment ? "Keep these details" : "Edit equipment details"}</button>}
      </aside>}
      <div className={styles.detailGrid}>{visibleFields.map((field) => {
        const value = String(shared.response[field.key] ?? "");
        const quoteRequired = field.requiredForQuote && Boolean(outcome) && !["not_applicable", "not_assessed"].includes(outcome);
        const required = field.required && (field.key.startsWith("extra_") || ["meets", "does_not_meet"].includes(outcome));
        const change = (next: string) => setResponseValues((current) => ({ ...current, [field.key]: next }));
        return <label key={field.key}><span>{field.label}{field.unit ? ` (${field.unit})` : ""}{required || quoteRequired ? " *" : ""}</span>
          {field.input === "select" ? <select name={field.key} aria-required={quoteRequired || undefined} value={value} onChange={(event) => change(event.target.value)} disabled={readOnly} required={required}>
            <option value="">{required || quoteRequired ? "Select an answer" : "Select if known"}</option>
            {value && !field.options?.some((option) => option.value === value) && <option value={value}>{value}</option>}
            {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select> : field.input === "textarea" ? <textarea name={field.key} rows={2} maxLength={500} value={value} onChange={(event) => change(event.target.value)} required={required} disabled={readOnly} />
            : <input name={field.key} aria-required={quoteRequired || undefined} type={field.input === "number" ? "number" : "text"} inputMode={field.step === 1 ? "numeric" : field.input === "number" ? "decimal" : undefined} min={field.input === "number" ? field.min ?? 0 : undefined} max={field.input === "number" ? field.max : undefined} step={field.input === "number" ? field.step ?? "any" : undefined} maxLength={500} value={value} onChange={(event) => change(event.target.value)} required={required} disabled={readOnly} />}
          {field.help && <small>{field.help}</small>}
        </label>;
      })}</div>
      {capture.units.map((unit) => {
        const update = (key: string, value: string) => setResponseValues(rentalApplianceChange(shared.response, key, value));
        return <fieldset key={unit.status} className={styles.detailGrid}>
          <legend>{unit.name}</legend>
          <label><span>Can the existing model number be identified?</span>
            <select required disabled={readOnly} name={unit.status} value={String(shared.response[unit.status] || "")} onChange={(event) => update(unit.status, event.target.value)}>
              <option value="">Select an answer</option>
              {unit.statuses.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          {unit.identified && appliancePhoto(unit.labelPhoto)}
          {unit.identified && <label><span>Model number</span><input name={unit.model} required disabled={readOnly} maxLength={120}
            value={String(shared.response[unit.model] || "")} onChange={(event) => update(unit.model, event.target.value)} /></label>}
          {capture.multiple && unit.present && <>
            <label><span>Room or location</span><input name={unit.location} required={capture.units.length > 1} disabled={readOnly} maxLength={120}
              value={String(shared.response[unit.location] || "")} onChange={(event) => update(unit.location, event.target.value)} /></label>
            <label><span>Is this a reverse-cycle air conditioner (RCAC)?</span>
              <select name={unit.rcac} required disabled={readOnly} value={String(shared.response[unit.rcac] || "")} onChange={(event) => update(unit.rcac, event.target.value)}>
                <option value="">Select an answer</option><option>Yes</option><option>No</option><option>Unknown</option>
              </select>
            </label>
          </>}
        </fieldset>;
      })}
      {capture.photos.length > 0 && <div className={styles.detailGrid}>
        {capture.photos.filter((purpose) => !capture.units.some((unit) => unit.labelPhoto === purpose)).map(appliancePhoto)}
        {!readOnly && !capture.photos.every(attached) && <small>Photos upload when you save. TLink records the time and location of the upload.</small>}
      </div>}
      {!readOnly && capture.canAdd && <button type="button" className={styles.secondaryButton} onClick={() => {
        setResponseValues({ ...shared.response, [`modelIdentified${capture.units.length + 1}`]: "" });
        onDirtyChange(dirtyKey, true);
      }}>Add another appliance</button>}
      {!readOnly && capture.units.length > 1 && <button type="button" className={styles.secondaryButton} onClick={() => {
        setResponseValues(removeLastRentalAppliance(shared.response));
        onDirtyChange(dirtyKey, true);
      }}>Remove last appliance</button>}
      {needsSpecialistCredential && dwelling && <p>Matching qualifications are taken from the assigned assessor’s Team profile. Attach the test or verification record supporting this result.</p>}
      {needsSpecialistCredential && !dwelling && <details className={styles.technicalDetails} open>
        <summary>Specialist verification used for this result</summary>
        <div className={styles.detailGrid}>
          <label><span>Specialist credential type</span><input name="credentialType" defaultValue={String(response.credentialType || "")} maxLength={500} disabled={readOnly} /></label>
          <label><span>Specialist credential number</span><input name="credentialNumber" defaultValue={String(response.credentialNumber || "")} maxLength={500} disabled={readOnly} /></label>
          <label className={styles.checkField}><input type="checkbox" name="credentialVerified" defaultChecked={response.credentialVerified === true} disabled={readOnly} /><span>I checked the specialist credential used for this result</span></label>
        </div>
      </details>}

      {isAdverse && !simpleReview && <section className={styles.findingFields}>
        <header><span>Observation</span><strong>{!photosReady && evidenceRequirement.minimumPhotos > 0 ? "Include an overview and close photo" : "Record what needs follow-up"}</strong></header>
        <div className={styles.detailGrid}>
          <label><span>Severity *</span><select name="severity" value={severity} onChange={(event) => setSeverity(event.target.value)} disabled={readOnly}>{severityOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
          <label><span>Finding status</span><input value={severity === "immediate_safety_risk" ? "Safety issue" : outcome === "does_not_meet" ? readiness ? "Upgrade planning" : "Does not meet this check" : presentation.outcomeOptions.find(option => option.value === outcome)?.label || "Result not confirmed"} readOnly aria-describedby={`status-${item.instanceKey}`} /><small id={`status-${item.instanceKey}`}>Set automatically from the assessment result and safety severity.</small></label>
        </div>
        <small>Record what you can safely see and measure. The trade uses your observations and photos to decide the work and prepare a quote.</small>
        {(finding?.scopeSummary || RENTAL_QUOTATION_FIELDS.some((field) => quotation[field.key])) && <details className={styles.technicalDetails}>
          <summary>Earlier recorded work details</summary>
          {finding?.scopeSummary && <p>{finding.scopeSummary}</p>}
          {RENTAL_QUOTATION_FIELDS.filter((field) => quotation[field.key]).map((field) => <p key={field.key}><strong>{field.label}</strong><br />{quotation[field.key]}</p>)}
        </details>}
        {severity === "immediate_safety_risk" && <aside className={styles.safetyStop}>
          <strong>Stop and make the situation safe</strong>
          <p>Do not leave this as a quote item only. Record the immediate action and who was told.</p>
          <label><span>Make-safe or isolation action *</span><textarea name="immediateAction" required rows={3} defaultValue={String(finding?.details.immediateAction || "")} maxLength={2000} disabled={readOnly} /></label>
          <label className={styles.checkField}><input type="checkbox" name="responsiblePeopleNotified" defaultChecked={finding?.details.responsiblePeopleNotified === true} disabled={readOnly} /><span>I notified the responsible people</span></label>
          <label><span>Who was notified</span><input name="notificationRecipient" defaultValue={String(finding?.details.notificationRecipient || "")} maxLength={500} disabled={readOnly} /></label>
          <label><span>When</span><input name="notificationTime" type="datetime-local" defaultValue={String(finding?.details.notificationTime || "")} disabled={readOnly} /></label>
        </aside>}
        <details className={styles.technicalDetails}><summary>Private finding note, optional</summary><label className={styles.internalField}><span>Internal finding note</span><textarea name="findingInternalNotes" rows={2} maxLength={4000} defaultValue={finding?.internalNotes || ""} disabled={readOnly} /><small>Private to your business. Never included in the public report or PDF.</small></label></details>
      </section>}

      <details className={styles.technicalDetails}><summary>Private assessment note, optional</summary><label className={styles.internalField}>
        <span>Internal assessment note</span>
        <textarea name="internalNotes" rows={2} maxLength={4000} defaultValue={item.internalNotes} placeholder="Private coordination, costing or follow-up notes" disabled={readOnly} />
        <small>Private to your business. Never included in the public report or PDF.</small>
      </label></details>
      {saveError && <p className={styles.safetyStop} role="alert" tabIndex={-1} ref={errorRef}>{saveError}</p>}
      {!readOnly && <button className={styles.primaryButton} disabled={itemBusy || !outcome}>{itemBusy ? "Saving..." : item.id ? "Save changes" : "Save this answer"}</button>}
    </form>

    <section className={styles.evidenceArea}>
      {uploadError && <p role="alert">File not attached. Check the upload message and try again.</p>}
      <header><div><span>Evidence</span><strong>{retainedPhotos ? "Included in this revision" : evidenceRequirement.minimumFiles === 0 ? `${evidence.length} optional file${evidence.length === 1 ? "" : "s"}` : `${evidence.length} of ${evidenceRequirement.minimumFiles} required file${evidenceRequirement.minimumFiles === 1 ? "" : "s"}`}</strong></div></header>
      {evidenceRequirement.minimumPhotos > 0 && !photosReady && <p>{linkedPhotos.length} of {evidenceRequirement.minimumPhotos} required photo{evidenceRequirement.minimumPhotos === 1 ? "" : "s"}. {evidenceRequirement.reason}</p>}
      {!photosReady && (evidenceRequirement.minimumFiles > 0 || evidenceRequirement.minimumPhotos > 0) && (presentation.photoGuidance || check.photoGuidance) && <p>{presentation.photoGuidance || check.photoGuidance}</p>}
      {evidence.length > 0 && <ul>{evidence.map((entry) => <li key={entry.id}><div><strong>{entry.fileName}</strong><small>{entry.caption || entry.purpose} | {bytesLabel(entry.sizeBytes)}</small>{entry.capture && <small>{entry.capture.source === "in_app_camera" ? "Captured" : "Uploaded"} {dateLabel(entry.capture.capturedAtUtc)}{entry.capture.locationCaptured && entry.capture.latitude !== null && entry.capture.longitude !== null && entry.capture.accuracyMetres !== null ? ` | GPS at ${entry.capture.source === "in_app_camera" ? "capture" : "upload"} ${entry.capture.latitude.toFixed(6)}, ${entry.capture.longitude.toFixed(6)} | accuracy ${Math.round(entry.capture.accuracyMetres)} m` : ""}</small>}</div>{!readOnly && <button type="button" disabled={Boolean(busy)} onClick={() => void onUnlink(item, entry.id)}>{busy === `unlink:${entry.id}` ? "Removing..." : entry.contentType.startsWith("image/") ? "Remove photo" : "Remove file"}</button>}</li>)}</ul>}
      {!item.id ? <p className={styles.saveFirst}>{evidenceRequirement.minimumFiles === 0 ? "Save this answer. You can add a photo later if it helps explain the observation." : "Save the answer first, then attach the required photo or document."}</p>
        : !readOnly && <form className={styles.uploadForm} onSubmit={upload}>
          <label><span>What this evidence shows</span><input name="purpose" defaultValue={check.prompt} maxLength={300} /></label>
          {!check.requiredPdfCount && <>
            <input ref={cameraInput} name="cameraPhoto" type="file" accept="image/*" capture="environment" hidden disabled={Boolean(busy)} onChange={event => void uploadPickedPhoto(event.currentTarget)} />
            <input ref={galleryInput} name="galleryPhoto" type="file" accept="image/*" hidden disabled={Boolean(busy)} onChange={event => void uploadPickedPhoto(event.currentTarget)} />
            <div className={styles.photoActions}>
              <button type="button" disabled={Boolean(busy)} onClick={() => cameraInput.current?.click()}>Take photo</button>
              <button type="button" disabled={Boolean(busy)} onClick={() => galleryInput.current?.click()}>Upload from device</button>
            </div>
            <small>A fresh device-reported GPS position within 100 metres is required for every assessment photo upload. TLink records the time, coordinates and accuracy in the issued report. These describe the upload and may differ from when and where the photo was taken.</small>
          </>}
          {!photosOnly && <details open={Boolean(check.requiredPdfCount)}>
            <summary>{check.requiredPdfCount ? "Professional report PDF" : "Add a PDF"}</summary>
            <label><span>Choose a PDF</span><input name="file" type="file" accept="application/pdf" required={Boolean(check.requiredPdfCount)} disabled={Boolean(busy)} /></label>
            <button type="submit" disabled={Boolean(busy)}>{check.requiredPdfCount ? "Attach professional PDF" : "Attach PDF"}</button>
          </details>}
          {uploadBusy && <p role="status">Uploading...</p>}
        </form>}
    </section>
  </article>;
}

export function TradeRentalInspectionPanel({ moduleId, user, workOrderId, readOnly = false, onChanged }: {
  moduleId?: string;
  user: User;
  workOrderId: string;
  readOnly?: boolean;
  onChanged?: () => Promise<void>;
}) {
  const fetch = useTradeBusinessFetch();
  const supportReadOnly = useTradeSupportReadOnly();
  const [data, setData] = useState<AssessmentResult>({ modules: [], items: [], findings: [], evidence: [], completion: {} });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [pendingPhotos, setPendingPhotos] = useState<Record<string, PendingPhotos>>({});
  const [deliveryCheckRequired, setDeliveryCheckRequired] = useState(false);
  const [status, setStatus] = useState("");
  const [revisionReason, setRevisionReason] = useState("");
  const [activeModuleId, setActiveModuleId] = useState("");
  const [activeSectionKey, setActiveSectionKey] = useState("");
  const sectionStart = useRef<HTMLDivElement>(null);
  function showSection(key: string) {
    setActiveSectionKey(key);
    window.requestAnimationFrame(() => {
      sectionStart.current?.scrollIntoView({ block: "start" });
      sectionStart.current?.focus({ preventScroll: true });
    });
  }
  const [localItems, setLocalItems] = useState<Record<string, LocalItem[]>>({});
  const [observationDrafts, setObservationDrafts] = useState<Record<string, AssessmentItem>>({});
  const [dirtyItems, setDirtyItems] = useState<Set<string>>(() => new Set());
  const [dirtyMetadata, setDirtyMetadata] = useState<Set<string>>(() => new Set());
  const markMetadataDirty = useCallback((key: string, dirty: boolean) => {
    setDirtyMetadata((current) => {
      if (current.has(key) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(key); else next.delete(key);
      return next;
    });
  }, []);
  const itemDraftProviders = useRef(new Map<string, AssessmentItemDraftProvider>());
  const recordObservation = useCallback((item: AssessmentItem) => {
    const key = `${item.moduleId}:${item.checkKey}:${item.instanceKey}`;
    setObservationDrafts((current) => ({ ...current, [key]: item }));
  }, []);
  const observationCandidates = [...(data.items || []), ...Object.values(observationDrafts).filter((draft) => !(data.items || []).some((saved) =>
    saved.moduleId === draft.moduleId && saved.checkKey === draft.checkKey && saved.instanceKey === draft.instanceKey && saved.revision > draft.revision))];

  const markItemDirty = useCallback((itemKey: string, dirty: boolean) => {
    setDirtyItems((current) => {
      const next = new Set(current);
      if (dirty) next.add(itemKey);
      else next.delete(itemKey);
      return next;
    });
  }, []);

  const registerItemDraft = useCallback((itemKey: string, provider: AssessmentItemDraftProvider | null) => {
    if (provider) itemDraftProviders.current.set(itemKey, provider);
    else itemDraftProviders.current.delete(itemKey);
  }, []);

  const load = useCallback(async () => {
    const token = await user.getIdToken();
    const response = await fetch(`/api/trade-rental-inspections?workOrderId=${encodeURIComponent(workOrderId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({})) as AssessmentResult;
    if (!response.ok || !result.ok) throw new Error(result.error || "The rental assessment could not be loaded.");
    setData(result);
    setDeliveryCheckRequired(false);
    setActiveModuleId((current) => current && result.modules?.some((module) => module.id === current)
      ? current : result.modules?.[0]?.id || "");
    return result;
  }, [fetch, user, workOrderId]);

  useEffect(() => {
    let active = true;
    const frame = window.requestAnimationFrame(() => {
      void load().catch((error) => active && setStatus(error instanceof Error ? error.message : "The rental assessment could not be loaded."))
        .finally(() => active && setLoading(false));
    });
    return () => { active = false; window.cancelAnimationFrame(frame); };
  }, [load]);

  const requestedModule = data.modules?.find(item => item.id === moduleId)?.id;
  useEffect(() => {
    if (!requestedModule) return;
    const frame = window.requestAnimationFrame(() => {
      setActiveModuleId(current => current === requestedModule ? current : requestedModule);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [requestedModule]);

  const activeModule = data.modules?.find((module) => module.id === activeModuleId) || data.modules?.[0];
  const sections = useMemo(() => rentalAssessorSections(activeModule?.template), [activeModule]);
  const activeItems = useMemo(() => (data.items || []).filter((item) => item.moduleId === activeModule?.id), [data.items, activeModule?.id]);
  const workflow = useMemo(() => activeModule ? assessmentGroups(activeModule) : { groups: [] }, [activeModule]);
  const activeSection = workflow.groups.find((section) => section.key === activeSectionKey);
  const canEdit = !readOnly && data.permissions?.canEdit === true;
  const timing = useFormTimeTracking({ formKind: "rental_inspection", formId: data.inspection?.id || "", workOrderId,
    pageKey: `${activeModule?.key || "inspection"}:${activeSection?.key || "metadata"}`, pageTitle: activeSection?.title || `${activeModule?.title || "Inspection"} details`,
    enabled: !loading && canEdit && activeModule?.status !== "complete", activateOnOpen: Boolean(activeSection) });
  const moduleCompletion = activeModule ? data.completion?.[activeModule.id] : undefined;
  const allModulesComplete = (data.modules || []).length > 0 && (data.modules || []).every((module) => module.status === "complete");
  const revising = Boolean(data.correction && data.correction.status !== "issued");
  const latestReport = revising ? undefined : data.reports?.find((report) => report.status === "issued");

  const progress = useMemo(() => {
    const allChecks = (data.modules || []).flatMap((assessmentModule) => {
      const items = (data.items || []).filter((item) => item.moduleId === assessmentModule.id);
      const { groups } = assessmentGroups(assessmentModule);
      return groups.flatMap((group) => group.entries.map(({ section, check }) => ({ assessed: groupItems(group, section, check, items).some((item) => item.outcome) })));
    });
    const assessed = allChecks.filter((check) => check.assessed).length;
    const completeModules = (data.modules || []).filter((module) => module.status === "complete").length;
    return { assessed, total: allChecks.length, completeModules, moduleTotal: data.modules?.length || 0,
      percent: allChecks.length ? Math.round(assessed / allChecks.length * 100) : 0 };
  }, [data.items, data.modules]);

  async function mutate(body: Record<string, unknown>, busyKey: string, success: string) {
    setBusy(busyKey);
    setStatus("Saving securely...");
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/trade-rental-inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ workOrderId, ...body }),
      });
      const result = await response.json().catch(() => ({})) as AssessmentResult;
      if (!response.ok || !result.ok) {
        const blockerText = result.blockers?.length ? ` ${result.blockers.map((blocker) => blocker.label).join(" ")}` : "";
        throw new Error(`${result.error || "The assessment could not be saved."}${blockerText}`);
      }
      setData(result);
      setStatus(success);
      await onChanged?.().catch(() => undefined);
      return result;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The assessment could not be saved.");
      throw error;
    } finally {
      setBusy("");
    }
  }

  async function saveMetadata(answers: Record<string, unknown>) {
    if (!activeModule) return;
    await mutate({ action: "save_module_answers", moduleId: activeModule.id, expectedRevision: activeModule.revision, answers }, `metadata:${activeModule.id}`, "Assessment details saved.");
  }

  async function saveItem(item: LocalItem, body: Record<string, unknown>, photos: AppliancePhoto[]) {
    if (item.id && pendingPhotos[item.id]?.revision === item.revision) {
      throw new Error("Retry or discard the pending photos before saving another change to this answer.");
    }
    const saved = await mutate(body, `item:${item.instanceKey}`, "Assessment answer saved.");
    if (photos.length) {
      setBusy("appliance-photos");
      try { await uploadAppliancePhotos(saved, item, photos); }
      catch (error) { setStatus(error instanceof Error ? `Answer saved. Photo upload failed. ${error.message}` : "Answer saved. Check the missing photos and attach them again."); }
      finally { setBusy(""); }
    }
    if (item.localOnly) {
      const key = `${item.moduleId}:${item.sectionKey}:${item.checkKey}`;
      setLocalItems((current) => ({ ...current, [key]: (current[key] || []).filter((candidate) => candidate.instanceKey !== item.instanceKey) }));
    }
  }

  async function uploadEvidence(item: AssessmentItem, file: File, purpose: string) {
    if (!activeModule) return false;
    setBusy(`upload:${item.id}`);
    setStatus("Uploading private assessment evidence...");
    try {
      await linkPhotoOrDocument(data, item, file, purpose);
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The evidence file could not be uploaded.");
      return false;
    }
    finally { setBusy(""); }
  }

  async function uploadAppliancePhotos(current: AssessmentResult, draft: LocalItem, photos: AppliancePhoto[]) {
    const item = current.items?.find((entry) => entry.moduleId === draft.moduleId && entry.sectionKey === draft.sectionKey
      && entry.checkKey === draft.checkKey && entry.instanceKey === draft.instanceKey);
    if (!item) throw new Error("Answer saved. Reload this assessment to attach the appliance photos.");
    for (const [index, { purpose, file }] of photos.entries()) {
      setStatus(`Uploading ${purpose}...`);
      try {
        current = await linkPhotoOrDocument(current, item, file, purpose);
      } catch (failure) {
        const error = failure instanceof Error ? failure.message : "Photo upload failed.";
        setPendingPhotos(previous => ({ ...previous, [item.id]: {
          revision: item.revision, photos: photos.slice(index), error,
        } }));
        throw failure;
      }
    }
    discardPendingPhotos(item.id);
    return current;
  }

  function discardPendingPhotos(id: string) {
    setPendingPhotos(previous => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }

  async function retryPhotos(item: LocalItem, pending: PendingPhotos) {
    if (busy || item.revision !== pending.revision) return;
    setBusy("appliance-photos");
    try { await uploadAppliancePhotos(data, item, pending.photos); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Photo upload failed."); }
    finally { setBusy(""); }
  }

  async function linkPhotoOrDocument(current: AssessmentResult, item: AssessmentItem, file: File, purpose: string) {
    const assessmentModule = current.modules?.find((entry) => entry.id === item.moduleId);
    if (!assessmentModule) throw new Error("Reload this assessment to attach evidence.");
    const preparedFile = await prepareTradeEvidenceFile(file);
    if (preparedFile.size > 8 * 1024 * 1024) throw new Error("Each evidence file must be no larger than 8 MB.");
    const usedBytes = current.evidenceBudget?.usedBytes || 0;
    const maxBytes = current.evidenceBudget?.maxBytes || 32 * 1024 * 1024;
    if (usedBytes + preparedFile.size > maxBytes) {
      throw new Error(`This assessment has ${bytesLabel(Math.max(0, maxBytes - usedBytes))} of evidence space left. Compress or remove another file before adding this one.`);
    }
    const token = await user.getIdToken();
    const evidenceEnvelope = await browserEvidenceEnvelope(preparedFile);
    const form = new FormData();
    form.set("workOrderId", workOrderId);
    form.set("category", "progress");
    form.set("caption", purpose);
    form.set("evidenceEnvelope", JSON.stringify(evidenceEnvelope));
    form.set("file", preparedFile);
    const uploadResponse = await fetch("/api/trade-field-work", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const uploadResult = await uploadResponse.json().catch(() => ({})) as FieldUploadResult;
    if (!uploadResponse.ok || !uploadResult.ok || !uploadResult.media?.[0]?.id) throw new Error(uploadResult.error || "The evidence file could not be uploaded.");
    const latest = uploadResult.media[0];
    const response = await fetch("/api/trade-rental-inspections", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ workOrderId, action: "link_evidence", itemId: item.id,
        jobMediaId: latest.id, purpose, expectedModuleRevision: assessmentModule.revision }),
    });
    const result = await response.json().catch(() => ({})) as AssessmentResult;
    if (!response.ok || !result.ok) {
      await fetch(`/api/trade-field-work?id=${encodeURIComponent(latest.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
      throw new Error(result.error || "The uploaded file could not be linked to this answer.");
    }
    setData(result);
    setStatus("Evidence uploaded and linked to this answer.");
    await onChanged?.().catch(() => undefined);
    return result;
  }

  async function unlinkEvidence(item: AssessmentItem, evidenceId: string) {
    if (!activeModule) return;
    await mutate({ action: "unlink_evidence", evidenceId, expectedModuleRevision: activeModule.revision }, `unlink:${evidenceId}`, "Evidence link removed. The original job file was retained.");
  }

  const previewPhoto = useCallback(async (jobMediaId: string, signal: AbortSignal) => {
    const response = await fetch(`/api/trade-field-work?preview=${encodeURIComponent(jobMediaId)}`, {
      headers: { Authorization: `Bearer ${await user.getIdToken()}` }, signal, cache: "no-store",
    });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error("Photo unavailable.");
    return response.blob();
  }, [fetch, user]);

  async function assignPhoto(photo: AssessmentEvidence, purpose: string) {
    if (!activeModule || photo.moduleId !== activeModule.id) throw new Error("Reopen this answer to choose a photo.");
    await mutate({ action: "link_evidence", itemId: photo.itemId, jobMediaId: photo.jobMediaId,
      purpose, expectedModuleRevision: activeModule.revision }, `reuse:${photo.id}`, "Saved photo linked to this question.");
  }

  async function changeModuleStatus() {
    if (!activeModule) return;
    const action = activeModule.status === "complete" ? "reopen_module" : "complete_module";
    await mutate({ action, moduleId: activeModule.id, expectedRevision: activeModule.revision }, `module:${activeModule.id}`,
      action === "complete_module" ? "Module completed and locked." : "Module reopened for correction.");
  }

  async function changeRevision(discard: boolean) {
    if (discard && !window.confirm("Discard the unsent changes and return to the issued report?")) return;
    try {
      const next = await mutate({ action: discard ? "discard_report_correction" : "begin_report_correction",
        reportId: latestReport?.id, expectedInspectionRevision: data.inspection?.revision, reason: revisionReason.trim() },
        "report-revision", discard ? "Revision discarded." : "Edit the assessment, then complete each module to issue the revised PDF.");
      setRevisionReason("");
      setActiveModuleId(next.modules?.[0]?.id || "");
      setActiveSectionKey("");
      setDirtyItems(new Set());
      window.requestAnimationFrame(() => document.getElementById("job-files-rental")?.scrollIntoView({ block: "start" }));
    } catch { /* mutate displays the server error and retains the current assessment. */ }
  }

  async function issueReport() {
    try {
      await mutate({ action: "issue_report", ...(revising ? { expectedInspectionRevision: data.inspection?.revision,
        correctionId: data.correction?.id, expectedRecipientEmail: data.deliveryReview?.status === "held" ? undefined : data.deliveryRecipient?.email } : {}) },
        "issue-report", "Report issued. The secure link is ready to share for 60 days.");
      timing.markCompleted();
    } catch { /* The form and server error stay on screen. */ }
  }

  async function changeDeliveryReview(hold: boolean) {
    try {
      await mutate({ action: "set_report_delivery_review", hold, expectedInspectionRevision: data.inspection?.revision,
        ...(!hold ? { reportId: latestReport?.id, expectedRecipientEmail: data.deliveryRecipient?.email } : {}) }, "delivery-review",
        hold ? "Report email paused for owner review." : "Report email approved.");
    } catch { /* The form and server error stay on screen. */ }
  }

  async function emailReport() {
    if (!latestReport || !data.deliveryRecipient || !data.permissions?.canRevokeLink
      || busy || deliveryCheckRequired || latestReport.link?.status !== "active"
      || data.deliveryReview?.status === "held" || data.formattingRevisionPending
      || (data.reportDelivery?.reportId === latestReport.id && ["accepted", "sending", "reconciliation_required"].includes(data.reportDelivery.status))) return;
    setBusy("email-report");
    setDeliveryCheckRequired(true);
    setStatus("Sending report email...");
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/trade-rental-inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ workOrderId, action: "email_report", reportId: latestReport.id,
          expectedRecipientEmail: data.deliveryRecipient.email }),
      });
      const result = await response.json() as AssessmentResult;
      if (!response.ok || !result.ok) {
        if (result.reportDelivery) {
          setData((current) => ({ ...current, reportDelivery: result.reportDelivery }));
          setDeliveryCheckRequired(false);
        } else await load();
        setStatus(result.error || "The report email could not be confirmed. Refresh its delivery status before trying again.");
        return;
      }
      setData(result);
      setDeliveryCheckRequired(false);
      setStatus(result.reportDelivery?.message || "The report email was accepted for delivery.");
      await onChanged?.().catch(() => undefined);
    } catch {
      try {
        const latest = await load();
        setStatus(latest.reportDelivery?.message || "The send response was interrupted. Delivery status has been checked; retry email if needed.");
      } catch {
        setStatus("The send response was interrupted. Refresh email status before trying again.");
      }
    } finally {
      setBusy("");
    }
  }

  async function correctReportFormatting() {
    if (!latestReport || data.inspection?.revision === undefined) return;
    await mutate({ action: "correct_report_formatting", reportId: latestReport.id,
      expectedInspectionRevision: data.inspection.revision }, "correct-report-formatting",
      "The corrected report is saved. Open the new PDF to review it; email remains paused.");
  }

  async function correctCoolingAccess() {
    if (!latestReport || data.inspection?.revision === undefined) return;
    await mutate({ action: "correct_cooling_access", reportId: latestReport.id,
      expectedInspectionRevision: data.inspection.revision }, "correct-cooling-access",
      "The cooling access correction is saved in a new report revision. Email remains paused.");
  }

  async function copyReportLink() {
    const shareUrl = latestReport?.link?.shareUrl;
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setStatus("Secure report link copied.");
    } catch {
      setStatus("Copy the secure link from the report card.");
    }
  }

  async function revokeReportLink() {
    if (!latestReport?.link?.id) return;
    if (!window.confirm("Stop public access to this report link? Anyone using it will immediately lose access.")) return;
    await mutate({ action: "revoke_report_link", linkId: latestReport.link.id }, "revoke-report-link", "Public access to this report was stopped.");
  }

  async function renewReportLink() {
    if (!latestReport) return;
    await mutate({ action: "renew_report_link", reportId: latestReport.id }, "renew-report-link", "A new no-account report link is ready for 60 days.");
  }

  async function downloadIssuedReport() {
    if (!latestReport?.internalPdfUrl) return;
    setBusy("download-report");
    setStatus("Checking and downloading the immutable report...");
    try {
      const token = await user.getIdToken();
      const response = await fetch(latestReport.internalPdfUrl, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error || "The issued report could not be downloaded.");
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${latestReport.reportNumber}.pdf`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus("Issued report PDF downloaded.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The issued report could not be downloaded.");
    } finally {
      setBusy("");
    }
  }

  function addRepeatedItem(section: AssessmentSection, check: AssessmentCheck) {
    if (!activeModule) return;
    const key = `${activeModule.id}:${section.key}:${check.key}`;
    setLocalItems((current) => ({ ...current, [key]: [...(current[key] || []), localRepeatedItem(activeModule, section, check)] }));
  }

  function returnToSectionOverview() {
    if (dirtyItems.size > 0 && !window.confirm("Return to all sections without saving the changes still open on this screen?")) return;
    setDirtyItems(new Set());
    showSection("");
  }

  async function saveSectionAndContinue() {
    if (!activeSection) return;
    if (!canEdit) {
      const currentIndex = workflow.groups.findIndex(section => section.key === activeSection.key);
      showSection(workflow.groups[currentIndex + 1]?.key || "");
      return;
    }
    setBusy("section-continue");
    setStatus(dirtyItems.size > 0 ? "Saving every changed answer in this section..." : "Confirming saved section progress...");
    let savedCount = 0;
    try {
      let current = data;
      const drafts = [...dirtyItems].map((itemKey) => {
        const provider = itemDraftProviders.current.get(itemKey);
        if (!provider) throw new Error("One changed answer could not be prepared. Reopen the section and try again.");
        const draft = provider();
        if (draft.item.id && pendingPhotos[draft.item.id]?.revision === draft.item.revision) {
          throw new Error("Retry or discard the pending photos before saving another change to this answer.");
        }
        return { dirtyKey: itemKey, ...draft };
      });
      if (drafts.length) {
        const token = await user.getIdToken();
        for (const draft of drafts) {
          const currentModule = current.modules?.find((module) => module.id === draft.item.moduleId);
          if (!currentModule) throw new Error("The assessment module changed. Reload the job and try again.");
          const currentItem = current.items?.find((candidate) => draft.item.id
            ? candidate.id === draft.item.id
            : candidate.moduleId === draft.item.moduleId
              && candidate.sectionKey === draft.item.sectionKey
              && candidate.checkKey === draft.item.checkKey
              && candidate.instanceKey === draft.item.instanceKey);
          const response = await fetch("/api/trade-rental-inspections", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              workOrderId,
              ...draft.body,
              expectedModuleRevision: currentModule.revision,
              expectedItemRevision: currentItem?.revision || 0,
            }),
          });
          const result = await response.json().catch(() => ({})) as AssessmentResult;
          if (!response.ok || !result.ok) throw new Error(result.error || "The section could not be saved.");
          current = result;
          savedCount += 1;
          setData(result);
          if (draft.photos.length) current = await uploadAppliancePhotos(current, draft.item, draft.photos);
          setDirtyItems((existing) => {
            const next = new Set(existing);
            next.delete(draft.dirtyKey);
            return next;
          });
          itemDraftProviders.current.delete(draft.dirtyKey);
          if (draft.item.localOnly) {
            setLocalItems((existing) => Object.fromEntries(Object.entries(existing)
              .map(([key, entries]) => [key, entries.filter((entry) => entry.instanceKey !== draft.item.instanceKey)])));
          }
        }
        await onChanged?.().catch(() => undefined);
      } else {
        current = await load();
      }
      const currentIndex = workflow.groups.findIndex((section) => section.key === activeSection.key);
      const nextSection = workflow.groups[currentIndex + 1];
      showSection(nextSection?.key || "");
      setStatus(nextSection ? `${activeSection.title} saved. Opening ${nextSection.title}.` : `${activeSection.title} saved. Back at all sections.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Saved progress could not be confirmed.";
      setStatus(savedCount > 0 ? `${savedCount} answer${savedCount === 1 ? " was" : "s were"} saved before this stopped. ${message}` : message);
    } finally {
      setBusy("");
    }
  }

  if (loading) return <section className={styles.loading}><strong role="status">Opening rental assessment…</strong></section>;
  if (!data.inspection || !activeModule) return <section className={styles.loading}><strong>Rental assessment unavailable</strong><span>{status || "No assessment is attached to this job."}</span></section>;

  return <section className={styles.workspace} aria-label="Rental inspection workflow" {...timing.bind}>
    <WorkTimeStatus />
    <header className={styles.hero}>
      <div>
        <span>Victorian rental assessment</span>
        <h3>{data.inspection.inspectionNumber}</h3>
        <p>{propertyAddress(data) || "Property address is stored with the job."}</p>
      </div>
      <div className={styles.heroStatus}>
        <strong>{progress.percent}% assessed</strong>
        <span>{progress.completeModules} of {progress.moduleTotal} modules complete</span>
      </div>
      <div className={styles.progressTrack} aria-label={`${progress.percent}% of checks assessed`}><span style={{ width: `${progress.percent}%` }} /></div>
      <small>Rule version effective {new Date(`${data.inspection.rulesEffectiveFrom}T00:00:00`).toLocaleDateString("en-AU", { dateStyle: "medium" })}. The saved job keeps this exact form version.</small>
    </header>

    {!activeSection && <>
      {!readOnly && latestReport && data.permissions?.canCorrectReport && <details>
        <summary>Edit completed assessment</summary>
        <p>Your answers and attached photos carry over. Remove or add photos as needed. The original PDF stays on file.</p>
        <label>Reason for revision<input value={revisionReason} maxLength={1000} onChange={event => setRevisionReason(event.target.value)} /></label>
        <button type="button" className={styles.primaryButton} disabled={Boolean(busy) || !revisionReason.trim()} onClick={() => void changeRevision(false)}>Start revision</button>
      </details>}
      {revising && canEdit && <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void changeRevision(true)}>Discard revision</button>}
    </>}

    {!activeSection && <><nav className={styles.moduleNav} aria-label="Assessment modules">
      {(data.modules || []).map((module) => <button type="button" disabled={Boolean(busy)} className={module.id === activeModule.id ? styles.activeModule : ""} onClick={() => { setActiveModuleId(module.id); setActiveSectionKey(""); }} key={module.id}>
        <span>{module.required ? "Included" : "Optional"}</span>
        <strong>{module.title}</strong>
        <small>{module.status === "complete" ? "Complete" : data.completion?.[module.id]?.blockers.length ? `${data.completion[module.id].blockers.length} items to finish` : "Ready to complete"}</small>
      </button>)}
    </nav>

    <aside className={styles.boundary}>
      <strong>{activeModule.template.title}</strong>
      <p>{activeModule.template.reportBoundary}</p>
      {canEdit && !latestReport && activeModule.key === "minimum_standards" && (activeModule.template.assessmentScope !== "current_minimum_standards" || Number(activeModule.template.templateVersion || 1) < RENTAL_ASSESSMENT_TEMPLATE_VERSION) && <><button type="button" className={styles.primaryButton} disabled={Boolean(busy) || dirtyItems.size > 0 || dirtyMetadata.size > 0} onClick={() => void mutate({ action: "set_assessment_scope", moduleId: activeModule.id, scope: "current_minimum_standards", expectedInspectionRevision: data.inspection?.revision, expectedModuleRevision: activeModule.revision }, "scope", "Assessment questions updated. Saved observations and evidence retained; review the added questions.")}>{activeModule.template.assessmentScope === "current_minimum_standards" ? "Update assessment questions" : "Expand to full minimum standards + 2027 readiness"}</button>{dirtyItems.size > 0 || dirtyMetadata.size > 0 ? <p>Save your edited answers before updating the assessment questions.</p> : <p>Add the appliance and photo questions while keeping saved answers and evidence.</p>}</>}
      <span>Required issuer capability: {activeModule.requiredCapability.replaceAll("_", " ")}</span>
    </aside>

    <MetadataForm module={activeModule} busy={busy === `metadata:${activeModule.id}` || busy === "scope"} readOnly={!canEdit || activeModule.status === "complete"} onSave={saveMetadata} onDirtyChange={markMetadataDirty} /></>}

    <div className={styles.sectionLayout} ref={sectionStart} tabIndex={-1}>
      {!activeSection ? <section className={styles.sectionOverview}>
        <header><h4>Choose a category</h4><p>Record issues, photos and quantities for the whole property.</p></header>
        <nav className={styles.sectionNav} aria-label="Assessment sections">
          {workflow.groups.map((section, index) => {
            const assessed = section.entries.filter(({ section: sourceSection, check }) => groupItems(section, sourceSection, check, activeItems).some((item) => item.outcome)).length;
            const complete = assessed === section.entries.length;
            return <button type="button" disabled={Boolean(busy)} onClick={() => showSection(section.key)} key={section.key}>
              <span>{index + 1}</span><span><strong>{section.title}</strong><small>{assessed} of {section.entries.length} checks saved</small></span><b aria-label={complete ? "Section answers saved" : "Section in progress"}>{complete ? "✓" : "›"}</b>
            </button>;
          })}
        </nav>
      </section> : <main className={styles.sectionContent}>
        <button type="button" className={styles.backToSections} onClick={returnToSectionOverview}>← Back to all sections</button>
        <header className={styles.sectionHeader}>
          <span>Category {workflow.groups.findIndex((section) => section.key === activeSection.key) + 1} of {workflow.groups.length}</span>
          <h4>{activeSection.title}</h4>
          <p>{activeSection.summary}</p>
        </header>
        {activeSection.entries.map(({ section, check }, checkIndex) => {
          const key = `${activeModule.id}:${section.key}:${check.key}`;
          const stored = groupItems(activeSection, section, check, activeItems);
          const first = initialItem(activeModule, section, check);
          const workingItems: LocalItem[] = [
            ...(stored.length ? stored : [first]),
            ...(activeSection.dwelling ? [] : localItems[key] || []),
          ];
          const historicalItems = earlierObservationItems(activeModule, section, check, activeItems);
          return <section className={styles.checkGroup} key={check.key}>
            {workingItems.map((item, instanceIndex) => {
              const finding = data.findings?.find((candidate) => candidate.itemId === item.id);
              const evidence = (data.evidence || []).filter((entry) => entry.itemId === item.id);
              const pending = pendingPhotos[item.id];
              return <div className={styles.answerGroup} key={item.id || item.instanceKey}>
                {canEdit && activeModule.status !== "complete" && pending && pending.revision === item.revision && <div className={styles.retryPhotos}>
                  <p role="alert">Answer saved. {pending.error}</p>
                  <p>The following photos are still on this page. Retry to attach them to the saved answer before leaving.</p>
                  <ul>{pending.photos.map(photo => <li key={photo.purpose}>{photo.file.name} · {photo.purpose}</li>)}</ul>
                  <button type="button" disabled={Boolean(busy)} onClick={() => void retryPhotos(item, pending)}>Retry photos</button>
                  <button type="button" disabled={Boolean(busy)} onClick={() => discardPendingPhotos(item.id)}>Discard pending photos</button>
                </div>}
                <AssessmentItemCard key={item.revision}
                module={activeModule} section={section} check={check} item={{ ...item, sortOrder: (sections.findIndex((candidate) => candidate.key === section.key) + 1) * 100 + checkIndex * 10 + instanceIndex }}
                retainedPhotos={Boolean(data.correction && item.id && data.retainedPhotoItemIds?.includes(item.id))}
                finding={finding} evidence={evidence} observationCandidates={observationCandidates} onObservationChange={recordObservation} busy={busy} readOnly={!canEdit || activeModule.status === "complete"}
                onPreviewPhoto={previewPhoto} onUsePhoto={assignPhoto}
                onSave={(body, photos) => saveItem(item, body, photos)} onUpload={uploadEvidence} onUnlink={unlinkEvidence} onDirtyChange={markItemDirty} onRegisterDraft={registerItemDraft} />
              </div>;
            })}
            {historicalItems.length > 0 && <details className={styles.technicalDetails}>
              <summary>Earlier observations and evidence ({historicalItems.length})</summary>
              <p>These saved details are retained in the report. Record the property result above to confirm the whole dwelling.</p>
              {historicalItems.map(({ item, section: earlierSection, check: earlierCheck }) => <AssessmentItemCard key={item.id} module={activeModule} section={earlierSection} check={earlierCheck} item={item} historical
                finding={data.findings?.find((candidate) => candidate.itemId === item.id)} evidence={(data.evidence || []).filter((entry) => entry.itemId === item.id && entry.status === "active")}
                observationCandidates={[]} onObservationChange={recordObservation} busy={busy} readOnly
                onSave={async () => undefined} onUpload={uploadEvidence} onUnlink={unlinkEvidence} onDirtyChange={markItemDirty} onRegisterDraft={registerItemDraft} />)}
            </details>}
            {!activeSection.dwelling && check.repeatBy !== "property" && canEdit && activeModule.status !== "complete" && <button type="button" className={styles.addInstance} onClick={() => addRepeatedItem(section, check)}>Add another {check.repeatBy.replaceAll("_", " ")}</button>}
          </section>;
        })}
        <div className={styles.sectionActions}>
          <button type="button" onClick={returnToSectionOverview}>Back to all sections</button>
          <button type="button" className={styles.primaryButton} disabled={Boolean(busy)} onClick={() => void saveSectionAndContinue()}>{!canEdit ? workflow.groups.findIndex(section => section.key === activeSection.key) < workflow.groups.length - 1 ? "Next section" : "Return to all sections" : busy === "section-continue" ? "Saving section..." : workflow.groups.findIndex((section) => section.key === activeSection.key) < workflow.groups.length - 1 ? "Save section and continue" : "Save section and return"}</button>
          {canEdit && <small>This saves every changed answer on the screen before moving forward. The smaller Save button remains available when you want to save one answer immediately.</small>}
        </div>
      </main>}
    </div>

    {!activeSection && <><MetadataForm module={activeModule} busy={busy === `metadata:${activeModule.id}` || busy === "scope"} readOnly={!canEdit || activeModule.status === "complete"} onSave={saveMetadata} onDirtyChange={markMetadataDirty} phase="final" /><section className={styles.completionCard}>
      <header><div><span>Server-checked completion</span><h4>{activeModule.title}</h4></div><strong>{activeModule.status === "complete" ? "Complete" : moduleCompletion?.complete ? "Ready" : "Not ready"}</strong></header>
      {activeModule.status === "complete" ? <p>Completed {dateLabel(activeModule.completedAt)}. Reopen it only when a correction is required before issue.</p>
        : moduleCompletion?.blockers?.length ? <><p>The report cannot be issued until these items are cleared:</p><ul>{moduleCompletion.blockers.map((blocker) => {
          const sectionKey = blockerSection(blocker, workflow.groups, activeItems);
          return <li key={blocker.key}>{blocker.label}{sectionKey && <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => showSection(sectionKey)}>Open check</button>}</li>;
        })}</ul></>
          : <p>All required answers, evidence, findings, scope details and declarations pass the current completion rules.</p>}
      {canEdit && <button type="button" className={activeModule.status === "complete" ? styles.secondaryButton : styles.primaryButton} disabled={Boolean(busy) || (activeModule.status !== "complete" && !moduleCompletion?.complete)} onClick={() => void changeModuleStatus()}>{busy === `module:${activeModule.id}` ? "Saving..." : activeModule.status === "complete" ? "Reopen module" : "Complete and lock module"}</button>}
    </section>

    <section className={styles.issueCard}>
      <header><div><span>{revising ? "Revision in progress" : "Rental report"}</span><h4>{latestReport ? `${latestReport.reportNumber} · V${latestReport.revision}` : "Issue the complete rental report"}</h4></div><strong>{latestReport ? "Issued" : allModulesComplete ? "Ready" : "Waiting"}</strong></header>
      {data.deliveryReview?.status === "held" && <p role="status">Email paused for owner review. The completed PDF can be saved and opened before it is emailed.</p>}
      {data.formattingRevisionPending && <p role="status">The corrected PDF is being prepared. Refresh shortly to open it. Email remains paused.</p>}
      {supportReadOnly && <><p>{data.reportDelivery?.message || "No report email delivery is recorded."}</p>{data.deliveryRecipient && <p>Customer email: {data.deliveryRecipient.email}</p>}</>}
      {!readOnly && data.permissions?.canManageDeliveryReview && <div className={styles.reportActions}>
        {data.deliveryReview?.status === "held"
          ? <button type="button" disabled={Boolean(busy) || !latestReport || !data.deliveryRecipient || data.formattingRevisionPending} onClick={() => void changeDeliveryReview(false)}>{busy === "delivery-review" ? "Sending..." : "Approve and email report"}</button>
          : <button type="button" disabled={Boolean(busy)} onClick={() => void changeDeliveryReview(true)}>{busy === "delivery-review" ? "Saving..." : "Pause email for my review"}</button>}
      </div>}
      {!readOnly && data.permissions?.canRevokeLink && latestReport && <div className={styles.reportActions}>
        {data.reportDelivery?.reportId === latestReport.id && <p role="status">{data.reportDelivery.message}{data.reportDelivery.at && ` ${dateLabel(data.reportDelivery.at)}`}</p>}
        {data.deliveryRecipient ? <small>Customer email: {data.deliveryRecipient.email}</small> : <small>Add the customer&apos;s email to the job before sending this report.</small>}
        <button type="button" className={styles.primaryButton} disabled={Boolean(busy) || deliveryCheckRequired || !data.deliveryRecipient
          || data.deliveryReview?.status === "held" || data.formattingRevisionPending || latestReport.link?.status !== "active"
          || (data.reportDelivery?.reportId === latestReport.id && ["accepted", "sending", "reconciliation_required"].includes(data.reportDelivery.status))}
          onClick={() => void emailReport()}>{busy === "email-report" ? "Sending report..." : data.reportDelivery?.reportId === latestReport.id && data.reportDelivery.status === "accepted" ? "Email accepted for delivery" : "Email report to customer"}</button>
        <button type="button" disabled={Boolean(busy)} onClick={() => void load().catch(() => setStatus("Email status could not be refreshed. Try again when connected."))}>Refresh email status</button>
      </div>}
      {!readOnly && data.permissions?.canCorrectReportFormatting && latestReport && data.deliveryReview?.status === "held" && <div className={styles.reportActions}>
        <button type="button" disabled={Boolean(busy)} onClick={() => void correctReportFormatting()}>{busy === "correct-report-formatting" ? "Preparing corrected PDF..." : "Correct report formatting"}</button>
        <small>Creates a new PDF revision from the saved assessment. The original report and assessor&apos;s answers are retained.</small>
        {(data.items || []).some((item) => item.checkKey === "cooling_2027_readiness" && item.response.accessStatus === "Not accessed") && <>
          <button type="button" disabled={Boolean(busy)} onClick={() => void correctCoolingAccess()}>{busy === "correct-cooling-access" ? "Preparing corrected PDF..." : "Correct cooling access"}</button>
          <small>Changes the cooling access answer from Not accessed to Clear access in a new revision. The original report is retained and the owner correction is recorded.</small>
        </>}
      </div>}
      {!supportReadOnly && latestReport?.link?.status === "active" && latestReport.link.shareUrl ? <>
        <p>The immutable PDF and quick-view report contain all issued details and evidence, except internal notes. The no-account link expires {dateLabel(latestReport.link.expiresAt)}.</p>
        <div className={styles.shareRow}><input aria-label="Secure rental report link" readOnly value={latestReport.link.shareUrl} /><button type="button" onClick={() => void copyReportLink()}>Copy link</button><a href={latestReport.link.shareUrl} target="_blank" rel="noreferrer">Open report</a></div>
        <div className={styles.reportActions}>{latestReport.internalPdfUrl && <button type="button" disabled={Boolean(busy)} onClick={() => void downloadIssuedReport()}>{busy === "download-report" ? "Downloading..." : "Download issued PDF"}</button>}<small>{latestReport.link.viewCount} public views | {latestReport.link.downloadCount} public PDF downloads</small>{!readOnly && data.permissions?.canRevokeLink && <button type="button" disabled={Boolean(busy)} onClick={() => void revokeReportLink()}>{busy === "revoke-report-link" ? "Stopping access..." : "Stop sharing"}</button>}</div>
      </> : <>
        <p>{supportReadOnly && latestReport ? "The saved report is available through this authenticated support view." : latestReport
          ? latestReport.link?.status === "active"
            ? "The issued report is available, but only the owner or assigned assessor can reveal its secure sharing link."
            : `The issued report is retained, but its public link is ${latestReport.link?.status || "not active"}.`
          : allModulesComplete
            ? "The assigned assessor can now create the immutable PDF and the no-account 60-day quick-view link."
            : "Complete and lock every selected module before issuing. The server will recheck every answer, evidence requirement, finding, trade scope and credential declaration."}</p>
        {!supportReadOnly && !data.permissions?.isAssignedAssessor && <small>Only the assigned assessor can issue the final report.</small>}
        {!readOnly && !latestReport && data.permissions?.canIssue && <>
          {revising && data.deliveryReview?.status !== "held" && <small>{data.deliveryRecipient
            ? `The revised PDF will be emailed to ${data.deliveryRecipient.email}.` : "Add a customer email to the job before resubmitting."}</small>}
          <button type="button" className={styles.primaryButton} disabled={Boolean(busy) || !allModulesComplete
            || (revising && data.deliveryReview?.status !== "held" && !data.deliveryRecipient)} onClick={() => void issueReport()}>
            {busy === "issue-report" ? "Creating report..." : revising
              ? data.deliveryReview?.status === "held" ? "Save revised PDF for review" : "Issue and email revised PDF"
              : "Issue report and create 60-day link"}
          </button>
        </>}
        {latestReport?.internalPdfUrl && <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void downloadIssuedReport()}>{busy === "download-report" ? "Downloading..." : "Download issued PDF"}</button>}
        {!readOnly && latestReport && data.permissions?.canRevokeLink && latestReport.link?.status !== "active" && <button type="button" className={styles.primaryButton} disabled={Boolean(busy)} onClick={() => void renewReportLink()}>{busy === "renew-report-link" ? "Creating link..." : "Create a new 60-day link"}</button>}
      </>}
      <small>Evidence package: {bytesLabel(data.evidenceBudget?.usedBytes || 0)} of {bytesLabel(data.evidenceBudget?.maxBytes || 32 * 1024 * 1024)}. Large browser photos are reduced before upload so the issued PDF remains reliable.</small>
    </section></>}

    {status && <p className={styles.status} role="status">{status}</p>}
  </section>;
}
