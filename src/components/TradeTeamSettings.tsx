"use client";

import { useTradeBusinessFetch } from "./TradeBusinessProvider";

/* eslint-disable @next/next/no-img-element */

import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { User } from "firebase/auth";
import dynamic from "next/dynamic";
import { ENERGY_SERVICE_CATALOGUE } from "@/lib/energy-service-catalogue.mjs";
import type { TLinkCommandTarget } from "./TLinkCommandCentre";
import styles from "./TradeTeamSettings.module.css";
import { TradeCrewWorkspace } from "./TradeCrewWorkspace";
import { TradeTeamRolePicker, type AccessRole } from "./TradeTeamRolePicker";
import { TradeTeamTimeWorkspace } from "./TradeTeamTimeWorkspace";
import TradeTeamStatusDot from "./TradeTeamStatusDot";
import type { TradeTeamPresenceStatus } from "@/lib/trade-team-presence";
import { teamOnboardingStep, type TeamOnboardingTarget, type TeamOnboardingTraining } from "@/lib/trade-team-onboarding";

const TeamTrainingTodos = dynamic(() => import("./TeamTrainingTodos").then(module => module.TeamTrainingTodos), { loading: () => <p role="status">Loading training to-dos...</p> });
const TradeMemberEngagementPanel = dynamic(() => import("./TradeMemberEngagementPanel").then(module => module.TradeMemberEngagementPanel), { loading: () => <p role="status">Loading private onboarding...</p> });

type Scope = "own" | "team";
type MemberStatus = "active" | "suspended" | "archived";
type RosterStatus = "all" | "active" | "invited" | "suspended" | "archived" | "documents" | "not_joined" | "team_managers" | "access_managers" | "extended_access";
type ScheduleColour = "emerald" | "teal" | "blue" | "violet" | "amber" | "rose";
type AccessPreset = "business" | "manager" | "office" | "field" | "subcontractor" | "auditor";

export type TradeTeamPermissions = {
  crewLead?: boolean;
  jobScope: Scope;
  canCreateJobs: boolean;
  canManageJobs: boolean;
  canAssignJobs: boolean;
  canViewCustomers: boolean;
  canManageCustomers: boolean;
  canSearchCustomers: boolean;
  canViewLeads: boolean;
  canManageLeads: boolean;
  canViewQuotes: boolean;
  canManageQuotes: boolean;
  canSendQuotes: boolean;
  canSendSms: boolean;
  canReceiveCustomerQaNotifications: boolean;
  canApplyDiscounts: boolean;
  canViewInvoices: boolean;
  canManageInvoices: boolean;
  canViewPriceBook: boolean;
  canManagePriceBook: boolean;
  scheduleScope: Scope;
  canRescheduleJobs: boolean;
  canManageTeam: boolean;
  canEditTeamPermissions: boolean;
  canViewFieldEvidence: boolean;
  canManageFieldEvidence: boolean;
  canManageForms: boolean;
  canRunReports: boolean;
};

type BooleanPermissionKey = Exclude<keyof TradeTeamPermissions, "jobScope" | "scheduleScope" | "crewLead">;

export type TradeTeamMember = {
  id: string;
  firstName: string;
  lastName: string;
  displayName: string;
  email: string;
  phone: string;
  fieldUsername: string;
  scheduleColour: ScheduleColour;
  status: MemberStatus;
  presence?: TradeTeamPresenceStatus | null;
  hasLogin: boolean;
  invitePending: boolean;
  isOwner: boolean;
  fileCount: number;
  fileExpiryStatus?: MemberFile["expiryStatus"];
  capabilities?: string[];
  serviceStates?: string[];
  assignedServiceStates?: string[] | null;
  lastActiveAt?: string;
  recentManagementAccess?: string;
  updatedAt: string;
  permissions: TradeTeamPermissions;
  accessRole?: AccessRole;
  crewPosition?: "member" | "lead";
};

type MemberFile = {
  id: string;
  memberId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  title: string;
  expiresAt: string;
  category: string;
  expiryStatus: "no_expiry" | "expired" | "expiring" | "current";
  createdAt: string;
  credential: null | {
    id: string;
    type: string;
    name: string;
    number: string;
    issuer: string;
    jurisdiction: string;
    rentalGate: string;
    status: string;
  };
};

type TeamResult = {
  ok?: boolean;
  access?: {
    isOwner: boolean;
    canManageTeam: boolean;
    memberId: string;
    permissions: TradeTeamPermissions;
  };
  members?: TradeTeamMember[];
  businessServiceStates?: string[];
  roster?: { page: number; pageSize: number; total: number; totalPages: number; search: string; status: string; capability: string };
  invite?: { inviteUrl: string; email?: string };
  delivery?: { status: "sent" | "failed" | "unknown"; message: string };
  createdMemberId?: string;
  error?: string;
};

type TeamDevice = {
  id: string;
  deviceName: string;
  platform: string;
  appVersion: string;
  pushConnected: boolean;
  status: string;
  memberName: string;
  memberEmail: string;
  memberStatus?: MemberStatus;
  lastSeenAt: string;
};

type DeviceResult = {
  ok?: boolean;
  devices?: TeamDevice[];
  pagination?: { page: number; pageSize: number; total: number; totalPages: number };
  pendingPushEvents?: number;
  error?: string;
};

type FieldSetupResult = {
  ok?: boolean;
  setup?: { memberId?: string; displayName: string; username?: string; pin: string; expiresAt: string; deliveredTo?: string };
  revoked?: boolean;
  error?: string;
};

const fullPermissions: TradeTeamPermissions = {
  jobScope: "team", canCreateJobs: true, canManageJobs: true, canAssignJobs: true,
  canViewCustomers: true, canManageCustomers: true,
  canSearchCustomers: true,
  canViewLeads: true, canManageLeads: true,
  canViewQuotes: true, canManageQuotes: true, canSendQuotes: true, canSendSms: false, canApplyDiscounts: true,
  canReceiveCustomerQaNotifications: false,
  canViewInvoices: true, canManageInvoices: true,
  canViewPriceBook: true, canManagePriceBook: true,
  scheduleScope: "team", canRescheduleJobs: true, canManageTeam: true, canEditTeamPermissions: true,
  canViewFieldEvidence: true, canManageFieldEvidence: true, canManageForms: false,
  canRunReports: true,
};

const officePermissions: TradeTeamPermissions = {
  ...fullPermissions,
  canViewLeads: false,
  canManageLeads: false,
  canManageTeam: false,
  canEditTeamPermissions: false,
  canManageFieldEvidence: false,
  canApplyDiscounts: false,
};

const fieldPermissions: TradeTeamPermissions = {
  jobScope: "own", canCreateJobs: true, canManageJobs: true, canAssignJobs: false,
  canViewCustomers: false, canManageCustomers: false,
  canSearchCustomers: false,
  canViewLeads: false, canManageLeads: false,
  canViewQuotes: false, canManageQuotes: false, canSendQuotes: false, canSendSms: false, canApplyDiscounts: false,
  canReceiveCustomerQaNotifications: false,
  canViewInvoices: false, canManageInvoices: false,
  canViewPriceBook: true, canManagePriceBook: false,
  scheduleScope: "own", canRescheduleJobs: false, canManageTeam: false, canEditTeamPermissions: false,
  canViewFieldEvidence: true, canManageFieldEvidence: true, canManageForms: false,
  canRunReports: false,
};

const subcontractorPermissions: TradeTeamPermissions = {
  ...fieldPermissions, canCreateJobs: false, canManageJobs: false, canViewPriceBook: false,
};

const accessPresets: Array<{ id: AccessPreset; name: string; description: string; permissions: TradeTeamPermissions }> = [
  { id: "subcontractor", name: "Subcontractor", description: "Assigned work, own schedule, site contacts, forms and photos. No customer directory, price book, quotes, invoices, reports or team management.", permissions: subcontractorPermissions },
  { id: "field", name: "Field access", description: "Assigned jobs, own schedule, job forms and photos. Also allows creating and editing jobs and viewing price book rates. Rental reports are off.", permissions: fieldPermissions },
  { id: "auditor", name: "Auditor", description: "View assigned jobs, site contacts, forms and photos. No editing, customer directory, financial records or business reports. Change Jobs to review the whole team's work.", permissions: { ...subcontractorPermissions, canManageFieldEvidence: false } },
  { id: "office", name: "Office access", description: "Team jobs, customers, quotes, invoices, price book and reports. Job forms are read-only.", permissions: officePermissions },
  { id: "manager", name: "Operations manager", description: "Manager access to team jobs, leads, finance, permissions and reports. SMS, customer Q&A alerts and template editing stay off.", permissions: fullPermissions },
  { id: "business", name: "Business manager", description: "All delegable permissions, including changing other people's access, editing templates and sending SMS that may incur charges. Owner-only controls stay with the owner.", permissions: { ...fullPermissions, canManageForms: true, canSendSms: true, canReceiveCustomerQaNotifications: true } },
];

const scheduleColours: Array<{ id: ScheduleColour; label: string }> = [
  { id: "emerald", label: "Emerald" }, { id: "teal", label: "Teal" },
  { id: "blue", label: "Blue" }, { id: "violet", label: "Violet" },
  { id: "amber", label: "Amber" }, { id: "rose", label: "Rose" },
];

const permissionGroups: Array<{ label: string; items: Array<{ key: BooleanPermissionKey; label: string; detail: string }> }> = [
  { label: "Forms and reports", items: [
    { key: "canViewFieldEvidence", label: "View field documents and sync jobs", detail: "Required to load jobs, forms and photos in the mobile app." },
    { key: "canManageFieldEvidence", label: "Complete and edit job forms", detail: "Add or remove forms, record answers and photos, and correct completed forms on permitted jobs." },
    { key: "canRunReports", label: "Run whole-business reports", detail: "Grants reporting across the business. The assigned assessor also needs this and form editing to issue, correct and email rental reports." },
  ] },
  { label: "Jobs and scheduling", items: [
    { key: "canCreateJobs", label: "Create jobs", detail: "Start a new customer job." },
    { key: "canManageJobs", label: "Edit job details and status", detail: "Update tasks and progress on accessible jobs, including deleting eligible jobs." },
    { key: "canAssignJobs", label: "Assign and reassign jobs", detail: "Choose who does the work within the allowed team or crew." },
    { key: "canRescheduleJobs", label: "Reschedule jobs", detail: "Add or move appointments on accessible schedules." },
  ] },
  { label: "Customers and messages", items: [
    { key: "canViewCustomers", label: "View customer records", detail: "Open full customer profiles. Assigned jobs still show the details needed for the work." },
    { key: "canManageCustomers", label: "Update customers", detail: "Edit customer records they can access." },
    { key: "canSearchCustomers", label: "Search all customers and contacts", detail: "Includes people outside their assigned jobs." },
    { key: "canSendSms", label: "Send and receive job SMS", detail: "Use the shared business number on accessible jobs. Provider charges apply." },
    { key: "canReceiveCustomerQaNotifications", label: "Receive customer Q&A notifications", detail: "Get shared answers on leads marked Interested. Requires View customer records and access to the job. Opening the quote conversation also requires View quotes. This does not grant access or permission to ask questions." },
  ] },
  { label: "Quotes and invoices", items: [
    { key: "canViewQuotes", label: "View quotes", detail: "Open quotes and PDFs." },
    { key: "canManageQuotes", label: "Create and edit quotes", detail: "Prepare and change quotes." },
    { key: "canSendQuotes", label: "Send quotes", detail: "Includes quote editing. For a single locked send, leave this off and choose Approve one send in the quote preview." },
    { key: "canViewInvoices", label: "View invoices", detail: "Open invoices and PDFs." },
    { key: "canManageInvoices", label: "Create and edit invoices", detail: "Prepare, issue and update invoices." },
    { key: "canApplyDiscounts", label: "Apply discounts", detail: "Reduce quote or invoice prices." },
  ] },
  { label: "Price book", items: [
    { key: "canViewPriceBook", label: "View price book", detail: "Use saved products and rates." },
    { key: "canManagePriceBook", label: "Edit price book", detail: "Add or change products and rates." },
  ] },
  { label: "Leads in the web portal", items: [
    { key: "canViewLeads", label: "View business leads", detail: "Open shared leads in the portal. Customer privacy and crew restrictions apply." },
    { key: "canManageLeads", label: "Respond to and manage leads", detail: "Mark interest or remove leads for this business. Quote permissions are separate." },
  ] },
  { label: "Team and form templates", items: [
    { key: "canManageTeam", label: "Manage team members", detail: "Add people, edit contact details, manage sign-in and access team documents. Owner-only files stay private." },
    { key: "canEditTeamPermissions", label: "Edit access permissions", detail: "Change permissions for others within their own level of access." },
    { key: "canManageForms", label: "Create and edit business forms", detail: "Publish reusable templates for this business. Creditex compliance forms stay protected." },
  ] },
];

