"use client";

import dynamic from "next/dynamic";
import { ProductRegistryAlerts } from "./ProductRegistryAlerts";
import { PortalWorkspaceLoading } from "./PortalWorkspaceLoading";

import Image from "next/image";
import {
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  COMPLIANCE_OUTCOME_CLASSES,
  GOVERNMENT_ACTIVITY_TEMPLATES,
  GOVERNMENT_CATALOGUE_REVIEWED_ON,
  GOVERNMENT_PROGRAM_TEMPLATES,
  governmentActivityTemplates,
  governmentProgramTemplate,
} from "@/lib/australian-government-program-catalogue";
import { requestWithCreditexTokenRecovery } from "@/lib/creditex-auth-token";
import { firebaseAuth } from "@/lib/firebase-client";
import { requestTLinkPasswordReset, tlinkPasswordResetErrorMessage } from "@/lib/tlink-password-reset-client";
import { FirebaseAccountSecurity, FirebaseMfaChallenge, useFirebaseMfaChallenge } from "./FirebaseMfa";
import { CreditexInvitationSetup } from "./CreditexInvitationSetup";
const CreditexEvidencePolicyGovernance = dynamic(() => import("./CreditexEvidencePolicyGovernance").then((module) => module.CreditexEvidencePolicyGovernance), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening evidence policies..." /> });
const CreditexActivityWorkPackGovernance = dynamic(() => import("./CreditexActivityWorkPackGovernance").then((module) => module.CreditexActivityWorkPackGovernance), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening forms..." /> });
const CreditexOnboardingReviewWorkspace = dynamic(() => import("./CreditexOnboardingReviewWorkspace").then((module) => module.CreditexOnboardingReviewWorkspace), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening onboarding reviews..." /> });
const TrainingQuestionnaireEditor = dynamic(() => import("./TrainingQuestionnaireEditor").then((module) => module.TrainingQuestionnaireEditor), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening training..." /> });
const CreditexOutputActions = dynamic(() => import("./CreditexOutputActions").then((module) => module.CreditexOutputActions), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening submission actions..." /> });
const CreditexRegistryWorkspace = dynamic(() => import("./CreditexRegistryWorkspace").then((module) => module.CreditexRegistryWorkspace), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening submissions..." /> });
const CreditexOfficialSourceWorkbench = dynamic(() => import("./CreditexOfficialSourceWorkbench").then((module) => module.CreditexOfficialSourceWorkbench), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening official sources..." /> });
const CreditexTeamAccess = dynamic(() => import("./CreditexOperationsWorkspace").then((module) => module.CreditexTeamAccess), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening team access..." /> });
const CreditexPlannedIntakeQueue = dynamic(() => import("./CreditexPlannedIntakeQueue").then((module) => module.CreditexPlannedIntakeQueue), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening job register..." /> });
const CreditexVoiceSetupPanel = dynamic(() => import("./CreditexVoiceSetupPanel"), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening phone setup..." /> });
import { PortalWorkspacePreferences, usePortalWorkspacePreferences } from "./PortalWorkspacePreferences";
const PortalTeamWorkspace = dynamic(() => import("./PortalTeamWorkspace").then((module) => module.PortalTeamWorkspace), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening team tasks..." /> });
const PortalConnectWorkspace = dynamic(() => import("./PortalConnectWorkspace").then((module) => module.PortalConnectWorkspace), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening Connect..." /> });
import { PortalWorkspaceHeader } from "./PortalWorkspaceHeader";
import { TLinkPortalSwitcher } from "./TLinkPortalSwitcher";
import { CreditexHomeDashboard } from "./CreditexHomeDashboard";
const CreditexCustomerDirectory = dynamic(() => import("./CreditexCustomerDirectory").then((module) => module.CreditexCustomerDirectory), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening customers..." /> });
import { CreditexNotifications } from './CreditexNotifications';
import { hasCreditexPermission, resolveCreditexPermissions, type CreditexPermission } from '@/lib/creditex-permissions';
import { CreditexGemsCountReview } from './CreditexGemsCountReview';
import { GEMS_CONTINUATION_TIMEOUT_MS } from "@/lib/creditex-official-product-registry";
import { GEMS_REVIEW_ENDPOINT, GEMS_REVIEW_TIMEOUT_MS } from "@/lib/creditex-gems-count-review";
import type { CreditexNotificationTarget } from '@/lib/creditex-notifications';
const CreditexCustomerMap = dynamic(() => import('./CreditexCustomerMap').then(module => module.CreditexCustomerMap), { loading: () => <p role="status">Loading map...</p> });
const CreditexAllProgramCalculator = dynamic(() => import('./CreditexAllProgramCalculator').then(module => module.CreditexAllProgramCalculator), { loading: () => <p role="status">Loading calculator...</p> });
const CreditexJobAuditDesk = dynamic(() => import('./CreditexJobAuditDesk').then(module => module.CreditexJobAuditDesk));
import styles from "./CreditexCompliancePortal.module.css";
const WattzunToolsWorkspace = dynamic(() => import("./WattzunToolsWorkspace").then((module) => module.WattzunToolsWorkspace), { loading: (props) => <PortalWorkspaceLoading {...props} message="Opening Wattzun tools..." /> });
import { canOpenCreditexWorkspace, creditexWorkspaceFromSearch, creditexAuditFromSearch, type CreditexWorkspaceTab as WorkspaceTab } from "@/lib/creditex-workspace-navigation";

type ComplianceRole = "admin" | "case_manager" | "reviewer" | "auditor";
function writeWorkspaceLocation(next: WorkspaceTab, intentId: string | null = null, replace = false) {
  const params = new URLSearchParams({ workspace: next });
  if (next === "cases" && intentId) params.set("intentId", intentId);
  if (window.location.search === "?" + params && !window.location.hash) return;
  const href = window.location.pathname + "?" + params;
  if (replace) window.history.replaceState(window.history.state, "", href);
  else window.history.pushState(window.history.state, "", href);
}

function WorkspaceIcon({ tab }: { tab: WorkspaceTab }) {
  const paths: Record<WorkspaceTab, string> = {
    wattzun: "M7 5h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H9l-5 3v-7M3 9a4 4 0 0 1 4-4M12 2v3M8 10h.01M16 10h.01M8 14h8",
    home: "m3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8",
    customers: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M17 8h5M17 12h5',
    map: 'm3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',
    calculator: 'M5 2h14v20H5zM8 5h8v4H8zM8 13h1M12 13h1M16 13h1M8 17h1M12 17h1M16 17h1',
    profile: 'M20 21v-2a7 7 0 0 0-14 0v2M13 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
    connect: "M8 3H4c-3 8 9 20 17 17v-4l-5-2-2 3c-4-2-5-3-7-7l3-2z",
    tasks: "M8 4h12v17H4V4h4M8 2h8v5H8zM8 13l2 2 5-5",
    settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2",
    cases: "M8 6V4h8v2M4 6h16v14H4zM4 11h16M10 11v3h4v-3",
    operations: "M4 5h6l2 2h8v13H4zM8 12h8M8 16h5",
    submissions: "M14 3H5v18h14V8zM14 3v5h5M8 14l3 3 5-6",
    "compliance-questions": "m2 8 10-5 10 5-10 5zM6 10v7c4 3 8 3 12 0v-7M22 8v9",
    forms: "M8 4h11v17H5V7M8 3H5v5h6V3zM9 12h6M9 16h6",
    onboarding: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M17 8h5M19.5 5.5v5",
    sources: "M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1v15",
    governance: "m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6zM8 12l3 3 5-6",
    team: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 8v6M17 11h6",
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={paths[tab]} /></svg>;
}

type ComplianceSession = {
  email: string;
  displayName: string;
  role: ComplianceRole;
  governanceIdentityVerified: boolean;
  canEditFieldMasters: boolean;
  permissions?: CreditexPermission[];
  canConfirmNamedOwner?: boolean;
  namedOwnerConfirmed?: boolean;
  organisation: {
    code: string;
    legalName: string;
    tradingName: string;
  };
};

type ProgramRecord = {
  id: string;
  programCode: string;
  name: string;
  schemeKind: string;
  jurisdiction: string;
  administeringBody: string;
  officialSourceUrl: string;
  officialSourceTitle: string;
  officialSourceVersion: string;
  officialSourceCheckedAt: string;
  publishState: "draft" | "published" | "withdrawn";
  pendingPublicationRequestId: string;
  publishedAt: string;
  withdrawnAt: string;
  createdAt: string;
  updatedAt: string;
};

type ActivityRecord = {
  id: string;
  programId: string;
  programCode: string;
  programName: string;
  activityKey: string;
  version: number;
  title: string;
  serviceCategory: string;
  registryActivityCode: string;
  specificationPart: string;
  productCategory: string;
  scenarioCode: string;
  scenario: string;
  jurisdiction: string;
  effectiveFrom: string;
  effectiveTo: string;
  officialSourceUrl: string;
  officialSourceTitle: string;
  officialSourceVersion: string;
  officialSourceCheckedAt: string;
  publishState: "draft" | "published" | "withdrawn";
  pendingPublicationRequestId: string;
  calculationApprovalState: string;
  publishedAt: string;
  withdrawnAt: string;
  createdAt: string;
  updatedAt: string;
};

type ApiFailure = Error & {
  result?: { error?: string; code?: string };
};

type ApiResult = {
  ok?: boolean;
  error?: string;
  code?: string;
};

type ApiAttempt = {
  response: Response;
  result: ApiResult;
};

const SERVICE_CATEGORIES = [
  "assessment",
  "solar",
  "battery",
  "heating-cooling",
  "hot-water",
  "draught-proofing",
  "insulation",
  "glazing",
  "window-coverings",
  "ev-charging",
  "electrical",
  "plumbing",
  "mounting-hardware",
  "controls",
  "other",
] as const;

const AUSTRALIAN_JURISDICTIONS = [
  "AU",
  "ACT",
  "NSW",
  "NT",
  "QLD",
  "SA",
  "TAS",
  "VIC",
  "WA",
] as const;

function canControlPublication(session: ComplianceSession | null) {
  return Boolean(
    session?.role === "admin"
    && session.governanceIdentityVerified
  );
}

function readable(value: string) {
  return value
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function dateOnly(value: string) {
  if (!value) return "Open ended";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-AU", { dateStyle: "medium" });
}

function authMessage(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error
      ? String(error.code)
      : "";
  if (code.includes("network-request-failed")) {
    return "The secure sign-in service could not be reached. Check your connection and retry.";
  }
  if (code.includes("invalid-credential") || code.includes("wrong-password"))
    return "The email or password was not recognised.";
  if (code.includes("popup-closed"))
    return "Google sign-in was closed before it finished.";
  if (code.includes("popup-blocked"))
    return "Allow the Google sign-in pop-up and try again.";
  return error instanceof Error
    ? error.message
    : "The secure compliance request could not be completed.";
}

function workspaceMessage(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error
      ? String(error.code)
      : "";
  if (code.includes("network-request-failed")) {
    return "The secure sign-in service could not be reached. Check your connection, then retry the workspace.";
  }
  return error instanceof Error
    ? error.message
    : "The protected Creditex workspace could not be loaded.";
}

function emptyProgramForm() {
  return {
    programCode: "",
    name: "",
    schemeKind: "",
    jurisdiction: "",
    administeringBody: "",
    officialSourceUrl: "",
    officialSourceTitle: "",
    officialSourceVersion: "",
    officialSourceSha256: "",
    officialSourceCheckedAt: "",
  };
}

function emptyActivityForm() {
  return {
    programId: "",
    activityKey: "",
    version: "1",
    title: "",
    serviceCategory: "other",
    registryActivityCode: "",
    specificationPart: "",
    productCategory: "",
    scenarioCode: "",
    scenario: "",
    jurisdiction: "",
    effectiveFrom: "",
    effectiveTo: "",
    officialSourceUrl: "",
    officialSourceTitle: "",
    officialSourceVersion: "",
    officialSourceSha256: "",
    officialSourceCheckedAt: "",
    requirementsSnapshot: "{}",
  };
}

export function CreditexCompliancePortal() {
  const { resolver, captureMfaError, clearMfaChallenge } = useFirebaseMfaChallenge();
  const [mfaRequired, setMfaRequired] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<ComplianceSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMessage, setLoadingMessage] = useState(
    "Loading the protected compliance workspace...",
  );
  const authUidRef = useRef("");
  const workspaceLoadRef = useRef<{
    uid: string;
    promise: Promise<void>;
  } | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeKind, setNoticeKind] = useState<"info" | "success" | "error">(
    "info",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tab, setTab] = useState<WorkspaceTab>("home");
  const rulesRequest = useRef<AbortController | null>(null);
  const [rulesState, setRulesState] = useState<"loading" | "ready" | "error">("loading");
  const [jobSearch, setJobSearch] = useState<{ query: string; nonce: number; audit?: "awaiting" | "completed"; emptyForUid?: string }>({ query: "", nonce: 0 });
  const [jobTarget, setJobTarget] = useState<string | null>(null);
  const [customerTarget, setCustomerTarget] = useState('');
  const [connectTarget, setConnectTarget] = useState({ peerId: '', intentId: '', nonce: 0 });
  const [taskTarget, setTaskTarget] = useState('');
  const preferences = usePortalWorkspacePreferences({ workspace: "creditex", user: session ? user : null, currentDisplayName: session?.displayName || "" });
  const auditDirty = useRef(false);
  const callActive = useRef(false);
  const reportCallActive = useCallback((active: boolean) => { callActive.current = active; }, []);
  const reportAuditDirty = useCallback((dirty: boolean) => { auditDirty.current = dirty; }, []);
  const questionnaireDirty = useRef(false);
  const fieldFormDirty = useRef(false);
  const reportQuestionnaireDirty = useCallback((dirty: boolean) => { questionnaireDirty.current = dirty; }, []);
  const reportFieldFormDirty = useCallback((dirty: boolean) => { fieldFormDirty.current = dirty; }, []);
  const content = useRef<HTMLDivElement>(null);
  const grants = new Set(session ? resolveCreditexPermissions(session.role, session.permissions) : []);
  function permitted(permission: CreditexPermission) { return grants.has(permission); }
  function canAccessTab(next: WorkspaceTab) {
    return Boolean(session && canOpenCreditexWorkspace(next, session, permitted));
  }
  function navigateVisibleTab(id: string) {
    const match = visibleTabs.find(item => item.id === id);
    return Boolean(match && selectTab(match.id));
  }
  function selectTab(next: WorkspaceTab, intentId: string | null = null, fromHistory = false) {
    if (!canAccessTab(next)) return false;
    if (next === tab && (next !== "cases" || jobTarget === intentId)) return true;
    if (callActive.current && !window.confirm("End the active customer call and leave Connect?")) return false;
    if (auditDirty.current && !window.confirm("Discard the unsaved audit answers?")) return false;
    if (questionnaireDirty.current && !window.confirm("Discard the unsaved changes to this questionnaire?")) return false;
    if (fieldFormDirty.current && !window.confirm("Discard the unsaved changes to this activity form?")) return false;
    auditDirty.current = false;
    if (noticeKind === "success") setNotice("");
    questionnaireDirty.current = false;
    fieldFormDirty.current = false;
    if (tab === "governance") rulesRequest.current?.abort();
    if (!fromHistory) writeWorkspaceLocation(next, intentId);
    if (next === "cases" && tab !== "cases") setJobSearch(current => ({ query: "", nonce: current.nonce + 1 }));
    setJobTarget(next === "cases" ? intentId : null);
    if (next !== "connect") setConnectTarget(current => ({ peerId: "", intentId: "", nonce: current.nonce }));
    if (next !== "tasks") setTaskTarget("");
    if (next !== "customers") setCustomerTarget("");
    if (content.current) content.current.scrollTop = 0;
    setTab(next);
    return true;
  }
  function openJob(intentId: string) {
    return selectTab("cases", intentId);
  }
  function searchJobs(query: string, audit?: 'awaiting' | 'completed', emptyForUid?: string) {
    if (tab === "cases" && !jobTarget && auditDirty.current && !window.confirm("Discard the unsaved audit answers?")) return false;
    if (!selectTab("cases")) return false;
    auditDirty.current = false;
    setJobSearch(current => ({ query, audit, emptyForUid, nonce: current.nonce + 1 }));
    return true;
  }
  function openContact(intentId: string) {
    if (tab === 'connect' && callActive.current && !window.confirm('End the active customer call and change customer?')) return false;
    if (!selectTab('connect')) return false;
    setConnectTarget(current => ({ peerId: '', intentId, nonce: current.nonce + 1 })); return true;
  }
  function openNotification(target: CreditexNotificationTarget) {
    if (target.kind === 'job') return openJob(target.intentId);
    if (target.kind === 'call') return openContact(target.intentId);
    if (target.kind === 'task') { if (!selectTab('tasks')) return false; setTaskTarget(target.taskId); return true; }
    if (!selectTab('connect')) return false;
    setConnectTarget(current => ({ peerId: target.peerId, intentId: '', nonce: current.nonce + 1 })); return true;
  }
  useEffect(() => {
    if (!notice || noticeKind !== "success") return;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice, noticeKind]);
  const [programs, setPrograms] = useState<ProgramRecord[]>([]);
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [programForm, setProgramForm] = useState(emptyProgramForm);
  const [activityForm, setActivityForm] = useState(emptyActivityForm);
  const [programTemplateId, setProgramTemplateId] = useState("");
  const [activityTemplateId, setActivityTemplateId] = useState("");
  const [activityHasEndDate, setActivityHasEndDate] = useState(false);
  const [governanceRefreshToken, setGovernanceRefreshToken] = useState(0);
  const [governanceProgramId, setGovernanceProgramId] = useState("");
  const [governanceActivityId, setGovernanceActivityId] = useState("");
  const [invitationId, setInvitationId] = useState<string | null>(null);
  const canEditRules = permitted("governance_manage");
  const canRequestPublication = canEditRules && canControlPublication(session);
  const canReviewTraining = Boolean(session?.governanceIdentityVerified && ["admin", "reviewer"].includes(session.role));
  // The editor endpoint also authorises internal operations editors. Let it resolve access.
  const canOpenQuestionnaires = Boolean(session && ["admin", "reviewer"].includes(session.role));
  // The confirmed bootstrap owner already has platform access. These endpoints
  // independently recheck that authority and retain the platform actor in audits.
  const usePlatformSubmissionAccess = session?.namedOwnerConfirmed === true
    && session.role === "admin" && session.organisation.code === "CREDITEX-AU";
  const registryEndpoint = usePlatformSubmissionAccess
    ? "/api/admin/compliance-registry" : "/api/creditex/registry";
  const outputEndpoint = usePlatformSubmissionAccess
    ? "/api/admin/compliance-output-actions" : "/api/creditex/output-actions";

  const api = useCallback(async (
    path: string,
    init: RequestInit = {},
    options: { requestTimeoutMs?: number } = {},
  ) => {
    const activeUser = firebaseAuth.currentUser;
    if (!activeUser) throw new Error("Sign in to continue.");
    const activeUid = activeUser.uid;
    const requestTimeoutMs = Math.min(
      Math.max(options.requestTimeoutMs ?? 20_000, 1_000),
      path === GEMS_REVIEW_ENDPOINT && init.method === "POST" ? GEMS_REVIEW_TIMEOUT_MS
        : path === `${GEMS_REVIEW_ENDPOINT}?continueRegistry=gems-products` ? GEMS_CONTINUATION_TIMEOUT_MS
        : 120_000,
    );
    const headers = new Headers(init.headers);
    if (
      init.body
      && !(init.body instanceof FormData)
      && !headers.has("Content-Type")
    )
      headers.set("Content-Type", "application/json");

    const { response, result } =
      await requestWithCreditexTokenRecovery<ApiAttempt>({
        user: activeUser,
        currentUid: () => firebaseAuth.currentUser?.uid,
        isUnauthorized: (attempt) => attempt.response.status === 401,
        request: async (idToken) => {
          headers.set("Authorization", `Bearer ${idToken}`);
          for (let attempt = 0; attempt < 20; attempt += 1) {
            init.signal?.throwIfAborted();
            const controller = new AbortController();
            const cancelRequest = () => controller.abort(init.signal?.reason);
            init.signal?.addEventListener("abort", cancelRequest, { once: true });
            let timedOut = false;
            const requestTimeout = window.setTimeout(
              () => { timedOut = true; controller.abort(); },
              requestTimeoutMs,
            );
            let response: Response;
            let result: ApiResult;
            try {
              response = await fetch(path, {
                ...init,
                headers,
                cache: "no-store",
                signal: controller.signal,
              });
              result = (await response.json().catch((error: unknown) => {
                if (controller.signal.aborted) throw error;
                return {};
              })) as ApiResult;
            } catch (error) {
              init.signal?.throwIfAborted();
              if (timedOut) {
                throw new Error(
                  `The compliance service did not respond within ${Math.ceil(
                    requestTimeoutMs / 1_000,
                  )} seconds. Retry the workspace.`,
                );
              }
              throw error;
            } finally {
              window.clearTimeout(requestTimeout);
              init.signal?.removeEventListener("abort", cancelRequest);
            }
            if (firebaseAuth.currentUser?.uid !== activeUid) {
              throw new Error(
                "The signed-in account changed. Loading the new workspace.",
              );
            }
            if (
              response.status === 503
              && (
                result.code === "CREDITEX_SCHEMA_GUARDS_INSTALLING"
                || result.code === "OFFICIAL_PRODUCT_FLEET_BUSY"
              )
              && attempt < 19
            ) {
              const retryAfterSeconds = Number(
                response.headers.get("Retry-After"),
              );
              const retryAfterMilliseconds = Number.isFinite(retryAfterSeconds)
                ? Math.min(Math.max(retryAfterSeconds * 1_000, 1_000), 5_000)
                : 1_000;
              setLoadingMessage(
                "Updating the exact official product register. Product choices will load automatically.",
              );
              await new Promise((resolve) =>
                window.setTimeout(resolve, retryAfterMilliseconds)
              );
              if (firebaseAuth.currentUser?.uid !== activeUid) {
                throw new Error(
                  "The signed-in account changed. Loading the new workspace.",
                );
              }
              continue;
            }
            return { response, result };
          }
          throw new Error(
            "The governed Creditex workspace could not be prepared.",
          );
        },
      });

    if (result.code === "MFA_REQUIRED") setMfaRequired(true);
    if (!response.ok || result.ok === false) {
      const error = new Error(
        result.error || "The compliance request could not be completed.",
      ) as ApiFailure;
      error.result = result;
      throw error;
    }
    return result as Record<string, unknown>;
  }, []);

  // Start the authorised list request alongside the lazy panel. Only its first page
  // is shared and only for this visit. Filters, refresh and retry always fetch again.
  const queueEnabled = Boolean(session && user && !loading && !mfaRequired && !resolver && !jobTarget
    && (tab === "cases" || tab === "operations") && permitted("jobs"));
  const emptyAudit = queueEnabled && tab === "cases" && !jobSearch.query && user
    && jobSearch.emptyForUid === user.uid && firebaseAuth.currentUser?.uid === user.uid
    ? jobSearch.audit : undefined;
  const initialQueue = useMemo(() => {
    if (!queueEnabled) return null;
    const query = new URLSearchParams({ status: "all", search: tab === "operations" ? "" : jobSearch.query,
      certificateType: "all", page: "1", sort: "plannedStart", sortDirection: "asc" });
    if (tab === "operations") query.set("mode", "corrections");
    else if (jobSearch.audit) query.set("audit", jobSearch.audit);
    const path = "/api/creditex/job-intents?" + query;
    let request: ReturnType<typeof api> | undefined;
    let controller: AbortController;
    function start() {
      if (!request) {
        controller = new AbortController();
        request = api(path, { signal: controller.signal });
      }
      return request;
    }
    function cancel() {
      if (request) controller.abort();
      request = undefined;
    }
    return {
      start, cancel,
      read(url: string, signal: AbortSignal) {
        // The mounted queue now owns the one-time dashboard result for this visit.
        setJobSearch(current => current.nonce === jobSearch.nonce && current.emptyForUid
          ? { ...current, emptyForUid: undefined } : current);
        if (url !== path) return api(url, { signal });
        signal.addEventListener("abort", cancel, { once: true });
        return start();
      },
    };
  }, [api, jobSearch.audit, jobSearch.nonce, jobSearch.query, queueEnabled, tab]);
  useEffect(() => {
    if (!initialQueue) return;
    // The queue displays the same rejection when its chunk finishes loading.
    void initialQueue.start().catch(() => undefined);
    return initialQueue.cancel;
  }, [initialQueue]);

  const downloadOfficialSource = useCallback(async (
    artifactId: string,
    originalFileName: string,
  ) => {
    const activeUser = firebaseAuth.currentUser;
    if (!activeUser) throw new Error("Sign in to continue.");
    const activeUid = activeUser.uid;
    const response = await requestWithCreditexTokenRecovery<Response>({
      user: activeUser,
      currentUid: () => firebaseAuth.currentUser?.uid,
      isUnauthorized: (attempt) => attempt.status === 401,
      request: async (idToken) =>
        fetch(
          `/api/creditex/official-sources/${encodeURIComponent(artifactId)}`,
          {
            cache: "no-store",
            headers: { Authorization: `Bearer ${idToken}` },
          },
        ),
    });
    if (!response.ok) {
      const result = (await response.json().catch(() => ({}))) as ApiResult;
      throw new Error(
        result.error || "The retained official source could not be downloaded.",
      );
    }
    if (firebaseAuth.currentUser?.uid !== activeUid) {
      throw new Error(
        "The signed-in account changed. Loading the new workspace.",
      );
    }
    const accessReceipt = response.headers.get(
      "X-Creditex-Official-Source-Receipt",
    )?.trim();
    if (!accessReceipt) {
      throw new Error(
        "The retained source was verified but no access receipt was returned.",
      );
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = originalFileName
      .replace(/[^A-Za-z0-9._ ()-]/g, "_")
      .slice(0, 180) || "official-source";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    return accessReceipt;
  }, []);

  const loadGovernance = useCallback(async (signal?: AbortSignal) => {
    const result = await api("/api/creditex/activities", { signal });
    if (signal?.aborted) return;
    setPrograms((result.programs || []) as ProgramRecord[]);
    setActivities((result.activities || []) as ActivityRecord[]);
  }, [api]);

  useEffect(() => () => rulesRequest.current?.abort(), [session]);

  async function openRules() {
    if (selectTab("governance")) await fetchRules();
  }

  async function fetchRules() {
    rulesRequest.current?.abort();
    const controller = new AbortController();
    rulesRequest.current = controller;
    setRulesState("loading");
    try {
      await loadGovernance(controller.signal);
      if (!controller.signal.aborted) setRulesState("ready");
    } catch (error) {
      if (controller.signal.aborted) return;
      setRulesState("error");
      setNotice(workspaceMessage(error));
      setNoticeKind("error");
    }
  }

  const syncWorkspaceLocation = useEffectEvent(() => {
    if (!user || !session) return;
    const next = creditexWorkspaceFromSearch(window.location.search);
    if (!next || !canAccessTab(next)) {
      writeWorkspaceLocation(tab, jobTarget, true);
      setNoticeKind("error");
      setNotice("This link is invalid or you don’t have access to this section.");
      return;
    }
    if (next === "governance" && tab !== next) {
      if (selectTab(next, null, true)) void fetchRules();
      else writeWorkspaceLocation(tab, jobTarget, true);
      return;
    }
    if (!selectTab(next, creditexAuditFromSearch(window.location.search), true)) writeWorkspaceLocation(tab, jobTarget, true);
  });
  const navigationReady = Boolean(user && session);
  useEffect(() => {
    if (!navigationReady) return;
    const sync = () => syncWorkspaceLocation();
    const frame = window.requestAnimationFrame(sync);
    window.addEventListener('popstate', sync);
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener('popstate', sync); };
  }, [navigationReady, user?.uid]);

  const loadWorkspace = useCallback(() => {
    const activeUser = firebaseAuth.currentUser;
    if (!activeUser) return Promise.resolve();
    const activeUid = activeUser.uid;
    if (workspaceLoadRef.current?.uid === activeUid) {
      return workspaceLoadRef.current.promise;
    }
    const request = (async () => {
      setLoading(true);
      setLoadingMessage("Verifying Creditex access...");
      setNotice("");
      try {
        const result = await api("/api/creditex/session");
        if (firebaseAuth.currentUser?.uid !== activeUid) return;
        const nextSession = result.member as ComplianceSession;
        setSession(nextSession);
        setPrograms([]);
        setActivities([]);
        const requested = creditexWorkspaceFromSearch(window.location.search);
        const initial = requested && requested !== "governance" && canOpenCreditexWorkspace(requested, nextSession,
          key => hasCreditexPermission(nextSession, key)) ? requested : "home";
        setTab(initial);
        setJobTarget(initial === "cases" ? creditexAuditFromSearch(window.location.search) : null);
      } catch (error) {
        if (firebaseAuth.currentUser?.uid !== activeUid) return;
        setSession(null);
        setNotice(workspaceMessage(error));
        setNoticeKind("error");
      } finally {
        if (firebaseAuth.currentUser?.uid === activeUid) {
          setLoading(false);
          setLoadingMessage("Loading the protected compliance workspace...");
        }
      }
    })();
    workspaceLoadRef.current = { uid: activeUid, promise: request };
    void request.finally(() => {
      if (workspaceLoadRef.current?.promise === request) {
        workspaceLoadRef.current = null;
      }
    });
    return request;
  }, [api]);

  useEffect(
    () =>
      onAuthStateChanged(firebaseAuth, (nextUser) => {
        // Resolve the invitation before cached Firebase auth can request a private
        // session. Creating an account automatically signs it in, but setup still
        // needs to verify its email before the existing membership/MFA gate.
        const invitationEntries = new URLSearchParams(window.location.search).getAll("invite");
        const invitationEntry = invitationEntries.length === 0 ? null : invitationEntries.length === 1 ? invitationEntries[0] : "";
        setInvitationId(invitationEntry);
        const nextUid = nextUser?.uid || "";
        const identityChanged = authUidRef.current !== nextUid;
        authUidRef.current = nextUid;
        if (identityChanged) {
          if (workspaceLoadRef.current?.uid !== nextUid) {
            workspaceLoadRef.current = null;
          }
          setSession(null);
          setPrograms([]);
          setActivities([]);
          setGovernanceProgramId("");
          setGovernanceActivityId("");
          setProgramTemplateId("");
          setActivityTemplateId("");
          setProgramForm(emptyProgramForm());
          setActivityForm(emptyActivityForm());
          setTab("home");
          setJobTarget(null);
          setJobSearch({ query: "", nonce: 0 });
          setCustomerTarget("");
          setTaskTarget("");
          setConnectTarget({ peerId: "", intentId: "", nonce: 0 });
          auditDirty.current = fieldFormDirty.current = questionnaireDirty.current = callActive.current = false;
          setNotice("");
        }
        setUser(nextUser);
        if (!nextUser) setMfaRequired(false);
        setAuthReady(true);
        if (nextUser && invitationEntry === null) {
          setLoading(true);
          void loadWorkspace();
        }
        else {
          setLoading(false);
        }
      }),
    [loadWorkspace],
  );

  const completeInvitationSetup = useCallback(async () => {
    const activeUser = firebaseAuth.currentUser;
    if (!activeUser?.emailVerified) throw new Error("Verify your invited email before opening Creditex.");
    const activeUid = activeUser.uid;
    await activeUser.getIdToken(true);
    if (firebaseAuth.currentUser?.uid !== activeUid || !firebaseAuth.currentUser.emailVerified) {
      throw new Error("The signed-in account changed. Sign in with your invited email to continue.");
    }
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete("invite");
    window.history.replaceState(window.history.state, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    setInvitationId(null);
    await loadWorkspace();
  }, [loadWorkspace]);

  const selectedGovernanceProgram = useMemo(
    () =>
      programs.find((program) => program.id === governanceProgramId)
      || programs[0]
      || null,
    [governanceProgramId, programs],
  );
  const governanceProgramActivities = useMemo(
    () =>
      selectedGovernanceProgram
        ? activities.filter(
          (activity) => activity.programId === selectedGovernanceProgram.id,
        )
        : [],
    [activities, selectedGovernanceProgram],
  );
  const effectiveGovernanceActivityId = governanceProgramActivities.some(
    (activity) => activity.id === governanceActivityId,
  )
    ? governanceActivityId
    : "";
  const visibleGovernanceActivities = useMemo(
    () =>
      effectiveGovernanceActivityId
        ? governanceProgramActivities.filter(
          (activity) => activity.id === effectiveGovernanceActivityId,
        )
        : governanceProgramActivities,
    [effectiveGovernanceActivityId, governanceProgramActivities],
  );
  const selectedProgramTemplate = useMemo(
    () => governmentProgramTemplate(programTemplateId) || null,
    [programTemplateId],
  );
  const selectedActivityProgram = useMemo(
    () => programs.find((program) => program.id === activityForm.programId) || null,
    [activityForm.programId, programs],
  );
  const availableActivityTemplates = useMemo(
    () => governmentActivityTemplates(selectedActivityProgram?.programCode || ""),
    [selectedActivityProgram],
  );
  const selectedActivityTemplate = useMemo(
    () =>
      availableActivityTemplates.find(
        (activityTemplate) => activityTemplate.templateId === activityTemplateId,
      ) || null,
    [activityTemplateId, availableActivityTemplates],
  );
  const catalogueByJurisdiction = useMemo(
    () =>
      AUSTRALIAN_JURISDICTIONS.map((jurisdiction) => ({
        jurisdiction,
        programs: GOVERNMENT_PROGRAM_TEMPLATES.filter(
          (program) => program.jurisdiction === jurisdiction,
        ),
      })).filter((group) => group.programs.length > 0),
    [],
  );

  function chooseGovernanceProgram(programId: string) {
    setGovernanceProgramId(programId);
    setGovernanceActivityId("");
  }

  function chooseProgramTemplate(templateId: string) {
    setProgramTemplateId(templateId);
    const template = governmentProgramTemplate(templateId);
    if (!template) {
      setProgramForm(emptyProgramForm());
      return;
    }
    setProgramForm({
      ...emptyProgramForm(),
      programCode: template.programCode,
      name: template.name,
      schemeKind: template.outcomeClass,
      jurisdiction: template.jurisdiction,
      administeringBody: template.administeringBody,
      officialSourceUrl: template.officialSourceUrl,
      officialSourceTitle: template.officialSourceTitle,
      officialSourceCheckedAt: GOVERNMENT_CATALOGUE_REVIEWED_ON,
    });
  }

  function chooseActivityTemplate(templateId: string) {
    setActivityTemplateId(templateId);
    const template = availableActivityTemplates.find(
      (activityTemplate) => activityTemplate.templateId === templateId,
    );
    if (!template || !selectedActivityProgram) {
      setActivityForm((current) => ({
        ...emptyActivityForm(),
        programId: current.programId,
        jurisdiction: selectedActivityProgram?.jurisdiction || "",
      }));
      return;
    }
    setActivityForm((current) => ({
      ...emptyActivityForm(),
      programId: current.programId,
      activityKey: template.activityKey,
      title: template.title,
      serviceCategory: template.serviceCategory,
      registryActivityCode: template.registryActivityCode,
      specificationPart: template.specificationPart,
      productCategory: template.productCategory,
      scenarioCode: template.scenarioCode,
      scenario: template.scenario,
      jurisdiction: selectedActivityProgram.jurisdiction,
      officialSourceUrl: selectedActivityProgram.officialSourceUrl,
      officialSourceTitle: selectedActivityProgram.officialSourceTitle,
      officialSourceCheckedAt: GOVERNMENT_CATALOGUE_REVIEWED_ON,
    }));
  }

  async function signInEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy === "auth") return;
    setBusy("auth");
    setNotice("Signing in...");
    setNoticeKind("info");
    try {
      await signInWithEmailAndPassword(
        firebaseAuth,
        email.trim().toLowerCase(),
        password,
      );
      setPassword("");
    } catch (error) {
      if (!captureMfaError(error)) setNotice(authMessage(error));
      setNoticeKind("error");
    } finally {
      setBusy("");
    }
  }

  async function signInGoogle() {
    if (busy === "auth") return;
    setBusy("auth");
    setNotice("Opening secure Google sign-in...");
    setNoticeKind("info");
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await signInWithPopup(firebaseAuth, provider, browserPopupRedirectResolver);
    } catch (error) {
      if (!captureMfaError(error)) setNotice(authMessage(error));
      setNoticeKind("error");
    } finally {
      setBusy("");
    }
  }

  async function resetPassword() {
    if (busy === "auth") return;
    const accountEmail = email.trim().toLowerCase();
    if (!accountEmail) {
      setNotice("Enter your compliance account email first.");
      setNoticeKind("error");
      return;
    }
    setBusy("auth");
    try {
      await requestTLinkPasswordReset(accountEmail, "/creditex/compliance");
      setNotice("Request accepted. If this email has a login, check Inbox and Spam for “Reset your TLink password” from TLink.");
      setNoticeKind("success");
    } catch (error) {
      setNotice(tlinkPasswordResetErrorMessage(error));
      setNoticeKind("error");
    } finally {
      setBusy("");
    }
  }

  async function createProgram(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("program");
    setNotice("Saving the draft program...");
    setNoticeKind("info");
    try {
      await api("/api/creditex/activities", {
        method: "POST",
        body: JSON.stringify({ action: "create_program", ...programForm }),
      });
      setProgramForm(emptyProgramForm());
      setProgramTemplateId("");
      await loadGovernance();
      setNotice("Draft program saved. Review its official source before publication.");
      setNoticeKind("success");
    } catch (error) {
      setNotice(workspaceMessage(error));
      setNoticeKind("error");
    } finally {
      setBusy("");
    }
  }

  async function createActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("activity");
    setNotice("Saving the draft activity version...");
    setNoticeKind("info");
    try {
      await api("/api/creditex/activities", {
        method: "POST",
        body: JSON.stringify({
          action: "create_activity",
          ...activityForm,
          version: Number(activityForm.version),
        }),
      });
      setActivityForm(emptyActivityForm());
      setActivityTemplateId("");
      setActivityHasEndDate(false);
      await loadGovernance();
      setNotice(
        "Draft activity version saved. It is not available to installers until publication.",
      );
      setNoticeKind("success");
    } catch (error) {
      setNotice(workspaceMessage(error));
      setNoticeKind("error");
    } finally {
      setBusy("");
    }
  }

  async function changePublishState(
    entity: "program" | "activity",
    id: string,
    action: "publish" | "withdraw",
  ) {
    const reason = window.prompt(
      action === "publish"
        ? "State why this exact source-backed record is ready for independent publication review."
        : "Record the emergency withdrawal reason. Existing case snapshots remain unchanged.",
    )?.trim();
    if (!reason) return;
    if (
      action === "withdraw"
      && !window.confirm(
        "Withdraw this governed record immediately? It cannot return to draft or published state.",
      )
    ) return;
    setBusy(`${action}:${entity}:${id}`);
    setNotice(
      action === "publish"
        ? `Sealing the ${entity} for independent review...`
        : `Withdrawing the ${entity}...`,
    );
    setNoticeKind("info");
    try {
      await api("/api/creditex/activities", {
        method: "POST",
        body: JSON.stringify({
          action: action === "publish"
            ? `request_${entity}_publication`
            : `withdraw_${entity}`,
          [`${entity}Id`]: id,
          ...(action === "publish"
            ? { requestReason: reason }
            : { reason }),
        }),
      });
      await loadGovernance();
      setGovernanceRefreshToken((current) => current + 1);
      setNotice(
        action === "publish"
          ? `${readable(entity)} sealed. A different named administrator must approve the unchanged snapshot before publication.`
          : `${readable(entity)} withdrawn. Existing case snapshots remain retained.`,
      );
      setNoticeKind("success");
    } catch (error) {
      setNotice(workspaceMessage(error));
      setNoticeKind("error");
    } finally {
      setBusy("");
    }
  }

  async function deleteDraft(
    entity: "program" | "activity",
    id: string,
  ) {
    const warning = entity === "program"
      ? "Permanently delete this draft program? Deletion is allowed only when it has no activity versions. This cannot be undone."
      : "Permanently delete this draft activity version? Only an unpublished draft can be deleted. This cannot be undone.";
    if (!window.confirm(warning)) return;
    setBusy(`delete:${entity}:${id}`);
    setNotice(`Deleting the draft ${entity}...`);
    setNoticeKind("info");
    try {
      await api("/api/creditex/activities", {
        method: "POST",
        body: JSON.stringify({
          action: `delete_draft_${entity}`,
          [`${entity}Id`]: id,
        }),
      });
      if (entity === "program") {
        setActivityForm((current) => current.programId === id
          ? { ...current, programId: "" }
          : current);
      }
      await loadGovernance();
      setNotice(`Draft ${entity} deleted.`);
      setNoticeKind("success");
    } catch (error) {
      setNotice(workspaceMessage(error));
      setNoticeKind("error");
    } finally {
      setBusy("");
    }
  }

  const primaryTabs: { id: WorkspaceTab; label: string }[] = [
    { id: "home", label: "Home dashboard" },
    { id: "cases", label: "Jobs" },
    { id: "operations", label: "Corrections" },
    { id: "submissions", label: "Submissions" },
    { id: 'customers', label: 'Customers' },
    { id: "connect", label: "Connect" },
    { id: "tasks", label: "Tasks" },
  ];
  const toolsTabs: { id: WorkspaceTab; label: string }[] = [
    { id: "wattzun", label: "Wattzun" },
    ...(canOpenQuestionnaires ? [{ id: "compliance-questions" as const, label: "Training" }] : []),
    { id: "forms", label: "Forms" },
    { id: 'calculator', label: 'Calculator' },
    { id: 'map', label: 'Customer & job map' },
  ];
  const reviewTabs: { id: WorkspaceTab; label: string }[] = [
    ...(canReviewTraining ? [{ id: "onboarding" as const, label: "Trade onboarding" }] : []),
    { id: "team", label: "Team" },
  ];
  reviewTabs.push({ id: 'profile', label: 'My profile' }, { id: "settings", label: "Settings" });
  const visibleTabs = [...primaryTabs, ...toolsTabs, ...reviewTabs].filter(item => canAccessTab(item.id));

  const navigationTab = tab === 'sources' || tab === 'governance' ? 'settings' : tab;
  const focusableTab = visibleTabs.some(item => item.id === navigationTab) ? navigationTab : 'home';

  function handleWorkspaceTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
  ) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const currentIndex = visibleTabs.findIndex((item) => item.id === focusableTab);
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? visibleTabs.length - 1
        : ["ArrowDown", "ArrowRight"].includes(event.key)
          ? (currentIndex + 1) % visibleTabs.length
          : (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    const nextTab = visibleTabs[nextIndex].id;
    if (!selectTab(nextTab)) return;
    window.requestAnimationFrame(() => {
      document.getElementById(`creditex-tab-${nextTab}`)?.focus();
    });
  }

  if (invitationId !== null) return <CreditexInvitationSetup invitationId={invitationId} onComplete={completeInvitationSetup} />;

  if (resolver) return <main className={styles.shell}><FirebaseMfaChallenge resolver={resolver} onCancel={clearMfaChallenge} onComplete={clearMfaChallenge} /></main>;
  if (user && mfaRequired) return <main className={styles.shell}><TLinkPortalSwitcher current="creditex" user={user} /><FirebaseAccountSecurity key={user.uid} user={user} onComplete={async () => { setMfaRequired(false); await loadWorkspace(); }} /><p style={{ textAlign: "center" }}><button type="button" onClick={() => void signOut(firebaseAuth)}>Sign out</button></p></main>;

  if (!authReady || (user && loading)) {
    return (
      <main className={styles.shell} id="site-content">
        <div className={styles.loading} role="status">
          {loadingMessage}
        </div>
      </main>
    );
  }

  if (!user || !session) {
    return (
      <main className={styles.shell} id="site-content">
        <div className={styles.signInWrap}>
          <section className={styles.signInCard} aria-labelledby="creditex-sign-in-title">
            <div className={styles.signInIntro}>
              <div className={styles.brand}>
                <Image
                  src="/tlink-icon-192.png"
                  alt=""
                  aria-hidden="true"
                  width={48}
                  height={48}
                />
                <div>
                  <strong>TLink</strong>
                  <span>Creditex compliance</span>
                </div>
              </div>
              <TLinkPortalSwitcher current="creditex" user={user} /><h1>Your Creditex workspace</h1>
              <p>
                Review jobs, work with your team and prepare activity submissions.
              </p>
            </div>
            <form
              className={styles.signInForm}
              onSubmit={signInEmail}
              aria-busy={busy === "auth"}
            >
              <h2 id="creditex-sign-in-title">Sign in</h2>
              <p>
                Use the email already assigned to your compliance membership.
                There is no public registration on this portal.
              </p>
              {user ? (
                <>
                  <p>
                    Firebase is signed in as {user.email || "an account"}, but
                    the protected Creditex workspace did not open.
                  </p>
                  <button
                    className={styles.button}
                    type="button"
                    onClick={() => void loadWorkspace()}
                  >
                    Retry workspace
                  </button>
                  <button
                    className={styles.textButton}
                    type="button"
                    onClick={() => void signOut(firebaseAuth)}
                  >
                    Sign out this Firebase account
                  </button>
                </>
              ) : (
                <>
                  <label>
                    Email
                    <input
                      className={styles.input}
                      type="email"
                      autoComplete="username"
                      required
                      disabled={busy === "auth"}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </label>
                  <label>
                    Password
                    <input
                      className={styles.input}
                      type="password"
                      autoComplete="current-password"
                      required
                      disabled={busy === "auth"}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </label>
                  <button
                    className={styles.button}
                    type="submit"
                    disabled={busy === "auth"}
                  >
                    {busy === "auth" ? "Signing in..." : "Sign in securely"}
                  </button>
                  <button
                    className={styles.textButton}
                    type="button"
                    disabled={busy === "auth"}
                    onClick={resetPassword}
                  >
                    Reset password
                  </button>
                  <div className={styles.divider}>or</div>
                  <button
                    className={styles.secondaryButton}
                    type="button"
                    disabled={busy === "auth"}
                    onClick={signInGoogle}
                  >
                    Continue with Google
                  </button>
                </>
              )}
              {notice && (
                <p
                  className={styles.status}
                  data-kind={noticeKind}
                  role={noticeKind === "error" ? "alert" : "status"}
                >
                  {notice}
                </p>
              )}
            </form>
          </section>
        </div>
      </main>
    );
  }

  const gemsReview = session.role === "admin" && permitted("governance_manage")
    ? <CreditexGemsCountReview api={api} />
    : null;

  return (
    <main
      className={styles.shell}
      id="site-content"
      {...preferences.rootProps}
    >
      <PortalWorkspaceHeader onPortalSwitch={() => (!callActive.current || window.confirm("End the active call and switch dashboard?")) && (!(fieldFormDirty.current || questionnaireDirty.current) || window.confirm("Discard unsaved form or compliance questions?")) && (!auditDirty.current || window.confirm("Discard the unsaved audit answers?"))} context="Compliance workspace" organisation={session.organisation.tradingName || session.organisation.legalName} displayName={preferences.profile.displayName || session.displayName || session.email} preferences={preferences}
        onSearch={searchJobs} destinations={visibleTabs} onDestination={navigateVisibleTab} canSearchJobs={permitted("jobs")}
        notificationControl={<CreditexNotifications key={user.uid} user={user} onOpen={openNotification}/>} onProfile={() => selectTab('profile')} onSettings={() => selectTab("settings")} onSignOut={() => { if (callActive.current && !window.confirm("End the active customer call and sign out?")) return; if ((fieldFormDirty.current || questionnaireDirty.current || auditDirty.current) && !window.confirm("Discard unsaved form or compliance review changes and sign out?")) return; void signOut(firebaseAuth); }} />
      <div className={styles.frame}>
        <aside className={styles.sidebar} aria-label="Creditex navigation">
          <label className={styles.mobileNavigation}>
            Workspace
            <select value={navigationTab} onChange={(event) => {
              const next = visibleTabs.find((item) => item.id === event.target.value);
              if (next) selectTab(next.id);
            }}>
              {visibleTabs.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <nav className={styles.tabs} aria-label="Creditex workspace" role="tablist" aria-orientation="vertical">
            <div className={styles.navGroup} role="presentation">
              <span className={styles.groupLabel}>Daily work</span>
              {primaryTabs.filter(item => canAccessTab(item.id)).map((item) => <button key={item.id} className={styles.tab} type="button" role="tab" id={`creditex-tab-${item.id}`} aria-controls={`creditex-panel-${item.id === 'settings' && navigationTab !== tab ? tab : item.id}`} aria-selected={navigationTab === item.id} tabIndex={focusableTab === item.id ? 0 : -1} onClick={() => selectTab(item.id)} onKeyDown={handleWorkspaceTabKeyDown}><WorkspaceIcon tab={item.id} /><span>{item.label}</span></button>)}
            </div>
            <div className={styles.navGroup} role="presentation">
              <span className={styles.groupLabel}>Compliance</span>
              {toolsTabs.filter(item => canAccessTab(item.id)).map((item) => <button key={item.id} className={styles.tab} type="button" role="tab" id={`creditex-tab-${item.id}`} aria-controls={`creditex-panel-${item.id === 'settings' && navigationTab !== tab ? tab : item.id}`} aria-selected={navigationTab === item.id} tabIndex={focusableTab === item.id ? 0 : -1} onClick={() => selectTab(item.id)} onKeyDown={handleWorkspaceTabKeyDown}><WorkspaceIcon tab={item.id} /><span>{item.label}</span></button>)}
            </div>
            <div className={styles.navGroup} role="presentation">
              <span className={styles.groupLabel}>Management</span>
              {reviewTabs.filter(item => canAccessTab(item.id)).map((item) => <button key={item.id} className={styles.tab} type="button" role="tab" id={`creditex-tab-${item.id}`} aria-controls={`creditex-panel-${item.id === 'settings' && navigationTab !== tab ? tab : item.id}`} aria-selected={navigationTab === item.id} tabIndex={focusableTab === item.id ? 0 : -1} onClick={() => selectTab(item.id)} onKeyDown={handleWorkspaceTabKeyDown}><WorkspaceIcon tab={item.id} /><span>{item.label}</span></button>)}
            </div>
          </nav>
          <div className={styles.railFooter}>
            <span>Partner workspace</span>
            <strong>{session.organisation.tradingName || session.organisation.legalName}</strong>
          </div>
        </aside>
        <div className={styles.workspace}>
        <div ref={content} className={styles.content}>
        {['sources', 'governance', 'onboarding'].includes(tab) && (
          <section className={styles.hero}>
            <div className={styles.heroCopy}>
              <h1>
                {tab === "sources"
                  ? "Official sources"
                  : tab === "onboarding"
                    ? "Business and training review"
                  : "Government rules"}
              </h1>
            </div>
            {['sources', 'governance'].includes(tab) && <button type="button" className={styles.secondaryButton} onClick={() => selectTab('settings')}>Back to settings</button>}
            <details className={styles.guardrail}>
              <summary>About publication and case decisions</summary>
              <p>
                Activity publication records source provenance and effective
                dates. It does not make a financial, technical or regulator
                decision for a case.
              </p>
            </details>
          </section>
        )}

        {notice && (
          <p
            className={styles.status}
            data-kind={noticeKind}
            role={noticeKind === "error" ? "alert" : "status"}
          >
            {notice}
          </p>
        )}

        {tab === "home" && <section id="creditex-panel-home" role="tabpanel" aria-labelledby="creditex-tab-home">
          {gemsReview && <ProductRegistryAlerts gemsReview={gemsReview} />}
          <CreditexHomeDashboard key={`${user.uid}:${permitted("jobs")}`} user={user} canManageTeam={permitted('team_access') || permitted('team_details')} onNavigate={selectTab} onAudit={(stage, emptyForUid) => searchJobs("", stage, emptyForUid)} canAccess={canAccessTab} /></section>}
        {tab === "wattzun" && <section id="creditex-panel-wattzun" role="tabpanel" aria-labelledby="creditex-tab-wattzun"><WattzunToolsWorkspace user={user} portal="creditex" creditexTabs={visibleTabs.map(item => item.id)} onCreditexNavigate={navigateVisibleTab} /></section>}
        {tab === "connect" && <section id="creditex-panel-connect" role="tabpanel" aria-labelledby="creditex-tab-connect"><PortalConnectWorkspace key={`${user.uid}:${connectTarget.nonce}`} workspace="creditex" user={user} initialIntentId={connectTarget.intentId} initialPeerId={connectTarget.peerId} canViewCustomers={permitted('customers')} canMessageTeam={permitted('messages')} onActiveChange={reportCallActive}/></section>}
        {tab === "tasks" && <section id="creditex-panel-tasks" role="tabpanel" aria-labelledby="creditex-tab-tasks"><PortalTeamWorkspace key={`${user.uid}:${taskTarget}`} workspace="creditex" user={user} view="tasks" initialTaskId={taskTarget}/></section>}
        {tab === 'profile' && <section id="creditex-panel-profile" role="tabpanel" aria-labelledby="creditex-tab-profile"><PortalWorkspacePreferences controller={preferences}/></section>}
        {tab === 'customers' && <section id="creditex-panel-customers" role="tabpanel" aria-labelledby="creditex-tab-customers"><CreditexCustomerDirectory user={user} initialCustomerId={customerTarget} onOpenJob={openJob} onContact={openContact} canOpenJobs={permitted('jobs')}/></section>}
        {tab === 'calculator' && <section className={styles.calculatorPanel} id="creditex-panel-calculator" role="tabpanel" aria-labelledby="creditex-tab-calculator">
          <h1>Calculator</h1>
          {gemsReview}
          <CreditexAllProgramCalculator api={api} role={session.role}/>
        </section>}
        {tab === 'map' && <section id="creditex-panel-map" role="tabpanel" aria-labelledby="creditex-tab-map"><CreditexCustomerMap user={user} canViewCustomers={permitted('customers')} canViewJobs={permitted('jobs')} onOpenRecord={record => { if (record.kind === 'job') openJob(record.id); else if (selectTab('customers')) setCustomerTarget(record.id); }}/></section>}
        {tab === "settings" && <section className={styles.settingsPanel} id="creditex-panel-settings" role="tabpanel" aria-labelledby="creditex-tab-settings"><h1>Workspace settings</h1><button className={styles.secondaryButton} type="button" onClick={() => selectTab('profile')}>My profile &amp; appearance</button>{permitted('governance') && <details className={styles.supportingTools}><summary>Rules &amp; source management</summary><div><p>Maintain the official documents and rules used by published compliance forms and calculations.</p><div className={styles.settingsActions}><button className={styles.secondaryButton} type="button" onClick={() => selectTab('sources')}>Official sources</button>{session.role === 'admin' && <button className={styles.secondaryButton} type="button" onClick={() => void openRules()}>Government rules</button>}</div></div></details>}{permitted('voice_setup') && <details className={styles.voiceSettings}><summary>Audit phone setup</summary><CreditexVoiceSetupPanel user={user}/></details>}</section>}

        {tab === "cases" && (
          <div
            id="creditex-panel-cases"
            role="tabpanel"
            aria-labelledby="creditex-tab-cases"
          >
            {emptyAudit && <p role="status">{emptyAudit === "awaiting" ? "No jobs awaiting audit." : "No completed audits."} Checking for updates...</p>}
            {jobTarget ? <CreditexJobAuditDesk key={jobTarget} user={user} intentId={jobTarget} onClose={() => selectTab("cases")} onChanged={() => setJobSearch(current => ({ ...current, nonce: current.nonce + 1 }))} onDirtyChange={reportAuditDirty}/> : <CreditexPlannedIntakeQueue key={`${user.uid}:${jobSearch.nonce}`} initialSearch={jobSearch.query} initialAudit={jobSearch.audit} initialEmptyAudit={emptyAudit} initialLoad={initialQueue?.read} api={api} onDirtyChange={reportAuditDirty} />}
          </div>
        )}

        {tab === "operations" && (
          <div id="creditex-panel-operations" role="tabpanel" aria-labelledby="creditex-tab-operations">
            <CreditexPlannedIntakeQueue key={`${user.uid}:corrections`} mode="corrections" initialLoad={initialQueue?.read} api={api} onDirtyChange={reportAuditDirty} />
          </div>
        )}

        {tab === "sources" && (
          <section
            className={`${styles.panel} ${styles.governancePanel}`}
            id="creditex-panel-sources"
            role="tabpanel"
            aria-labelledby="creditex-tab-settings"
          >
            <CreditexOfficialSourceWorkbench
              api={api}
              canCapture={
                canEditRules && ["admin", "case_manager"].includes(session.role)
              }
              canReview={
                canEditRules && session.role === "admin"
                && session.governanceIdentityVerified
              }
              onDownload={downloadOfficialSource}
            />
          </section>
        )}

        {tab === "forms" && (
          <section
            className={`${styles.panel} ${styles.governancePanel}`}
            id="creditex-panel-forms"
            role="tabpanel"
            aria-labelledby="creditex-tab-forms"
          >
            <CreditexActivityWorkPackGovernance
              api={api}
              canManageGovernance={permitted('governance')}
              endpoint="/api/creditex/work-packs"
              sourceEndpoint="/api/creditex/official-sources"
              sourceBatchEndpoint="/api/creditex/official-sources/batch-import"
              canCaptureSource={canEditRules && ["admin", "case_manager"].includes(session.role)}
              fieldMasterCanAuthor={session.canEditFieldMasters}
              fieldMasterCanPublish={permitted('forms_publish')}
              onManageFormAccess={permitted("team_access") ? () => selectTab("team") : undefined}
              onFieldFormDirtyChange={reportFieldFormDirty}
              onDownloadSource={downloadOfficialSource}
              contextLabel="Creditex"
            />
          </section>
        )}

        {tab === "team" && (permitted('team_access') || permitted('team_details')) && (
          <section className={styles.panel} id="creditex-panel-team" role="tabpanel" aria-labelledby="creditex-tab-team">
            <CreditexTeamAccess session={session} onSessionChanged={loadWorkspace} />
          </section>
        )}

        {tab === "submissions" && (
          <section
            className={styles.panel}
            id="creditex-panel-submissions"
            role="tabpanel"
            aria-labelledby="creditex-tab-submissions"
          >
            <CreditexRegistryWorkspace
              api={api}
              endpoint={registryEndpoint}
              outputEndpoint={outputEndpoint}
            >
              <CreditexOutputActions
                api={api}
                endpoint={outputEndpoint}
                contextLabel={usePlatformSubmissionAccess ? "Australian Energy Assessments administration" : "Creditex compliance"}
              />
            </CreditexRegistryWorkspace>
          </section>
        )}

        {tab === "onboarding" && user && canReviewTraining && <section className={`${styles.panel} ${styles.governancePanel}`} id="creditex-panel-onboarding" role="tabpanel" aria-labelledby="creditex-tab-onboarding"><CreditexOnboardingReviewWorkspace api={api} user={user} canReview={canReviewTraining} /></section>}
        {tab === "compliance-questions" && canOpenQuestionnaires && <section className={`${styles.panel} ${styles.governancePanel}`} id="creditex-panel-compliance-questions" role="tabpanel" aria-labelledby="creditex-tab-compliance-questions"><TrainingQuestionnaireEditor api={api} canEdit={canOpenQuestionnaires} onDirtyChange={reportQuestionnaireDirty} /></section>}

        {tab === "governance" && canAccessTab("governance") && rulesState !== "ready" && (
          <section id="creditex-panel-governance" role="tabpanel" aria-labelledby="creditex-tab-settings">
            {rulesState === "loading" ? <p role="status">Loading rules...</p> : <button type="button" className={styles.secondaryButton} onClick={() => void openRules()}>Try again</button>}
          </section>
        )}
        {tab === "governance" && canAccessTab("governance") && rulesState === "ready" && (
          <section
            className={`${styles.panel} ${styles.governancePanel}`}
            id="creditex-panel-governance"
            role="tabpanel"
            aria-labelledby="creditex-tab-settings"
          >
            <header className={styles.panelHeader}>
              <div>
                <h2 id="governance-title">Program and activity governance</h2>
                <p>
                  Admin-only control for effective-dated records backed by an
                  official source.
                </p>
              </div>
            </header>

            <section
              className={styles.governanceScope}
              aria-labelledby="governance-scope-title"
            >
              <div>
                <span>ACTIVE PROGRAM WORKSPACE</span>
                <h3 id="governance-scope-title">
                  {selectedGovernanceProgram
                    ? `${selectedGovernanceProgram.programCode} | ${selectedGovernanceProgram.name}`
                    : "No governed program selected"}
                </h3>
                <p>
                  Program and activity tabs keep every government-source
                  version and evidence decision separated. Creditex verifies
                  the operational transcription but does not author the rule.
                </p>
              </div>
              <label>
                Activity version
                <select
                  className={styles.select}
                  value={effectiveGovernanceActivityId}
                  disabled={!governanceProgramActivities.length}
                  onChange={(event) =>
                    setGovernanceActivityId(event.target.value)}
                >
                  <option value="">All activities in this program</option>
                  {governanceProgramActivities.map((activity) => (
                    <option key={activity.id} value={activity.id}>
                      {activity.registryActivityCode || activity.activityKey}
                      {" "}| Version {activity.version} | {activity.title}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <section
              className={styles.cataloguePanel}
              aria-labelledby="government-catalogue-title"
            >
              <div className={styles.catalogueHeader}>
                <div>
                  <span className={styles.eyebrow}>OFFICIAL DISCOVERY CATALOGUE</span>
                  <h3 id="government-catalogue-title">
                    Australian government program pathways
                  </h3>
                  <p>
                    Reviewed {dateOnly(GOVERNMENT_CATALOGUE_REVIEWED_ON)}.
                    These controlled templates separate certificates, retailer
                    obligations, rebates, grants, loans, tariffs and specialist
                    project pathways. A template is not an activated rule.
                  </p>
                </div>
                <div className={styles.catalogueSummary}>
                  <strong>{GOVERNMENT_PROGRAM_TEMPLATES.length}</strong>
                  <span>program pathways</span>
                  <strong>{GOVERNMENT_ACTIVITY_TEMPLATES.length}</strong>
                  <span>activity templates</span>
                </div>
              </div>
              <div className={styles.catalogueGrid}>
                {catalogueByJurisdiction.map((group) => (
                  <section key={group.jurisdiction}>
                    <h4>
                      {group.jurisdiction === "AU"
                        ? "Australia-wide"
                        : group.jurisdiction}
                    </h4>
                    <div>
                      {group.programs.map((program) => {
                        const activityCount = governmentActivityTemplates(
                          program.programCode,
                        ).length;
                        return (
                          <article key={program.templateId}>
                            <div>
                              <strong>{program.programCode}</strong>
                              <span data-state={program.catalogueState}>
                                {readable(program.catalogueState)}
                              </span>
                            </div>
                            <h5>{program.name}</h5>
                            <p>
                              {readable(program.outcomeClass)}
                              {" | "}
                              {activityCount} controlled{" "}
                              {activityCount === 1 ? "activity" : "activities"}
                            </p>
                            <p>{program.operatingNote}</p>
                            <a
                              href={program.officialSourceUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open official source
                            </a>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
              <p className={styles.catalogueCaveat}>
                Before publication, a named administrator must capture the
                exact effective instrument, source version, dates, content hash,
                evidence policy and any Creditex accreditation or connector
                restriction. Closed, future, limited and specialist routes stay
                unavailable to installers unless independently verified.
              </p>
            </section>

            {canEditRules && <div className={styles.governanceGrid}>
              <section className={styles.formCard}>
                <h3>Create draft program</h3>
                <p>
                  Draft first, verify the source, then use the explicit publish
                  action below.
                </p>
                <form className={styles.formGrid} onSubmit={createProgram}>
                  <label className={styles.wide}>
                    Government program template
                    <select
                      className={styles.select}
                      value={programTemplateId}
                      onChange={(event) =>
                        chooseProgramTemplate(event.target.value)}
                    >
                      <option value="">Start from a controlled template</option>
                      {AUSTRALIAN_JURISDICTIONS.map((jurisdiction) => {
                        const templates = GOVERNMENT_PROGRAM_TEMPLATES.filter(
                          (program) => program.jurisdiction === jurisdiction,
                        );
                        return templates.length ? (
                          <optgroup
                            key={jurisdiction}
                            label={
                              jurisdiction === "AU"
                                ? "Australia-wide"
                                : jurisdiction
                            }
                          >
                            {templates.map((program) => (
                              <option
                                key={program.templateId}
                                value={program.templateId}
                              >
                                {program.programCode} | {program.name} |{" "}
                                {readable(program.outcomeClass)}
                              </option>
                            ))}
                          </optgroup>
                        ) : null;
                      })}
                    </select>
                  </label>
                  {selectedProgramTemplate && (
                    <div className={`${styles.templateNotice} ${styles.wide}`}>
                      <strong>
                        {readable(selectedProgramTemplate.catalogueState)} source
                        template
                      </strong>
                      <p>{selectedProgramTemplate.operatingNote}</p>
                      <p>
                        Template values are a research starting point. Add the
                        exact source version and SHA-256 before saving a draft.
                      </p>
                    </div>
                  )}
                  <label>
                    Program code
                    <input
                      className={styles.input}
                      required
                      maxLength={60}
                      value={programForm.programCode}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          programCode: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Jurisdiction
                    <select
                      className={styles.select}
                      required
                      value={programForm.jurisdiction}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          jurisdiction: event.target.value,
                        }))
                      }
                    >
                      <option value="">Choose a jurisdiction</option>
                      {AUSTRALIAN_JURISDICTIONS.map((jurisdiction) => (
                        <option key={jurisdiction} value={jurisdiction}>
                          {jurisdiction === "AU" ? "Australia-wide" : jurisdiction}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.wide}>
                    Program name
                    <input
                      className={styles.input}
                      required
                      maxLength={180}
                      value={programForm.name}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Outcome class
                    <select
                      className={styles.select}
                      required
                      value={programForm.schemeKind}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          schemeKind: event.target.value,
                        }))
                      }
                    >
                      <option value="">Choose the government outcome</option>
                      {COMPLIANCE_OUTCOME_CLASSES.map((outcomeClass) => (
                        <option key={outcomeClass} value={outcomeClass}>
                          {readable(outcomeClass)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Administering body
                    <input
                      className={styles.input}
                      required
                      maxLength={180}
                      value={programForm.administeringBody}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          administeringBody: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Official source URL
                    <input
                      className={styles.input}
                      type="url"
                      required
                      value={programForm.officialSourceUrl}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          officialSourceUrl: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Official source title
                    <input
                      className={styles.input}
                      required
                      maxLength={240}
                      value={programForm.officialSourceTitle}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          officialSourceTitle: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Source version
                    <input
                      className={styles.input}
                      maxLength={100}
                      value={programForm.officialSourceVersion}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          officialSourceVersion: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Source checked date
                    <input
                      className={styles.input}
                      type="date"
                      required
                      value={programForm.officialSourceCheckedAt}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          officialSourceCheckedAt: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Source SHA-256
                    <input
                      className={styles.input}
                      required
                      minLength={64}
                      maxLength={64}
                      pattern="[0-9a-fA-F]{64}"
                      value={programForm.officialSourceSha256}
                      onChange={(event) =>
                        setProgramForm((current) => ({
                          ...current,
                          officialSourceSha256: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <button
                    className={`${styles.button} ${styles.wide}`}
                    type="submit"
                    disabled={busy === "program"}
                  >
                    Save draft program
                  </button>
                </form>
              </section>

              <section className={styles.formCard}>
                <h3>Create draft activity version</h3>
                <p>
                  Keep registry code, specification part, product category and
                  scenario in separate fields.
                </p>
                <form className={styles.formGrid} onSubmit={createActivity}>
                  <label className={styles.wide}>
                    Program
                    <select
                      className={styles.select}
                      required
                      value={activityForm.programId}
                      onChange={(event) => {
                        const selected = programs.find(
                          (program) => program.id === event.target.value,
                        );
                        setActivityTemplateId("");
                        setActivityHasEndDate(false);
                        setActivityForm({
                          ...emptyActivityForm(),
                          programId: event.target.value,
                          jurisdiction: selected?.jurisdiction || "",
                        });
                      }}
                    >
                      <option value="">Choose a program</option>
                      {programs
                        .filter((program) => program.publishState !== "withdrawn")
                        .map((program) => (
                          <option key={program.id} value={program.id}>
                            {program.programCode} · {program.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className={styles.wide}>
                    Government activity template
                    <select
                      className={styles.select}
                      value={activityTemplateId}
                      disabled={!activityForm.programId}
                      onChange={(event) =>
                        chooseActivityTemplate(event.target.value)}
                    >
                      <option value="">
                        {activityForm.programId
                          ? availableActivityTemplates.length
                            ? "Choose a controlled activity"
                            : "No controlled activity template is available"
                          : "Choose a program first"}
                      </option>
                      {availableActivityTemplates.map((activityTemplate) => (
                        <option
                          key={activityTemplate.templateId}
                          value={activityTemplate.templateId}
                          disabled={
                            activityTemplate.catalogueState === "closed"
                            || activityTemplate.catalogueState === "future"
                          }
                        >
                          {activityTemplate.registryActivityCode} |{" "}
                          {activityTemplate.title} |{" "}
                          {readable(activityTemplate.catalogueState)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedActivityTemplate && (
                    <div className={`${styles.templateNotice} ${styles.wide}`}>
                      <strong>
                        {selectedActivityTemplate.registryActivityCode} |{" "}
                        {readable(selectedActivityTemplate.catalogueState)}
                      </strong>
                      <p>
                        Confirm the exact official product category, scenario,
                        effective dates, source version and evidence requirements.
                        This selection does not calculate or create an outcome.
                      </p>
                    </div>
                  )}
                  <label>
                    Activity key
                    <input
                      className={styles.input}
                      required
                      maxLength={100}
                      value={activityForm.activityKey}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          activityKey: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Version
                    <input
                      className={styles.input}
                      type="number"
                      required
                      min={1}
                      step={1}
                      value={activityForm.version}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          version: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Activity title
                    <input
                      className={styles.input}
                      required
                      maxLength={220}
                      value={activityForm.title}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          title: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Service category
                    <select
                      className={styles.select}
                      value={activityForm.serviceCategory}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          serviceCategory: event.target.value,
                        }))
                      }
                    >
                      {SERVICE_CATEGORIES.map((category) => (
                        <option key={category} value={category}>
                          {readable(category)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Jurisdiction
                    <select
                      className={styles.select}
                      required
                      value={activityForm.jurisdiction}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          jurisdiction: event.target.value,
                        }))
                      }
                    >
                      <option value="">Choose a jurisdiction</option>
                      {AUSTRALIAN_JURISDICTIONS.map((jurisdiction) => (
                        <option key={jurisdiction} value={jurisdiction}>
                          {jurisdiction === "AU" ? "Australia-wide" : jurisdiction}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Registry activity code
                    <input
                      className={styles.input}
                      maxLength={80}
                      value={activityForm.registryActivityCode}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          registryActivityCode: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Specification part
                    <input
                      className={styles.input}
                      maxLength={80}
                      value={activityForm.specificationPart}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          specificationPart: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Product category
                    <input
                      className={styles.input}
                      required
                      maxLength={160}
                      value={activityForm.productCategory}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          productCategory: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Scenario code
                    <input
                      className={styles.input}
                      maxLength={80}
                      value={activityForm.scenarioCode}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          scenarioCode: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Scenario
                    <textarea
                      className={styles.textarea}
                      required
                      maxLength={2000}
                      value={activityForm.scenario}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          scenario: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Effective from
                    <input
                      className={styles.input}
                      type="date"
                      required
                      value={activityForm.effectiveFrom}
                      data-date-range-group={
                        activityHasEndDate
                          ? "creditex-activity-effective"
                          : undefined
                      }
                      data-date-range-role={
                        activityHasEndDate ? "start" : undefined
                      }
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          effectiveFrom: event.target.value,
                        }))
                      }
                    />
                  </label>
                  {activityHasEndDate ? (
                    <label>
                      Effective to
                      <input
                        className={styles.input}
                        type="date"
                        min={activityForm.effectiveFrom}
                        value={activityForm.effectiveTo}
                        data-date-range-group="creditex-activity-effective"
                        data-date-range-role="end"
                        onChange={(event) =>
                          setActivityForm((current) => ({
                            ...current,
                            effectiveTo: event.target.value,
                          }))
                        }
                      />
                    </label>
                  ) : (
                    <div>
                      <span className={styles.label}>Effective to</span>
                      <button
                        className={styles.textButton}
                        type="button"
                        onClick={() => setActivityHasEndDate(true)}
                      >
                        Add an end date
                      </button>
                    </div>
                  )}
                  {activityHasEndDate && (
                    <button
                      className={`${styles.textButton} ${styles.wide}`}
                      type="button"
                      onClick={() => {
                        setActivityHasEndDate(false);
                        setActivityForm((current) => ({
                          ...current,
                          effectiveTo: "",
                        }));
                      }}
                    >
                      Keep this version open ended
                    </button>
                  )}
                  <label className={styles.wide}>
                    Official source URL
                    <input
                      className={styles.input}
                      type="url"
                      required
                      value={activityForm.officialSourceUrl}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          officialSourceUrl: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Official source title
                    <input
                      className={styles.input}
                      required
                      maxLength={240}
                      value={activityForm.officialSourceTitle}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          officialSourceTitle: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Source version
                    <input
                      className={styles.input}
                      maxLength={100}
                      value={activityForm.officialSourceVersion}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          officialSourceVersion: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    Source checked date
                    <input
                      className={styles.input}
                      type="date"
                      required
                      value={activityForm.officialSourceCheckedAt}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          officialSourceCheckedAt: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Source SHA-256
                    <input
                      className={styles.input}
                      required
                      minLength={64}
                      maxLength={64}
                      pattern="[0-9a-fA-F]{64}"
                      value={activityForm.officialSourceSha256}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          officialSourceSha256: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.wide}>
                    Requirements snapshot JSON
                    <textarea
                      className={styles.textarea}
                      required
                      spellCheck={false}
                      value={activityForm.requirementsSnapshot}
                      onChange={(event) =>
                        setActivityForm((current) => ({
                          ...current,
                          requirementsSnapshot: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <button
                    className={`${styles.button} ${styles.wide}`}
                    type="submit"
                    disabled={busy === "activity"}
                  >
                    Save draft activity version
                  </button>
                </form>
              </section>
            </div>}

            <p className={styles.warning}>
              Publication requires a second named administrator reviewing the
              exact sealed snapshot. It controls catalogue availability only
              and does not authorise an installation outcome. Emergency
              withdrawal remains immediate, audited and irreversible.
            </p>
            {canEditRules && !canRequestPublication && (
              <p className={styles.warning}>
                This shared account may administer drafts but cannot request
                or approve publication. Invite at least two named Creditex
                administrators to operate the independent publication
                controls.
              </p>
            )}

            <CreditexEvidencePolicyGovernance
              key={`${selectedGovernanceProgram?.id || "none"}:${
                effectiveGovernanceActivityId || "all"
              }`}
              api={api}
              activities={visibleGovernanceActivities}
              programs={
                selectedGovernanceProgram ? [selectedGovernanceProgram] : []
              }
              selectedProgramId={selectedGovernanceProgram?.id || ""}
              selectedActivityVersionId={effectiveGovernanceActivityId}
              refreshToken={governanceRefreshToken}
              onChanged={loadGovernance}
              canEditRules={canEditRules}
              canRequestPublication={canRequestPublication}
            />

            <section className={styles.formCard}>
              <h3>Selected program</h3>
              <div className={styles.records}>
                {(selectedGovernanceProgram
                  ? [selectedGovernanceProgram]
                  : []
                ).map((program) => (
                  <article className={styles.record} key={program.id}>
                    <div>
                      <h4>
                        {program.programCode} · {program.name}
                      </h4>
                      <p>
                        {program.jurisdiction} · {program.administeringBody} ·{" "}
                        {readable(program.publishState)}
                      </p>
                      <p>
                        Source checked {dateOnly(program.officialSourceCheckedAt)}
                        {program.officialSourceVersion
                          ? ` · ${program.officialSourceVersion}`
                          : ""}
                      </p>
                    </div>
                    <div className={styles.recordActions}>
                      <a
                        className={styles.textButton}
                        href={program.officialSourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Official source
                      </a>
                      {canEditRules && program.publishState === "draft" && (
                        <>
                          <button
                            className={styles.button}
                            type="button"
                            disabled={
                              Boolean(busy)
                              || !canRequestPublication
                              || Boolean(program.pendingPublicationRequestId)
                            }
                            onClick={() =>
                              void changePublishState(
                                "program",
                                program.id,
                                "publish",
                              )
                            }
                          >
                            {program.pendingPublicationRequestId
                              ? "Waiting for review"
                              : "Request publication"}
                          </button>
                          <button
                            className={styles.dangerButton}
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() =>
                              void deleteDraft("program", program.id)
                            }
                          >
                            Delete draft
                          </button>
                        </>
                      )}
                      {canEditRules && program.publishState === "published" && (
                        <button
                          className={styles.dangerButton}
                          type="button"
                          disabled={
                            Boolean(busy) || !canRequestPublication
                          }
                          onClick={() =>
                            void changePublishState(
                              "program",
                              program.id,
                              "withdraw",
                            )
                          }
                        >
                          Withdraw
                        </button>
                      )}
                    </div>
                  </article>
                ))}
                {!selectedGovernanceProgram && (
                  <div className={styles.empty}>No governed programs yet.</div>
                )}
              </div>
            </section>

            <section className={styles.formCard}>
              <h3>
                {effectiveGovernanceActivityId
                  ? "Selected activity version"
                  : "Activity versions in this program"}
              </h3>
              <div className={styles.records}>
                {visibleGovernanceActivities.map((activity) => (
                  <article className={styles.record} key={activity.id}>
                    <div>
                      <h4>
                        {activity.programCode} ·{" "}
                        {activity.registryActivityCode || activity.activityKey} ·
                        Version {activity.version}
                      </h4>
                      <p>
                        {activity.title} · {activity.productCategory} ·{" "}
                        {readable(activity.publishState)}
                      </p>
                      <p>
                        Effective {dateOnly(activity.effectiveFrom)} to{" "}
                        {dateOnly(activity.effectiveTo)} · Source checked{" "}
                        {dateOnly(activity.officialSourceCheckedAt)}
                      </p>
                    </div>
                    <div className={styles.recordActions}>
                      <a
                        className={styles.textButton}
                        href={activity.officialSourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Official source
                      </a>
                      {canEditRules && activity.publishState === "draft" && (
                        <>
                          <button
                            className={styles.button}
                            type="button"
                            disabled={
                              Boolean(busy)
                              || !canRequestPublication
                              || Boolean(activity.pendingPublicationRequestId)
                            }
                            onClick={() =>
                              void changePublishState(
                                "activity",
                                activity.id,
                                "publish",
                              )
                            }
                          >
                            {activity.pendingPublicationRequestId
                              ? "Waiting for review"
                              : "Request publication"}
                          </button>
                          <button
                            className={styles.dangerButton}
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() =>
                              void deleteDraft("activity", activity.id)
                            }
                          >
                            Delete draft
                          </button>
                        </>
                      )}
                      {canEditRules && activity.publishState === "published" && (
                        <button
                          className={styles.dangerButton}
                          type="button"
                          disabled={
                            Boolean(busy) || !canRequestPublication
                          }
                          onClick={() =>
                            void changePublishState(
                              "activity",
                              activity.id,
                              "withdraw",
                            )
                          }
                        >
                          Withdraw
                        </button>
                      )}
                    </div>
                  </article>
                ))}
                {!visibleGovernanceActivities.length && (
                  <div className={styles.empty}>
                    No governed activity versions in this program.
                  </div>
                )}
              </div>
            </section>

            <nav
              className={styles.governanceProgramTabs}
              aria-label="Governance program and activity workspaces"
            >
              <span>Programs</span>
              <div>
                {programs.map((program) => {
                  const selected = program.id === selectedGovernanceProgram?.id;
                  return (
                    <button
                      key={program.id}
                      type="button"
                      aria-pressed={selected}
                      data-selected={selected}
                      onClick={() => chooseGovernanceProgram(program.id)}
                    >
                      <strong>{program.programCode}</strong>
                      <small>{program.name}</small>
                    </button>
                  );
                })}
                {!programs.length && (
                  <small>No governed programs have been created.</small>
                )}
              </div>
              {selectedGovernanceProgram && (
                <>
                  <span>Activities</span>
                  <div>
                    <button
                      type="button"
                      aria-pressed={!effectiveGovernanceActivityId}
                      data-selected={!effectiveGovernanceActivityId}
                      onClick={() => setGovernanceActivityId("")}
                    >
                      <strong>All activities</strong>
                      <small>{governanceProgramActivities.length} versions</small>
                    </button>
                    {governanceProgramActivities.map((activity) => {
                      const selected =
                        activity.id === effectiveGovernanceActivityId;
                      return (
                        <button
                          key={activity.id}
                          type="button"
                          aria-pressed={selected}
                          data-selected={selected}
                          onClick={() =>
                            setGovernanceActivityId(activity.id)}
                        >
                          <strong>
                            {activity.registryActivityCode
                              || activity.activityKey}
                          </strong>
                          <small>
                            {activity.title} | version {activity.version}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </nav>
          </section>
        )}
        </div>
        </div>
      </div>
    </main>
  );
}