function normalizePermissions(value?: Partial<TradeTeamPermissions>): TradeTeamPermissions {
  return { ...subcontractorPermissions, canViewFieldEvidence: false, canManageFieldEvidence: false, ...value };
}

function enforcePermissionDependencies(input: TradeTeamPermissions): TradeTeamPermissions {
  const next = { ...input };
  if (next.canManageLeads) next.canViewLeads = true;
  if (next.canSendQuotes) next.canManageQuotes = true;
  if (next.canManageQuotes) next.canViewQuotes = true;
  if (next.canManageInvoices) next.canViewInvoices = true;
  if (next.canManageCustomers) next.canViewCustomers = true;
  if (next.canManagePriceBook) next.canViewPriceBook = true;
  if (next.canManageFieldEvidence) next.canViewFieldEvidence = true;
  if (next.canEditTeamPermissions) next.canManageTeam = true;
  return next;
}

function permissionChanges(before: TradeTeamPermissions, after: TradeTeamPermissions) {
  const changes: string[] = [];
  if (before.jobScope !== after.jobScope) changes.push(after.jobScope === "team" ? "All team jobs" : "Assigned jobs only");
  if (before.scheduleScope !== after.scheduleScope) changes.push(after.scheduleScope === "team" ? "Whole team schedule" : "Own schedule only");
  for (const group of permissionGroups) {
    for (const { key, label } of group.items) {
      if (Boolean(before[key]) !== Boolean(after[key])) changes.push(`${after[key] ? "On" : "Off"} · ${label}`);
    }
  }
  return changes;
}

function matchingPreset(permissions: TradeTeamPermissions) {
  return accessPresets.find(preset => !permissionChanges(preset.permissions, permissions).length);
}

function crewAllows(position: TradeTeamMember["crewPosition"], key: BooleanPermissionKey) {
  if (!position) return true;
  if (key === "canAssignJobs" || key === "canRescheduleJobs") return position === "lead";
  return key === "canManageJobs" || key === "canViewFieldEvidence" || key === "canManageFieldEvidence"
    || key === "canManageForms" || key === "canRunReports";
}

function crewAllowsRole(position: TradeTeamMember["crewPosition"], permissions: TradeTeamPermissions) {
  if (!position) return true;
  return permissions.jobScope === "own" && permissions.scheduleScope === "own"
    && permissionGroups.every(group => group.items.every(item => !permissions[item.key] || crewAllows(position, item.key)));
}

function lockedPermissions(actor: TradeTeamPermissions, saved?: TradeTeamPermissions) {
  const locked = { ...actor };
  for (const group of permissionGroups) {
    for (const { key } of group.items) {
      locked[key] = !actor[key] && Boolean(saved?.[key]);
    }
  }
  // For example, a manager who cannot change Send quotes must also preserve its prerequisites.
  return enforcePermissionDependencies(locked);
}

function permittedPreset(preset: TradeTeamPermissions, actor: TradeTeamPermissions, saved?: TradeTeamPermissions) {
  const next = { ...preset };
  const locked = lockedPermissions(actor, saved);
  for (const group of permissionGroups) {
    for (const { key } of group.items) {
      next[key] = locked[key] || (actor[key] && preset[key]);
    }
  }
  if (actor.jobScope !== "team") next.jobScope = saved?.jobScope ?? "own";
  if (actor.scheduleScope !== "team") next.scheduleScope = saved?.scheduleScope ?? "own";
  return enforcePermissionDependencies(next);
}

function findPermissions(query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return permissionGroups.map(group => ({ ...group, items: group.items.filter(item => {
    const text = [group.label, item.label, item.detail].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  }) })).filter(group => group.items.length);
}

function orderedFiles(files: MemberFile[]) {
  // Show the nearest renewal first and retain the original order for undated records.
  const due = (file: MemberFile) => file.expiryStatus === "expired" || file.expiryStatus === "expiring";
  return [...files].sort((a, b) => due(a) && due(b) ? a.expiresAt.localeCompare(b.expiresAt) : Number(due(b)) - Number(due(a)));
}

function bytesLabel(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function memberLabel(member: TradeTeamMember) {
  return member.displayName || [member.firstName, member.lastName].filter(Boolean).join(" ") || member.email;
}

function filterPhoneInput(value: string) {
  const filtered = value.replace(/[^+0-9() .-]/g, "");
  const firstPlus = filtered.indexOf("+");
  return filtered.split("").filter((character, index) => character !== "+" || (index === 0 && firstPlus === 0)).join("");
}

function trapDialogKey(event: KeyboardEvent<HTMLElement>, close: () => void) {
  if (event.key === "Escape") { event.preventDefault(); close(); return; }
  if (event.key !== "Tab") return;
  const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], summary, [tabindex]:not([tabindex="-1"])'))
    .filter(element => element.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0]; const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

export function TradeTeamSettings({ user, navigationTarget, onOpenOwnTraining, onOpenSchedule }: { user: User; navigationTarget?: TLinkCommandTarget | null; onOpenOwnTraining?: () => void; onOpenSchedule?: () => void }) {
  const fetch = useTradeBusinessFetch();
  const [teamView, setTeamView] = useState<"people" | "crews" | "time">("people");
  const [members, setMembers] = useState<TradeTeamMember[]>([]);
  const [teamAccess, setTeamAccess] = useState<TeamResult["access"]>(undefined);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<TradeTeamMember | "new" | null>(null);
  const [permissionQuery, setPermissionQuery] = useState("");
  const [formPermissions, setFormPermissions] = useState(subcontractorPermissions);
  const [selectedRole, setSelectedRole] = useState<AccessRole>();
  const [memberServices, setMemberServices] = useState<string[]>([]);
  const [businessServiceStates, setBusinessServiceStates] = useState<string[]>([]);
  const [memberServiceStates, setMemberServiceStates] = useState<string[] | null>(null);
  const [trainingRevision, setTrainingRevision] = useState(0);
  const [onboardingTraining, setOnboardingTraining] = useState<TeamOnboardingTraining[]>([]);
  const [onboardingLoading, setOnboardingLoading] = useState(true);
  const [onboardingError, setOnboardingError] = useState("");
  const [onboardingTarget, setOnboardingTarget] = useState<TeamOnboardingTarget>("");
  const [memberDetailTab, setMemberDetailTab] = useState<"profile" | "permissions" | "engagement">("profile");
  const [engagementOpened, setEngagementOpened] = useState(false);
  const [engagementDirty, setEngagementDirty] = useState(false);
  const [engagementBusy, setEngagementBusy] = useState(false);
  const [menu, setMenu] = useState<{ member: TradeTeamMember; x: number; y: number } | null>(null);
  const [filesMember, setFilesMember] = useState<TradeTeamMember | null>(null);
  const [files, setFiles] = useState<MemberFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [preview, setPreview] = useState<{ file: MemberFile; url: string } | null>(null);
  const [uploadRentalGate, setUploadRentalGate] = useState("");
  const [uploadCategory, setUploadCategory] = useState("other");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<RosterStatus>("all");
  const [capabilityFilter, setCapabilityFilter] = useState("");
  const [page, setPage] = useState(1);
  const [roster, setRoster] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [inviteUrl, setInviteUrl] = useState("");
  const [inviteDelivery, setInviteDelivery] = useState<TeamResult["delivery"]>(undefined);
  const [fieldSetup, setFieldSetup] = useState<FieldSetupResult["setup"]>(undefined);
  const [fieldUsernameDraft, setFieldUsernameDraft] = useState("");
  const [fieldUsernameDirty, setFieldUsernameDirty] = useState(false);
  const [devices, setDevices] = useState<TeamDevice[]>([]);
  const [deviceQuery, setDeviceQuery] = useState("");
  const [appliedDeviceQuery, setAppliedDeviceQuery] = useState("");
  const [deviceStatus, setDeviceStatus] = useState<"" | "active" | "revoked">("");
  const [deviceMemberId, setDeviceMemberId] = useState("");
  const [devicePage, setDevicePage] = useState(1);
  const [deviceRoster, setDeviceRoster] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [pendingPushEvents, setPendingPushEvents] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const filesDialogRef = useRef<HTMLDivElement>(null);
  const filesRequest = useRef<AbortController | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const handledNavigationNonceRef = useRef(0);

  const visibleMembers = members;

  const tokenHeaders = useCallback(async () => ({ Authorization: `Bearer ${await user.getIdToken()}` }), [user]);
  useEffect(() => {
    if (!teamAccess?.canManageTeam || statusFilter === "archived") return;
    const controller = new AbortController();
    const frame = window.requestAnimationFrame(() => {
      setOnboardingLoading(true); setOnboardingError(""); setOnboardingTraining([]);
      void (async () => {
        try {
          const response = await fetch("/api/trade-training", { headers: await tokenHeaders(), cache: "no-store", signal: controller.signal });
          const result = await response.json() as { ok?: boolean; error?: string; team?: TeamOnboardingTraining[] };
          if (!response.ok || !result.ok || !Array.isArray(result.team)) throw new Error(result.error || "Training status could not be checked.");
          if (!controller.signal.aborted) setOnboardingTraining(result.team);
        } catch (cause) {
          if (!controller.signal.aborted) setOnboardingError(cause instanceof Error ? cause.message : "Training status could not be checked.");
        } finally { if (!controller.signal.aborted) setOnboardingLoading(false); }
      })();
    });
    return () => { window.cancelAnimationFrame(frame); controller.abort(); };
  }, [fetch, tokenHeaders, teamAccess?.canManageTeam, teamAccess?.memberId, statusFilter, trainingRevision]);
  const load = useCallback(async (signal?: AbortSignal) => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "25",
      status: statusFilter,
    });
    if (appliedQuery) params.set("search", appliedQuery);
    if (capabilityFilter) params.set("capability", capabilityFilter);
    if (navigationTarget?.workspace === "team" && navigationTarget.kind === "team"
      && handledNavigationNonceRef.current !== navigationTarget.nonce) {
      params.set("memberId", navigationTarget.id);
    }
    const headers = await tokenHeaders();
    signal?.throwIfAborted();
    const response = await fetch(`/api/trade-team?${params}`, { headers, cache: "no-store", signal });
    const result = await response.json().catch(() => ({})) as TeamResult;
    signal?.throwIfAborted();
    if (!response.ok || !result.ok) throw new Error(result.error || "The team could not be loaded.");
    setTeamAccess(result.access);
    setMembers(result.members || []);
    setBusinessServiceStates(result.businessServiceStates || []);
    if (result.roster) {
      setRoster(result.roster);
      const totalPages = Math.max(1, result.roster.totalPages);
      setPage(current => Math.min(current, totalPages));
    }
    return result;
  }, [fetch, appliedQuery, capabilityFilter, navigationTarget, page, statusFilter, tokenHeaders]);
  const handleMemberConflict = useCallback(async (response: Response) => {
    if (response.status !== 409) return false;
    const result = await response.clone().json().catch(() => ({})) as { code?: string };
    if (result.code !== "REVISION_CONFLICT") return false;
    await load();
    setEditing(null);
    setMenu(null);
    setMessage("");
    setError("This team member changed while you were editing. The latest details are loaded. Review them and try again.");
    return true;
  }, [load]);

  useEffect(() => {
    if (editing || busy || loading) return;
    let pending = false;
    const controller = new AbortController();
    const refresh = () => {
      if (pending || document.visibilityState !== "visible") return;
      pending = true;
      void load(controller.signal).catch(caught => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Team status could not refresh."); })
        .finally(() => { pending = false; });
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("tlink:team-presence-changed", refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener("tlink:team-presence-changed", refresh); };
  }, [load, editing, busy, loading]);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    try {
      const params = new URLSearchParams({ page: String(devicePage), pageSize: "25" });
      if (appliedDeviceQuery) params.set("search", appliedDeviceQuery);
      if (deviceStatus) params.set("status", deviceStatus);
      if (deviceMemberId) params.set("memberId", deviceMemberId);
      const response = await fetch(`/api/trade-team/devices?${params}`, { headers: await tokenHeaders(), cache: "no-store" });
      const result = await response.json().catch(() => ({})) as DeviceResult;
      if (!response.ok || !result.ok) throw new Error(result.error || "Field devices could not be loaded.");
      setDevices(result.devices || []);
      if (result.pagination) {
        setDeviceRoster(result.pagination);
        if (devicePage > result.pagination.totalPages) setDevicePage(result.pagination.totalPages);
      }
      setPendingPushEvents(result.pendingPushEvents || 0);
    } finally {
      setDevicesLoading(false);
    }
  }, [fetch, appliedDeviceQuery, deviceMemberId, devicePage, deviceStatus, tokenHeaders]);

  const openFiles = useCallback(async (member: TradeTeamMember) => {
    filesRequest.current?.abort();
    const request = new AbortController();
    filesRequest.current = request;
    if (!menu && !editing) restoreFocusRef.current = document.activeElement as HTMLElement | null;
    setMenu(null); setFilesMember(member); setFilesLoading(true); setFiles([]); setUploadRentalGate(""); setUploadCategory("other"); setError(""); setMessage("");
    if (preview) { URL.revokeObjectURL(preview.url); setPreview(null); }
    try {
      const response = await fetch(`/api/trade-team/member-files?memberId=${encodeURIComponent(member.id)}`, { headers: await tokenHeaders(), cache: "no-store", signal: request.signal });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; files?: MemberFile[]; error?: string };
      if (request.signal.aborted) return;
      if (!response.ok || !result.ok) throw new Error(result.error || "Member files could not be loaded.");
      setFiles(result.files || []);
    } catch (caught) { if (!request.signal.aborted) setError(caught instanceof Error ? caught.message : "Member files could not be loaded."); }
    finally { if (!request.signal.aborted) setFilesLoading(false); }
  }, [editing, fetch, menu, preview, tokenHeaders]);

  useEffect(() => () => filesRequest.current?.abort(), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const frame = window.requestAnimationFrame(() => {
      void load(controller.signal).catch((caught) => active && setError(caught instanceof Error ? caught.message : "The team could not be loaded."))
        .finally(() => active && setLoading(false));
    });
    return () => { active = false; controller.abort(); window.cancelAnimationFrame(frame); };
  }, [load]);

  useEffect(() => {
    if (!teamAccess?.canManageTeam) return;
    const frame = window.requestAnimationFrame(() => {
      void loadDevices().catch((caught) => setError(caught instanceof Error ? caught.message : "Field devices could not be loaded."));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loadDevices, teamAccess?.canManageTeam]);

  useEffect(() => {
    if (!editing) return;
    const frame = window.requestAnimationFrame(() => {
      const target = onboardingTarget ? dialogRef.current?.querySelector<HTMLElement>(`[data-onboarding-section="${onboardingTarget}"]`) : null;
      if (target) { target.focus(); target.scrollIntoView({ block: "start" }); }
      else dialogRef.current?.querySelector<HTMLElement>("input, button")?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editing, onboardingTarget]);

  useEffect(() => {
    if (!filesMember) return;
    window.requestAnimationFrame(() => filesDialogRef.current?.focus());
  }, [filesMember]);

  useEffect(() => {
    if (!menu) return;
    window.requestAnimationFrame(() => menuRef.current?.querySelector<HTMLElement>("button")?.focus());
  }, [menu]);

  useEffect(() => {
    if (!editing && !filesMember) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [editing, filesMember]);

  useEffect(() => {
    if (!preview) return;
    filesDialogRef.current?.querySelector<HTMLElement>('[aria-label="Member document preview"]')?.focus();
    return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  useEffect(() => {
    if (!navigationTarget || navigationTarget.workspace !== "team" || navigationTarget.kind !== "team"
      || handledNavigationNonceRef.current === navigationTarget.nonce || loading) return;
    const frame = window.requestAnimationFrame(() => {
      handledNavigationNonceRef.current = navigationTarget.nonce;
      const member = members.find((item) => item.id === navigationTarget.id);
      if (member) void openFiles(member);
      else setError("That team member could not be found.");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, members, navigationTarget, openFiles]);

  function openNew() {
    if (busy) return;
    setError(""); setMessage("");
    setInviteUrl(""); setInviteDelivery(undefined);
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    setPermissionQuery(""); setOnboardingTarget("");
    setFormPermissions(isOwner ? subcontractorPermissions : permittedPreset(subcontractorPermissions, actorPermissions)); setEditing("new");
    setSelectedRole(undefined);
    setMemberDetailTab("profile"); setEngagementOpened(false); setEngagementDirty(false); setEngagementBusy(false);
    setFieldUsernameDraft(""); setFieldUsernameDirty(false); setFieldSetup(undefined);
    setMemberServices([]);
    setMemberServiceStates(null);
  }

  function searchMembers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPage(1); setAppliedQuery(query.trim());
  }

  function changeRosterView(archived: boolean) {
    if (busy) return;
    if ((statusFilter === "archived") === archived) return;
    setLoading(true); setMembers([]);
    setPage(1); setQuery(""); setAppliedQuery(""); setCapabilityFilter("");
    setStatusFilter(archived ? "archived" : "all");
    setMenu(null); setInviteUrl(""); setInviteDelivery(undefined);
    setError(""); setMessage("");
  }

  function openEdit(member: TradeTeamMember, target: TeamOnboardingTarget | "permissions" = "") {
    if (busy) return;
    setError(""); setMessage("");
    setInviteUrl(""); setInviteDelivery(undefined);
    if (!menu) restoreFocusRef.current = document.activeElement as HTMLElement | null;
    setPermissionQuery(""); setFormPermissions(normalizePermissions(member.permissions));
    setSelectedRole(member.accessRole);
    setEditing(member); setMenu(null);
    setMemberDetailTab(target === "permissions" && canChangeAccess(member) ? "permissions" : "profile");
    setEngagementOpened(false); setEngagementDirty(false); setEngagementBusy(false);
    setOnboardingTarget(target === "permissions" ? "" : target);
    setFieldUsernameDraft(member.fieldUsername || memberLabel(member)); setFieldUsernameDirty(!member.fieldUsername); setFieldSetup(undefined);
    setMemberServices(member.capabilities || []);
    setMemberServiceStates(member.assignedServiceStates ?? null);
  }

  function applyPreset(presetId: string) {
    const preset = accessPresets.find((item) => item.id === presetId);
    if (!preset || !showAccessEditor) return;
    setSelectedRole(undefined);
    setPermissionQuery("");
    setFormPermissions(isOwner ? preset.permissions : permittedPreset(preset.permissions, actorPermissions, savedPermissions));
  }

  function setPermission(key: BooleanPermissionKey | "jobScope" | "scheduleScope", value: boolean | Scope) {
    // Removing a prerequisite must also clear the permissions that would restore it on save.
    setFormPermissions((current) => enforcePermissionDependencies({ ...current, [key]: value,
      ...(key === "canViewLeads" && !value ? { canManageLeads: false } : {}),
      ...(key === "canViewQuotes" && !value ? { canManageQuotes: false, canSendQuotes: false } : {}),
      ...(key === "canManageQuotes" && !value ? { canSendQuotes: false } : {}),
      ...(key === "canViewInvoices" && !value ? { canManageInvoices: false } : {}),
      ...(key === "canViewCustomers" && !value ? { canManageCustomers: false } : {}),
      ...(key === "canViewPriceBook" && !value ? { canManagePriceBook: false } : {}),
      ...(key === "canViewFieldEvidence" && !value ? { canManageFieldEvidence: false } : {}),
      ...(key === "canManageTeam" && !value ? { canEditTeamPermissions: false } : {}),
    }));
  }

  function canLeaveMemberDialog() {
    if (busy || engagementBusy) return false;
    if (engagementDirty && !window.confirm("Discard unsaved private pay and onboarding details?")) return false;
    return !pendingAccess.length || window.confirm("Discard unsaved permission changes?");
  }

  function closeMemberDialog() {
    if (!canLeaveMemberDialog()) return;
    setEditing(null);
    window.requestAnimationFrame(() => restoreFocusRef.current?.focus());
  }

  async function saveMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editing && editing !== "new" && editing.status === "archived") return;
    const form = event.currentTarget; const data = new FormData(form);
    const isNew = editing === "new";
    setBusy("member"); setError(""); setMessage("Saving team member...");
    try {
      const editedMember = editing !== "new" ? editing : null;
      if (!editedMember?.isOwner && memberServiceStates !== null && memberServiceStates.length === 0) {
        setMemberDetailTab("profile");
        throw new Error("Choose at least one service region, or use all business service regions.");
      }
      const mayChangeAccess = showAccessEditor && (isNew || pendingAccess.length > 0);
      const body: Record<string, unknown> = {
        action: isNew ? "add_member" : "update_member",
        memberId: !isNew && editing ? editing.id : undefined,
        fieldUsername: fieldUsernameDraft.trim(),
        expectedUpdatedAt: editedMember?.updatedAt,
        firstName: String(data.get("firstName") || "").trim(),
        lastName: String(data.get("lastName") || "").trim(),
      };
      if (isNew || !editedMember?.isOwner) Object.assign(body, {
        email: String(data.get("email") || "").trim(),
        phone: String(data.get("phone") || "").trim(),
        scheduleColour: String(data.get("scheduleColour") || "emerald"),
        status: isNew ? "active" : editedMember?.status || "active",
        capabilities: memberServices,
        serviceStates: memberServiceStates,
      });
      if (mayChangeAccess) {
        body.permissions = formPermissions;
        if (selectedRole) {
          body.accessRoleId = selectedRole.id;
          body.accessRoleRevision = selectedRole.revision;
        }
      }
      const response = await fetch("/api/trade-team", { method: isNew ? "POST" : "PATCH", headers: { "Content-Type": "application/json", ...(await tokenHeaders()) }, body: JSON.stringify(body) });
      if (!isNew && await handleMemberConflict(response)) return;
      const result = await response.json().catch(() => ({})) as TeamResult;
      if (!response.ok || !result.ok) throw new Error(result.error || "The team member could not be saved.");
      if (result.invite?.inviteUrl) { setInviteUrl(result.invite.inviteUrl); setInviteDelivery(result.delivery); }
      const refreshed = await load();
      const savedId = isNew ? result.createdMemberId : editedMember?.id;
      let savedMember = refreshed.members?.find((member) => member.id === savedId);
      if (!savedMember && savedId) {
        const detailResponse = await fetch(`/api/trade-team?memberId=${encodeURIComponent(savedId)}`, { headers: await tokenHeaders(), cache: "no-store" });
        const details = await detailResponse.json() as TeamResult;
        if (!detailResponse.ok || !details.ok) throw new Error("The member was saved, but their details could not be refreshed. Reopen the member to view current training.");
        savedMember = details.members?.find(member => member.id === savedId);
      }
      if (savedMember) {
        setEditing(savedMember);
        setFormPermissions(normalizePermissions(savedMember.permissions));
        setSelectedRole(savedMember.accessRole);
        if (isNew) setMemberDetailTab("profile");
        setFieldUsernameDraft(savedMember.fieldUsername);
        setFieldUsernameDirty(false);
        setMemberServices(savedMember.capabilities || []);
        setMemberServiceStates(savedMember.assignedServiceStates ?? null);
        setTrainingRevision(value => value + 1);
      } else setEditing(null);
      if (result.invite) {
        if (result.delivery?.status === "sent") setMessage(`Team member added. ${result.delivery.message}`);
        else { setMessage("Team member saved with their selected permissions."); setError(result.delivery?.message || "Invitation delivery could not be confirmed. Use Send new invitation to try again."); }
      } else setMessage(isNew ? "Team member added. Add their email to send an invitation." : "Team member updated.");
    } catch (caught) { setMessage(""); setError(caught instanceof Error ? caught.message : "The team member could not be saved."); }
    finally { setBusy(""); }
  }

  async function createLogin(member: TradeTeamMember) {
    if (member.status === "archived") return;
    if (!member.email) { openEdit(member); setMessage("Add an email and save the member, then send their invitation."); return; }
    setMenu(null); setInviteUrl(""); setInviteDelivery(undefined);
    setBusy(`invite:${member.id}`); setError(""); setMessage("Sending invitation email...");
    try {
      const response = await fetch("/api/trade-team", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await tokenHeaders()) },
        body: JSON.stringify({ action: "reissue_invite", memberId: member.id, expectedUpdatedAt: member.updatedAt }),
      });
      if (await handleMemberConflict(response)) return;
      const result = await response.json().catch(() => ({})) as TeamResult;
      if (!response.ok || !result.ok || !result.invite?.inviteUrl) throw new Error(result.error || "The invitation could not be created.");
      setInviteUrl(result.invite.inviteUrl); setInviteDelivery(result.delivery);
      const refreshed = await load();
      const refreshedMember = refreshed.members?.find(candidate => candidate.id === member.id);
      if (refreshedMember) setEditing(current => current && current !== "new" && current.id === member.id ? refreshedMember : current);
      if (result.delivery?.status === "sent") setMessage(result.delivery.message);
      else { setMessage(""); setError(result.delivery?.message || "Invitation delivery could not be confirmed. Use Send new invitation to try again."); }
    } catch (caught) { setMessage(""); setError(caught instanceof Error ? caught.message : "The invitation could not be sent."); }
    finally { setBusy(""); }
  }

  async function updateMemberStatus(member: TradeTeamMember, nextStatus: MemberStatus) {
    const restoring = member.status === "archived" && nextStatus === "active";
    if (busy || member.isOwner || isCurrentMember(member) || (member.status === "archived" && !restoring) || member.status === nextStatus) return;
    const archiving = nextStatus === "archived";
    const actionLabel = nextStatus === "active" ? "Reactivate" : "Deactivate";
    if (!window.confirm(archiving
      ? `Delete ${memberLabel(member)} from your team? Their access will be revoked and they will move to Archived team. Their job history, documents and audit records will remain saved.`
      : restoring ? `Reinstate access for ${memberLabel(member)}? They will return to Your team with their saved permissions. Previous device authorisations, PINs and invitation links will stay revoked. No invitation will be sent automatically.`
      : `${actionLabel} access for ${memberLabel(member)}? Their job history, files and compliance records will remain saved. Reactivation restores login eligibility, but revoked devices stay revoked and old invitation links stay invalid.`)) return;
    setBusy(`status:${member.id}`); setError(""); setMessage(archiving ? "Archiving team member..." : restoring ? "Reinstating team access..." : `${actionLabel.slice(0, -1)}ing team access...`);
    try {
      const response = await fetch("/api/trade-team", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(await tokenHeaders()) },
        body: JSON.stringify({ action: archiving ? "archive_member" : restoring ? "restore_member" : "update_member", memberId: member.id, ...(!archiving && !restoring && { status: nextStatus }), expectedUpdatedAt: member.updatedAt }),
      });
      if (await handleMemberConflict(response)) return;
      const result = await response.json().catch(() => ({})) as TeamResult;
      if (!response.ok || !result.ok) throw new Error(result.error || "Team access could not be updated.");
      setMenu(null); setEditing(null);
      if (restoring) {
        const alreadyDefaultView = statusFilter === "all" && page === 1 && !appliedQuery && !capabilityFilter;
        setPage(1); setQuery(""); setAppliedQuery(""); setCapabilityFilter(""); setStatusFilter("all");
        if (alreadyDefaultView) await load();
        else { setMembers([]); setLoading(true); }
      } else await load();
      await loadDevices();
      setMessage(archiving ? "Team member archived and access revoked. Their records are available in Archived team." : restoring ? `Access reinstated for ${memberLabel(member)}. They are back in Your team with their saved permissions and records. Previous device authorisations, PINs and invitations remain revoked. Use a fresh app setup or invitation if needed. No invitation was sent automatically.` : nextStatus === "active" ? "Team access reactivated. Revoked devices remain revoked and a fresh invitation is required when no login is linked." : "Team access deactivated. History, files and job records remain saved.");
    } catch (caught) {
      setMessage(""); setError(caught instanceof Error ? caught.message : "Team access could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl); setMessage("Private login link copied."); }
    catch { setError("Copy was blocked. Select the login link and copy it manually."); }
  }

  async function copyPortalLogin() {
    try { await navigator.clipboard.writeText(new URL("/direct-trade/team", window.location.origin).toString()); setMessage("Portal login link copied. They can sign in with their existing TLink email and password."); }
    catch { setError("Copy was blocked. Use the Portal login link below."); }
  }

  async function createFieldPin(member: TradeTeamMember) {
    if (member.status === "archived") return;
    setMenu(null); setBusy(`field-pin:${member.id}`); setError(""); setMessage("Creating a one-time field app PIN...");
    try {
      const response = await fetch("/api/trade-team/field-access", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await tokenHeaders()) },
        body: JSON.stringify({ action: "issue_pin", memberId: member.id }),
      });
      const result = await response.json().catch(() => ({})) as FieldSetupResult;
      if (!response.ok || !result.ok || !result.setup) throw new Error(result.error || "The field app PIN could not be created.");
      setFieldSetup({ ...result.setup, memberId: member.id });
      setMessage(`TLink username and PIN emailed to ${result.setup.deliveredTo || member.email}. They are also shown once here.`);
    } catch (caught) {
      setMessage(""); setError(caught instanceof Error ? caught.message : "The field app PIN could not be created.");
    } finally { setBusy(""); }
  }

  async function copyFieldSetup() {
    if (!fieldSetup) return;
    const text = `TLink\nUsername: ${fieldSetup.username || fieldSetup.displayName}\nPIN: ${fieldSetup.pin}\nExpires: ${new Date(fieldSetup.expiresAt).toLocaleString("en-AU")}`;
    try { await navigator.clipboard.writeText(text); setMessage("TLink sign-in details copied."); }
    catch { setError("Copy was blocked. Select the username and PIN and copy them manually."); }
  }

  async function revokeFieldAccess(member: TradeTeamMember) {
    if (member.status === "archived") return;
    setMenu(null);
    if (!window.confirm(`Sign ${memberLabel(member)} out of every field device and cancel unused PINs?`)) return;
    setBusy(`field-revoke:${member.id}`); setError(""); setMessage("Revoking field app access...");
    try {
      const response = await fetch("/api/trade-team/field-access", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await tokenHeaders()) },
        body: JSON.stringify({ action: "revoke", memberId: member.id }),
      });
      const result = await response.json().catch(() => ({})) as FieldSetupResult;
      if (!response.ok || !result.ok) throw new Error(result.error || "Field app access could not be revoked.");
      setFieldSetup(undefined); await loadDevices();
      setMessage("Field app access revoked on every registered device.");
    } catch (caught) {
      setMessage(""); setError(caught instanceof Error ? caught.message : "Field app access could not be revoked.");
    } finally { setBusy(""); }
  }

  async function updateDevice(device: TeamDevice, action: "revoke_device" | "authorise_device") {
    if (device.memberStatus === "archived") return;
    if (action === "revoke_device" && !window.confirm(`Revoke field access for ${device.deviceName}?`)) return;
    setBusy(`device:${device.id}`); setError("");
    try {
      const response = await fetch("/api/trade-team/devices", { method: "PATCH", headers: {
        "Content-Type": "application/json", ...(await tokenHeaders()),
      }, body: JSON.stringify({ id: device.id, action }) });
      const result = await response.json().catch(() => ({})) as DeviceResult;
      if (!response.ok || !result.ok) throw new Error(result.error || "The device update could not be saved.");
      await loadDevices();
      setMessage(action === "revoke_device" ? "Device access revoked." : "Device authorised again.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The device update could not be saved."); }
    finally { setBusy(""); }
  }

  function showMenu(event: MouseEvent, member: TradeTeamMember) {
    event.preventDefault();
    restoreFocusRef.current = event.currentTarget as HTMLElement;
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const x = event.clientX || rect.left; const y = event.clientY || rect.bottom;
    setMenu({ member, x: Math.max(8, Math.min(x, window.innerWidth - 210)), y: Math.max(8, Math.min(y, window.innerHeight - 110)) });
  }

  function closeMenu() {
    setMenu(null);
    window.requestAnimationFrame(() => restoreFocusRef.current?.focus());
  }

  function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") { event.preventDefault(); closeMenu(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); items[(current + 1) % items.length]?.focus(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); items[(current - 1 + items.length) % items.length]?.focus(); }
  }

  async function uploadFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!filesMember || filesMember.status === "archived") return;
    const form = event.currentTarget; const data = new FormData(form); data.set("action", "upload"); data.set("memberId", filesMember.id);
    setBusy("file-upload"); setError(""); setMessage("");
    try {
      const response = await fetch("/api/trade-team/member-files", { method: "POST", headers: await tokenHeaders(), body: data });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; file?: MemberFile; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "The file could not be uploaded.");
      if (!result.file) throw new Error("The uploaded file record was not returned.");
      setFiles((current) => [result.file!, ...current]);
      form.reset(); setUploadRentalGate(""); setUploadCategory("other"); await load(); setMessage(result.file.credential ? "Credential and supporting file saved." : "Member file saved.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The file could not be uploaded."); }
    finally { setBusy(""); }
  }

  async function fetchFile(file: MemberFile, download = false) {
    setBusy(`file:${file.id}`); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/trade-team/member-files?memberId=${encodeURIComponent(file.memberId)}&fileId=${encodeURIComponent(file.id)}${download ? "&download=1" : ""}`, { headers: await tokenHeaders(), cache: "no-store" });
      if (!response.ok) { const result = await response.json().catch(() => ({})) as { error?: string }; throw new Error(result.error || "The file could not be opened."); }
      const url = URL.createObjectURL(await response.blob());
      if (download) { const anchor = document.createElement("a"); anchor.href = url; anchor.download = file.fileName; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
      else { if (preview) URL.revokeObjectURL(preview.url); setPreview({ file, url }); }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The file could not be opened."); }
    finally { setBusy(""); }
  }

  async function deleteFile(file: MemberFile) {
    if (!filesMember || filesMember.status === "archived" || !window.confirm(`Delete ${file.title}? This cannot be undone.`)) return;
    setBusy(`delete:${file.id}`); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/trade-team/member-files?memberId=${encodeURIComponent(filesMember.id)}&fileId=${encodeURIComponent(file.id)}`, { method: "DELETE", headers: await tokenHeaders() });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "The file could not be deleted.");
      if (preview?.file.id === file.id) { URL.revokeObjectURL(preview.url); setPreview(null); }
      setFiles((current) => current.filter((item) => item.id !== file.id));
      await load(); setMessage("Member file deleted.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The file could not be deleted."); }
    finally { setBusy(""); }
  }

  function closeFiles() {
    if (busy) return;
    filesRequest.current?.abort();
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null); setFilesMember(null); setFiles([]); setUploadRentalGate("");
    window.requestAnimationFrame(() => restoreFocusRef.current?.focus());
  }

  if (loading) return <p className={styles.status} role="status">Loading team members...</p>;
  if (!teamAccess?.canManageTeam) {
    return <p className={styles.error} role="alert">{error || "You do not have permission to manage this business team."}</p>;
  }

  const isOwner = teamAccess.isOwner;
  const canEditPermissions = isOwner || teamAccess.permissions.canEditTeamPermissions;
  const actorPermissions = teamAccess.permissions;
  const isCurrentMember = (member: TradeTeamMember) => member.id === teamAccess.memberId
    || Boolean(member.email && member.email.trim().toLowerCase() === (user.email || "").trim().toLowerCase());
  const statusName = (member: TradeTeamMember) => member.status === "active"
    ? member.hasLogin ? "Login active" : member.invitePending ? "Invitation pending" : "Roster only"
    : member.status === "archived" ? "Archived" : "Former or inactive";
  const editingOwnAccess = editing !== null && editing !== "new" && isCurrentMember(editing);
  const editingOwner = editing !== null && editing !== "new" && editing.isOwner;
  const archivedView = statusFilter === "archived";
  const trainingById = new Map(onboardingTraining.map(item => [item.memberId, item]));
  const memberOnboarding = (member: TradeTeamMember) => teamOnboardingStep(member, onboardingLoading || onboardingError ? undefined : trainingById.get(member.id));
  const trainingReviews = onboardingLoading || onboardingError ? [] : visibleMembers.filter(member => memberOnboarding(member).kind === "training");
  const managementReviews = isOwner ? visibleMembers.filter(member => member.recentManagementAccess) : [];
  const canOpenSchedule = Boolean(onOpenSchedule && (isOwner || actorPermissions.canAssignJobs || actorPermissions.canRescheduleJobs));
  const openOnboarding = (member: TradeTeamMember) => openEdit(member, memberOnboarding(member).target);
  const joinedOnPage = visibleMembers.filter(member => member.status === "active" && (member.hasLogin || member.lastActiveAt)).length;
  const onboardingCurrentOnPage = visibleMembers.filter(member => memberOnboarding(member).kind === "current").length;
  const unsavedServices = Boolean(editing && editing !== "new" && !editing.isOwner
    && (JSON.stringify([...memberServices].sort()) !== JSON.stringify([...(editing.capabilities || [])].sort())
      || JSON.stringify(memberServiceStates === null ? null : [...memberServiceStates].sort()) !== JSON.stringify(editing.assignedServiceStates == null ? null : [...editing.assignedServiceStates].sort())));
  const trainingTodos = editing === "new" ? <section className={styles.trainingPlaceholder} aria-label="Training to-dos"><h4>Training to-dos</h4><p>Save this person to create their training to-do list. Select services only for work they carry out on site. Office-only staff need no installation modules; each on-site worker completes their own.</p></section>
    : editing && <div data-onboarding-section="training" tabIndex={-1}><TeamTrainingTodos key={`${user.uid}:${editing.id}:${trainingRevision}`} user={user} memberId={editing.id} displayName={memberLabel(editing)}
      hasOfficeLogin={editing.hasLogin} active={editing.status === "active"} unsavedServices={unsavedServices} saving={Boolean(busy)}
      onSave={() => dialogRef.current?.querySelector<HTMLFormElement>("form")?.requestSubmit()} onOpenOwnTraining={() => { if (!canLeaveMemberDialog()) return; if (onOpenOwnTraining) onOpenOwnTraining(); else window.location.assign(isOwner ? "/direct-trade/dashboard?workspace=training" : "/direct-trade/team?workspace=training"); }}
      ownTrainingHref={isOwner ? "/direct-trade/dashboard?workspace=training" : "/direct-trade/team?workspace=training"} /></div>;
  const canChangeAccess = (member: TradeTeamMember) => canEditPermissions && !member.isOwner && !isCurrentMember(member) && member.status !== "archived";
  const showAccessEditor = editing === "new" ? canEditPermissions : Boolean(editing && canChangeAccess(editing));
  const savedPermissions = editing && editing !== "new" ? normalizePermissions(editing.permissions) : undefined;
  const pendingAccess = showAccessEditor && savedPermissions ? permissionChanges(savedPermissions, formPermissions) : [];
  const savedRole = editing && editing !== "new" ? editing.accessRole : undefined;
  const crewPosition = editing && editing !== "new" ? editing.crewPosition : undefined;
  if (showAccessEditor && savedPermissions && (savedRole?.id !== selectedRole?.id || savedRole?.revision !== selectedRole?.revision)) {
    pendingAccess.push(selectedRole ? "Apply role " + selectedRole.name : "Remove role label");
  }
  const preset = selectedRole ? undefined : matchingPreset(formPermissions);
  const filteredPermissions = findPermissions(permissionQuery);
  const locked = !isOwner && showAccessEditor ? lockedPermissions(actorPermissions, savedPermissions) : undefined;
  function memberTools(member: TradeTeamMember) {
    const alert = member.fileExpiryStatus === "expired" ? "Expired" : member.fileExpiryStatus === "expiring" ? "Due within 30 days" : "";
    return <>
      {canChangeAccess(member) && <button type="button" className={styles.secondary} aria-label={`Permissions for ${memberLabel(member)}`} disabled={Boolean(busy)} onClick={() => openEdit(member, "permissions")}>Permissions</button>}
      <button type="button" className={styles.secondary} aria-label={`Documents for ${memberLabel(member)} (${member.fileCount}) ${alert}`} disabled={Boolean(busy)} onClick={() => void openFiles(member)}>
        Documents ({member.fileCount}){alert && <span className={member.fileExpiryStatus === "expired" ? styles.expired : styles.expiring}>{alert}</span>}
      </button>
    </>;
  }
  const isSresCredential = uploadRentalGate === "sres_installer_accreditation" || uploadRentalGate === "sres_designer_accreditation";
  const fixedCredentialType = isSresCredential ? "accreditation"
    : uploadRentalGate === "registered_plumber" ? "registration"
      : uploadRentalGate === "licensed_plumber" || uploadRentalGate === "refrigerant_handler" ? "licence" : "";
  const invitationPanel = inviteUrl && <section className={styles.invitePanel} aria-label="Team invitation"><div><strong>{inviteDelivery?.status === "sent" ? "Invitation emailed" : "Invitation ready"}</strong><p>{inviteDelivery?.message || "Email delivery has not been confirmed."} This new link lasts 7 days and replaces the previous invitation.</p></div><input aria-label="Private login link" value={inviteUrl} readOnly onFocus={(event) => event.currentTarget.select()} /><button type="button" className={styles.secondary} onClick={() => void copyInvite()}>Copy invitation link</button></section>;

  if (teamView !== "people") return <div className={styles.workspace}><nav className={styles.actions} aria-label="Team views"><button type="button" className={styles.secondary} onClick={() => setTeamView("people")}>Your team</button>{isOwner && <button type="button" className={teamView === "crews" ? styles.primary : styles.secondary} onClick={() => setTeamView("crews")}>Crews</button>}<button type="button" className={teamView === "time" ? styles.primary : styles.secondary} onClick={() => setTeamView("time")}>Time</button></nav>{teamView === "crews" && isOwner ? <TradeCrewWorkspace user={user} /> : <TradeTeamTimeWorkspace user={user} />}</div>;

  return <div className={styles.workspace}>
    <div className={styles.heading}><div><h4>{archivedView ? "Archived team" : "Your team"}</h4><p>{archivedView ? "Former team members with access revoked. Their details, documents and history remain saved." : "Keep each person's contact details, access, availability and documents in one place."}</p></div>{!archivedView && <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={openNew}>Add team member</button>}</div>
    <nav className={styles.actions} aria-label="Team views"><button type="button" className={archivedView ? styles.secondary : styles.primary} aria-pressed={!archivedView} disabled={Boolean(busy)} onClick={() => changeRosterView(false)}>Your team</button><button type="button" className={archivedView ? styles.primary : styles.secondary} aria-pressed={archivedView} disabled={Boolean(busy)} onClick={() => changeRosterView(true)}>Archived team</button>{isOwner && <button type="button" className={styles.secondary} onClick={() => setTeamView("crews")}>Crews</button>}<button type="button" className={styles.secondary} onClick={() => setTeamView("time")}>Time</button></nav>
    {!archivedView && <section className={styles.onboarding} aria-label="Team onboarding">
      <header>
        <div><strong>Team setup</strong><p>{joinedOnPage} joined on this page{!onboardingLoading && !onboardingError ? ` | ${onboardingCurrentOnPage} with current training or office setup` : ""}.</p></div>
        <button type="button" className={styles.secondary} disabled={onboardingLoading || Boolean(busy)} onClick={() => setTrainingRevision(value => value + 1)}>{onboardingLoading ? "Checking training..." : "Refresh setup"}</button>
      </header>
      {managementReviews.length > 0 && <details className={styles.review}>
        <summary>Review recent manager access ({managementReviews.length} on this page)</summary>
        <p className={styles.hint}>Manager access or sign-in details changed in the last seven days. Check the permissions if you did not expect this.</p>
        <div className={styles.actions}>{managementReviews.map(member => <button key={member.id} type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => openEdit(member, "permissions")}>{memberLabel(member)} · {member.recentManagementAccess && new Date(member.recentManagementAccess).toLocaleString("en-AU")}</button>)}</div>
      </details>}
      {trainingReviews.length > 0 && <details className={styles.review}>
        <summary>Check training ({trainingReviews.length} on this page)</summary>
        <div className={styles.actions}>{trainingReviews.map(member => <button key={member.id} type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => openOnboarding(member)}>{memberLabel(member)} · {memberOnboarding(member).label}</button>)}</div>
      </details>}
      <details className={styles.review}><summary>How to set up a team member</summary>
      <div className={styles.setupGuide} aria-label="Set up TLink for a team member">
        <div><span>1</span><strong>Invite and join</strong><small>Add their email and access. They accept the invitation, or use the app PIN.</small></div>
        <div><span>2</span><strong>Crew, if needed</strong><small>Group subcontractors under their own lead. People can also work independently.</small>{isOwner && <button type="button" onClick={() => setTeamView("crews")}>Manage crews</button>}</div>
        <div><span>3</span><strong>Required training</strong><small>On-site workers complete their own modules. Office-only staff skip installation training.</small></div>
        <div><span>4</span><strong>First assigned job</strong><small>Choose the person when scheduling. Job checks confirm the required credentials.</small>{canOpenSchedule && <button type="button" onClick={onOpenSchedule}>Open schedule</button>}</div>
      </div>
      <p className={styles.hint}>Setup status does not replace the eligibility checks for each job.</p>
      </details>
      {onboardingError && <p className={styles.error} role="alert">{onboardingError} Open a person&apos;s training for a fresh check, or use Refresh setup.</p>}
    </section>}
    {message && <p className={styles.status} role="status">{message}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!editing && invitationPanel}
    <section className={styles.list} aria-label={archivedView ? "Archived team members" : "Team members"}><header className={styles.listHeader}><strong>{archivedView ? "Archived people" : "People"}</strong><span>{roster.total} {archivedView ? "archived team members" : "team members"}</span></header>
      <form className={styles.filters} onSubmit={searchMembers}>
        <label>Search<input type="search" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} placeholder="Name, phone, email or username" /></label>
        {!archivedView && <label>Show<select value={statusFilter} onChange={event => { setPage(1); setAppliedQuery(query.trim()); setStatusFilter(event.target.value as RosterStatus); }}>
          <option value="all">All statuses</option><option value="active">Active</option><option value="invited">Invited</option><option value="suspended">Former or inactive</option>
          <optgroup label="Review active team">
            <option value="documents">Documents expired or due in 30 days</option>
            <option value="not_joined">No sign-in yet</option>
            <option value="team_managers">Can manage team</option>
            <option value="access_managers">Can edit permissions</option>
            <option value="extended_access">Beyond subcontractor access</option>
          </optgroup>
        </select></label>}
        <label>Service<select value={capabilityFilter} onChange={event => { setPage(1); setAppliedQuery(query.trim()); setCapabilityFilter(event.target.value); }}><option value="">All services</option>{ENERGY_SERVICE_CATALOGUE.map((service) => <option key={service.id} value={service.id}>{service.label}</option>)}</select></label>
        <div className={styles.actions}><button className={styles.secondary}>Search</button>
          {(query || appliedQuery || capabilityFilter || (!archivedView && statusFilter !== "all")) && <button type="button" className={styles.secondary} onClick={() => { setQuery(""); setAppliedQuery(""); setPage(1); setStatusFilter(archivedView ? "archived" : "all"); setCapabilityFilter(""); }}>Clear</button>}
        </div>
      </form>
      {statusFilter === "documents" && <p className={styles.hint}>Open Documents to check the dates on file. An older document may already have a replacement.</p>}
      {statusFilter === "extended_access" && <p className={styles.hint}>Active people with extra saved permissions or team-wide access, excluding the owner. Open Permissions to review. Crew restrictions can temporarily limit these grants. Check crew leads under Crews too.</p>}
      <details className={styles.review}><summary>{archivedView ? "About archived records" : "What happens when I deactivate or delete someone?"}</summary>
      <p className={styles.hint}>{archivedView ? "Archived records are read-only. Open a person to view their details and saved documents. Archived people cannot sign in or be assigned new work." : "Deactivating access stops future sign-in and assignment. Job history and member documents remain saved. Reactivation restores login eligibility, but revoked devices and old invitation links remain inactive. Delete moves a person out of your team and into Archived team."}</p>
      </details>
      {visibleMembers.length ? <>
        <div className={styles.tableShell}>
          <table className={styles.memberTable}>
            <caption className={styles.srOnly}>Team member contact details, status and schedule colour</caption>
            <thead><tr><th>First name</th><th>Last name</th><th>Phone</th><th>Email</th><th>Status</th><th>Colour</th><th>Actions</th></tr></thead>
            <tbody>{visibleMembers.map((member) => <tr key={member.id} tabIndex={0} onContextMenu={(event) => { if (!member.isOwner || isOwner) showMenu(event, member); }}>
              <td><strong><TradeTeamStatusDot name={memberLabel(member)} presence={member.presence} active={member.status === "active"} /> {member.firstName || "Not added"}{member.isOwner && <small>Owner</small>}<small>TLink: {member.fieldUsername || "Not set"}</small></strong></td>
              <td><strong>{member.lastName || "Not added"}</strong></td>
              <td>{member.phone ? <a href={`tel:${member.phone}`}>{member.phone}</a> : <span>Not added</span>}</td>
              <td>{member.email ? <a href={`mailto:${member.email}`}>{member.email}</a> : <span>Not added</span>}</td>
              <td><span className={`${styles.state} ${member.status === "active" ? styles.current : styles.expired}`}>{statusName(member)}</span>{!archivedView && member.status === "active" && <div className={styles.nextStep}><strong>{memberOnboarding(member).label}</strong><button type="button" disabled={Boolean(busy)} onClick={() => openOnboarding(member)} aria-label={`${memberOnboarding(member).action} for ${memberLabel(member)}`}>{memberOnboarding(member).action}</button></div>}</td>
              <td><span className={styles.colourName}><i className={`${styles.colourDot} ${styles[member.scheduleColour || "emerald"]}`} />{scheduleColours.find((colour) => colour.id === member.scheduleColour)?.label || "Emerald"}</span></td>
              <td><div className={styles.actions}><button type="button" className={styles.memberMenuButton} aria-label={member.isOwner ? "Set up TLink for my account" : `Open details for ${memberLabel(member)}`} disabled={Boolean(busy)} onClick={() => openEdit(member)}>{member.isOwner ? "Set up my app" : "Open details"}</button>{memberTools(member)}{!member.isOwner && member.status === "active" && !member.hasLogin && member.email && <button type="button" className={styles.memberMenuButton} disabled={Boolean(busy)} aria-label={`Send new portal invitation to ${memberLabel(member)}`} onClick={() => void createLogin(member)}>{busy === `invite:${member.id}` ? "Sending..." : "Re-invite"}</button>}{!member.isOwner && !isCurrentMember(member) && member.status === "archived" && <button type="button" className={styles.secondary} aria-label={`Reinstate access for ${memberLabel(member)}`} disabled={Boolean(busy)} onClick={() => void updateMemberStatus(member, "active")}>{busy === `status:${member.id}` ? "Reinstating..." : "Reinstate access"}</button>}{!member.isOwner && !isCurrentMember(member) && member.status !== "archived" && <button type="button" className={styles.danger} aria-label={`Delete ${memberLabel(member)} from team`} disabled={Boolean(busy)} onClick={() => void updateMemberStatus(member, "archived")}>Delete</button>}</div></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className={styles.mobileCards}>{visibleMembers.map((member) => <article className={styles.memberCard} key={member.id} tabIndex={0} onContextMenu={(event) => { if (!member.isOwner || isOwner) showMenu(event, member); }}>
        <header className={styles.memberHeader}><div><strong><TradeTeamStatusDot name={memberLabel(member)} presence={member.presence} active={member.status === "active"} /> {member.isOwner ? `${memberLabel(member)} (owner)` : memberLabel(member)}</strong><span>{member.phone && <a href={`tel:${member.phone}`}>{member.phone}</a>}{member.phone && member.email && " | "}{member.email && <a href={`mailto:${member.email}`}>{member.email}</a>}{!member.email && !member.phone && "Contact details not added"}</span><small>TLink username: {member.fieldUsername || "Not set"}</small><small>{statusName(member)}</small></div></header>
        <div className={styles.chips}>
          <span><i className={`${styles.colourDot} ${styles[member.scheduleColour || "emerald"]}`} />{scheduleColours.find((colour) => colour.id === member.scheduleColour)?.label || "Emerald"}</span>
          {member.accessRole && <span>{member.accessRole.name}{permissionChanges(member.accessRole.permissions, member.permissions).length > 0 && " + changes"}</span>}
          <span>{member.crewPosition === "lead" ? "Crew lead" : member.crewPosition ? "Crew member" : member.permissions.jobScope === "own" ? "Assigned jobs only" : "All team jobs"}</span>
          {member.capabilities?.length ? <span>{member.capabilities.length} services</span> : null}
        </div>
        <small>Last active: {member.lastActiveAt ? new Date(member.lastActiveAt).toLocaleString("en-AU") : "Not signed in yet"}</small>
        {!archivedView && member.status === "active" && <div className={styles.nextStep}><strong>{memberOnboarding(member).label}</strong><span>{memberOnboarding(member).detail}</span><button type="button" disabled={Boolean(busy)} onClick={() => openOnboarding(member)} aria-label={`${memberOnboarding(member).action} for ${memberLabel(member)}`}>{memberOnboarding(member).action}</button></div>}
        <div className={styles.actions}><button type="button" className={styles.memberMenuButton} aria-label={member.isOwner ? "Set up TLink for my account" : `Open details for ${memberLabel(member)}`} disabled={Boolean(busy)} onClick={() => openEdit(member)}>{member.isOwner ? "Set up my app" : "Open details"}</button>{memberTools(member)}{!member.isOwner && member.status === "active" && !member.hasLogin && member.email && <button type="button" disabled={Boolean(busy)} aria-label={`Send new portal invitation to ${memberLabel(member)}`} onClick={() => void createLogin(member)}>{busy === `invite:${member.id}` ? "Sending..." : "Re-invite"}</button>}{!member.isOwner && !isCurrentMember(member) && member.status === "archived" && <button type="button" className={styles.secondary} aria-label={`Reinstate access for ${memberLabel(member)}`} disabled={Boolean(busy)} onClick={() => void updateMemberStatus(member, "active")}>{busy === `status:${member.id}` ? "Reinstating..." : "Reinstate access"}</button>}{!member.isOwner && !isCurrentMember(member) && member.status !== "archived" && <button type="button" className={styles.danger} aria-label={`Delete ${memberLabel(member)} from team`} disabled={Boolean(busy)} onClick={() => void updateMemberStatus(member, "archived")}>Delete</button>}</div>
      </article>)}</div></> : <p className={styles.empty}>No team members match these filters.</p>}
      {roster.totalPages > 1 && <nav className={styles.pagination} aria-label="Team member pages"><button type="button" className={styles.secondary} disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button><span>Page {roster.page} of {roster.totalPages}</span><button type="button" className={styles.secondary} disabled={page >= roster.totalPages || loading} onClick={() => setPage((current) => current + 1)}>Next</button></nav>}
    </section>

    {menu && <><button aria-label="Close team member menu" style={{ background: "transparent", border: 0, inset: 0, padding: 0, position: "fixed", zIndex: 1299 }} onClick={closeMenu} /><div ref={menuRef} className={styles.contextMenu} role="menu" style={{ left: menu.x, top: menu.y }} onKeyDown={handleMenuKey}><button type="button" role="menuitem" onClick={() => openEdit(menu.member)}>{menu.member.isOwner ? "Set up my TLink app" : "Open member details"}</button><button type="button" role="menuitem" onClick={() => void openFiles(menu.member)}>Open documents</button></div></>}

    {editing && <div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) closeMemberDialog(); }}><div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="team-member-dialog-title" tabIndex={-1} onKeyDown={(event) => trapDialogKey(event, closeMemberDialog)}><header className={styles.dialogHeader}><div><span>{editing === "new" ? "Add team member" : editing.status === "archived" ? "Archived team member" : "Edit team member"}</span><h4 id="team-member-dialog-title">{editing === "new" ? "Person and access" : memberLabel(editing)}</h4></div><button type="button" className={styles.iconButton} aria-label="Close" disabled={Boolean(busy)} onClick={closeMemberDialog}>X</button></header>
      {((isOwner && editing !== "new") || ((editing === "new" || editing.status !== "archived") && showAccessEditor)) &&
        <nav className={styles.memberTabs} aria-label="Member details sections">
          <button type="button" aria-pressed={memberDetailTab === "profile"} disabled={Boolean(busy) || engagementBusy} onClick={() => setMemberDetailTab("profile")}>Details &amp; sign-in</button>
          {(editing === "new" || editing.status !== "archived") && showAccessEditor &&
            <button type="button" aria-pressed={memberDetailTab === "permissions"} disabled={Boolean(busy) || engagementBusy} onClick={() => { setOnboardingTarget(""); setMemberDetailTab("permissions"); }}>Permissions</button>}
          {isOwner && editing !== "new" && <button type="button" aria-pressed={memberDetailTab === "engagement"} disabled={Boolean(busy) || engagementBusy} onClick={() => { setEngagementOpened(true); setMemberDetailTab("engagement"); }}>Pay &amp; onboarding</button>}
        </nav>}
      <div hidden={memberDetailTab === "engagement"}>{editing !== "new" && editing.status === "archived" ? <div className={styles.form} aria-label="Archived member details">
        {error && <p className={styles.error} role="alert">{error}</p>}
        {message && <p className={styles.status} role="status">{message}</p>}
        <p className={styles.status}>This person is archived. Their access is revoked and they cannot be assigned new work. Their records are read-only.</p>
        <div className={`${styles.grid} ${styles.contactGrid}`}>
          <div><strong>Name</strong><p>{memberLabel(editing)}</p></div>
          <div><strong>Email</strong><p>{editing.email || "Not added"}</p></div>
          <div><strong>Phone</strong><p>{editing.phone || "Not added"}</p></div>
          <div><strong>TLink username</strong><p>{editing.fieldUsername || "Not set"}</p></div>
        </div>
        <p className={styles.hint}>Job history, audit records and {editing.fileCount || 0} saved documents remain available to authorised business managers.</p>
        <div className={styles.actions}><button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={() => { setEditing(null); void openFiles(editing); }}>Open documents</button>{!editing.isOwner && !isCurrentMember(editing) && <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void updateMemberStatus(editing, "active")}>{busy === `status:${editing.id}` ? "Reinstating..." : "Reinstate access"}</button>}<button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={closeMemberDialog}>Done</button></div>
      </div> : <form className={styles.form} onSubmit={saveMember}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {message && <p className={styles.status} role="status">{message}</p>}
        <div className={styles.memberProfile} hidden={memberDetailTab === "permissions" && showAccessEditor} onInvalidCapture={event => {
          // Native form validation must be able to focus hidden contact fields.
          if (!event.currentTarget.hidden) return;
          event.preventDefault();
          const firstInvalid = event.currentTarget.querySelector<HTMLInputElement>("input:invalid");
          if (firstInvalid && firstInvalid === event.target) {
            setMemberDetailTab("profile");
            window.requestAnimationFrame(() => firstInvalid.reportValidity());
          }
        }}>
        {editing !== "new" && <section className={styles.memberSetup} aria-label="Member setup next step"><strong>{memberOnboarding(editing).label}</strong><p>{memberOnboarding(editing).detail}</p><small>Crew assignment is optional. Use Crews after saving if this person works under a crew lead.</small></section>}
        {editingOwner ? <><p className={styles.status}>This is your main business account. TLink will email the app username and one-time PIN to <strong>{editing.email}</strong>.</p><div className={`${styles.grid} ${styles.contactGrid}`}><label>First name<input name="firstName" autoComplete="given-name" required maxLength={60} defaultValue={editing.firstName} /></label><label>Last name<input name="lastName" autoComplete="family-name" required maxLength={60} defaultValue={editing.lastName} /></label></div><p className={styles.hint}>Your personal name is used for technician sign-off when a job is assigned to you. TLink will not use the business name as the signer.</p></> : <div className={`${styles.grid} ${styles.contactGrid}`}><label>First name<input name="firstName" autoComplete="given-name" required maxLength={60} defaultValue={editing === "new" ? "" : editing.firstName} /></label><label>Last name<input name="lastName" autoComplete="family-name" required maxLength={60} defaultValue={editing === "new" ? "" : editing.lastName} /></label><label>Email for invitation<input name="email" type="email" autoComplete="email" data-onboarding-section="contact" maxLength={180} defaultValue={editing === "new" ? "" : editing.email} /><small className={styles.hint}>Adding a person with an email sends their team invitation automatically. Leave it blank for a roster-only person.</small></label><label>Phone, optional<input name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={30} pattern="[+0-9() .-]*" defaultValue={editing === "new" ? "" : editing.phone} onInput={(event) => { event.currentTarget.value = filterPhoneInput(event.currentTarget.value); }} /></label></div>}
        <section className={styles.portalAccessPanel} aria-label="TLink portal access" data-onboarding-section="access" tabIndex={-1}>
          <div><strong>Web portal sign-in</strong><p>Use email and password or Google in a browser.</p></div>
          {editing === "new" ? <p className={styles.hint}>Save with an email address to send their portal invitation automatically.</p> : <>
            <p className={styles.hint}>{editing.status !== "active" ? "Reactivate this person before they can sign in or receive a new invitation." : editing.hasLogin ? `Login ready for ${editing.email}. Use the portal link to sign in.` : editing.email ? `Send a fresh invitation to ${editing.email}. Their details and permissions stay the same.` : "Add and save their email address, then send an invitation."}</p>
            <div className={styles.actions}>
              {editing.status === "active" && !editing.hasLogin && <button type="button" className={styles.primary} disabled={Boolean(busy) || !editing.email} onClick={() => void createLogin(editing)}>{busy === `invite:${editing.id}` ? "Sending..." : "Send new invitation"}</button>}
              <button type="button" className={styles.secondary} onClick={() => void copyPortalLogin()}>Copy portal login</button>
              <a className={styles.portalLogin} href="/direct-trade/team" target="_blank" rel="noopener noreferrer">Portal login</a>
            </div>
            {!editing.hasLogin && editing.status === "active" && editing.email && <small className={styles.hint}>Expired invite? Send a new one here. No need to remove or add them again.</small>}
            {invitationPanel}
          </>}
        </section>
        <section className={styles.fieldAccessPanel} aria-label="TLink app access">
          <img src="/tlink-icon-192.png" alt="" />
          <div className={styles.fieldAccessBody}>
            <div><strong>Mobile app sign-in</strong><p>TLink emails the username and PIN for a one-time sign-in on iPhone or Android.</p></div>
            <label>TLink username<input name="fieldUsername" autoCapitalize="none" autoComplete="off" maxLength={60} placeholder="Uses first and last name if left blank" value={fieldUsernameDraft} onChange={(event) => { setFieldUsernameDraft(event.target.value); setFieldUsernameDirty(true); setFieldSetup(undefined); }} /><small className={styles.hint}>Choose a unique username for this team.</small></label>
            {editing === "new" ? <p className={styles.fieldPrompt}>Save the team member first, then their PIN button appears here.</p> : <>
              <div className={styles.actions}>
                <button type="button" className={styles.primary} disabled={editing.status !== "active" || !editing.email || fieldUsernameDirty || busy === `field-pin:${editing.id}`} onClick={() => void createFieldPin(editing)}>{busy === `field-pin:${editing.id}` ? "Generating..." : "Generate and email PIN"}</button>
                {fieldUsernameDirty && <small>Save the username before generating a PIN.</small>}
                {!editing.email && <small>Add and save an email address before generating a PIN.</small>}
              </div>
              {fieldSetup?.memberId === editing.id && <div className={styles.pinResult}><div><span>USERNAME</span><strong>{fieldSetup.username || fieldSetup.displayName}</strong></div><div><span>ONE-TIME PIN</span><strong>{fieldSetup.pin}</strong></div><p>Expires {new Date(fieldSetup.expiresAt).toLocaleString("en-AU")}. Creating another PIN cancels this one.</p><button type="button" className={styles.secondary} onClick={() => void copyFieldSetup()}>Copy username and PIN</button></div>}
              <div className={styles.memberControls}>
                {editing.status === "active" && <button type="button" className={styles.secondary} disabled={busy === `field-revoke:${editing.id}`} onClick={() => void revokeFieldAccess(editing)}>Sign out field devices</button>}
              </div>
            </>}
          </div>
        </section>
        {editing !== "new" && !isCurrentMember(editing) && <div className={styles.memberControls}>
          {editing.status === "active" ? <button type="button" className={styles.danger} disabled={Boolean(busy)} onClick={() => void updateMemberStatus(editing, "suspended")}>Deactivate access</button> : <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void updateMemberStatus(editing, "active")}>Reactivate access</button>}
        </div>}
        {editingOwner && trainingTodos}
        {!editingOwner && <>{editing !== "new" && editing.status === "suspended" && <p className={styles.status}>This person is inactive. Their job history and documents remain saved. Reactivation does not restore revoked devices or old invitation links.</p>}
        <fieldset className={styles.colourPicker}><legend>Schedule colour</legend><p className={styles.hint}>This colour identifies the team member throughout the schedule.</p><div>{scheduleColours.map((colour) => <label key={colour.id} className={`${styles.colourChoice} ${styles[colour.id]}`}><input type="radio" name="scheduleColour" value={colour.id} defaultChecked={(editing === "new" ? "emerald" : editing.scheduleColour || "emerald") === colour.id} /><span aria-hidden="true" /><strong>{colour.label}</strong></label>)}</div></fieldset>
        <fieldset className={styles.permissionGroup} disabled={Boolean(busy)}><legend>Services performed on site</legend><p className={styles.hint}>Choose only the work this person personally carries out on site. Leave all services unchecked for office-only staff. This does not change the services your business offers.</p><p className={styles.hint}>Office staff can book work for trained technicians when their access permissions allow it. The business and the technician must meet the activity requirements.</p><div className={styles.actions}><button type="button" className={styles.secondary} disabled={Boolean(busy) || memberServices.length === 0} onClick={() => setMemberServices([])}>Office only: no on-site services</button><small className={styles.hint}>Clears the selections below. Save changes to apply, or tick services again if this person also works on site.</small></div><div className={styles.grid}>{ENERGY_SERVICE_CATALOGUE.map((service) => <label className={styles.check} key={service.id}><input type="checkbox" checked={memberServices.includes(service.id)} onChange={(event) => setMemberServices((current) => event.target.checked ? [...new Set([...current, service.id])] : current.filter((id) => id !== service.id))} /><span>{service.label}</span></label>)}</div></fieldset>
        <fieldset className={styles.permissionGroup} disabled={Boolean(busy)}><legend>Service regions</legend>
          <p className={styles.hint}>Choose the states or territories where this person works. Their training will match these regions and their on-site services. A Victorian technician will not be assigned NSW training unless NSW is selected. National modules still apply.</p>
          <label className={styles.check}><input type="checkbox" checked={memberServiceStates === null} onChange={event => setMemberServiceStates(event.target.checked ? null : [...businessServiceStates])} /><span>All business service regions<small>Follows the business if its service regions change.</small></span></label>
          {memberServiceStates === null ? <p className={styles.hint}>Current regions: {businessServiceStates.join(", ") || "Set service locations in Business settings first."}</p> : <div className={styles.grid}>{[...new Set([...businessServiceStates, ...memberServiceStates])].map(state => <label className={styles.check} key={state}><input type="checkbox" checked={memberServiceStates.includes(state)} onChange={event => setMemberServiceStates(current => event.target.checked ? [...new Set([...(current || []), state])] : (current || []).filter(value => value !== state))} /><span>{state}{!businessServiceStates.includes(state) && <small>No longer served by the business. Remove this selection to save.</small>}</span></label>)}</div>}
          {memberServiceStates !== null && memberServiceStates.length === 0 && <p className={styles.hint}>Select at least one region before saving.</p>}
        </fieldset>
        {trainingTodos}
        {!showAccessEditor && <p className={styles.status}>{editingOwnAccess ? "You cannot edit your own access permissions." : "Only the owner or an access manager can change permissions."}</p>}</>}
        </div>
        {showAccessEditor && memberDetailTab === "permissions" &&
          <section className={styles.permissionEditor} aria-label="Team and app permissions">
          <p className={styles.hint}>These permissions apply in the web portal and mobile app where each tool is available. Set up invitations and app PINs under Details &amp; sign-in.</p>
          {crewPosition && <p className={styles.status} role="status">
            {crewPosition === "lead" ? "This crew lead can see the crew’s work." : "This crew member can see assigned work only."}
            {" "}Crew rules block quotes, invoices, prices, customer records, leads, SMS and team management. Only independent team members can be given quote access. The owner manages crew membership under Crews.
          </p>}
          <TradeTeamRolePicker headers={tokenHeaders} busy={Boolean(busy)} setBusy={setBusy} draft={formPermissions}
            canGrant={role => crewAllowsRole(crewPosition, role) && (isOwner || !permissionChanges(role, permittedPreset(role, actorPermissions)).length)}
            selected={selectedRole} changes={selectedRole ? permissionChanges(selectedRole.permissions, formPermissions) : []}
            onSelect={role => {
              setSelectedRole(role);
              if (role) {
                setPermissionQuery("");
                setFormPermissions(isOwner ? role.permissions : permittedPreset(role.permissions, actorPermissions, savedPermissions));
              }
            }} />
          <div className={styles.presets} role="group" aria-label="Quick access preset">
            {accessPresets.map(item => <button type="button" key={item.id} disabled={Boolean(busy) || !crewAllowsRole(crewPosition, item.permissions)}
              className={preset?.id === item.id ? styles.primary : styles.secondary} aria-pressed={preset?.id === item.id}
              title={item.description} onClick={() => applyPreset(item.id)}>{item.name}</button>)}
          </div>
          <small className={styles.hint} role="status">{preset?.description || "Custom access. Check the individual switches below."}{!isOwner && " A preset keeps existing permissions outside your control and only adds access you have."} Changes apply when you save. Adding access cancels unused setup PINs.</small>
          <div className={styles.grid}>
            <label>Jobs<select value={formPermissions.jobScope} disabled={Boolean(busy) || (!isOwner && actorPermissions.jobScope !== "team")} onChange={event => setPermission("jobScope", event.target.value as Scope)}>
              <option value="own">Assigned jobs only</option><option value="team" disabled={Boolean(crewPosition) || (!isOwner && actorPermissions.jobScope !== "team")}>All team jobs</option>
            </select></label>
            <label>Schedule<select value={formPermissions.scheduleScope} disabled={Boolean(busy) || (!isOwner && actorPermissions.scheduleScope !== "team")} onChange={event => setPermission("scheduleScope", event.target.value as Scope)}>
              <option value="own">Own schedule only</option><option value="team" disabled={Boolean(crewPosition) || (!isOwner && actorPermissions.scheduleScope !== "team")}>Whole team schedule</option>
            </select></label>
          </div>
          <p className={styles.hint}>Crew leads can also see their crew&apos;s jobs and schedule. Assignment and rescheduling have separate permissions.</p>
          {!permissionQuery.trim() && <details className={styles.permissionSection}>
            <summary>Preview as {editing && editing !== "new" ? memberLabel(editing) : "this employee"}</summary>
            <p className={styles.hint}>Proposed access after saving. Customer protections and job checks still apply.</p>
            <strong>{crewPosition === "lead" ? "Own and crew jobs and schedule" :
              (crewPosition || formPermissions.jobScope === "own" ? "Assigned jobs" : "All jobs") + " · " +
              (crewPosition || formPermissions.scheduleScope === "own" ? "Own schedule" : "Team schedule")}</strong>
            <ul className={styles.changes}>{permissionGroups.map(group => {
              const allowed = group.items.filter(item => formPermissions[item.key] && crewAllows(crewPosition, item.key));
              return <li key={group.label}><strong>{group.label}</strong> · {allowed.map(item => item.label).join(", ") || "No extra permissions"}</li>;
            })}</ul>
            {!formPermissions.canViewCustomers && <p className={styles.hint}>Assigned jobs can still show necessary site details.</p>}
            {!crewPosition && !formPermissions.canSendQuotes && <p className={styles.hint}>A separate approval can allow one locked quote email from an assigned job.</p>}
          </details>}
          {(formPermissions.canRunReports || formPermissions.canManageTeam || formPermissions.canSearchCustomers || formPermissions.jobScope === "team" || formPermissions.scheduleScope === "team") &&
            <p className={styles.hint} role="status">Beyond assigned work: {[
              formPermissions.jobScope === "team" && "all team jobs", formPermissions.scheduleScope === "team" && "team schedule",
              formPermissions.canSearchCustomers && "customer directory search", formPermissions.canRunReports && "business reports",
              formPermissions.canManageTeam && "team records and sign-in", formPermissions.canEditTeamPermissions && "permission changes",
            ].filter(Boolean).join(", ")}.</p>}
          <label>Find a permission<input type="search" value={permissionQuery} placeholder="Try invoices, SMS or forms" onChange={event => setPermissionQuery(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter") event.preventDefault();
            if (event.key === "Escape" && permissionQuery) { event.stopPropagation(); event.preventDefault(); setPermissionQuery(""); }
          }} /></label>
          {!filteredPermissions.length && <p role="status" className={styles.hint}>No permissions match. Try a different word or clear the search.</p>}
          {filteredPermissions.map(group => (
            <details className={styles.permissionSection} key={group.label} open={Boolean(permissionQuery.trim()) || group.label === "Forms and reports"}>
              <summary>{group.label}<small>{group.items.filter(item => formPermissions[item.key]).length} of {group.items.length} on{permissionQuery.trim() && " in results"}</small></summary>
              {group.items.map(item => {
                const restricted = !isOwner && !actorPermissions[item.key];
                const required = !restricted && locked?.[item.key];
                const crewBlocked = !crewAllows(crewPosition, item.key);
                return <label className={styles.check} key={item.key}>
                  <input type="checkbox" disabled={Boolean(busy || restricted || required || (crewBlocked && !formPermissions[item.key]))} checked={Boolean(formPermissions[item.key])} onChange={event => setPermission(item.key, event.target.checked)} />
                  <span>{item.label}<small>{item.detail}{crewBlocked && " Unavailable in this crew position."}{restricted && " You cannot grant access you do not have."}{required && " Required by another permission only the owner or a manager with that access can change."}</small></span>
                </label>;
              })}
            </details>
          ))}
          </section>}
        {pendingAccess.length > 0 && <section className={styles.memberSetup} aria-label="Unsaved permission changes">
          <strong role="status">{pendingAccess.length} unsaved permission {pendingAccess.length === 1 ? "change" : "changes"} for {editing !== "new" && memberLabel(editing)}</strong>
          <ul className={styles.changes}>{pendingAccess.map(change => <li key={change}>{change}</li>)}</ul>
          <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => { if (savedPermissions) setFormPermissions(savedPermissions); setSelectedRole(savedRole); setPermissionQuery(""); }}>Undo permission changes</button>
        </section>}
        <div className={memberDetailTab === "permissions" ? styles.permissionActions : styles.actions}><button type="submit" className={styles.primary} disabled={busy === "member"}>{busy === "member" ? "Saving..." : editing === "new" ? "Add team member" : editingOwner ? "Save my details" : "Save changes"}</button><button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={closeMemberDialog}>{editing === "new" || pendingAccess.length ? "Cancel" : "Done"}</button></div>
      </form>}</div>
      {isOwner && editing !== "new" && engagementOpened && <div hidden={memberDetailTab !== "engagement"}><TradeMemberEngagementPanel key={`${user.uid}:${editing.id}`} user={user} memberId={editing.id} displayName={memberLabel(editing)} onDirtyChange={setEngagementDirty} onBusyChange={setEngagementBusy} /></div>}</div></div>}

    {!archivedView && <section className={styles.devices} aria-label="Field devices"><header className={styles.listHeader}><div><strong>Field devices</strong><p className={styles.hint}>Block a lost or replaced phone here. To change job permissions, open the team member and choose Permissions.</p></div><span>{deviceRoster.total} devices | {pendingPushEvents} alerts queued</span></header>
      <form className={styles.filters} onSubmit={(event) => { event.preventDefault(); setDevicePage(1); setAppliedDeviceQuery(deviceQuery.trim()); }}><label>Find a device<input type="search" value={deviceQuery} onChange={(event) => setDeviceQuery(event.target.value)} placeholder="Device, ID, member or email" /></label><label>Status<select value={deviceStatus} onChange={(event) => { setDeviceStatus(event.target.value as "" | "active" | "revoked"); setDevicePage(1); }}><option value="">All device states</option><option value="active">Active</option><option value="revoked">Revoked</option></select></label><label>Team member<select value={deviceMemberId} onChange={(event) => { setDeviceMemberId(event.target.value); setDevicePage(1); }}><option value="">Everyone</option>{members.map((member) => <option value={member.id} key={member.id}>{memberLabel(member)}</option>)}</select></label><button type="submit" className={styles.secondary} disabled={devicesLoading}>{devicesLoading ? "Searching..." : "Search"}</button></form>
      {devices.length ? <div className={styles.deviceList}>{devices.map((device) => <article key={device.id} className={styles.deviceRow}><div><strong>{device.deviceName}</strong><span>{[device.memberName, device.memberEmail].filter(Boolean).join(" | ")}</span><small>{device.platform === "ios" ? "iPhone or iPad" : "Android"} | App {device.appVersion || "unknown"} | Push {device.pushConnected ? "ready" : "not connected"} | {device.lastSeenAt ? `Last used ${new Date(device.lastSeenAt).toLocaleString("en-AU")}` : "Not used yet"}</small></div><span className={`${styles.state} ${device.status === "active" ? styles.current : styles.expired}`}>{device.status}</span>{device.memberStatus === "archived" ? <small>Archived team member. Access is revoked.</small> : device.status === "active" ? <button type="button" className={styles.danger} disabled={busy === `device:${device.id}`} onClick={() => void updateDevice(device, "revoke_device")}>{busy === `device:${device.id}` ? "Saving..." : "Revoke access"}</button> : device.memberStatus === "suspended" ? <small>Reactivate this team member before authorising a device.</small> : <button type="button" className={styles.secondary} disabled={busy === `device:${device.id}`} onClick={() => void updateDevice(device, "authorise_device")}>{busy === `device:${device.id}` ? "Saving..." : "Authorise again"}</button>}</article>)}</div> : <p className={styles.empty}>{devicesLoading ? "Loading field devices..." : "No field devices match these filters."}</p>}
      {deviceRoster.totalPages > 1 && <nav className={styles.pagination} aria-label="Field device pages"><button type="button" className={styles.secondary} disabled={devicePage <= 1 || devicesLoading} onClick={() => setDevicePage((current) => Math.max(1, current - 1))}>Previous</button><span>Page {deviceRoster.page} of {deviceRoster.totalPages}</span><button type="button" className={styles.secondary} disabled={devicePage >= deviceRoster.totalPages || devicesLoading} onClick={() => setDevicePage((current) => current + 1)}>Next</button></nav>}
    </section>}

    {filesMember && <div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) closeFiles(); }}><div ref={filesDialogRef} className={styles.filesDialog} role="dialog" aria-modal="true" aria-labelledby="member-files-title" tabIndex={-1} onKeyDown={(event) => trapDialogKey(event, closeFiles)}><header className={styles.dialogHeader}><div><span>Private member documents</span><h4 id="member-files-title">{memberLabel(filesMember)}</h4></div><button type="button" className={styles.iconButton} aria-label="Close member documents" disabled={Boolean(busy)} onClick={closeFiles}>X</button></header>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {message && <p className={styles.status} role="status">{message}</p>}
      <div className={styles.filesBody}><aside className={styles.filesSidebar}>
        {filesMember.status === "archived" ? <p className={styles.status}>Archived member documents are read-only. You can view and download saved files.</p> : <details className={styles.review} open={!filesMember.fileCount}><summary>Upload a document or credential</summary><form className={styles.uploadForm} onSubmit={uploadFile}>
          <small className={styles.hint}>For a licence used to sign off work, choose its use first. For insurance, choose General team document and then Insurance.</small>
          <label>Credential use<select name="rentalGate" value={uploadRentalGate} onChange={(event) => setUploadRentalGate(event.target.value)}>
            <option value="">General team document</option>
            <option value="licensed_electrician">Electrical safety-check licence</option>
            <option value="licensed_gasfitter">Gas safety-check licence or registration</option>
            <option value="licensed_plumber">Licensed plumber licence</option>
            <option value="registered_plumber">Registered plumber registration</option>
            <option value="refrigerant_handler">Refrigerant handling licence</option>
            <option value="suitably_qualified_smoke_alarm_worker">Smoke alarm qualification or training</option>
            <option value="sres_installer_accreditation">SRES installer accreditation</option>
            <option value="sres_designer_accreditation">SRES designer accreditation</option>
          </select></label>
          {!uploadRentalGate && <label>Document category<select name="category" value={uploadCategory} onChange={(event) => setUploadCategory(event.target.value)}>
            <option value="other">General document</option><option value="insurance">Insurance</option>
            <option value="id">Identification</option><option value="licence">Licence</option>
            <option value="compliance">Compliance document</option><option value="training">Training</option>
          </select></label>}
          <label>Title<input name="title" required maxLength={180} placeholder={!uploadRentalGate && uploadCategory === "insurance" ? "Public liability, professional indemnity or workers compensation" : isSresCredential ? "For example, SAA grid-connected installer accreditation" : "For example, Victorian electrical licence"} /></label>
          {uploadRentalGate && <>
            <label>Credential type<select key={uploadRentalGate} name="credentialType" required defaultValue={fixedCredentialType || (uploadRentalGate === "suitably_qualified_smoke_alarm_worker" ? "training" : "licence")}>
              {fixedCredentialType ? <option value={fixedCredentialType}>{fixedCredentialType === "accreditation" ? "Accreditation" : fixedCredentialType === "registration" ? "Registration" : "Licence"}</option> : <><option value="licence">Licence</option><option value="registration">Registration</option>{uploadRentalGate === "suitably_qualified_smoke_alarm_worker" && <option value="training">Training or qualification</option>}</>}
            </select></label>
            <label>Credential name<input name="credentialName" required maxLength={180} placeholder={isSresCredential ? "Include grid-connected or stand-alone type" : "Name shown on the credential"} /></label>
            <label>Credential number<input name="credentialNumber" required maxLength={120} /></label>
            <label>Issuer<input name="credentialIssuer" required maxLength={180} placeholder={isSresCredential ? "For example, Solar Accreditation Australia" : "Issuing authority or training provider"} /></label>
            <label>Jurisdiction<select key={uploadRentalGate} name="credentialJurisdiction" required defaultValue={isSresCredential ? "NATIONAL" : "VIC"}>{!isSresCredential && <option value="VIC">Victoria</option>}<option value="NATIONAL">National</option></select></label>
          </>}
          <label>{uploadRentalGate ? "Credential expiry" : uploadCategory === "insurance" ? "Insurance expiry" : "Expiry, optional"}<input type="date" name="expiresAt" required={Boolean(uploadRentalGate) || uploadCategory === "insurance"} /></label>
          <label>Supporting document or photo<input name="file" type="file" required accept="image/jpeg,image/png,application/pdf" /></label>
          <small className={styles.hint}>{uploadRentalGate ? "TLink reuses the saved credential details in field forms and prevents sign-off after the credential or supporting file expires. The business owner is notified 30 days before expiry." : "PDF, JPEG or PNG. Maximum 12 MB. The business owner is notified 30 days before a saved expiry."}</small>
          <button className={styles.primary} disabled={filesLoading || Boolean(busy)}>{busy === "file-upload" ? "Uploading..." : uploadRentalGate ? "Save credential" : "Upload document"}</button>
        </form></details>}
        {filesLoading ? <p className={styles.status}>Loading documents...</p> : <div className={styles.fileList}>{orderedFiles(files).map((file) => <article key={file.id} className={`${styles.fileRow} ${preview?.file.id === file.id ? styles.selected : ""}`}><div><strong>{file.title}</strong><small>{file.credential ? `${file.credential.name} | ${file.credential.number} | ${file.credential.jurisdiction}` : file.category === "insurance" ? "Insurance" : file.category === "licence" ? "Licence" : file.category === "training" ? "Training" : file.category === "compliance" ? "Compliance document" : file.category === "id" ? "Identification" : "General document"}</small><small>{bytesLabel(file.sizeBytes)} | {file.expiresAt ? `Expires ${new Date(`${file.expiresAt}T00:00:00`).toLocaleDateString("en-AU")}` : "No expiry"}</small>{file.expiresAt && <span className={`${styles.state} ${file.expiryStatus === "expired" ? styles.expired : file.expiryStatus === "expiring" ? styles.expiring : styles.current}`}>{file.expiryStatus === "expired" ? "Expired: renewal needed" : file.expiryStatus === "expiring" ? "Renewal due within 30 days" : "Current"}</span>}</div><div className={styles.fileRowActions}><button type="button" disabled={Boolean(busy)} onClick={() => void fetchFile(file)}>View</button><button type="button" aria-label={`Download ${file.title}`} disabled={Boolean(busy)} onClick={() => void fetchFile(file, true)}>Download</button>{filesMember.status !== "archived" && <button type="button" aria-label={`Delete ${file.title}`} disabled={Boolean(busy)} onClick={() => void deleteFile(file)}>Delete</button>}</div></article>)}{!error && !files.length && <p className={styles.empty}>No documents or credentials saved.</p>}</div>}
      </aside><section className={styles.preview} tabIndex={-1} aria-label="Member document preview">{preview ? preview.file.contentType.startsWith("image/") ? <img src={preview.url} alt={preview.file.title} /> : preview.file.contentType === "application/pdf" ? <iframe src={preview.url} title={preview.file.title} /> : <p className={styles.previewMessage}>This document cannot be previewed here. Use download to open it.</p> : <p className={styles.previewMessage}>Select View to open the image or PDF. Documents remain private to authorised business access.</p>}</section></div>
    </div></div>}
  </div>;
}
