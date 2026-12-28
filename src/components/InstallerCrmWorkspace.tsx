"use client";

import { useTradeBusiness, useTradeBusinessFetch } from "./TradeBusinessProvider";
import { requestWattzunAssistant } from "@/lib/wattzun-appearance";
import { useJobTimeTracking } from "./TradeWorkTimeTracking";

import { JobRegisterScroll } from "./JobRegisterScroll";
import { BookingTrainingLinks, type BookingTrainingModule } from "./BookingTrainingLinks";
import { TradeCustomerEmailComposer } from "./TradeCustomerEmailComposer";

import { type CSSProperties, FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type SetStateAction, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { readJob, useJobOpening, type TakeLinkedJob } from "@/lib/use-linked-job";
import { TradeJobAnswersPanel } from "./TradeJobAnswersPanel";
import type { User } from "firebase/auth";
import { isMfaRequiredResponse, MFA_SETUP_URL } from "@/lib/firebase-mfa";
import { AccessibleMenu } from "./AccessibleMenu";
import { SearchableLookup, type SearchableLookupOption } from "./SearchableLookup";
import {
  AustralianAddressLookup,
  type AustralianAddressSuggestion,
} from "./AustralianAddressLookup";
import type { TLinkCommandTarget } from "./TLinkCommandCentre";
import { WorkspaceListControls, WorkspaceListPreferences } from "./WorkspaceListControls";
import { type NamedWorkspaceListView, WorkspaceSavedViews } from "./WorkspaceSavedViews";
import { downloadWorkspaceCsv, type WorkspaceTableColumn, WorkspaceTableTools } from "./WorkspaceTableTools";
import { appointmentDurationMinutes, durationLabel, nextAppointmentSlot, scheduleProposalKey, type ScheduleProposalValidation } from "@/lib/trade-schedule";
import type { TradeNewJobInitial } from "./TradeNewJobForm";
import { recoverableTradeWorkspace } from "./RecoverableTradeWorkspace";
import type { TradeTeamPermissions } from "./TradeTeamSettings";
import type { CustomerDocumentDelivery, CustomerDocumentSendResult } from "./TradeCustomerDocumentDeliveryPanel";
import type { DataforceJobCsvRecord } from "@/lib/creditex-dataforce-job-csv";
import { JOB_REGISTER_COLUMN_KEYS, JOB_REGISTER_OPERATIONAL_STATUSES, type JobRegisterRecord } from "@/lib/trade-crm-job-register";
import { jobCustomerBillingStatus, jobInvoicePaymentStatus, jobInvoiceSettlementStatus, jobProgressStatusLabel } from "@/lib/trade-job-payment-status";
import { tradeMapQuery } from "@/lib/trade-map-contract";
import { canReviewCustomerDeliveries } from "@/lib/trade-customer-delivery-exceptions";
import { createMapNavigationGuard } from "@/lib/trade-map-navigation";
import { defaultTradeMapDateRange } from "@/lib/trade-map-date-range";
import { useWorkspaceNotice } from "@/lib/use-workspace-notice";
import { CUSTOMER_REGISTER_FILTER_VERSION, defaultCustomerCreatedRange } from "@/lib/customer-register-range";
import type {
  InstallerCustomerRegisterSort,
  InstallerJobRegisterSort,
} from "@/lib/trade-crm-register-sorts";
import registerStyles from "./InstallerCrmJobRegister.module.css";
import { createCrmListViewLoader, crmIndexRequestDelay } from "@/lib/trade-crm-client-loading";
import mapWorkspaceStyles from "./TradeMapWorkspace.module.css";
import {
  ENERGY_SERVICE_LABELS,
  ENERGY_SERVICE_OPTIONS,
} from "@/lib/energy-service-catalogue.mjs";

const TradeHandoverHistory = dynamic(() => import("./TradeHandoverHistory").then((module) => module.TradeHandoverHistory));
const TradeInvoicePaymentDialog = dynamic(() => import("./TradeInvoicePaymentDialog").then((module) => module.TradeInvoicePaymentDialog));
const TradeFollowUpDialog = dynamic(() => import("./TradeFollowUpDialog").then((module) => module.TradeFollowUpDialog));
const TradeJobSalesOutcomeDialog = dynamic(() => import("./TradeJobSalesOutcomeDialog").then((module) => module.TradeJobSalesOutcomeDialog));
const TradeCustomerDeliveryExceptions = dynamic(() => import("./TradeCustomerDeliveryExceptions").then((module) => module.TradeCustomerDeliveryExceptions));
const TradeIntegrationCentre = dynamic(() => import("./TradeIntegrationCentre").then((module) => module.TradeIntegrationCentre));
const TradeCommercialHandoffPanel = dynamic(() => import("./TradeCommercialHandoffPanel").then((module) => module.TradeCommercialHandoffPanel));
const TradeActivityFieldRecords = dynamic(() => import("./TradeActivityFieldRecords").then((module) => module.TradeActivityFieldRecords));
const TradeComplianceIntake = dynamic(() => import("./TradeComplianceIntake").then((module) => module.TradeComplianceIntake));
const TradeFieldWorkPanel = dynamic(() => import("./TradeFieldWorkPanel").then((module) => module.TradeFieldWorkPanel));
const TradeVeuElectricalAssessmentPanel = dynamic(() => import("./TradeVeuElectricalAssessmentPanel").then((module) => module.TradeVeuElectricalAssessmentPanel));
const TradeJobFilesPanel = dynamic(() => import("./TradeJobFilesPanel").then((module) => module.TradeJobFilesPanel));
const TradeJobReviewPanel = dynamic(() => import("./TradeJobReviewPanel").then((module) => module.TradeJobReviewPanel));
const TradeRentalActivityPicker = dynamic(() => import("./TradeRentalActivityPicker").then((module) => module.TradeRentalActivityPicker));
const TradeJobFormsPanel = dynamic(() => import("./TradeJobFormsPanel").then((module) => module.TradeJobFormsPanel));
const TradeDataImportWorkspace = dynamic(() => import("./TradeDataImportWorkspace").then((module) => module.TradeDataImportWorkspace));
const TradeQuotePanel = dynamic(() => import("./TradeQuotePanel").then((module) => module.TradeQuotePanel));
const TradeQuoteSendApproval = dynamic(() => import("./TradeQuoteSendApproval").then(module => module.TradeQuoteSendApproval));
const TradePhotoRequestPanel = dynamic(() => import("./TradePhotoRequestPanel").then((module) => module.TradePhotoRequestPanel));
const TradePhotoTemplateLibrary = dynamic(() => import("./TradePhotoTemplateLibrary").then((module) => module.TradePhotoTemplateLibrary));
const TradePriceBookWorkspace = dynamic(() => import("./TradePriceBookWorkspace").then((module) => module.TradePriceBookWorkspace));
const TradeHomeDashboard = dynamic(() => import("./TradeHomeDashboard").then((module) => module.TradeHomeDashboard));
const TradeBusinessReports = dynamic(() => import("./TradeBusinessReports").then((module) => module.TradeBusinessReports));
const TradeJobReadinessPanel = dynamic(() => import("./TradeJobReadinessPanel").then((module) => module.TradeJobReadinessPanel));
const TradeQuickQuoteForm = recoverableTradeWorkspace(() => import("./TradeQuickQuoteForm").then((module) => module.TradeQuickQuoteForm));
const TradeNewJobForm = recoverableTradeWorkspace(() => import("./TradeNewJobForm").then((module) => module.TradeNewJobForm));
const TradeQuickInvoicePanel = dynamic(() => import("./TradeQuickInvoicePanel").then((module) => module.TradeQuickInvoicePanel));
const TradeScheduleWorkspace = recoverableTradeWorkspace(() => import("./TradeScheduleWorkspace").then((module) => module.TradeScheduleWorkspace));
const TradeSiteRecords = recoverableTradeWorkspace(() => import("./TradeSiteRecords").then((module) => module.TradeSiteRecords), false);
const TradeCustomerDocumentDeliveryPanel = dynamic(() => import("./TradeCustomerDocumentDeliveryPanel").then((module) => module.TradeCustomerDocumentDeliveryPanel));
const TradeCustomerSmsPanel = dynamic(() => import("./TradeCustomerSmsPanel").then((module) => module.TradeCustomerSmsPanel));
const TradeCustomerHubPanel = dynamic(() => import("./TradeCustomerHubPanel").then((module) => module.TradeCustomerHubPanel));
const TradeRecordMap = dynamic(() => import("./TradeRecordMap").then((module) => module.TradeRecordMap));

export type Customer = {
  id: string; customerNumber: string; customerType: string; displayName: string; firstName: string;
  lastName: string; businessName: string; email: string; phone: string; addressLine1: string;
  addressLine2: string; suburb: string; addressState: string; postcode: string; tags: string[];
  privateNotes: string; jobCount?: number; activeJobCount?: number; activities?: string[];
  latestJobNumber?: string; latestJobAt?: string; latestPipelineStage?: string; createdAt: string; updatedAt: string;
};
type SiteContact = { id: string; customerContactId: string; roleLabel: string; isPrimary: boolean; displayName: string; email: string; phone: string };
export type ServiceSite = {
  id: string; customerId: string; siteLabel: string; addressLine1: string; addressLine2: string;
  suburb: string; addressState: string; postcode: string; accessInstructions: string;
  addressEntryMode: string; addressProvider: string; addressProviderReference: string; addressFormatted: string; addressVerifiedAt: string;
  parkingInstructions: string; hazardNotes: string; isPrimary: boolean; contacts: SiteContact[];
  createdAt: string; updatedAt: string;
};
type Task = { id: string; title: string; dueAt: string; status: "pending" | "done"; completedAt: string };
type Appointment = { id: string; appointmentType: string; title: string; startsAt: string; endsAt: string; assigneeMemberId: string; assigneeLabel: string; status: string; notes: string };
type Note = { id: string; noteType: "internal" | "issue"; body: string; issueStatus: string; createdAt: string; updatedAt: string };
type ComplianceCase = {
  id: string; caseNumber: string; activityDate: string; programCode: string; programName: string;
  activityKey: string; version: number; title: string; registryActivityCode: string; productCategory: string;
  scenarioCode: string; scenario: string; officialSourceUrl: string; officialSourceTitle: string;
  officialSourceVersion: string; status: string; evidenceStatus: string; createdAt: string; updatedAt: string;
};
type ComplianceIntent = {
  id: string; status: string; programTemplateId: string; activityTemplateId: string;
  activityVariantId: string; bookingDocumentCount: number;
  programCode: string; programName: string; activityKey: string; registryActivityCode: string;
  activityTitle: string; serviceCategory: string; siteJurisdiction: string; plannedStart: string;
  catalogueReviewedOn: string; governanceState: string; governanceMessage: string;
  officialSourceUrl: string; complianceCaseId: string; createdAt: string; updatedAt: string;
};
type JobTemplate = {
  id: string; name: string; title: string; serviceCategory: string; priority: string;
  description: string; taskTitles: string[]; createdAt: string; updatedAt: string;
};
type TeamMember = { id: string; displayName: string; status: string; isOwner: boolean; isSelf?: boolean };
type AssigneeRoster = { page: number; pageSize: number; total: number; totalPages: number; search: string; capability: string };
type AppointmentCalendarSync = { connected: number; synced: number; failed: number };
export type Job = {
  formIndex?: import("@/lib/trade-job-form-summary").JobFormIndex;
  id: string; workNumber: string; title: string; serviceCategory: string; siteArea: string; stage: string;
  priority: string; scheduledStart: string; scheduledEnd: string; revision: number; assigneeMemberId: string; assigneeLabel: string; sourceType: string; recordStatus?: string;
  customerSource: "trade_owned" | "public_lead_released" | "platform_private" | "internal"; crmCustomerId: string; serviceSiteId: string; pipelineStage: string; buildingType: string;
  description: string; customerReference: string; nextAction: string; tags: string[]; estimatedValueCents: number;
  quotedValueCents: number; invoicedValueCents: number; paidValueCents: number; quoteStatus: string; scheduleReady: boolean;
  invoiceStatus: string; paymentDueAt: string; handoverStatus: string; tasks: Task[];
  appointments: Appointment[]; notes: Note[]; complianceCases: ComplianceCase[]; complianceIntents: ComplianceIntent[]; complianceIntent: ComplianceIntent | null; customerDocuments?: CustomerDocumentDelivery | null; customerDisplayName?: string; createdAt: string; updatedAt: string;
  dataforceRecord: DataforceJobCsvRecord;
  salesOutcome?: { canMarkLost: boolean; canReopen: boolean; reason?: string; lostReason?: string; lostAt?: string };
  sourceReference?: string;
  importedDataforce?: DataforceJobCsvRecord | null;
  jobRegister: JobRegisterRecord;
};
type CrmResult = { ok?: boolean; customers?: Customer[]; jobs?: Job[]; templates?: JobTemplate[]; teamMembers?: TeamMember[]; teamAccess?: boolean; error?: string };
type DuplicateCandidate = { customerId: string; customerNumber: string; displayName: string; serviceSiteId: string; siteLabel: string; reasons: string[] };
type CreateJobResult = {
  trainingModules?: BookingTrainingModule[];
  ok?: boolean; id?: string; workNumber?: string; customerId?: string; serviceSiteId?: string;
  complianceIntentPlanned?: boolean; complianceIntentCount?: number; workPackReady?: boolean;
  workPackBlockers?: Array<{ code: string; message: string }>;
  rentalInspectionAttached?: boolean; rentalInspectionModuleCount?: number;
  attachedFormCount?: number; veuElectricalAssessmentAttached?: boolean;
  activityForms?: Array<{ recordId: string }>;
  activityFormBlockers?: Array<{ activityTemplateId: string; code: string; message: string }>;
  calendarSynced?: number; calendarFailed?: number; customerDocuments?: CustomerDocumentSendResult;
  duplicateCandidates?: DuplicateCandidate[]; error?: string;
};
type IndexPagination = { page: number; pageSize: number; total: number; pageCount: number; hasNext?: boolean; nextCursor?: string };
type CrmIndexResult = { ok?: boolean; items?: Job[] | Customer[]; pagination?: IndexPagination; error?: string };
export type CrmDetailResult = { ok?: boolean; job?: Job; customer?: Customer | null; sites?: ServiceSite[]; jobs?: Job[]; error?: string };
type View = "today" | "leads" | "jobs" | "schedule" | "customers" | "pricebook" | "templates" | "reports" | "import" | "integrations";
type JobTab = "summary" | "schedule" | "quote" | "field" | "invoice" | "review";
type JobDetailTab = JobTab | "files" | "answers" | "forms" | "tasks" | "notes" | "handover" | "messages";
type JobReturnTarget = { kind: "jobs" } | { kind: "customer"; customerId: string; customerName: string };

const jobStatusFilters = JOB_REGISTER_OPERATIONAL_STATUSES;
const lifecycleLabel = (value: string | null | undefined) => {
  const status = JOB_REGISTER_OPERATIONAL_STATUSES.find(status => status === value);
  return status ? jobProgressStatusLabel(status)
    : value ? value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase()) : "";
};

const serviceOptions = [
  ...ENERGY_SERVICE_OPTIONS,
  ["rental-inspection", "Rental inspection"],
  ["mounting-hardware", "Mounting and hardware"], ["controls", "Energy controls"],
] as const;
const serviceLabels: Record<string, string> = {
  ...ENERGY_SERVICE_LABELS,
  "rental-inspection": "Rental inspection",
  "mounting-hardware": "Mounting and hardware", controls: "Energy controls",
  "insulation-draughts": "Insulation and draught control",
};
const pipelineLabels: Record<string, string> = {
  imported: "Imported",
  enquiry: "Lead", qualifying: "Lead checking", quoting: "Quoted / quoting", approved: "Allocated / approved",
  scheduled: "Scheduled", in_progress: "Work underway", complete: "Completed", invoiced: "Invoiced",
  paid: "Paid", lost: "Lost",
};
const workStageLabels: Record<string, string> = {
  imported: "Imported",
  backlog: "Planning", ready: "Ready to schedule", scheduled: "Scheduled", in_progress: "On site",
  blocked: "Waiting", completed: "Complete", cancelled: "Cancelled",
};
const appointmentLabels: Record<string, string> = {
  phone_call: "Phone call", site_visit: "Site visit", quote_review: "Quote review", installation: "Installation",
  service: "Service visit", admin: "Office task",
};

const dateLabel = (value: string, includeTime = false) => value
  ? new Date(value.length === 10 ? `${value}T00:00:00` : value).toLocaleString("en-AU", includeTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" })
  : "Not set";
const money = (cents: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 }).format(cents / 100);
const registerMoney = (cents: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
const cents = (value: FormDataEntryValue | null) => Math.round(Math.max(0, Number(value || 0)) * 100);
const localDateBoundary = (value: string, endExclusive = false) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return "";
  const boundary = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + (endExclusive ? 1 : 0));
  return Number.isNaN(boundary.getTime()) ? "" : boundary.toISOString();
};

type SortDirection = "asc" | "desc";
type JobRegisterColumnKey = typeof JOB_REGISTER_COLUMN_KEYS[number];
type IndexColumn<Sort extends string = string, Key extends string = string> = Omit<WorkspaceTableColumn, "key"> & {
  key: Key;
  width: number;
  sort: readonly [asc: Sort, desc: Sort] | null;
};
type SortableIndexColumn<Sort extends string, Key extends string = string> = Omit<IndexColumn<Sort, Key>, "sort"> & {
  sort: readonly [asc: Sort, desc: Sort];
};
type UnsortableJobColumn = "actions" | "customerBilling" | "invoicePayment";
type JobIndexColumn = SortableIndexColumn<InstallerJobRegisterSort, Exclude<JobRegisterColumnKey, UnsortableJobColumn>>
  | (Omit<IndexColumn<InstallerJobRegisterSort, UnsortableJobColumn>, "sort"> & { sort: null });

const jobIndexColumns = [
  { key: "jobId", label: "Job ID", width: 128, sort: ["number-asc", "number-desc"] },
  { key: "actions", label: "Actions", width: 92, sort: null },
  { key: "firstName", label: "First name", width: 120, sort: ["first-name-asc", "first-name-desc"] },
  { key: "lastName", label: "Last name", width: 120, sort: ["last-name-asc", "last-name-desc"] },
  { key: "contactNumber", label: "Contact number", width: 138, sort: ["phone-asc", "phone-desc"] },
  { key: "email", label: "Email", width: 210, sort: ["email-asc", "email-desc"] },
  { key: "streetAddress", label: "Street address", width: 230, sort: ["street-asc", "street-desc"] },
  { key: "postcode", label: "Postcode", width: 90, sort: ["postcode-asc", "postcode-desc"] },
  { key: "suburb", label: "Suburb", width: 135, sort: ["suburb-asc", "suburb-desc"] },
  { key: "state", label: "State", width: 70, sort: ["state-asc", "state-desc"] },
  { key: "assignedWorker", label: "Assigned worker", width: 160, sort: ["assignee-asc", "assignee-desc"] },
  { key: "scheduleDate", label: "Schedule date", width: 150, sort: ["date-asc", "date-desc"] },
  { key: "createdDate", label: "Created date", width: 135, sort: ["created-asc", "created-desc"] },
  { key: "operationalStatus", label: "Job / compliance", width: 190, sort: ["status-asc", "status-desc"] },
  { key: "customerBilling", label: "Customer billing", width: 135, sort: null },
  { key: "invoicePayment", label: "Invoice payment", width: 130, sort: null },
  { key: "quoteTotalExGst", label: "Quote total ex GST", width: 145, sort: ["quote-total-asc", "quote-total-desc"] },
  { key: "stc", label: "STC", width: 78, sort: ["s-a", "s-d"] },
  { key: "veec", label: "VEEC", width: 78, sort: ["v-a", "v-d"] },
  { key: "esc", label: "ESC", width: 78, sort: ["e-a", "e-d"] },
  { key: "otherCertificates", label: "Other certs", width: 100, sort: ["o-a", "o-d"] },
  { key: "service", label: "Activity", width: 190, sort: ["service-asc", "service-desc"] },
] as const satisfies readonly JobIndexColumn[];
type AssertNever<T extends never> = T;
export type JobIndexColumnCoverage = AssertNever<Exclude<JobRegisterColumnKey, typeof jobIndexColumns[number]["key"]>>;
const customerIndexColumns = [
  { key: "customer", label: "Customer", width: 180, sort: ["name-asc", "name-desc"] },
  { key: "firstName", label: "First name", width: 105, sort: ["first-name-asc", "first-name-desc"] },
  { key: "lastName", label: "Last name", width: 105, sort: ["last-name-asc", "last-name-desc"] },
  { key: "email", label: "Email", width: 200, sort: ["email-asc", "email-desc"] },
  { key: "phone", label: "Phone", width: 120, sort: ["phone-asc", "phone-desc"] },
  { key: "suburb", label: "Suburb", width: 125, sort: ["suburb-asc", "suburb-desc"] },
  { key: "postcode", label: "Postcode", width: 75, sort: ["postcode-asc", "postcode-desc"] },
  { key: "jobs", label: "Jobs", width: 60, sort: ["jobs-asc", "jobs-desc"] },
  { key: "createdDate", label: "Created date", width: 135, sort: ["created-asc", "created-desc"] },
  { key: "latestJob", label: "Latest job", width: 175, sort: ["latest-job-asc", "latest-job-desc"] },
  { key: "status", label: "Status", width: 120, sort: ["status-asc", "status-desc"] },
] as const satisfies readonly SortableIndexColumn<InstallerCustomerRegisterSort>[];
type CustomerRegisterColumnKey = typeof customerIndexColumns[number]["key"];
const DATAFORCE_JOB_EXPORT_PAGE_SIZE = 100;
const DATAFORCE_JOB_EXPORT_MAX_ROWS = 5000;
const JOB_REGISTER_COLUMN_KEY_SET = new Set<string>(JOB_REGISTER_COLUMN_KEYS);
const JOB_REGISTER_DEFAULT_COLUMNS = [...JOB_REGISTER_COLUMN_KEYS];
const columnKeys = <Key extends string>(columns: readonly { key: Key }[]) => columns.map((column) => column.key);
function safeJobRegisterColumns(columns: unknown): JobRegisterColumnKey[] {
  if (!Array.isArray(columns) || columns.length === 0) return [...JOB_REGISTER_DEFAULT_COLUMNS];
  if (
    columns.some((key) => typeof key !== "string" || !JOB_REGISTER_COLUMN_KEY_SET.has(key))
    || new Set(columns).size !== columns.length
  ) {
    return [...JOB_REGISTER_DEFAULT_COLUMNS];
  }
  return [...columns] as JobRegisterColumnKey[];
}
const CUSTOMER_REGISTER_COLUMN_KEY_SET = new Set<string>(columnKeys(customerIndexColumns));
function safeCustomerRegisterColumns(columns: unknown): CustomerRegisterColumnKey[] {
  if (!Array.isArray(columns) || columns.length === 0) return columnKeys(customerIndexColumns);
  if (
    columns.some((key) => typeof key !== "string" || !CUSTOMER_REGISTER_COLUMN_KEY_SET.has(key))
    || new Set(columns).size !== columns.length
  ) {
    return columnKeys(customerIndexColumns);
  }
  return [...columns] as CustomerRegisterColumnKey[];
}
function indexGridStyle(keys: readonly string[], columns: readonly IndexColumn[]): CSSProperties {
  const visible = keys.map((key) => columns.find((column) => column.key === key)).filter((column): column is IndexColumn => Boolean(column));
  return { gridTemplateColumns: visible.map((column) => `${column.width}px`).join(" "), minWidth: visible.reduce((sum, column) => sum + column.width, 0) + Math.max(0, visible.length - 1) * 10 };
}

function sortDirection<Sort extends string>(column: IndexColumn<Sort>, current: string): SortDirection | null {
  if (!column.sort) return null;
  if (current === column.sort[0]) return "asc";
  if (current === column.sort[1]) return "desc";
  return null;
}

function SortableIndexHeading<Sort extends string>({ column, current, onSort }: {
  column: IndexColumn<Sort>;
  current: string;
  onSort: (sort: Sort) => void;
}) {
  const direction = sortDirection(column, current);
  if (!column.sort) return <span role="columnheader">{column.label}</span>;
  const next = column.sort[direction === "asc" ? 1 : 0];
  return <span role="columnheader" className="workspace-sort-column" aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}>
    <button type="button" className="workspace-sort-header" onClick={() => onSort(next)}>{column.label}</button>
  </span>;
}

function phoneHref(value: string): string {
  const compact = value.trim().replace(/[^\d+]/g, "");
  return compact ? `tel:${compact}` : "";
}

function normaliseJobOperationalStatus(value: unknown) {
  const status = String(value || "").trim().toLowerCase();
  if (jobStatusFilters.some(option => option === status)) return status;
  if (status === "quoting") return "unscheduled";
  if (status === "assigned") return "scheduled";
  if (status === "complete") return "completed";
  if (status === "certified") return "audited";
  return "";
}

function JobInvoiceStatus({ job }: { job: Job }) {
  const payment = jobInvoicePaymentStatus(job);
  const settlement = jobInvoiceSettlementStatus(job);
  return settlement ? <span className={registerStyles.invoiceStatus} data-tone={payment?.tone || "muted"} title={payment?.label}>{settlement}</span> : <span>Restricted</span>;
}

function jobIndexCell(job: Job, key: string, onOpen: (tab?: JobTab) => void, onPayment: () => void, actionNode: ReactNode, user: User, prepare: (id: string) => void, permissions?: TradeTeamPermissions): ReactNode {
  const record = job.jobRegister;
  const canViewInvoice = !permissions || permissions.canViewInvoices;
  const canViewQuote = !permissions || permissions.canViewQuotes;
  const isLost = job.pipelineStage === "lost";
  const edit = (content: ReactNode, label: string, onClick: () => void) => <button type="button" className={registerStyles.cellEdit} aria-label={label + " for " + record.jobId} onClick={onClick}>{content}</button>;
  if (key === "actions") return actionNode;
  const prepareJob = () => { if (job.recordStatus !== "archived") prepare(job.id); };
  if (key === "jobId") return <button type="button" className="crm-index-open-button" onPointerEnter={prepareJob} onFocus={prepareJob} onClick={() => onOpen()} aria-label={`Open job ${record.jobId}`}><strong>{record.jobId}</strong>{job.sourceReference && <small>Imported {job.sourceReference}</small>}</button>;
  if (key === "contactNumber") return record.contactNumber ? <a className="crm-index-phone-link" href={phoneHref(record.contactNumber)}>{record.contactNumber}</a> : <span>Not added</span>;
  if (key === "email") return record.email ? <TradeCustomerEmailComposer user={user} workOrderId={job.id} recipient={record.email} className="crm-index-email-link" /> : <span>Not added</span>;
  if (key === "scheduleDate") return isLost ? <span>{record.scheduleDate ? dateLabel(record.scheduleDate, record.scheduleDate.includes("T")) : "Not scheduled"}</span> : edit(record.scheduleDate ? dateLabel(record.scheduleDate, record.scheduleDate.includes("T")) : "Unassigned", "Edit schedule", () => onOpen("schedule"));
  if (key === "assignedWorker") return isLost ? <span>{record.assignedWorker || "Not assigned"}</span> : edit(record.assignedWorker || "Unassigned", "Edit assigned worker", () => onOpen("schedule"));
  if (key === "createdDate") return <span>{dateLabel(record.createdDate)}</span>;
  if (key === "customerBilling") {
    const billing = jobCustomerBillingStatus(job);
    const invoiced = billing === "Invoiced" || billing === "Paid";
    return billing && (invoiced ? canViewInvoice : canViewQuote)
      ? edit(billing, "Edit customer billing", () => onOpen(invoiced ? "invoice" : "quote")) : <span>{billing || "Restricted"}</span>;
  }
  if (key === "invoicePayment") return canViewInvoice ? isLost ? <JobInvoiceStatus job={job} /> : edit(<JobInvoiceStatus job={job} />, "Edit invoice payment", onPayment) : <span>Restricted</span>;
  if (key === "operationalStatus") {
    const auditOutcome = lifecycleLabel(record.auditOutcome || "");
    const label = isLost ? "Lost" : lifecycleLabel(record.operationalStatus);
    return edit(<span className={`${registerStyles.status} ${registerStyles[record.operationalStatus]}`}>{record.operationalStatus === "audited" && auditOutcome ? `${label} | ${auditOutcome}` : label}</span>, "Edit job / compliance", () => onOpen("summary"));
  }
  if (key === "quoteTotalExGst") return canViewQuote ? edit(record.quoteTotalExGstCents === null ? "Not quoted" : registerMoney(record.quoteTotalExGstCents), "Edit quote", () => onOpen("quote")) : <span>Restricted</span>;
  if (key === "veec" && record.certificates.veec === 0 && record.importedVeecCount !== null) return <span title="Reported in the original import; not verified certificate issuance.">{record.importedVeecCount} (Imported)</span>;
  if (key === "stc" || key === "veec" || key === "esc") return <span title={record.certificates.state === "pending" ? "Pending" : undefined}>{record.certificates[key]}</span>;
  if (key === "otherCertificates") return <span title={record.certificates.state === "pending" ? "Pending" : undefined}>{record.certificates.other}</span>;
  const value = String(record[key as keyof JobRegisterRecord] || "");
  return <span title={value}>{value || "Not added"}</span>;
}

function customerIndexCell(customer: Customer, key: CustomerRegisterColumnKey, onOpen: () => void, user: User): ReactNode {
  if (key === "customer") return <button type="button" className="crm-index-open-button" onClick={onOpen} title={customer.displayName} aria-label={`Open customer ${customer.displayName}`}><strong>{customer.displayName}</strong></button>;
  if (key === "firstName") return <span title={customer.firstName}>{customer.firstName || "Not added"}</span>;
  if (key === "lastName") return <span title={customer.lastName}>{customer.lastName || "Not added"}</span>;
  if (key === "email") return customer.email ? <TradeCustomerEmailComposer user={user} customerId={customer.id} recipient={customer.email} recipientName={customer.displayName} className="crm-index-email-link" /> : <span>Not added</span>;
  if (key === "phone") return customer.phone ? <a className="crm-index-phone-link" href={phoneHref(customer.phone)} title={`Call ${customer.phone}`}>{customer.phone}</a> : <span>Not added</span>;
  if (key === "suburb") return <span title={customer.suburb}>{customer.suburb || "Not added"}</span>;
  if (key === "postcode") return <span>{customer.postcode || "Not added"}</span>;
  if (key === "jobs") return <span>{customer.jobCount || 0}</span>;
  if (key === "createdDate") return <span>{dateLabel(customer.createdAt)}</span>;
  if (key === "latestJob") {
    const label = customer.latestJobNumber
      ? `${customer.latestJobNumber} | ${dateLabel(customer.latestJobAt || customer.updatedAt)}`
      : "No jobs";
    return <b title={label}>{label}</b>;
  }
  if (key === "status") return <em>{customer.latestPipelineStage ? pipelineLabels[customer.latestPipelineStage] || customer.latestPipelineStage : "No status"}</em>;
  return unreachableCustomerRegisterColumn(key);
}

function unreachableCustomerRegisterColumn(key: never): never {
  throw new Error(`Unsupported customer register column: ${String(key)}`);
}

type InstallerCrmWorkspaceProps = { takeLinkedJob?: TakeLinkedJob; jobMenu?: HTMLDivElement | null; user: User; teamAccess: boolean; staffPermissions?: TradeTeamPermissions; navigationTarget?: TLinkCommandTarget | null; mapWorkspace?: boolean; hideNavigation?: boolean; designWorkspace?: { onOpenMap: () => void }; onRegisterMapSave?: (save: (() => Promise<unknown>) | null) => void; onOpenSchedule?: (weekStart?: string) => void; onViewChange?: (view: View) => void; onOpenInvoices?: () => void; onOpenFinance?: (view: "pricebook" | "reports", priceBookView?: "items" | "packets") => void; onCloseJobNavigation?: () => void };

function mapQuotePermissions(staffPermissions?: TradeTeamPermissions) {
  return !staffPermissions || (staffPermissions.canViewQuotes && staffPermissions.canManageQuotes)
    ? { canCreate: !staffPermissions || (staffPermissions.canCreateJobs && staffPermissions.jobScope === "team"), canCreateCustomer: !staffPermissions || staffPermissions.canManageCustomers, canSend: !staffPermissions || staffPermissions.canSendQuotes } : undefined;
}

export function InstallerCrmWorkspace(props: InstallerCrmWorkspaceProps) {
  if (props.designWorkspace) return <TradeRecordMap user={props.user} designOnly onOpenMap={props.designWorkspace.onOpenMap} quoteAccess={mapQuotePermissions(props.staffPermissions)} onRegisterMapSave={props.onRegisterMapSave} />;
  return <InstallerCrmWorkspaceView {...props} />;
}

function InstallerCrmWorkspaceView({ takeLinkedJob, jobMenu, user, teamAccess, staffPermissions, navigationTarget, mapWorkspace = false, hideNavigation = false, onRegisterMapSave, onOpenSchedule, onViewChange, onOpenInvoices, onOpenFinance, onCloseJobNavigation }: InstallerCrmWorkspaceProps) {
  const fetch = useTradeBusinessFetch();
  const [templates, setTemplates] = useState<JobTemplate[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [view, setViewState] = useState<View>(() => mapWorkspace ? "jobs" : "today");
  const [scheduleWeekStart, setScheduleWeekStart] = useState("");
  const [priceBookView, setPriceBookView] = useState<"items" | "packets">("items");
  const [creating, setCreatingState] = useState<"" | "job" | "quote" | "customer">("");
  const [newJobSeed, setNewJobSeed] = useState<TradeNewJobInitial | null>(null);
  const [focusedJobId, setFocusedJobId] = useState("");
  const [focusedJobTab, setFocusedJobTab] = useState<JobDetailTab>("summary");
  const [jobReturnTarget, setJobReturnTarget] = useState<JobReturnTarget>({ kind: "jobs" });
  const [selectedCustomerId, setSelectedCustomerIdState] = useState("");
  const [jobFilter, setJobFilter] = useState("all");
  const [jobLayout, setJobLayoutState] = useState<"list" | "map">(mapWorkspace ? "map" : "list");
  const [customerLayout, setCustomerLayoutState] = useState<"list" | "map">(mapWorkspace ? "map" : "list");
  const [mapNavigation] = useState(createMapNavigationGuard);
  const registerMapSave = useCallback((save: (() => Promise<unknown>) | null) => {
    mapNavigation.register(save); onRegisterMapSave?.(save);
  }, [mapNavigation, onRegisterMapSave]);
  const setView = useCallback((next: SetStateAction<View>) => { void mapNavigation.run(() => setViewState(next)); }, [mapNavigation]);
  const setCreating = useCallback((next: SetStateAction<"" | "job" | "quote" | "customer">) => { void mapNavigation.run(() => setCreatingState(next)); }, [mapNavigation]);
  const setSelectedCustomerId = useCallback((next: SetStateAction<string>) => { void mapNavigation.run(() => setSelectedCustomerIdState(next)); }, [mapNavigation]);
  const setJobLayout = useCallback((next: SetStateAction<"list" | "map">) => { void mapNavigation.run(() => setJobLayoutState(next)); }, [mapNavigation]);
  const setCustomerLayout = useCallback((next: SetStateAction<"list" | "map">) => { void mapNavigation.run(() => setCustomerLayoutState(next)); }, [mapNavigation]);
  const [search, setSearch] = useState("");
  const [jobCustomer, setJobCustomer] = useState("");
  const [jobService, setJobService] = useState("");
  const [jobPipeline, setJobPipeline] = useState("");
  const [jobStage, setJobStage] = useState("");
  const [jobAssignee, setJobAssignee] = useState("");
  const [jobLocation, setJobLocation] = useState("");
  const [jobAppointmentId, setJobAppointmentId] = useState("");
  const [jobId, setJobId] = useState("");
  const [jobScheduledFrom, setJobScheduledFrom] = useState(() => mapWorkspace ? defaultTradeMapDateRange().from : "");
  const [jobScheduledTo, setJobScheduledTo] = useState(() => mapWorkspace ? defaultTradeMapDateRange().to : "");
  const [jobCreatedFrom, setJobCreatedFrom] = useState("");
  const [jobCreatedTo, setJobCreatedTo] = useState("");
  const [paymentJob, setPaymentJob] = useState<Job | null>(null);
  const [jobInvoiceStatus, setJobInvoiceStatus] = useState("");
  const [jobCustomerReference, setJobCustomerReference] = useState("");
  const [jobEmail, setJobEmail] = useState("");
  const [jobPhone, setJobPhone] = useState("");
  const [jobSuburb, setJobSuburb] = useState("");
  const [jobPostcode, setJobPostcode] = useState("");
  const [jobFirstName, setJobFirstName] = useState("");
  const [jobLastName, setJobLastName] = useState("");
  const [jobStreet, setJobStreet] = useState("");
  const [jobState, setJobState] = useState("");
  const [jobOperationalStatus, setJobOperationalStatus] = useState("");
  const [jobQuoteTotalMin, setJobQuoteTotalMin] = useState("");
  const [jobQuoteTotalMax, setJobQuoteTotalMax] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerFirstName, setCustomerFirstName] = useState("");
  const [customerLastName, setCustomerLastName] = useState("");
  const [customerBusinessName, setCustomerBusinessName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerStreet, setCustomerStreet] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerPostcode, setCustomerPostcode] = useState("");
  const [customerSuburb, setCustomerSuburb] = useState("");
  const [customerState, setCustomerState] = useState("");
  const [customerService, setCustomerService] = useState("");
  const [customerJobId, setCustomerJobId] = useState("");
  const [customerPipeline, setCustomerPipeline] = useState("");
  const [customerCreatedFrom, setCustomerCreatedFrom] = useState(() => mapWorkspace ? "" : defaultCustomerCreatedRange().from);
  const [customerCreatedTo, setCustomerCreatedTo] = useState(() => mapWorkspace ? "" : defaultCustomerCreatedRange().to);
  const [jobPage, setJobPage] = useState(1);
  const [jobPageSize, setJobPageSize] = useState(25);
  const [customerPage, setCustomerPage] = useState(1);
  const [customerPageSize, setCustomerPageSize] = useState(25);
  const [jobSort, setJobSort] = useState("updated-desc");
  const [customerSort, setCustomerSort] = useState("name-asc");
  const { prepare: prepareJob, take: takePreparedJob, discard: discardPreparedJob } = useJobOpening(user, fetch);
  const [indexedJobs, setIndexedJobs] = useState<Job[]>([]);
  const [indexedCustomers, setIndexedCustomers] = useState<Customer[]>([]);
  const [jobPagination, setJobPagination] = useState<IndexPagination>({ page: 1, pageSize: 25, total: 0, pageCount: 1 });
  const [customerPagination, setCustomerPagination] = useState<IndexPagination>({ page: 1, pageSize: 25, total: 0, pageCount: 1 });
  const jobCursors = useRef<string[]>([""]); const jobTotalReady = useRef(false);
  const customerCursors = useRef<string[]>([""]); const customerTotalReady = useRef(false);
  const [selectedJobDetail, setSelectedJobDetail] = useState<Job | null>(null);
  const [focusedJobRefreshing, setFocusedJobRefreshing] = useState(false);
  const [selectedJobCustomer, setSelectedJobCustomer] = useState<Customer | null>(null);
  const [selectedJobSites, setSelectedJobSites] = useState<ServiceSite[]>([]);
  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState<Customer | null>(null);
  const [selectedCustomerJobs, setSelectedCustomerJobs] = useState<Job[]>([]);
  const [selectedCustomerSites, setSelectedCustomerSites] = useState<ServiceSite[]>([]);
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);
  const [indexRequestLoading, setIndexLoading] = useState(false);
  const [jobExporting, setJobExporting] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [jobViewSaved, setJobViewSaved] = useState(false);
  const [customerViewSaved, setCustomerViewSaved] = useState(false);
  const [jobColumns, setJobColumns] = useState(() => [...JOB_REGISTER_DEFAULT_COLUMNS]);
  const [jobActionId, setJobActionId] = useState("");
  const [followUpJobId, setFollowUpJobId] = useState("");
  const [salesOutcomeJob, setSalesOutcomeJob] = useState<Job | null>(null);
  const [binJob, setBinJob] = useState<Job | null>(null);
  const [binError, setBinError] = useState("");
  const binDialogRef = useRef<HTMLDialogElement>(null);
  const binCancelRef = useRef<HTMLButtonElement>(null);
  const binPendingRef = useRef(false);
  const crmHeadingRef = useRef<HTMLHeadingElement>(null);
  const binDialogTitleId = useId();
  const binDialogDescriptionId = useId();
  const [jobActionPosition, setJobActionPosition] = useState({ left: 8, top: 8 });
  const [customerActionId, setCustomerActionId] = useState("");
  const [customerActionPosition, setCustomerActionPosition] = useState({ left: 8, top: 8 });
  const [customerColumns, setCustomerColumns] = useState<CustomerRegisterColumnKey[]>(() => columnKeys(customerIndexColumns));
  const [jobPresets, setJobPresets] = useState<NamedWorkspaceListView[]>([]);
  const [customerPresets, setCustomerPresets] = useState<NamedWorkspaceListView[]>([]);
  const [activeJobPresetId, setActiveJobPresetId] = useState("");
  const [activeCustomerPresetId, setActiveCustomerPresetId] = useState("");
  const [viewBusy, setViewBusy] = useState(false);
  const [savedJobPreferencesReady, setSavedJobPreferencesReady] = useState(false);
  const [savedCustomerPreferencesReady, setSavedCustomerPreferencesReady] = useState(false);
  const jobPreferencesReady = mapWorkspace || Boolean(staffPermissions) || savedJobPreferencesReady;
  const customerPreferencesReady = mapWorkspace || Boolean(staffPermissions) || savedCustomerPreferencesReady;
  const indexLoading = indexRequestLoading
    || (view === "jobs" && !jobPreferencesReady)
    || (view === "customers" && !customerPreferencesReady);
  const [busy, setBusy] = useState("");
  const { notice, setStatus, dismissStatus } = useWorkspaceNotice(`${view}:${focusedJobId}:${focusedJobTab}:${selectedCustomerId}:${creating}`);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [bookingTraining, setBookingTraining] = useState<BookingTrainingModule[]>([]);
  const newJobHeadingRef = useRef<HTMLHeadingElement>(null);
  const bootstrapStarted = useRef(false);
  const jobPreferencesLoaded = useRef(false);
  const homeJobStage = useRef<{ stage: string; filter: string } | null>(null);
  const customerPreferencesLoaded = useRef(false);
  const previousJobIndexText = useRef<string | null>(null);
  const previousCustomerIndexText = useRef<string | null>(null);
  const appliedNavigationTargetNonce = useRef(0);
  const allowedViews = useMemo<View[]>(() => {
    if (!staffPermissions) return ["today", "leads", "jobs", "schedule", "customers", "pricebook", "templates", "reports", "import", "integrations"];
    const views: View[] = ["today", "jobs"];
    if (staffPermissions.scheduleScope) views.push("schedule");
    if (staffPermissions.canViewCustomers && staffPermissions.canSearchCustomers) views.push("customers");
    if (staffPermissions.canViewPriceBook) views.push("pricebook");
    if (staffPermissions.canRunReports) views.push("reports");
    return views;
  }, [staffPermissions]);
  function openPriceBook(next: "items" | "packets" = "items") {
    if (onOpenFinance) { onOpenFinance("pricebook", next); return; }
    setPriceBookView(next);
    setView("pricebook");
  }
  const canCreateCustomer = !staffPermissions || staffPermissions.canManageCustomers;
  const mapQuoteAccess = mapQuotePermissions(staffPermissions);
  const canCreateJob = !staffPermissions || staffPermissions.canCreateJobs;
  const canCreateQuote = canCreateJob && (!staffPermissions || (staffPermissions.jobScope === "team" && staffPermissions.canViewQuotes && staffPermissions.canManageQuotes));
  const [quickQuoteBusy, setQuickQuoteBusy] = useState(false);
  const canSearchCustomerFields = true;
  const canSearchCustomerDirectory = !staffPermissions || (staffPermissions.canViewCustomers && staffPermissions.canSearchCustomers);
  const listViewLoader = useMemo(() => createCrmListViewLoader(async (viewKey, signal) => {
    const token = await user.getIdToken();
    if (signal.aborted) throw new DOMException("Request cancelled", "AbortError");
    const response = await fetch(`/api/trade-list-views?view=${viewKey}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal });
    const result = await response.json().catch(() => ({})) as {
      ok?: boolean; error?: string; code?: string; preferences?: Partial<WorkspaceListPreferences>;
      presets?: NamedWorkspaceListView[]; saved?: boolean;
    };
    if (signal.aborted) throw new DOMException("Request cancelled", "AbortError");
    if (isMfaRequiredResponse(result)) setMfaRequired(true);
    if (!response.ok || !result.ok) throw new Error(result.error || "The saved list view could not be loaded.");
    return result;
  }), [fetch, user]);

  useEffect(() => {
    if (staffPermissions || mapWorkspace || focusedJobId || navigationTarget?.kind === "job") return;
    // Start the two small saved-view requests together while Home opens. The
    // selected register consumes the same promise before loading its data.
    void listViewLoader.load("installer-jobs").catch(() => {});
    void listViewLoader.load("installer-customers").catch(() => {});
    return () => listViewLoader.cancel();
  }, [listViewLoader, mapWorkspace, staffPermissions, focusedJobId, navigationTarget?.kind]);

  useEffect(() => {
    if (creating !== "job" && creating !== "quote") return;
    const frame = window.requestAnimationFrame(() => {
      newJobHeadingRef.current?.scrollIntoView({ block: "start" });
      newJobHeadingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [creating]);

  useEffect(() => {
    if (!binJob) return;
    const dialog = binDialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    binCancelRef.current?.focus();
    return () => { dialog?.close(); };
  }, [binJob]);

  useEffect(() => {
    if (!jobActionId) return;
    const close = (event: globalThis.KeyboardEvent | PointerEvent) => {
      if (event instanceof globalThis.KeyboardEvent && event.key !== "Escape") return;
      const returnFocus = event instanceof globalThis.KeyboardEvent;
      const trigger = returnFocus
        ? [...document.querySelectorAll<HTMLButtonElement>("[data-job-action-trigger]")].find((button) => button.dataset.jobActionTrigger === jobActionId)
        : undefined;
      setJobActionId("");
      if (trigger) window.requestAnimationFrame(() => trigger.focus());
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("pointerdown", close); };
  }, [jobActionId]);

  useEffect(() => {
    if (!customerActionId) return;
    const close = (event: globalThis.KeyboardEvent | PointerEvent) => {
      if (event instanceof globalThis.KeyboardEvent && event.key !== "Escape") return;
      const returnFocus = event instanceof globalThis.KeyboardEvent;
      const row = returnFocus
        ? [...document.querySelectorAll<HTMLElement>("[data-customer-action-row]")].find((item) => item.dataset.customerActionRow === customerActionId)
        : undefined;
      setCustomerActionId("");
      if (row) window.requestAnimationFrame(() => row.focus());
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("pointerdown", close); };
  }, [customerActionId]);

  const load = useCallback(async () => {
    const token = await user.getIdToken();
    const response = await fetch("/api/trade-crm?mode=bootstrap", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    const result = await response.json().catch(() => ({})) as CrmResult;
    if (isMfaRequiredResponse(result)) setMfaRequired(true);
    if (!response.ok || !result.ok) throw new Error(result.error || "The installer CRM could not be loaded.");
    setTemplates(result.templates || []);
    setTeamMembers(result.teamMembers || []);
  }, [fetch, user]);

  useEffect(() => {
    const needsBootstrap = creating === "job" || view === "jobs" || view === "templates" || Boolean(focusedJobId);
    if (!needsBootstrap || bootstrapStarted.current) return;
    bootstrapStarted.current = true;
    let active = true;
    void load().catch((error) => {
      bootstrapStarted.current = false;
      if (active) setStatus(error instanceof Error ? error.message : "The installer CRM tools could not be loaded.", "error");
    });
    return () => { active = false; };
  }, [creating, focusedJobId, load, setStatus, view]);

  useEffect(() => {
    const isJobs = view === "jobs";
    const isCustomers = view === "customers";
    if ((isJobs && focusedJobId) || (!isJobs && !isCustomers) || (isJobs ? jobPreferencesLoaded.current : customerPreferencesLoaded.current)) return;
    const loadedRef = isJobs ? jobPreferencesLoaded : customerPreferencesLoaded;
    if (staffPermissions || mapWorkspace) {
      loadedRef.current = true;
      return;
    }
    let active = true;
    let applied = false;
    const viewKey = isJobs ? "installer-jobs" : "installer-customers";
    void listViewLoader.load(viewKey).then((result) => {
      if (!active) return;
      const preferences = result.preferences || {};
      if (isJobs) {
        setSearch(preferences.search || ""); setJobFilter(preferences.filter || "all");
        setJobCustomer(preferences.customer || ""); setJobService(preferences.service || "");
        setJobPipeline(preferences.pipeline || ""); setJobStage(preferences.stage || ""); setJobAssignee(preferences.assignee || ""); setJobLocation(preferences.location || "");
        setJobAppointmentId(preferences.appointmentId || ""); setJobId(preferences.jobId || "");
        setJobScheduledFrom(preferences.scheduledFrom || ""); setJobScheduledTo(preferences.scheduledTo || "");
        setJobCreatedFrom(preferences.createdFrom || ""); setJobCreatedTo(preferences.createdTo || "");
        setJobInvoiceStatus(preferences.invoiceStatus || ""); setJobCustomerReference(preferences.customerReference || "");
        setJobEmail(preferences.email || ""); setJobPhone(preferences.phone || ""); setJobSuburb(preferences.suburb || ""); setJobPostcode(preferences.postcode || "");
        setJobFirstName(preferences.firstName || ""); setJobLastName(preferences.lastName || ""); setJobStreet(preferences.street || ""); setJobState(preferences.state || "");
        setJobOperationalStatus(normaliseJobOperationalStatus(preferences.operationalStatus)); setJobQuoteTotalMin(preferences.quoteTotalMin || ""); setJobQuoteTotalMax(preferences.quoteTotalMax || "");
        setJobSort(preferences.sort || "updated-desc"); setJobPageSize(Number(preferences.pageSize) || 25);
        setJobColumns(safeJobRegisterColumns(preferences.jobColumnOrderVersion === 5 ? preferences.columns : undefined));
        setJobPresets((result.presets || []) as NamedWorkspaceListView[]); setJobViewSaved(Boolean(result.saved));
        if (homeJobStage.current !== null) {
          clearJobFilters(); setJobFilter(homeJobStage.current.filter); setJobStage(homeJobStage.current.stage); homeJobStage.current = null;
        }
        setSavedJobPreferencesReady(true);
      } else {
        setCustomerSearch(preferences.search || ""); setCustomerFirstName(preferences.firstName || ""); setCustomerLastName(preferences.lastName || "");
        setCustomerBusinessName(preferences.businessName || ""); setCustomerEmail(preferences.email || ""); setCustomerStreet(preferences.street || "");
        setCustomerPhone(preferences.phone || ""); setCustomerPostcode(preferences.postcode || ""); setCustomerSuburb(preferences.suburb || "");
        setCustomerState(preferences.state || ""); setCustomerService(preferences.service || ""); setCustomerJobId(preferences.jobId || "");
        setCustomerCreatedFrom(preferences.createdFrom || ""); setCustomerCreatedTo(preferences.createdTo || "");
        setCustomerPipeline(preferences.pipeline || ""); setCustomerSort(preferences.sort || "name-asc");
        setCustomerPageSize(Number(preferences.pageSize) || 25);
        setCustomerColumns(safeCustomerRegisterColumns(preferences.columns));
        setCustomerPresets((result.presets || []) as NamedWorkspaceListView[]); setCustomerViewSaved(Boolean(result.saved));
        setSavedCustomerPreferencesReady(true);
      }
      loadedRef.current = true;
      applied = true;
    }).catch((error) => {
      loadedRef.current = false;
      if (active) {
        if (isJobs) setSavedJobPreferencesReady(true);
        if (isCustomers) setSavedCustomerPreferencesReady(true);
        setStatus(error instanceof Error ? error.message : "The saved list view could not be loaded.", "error");
      }
    });
    return () => { active = false; if (!applied) loadedRef.current = false; };
  }, [focusedJobId, listViewLoader, mapWorkspace, setStatus, staffPermissions, view]);

  const jobIndexParams = useCallback((page: number, pageSize: number, cursor = "", includeTotal = true) => {
    const params = new URLSearchParams({ mode: "index", resource: "jobs", service: jobService,
      pipeline: jobPipeline, stage: jobStage, assignee: jobAssignee, filter: ["active", "lost", "awaiting_schedule"].includes(jobFilter) ? jobFilter : "all", sort: jobSort,
      appointmentId: jobAppointmentId, jobId, scheduledFrom: jobScheduledFrom, scheduledTo: jobScheduledTo,
      page: String(page), pageSize: String(pageSize) });
    params.set("search", search); params.set("customer", jobCustomer); params.set("location", jobLocation);
    params.set("customerReference", jobCustomerReference); params.set("email", jobEmail); params.set("phone", jobPhone);
    params.set("suburb", jobSuburb); params.set("postcode", jobPostcode);
    params.set("firstName", jobFirstName); params.set("lastName", jobLastName); params.set("street", jobStreet); params.set("state", jobState);
    if (jobScheduledFrom) params.set("scheduledFromUtc", localDateBoundary(jobScheduledFrom));
    if (jobScheduledTo) params.set("scheduledToUtc", localDateBoundary(jobScheduledTo, true));
    if (jobCreatedFrom) params.set("createdFromUtc", localDateBoundary(jobCreatedFrom));
    if (jobCreatedTo) params.set("createdToUtc", localDateBoundary(jobCreatedTo, true));
    params.set("operationalStatus", jobOperationalStatus);
    if (!staffPermissions || staffPermissions.canViewQuotes) { params.set("quoteTotalMin", jobQuoteTotalMin); params.set("quoteTotalMax", jobQuoteTotalMax); }
    if (!staffPermissions || staffPermissions.canViewInvoices) params.set("invoiceStatus", jobInvoiceStatus);
    if (cursor) params.set("cursor", cursor);
    if (!includeTotal) params.set("total", "0");
    return params;
  }, [jobAppointmentId, jobAssignee, jobCreatedFrom, jobCreatedTo, jobCustomer, jobCustomerReference, jobEmail, jobFilter, jobFirstName, jobId, jobInvoiceStatus, jobLastName, jobLocation, jobOperationalStatus, jobPhone, jobPipeline, jobPostcode, jobQuoteTotalMax, jobQuoteTotalMin, jobScheduledFrom, jobScheduledTo, jobService, jobSort, jobStage, jobState, jobStreet, jobSuburb, search, staffPermissions]);

  const jobIndexKey = `${user.uid}:${refreshNonce}:${jobIndexParams(jobPage, jobPageSize)}`;
  const jobIndexText = JSON.stringify([search, jobCustomer, jobCustomerReference, jobEmail, jobPhone, jobSuburb, jobPostcode, jobFirstName, jobLastName, jobStreet, jobId, jobAssignee, jobLocation, jobQuoteTotalMin, jobQuoteTotalMax]);
  const loadJobIndex = useCallback(async (signal: AbortSignal) => {
    const token = await user.getIdToken();
    const cursor = jobCursors.current[jobPage - 1] || "";
    const params = jobIndexParams(jobPage, jobPageSize, cursor, !jobTotalReady.current);
    const response = await fetch(`/api/trade-crm?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal });
    const result = await response.json().catch(() => ({})) as CrmIndexResult;
    if (isMfaRequiredResponse(result)) setMfaRequired(true);
    if (!response.ok || !result.ok) throw new Error(result.error || "The job list could not be loaded.");
    if (signal.aborted) return;
    const items = (result.items || []) as Job[];
    setIndexedJobs(items);
    setJobPagination((current) => {
      const next = { ...current, ...(result.pagination || {}), page: jobPage, pageSize: jobPageSize };
      if (typeof result.pagination?.total === "number") jobTotalReady.current = true;
      if (next.hasNext && next.nextCursor) jobCursors.current[jobPage] = next.nextCursor;
      jobCursors.current.length = Math.max(jobPage, next.hasNext ? jobPage + 1 : jobPage); return next;
    });
  }, [fetch, jobIndexParams, jobPage, jobPageSize, user]);

  const downloadAllFilteredJobs = useCallback(async () => {
    if (jobExporting) return;
    setJobExporting(true);
    setStatus("Preparing the complete filtered Creditex job register export...", "progress");
    try {
      const { DATAFORCE_JOB_CSV_HEADERS, exportDataforceJobCsv } = await import("@/lib/creditex-dataforce-job-csv");
      const token = await user.getIdToken();
      const records: DataforceJobCsvRecord[] = [];
      const seenCursors = new Set<string>();
      const seenJobIds = new Set<string>();
      let page = 1;
      let cursor = "";
      let expectedTotal: number | null = null;

      while (true) {
        const params = jobIndexParams(page, DATAFORCE_JOB_EXPORT_PAGE_SIZE, cursor, page === 1);
        const response = await fetch(`/api/trade-crm?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const result = await response.json().catch(() => ({})) as CrmIndexResult;
        if (isMfaRequiredResponse(result)) setMfaRequired(true);
        if (!response.ok || !result.ok) throw new Error(result.error || "The complete filtered job export could not be loaded.");
        if (!Array.isArray(result.items) || !result.pagination) {
          throw new Error("The complete filtered job export returned an invalid page.");
        }
        if (page === 1) {
          const total = result.pagination.total;
          if (!Number.isInteger(total) || Number(total) < 0) {
            throw new Error("TLink could not confirm the filtered job count. No CSV was created.");
          }
          expectedTotal = Number(total);
          if (expectedTotal > DATAFORCE_JOB_EXPORT_MAX_ROWS) {
            throw new Error(`This export contains ${expectedTotal} jobs. Narrow the filters to ${DATAFORCE_JOB_EXPORT_MAX_ROWS} jobs or fewer.`);
          }
        }

        for (const item of result.items as Job[]) {
          if (!item.id || seenJobIds.has(item.id)) {
            throw new Error("The filtered job export returned a duplicate job. No CSV was created.");
          }
          seenJobIds.add(item.id);
          const record = item.dataforceRecord;
          if (!record || DATAFORCE_JOB_CSV_HEADERS.some((header) => typeof record[header] !== "string")) {
            throw new Error("A filtered job did not match the approved Creditex register columns. No CSV was created.");
          }
          records.push(record);
          if (records.length > DATAFORCE_JOB_EXPORT_MAX_ROWS) {
            throw new Error(`The export exceeded the ${DATAFORCE_JOB_EXPORT_MAX_ROWS} job safety limit. Narrow the filters and try again.`);
          }
        }

        if (!result.pagination.hasNext) break;
        const nextCursor = result.pagination.nextCursor || "";
        if (!nextCursor || seenCursors.has(nextCursor)) {
          throw new Error("The filtered job export could not advance safely. No CSV was created.");
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
        page += 1;
      }

      if (expectedTotal === null || records.length !== expectedTotal) {
        throw new Error("The filtered job list changed during export. No CSV was created. Refresh the list and try again.");
      }
      const csv = exportDataforceJobCsv(records);
      const csvUrl = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const download = document.createElement("a");
      download.href = csvUrl;
      download.download = "tlink-creditex-job-register.csv";
      document.body.appendChild(download);
      download.click();
      download.remove();
      URL.revokeObjectURL(csvUrl);
      setStatus(`${records.length} filtered ${records.length === 1 ? "job" : "jobs"} downloaded in the approved Creditex register order.`, "success");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The complete filtered job export could not be created.", "error");
    } finally {
      setJobExporting(false);
    }
  }, [fetch, jobExporting, jobIndexParams, setStatus, user]);

  const customerIndexParams = useCallback(() => {
    const params = new URLSearchParams({ mode: "index", resource: "customers", search: customerSearch, firstName: customerFirstName,
      lastName: customerLastName, businessName: customerBusinessName, email: customerEmail, street: customerStreet,
      phone: customerPhone, postcode: customerPostcode, suburb: customerSuburb, state: customerState, service: customerService,
      jobId: customerJobId, pipeline: customerPipeline, sort: customerSort, page: String(customerPage), pageSize: String(customerPageSize) });
    if (customerCreatedFrom) params.set("createdFromUtc", localDateBoundary(customerCreatedFrom));
    if (customerCreatedTo) params.set("createdToUtc", localDateBoundary(customerCreatedTo, true));
    return params;
  }, [customerBusinessName, customerCreatedFrom, customerCreatedTo, customerEmail, customerFirstName, customerJobId, customerLastName, customerPage, customerPageSize, customerPhone, customerPipeline, customerPostcode, customerSearch, customerService, customerSort, customerState, customerStreet, customerSuburb]);

  const customerIndexKey = `${user.uid}:${refreshNonce}:${customerIndexParams()}`;
  const customerIndexText = JSON.stringify([customerSearch, customerFirstName, customerLastName, customerBusinessName, customerEmail, customerStreet, customerPhone, customerPostcode, customerSuburb, customerJobId]);
  const loadCustomerIndex = useCallback(async (signal: AbortSignal) => {
    const token = await user.getIdToken();
    const params = customerIndexParams();
    const cursor = customerCursors.current[customerPage - 1] || ""; if (cursor) params.set("cursor", cursor);
    if (customerTotalReady.current) params.set("total", "0");
    const response = await fetch(`/api/trade-crm?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal });
    const result = await response.json().catch(() => ({})) as CrmIndexResult;
    if (isMfaRequiredResponse(result)) setMfaRequired(true);
    if (!response.ok || !result.ok) throw new Error(result.error || "The customer list could not be loaded.");
    if (signal.aborted) return;
    const items = (result.items || []) as Customer[];
    setIndexedCustomers(items);
    setCustomerPagination((current) => {
      const next = { ...current, ...(result.pagination || {}), page: customerPage, pageSize: customerPageSize };
      if (typeof result.pagination?.total === "number") customerTotalReady.current = true;
      if (next.hasNext && next.nextCursor) customerCursors.current[customerPage] = next.nextCursor;
      customerCursors.current.length = Math.max(customerPage, next.hasNext ? customerPage + 1 : customerPage); return next;
    });
  }, [fetch, customerIndexParams, customerPage, customerPageSize, user]);

  const jobMapQuery = useMemo(() => tradeMapQuery("jobs", jobIndexParams(1, 25), refreshNonce), [jobIndexParams, refreshNonce]);
  const customerMapQuery = useMemo(() => tradeMapQuery("customers", customerIndexParams(), refreshNonce), [customerIndexParams, refreshNonce]);

  useEffect(() => {
    jobCursors.current = [""]; jobTotalReady.current = false;
  }, [jobAppointmentId, jobAssignee, jobCreatedFrom, jobCreatedTo, jobCustomer, jobCustomerReference, jobEmail, jobFilter, jobFirstName, jobId, jobInvoiceStatus, jobLastName, jobLocation, jobOperationalStatus, jobPageSize, jobPhone, jobPipeline, jobPostcode, jobQuoteTotalMax, jobQuoteTotalMin, jobScheduledFrom, jobScheduledTo, jobService, jobSort, jobStage, jobState, jobStreet, jobSuburb, search]);
  useEffect(() => {
    customerCursors.current = [""];
  }, [customerBusinessName, customerCreatedFrom, customerCreatedTo, customerEmail, customerFirstName, customerJobId, customerLastName, customerPageSize, customerPhone, customerPipeline, customerPostcode, customerSearch, customerService, customerSort, customerState, customerStreet, customerSuburb]);
  useEffect(() => {
    customerTotalReady.current = false;
  }, [customerBusinessName, customerCreatedFrom, customerCreatedTo, customerEmail, customerFirstName, customerJobId, customerLastName, customerPageSize, customerPhone, customerPipeline, customerPostcode, customerSearch, customerService, customerState, customerStreet, customerSuburb]);

  const usesJobIndex = !mapWorkspace && jobLayout === "list";
  useEffect(() => {
    if (view !== "jobs" || creating === "job" || !jobPreferencesReady || !usesJobIndex || focusedJobId) return;
    let active = true;
    const controller = new AbortController();
    const run = () => {
      if (active) setIndexLoading(true);
      void loadJobIndex(controller.signal).catch((error) => {
        if (!active) return;
        setIndexedJobs([]);
        setStatus(error instanceof Error ? error.message : "The job list could not be loaded.", "error");
      })
        .finally(() => active && setIndexLoading(false));
    };
    const delay = crmIndexRequestDelay(previousJobIndexText.current, jobIndexText);
    previousJobIndexText.current = jobIndexText;
    const timer = delay ? window.setTimeout(run, delay) : 0;
    if (!delay) run();
    return () => { active = false; controller.abort(); if (timer) window.clearTimeout(timer); };
  }, [creating, focusedJobId, jobIndexKey, jobIndexText, jobPreferencesReady, loadJobIndex, refreshNonce, setStatus, usesJobIndex, view]);

  useEffect(() => {
    if (view !== "customers" || creating === "customer" || selectedCustomerId || !customerPreferencesReady || mapWorkspace || customerLayout === "map") return;
    let active = true;
    const controller = new AbortController();
    const run = () => {
      if (active) setIndexLoading(true);
      void loadCustomerIndex(controller.signal).catch((error) => {
        if (!active) return;
        setIndexedCustomers([]);
        setStatus(error instanceof Error ? error.message : "The customer list could not be loaded.", "error");
      })
        .finally(() => active && setIndexLoading(false));
    };
    const delay = crmIndexRequestDelay(previousCustomerIndexText.current, customerIndexText);
    previousCustomerIndexText.current = customerIndexText;
    const timer = delay ? window.setTimeout(run, delay) : 0;
    if (!delay) run();
    return () => { active = false; controller.abort(); if (timer) window.clearTimeout(timer); };
  }, [creating, customerIndexKey, customerIndexText, customerLayout, customerPreferencesReady, loadCustomerIndex, mapWorkspace, refreshNonce, selectedCustomerId, setStatus, view]);

  useEffect(() => {
    if (view === "jobs" && focusedJobId) window.scrollTo({ top: 0, behavior: "instant" });
  }, [focusedJobId, view]);

  useEffect(() => {
    discardPreparedJob();
  }, [discardPreparedJob, indexedJobs, view, refreshNonce]);

  useEffect(() => {
    if (view !== "jobs" || !focusedJobId) return;
    let active = true;
    const controller = new AbortController();
    const opening = takeLinkedJob?.(focusedJobId, user, fetch, controller.signal)
      ?? takePreparedJob(focusedJobId, user, fetch, controller.signal);
    discardPreparedJob();
    void (opening ?? readJob(fetch, user, focusedJobId, controller.signal)).then(async (response) => {
      const result = await response.json().catch(() => ({})) as CrmDetailResult;
      if (!active) return;
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok || result.job?.id !== focusedJobId) throw new Error(result.error || "The job record could not be loaded.");
      if (active) { setSelectedJobDetail(result.job); setSelectedJobCustomer(result.customer || null); setSelectedJobSites(result.sites || []); setFocusedJobRefreshing(false); }
    }).catch((error) => active && !controller.signal.aborted && setStatus(error instanceof Error ? error.message : "The job record could not be loaded.", "error"));
    return () => { active = false; controller.abort(); };
  }, [discardPreparedJob, fetch, focusedJobId, refreshNonce, setStatus, takeLinkedJob, takePreparedJob, user, view]);

  useEffect(() => {
    if (view !== "jobs" || !focusedJobId) return;
    let focusTimer: number | undefined;
    const refreshFocusedJob = (failClosed = false) => {
      if (document.visibilityState !== "visible") return;
      if (failClosed) setFocusedJobRefreshing(true);
      // A browser returning to a tab emits both visibilitychange and focus.
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => setRefreshNonce((value) => value + 1), 50);
    };
    const handleFocus = () => refreshFocusedJob(true);
    const handleVisibilityChange = () => refreshFocusedJob(true);
    const interval = window.setInterval(() => refreshFocusedJob(), 30_000);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(focusTimer);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [focusedJobId, view]);

  useEffect(() => {
    if (view !== "customers" || !selectedCustomerId) return;
    let active = true;
    const controller = new AbortController();
    void user.getIdToken().then((token) => fetch(`/api/trade-crm?mode=detail&resource=customer&id=${encodeURIComponent(selectedCustomerId)}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: controller.signal,
    })).then(async (response) => {
      const result = await response.json().catch(() => ({})) as CrmDetailResult;
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok || result.customer?.id !== selectedCustomerId) throw new Error(result.error || "The customer record could not be loaded.");
      if (active) {
        setSelectedCustomerDetail(result.customer);
        setSelectedCustomerJobs((result.jobs || []).filter(job => job.crmCustomerId === selectedCustomerId));
        setSelectedCustomerSites((result.sites || []).filter(site => site.customerId === selectedCustomerId));
      }
    }).catch((error) => {
      if (!active || controller.signal.aborted) return;
      setSelectedCustomerDetail(null); setSelectedCustomerJobs([]); setSelectedCustomerSites([]);
      setStatus(error instanceof Error ? error.message : "The customer record could not be loaded.", "error");
    });
    return () => { active = false; controller.abort(); };
  }, [fetch, refreshNonce, selectedCustomerId, setStatus, user, view]);


  useEffect(() => {
    if (
      navigationTarget?.kind === "crm-view"
      && allowedViews.some((item) => item === navigationTarget.id)
      && appliedNavigationTargetNonce.current !== navigationTarget.nonce
      && view !== navigationTarget.id
    ) return;
    onViewChange?.(view);
  }, [allowedViews, navigationTarget, onViewChange, view]);

  useEffect(() => {
    if (!navigationTarget || appliedNavigationTargetNonce.current === navigationTarget.nonce) return;
    const frame = window.requestAnimationFrame(() => {
      appliedNavigationTargetNonce.current = navigationTarget.nonce;
      if (navigationTarget.kind === "job") {
        setCreating("");
        setSearch("");
        setJobReturnTarget({ kind: "jobs" });
        setFocusedJobRefreshing(true);
        setFocusedJobId(navigationTarget.id);
        setFocusedJobTab(navigationTarget.jobTab || "summary");
        setJobLayout("list");
        setView("jobs");
        setRefreshNonce((value) => value + 1);
      } else if (navigationTarget.kind === "customer") {
        setCreating("");
        setSelectedCustomerId(navigationTarget.id);
        setView("customers");
      } else if (navigationTarget.kind === "new-job" && canCreateJob) {
        if (navigationTarget.jobTab === "quote" && !canCreateQuote) { setStatus("Creating a quote requires quote management and access to team jobs.", "error"); return; }
        setNewJobSeed(null);
        setFocusedJobId("");
        setView("jobs");
        setCreating(navigationTarget.jobTab === "quote" ? "quote" : "job");
      } else if (navigationTarget.kind === "new-customer" && canCreateCustomer) {
        setView("customers");
        setCreating("customer");
      } else if (navigationTarget.kind === "crm-view" && (
        navigationTarget.id === "jobs" || navigationTarget.id === "customers"
        || navigationTarget.id === "pricebook" || navigationTarget.id === "today"
        || navigationTarget.id === "schedule" || navigationTarget.id === "leads" || navigationTarget.id === "reports"
        || navigationTarget.id === "integrations" || navigationTarget.id === "templates" || navigationTarget.id === "import"
      )) {
        if (!allowedViews.includes(navigationTarget.id)) return;
        if (navigationTarget.id === "schedule") {
          setScheduleWeekStart(
            /^\d{4}-\d{2}-\d{2}$/.test(navigationTarget.query)
              ? navigationTarget.query
              : "",
          );
        }
        setCreating("");
        setFocusedJobId("");
        setJobReturnTarget({ kind: "jobs" });
        setView(navigationTarget.id);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [allowedViews, canCreateCustomer, canCreateJob, canCreateQuote, navigationTarget, teamAccess, setCreating, setJobLayout, setSelectedCustomerId, setView, setStatus]);

  function openFocusedJob(id: string, tab: JobDetailTab = "summary", returnTarget: JobReturnTarget = { kind: "jobs" }) {
    if (indexedJobs.some(job => job.id === id && job.recordStatus === "archived")) { setStatus("This job is in the bin. Choose Actions, then Restore job to open it.", "warning"); return; }
    void mapNavigation.run(() => {
      setCreatingState("");
      setJobReturnTarget(returnTarget);
      setFocusedJobId(id);
      setFocusedJobTab(tab);
      setJobLayoutState((current) => current === "map" ? "map" : "list");
      setViewState("jobs");
    });
  }

  function editInvoicePayment(job: Job) {
    if ((!staffPermissions || staffPermissions.canManageInvoices) && job.sourceType !== "opportunity"
      && job.stage !== "cancelled" && job.invoicedValueCents > 0
      && ["issued", "part_paid", "part_credited", "paid", "overdue"].includes(job.invoiceStatus)) setPaymentJob(job);
    else openFocusedJob(job.id, "invoice");
  }

  function closeFocusedJob() {
    setFocusedJobId("");
    setSelectedJobDetail(null);
    onCloseJobNavigation?.();
    if (jobReturnTarget.kind === "customer") {
      setSelectedCustomerId(jobReturnTarget.customerId);
      setView("customers");
    }
    setJobReturnTarget({ kind: "jobs" });
  }

  async function crmRequest(method: "POST" | "PATCH", body: Record<string, unknown>, busyKey: string, success: string) {
    setBookingTraining([]);
    setBusy(busyKey); setStatus("Saving your private business record...", "progress");
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/trade-crm", {
        method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; code?: string; error?: string; trainingModules?: BookingTrainingModule[]; calendarSync?: AppointmentCalendarSync };
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok) {
        setBookingTraining(result.trainingModules || []);
        if (result.code === "REVISION_CONFLICT" && body.workOrderId === focusedJobId) {
          setFocusedJobRefreshing(true);
          setRefreshNonce((value) => value + 1);
        }
        setStatus(result.error || "TLink could not confirm the change. Refresh the record and check it before trying again.", "error");
        return false;
      }
      const calendarFailed = Number(result.calendarSync?.failed || 0);
      let refreshFailed = false;
      try { await load(); } catch { refreshFailed = true; }
      setRefreshNonce((value) => value + 1);
      const saved = refreshFailed ? `${success} The change was saved but the page could not refresh. Reopen the record to check it.` : success;
      setStatus(calendarFailed
        ? `${saved} Calendar sync needs another try. ${calendarFailed} ${calendarFailed === 1 ? "update was" : "updates were"} not completed.`
        : saved, calendarFailed || refreshFailed ? "warning" : "success", calendarFailed > 0);
      return true;
    } catch { setStatus("TLink could not confirm the change. Check your connection, then refresh the record before trying again.", "error"); return false; }
    finally { setBusy(""); }
  }

  async function bulkRequest(body: Record<string, unknown>, busyKey: string, success: string) {
    setBusy(busyKey); setStatus("Updating the selected records...", "progress");
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/trade-crm", {
        method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok) throw new Error(result.error || "The selected records could not be updated.");
      setSelectedCustomerIds([]); setRefreshNonce((value) => value + 1); setStatus(success, "success");
    } catch (error) { setStatus(error instanceof Error ? error.message : "The selected records could not be updated.", "error"); }
    finally { setBusy(""); }
  }

  const jobGridStyle = indexGridStyle(jobColumns, jobIndexColumns);
  const customerGridStyle = indexGridStyle(customerColumns, customerIndexColumns);
  const customerRecordStyle: CSSProperties = {
    gridTemplateColumns: `30px ${String(customerGridStyle.gridTemplateColumns || "")}`,
    minWidth: Number(customerGridStyle.minWidth || 0) + 40,
  };
  const changeJobRegisterSort = (next: InstallerJobRegisterSort) => { setJobSort(next); setJobPage(1); };
  const changeCustomerRegisterSort = (next: InstallerCustomerRegisterSort) => { setCustomerSort(next); setCustomerPage(1); setSelectedCustomerIds([]); };
  function openVisualSchedule(weekStart?: string) {
    if (onOpenSchedule) { onOpenSchedule(weekStart); return; }
    setScheduleWeekStart(weekStart || "");
    setView("schedule");
  }
  function openJobCustomerEditor(job: Job) {
    if (!job.crmCustomerId || job.customerSource === "platform_private") return;
    setJobActionId("");
    setFocusedJobId("");
    setSelectedJobDetail(null);
    setSelectedCustomerDetail(null);
    setSelectedCustomerId(job.crmCustomerId);
    setView("customers");
  }
  function openJobActions(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, jobId: string) {
    if ("button" in event && event.button !== 2) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const pointer = "clientX" in event && event.clientX > 0;
    const requestedLeft = pointer ? event.clientX : rect.left + 12;
    const requestedTop = pointer ? event.clientY : rect.top + 36;
    setJobActionPosition({
      left: Math.max(8, Math.min(requestedLeft, window.innerWidth - 196)),
      top: Math.max(8, Math.min(requestedTop, window.innerHeight - 285)),
    });
    setJobActionId(jobId);
  }
  function jobActionMenu(job: Job) {
    const open = jobActionId === job.id;
    const archived = job.recordStatus === "archived";
    const lost = job.pipelineStage === "lost";
    const selfMemberId = teamMembers.find((member) => member.isSelf)?.id || "";
    const canOpenScheduleAction = !staffPermissions || staffPermissions.canAssignJobs
      || staffPermissions.scheduleScope === "team" || staffPermissions.crewLead === true || job.assigneeMemberId === selfMemberId
      || job.appointments.some((appointment) => appointment.assigneeMemberId === selfMemberId);
    return <div className={registerStyles.actions} onPointerDown={(event) => event.stopPropagation()}>
      <button type="button" data-job-action-trigger={job.id} className={registerStyles.actionTrigger} aria-label={`Actions for ${job.workNumber}`} aria-haspopup="menu" aria-expanded={open} onClick={(event) => {
        if (open) { setJobActionId(""); return; }
        const rect = event.currentTarget.getBoundingClientRect();
        setJobActionPosition({
          left: Math.max(8, Math.min(rect.right - 180, window.innerWidth - 196)),
          top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 285)),
        });
        setJobActionId(job.id);
      }}>Actions</button>
      {open && typeof document !== "undefined" && createPortal(<div className={registerStyles.actionMenu} style={jobActionPosition} role="menu" aria-label={`Actions for ${job.workNumber}`} onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=\"menuitem\"]")];
        const current = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement));
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
        items[next]?.focus();
      }}>
        {!archived && <button autoFocus role="menuitem" type="button" onClick={() => { setJobActionId(""); openFocusedJob(job.id, "summary"); }}>View details</button>}
        {!archived && !lost && job.stage !== "imported" && (!staffPermissions || (staffPermissions.canManageJobs && staffPermissions.canViewFieldEvidence && staffPermissions.canManageFieldEvidence)) && <button role="menuitem" type="button" onClick={() => { setJobActionId(""); openFocusedJob(job.id, "review"); }}>Review</button>}
        {!archived && !lost && (!staffPermissions || staffPermissions.canManageJobs) && <button role="menuitem" type="button" onClick={() => { setJobActionId(""); openFocusedJob(job.id, "summary"); }}>Edit details</button>}
        {!archived && (!staffPermissions || (staffPermissions.canViewCustomers && staffPermissions.canManageCustomers)) && job.customerSource !== "platform_private" && job.crmCustomerId && <button role="menuitem" type="button" onClick={() => openJobCustomerEditor(job)}>Edit customer</button>}
        {!archived && !lost && job.customerSource !== "platform_private" && job.crmCustomerId && (!staffPermissions || (staffPermissions.canViewCustomers && (staffPermissions.canManageCustomers || staffPermissions.canManageJobs || staffPermissions.canSendQuotes || staffPermissions.canManageInvoices))) && <button role="menuitem" type="button" onClick={() => { setJobActionId(""); setFollowUpJobId(job.id); }}>Follow up</button>}
        {!archived && !lost && job.stage !== "imported" && canOpenScheduleAction && <button role="menuitem" type="button" onClick={() => { setJobActionId(""); openFocusedJob(job.id, "schedule"); }}>Schedule job</button>}
        {!archived && (job.salesOutcome?.canMarkLost || job.salesOutcome?.canReopen) && <button role="menuitem" type="button" onClick={() => { setJobActionId(""); setSalesOutcomeJob(job); }}>{lost ? "Reopen opportunity" : "Mark as lost"}</button>}
        {!staffPermissions && job.sourceType !== "opportunity" && ["trade_owned", "public_lead_released"].includes(job.customerSource) && <button role="menuitem" type="button" disabled={busy.startsWith("bin:")} onClick={() => { setJobActionId(""); if (archived) void changeJobBin(job, true); else { setBinError(""); setBinJob(job); } }}>{archived ? "Restore job" : "Move to bin"}</button>}
      </div>, document.body)}
    </div>;
  }
  function closeJobBin() {
    if (binPendingRef.current) return;
    const jobId = binJob?.id;
    binDialogRef.current?.close();
    setBinJob(null); setBinError("");
    requestAnimationFrame(() => {
      const trigger = [...document.querySelectorAll<HTMLButtonElement>("[data-job-action-trigger]")].find(button => button.dataset.jobActionTrigger === jobId);
      (trigger || crmHeadingRef.current)?.focus({ preventScroll: true });
    });
  }
  async function changeJobBin(job: Job, restore: boolean) {
    if (staffPermissions || binPendingRef.current || (!restore && binJob?.id !== job.id)) return;
    binPendingRef.current = true;
    setBinError("");
    setBusy(`bin:${job.id}`);
    let saved = false;
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/trade-work-orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: restore ? 'restore_crm_job' : 'archive_crm_job', workOrderId: job.id, expectedRevision: job.revision }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || 'The job could not be updated.');
      setIndexedJobs(current => current.filter(item => item.id !== job.id));
      jobCursors.current = [""]; jobTotalReady.current = false;
      setJobPage(1); setRefreshNonce(value => value + 1);
      setStatus(restore ? 'Job restored.' : 'Job moved to the bin. Restore it from the Deleted status filter.', "success");
      saved = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The job could not be updated.';
      if (restore) setStatus(message, "error"); else setBinError(message);
    } finally {
      binPendingRef.current = false; setBusy('');
      if (saved && !restore) closeJobBin();
    }
  }
  function openCustomerActions(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, customerId: string) {
    if ((event.target as HTMLElement).closest("a, input, select, textarea, button:not(.crm-index-open-button)")) return;
    if ("button" in event && event.button !== 2) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const pointer = "clientX" in event && event.clientX > 0;
    const requestedLeft = pointer ? event.clientX : rect.left + 12;
    const requestedTop = pointer ? event.clientY : rect.top + 36;
    setCustomerActionPosition({
      left: Math.max(8, Math.min(requestedLeft, window.innerWidth - 196)),
      top: Math.max(8, Math.min(requestedTop, window.innerHeight - 236)),
    });
    setCustomerActionId(customerId);
  }
  function customerActionMenu(customer: Customer) {
    if (customerActionId !== customer.id || typeof document === "undefined") return null;
    const selected = selectedCustomerIds.includes(customer.id);
    const openCustomer = () => {
      setCustomerActionId("");
      setSelectedCustomerId(customer.id);
    };
    return createPortal(<div className={registerStyles.actionMenu} style={customerActionPosition} role="menu" aria-label={`Actions for ${customer.displayName}`} onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=\"menuitem\"]")];
      const current = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement));
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
      items[next]?.focus();
    }}>
      <button autoFocus role="menuitem" type="button" onClick={openCustomer}>View details</button>
      {canCreateCustomer && <button role="menuitem" type="button" onClick={openCustomer}>Edit details</button>}
      {canCreateJob && <button role="menuitem" type="button" onClick={() => {
        setCustomerActionId("");
        setSelectedCustomerId("");
        setNewJobSeed({ customerId: customer.id });
        setFocusedJobId("");
        setView("jobs");
        setCreating("job");
      }}>New job for customer</button>}
      <button role="menuitem" type="button" onClick={() => {
        setSelectedCustomerIds((current) => selected ? current.filter((id) => id !== customer.id) : [...current, customer.id]);
        setCustomerActionId("");
      }}>{selected ? "Deselect customer" : "Select customer"}</button>
    </div>, document.body);
  }
  function startJobOrQuote(kind: "job" | "quote") {
    setNewJobSeed(null);
    setFocusedJobId("");
    setView("jobs");
    setCreating(kind);
  }

  function clearJobFilters() { setJobFilter("all"); setSearch(""); setJobCustomer(""); setJobService(""); setJobPipeline(""); setJobStage(""); setJobAssignee(""); setJobLocation(""); setJobAppointmentId(""); setJobId(""); setJobScheduledFrom(""); setJobScheduledTo(""); setJobCreatedFrom(""); setJobCreatedTo(""); setJobInvoiceStatus(""); setJobCustomerReference(""); setJobEmail(""); setJobPhone(""); setJobSuburb(""); setJobPostcode(""); setJobFirstName(""); setJobLastName(""); setJobStreet(""); setJobState(""); setJobOperationalStatus(""); setJobQuoteTotalMin(""); setJobQuoteTotalMax(""); setJobPage(1); }
  function openJobsForStage(stage: string, filter = "active") {
    homeJobStage.current = jobPreferencesLoaded.current || staffPermissions ? null : { stage, filter };
    clearJobFilters(); setCreating(""); setFocusedJobId(""); setJobReturnTarget({ kind: "jobs" }); setJobFilter(filter); setJobStage(stage); setJobLayout("list"); setView("jobs");
  }
  function currentListPreferences(viewKey: "installer-jobs" | "installer-customers"): WorkspaceListPreferences {
    return viewKey === "installer-jobs"
      ? { search, customer: jobCustomer, service: jobService, pipeline: jobPipeline, stage: jobStage, assignee: jobAssignee, location: jobLocation,
        appointmentId: jobAppointmentId, jobId, scheduledFrom: jobScheduledFrom, scheduledTo: jobScheduledTo, createdFrom: jobCreatedFrom, createdTo: jobCreatedTo,
        invoiceStatus: jobInvoiceStatus, customerReference: jobCustomerReference, email: jobEmail, phone: jobPhone,
        suburb: jobSuburb, postcode: jobPostcode, firstName: jobFirstName, lastName: jobLastName, street: jobStreet,
        state: jobState, operationalStatus: jobOperationalStatus, quoteTotalMin: jobQuoteTotalMin, quoteTotalMax: jobQuoteTotalMax,
        filter: jobFilter, sort: jobSort, pageSize: jobPageSize, jobColumnOrderVersion: 5, columns: jobColumns }
      : { search: customerSearch, firstName: customerFirstName, lastName: customerLastName, businessName: customerBusinessName,
        email: customerEmail, street: customerStreet, phone: customerPhone, postcode: customerPostcode,
        suburb: customerSuburb, state: customerState, service: customerService, jobId: customerJobId,
        pipeline: customerPipeline, createdFrom: customerCreatedFrom, createdTo: customerCreatedTo, filter: "all", sort: customerSort, pageSize: customerPageSize,
        customerColumnOrderVersion: 1, customerFilterVersion: CUSTOMER_REGISTER_FILTER_VERSION, columns: customerColumns };
  }
  function applyListPreferences(viewKey: "installer-jobs" | "installer-customers", preferences: Partial<WorkspaceListPreferences>) {
    if (viewKey === "installer-jobs") {
      setSearch(preferences.search || ""); setJobCustomer(preferences.customer || ""); setJobService(preferences.service || "");
      setJobPipeline(preferences.pipeline || ""); setJobStage(preferences.stage || ""); setJobAssignee(preferences.assignee || ""); setJobLocation(preferences.location || "");
      setJobAppointmentId(preferences.appointmentId || ""); setJobId(preferences.jobId || "");
      setJobScheduledFrom(preferences.scheduledFrom || ""); setJobScheduledTo(preferences.scheduledTo || "");
      setJobCreatedFrom(preferences.createdFrom || ""); setJobCreatedTo(preferences.createdTo || "");
      setJobInvoiceStatus(preferences.invoiceStatus || ""); setJobCustomerReference(preferences.customerReference || "");
      setJobEmail(preferences.email || ""); setJobPhone(preferences.phone || ""); setJobSuburb(preferences.suburb || ""); setJobPostcode(preferences.postcode || "");
      setJobFirstName(preferences.firstName || ""); setJobLastName(preferences.lastName || ""); setJobStreet(preferences.street || ""); setJobState(preferences.state || "");
      setJobOperationalStatus(normaliseJobOperationalStatus(preferences.operationalStatus)); setJobQuoteTotalMin(preferences.quoteTotalMin || ""); setJobQuoteTotalMax(preferences.quoteTotalMax || "");
      setJobFilter(preferences.filter || "all"); setJobSort(preferences.sort || "updated-desc"); setJobPageSize(Number(preferences.pageSize) || 25);
      setJobColumns(safeJobRegisterColumns(preferences.columns)); setJobPage(1);
      jobCursors.current = [""]; jobTotalReady.current = false;
      return;
    }
    setCustomerSearch(preferences.search || ""); setCustomerFirstName(preferences.firstName || ""); setCustomerLastName(preferences.lastName || "");
    setCustomerBusinessName(preferences.businessName || ""); setCustomerEmail(preferences.email || ""); setCustomerStreet(preferences.street || "");
    setCustomerPhone(preferences.phone || ""); setCustomerPostcode(preferences.postcode || ""); setCustomerSuburb(preferences.suburb || "");
    setCustomerState(preferences.state || ""); setCustomerService(preferences.service || ""); setCustomerJobId(preferences.jobId || "");
    setCustomerCreatedFrom(preferences.createdFrom || ""); setCustomerCreatedTo(preferences.createdTo || "");
    setCustomerPipeline(preferences.pipeline || ""); setCustomerSort(preferences.sort || "name-asc"); setCustomerPageSize(Number(preferences.pageSize) || 25);
    setCustomerColumns(safeCustomerRegisterColumns(preferences.columns)); setCustomerPage(1); setSelectedCustomerIds([]);
    customerCursors.current = [""]; customerTotalReady.current = false;
  }
  async function updateListView(viewKey: "installer-jobs" | "installer-customers", method: "PATCH" | "DELETE") {
    setViewBusy(true);
    try {
      const token = await user.getIdToken();
      const body = currentListPreferences(viewKey);
      const response = await fetch(`/api/trade-list-views?view=${viewKey}`, {
        method, headers: { Authorization: `Bearer ${token}`, ...(method === "PATCH" ? { "Content-Type": "application/json" } : {}) },
        body: method === "PATCH" ? JSON.stringify(body) : undefined,
      });
      const result = await response.json().catch(() => ({}));
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok) throw new Error(result.error || "The default list view could not be saved.");
      const preferences = (result.preferences || {}) as Partial<WorkspaceListPreferences>;
      if (viewKey === "installer-jobs") {
        if (method === "DELETE") applyListPreferences(viewKey, preferences);
        setJobViewSaved(method === "PATCH");
      } else {
        if (method === "DELETE") applyListPreferences(viewKey, preferences);
        setCustomerViewSaved(method === "PATCH");
      }
      setStatus(method === "PATCH" ? "Default list view saved." : "Default list view reset.", "success");
    } catch (error) { setStatus(error instanceof Error ? error.message : "The default list view could not be saved.", "error"); }
    finally { setViewBusy(false); }
  }

  async function saveNamedView(viewKey: "installer-jobs" | "installer-customers", name: string, presetId = "") {
    setViewBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/trade-list-views?view=${viewKey}${presetId ? `&preset=${encodeURIComponent(presetId)}` : ""}`, {
        method: presetId ? "PATCH" : "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name, preferences: currentListPreferences(viewKey) }),
      });
      const result = await response.json().catch(() => ({}));
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok || !result.preset) throw new Error(result.error || "The saved view could not be updated.");
      const preset = result.preset as NamedWorkspaceListView;
      if (viewKey === "installer-jobs") {
        setJobPresets((current) => [preset, ...current.filter((item) => item.id !== preset.id)]); setActiveJobPresetId(preset.id);
      } else {
        setCustomerPresets((current) => [preset, ...current.filter((item) => item.id !== preset.id)]); setActiveCustomerPresetId(preset.id);
      }
      setStatus(presetId ? "Saved view updated." : "Saved view created.", "success");
      return true;
    } catch (error) { setStatus(error instanceof Error ? error.message : "The saved view could not be updated.", "error"); return false; }
    finally { setViewBusy(false); }
  }

  async function deleteNamedView(viewKey: "installer-jobs" | "installer-customers", presetId: string) {
    setViewBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/trade-list-views?view=${viewKey}&preset=${encodeURIComponent(presetId)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      const result = await response.json().catch(() => ({}));
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok) throw new Error(result.error || "The saved view could not be deleted.");
      if (viewKey === "installer-jobs") { setJobPresets((current) => current.filter((item) => item.id !== presetId)); setActiveJobPresetId(""); }
      else { setCustomerPresets((current) => current.filter((item) => item.id !== presetId)); setActiveCustomerPresetId(""); }
      setStatus("Saved view deleted.", "success");
    } catch (error) { setStatus(error instanceof Error ? error.message : "The saved view could not be deleted.", "error"); }
    finally { setViewBusy(false); }
  }

  async function createCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
    const saved = await crmRequest("POST", {
      action: "create_customer", customerType: data.get("customerType"), firstName: data.get("firstName"),
      lastName: data.get("lastName"), businessName: data.get("businessName"), email: data.get("email"),
      phone: data.get("phone"), ...addressFormPayload(data), tags: data.get("tags"),
    }, "create-customer", "Customer added to your private CRM.");
    if (saved) { form.reset(); setCreating(""); setView("customers"); }
  }

  async function createJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
    setBookingTraining([]);
    setBusy("create-job"); setStatus("Creating the customer, service site and job together...", "progress");
    const unconfirmed = "TLink could not confirm the booking. Check your connection, then look in Jobs and Schedule before trying again to avoid a duplicate.";
    try {
      const token = await user.getIdToken();
      const body = Object.fromEntries(data);
      const response = await fetch("/api/trade-crm", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "create_scheduled_job", ...body }) });
      const result = await response.json().catch(() => ({})) as CreateJobResult;
      if (isMfaRequiredResponse(result)) setMfaRequired(true);
      if (!response.ok || !result.ok) {
        setBookingTraining(result.trainingModules || []);
        const matches = result.duplicateCandidates?.map((item) => `${item.displayName} (${item.customerNumber}: ${item.reasons.join(", ")})`).join("; ");
        const reason = result.error || (matches ? "Check the existing customer records." : unconfirmed);
        setStatus(matches ? `${reason} Matches: ${matches}.` : reason, "error");
        return;
      }
      let refreshFailed = false;
      try { await load(); } catch { refreshFailed = true; }
      setRefreshNonce((value) => value + 1);
      const calendarFailed = Number(result.calendarFailed || 0);
      const calendarSynced = Number(result.calendarSynced || 0);
      setBookingTraining(result.trainingModules || []);
      const workPackBlockerMessages = Array.from(new Set(
        (result.workPackBlockers || []).map((item) => item.message).filter(Boolean),
      ));
      const creationResults = [
        `${result.workNumber || "Job"} created and scheduled in TLink.`,
        result.complianceIntentPlanned && !result.workPackReady
          ? `Rebate work is pending. ${workPackBlockerMessages.join(" ") || "Open the saved job and check its rebate requirements."} Keep this booking. Do not create a second job.`
          : "",
        result.rentalInspectionAttached ? `${result.rentalInspectionModuleCount || 1} rental inspection workflow ${(result.rentalInspectionModuleCount || 1) === 1 ? "module was" : "modules were"} attached.` : "",
        result.veuElectricalAssessmentAttached ? "Insulation electrical safety assessment attached." : "",
        result.activityForms?.length ? `${result.activityForms.length} Creditex field form${result.activityForms.length === 1 ? " was" : "s were"} attached.` : "",
        ...(result.activityFormBlockers || []).map(item => item.message),
        result.attachedFormCount ? `${result.attachedFormCount} job form${result.attachedFormCount === 1 ? " was" : "s were"} attached.` : "",
        refreshFailed ? "The job is saved. The latest workspace details could not be refreshed. Reopen the saved job to check its forms." : "",
        result.complianceIntentPlanned && result.workPackReady
          ? "The governed activity form was attached to its draft compliance case and is ready for the assigned technician. No certificate was created."
          : "",
        calendarSynced ? `${calendarSynced} connected calendar ${calendarSynced === 1 ? "item" : "items"} updated.` : "",
        calendarFailed ? `Calendar sync needs another try. ${calendarFailed} ${calendarFailed === 1 ? "update was" : "updates were"} not completed.` : "",
        result.customerDocuments?.requested ? result.customerDocuments.message : "",
      ].filter(Boolean).join(" ");
      const needsAttention = refreshFailed || calendarFailed > 0 || Boolean(result.activityFormBlockers?.length) || (result.complianceIntentPlanned && !result.workPackReady)
        || (result.customerDocuments?.requested && ["failed", "unavailable"].includes(result.customerDocuments.status));
      setStatus(creationResults, needsAttention ? "warning" : "success", calendarFailed > 0);
      form.reset(); setNewJobSeed(null); setCreating(""); setView("jobs");
      if (result.id && navigationTarget?.kind === "new-job" && navigationTarget.jobTab === "quote") openFocusedJob(result.id, "quote");
    } catch { setStatus(unconfirmed, "error"); }
    finally { setBusy(""); }
  }

  async function createTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
    const saved = await crmRequest("POST", {
      action: "create_template", name: data.get("name"), title: data.get("title"),
      serviceCategory: data.get("serviceCategory"), priority: data.get("priority"),
      description: data.get("description"), taskTitles: data.get("taskTitles"),
    }, "create-template", "Reusable job template saved.");
    if (saved) form.reset();
  }

  const viewingJob = view === "jobs" && !creating && Boolean(focusedJobId);
  const openingJob = viewingJob && !selectedJobDetail && notice?.kind !== "error"
    ? indexedJobs.find(item => item.id === focusedJobId && item.recordStatus !== "archived") : undefined;
  return <section id="business-hub" className="installer-crm" aria-label={view === "today" ? "Home dashboard" : undefined} aria-labelledby={view === "today" ? undefined : "installer-crm-title"}>
    {salesOutcomeJob && <TradeJobSalesOutcomeDialog user={user} job={salesOutcomeJob} onClose={() => setSalesOutcomeJob(null)} onSaved={(reopened) => {
      setSalesOutcomeJob(null); setSelectedJobDetail(null); setIndexedJobs([]);
      jobCursors.current = [""]; jobTotalReady.current = false;
      openJobsForStage("", reopened ? "all" : jobFilter === "lost" ? "lost" : "all");
      setRefreshNonce(value => value + 1);
      setStatus(reopened ? "Opportunity reopened. Review the quote before sending a fresh customer link." : "Marked as lost. Its records are kept in Lost archive and queued follow-ups have stopped.", "success");
    }} />}
    {binJob && <dialog ref={binDialogRef} className={registerStyles.paymentDialog} aria-labelledby={binDialogTitleId} aria-describedby={binDialogDescriptionId} onCancel={event => { event.preventDefault(); closeJobBin(); }} onKeyDown={event => event.stopPropagation()}>
      <form aria-busy={busy === `bin:${binJob.id}`} onSubmit={event => { event.preventDefault(); void changeJobBin(binJob, false); }}>
        <header><div><small>{binJob.workNumber}</small><h3 id={binDialogTitleId}>Move job to the bin?</h3></div></header>
        <p><strong>{binJob.title}</strong></p>
        <p id={binDialogDescriptionId}>Its customer, original import and history will be kept. You can restore this job from the Deleted status filter.</p>
        {binError && <p role="alert">{binError}</p>}
        <footer><button ref={binCancelRef} type="button" disabled={busy === `bin:${binJob.id}`} onClick={closeJobBin}>Cancel</button><button type="submit" disabled={busy === `bin:${binJob.id}`}>{busy === `bin:${binJob.id}` ? "Moving..." : "Move to bin"}</button></footer>
      </form>
    </dialog>}
    {followUpJobId && <TradeFollowUpDialog user={user} workOrderId={followUpJobId} onClose={() => { const id=followUpJobId; setFollowUpJobId(""); requestAnimationFrame(() => { [...document.querySelectorAll<HTMLButtonElement>("[data-job-action-trigger]")].find(button => button.dataset.jobActionTrigger === id)?.focus(); }); }} />}
    {viewingJob ? <h2 className="crm-job-accessible-title" id="installer-crm-title" ref={crmHeadingRef} tabIndex={-1}>Job details</h2> : view !== "today" && <header className="crm-hero">
      <div><h2 id="installer-crm-title" ref={crmHeadingRef} tabIndex={-1}>{mapWorkspace ? "Jobs & customer map" : view === "jobs" ? "Jobs" : view === "customers" ? "Customers" : view === "schedule" ? "Schedule" : view === "templates" ? "Templates" : view === "integrations" ? "Integrations" : view === "import" ? "Import data" : "Business workspace"}</h2></div>
      {!mapWorkspace && view !== "import" && view !== "integrations" && (canCreateJob || canCreateCustomer) && <div className="crm-primary-actions"><AccessibleMenu className="crm-quick-create" label="New">{(close) => <>{canCreateQuote && <button role="menuitem" type="button" onClick={() => { startJobOrQuote("quote"); close(); }}>Quote</button>}{canCreateJob && <button role="menuitem" type="button" onClick={() => { startJobOrQuote("job"); close(); }}>Job</button>}{canCreateCustomer && allowedViews.includes("customers") && <button role="menuitem" type="button" onClick={() => { setView("customers"); setCreating("customer"); close(); }}>Customer</button>}</>}</AccessibleMenu></div>}
    </header>}
    {view !== "today" && !viewingJob && !hideNavigation && <nav className="crm-nav" aria-label={mapWorkspace ? "Map records" : "Installer CRM"}>
      {allowedViews.filter((item) => mapWorkspace ? item === "jobs" || item === "customers" : !onOpenFinance || (item !== "pricebook" && item !== "reports")).map((item) => <button key={item} type="button" className={view === item ? "active" : ""} aria-current={view === item ? "page" : undefined} onClick={() => void mapNavigation.run(() => {
        if (mapWorkspace) { setFocusedJobId(""); setSelectedCustomerIdState(""); setSelectedCustomerDetail(null); }
        if (item === "schedule") { openVisualSchedule(); return; }
        if (item === "pricebook") setPriceBookView("items");
        if (item === "jobs") { setFocusedJobId(""); setJobReturnTarget({ kind: "jobs" }); }
        if (item === "customers") { setSelectedCustomerIdState(""); setSelectedCustomerDetail(null); }
        setCreatingState(""); setViewState(item);
      })}>{item === "today" ? "Home dashboard" : item === "pricebook" ? "Price book" : item === "import" ? "Import data" : item[0].toUpperCase() + item.slice(1)}</button>)}
    </nav>}
    {!mapWorkspace && !viewingJob && view !== "today" && <div className="crm-privacy-line"><strong>Clear privacy boundary</strong><span><b>Australian Energy Assessments protected:</b> reference and region only</span><span><b>Your customer:</b> contacts your business already owns</span></div>}

    {mapWorkspace && (view === "jobs" || view === "customers") && !creating && (view === "jobs" ? !focusedJobId : !selectedCustomerId) && <div className="crm-view">
      <div className={mapWorkspaceStyles.toolbar}>
        <label><span>{view === "jobs" ? "Find a job" : "Find a customer"}</span><input type="search" value={view === "jobs" ? search : customerSearch} placeholder="Search name, address or reference" onChange={(event) => {
          if (view === "jobs") { setSearch(event.target.value); setJobPage(1); }
          else { setCustomerSearch(event.target.value); setCustomerPage(1); }
        }} /></label>
        {view === "jobs" && <label><span>Status</span><select value={jobOperationalStatus} onChange={(event) => { setJobOperationalStatus(event.target.value); setJobPage(1); }}><option value="">All statuses</option>{jobStatusFilters.filter(value => !staffPermissions || value !== "deleted").map((value) => <option key={value} value={value}>{lifecycleLabel(value)}</option>)}</select></label>}
      </div>
      {view === "jobs" && <div className={mapWorkspaceStyles.dates} role="group" aria-label="Scheduled date range">
        <label><span>Scheduled from</span><input type="date" data-date-range-group="map-job-scheduled" data-date-range-role="start" value={jobScheduledFrom} onChange={(event) => {
          setJobScheduledFrom(event.target.value);
          setJobPage(1);
        }} /></label>
        <label><span>To</span><input type="date" data-date-range-group="map-job-scheduled" data-date-range-role="end" value={jobScheduledTo} onChange={(event) => {
          setJobScheduledTo(event.target.value);
          setJobPage(1);
        }} /></label>
        <div className={mapWorkspaceStyles.dateActions}>
          <button type="button" onClick={() => { const range = defaultTradeMapDateRange(); setJobScheduledFrom(range.from); setJobScheduledTo(range.to); setJobPage(1); }}>Reset dates</button>
          <button type="button" onClick={() => { setJobScheduledFrom(""); setJobScheduledTo(""); setJobPage(1); }}>All dates</button>
        </div>
      </div>}
      {(view === "jobs" || customerPreferencesReady) && <TradeRecordMap onRegisterMapSave={registerMapSave} quoteAccess={mapQuoteAccess} key={`${user.uid}:${view}`} user={user} query={view === "jobs" ? jobMapQuery : customerMapQuery} onOpenRecord={(record) => {
        if (record.kind === "job") openFocusedJob(record.id);
        else setSelectedCustomerId(record.id);
      }} />}
    </div>}

    {view === "today" && <TradeHomeDashboard user={user} staffPermissions={staffPermissions} refreshKey={refreshNonce}
      onOpenJob={openFocusedJob} onOpenSchedule={openVisualSchedule}
      onOpenJobCosts={!staffPermissions ? (id) => openFocusedJob(id, "field") : undefined}
      onOpenJobInvoice={(!staffPermissions || staffPermissions.canViewInvoices) ? (id) => openFocusedJob(id, "invoice") : undefined}
      onOpenJobs={(filter) => openJobsForStage(filter === "blocked" ? "blocked" : "", filter === "awaiting_schedule" ? "awaiting_schedule" : "active")}
      onNewJob={canCreateJob ? () => startJobOrQuote("job") : undefined}
      onNewQuote={canCreateQuote ? () => startJobOrQuote("quote") : undefined}
      onImport={!staffPermissions && allowedViews.includes("import") ? () => setView("import") : undefined}
      onOpenInvoices={(!staffPermissions || staffPermissions.canViewInvoices) ? onOpenInvoices : undefined}
      onOpenReports={(!staffPermissions || staffPermissions.canRunReports) ? () => { if (onOpenFinance) onOpenFinance("reports"); else setView("reports"); } : undefined}
    />}
    {view === "jobs" && creating === "quote" && canCreateQuote && <div className="crm-view crm-create-screen">
      <div className="crm-page-heading"><div><h3 ref={newJobHeadingRef} tabIndex={-1}>New quote</h3></div><button type="button" className="crm-back-button" disabled={quickQuoteBusy} onClick={() => setCreating("")}>Back to all jobs</button></div>
      <section className="crm-create-card"><TradeQuickQuoteForm user={user} canCreateCustomer={canCreateCustomer} onBusyChange={setQuickQuoteBusy} onCreated={id => { setCreating(""); setRefreshNonce(value => value + 1); openFocusedJob(id, "quote"); }} /></section>
    </div>}
    {view === "jobs" && creating === "job" && <div className="crm-view crm-create-screen">
      <div className="crm-page-heading"><div><h3 ref={newJobHeadingRef} tabIndex={-1}>Create job</h3></div><button type="button" className="crm-back-button" onClick={() => setCreating("")}>Back to all jobs</button></div>
      <section className="crm-create-card"><TradeNewJobForm key={newJobSeed?.sourceEnquiryId || "blank-job"} user={user} templates={templates} teamMembers={teamMembers} allowCustomerSearch={canSearchCustomerDirectory} canAssignJobs={!staffPermissions || staffPermissions.canAssignJobs} canManageFieldEvidence={!staffPermissions || staffPermissions.canViewFieldEvidence && staffPermissions.canManageFieldEvidence} assignmentScope={staffPermissions?.jobScope || "team"} busy={busy === "create-job"} initial={newJobSeed || undefined} onSubmit={createJob} /></section>
    </div>}

    {view === "jobs" && creating !== "job" && creating !== "quote" && focusedJobId && <div className="crm-view crm-job-workspace">
      {selectedJobDetail?.id === focusedJobId ? <JobDetail key={`${selectedJobDetail.id}:${focusedJobTab}`} jobMenu={jobMenu} backButton={<button type="button" className="crm-back-button" onClick={closeFocusedJob}>{jobReturnTarget.kind === "customer" ? `Back to ${jobReturnTarget.customerName}` : mapWorkspace ? "Back to map" : jobFilter === "lost" ? "Back to Lost archive" : "Back to all jobs"}</button>} job={selectedJobDetail} customer={selectedJobCustomer || undefined} sites={selectedJobSites} user={user} busy={busy} refreshing={focusedJobRefreshing} teamMembers={teamMembers} permissions={staffPermissions} initialTab={focusedJobTab} onSalesOutcome={setSalesOutcomeJob} onEditPayment={() => editInvoicePayment(selectedJobDetail)} onCrm={crmRequest} onWorkOrder={crmRequest} onOpenJob={(workOrderId) => openFocusedJob(workOrderId, "schedule")} onOpenPriceBook={() => openPriceBook()} onOpenCustomer={(customerId) => { setFocusedJobId(""); setSelectedJobDetail(null); setSelectedCustomerId(customerId); setView("customers"); }} onOpenIntegrations={() => setView("integrations")} onReload={async () => { setFocusedJobRefreshing(true); setRefreshNonce((value) => value + 1); }} /> : <div className="crm-empty">{notice?.kind === "error" ? <><button type="button" onClick={() => { dismissStatus(); setRefreshNonce(value => value + 1); }}>Try again</button><button type="button" onClick={closeFocusedJob}>Back</button></> : <>
        {openingJob && <header className="crm-opening-job">
          <div><small>{openingJob.workNumber}</small><h3>{openingJob.title}</h3>
            {openingJob.siteArea && <p>{openingJob.siteArea}</p>}
            <p>{[openingJob.pipelineStage === "lost" ? "Lost" : lifecycleLabel(openingJob.jobRegister.operationalStatus),
              openingJob.jobRegister.scheduleDate && dateLabel(openingJob.jobRegister.scheduleDate, openingJob.jobRegister.scheduleDate.includes("T")),
              openingJob.jobRegister.assignedWorker].filter(Boolean).join(" · ")}</p>
          </div>
          <button type="button" onClick={closeFocusedJob}>Back to jobs</button>
        </header>}
        <strong role="status">{openingJob ? "Loading details..." : "Opening job..."}</strong>
      </>}</div>}
    </div>}

    {!mapWorkspace && view === "jobs" && creating !== "job" && creating !== "quote" && !focusedJobId && <div className="crm-view">
      <div className="crm-page-heading"><div>{jobFilter === "lost" ? <h3>Lost archive</h3> : jobFilter === "awaiting_schedule" ? <h3>Awaiting scheduling</h3> : null}</div><button type="button" className="crm-back-button" onClick={() => openJobsForStage("", jobFilter === "lost" || jobFilter === "awaiting_schedule" ? "all" : "lost")}>{jobFilter === "lost" || jobFilter === "awaiting_schedule" ? "Back to current jobs" : "Lost archive"}</button></div>
      <div className={`${registerStyles.toolbar} crm-job-toolbar`}>
        {canSearchCustomerFields && <label><span>Find a job</span><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setJobPage(1); }} placeholder="Name, number, email, address or job ID" /></label>}
        {canSearchCustomerFields && <label><span>Last name</span><input value={jobLastName} onChange={(event) => { setJobLastName(event.target.value); setJobPage(1); }} placeholder="Filter surname" /></label>}
        <label><span>Status</span><select value={jobOperationalStatus} onChange={(event) => { setJobOperationalStatus(event.target.value); setJobPage(1); }}><option value="">All statuses</option>{jobStatusFilters.filter(value => !staffPermissions || value !== "deleted").map((value) => <option key={value} value={value}>{lifecycleLabel(value)}</option>)}</select></label>
        <label><span>Assigned worker</span><input value={jobAssignee} onChange={(event) => { setJobAssignee(event.target.value); setJobPage(1); }} placeholder="Any worker" /></label>
        {jobFilter !== "lost" && jobFilter !== "awaiting_schedule" && <div className="crm-layout-toggle" role="group" aria-label="Job layout"><button type="button" className={jobLayout === "list" ? "active" : ""} aria-pressed={jobLayout === "list"} onClick={() => setJobLayout("list")}>Register</button><button type="button" className={jobLayout === "map" ? "active" : ""} aria-pressed={jobLayout === "map"} onClick={() => { setJobActionId(""); setJobLayout("map"); }}>Map</button></div>}
      </div>
      <details className="crm-granular-filters"><summary>Detailed job filters</summary><div>
        {canSearchCustomerFields && <label><span>First name</span><input value={jobFirstName} onChange={(event) => { setJobFirstName(event.target.value); setJobPage(1); }} /></label>}
        <label><span>Activity</span><select value={jobService} onChange={(event) => { setJobService(event.target.value); setJobPage(1); }}><option value="">All activities</option>{serviceOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {canSearchCustomerFields && <label><span>Street address</span><input value={jobStreet} onChange={(event) => { setJobStreet(event.target.value); setJobPage(1); }} /></label>}
        <label><span>Job ID</span><input value={jobId} onChange={(event) => { setJobId(event.target.value); setJobPage(1); }} placeholder="TLink job reference" /></label>
        <label><span>Scheduled from</span><input type="date" value={jobScheduledFrom} data-date-range-group="installer-job-scheduled" data-date-range-role="start" onChange={(event) => { setJobScheduledFrom(event.target.value); setJobPage(1); }} /></label>
        <label><span>Scheduled to</span><input type="date" value={jobScheduledTo} data-date-range-group="installer-job-scheduled" data-date-range-role="end" onChange={(event) => { setJobScheduledTo(event.target.value); setJobPage(1); }} /></label>
        <label><span>Created from</span><input type="date" value={jobCreatedFrom} data-date-range-group="installer-job-created" data-date-range-role="start" onChange={(event) => { setJobCreatedFrom(event.target.value); setJobPage(1); }} /></label>
        <label><span>Created to</span><input type="date" value={jobCreatedTo} data-date-range-group="installer-job-created" data-date-range-role="end" onChange={(event) => { setJobCreatedTo(event.target.value); setJobPage(1); }} /></label>
        {canSearchCustomerFields && <><label><span>Email</span><input type="email" value={jobEmail} onChange={(event) => { setJobEmail(event.target.value); setJobPage(1); }} /></label><label><span>Contact number</span><input type="tel" inputMode="tel" value={jobPhone} onChange={(event) => { setJobPhone(event.target.value.replace(/[^\d+()\s-]/g, "")); setJobPage(1); }} /></label><label><span>Suburb</span><input value={jobSuburb} onChange={(event) => { setJobSuburb(event.target.value); setJobPage(1); }} /></label><label><span>Postcode</span><input inputMode="numeric" value={jobPostcode} onChange={(event) => { setJobPostcode(event.target.value.replace(/\D/g, "").slice(0, 4)); setJobPage(1); }} /></label><label><span>State</span><select value={jobState} onChange={(event) => { setJobState(event.target.value); setJobPage(1); }}><option value="">All states</option>{["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"].map((value) => <option key={value}>{value}</option>)}</select></label></>}
        {(!staffPermissions || staffPermissions.canViewQuotes) && <><label><span>Quote total ex GST from</span><input type="number" min="0" step="0.01" value={jobQuoteTotalMin} onChange={(event) => { setJobQuoteTotalMin(event.target.value); setJobPage(1); }} /></label><label><span>Quote total ex GST to</span><input type="number" min="0" step="0.01" value={jobQuoteTotalMax} onChange={(event) => { setJobQuoteTotalMax(event.target.value); setJobPage(1); }} /></label></>}
        <button type="button" onClick={clearJobFilters}>Clear filters</button>
      </div></details>
      {jobFilter === "active" && <div className="crm-filter-notice"><span>Showing open jobs</span><button type="button" onClick={() => setJobFilter("all")}>Show all jobs</button></div>}
      <div className="crm-index-view-tools">{!staffPermissions && <WorkspaceSavedViews presets={jobPresets} activeId={activeJobPresetId} busy={viewBusy}
        onApply={(preset) => { applyListPreferences("installer-jobs", preset.preferences); setActiveJobPresetId(preset.id); setStatus(`${preset.name} view applied.`, "success"); }}
        onClear={() => setActiveJobPresetId("")}
        onCreate={(name) => saveNamedView("installer-jobs", name)} onRename={(id, name) => saveNamedView("installer-jobs", name, id)} onDelete={(id) => deleteNamedView("installer-jobs", id)} />}
        {jobLayout === "list" && <WorkspaceTableTools columns={jobIndexColumns} visibleKeys={[...jobColumns]} onVisibleKeys={(keys) => { setJobColumns(safeJobRegisterColumns(keys)); setActiveJobPresetId(""); }} noun="jobs"
          exportDisabled={!jobPagination.total || indexLoading} exportBusy={jobExporting}
          exportLabel="Download all filtered jobs CSV" exportBusyLabel="Downloading all filtered jobs CSV..."
          onExport={() => void downloadAllFilteredJobs()} />}</div>
      {jobLayout === "list" && <WorkspaceListControls page={jobPagination.page} pageCount={jobPagination.pageCount} pageSize={jobPagination.pageSize} total={jobPagination.total} hasNext={jobPagination.hasNext} saved={jobViewSaved} busy={viewBusy || indexLoading}
        onPage={(page) => setJobPage(page)} onPageSize={(size) => { setJobPageSize(size); setJobPage(1); }} onSave={() => void updateListView("installer-jobs", "PATCH")} onReset={() => void updateListView("installer-jobs", "DELETE")} showViewActions={!staffPermissions} />}
      {jobLayout === "map" ? <div><TradeRecordMap onRegisterMapSave={registerMapSave} key={user.uid} quoteAccess={mapQuoteAccess} user={user} query={jobMapQuery} onOpenRecord={(record) => openFocusedJob(record.id)} /></div> : <div className="crm-jobs-layout">
        <JobRegisterScroll><div className="crm-record-columns crm-dynamic-columns" style={jobGridStyle} role="row">{jobColumns.map((key) => { const column = jobIndexColumns.find((item) => item.key === key); return column ? <SortableIndexHeading key={key} column={column} current={jobSort} onSort={changeJobRegisterSort} /> : null; })}</div>{indexedJobs.length ? indexedJobs.map((job) => <article key={job.id} tabIndex={0} role="row" className={`${registerStyles.row} crm-row-open crm-record-data-row crm-index-row`} style={jobGridStyle} onContextMenu={(event) => openJobActions(event, job.id)} onKeyDown={(event) => { if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") openJobActions(event, job.id); else if (event.key === "Enter") openFocusedJob(job.id); }} onDoubleClick={(event) => { if ((event.target as HTMLElement).closest("a, button, input, select, textarea")) return; openFocusedJob(job.id); }}>{jobColumns.map((key) => <span className="crm-index-cell" role="cell" key={key}>{jobIndexCell(job, key, (tab) => openFocusedJob(job.id, tab), () => editInvoicePayment(job), jobActionMenu(job), user, prepareJob, staffPermissions)}</span>)}</article>) : <div className="crm-empty"><strong>{indexLoading ? "Loading jobs..." : "No matching jobs"}</strong>{!indexLoading && <span>Try another search or filter.</span>}</div>}</JobRegisterScroll>
      </div>}
    </div>}

    {paymentJob && <TradeInvoicePaymentDialog user={user} job={paymentJob} onClose={() => setPaymentJob(null)} onSaved={() => { setPaymentJob(null); setRefreshNonce(value => value + 1); }} />}
    {view === "schedule" && <div className="crm-view crm-dispatch-view"><TradeScheduleWorkspace user={user} permissions={staffPermissions} initialWeekStart={scheduleWeekStart} onOpenJob={(id) => openFocusedJob(id)} onOpenQuote={(!staffPermissions || staffPermissions.canViewQuotes) ? (id) => openFocusedJob(id, "quote") : undefined} /></div>}

    {view === "customers" && creating === "customer" && <div className="crm-view crm-create-screen">
      <div className="crm-page-heading"><div><h3>New direct customer</h3><p>Contact details and the full service address remain private to your installer workspace.</p></div><button type="button" className="crm-back-button" onClick={() => setCreating("")}>Back to all customers</button></div>
      <section className="crm-create-card"><div className="crm-create-guidance"><strong>Privacy check</strong><p>Do not copy a person from an Australian Energy Assessments protected lead into this list. Australian Energy Assessments jobs remain redacted automatically.</p></div><CustomerForm user={user} busy={busy} onSubmit={createCustomer} /></section>
    </div>}

    {view === "customers" && creating !== "customer" && selectedCustomerId && <div className="crm-view crm-customer-focus">
      <div className="crm-page-heading"><div><h3>{selectedCustomerDetail?.id === selectedCustomerId ? selectedCustomerDetail.displayName : "Opening customer"}</h3></div><button type="button" className="crm-back-button" onClick={() => { setSelectedCustomerId(""); setSelectedCustomerDetail(null); }}>{mapWorkspace ? "Back to map" : "Back to all customers"}</button></div>
      {selectedCustomerDetail?.id === selectedCustomerId ? <>
        <CustomerQa key={selectedCustomerDetail.id} customerId={selectedCustomerDetail.id} jobs={selectedCustomerJobs}
          target={navigationTarget?.kind === "customer" && navigationTarget.id === selectedCustomerId && navigationTarget.customerSection === "qa" ? navigationTarget : undefined} />
        <CustomerDetail key={`${selectedCustomerDetail.id}:${refreshNonce}`} user={user} customer={selectedCustomerDetail} sites={selectedCustomerSites} jobs={selectedCustomerJobs} busy={busy} readOnly={Boolean(staffPermissions && !staffPermissions.canManageCustomers)} canUseSms={!staffPermissions} onOpenIntegrations={() => setView("integrations")} onSave={crmRequest} onOpenJob={(id) => openFocusedJob(id, "summary", { kind: "customer", customerId: selectedCustomerDetail.id, customerName: selectedCustomerDetail.displayName })} />
      </> : <div className="crm-empty"><strong>Loading customer...</strong><span>The private customer record will open here.</span></div>}
    </div>}

    {!mapWorkspace && view === "customers" && creating !== "customer" && !selectedCustomerId && <div className="crm-view">
      <p className="crm-form-note">Australian Energy Assessments protected households never appear here.</p>
      <div className="crm-customer-toolbar crm-customer-register-toolbar">
        <label><span>Created from</span><input type="date" value={customerCreatedFrom} data-date-range-group="installer-customer-created" data-date-range-role="start" onChange={(event) => { setCustomerCreatedFrom(event.target.value); setCustomerPage(1); setSelectedCustomerIds([]); }} /></label>
        <label><span>Created to</span><input type="date" value={customerCreatedTo} data-date-range-group="installer-customer-created" data-date-range-role="end" onChange={(event) => { setCustomerCreatedTo(event.target.value); setCustomerPage(1); setSelectedCustomerIds([]); }} /></label>
        <label><span>Find a customer</span><input type="search" value={customerSearch} onChange={(event) => { setCustomerSearch(event.target.value); setCustomerPage(1); setSelectedCustomerIds([]); }} placeholder="Name, email, phone, suburb or reference" aria-label="Search customers" /></label>
        <label><span>Last name</span><input value={customerLastName} onChange={(event) => { setCustomerLastName(event.target.value); setCustomerPage(1); setSelectedCustomerIds([]); }} placeholder="Filter surname" /></label>
        <button type="button" className="crm-back-button" onClick={() => {
          const range = defaultCustomerCreatedRange();
          const showAll = Boolean(customerCreatedFrom || customerCreatedTo);
          setCustomerCreatedFrom(showAll ? "" : range.from); setCustomerCreatedTo(showAll ? "" : range.to);
          setCustomerPage(1); setSelectedCustomerIds([]);
        }}>{customerCreatedFrom || customerCreatedTo ? "All" : "12 months"}</button>
        <div className="crm-layout-toggle" role="group" aria-label="Customer layout"><button type="button" className={customerLayout === "list" ? "active" : ""} aria-pressed={customerLayout === "list"} onClick={() => setCustomerLayout("list")}>List</button><button type="button" className={customerLayout === "map" ? "active" : ""} aria-pressed={customerLayout === "map"} onClick={() => { setSelectedCustomerIds([]); setCustomerActionId(""); setCustomerLayout("map"); }}>Map</button></div>
      </div>
      <details className="crm-granular-filters"><summary>Detailed customer filters</summary><div>
        <label><span>First name</span><input value={customerFirstName} onChange={(event) => { setCustomerFirstName(event.target.value); setCustomerPage(1); }} placeholder="First name" /></label>
        <label><span>Business</span><input value={customerBusinessName} onChange={(event) => { setCustomerBusinessName(event.target.value); setCustomerPage(1); }} placeholder="Business name" /></label>
        <label><span>Email</span><input type="email" value={customerEmail} onChange={(event) => { setCustomerEmail(event.target.value); setCustomerPage(1); }} placeholder="Email address" /></label>
        <label><span>Street address</span><input value={customerStreet} onChange={(event) => { setCustomerStreet(event.target.value); setCustomerPage(1); }} placeholder="Street or unit" /></label>
        <label><span>Contact number</span><input type="tel" value={customerPhone} onChange={(event) => { setCustomerPhone(event.target.value); setCustomerPage(1); }} placeholder="Phone number" /></label>
        <label><span>Postcode</span><input inputMode="numeric" value={customerPostcode} onChange={(event) => { setCustomerPostcode(event.target.value); setCustomerPage(1); }} placeholder="Postcode" /></label>
        <label><span>Suburb</span><input value={customerSuburb} onChange={(event) => { setCustomerSuburb(event.target.value); setCustomerPage(1); }} placeholder="Suburb" /></label>
        <label><span>State</span><select value={customerState} onChange={(event) => { setCustomerState(event.target.value); setCustomerPage(1); }}><option value="">All states</option>{["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"].map((state) => <option key={state}>{state}</option>)}</select></label>
        <label><span>Activity</span><select value={customerService} onChange={(event) => { setCustomerService(event.target.value); setCustomerPage(1); }}><option value="">All activities</option>{serviceOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label><span>Job reference</span><input value={customerJobId} onChange={(event) => { setCustomerJobId(event.target.value); setCustomerPage(1); }} placeholder="TLink reference" /></label>
        <label><span>Completion status</span><select value={customerPipeline} onChange={(event) => { setCustomerPipeline(event.target.value); setCustomerPage(1); }}><option value="">All statuses</option>{Object.entries(pipelineLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <button type="button" onClick={() => { setCustomerSearch(""); setCustomerFirstName(""); setCustomerLastName(""); setCustomerBusinessName(""); setCustomerEmail(""); setCustomerStreet(""); setCustomerPhone(""); setCustomerPostcode(""); setCustomerSuburb(""); setCustomerState(""); setCustomerService(""); setCustomerJobId(""); setCustomerPipeline(""); setCustomerPage(1); setSelectedCustomerIds([]); }}>Clear detailed filters</button>
      </div></details>
      <div className="crm-index-view-tools">{!staffPermissions && <WorkspaceSavedViews presets={customerPresets} activeId={activeCustomerPresetId} busy={viewBusy}
        onApply={(preset) => { applyListPreferences("installer-customers", preset.preferences); setActiveCustomerPresetId(preset.id); setStatus(`${preset.name} view applied.`, "success"); }}
        onClear={() => setActiveCustomerPresetId("")}
        onCreate={(name) => saveNamedView("installer-customers", name)} onRename={(id, name) => saveNamedView("installer-customers", name, id)} onDelete={(id) => deleteNamedView("installer-customers", id)} />}
        {customerLayout === "list" && <WorkspaceTableTools columns={customerIndexColumns} visibleKeys={customerColumns} onVisibleKeys={(keys) => { setCustomerColumns(safeCustomerRegisterColumns(keys)); setActiveCustomerPresetId(""); }} noun="customers" exportDisabled={!indexedCustomers.length}
          onExport={() => downloadWorkspaceCsv("tlink-customers.csv", customerIndexColumns.filter((column) => customerColumns.includes(column.key)).sort((a, b) => customerColumns.indexOf(a.key) - customerColumns.indexOf(b.key)), indexedCustomers.map((customer) => ({ customer: customer.displayName, firstName: customer.firstName, lastName: customer.lastName, email: customer.email, phone: customer.phone, suburb: customer.suburb, postcode: customer.postcode, jobs: customer.jobCount || 0, createdDate: dateLabel(customer.createdAt), latestJob: customer.latestJobNumber ? `${customer.latestJobNumber} | ${dateLabel(customer.latestJobAt || customer.updatedAt)}` : "No jobs", status: customer.latestPipelineStage ? pipelineLabels[customer.latestPipelineStage] || customer.latestPipelineStage : "No status" })))} />}</div>
      {customerLayout === "list" && <WorkspaceListControls page={customerPagination.page} pageCount={customerPagination.pageCount} pageSize={customerPagination.pageSize} total={customerPagination.total} hasNext={customerPagination.hasNext} saved={customerViewSaved} busy={viewBusy || indexLoading}
        onPage={(page) => { setCustomerPage(page); setSelectedCustomerIds([]); }} onPageSize={(size) => { setCustomerPageSize(size); setCustomerPage(1); setSelectedCustomerIds([]); }} onSave={() => void updateListView("installer-customers", "PATCH")} onReset={() => void updateListView("installer-customers", "DELETE")} showViewActions={!staffPermissions} />}
      {customerLayout === "list" && selectedCustomerIds.length > 0 && <div className="crm-bulk-actions" role="region" aria-label="Selected customer actions"><strong>{selectedCustomerIds.length} customer{selectedCustomerIds.length === 1 ? "" : "s"} selected</strong><span>Only customers with no active jobs can be archived.</span><button type="button" disabled={busy === "bulk-customer-archive"} onClick={() => void bulkRequest({ action: "bulk_archive_customers", ids: selectedCustomerIds }, "bulk-customer-archive", "Selected customers archived.")}>{busy === "bulk-customer-archive" ? "Checking..." : "Archive selected"}</button><button type="button" className="secondary" onClick={() => setSelectedCustomerIds([])}>Clear</button></div>}
      {customerLayout === "map" ? <div><TradeRecordMap onRegisterMapSave={registerMapSave} key={user.uid} quoteAccess={mapQuoteAccess} user={user} query={customerMapQuery} onOpenRecord={(record) => setSelectedCustomerId(record.id)} /></div> : <div className="crm-customers-layout"><section className="crm-customer-list crm-record-table" role="table" aria-label="Customer results">
        <div className="crm-record-columns crm-dynamic-columns" style={customerRecordStyle} role="row"><span role="columnheader"><span className="sr-only">Select</span></span>{customerColumns.map((key) => { const column = customerIndexColumns.find((item) => item.key === key); return column ? <SortableIndexHeading key={key} column={column} current={customerSort} onSort={changeCustomerRegisterSort} /> : null; })}</div>
        {indexedCustomers.length ? indexedCustomers.map((customer) => <article
          key={customer.id}
          tabIndex={0}
          data-customer-action-row={customer.id}
          role="row"
          className={`${registerStyles.row} crm-record-data-row crm-index-row`}
          style={customerRecordStyle}
          onContextMenu={(event) => openCustomerActions(event, customer.id)}
          onKeyDown={(event) => {
            if ((event.target as HTMLElement).closest("a, input, select, textarea, button:not(.crm-index-open-button)")) return;
            if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") openCustomerActions(event, customer.id);
            else if (event.key === "Enter") setSelectedCustomerId(customer.id);
          }}
          onDoubleClick={(event) => {
            if ((event.target as HTMLElement).closest("a, button, input, select, textarea")) return;
            setSelectedCustomerId(customer.id);
          }}
        >
          <label className="crm-row-select" role="cell"><input type="checkbox" checked={selectedCustomerIds.includes(customer.id)} onChange={(event) => setSelectedCustomerIds((current) => event.target.checked ? [...current, customer.id] : current.filter((id) => id !== customer.id))} /><span className="sr-only">Select {customer.displayName}</span></label>
          {customerColumns.map((key) => <span className="crm-index-cell" role="cell" key={key}>{customerIndexCell(customer, key, () => setSelectedCustomerId(customer.id), user)}</span>)}
          {customerActionMenu(customer)}
        </article>) : <div className="crm-empty"><strong>{indexLoading ? "Loading customers..." : "No direct customers in this view"}</strong><span>{indexLoading ? "Fetching this page securely." : "Change the search or add a customer from New."}</span></div>}
      </section></div>}
    </div>}

    {view === "templates" && <div className="crm-view crm-template-view">
      <div className="crm-page-heading"><div><h3>Job templates</h3></div><button type="button" className="crm-new-button" onClick={() => { setNewJobSeed(null); setView("jobs"); setCreating("job"); }}>Use a template</button></div>
      <div className="crm-template-layout">
        <section className="crm-card crm-template-create"><header><div><span>New reusable workflow</span><h3>Create a template</h3></div></header><form className="crm-form" onSubmit={createTemplate}><div className="crm-form-grid"><label><span>Template name</span><input name="name" required maxLength={100} placeholder="Standard heat pump install" /></label><label><span>Default job title</span><input name="title" maxLength={160} placeholder="Heat pump hot water installation" /></label><label><span>Work type</span><select name="serviceCategory">{serviceOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label><span>Priority</span><select name="priority"><option value="standard">Standard</option><option value="low">Low</option><option value="high">High</option><option value="urgent">Urgent</option></select></label><label className="wide"><span>Default scope and access notes</span><textarea name="description" maxLength={3000} rows={4} placeholder="The repeatable scope, exclusions and site preparation" /></label><label className="wide"><span>Checklist, one item per line</span><textarea name="taskTitles" maxLength={4200} rows={7} placeholder={"Confirm isolation and site safety\nRecord installed model and serial\nPhotograph completed work\nComplete customer handover"} /><small>Up to 24 clear tasks are copied into every job created from this template.</small></label></div><button className="btn" disabled={busy === "create-template"}>{busy === "create-template" ? "Saving..." : "Save template"}</button></form></section>
        <section className="crm-card crm-template-library"><header><div><span>Template library</span><h3>{templates.length} saved workflow{templates.length === 1 ? "" : "s"}</h3></div></header>{templates.length ? <div>{templates.map((template) => <article key={template.id}><div><span>{serviceLabels[template.serviceCategory] || template.serviceCategory}</span><strong>{template.name}</strong><p>{template.title || "Job title added when used"}</p><small>{template.taskTitles.length} checklist item{template.taskTitles.length === 1 ? "" : "s"} | {template.priority} priority</small></div><button type="button" disabled={busy === `template:${template.id}`} onClick={() => void crmRequest("PATCH", { action: "archive_template", templateId: template.id }, `template:${template.id}`, "Template archived.")}>Archive</button></article>)}</div> : <div className="crm-empty"><strong>No templates yet</strong><span>Create the first repeatable workflow for your most common job.</span></div>}</section>
      </div>
      <TradePhotoTemplateLibrary user={user} />
    </div>}

    {view === "reports" && <div className="crm-view"><TradeBusinessReports user={user} onOpenJobCosts={!staffPermissions ? (id) => openFocusedJob(id, "field") : undefined} onOpenJobInvoice={(!staffPermissions || staffPermissions.canViewInvoices) ? (id) => openFocusedJob(id, "invoice") : undefined} onOpenJobs={() => setView("jobs")} onOpenSchedule={() => openVisualSchedule()} onOpenInvoices={(!staffPermissions || staffPermissions.canViewInvoices) ? onOpenInvoices : undefined} /></div>}
    {view === "import" && <div className="crm-view"><TradeDataImportWorkspace user={user} partnerType="installer" onImported={async () => { await load(); setRefreshNonce((value) => value + 1); }} /></div>}
    {view === "pricebook" && <div className="crm-view"><TradePriceBookWorkspace key={priceBookView} user={user} initialView={priceBookView} permissions={staffPermissions} /></div>}
    {view === "integrations" && <div className="crm-view"><TradeIntegrationCentre user={user} /></div>}
    {notice && <div className={`crm-status ${registerStyles.jobNotice}`}>
      <p role={notice.kind === "error" || notice.kind === "warning" ? "alert" : "status"}>{notice.message}
        {notice.kind === "error" && mfaRequired && <> <a href={MFA_SETUP_URL}>Set up or verify authenticator</a>.</>}
        {notice.calendarRetry && <> <a href={staffPermissions ? "/direct-trade/team?workspace=schedule" : "/direct-trade/dashboard?workspace=schedule"}>Open Schedule and retry calendar sync</a>.</>}
      </p>
      {notice.kind !== "progress" && <button type="button" onClick={() => { setBookingTraining([]); dismissStatus(); }} aria-label="Dismiss notification">Dismiss</button>}
      {(notice.kind === "error" || notice.kind === "warning") && <BookingTrainingLinks modules={bookingTraining} teamPortal={Boolean(staffPermissions)} />}
    </div>}
  </section>;
}

function CustomerLookupSelect({ user, initialCustomer }: { user: User; initialCustomer?: Customer }) {
  const fetch = useTradeBusinessFetch();
  const [selectedId, setSelectedId] = useState(initialCustomer?.id || "");
  const loadCustomers = useCallback(async (query: string, selected: string): Promise<SearchableLookupOption[]> => {
    const token = await user.getIdToken();
    if (selected && !query) {
      const response = await fetch(`/api/trade-crm?mode=detail&resource=customer&id=${encodeURIComponent(selected)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const result = await response.json() as CrmDetailResult; const customer = result.customer;
      return customer ? [{ id: customer.id, label: customer.displayName, secondary: [customer.customerNumber, customer.phone, customer.suburb, customer.postcode].filter(Boolean).join(" | ") }] : [];
    }
    const params = new URLSearchParams({ mode: "index", resource: "customers", search: query, sort: "name-asc", page: "1", pageSize: "25", total: "0" });
    const response = await fetch(`/api/trade-crm?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    const result = await response.json() as CrmIndexResult;
    return ((result.items || []) as Customer[]).map((customer) => ({ id: customer.id, label: customer.displayName, secondary: [customer.customerNumber, customer.phone, customer.suburb, customer.postcode].filter(Boolean).join(" | ") }));
  }, [fetch, user]);
  return <fieldset className="crm-customer-lookup"><legend>Your customer, optional</legend><input type="hidden" name="crmCustomerId" value={selectedId} /><SearchableLookup label="Find and select a customer" value={selectedId} placeholder="Name, number, phone, suburb or postcode" load={loadCustomers} onChange={setSelectedId} /><small>Australian Energy Assessments protected leads enter automatically and cannot be linked to direct contact records.</small></fieldset>;
}

function CustomerForm({ user, busy, onSubmit }: { user: User; busy: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <form className="crm-form" onSubmit={onSubmit}><div className="crm-form-grid"><label><span>Customer type</span><select name="customerType"><option value="residential">Residential</option><option value="business">Business</option></select></label><label><span>First name</span><input name="firstName" maxLength={80} /></label><label><span>Last name</span><input name="lastName" maxLength={80} /></label><label><span>Business name</span><input name="businessName" maxLength={140} /></label><label><span>Email</span><input type="email" name="email" maxLength={180} /></label><label><span>Phone</span><input type="tel" name="phone" maxLength={40} /></label><CrmAddressFields user={user} /><label><span>Tags</span><input name="tags" maxLength={300} placeholder="repeat customer, builder" /></label></div><p className="crm-form-note">Only add contacts who came directly to your business. Do not copy Australian Energy Assessments household details into this CRM.</p><button className="btn" disabled={busy === "create-customer"}>{busy === "create-customer" ? "Adding..." : "Add customer"}</button></form>;
}

type CrmAddressValue = {
  addressLine1: string;
  addressLine2: string;
  suburb: string;
  addressState: string;
  postcode: string;
};

type CrmAddressProvenance = {
  addressEntryMode: "manual_pending_review" | "provider_selected";
  addressProvider: string;
  addressProviderReference: string;
  addressFormatted: string;
  addressSelectionProof: string;
};

function addressFormPayload(data: FormData) {
  const address = {
    addressLine1: data.get("addressLine1"),
    addressLine2: data.get("addressLine2"),
    suburb: data.get("suburb"),
    addressState: data.get("addressState"),
    postcode: data.get("postcode"),
  };
  return data.has("addressEntryMode")
    ? {
      ...address,
      addressEntryMode: data.get("addressEntryMode"),
      addressProvider: data.get("addressProvider"),
      addressProviderReference: data.get("addressProviderReference"),
      addressFormatted: data.get("addressFormatted"),
      addressSelectionProof: data.get("addressSelectionProof"),
    }
    : address;
}

function CrmAddressFields({ user, initialValue }: { user: User; initialValue?: CrmAddressValue }) {
  const [address, setAddress] = useState<CrmAddressValue>(() => ({
    addressLine1: initialValue?.addressLine1 || "",
    addressLine2: initialValue?.addressLine2 || "",
    suburb: initialValue?.suburb || "",
    addressState: initialValue?.addressState || "",
    postcode: initialValue?.postcode || "",
  }));
  const [provenance, setProvenance] = useState<CrmAddressProvenance | null>(null);
  const getAuthorization = useCallback(() => user.getIdToken(), [user]);
  function manual(update: Partial<CrmAddressValue>) {
    setAddress((current) => ({ ...current, ...update }));
    setProvenance({
      addressEntryMode: "manual_pending_review",
      addressProvider: "",
      addressProviderReference: "",
      addressFormatted: "",
      addressSelectionProof: "",
    });
  }
  function selectAddress(selection: AustralianAddressSuggestion) {
    setAddress({
      addressLine1: selection.addressLine1,
      addressLine2: selection.addressLine2,
      suburb: selection.suburb,
      addressState: selection.addressState,
      postcode: selection.postcode,
    });
    setProvenance({
      addressEntryMode: "provider_selected",
      addressProvider: selection.provider || "",
      addressProviderReference: selection.providerReference || selection.id,
      addressFormatted: selection.formattedAddress || selection.label,
      addressSelectionProof: selection.selectionProof || "",
    });
  }
  return <>
    {provenance && <>
      <input type="hidden" name="addressEntryMode" value={provenance.addressEntryMode} />
      <input type="hidden" name="addressProvider" value={provenance.addressProvider} />
      <input type="hidden" name="addressProviderReference" value={provenance.addressProviderReference} />
      <input type="hidden" name="addressFormatted" value={provenance.addressFormatted} />
      <input type="hidden" name="addressSelectionProof" value={provenance.addressSelectionProof} />
    </>}
    <AustralianAddressLookup className={registerStyles.spanTwo} name="addressLine1" value={address.addressLine1} endpoint="/api/trade-address-suggestions" getAuthorization={getAuthorization} onChange={(addressLine1) => manual({ addressLine1 })} onSelect={selectAddress} />
    <label><span>Address line 2</span><input name="addressLine2" value={address.addressLine2} onChange={(event) => manual({ addressLine2: event.target.value })} maxLength={140} autoComplete="address-line2" /></label>
    <label><span>Suburb</span><input name="suburb" value={address.suburb} onChange={(event) => manual({ suburb: event.target.value })} maxLength={80} autoComplete="address-level2" /></label>
    <label><span>State</span><input name="addressState" value={address.addressState} onChange={(event) => manual({ addressState: event.target.value })} maxLength={20} autoComplete="address-level1" /></label>
    <label><span>Postcode</span><input name="postcode" value={address.postcode} onChange={(event) => manual({ postcode: event.target.value })} maxLength={12} inputMode="numeric" autoComplete="postal-code" /></label>
  </>;
}

export function JobDetail({ jobMenu, backButton, job, customer, sites, user, busy, refreshing = false, teamMembers, permissions, supportReadOnly = false, initialTab = "summary", onSalesOutcome, onEditPayment, onCrm, onWorkOrder, onOpenJob, onOpenPriceBook, onOpenCustomer, onOpenIntegrations, onReload }: { jobMenu?: HTMLDivElement | null; backButton?: React.ReactNode; job: Job; customer?: Customer; sites: ServiceSite[]; user: User; busy: string; refreshing?: boolean; teamMembers: TeamMember[]; permissions?: TradeTeamPermissions; supportReadOnly?: boolean; initialTab?: JobDetailTab; onSalesOutcome: (job: Job) => void; onEditPayment: () => void; onCrm: (method: "POST" | "PATCH", body: Record<string, unknown>, key: string, success: string) => Promise<boolean>; onWorkOrder: (method: "POST" | "PATCH", body: Record<string, unknown>, key: string, success: string) => Promise<boolean>; onOpenJob: (workOrderId: string) => void; onOpenPriceBook: () => void; onOpenCustomer: (customerId: string) => void; onOpenIntegrations: () => void; onReload: () => Promise<void> }) {
  useJobTimeTracking(supportReadOnly ? "" : job.id);
  const fetch = useTradeBusinessFetch();
  const business = useTradeBusiness();
  const activeJobAppointmentKey = job.appointments
    .filter((item) => ["scheduled", "en_route", "arrived", "in_progress"].includes(item.status))
    .map((item) => `${item.id}:${item.status}`)
    .sort()
    .join("|");
  const hasActiveJobAppointment = Boolean(activeJobAppointmentKey);
  const [tab, setTab] = useState<JobDetailTab>(initialTab);
  type FilePage = "job-files-archive" | "job-files-field" | "job-files-rental" | "job-files-safety" | "job-files-forms"
    | "job-files-activity-records" | "job-files-add-activity" | "job-files-form-library" | "job-files-request";
  const [filePage, setFilePage] = useState<FilePage>(initialTab === "field" ? "job-files-field" : "job-files-archive");
  const [formsOpened, setFormsOpened] = useState(initialTab === "forms" || initialTab === "answers");
  const [formTarget, setFormTarget] = useState("");
  const [rentalOpened, setRentalOpened] = useState(false);
  const [businessFormsOpened, setBusinessFormsOpened] = useState(false);
  const [safetyOpened, setSafetyOpened] = useState(false);
  const [workPlanOpen, setWorkPlanOpen] = useState(initialTab === "field");
  const [activityRecordsRequested, setActivityRecordsRequested] = useState(false);
  const [customerFollowUpOpen, setCustomerFollowUpOpen] = useState(false);
  const [filesRevision, setFilesRevision] = useState(0);
  const refreshJobFiles = async () => { setFilesRevision((value) => value + 1); await onReload(); };
  const indexedRentalCount = job.formIndex?.workOrderId === job.id
    ? job.formIndex.forms.filter(form => !form.removed && form.key.startsWith("rental:")).length
    : undefined;
  const [discoveredRental, setRentalAttached] = useState(job.serviceCategory === "rental-inspection");
  const rentalAttached = indexedRentalCount === undefined
    ? discoveredRental : indexedRentalCount > 0 || formTarget.startsWith("rental:");
  const [appointmentDuration, setAppointmentDuration] = useState(60);
  const [appointmentType, setAppointmentType] = useState("phone_call");
  const [appointmentStartsAt, setAppointmentStartsAt] = useState(() => nextAppointmentSlot());
  const [bookingDraftState, setBookingDraftState] = useState(() => ({ appointmentKey: activeJobAppointmentKey, open: !hasActiveJobAppointment }));
  const [appointmentScheduleValidation, setAppointmentScheduleValidation] = useState<ScheduleProposalValidation>({ key: "", status: "loading", conflict: false });
  const [jobAssignees, setJobAssignees] = useState<TeamMember[]>([]);
  const [jobAssigneesLoading, setJobAssigneesLoading] = useState(false);
  const [jobScheduleRefreshNonce, setJobScheduleRefreshNonce] = useState(0);
  const [jobAssigneeDraft, setJobAssigneeDraft] = useState(() => ({ sourceAssigneeId: job.assigneeMemberId, value: job.assigneeMemberId }));
  const [assignmentStatus, setAssignmentStatus] = useState("");
  const [minimumStart] = useState(() => nextAppointmentSlot());
  const bookingDraftOpen = bookingDraftState.appointmentKey === activeJobAppointmentKey ? bookingDraftState.open : !hasActiveJobAppointment;
  const setBookingDraftOpen = (open: boolean) => setBookingDraftState({ appointmentKey: activeJobAppointmentKey, open });
  const jobAssigneeId = jobAssigneeDraft.sourceAssigneeId === job.assigneeMemberId ? jobAssigneeDraft.value : job.assigneeMemberId;
  const setJobAssigneeId = (value: string) => setJobAssigneeDraft({ sourceAssigneeId: job.assigneeMemberId, value });
  const isProtected = job.customerSource === "platform_private";
  const isImported = job.stage === "imported" || job.pipelineStage === "imported";
  const isLost = job.pipelineStage === "lost";
  const isReleasedLead = job.customerSource === "public_lead_released";
  const jobSite = sites.find((site) => site.id === job.serviceSiteId) || sites[0];
  const appointmentSite = !isProtected && job.sourceType !== "opportunity" && jobSite?.id === job.serviceSiteId ? jobSite : undefined;
  const jobCustomerName = customer?.displayName || job.customerDisplayName || (isReleasedLead ? "Customer enquiry" : "No customer linked");
  const customerContactSummary = customer ? [customer.phone, customer.email].filter(Boolean).join(" | ") : "";
  const siteAddressSummary = jobSite
    ? [jobSite.addressLine1, jobSite.addressLine2, jobSite.suburb, jobSite.addressState, jobSite.postcode].filter(Boolean).join(", ")
    : "";
  const hasCustomerContext = Boolean(customerContactSummary || siteAddressSummary);
  const customerContextLabel = isReleasedLead ? "Customer-authorised lead" : customer ? "Your customer record" : "Internal job";
  const complianceCases = job.complianceCases || [];
  const jobLifecycleLabel = lifecycleLabel(job.jobRegister.operationalStatus);
  const auditOutcomeLabel = lifecycleLabel(job.jobRegister.auditOutcome || "");
  const displayedLifecycle = isLost ? "Lost" : job.jobRegister.operationalStatus === "audited" && auditOutcomeLabel
    ? `${jobLifecycleLabel} | ${auditOutcomeLabel}`
    : jobLifecycleLabel;
  const complianceIntents = job.complianceIntents?.length ? job.complianceIntents : job.complianceIntent ? [job.complianceIntent] : [];
  const requiresBookingDocuments = Boolean(job.customerDocuments)
    || complianceIntents.some((intent) => intent.bookingDocumentCount > 0);
  const unlinkedComplianceIntents = complianceIntents.filter((intent) => !intent.complianceCaseId);
  const openIssues = job.notes.filter((note) => note.noteType === "issue" && note.issueStatus === "open").length;
  const canManageJobs = !supportReadOnly && !isLost && (!permissions || permissions.canManageJobs);
  const canRescheduleJobs = !supportReadOnly && !isLost && (!permissions || permissions.canRescheduleJobs);
  const canAssignJobs = !supportReadOnly && !isLost && (!permissions || permissions.canAssignJobs);
  const canViewFieldEvidence = !permissions || permissions.canViewFieldEvidence;
  const canManageFieldEvidence = !supportReadOnly && !isImported && !isLost && (!permissions || permissions.canManageFieldEvidence);
  const canOpenDirectCustomerCompliance = !permissions
    && canManageFieldEvidence
    && job.sourceType === "internal"
    && job.customerSource === "trade_owned";
  const canViewQuotes = !permissions || permissions.canViewQuotes;
  const canManageQuotes = !supportReadOnly && !isLost && (!permissions || permissions.canManageQuotes);
  const canSendQuotes = !supportReadOnly && !isLost && (!permissions || permissions.canSendQuotes);
  const canViewCustomerRecords = !permissions || permissions.canViewCustomers;
  const canManageCustomerRecords = !supportReadOnly && (!permissions || (permissions.canViewCustomers && permissions.canManageCustomers));
  const canSearchCustomerRecords = !supportReadOnly && (!permissions || (permissions.canViewCustomers && permissions.canSearchCustomers));
  const canViewInvoices = !permissions || permissions.canViewInvoices;
  const canManageInvoices = !supportReadOnly && !isLost && (!permissions || permissions.canManageInvoices);
  const canEmailCustomer = !supportReadOnly && !isLost && !isProtected && (!permissions || (permissions.canViewCustomers && (permissions.canManageCustomers || permissions.canManageJobs || permissions.canSendQuotes || permissions.canManageInvoices)));
  const workComplete = job.stage === "completed";
  const acceptedPreparation = !supportReadOnly && !isImported && !isLost && !workComplete && job.quoteStatus === "accepted" && !permissions && job.customerSource === "trade_owned";
  const quoteDecisionPending = !isImported && !isLost && canViewQuotes && ["issued", "sent", "declined"].includes(job.quoteStatus) && !["approved", "scheduled", "in_progress", "complete", "invoiced", "paid"].includes(job.pipelineStage);
  const quotePreparation = !isImported && !isLost && canViewQuotes && job.quoteStatus === "draft" && job.stage === "backlog" && ["enquiry", "qualifying", "quoting"].includes(job.pipelineStage);
  async function saveSummary(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!canManageJobs) return; const data = new FormData(event.currentTarget); const update: Record<string, unknown> = { action: "update_job", workOrderId: job.id, expectedRevision: job.revision, serviceSiteId: data.get("serviceSiteId"), stage: isImported ? "imported" : data.get("stage"), priority: data.get("priority"), buildingType: data.get("buildingType") }; if (canSearchCustomerRecords) update.crmCustomerId = data.get("crmCustomerId"); await onCrm("PATCH", update, `job:${job.id}`, "Job summary saved."); }
  async function saveNotes(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!canManageJobs) return; const data = new FormData(event.currentTarget); await onCrm("PATCH", { action: "update_job", workOrderId: job.id, expectedRevision: job.revision, description: data.get("description"), nextAction: data.get("nextAction"), tags: data.get("tags") }, `job-notes:${job.id}`, "Job notes saved."); }
  async function saveFinancials(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!canManageInvoices) return; const data = new FormData(event.currentTarget); await onCrm("PATCH", { action: "update_job", workOrderId: job.id, expectedRevision: job.revision, invoiceStatus: data.get("invoiceStatus"), estimatedValueCents: cents(data.get("estimatedValue")), invoicedValueCents: cents(data.get("invoicedValue")), paidValueCents: cents(data.get("paidValue")), paymentDueAt: data.get("paymentDueAt") }, `finance:${job.id}`, "Estimate and invoice summary saved."); }
  async function addTask(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!canManageJobs) return; const form = event.currentTarget; const data = new FormData(form); if (await onWorkOrder("POST", { action: "add_task", workOrderId: job.id, title: data.get("title"), dueAt: data.get("dueAt") }, `task:${job.id}`, "Task added.")) form.reset(); }
  async function addAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (refreshing || !canRescheduleJobs || !jobAssigneeId || busy === `appointment-new:${job.id}`
      || appointmentScheduleValidation.key !== scheduleProposalKey(appointmentStartsAt, appointmentDuration, jobAssigneeId)
      || appointmentScheduleValidation.status !== "clear") return;
    const form = event.currentTarget; const data = new FormData(form);
    if (await onCrm("POST", { action: "create_appointment", workOrderId: job.id,
      expectedRevision: job.revision,
      appointmentType: data.get("appointmentType"), startsAt: appointmentStartsAt,
      durationMinutes: appointmentDuration, assigneeMemberId: jobAssigneeId,
      notes: data.get("notes") }, `appointment-new:${job.id}`, "Appointment added.")) {
      form.reset(); setAppointmentType("phone_call"); setAppointmentDuration(60); setAppointmentStartsAt(nextAppointmentSlot());
      setBookingDraftOpen(false);
      setJobScheduleRefreshNonce((value) => value + 1);
    }
  }
  async function completeAppointment(appointmentId: string) {
    if (await onCrm("PATCH", { action: "update_appointment", appointmentId, status: "completed" },
      `appointment:${appointmentId}`, "Appointment marked complete.")) {
      setJobScheduleRefreshNonce((value) => value + 1);
    }
  }
  async function addNote(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!canManageJobs) return; const form = event.currentTarget; const data = new FormData(form); if (await onCrm("POST", { action: "create_note", workOrderId: job.id, noteType: data.get("noteType"), body: data.get("body") }, `note:${job.id}`, "Job note added.")) form.reset(); }
  const selfMember = teamMembers.find((member) => member.isSelf);
  const canViewTeamSchedule = !permissions || permissions.scheduleScope === "team" || permissions.crewLead === true;
  const jobReadyForScheduling = !isImported && job.scheduleReady;
  const visibleJobAppointments = canViewTeamSchedule
    ? job.appointments
    : job.appointments.filter((appointment) => appointment.assigneeMemberId === selfMember?.id);
  const canViewJobSchedule = canViewTeamSchedule || job.assigneeMemberId === selfMember?.id || visibleJobAppointments.length > 0;
  const canOpenJobSchedule = !isProtected && (canAssignJobs || canViewJobSchedule);
  const canAddJobAppointment = jobReadyForScheduling && canRescheduleJobs && Boolean(jobAssigneeId) && (canViewTeamSchedule || jobAssigneeId === selfMember?.id);
  const canPrepareJobAppointment = jobReadyForScheduling && canRescheduleJobs && (canAssignJobs || canAddJobAppointment);
  const canStartJobScheduling = canPrepareJobAppointment;
  const canCompleteAppointment = (appointment: Appointment) => !isImported && appointment.status !== "imported" && canRescheduleJobs
    && (canViewTeamSchedule || appointment.assigneeMemberId === selfMember?.id);
  const appointmentBusy = busy === `appointment-new:${job.id}`;
  const assignmentDirty = jobAssigneeId !== job.assigneeMemberId;
  const bookingProposalKey = scheduleProposalKey(appointmentStartsAt, appointmentDuration, jobAssigneeId);
  const bookingControlsBlocked = refreshing || appointmentBusy || jobAssigneesLoading;
  const bookingCalendarReady = appointmentScheduleValidation.key === bookingProposalKey && appointmentScheduleValidation.status === "clear";
  const bookingSubmitBlocked = bookingControlsBlocked || !bookingCalendarReady;
  const bookingButtonLabel = refreshing ? "Refreshing job..."
    : appointmentBusy ? "Adding..."
    : jobAssigneesLoading ? "Loading team..."
    : !jobAssigneeId ? "Choose a worker"
    : appointmentScheduleValidation.key !== bookingProposalKey || appointmentScheduleValidation.status === "loading" ? "Checking calendar..."
        : appointmentScheduleValidation.status === "load_error" ? "Calendar unavailable"
          : appointmentScheduleValidation.status === "not_visible" ? "Show selected booking first"
            : appointmentScheduleValidation.status === "assignee_unavailable" ? "Assign an active worker first"
            : appointmentScheduleValidation.conflict ? "Choose another time" : assignmentDirty && job.assigneeMemberId ? "Add worker visit" : "Add appointment";
  const proposalStatusId = `job-schedule-proposal-status-${job.id}`;
  const handleProposalValidation = useCallback((validation: ScheduleProposalValidation) => {
    setAppointmentScheduleValidation((current) => current.key === validation.key
      && current.status === validation.status && current.conflict === validation.conflict ? current : validation);
  }, []);
  const handleScheduleProposalChange = useCallback((next: { startsAt: string; durationMinutes: number }) => {
    setAppointmentStartsAt(next.startsAt);
    setAppointmentDuration(next.durationMinutes);
  }, []);
  const allowedJobAssignees = [...jobAssignees, ...(job.assigneeMemberId ? [{ id: job.assigneeMemberId, displayName: job.assigneeLabel || "Current assignee", status: "active", isOwner: false }] : [])]
    .filter((member, index, values) => values.findIndex((candidate) => candidate.id === member.id) === index);
  const selectedJobAssignee = allowedJobAssignees.find((member) => member.id === jobAssigneeId);
  const selectedJobAssigneeLabel = selectedJobAssignee?.displayName || (jobAssigneeId === job.assigneeMemberId ? job.assigneeLabel : "Selected worker");
  const loadAllJobAssignees = useCallback(async () => {
    if (!canAssignJobs) return;
    setJobAssigneesLoading(true);
    setAssignmentStatus("");
    try {
      const token = await user.getIdToken();
      const firstParams = new URLSearchParams({ assigneePage: "1", assigneePageSize: "50", assigneeCapability: job.serviceCategory });
      const firstResponse = await fetch(`/api/trade-team?${firstParams}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const firstResult = await firstResponse.json().catch(() => ({})) as { assignees?: TeamMember[]; assigneeRoster?: AssigneeRoster; error?: string };
      if (!firstResponse.ok) throw new Error(firstResult.error || "Available team members could not be loaded.");
      const roster = firstResult.assigneeRoster;
      const combined = [...(firstResult.assignees || [])];
      for (let page = 2; page <= (roster?.totalPages || 1); page += 1) {
        const params = new URLSearchParams({ assigneePage: String(page), assigneePageSize: "50", assigneeCapability: job.serviceCategory });
        const response = await fetch(`/api/trade-team?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const result = await response.json().catch(() => ({})) as { assignees?: TeamMember[]; error?: string };
        if (!response.ok) throw new Error(result.error || "Available team members could not be loaded.");
        combined.push(...(result.assignees || []));
      }
      setJobAssignees(combined.filter((member, index) => combined.findIndex((candidate) => candidate.id === member.id) === index));
    } catch (error) {
      setJobAssignees([]);
      setAssignmentStatus(error instanceof Error ? error.message : "Available team members could not be loaded.");
    } finally {
      setJobAssigneesLoading(false);
    }
  }, [fetch, canAssignJobs, job.serviceCategory, user]);
  const mainTabs: Array<readonly [JobDetailTab, string]> = [["summary", "Overview"]];
  if (!isProtected && (supportReadOnly || !isLost && (canEmailCustomer || !permissions || permissions.canSendSms))) mainTabs.push(["messages", "Messages"]);
  if (canOpenJobSchedule) mainTabs.push(["schedule", visibleJobAppointments.length ? `Schedule (${visibleJobAppointments.length})` : "Schedule"]);
  if (canViewQuotes) mainTabs.push(["quote", "Quote"]);
  if (canViewFieldEvidence) mainTabs.push(["forms", "Forms"], ["files", "Files"]);
  if (supportReadOnly || canManageJobs && canViewFieldEvidence && canManageFieldEvidence) mainTabs.push(["review", "Review"]);
  if (canViewInvoices) mainTabs.push(["invoice", "Invoice"]);
  const pendingTasks = job.tasks.filter(task => task.status === "pending").length;
  const moreTabs: Array<readonly [JobDetailTab, string]> = [["tasks", pendingTasks ? `Tasks (${pendingTasks})` : "Tasks"], ["notes", `Notes${openIssues ? ` (${openIssues})` : ""}`]];
  const allowedTabs = [...mainTabs, ...moreTabs].map(([value]) => value);
  const requestedTab = tab === "answers" ? "forms" : tab === "field" || tab === "handover" ? "files" : tab;
  const activeTab = allowedTabs.includes(requestedTab) ? requestedTab : "summary";
  const moreActive = moreTabs.some(([value]) => value === activeTab);
  useEffect(() => {
    if (!canAssignJobs || activeTab !== "schedule") return;
    const frame = window.requestAnimationFrame(() => void loadAllJobAssignees());
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, canAssignJobs, loadAllJobAssignees]);
  function focusPage(id: string) {
    window.requestAnimationFrame(() => {
      const section = document.getElementById(id);
      section?.scrollIntoView({ block: "start" });
      const target = id === "job-files-form-library" ? section?.querySelector<HTMLInputElement>('input[type="search"]') : section;
      target?.focus({ preventScroll: true });
    });
  }
  function openForms() {
    setFormsOpened(true);
    setTab("forms");
    setFilePage("job-files-archive");
    setFormTarget("");
    focusPage("job-section-heading");
  }
  function openFileSection(id: FilePage, target = "") {
    const formPage = !["job-files-archive", "job-files-field", "job-files-request"].includes(id);
    setTab(formPage && !supportReadOnly ? "forms" : "files");
    setFormTarget(target);
    setFilePage(id);
    if (id === "job-files-rental") { setRentalOpened(true); setRentalAttached(true); }
    if (id === "job-files-activity-records") setActivityRecordsRequested(true);
    if (id === "job-files-forms") setBusinessFormsOpened(true);
    if (id === "job-files-safety") setSafetyOpened(true);
    focusPage(id);
  }
  const canRequestPhotos = canViewFieldEvidence && canManageFieldEvidence && !permissions && !isProtected && Boolean(customer);
  const canAddForms = canManageFieldEvidence && !["completed", "cancelled"].includes(job.stage);
  const filePages: [FilePage, string][] = [["job-files-archive", "Files and reports"]];
  if (rentalAttached) filePages.push(["job-files-rental", "Rental assessment"]);
  filePages.push(["job-files-safety", "Electrical and gas"], ["job-files-forms", "Business forms"]);
  if (complianceIntents.length || activityRecordsRequested) filePages.push(["job-files-activity-records", "Activity records"]);
  filePages.push(["job-files-field", "Field work"]);
  if (canRequestPhotos) filePages.push(["job-files-request", "Request photos"]);
  if (canAddForms) filePages.push(["job-files-add-activity", "Add activity"], ["job-files-form-library", "Add form"]);
  const selectedFilePage = filePages.some(([id]) => id === filePage) ? filePage : "job-files-archive";
  const formList = activeTab === "forms" && selectedFilePage === "job-files-archive";
  const showFilePage = (id: FilePage) => (supportReadOnly && activeTab === "files") || selectedFilePage === id;
  function openAttachedForm(key: string) {
    if (key.startsWith("rental:")) openFileSection("job-files-rental", key);
    else if (key.startsWith("safety:")) openFileSection("job-files-safety", key);
    else if (key.startsWith("business:")) openFileSection("job-files-forms", key);
    else if (key.startsWith("piesa:") || key.startsWith("swms:")) openFileSection("job-files-field", key);
    else openFileSection("job-files-activity-records", key);
  }
  useEffect(() => {
    const rail = jobMenu?.closest("nav");
    if (rail) rail.scrollTop = 0;
  }, [jobMenu, job.id, activeTab]);
  const navigation = <div className="crm-job-navigation">
    {backButton}
    {activeTab === "files" && !supportReadOnly && <nav className="crm-file-pages" aria-label="Job files">
      <h2 className="tlink-nav-heading">Job files</h2>
      {filePages.filter(([id]) => ["job-files-archive", "job-files-field", "job-files-request"].includes(id)).map(([id, label]) => <button key={id} type="button" aria-current={selectedFilePage === id ? "page" : undefined}
        className={selectedFilePage === id ? "active" : ""} onClick={() => openFileSection(id)}>{label}</button>)}
    </nav>}
    {jobMenu && <h2 className="tlink-nav-heading">Job sections</h2>}
    <nav className="crm-job-tabs" aria-label="Job card sections">
      {(jobMenu ? [...mainTabs, ...moreTabs] : mainTabs).map(([value, label]) =>
        <button key={value} type="button" aria-current={activeTab === value ? "page" : undefined}
          className={activeTab === value ? "active" : ""} onClick={() => {
            if (value === "files") openFileSection("job-files-archive");
            else if (value === "forms") openForms();
            else { setTab(value); focusPage("job-section-heading"); }
          }}>{label}</button>)}
      {!jobMenu && <AccessibleMenu className="crm-job-more" active={moreActive} label={moreActive ? activeTab[0].toUpperCase() + activeTab.slice(1) : "More"}>
        {(close) => moreTabs.map(([value, label]) => <button role="menuitem" key={value} type="button" className={activeTab === value ? "active" : ""} onClick={() => { setTab(value); close(); }}>{label}</button>)}
      </AccessibleMenu>}
    </nav>
  </div>;
  return <article className="crm-job-card">
    {jobMenu ? createPortal(navigation, jobMenu) : navigation}
    <header className="crm-job-card-header" id="job-section-heading" tabIndex={-1}><div><span>{job.workNumber}</span><h3>{job.title}</h3>{activeTab === "summary" && <small>{serviceLabels[job.serviceCategory] || job.serviceCategory}{job.siteArea ? ` | ${job.siteArea}` : ""}</small>}</div><div className="crm-job-header-actions"><strong>{displayedLifecycle}</strong><span className={isProtected ? "protected" : "owned"}>{isProtected ? "Australian Energy Assessments protected" : customer ? "Your customer" : "Internal"}</span>{activeTab === "summary" && !supportReadOnly && business && !isProtected && job.sourceType !== "opportunity" && (!isReleasedLead || canViewQuotes && canManageQuotes) && <button type="button" className="crm-request-info-button" onClick={() => void requestWattzunAssistant({ userUid: user.uid, portal: "trade", scopeId: business.ownerUid, mode: "message", workReference: { kind: "trade_job", recordId: job.id }, initialMessage: "Summarise this job, what is missing and the next steps." })}>Ask Wattzun</button>}{activeTab === "summary" && canRequestPhotos && <button type="button" className="crm-request-info-button" onClick={() => openFileSection("job-files-request")}>Request info</button>}</div></header>
    {activeTab === "messages" && !isProtected && (supportReadOnly || !isLost) && <section className="crm-job-section">
      {canEmailCustomer && <section className="crm-job-next-actions" aria-label="Customer email"><div><h4>Customer email</h4>{!customer?.email && <p>Add a customer email address before sending.</p>}</div><div className="crm-job-next-actions-buttons">{customer?.email && <><TradeCustomerEmailComposer user={user} workOrderId={job.id} recipient={customer.email} recipientName={customer.displayName} label="Email customer" initialSubject={`${job.workNumber} | ${job.title}`} /><button type="button" onClick={() => setCustomerFollowUpOpen(true)}>Use email template</button></>}{canViewQuotes && <button type="button" onClick={() => setTab("quote")}>Quote and delivery</button>}{canViewInvoices && <button type="button" onClick={() => setTab("invoice")}>Invoice and delivery</button>}</div></section>}
      {canEmailCustomer && requiresBookingDocuments && <TradeCustomerDocumentDeliveryPanel delivery={job.customerDocuments} jobId={job.id} onReload={onReload} user={user} />}
      {(supportReadOnly || canReviewCustomerDeliveries(permissions)) && <TradeCustomerDeliveryExceptions key={job.id} user={user} permissions={permissions} workOrderId={job.id} onOpenJob={(_id, next) => setTab(next)} />}
      {(supportReadOnly || !permissions || permissions.canSendSms) && <details className="crm-field-secondary"><summary>Text messages</summary><TradeCustomerSmsPanel key={`${job.id}:${customer?.id || ""}`} user={user} workOrderId={job.id} customerId={customer?.id || ""} onOpenIntegrations={permissions ? undefined : onOpenIntegrations} /></details>}
      {customerFollowUpOpen && canEmailCustomer && <TradeFollowUpDialog user={user} workOrderId={job.id} onClose={() => setCustomerFollowUpOpen(false)} />}
    </section>}
    {activeTab === "summary" && <section className="crm-job-section crm-summary-workspace">
        {permissions && !permissions.canSendQuotes && !supportReadOnly && !isLost && !isProtected && !isReleasedLead &&
          <TradeQuoteSendApproval key={job.id} user={user} workOrderId={job.id} mode="mine" />}
        {isLost && <section className="crm-job-next-actions" aria-label="Lost opportunity"><div><h4>Lost opportunity</h4><p>This opportunity is kept for reference. Its quotes, files and history remain available. No further action is required.</p>{job.salesOutcome?.lostReason && <p>Reason: {job.salesOutcome.lostReason}</p>}{job.salesOutcome?.lostAt && <small>Marked as lost {dateLabel(job.salesOutcome.lostAt, true)}</small>}</div>{!supportReadOnly && job.salesOutcome?.canReopen && <button type="button" onClick={() => onSalesOutcome(job)}>Reopen opportunity</button>}</section>}
        {quoteDecisionPending && <section className="crm-job-next-actions" aria-label="Customer quote decision"><div><h4>{job.quoteStatus === "declined" ? "Customer declined the quote" : job.quoteStatus === "issued" ? "Quote awaiting a decision" : "Waiting for the customer"}</h4><p>{job.quoteStatus === "declined" ? "Review the quote or mark the opportunity as lost to keep it out of your active workload." : job.quoteStatus === "issued" ? "Open the quote to check its delivery and customer decision. It does not need a work booking yet." : "The quote is awaiting a decision. It does not need a work booking yet. Mark it as lost if you are no longer pursuing it."}</p></div><div className="crm-job-next-actions-buttons"><button type="button" onClick={() => setTab("quote")}>View quote</button>{!supportReadOnly && job.salesOutcome?.canMarkLost && <button type="button" onClick={() => onSalesOutcome(job)}>Mark as lost</button>}</div></section>}
        {quotePreparation && <section className="crm-job-next-actions" aria-label="Quote preparation"><div><h4>Prepare the quote</h4><p>Review the draft and send it when ready. A draft quote does not need a work booking.</p></div><div className="crm-job-next-actions-buttons"><button type="button" onClick={() => setTab("quote")}>Open quote</button>{!supportReadOnly && job.salesOutcome?.canMarkLost && <button type="button" onClick={() => onSalesOutcome(job)}>Mark as lost</button>}</div></section>}
        {acceptedPreparation && <TradeJobReadinessPanel key={job.id} user={user} workOrderId={job.id} onChanged={onReload} onOpenTeam={() => setTab("schedule")} preparation={{ hasBooking: hasActiveJobAppointment, onOpenFiles: openForms, onOpenPlan: () => { openFileSection("job-files-field"); setWorkPlanOpen(true); }, onOpenQuote: () => setTab("quote") }} />}
        {workComplete && !isLost && <section className="crm-job-next-actions" aria-label="Completed work"><div><h4>Work complete</h4></div><div className="crm-job-next-actions-buttons">{canViewFieldEvidence && <button type="button" onClick={() => openFileSection("job-files-archive")}>View job files</button>}{canViewInvoices && <button type="button" onClick={() => setTab("invoice")}>View invoice</button>}{canEmailCustomer && <button type="button" onClick={() => setTab("messages")}>Email the customer</button>}</div></section>}
        {!isImported && !isLost && !workComplete && !quoteDecisionPending && !quotePreparation && !acceptedPreparation && (job.nextAction || job.salesOutcome?.canMarkLost) && <section className="crm-job-next-actions" aria-label="Job next steps">
          {job.nextAction && <div><h4>Next step</h4><p>{job.nextAction}</p></div>}
          <div className="crm-job-next-actions-buttons">
            {!supportReadOnly && job.salesOutcome?.canMarkLost && <button type="button" onClick={() => onSalesOutcome(job)}>Mark as lost</button>}
          </div>
        </section>}
        {isImported && <section className={registerStyles.detailSection} aria-label="Imported job history"><h4>Imported</h4><p>This record preserves your previous work. It is not completed, ready for review or ready for submission in TLink. Start work only if you want to manage new work on this job; the original dates and statuses remain in its history.</p>{canManageJobs && <button type="button" className="btn" disabled={busy === `activate-import:${job.id}`} onClick={() => void onCrm("PATCH", { action: "update_job", workOrderId: job.id, expectedRevision: job.revision, activateImported: true, stage: "backlog", pipelineStage: "enquiry" }, `activate-import:${job.id}`, "Job activated. Schedule a new visit when ready.")}>Start work in TLink</button>}</section>}
        {job.importedDataforce && <details className={registerStyles.detailSection}>
          <summary>Original imported record {job.sourceReference}</summary>
          <p>Original values from your export. Current work is managed in TLink. Source balances, audit and submission statuses, and certificate quantities are historical records, not new invoices or verified certificate issuance. Photos, forms and documents were not included in this CSV.</p>
          <dl className={registerStyles.detailGrid}>{Object.entries(job.importedDataforce).map(([header, value]) => <div key={header}><dt>{header}</dt><dd>{value || "Not supplied"}</dd></div>)}</dl>
        </details>}
        <section className={registerStyles.detailSection} aria-labelledby={`job-information-${job.id}`}>
          <h4 id={`job-information-${job.id}`}>Job information</h4>
          <dl className={registerStyles.detailGrid}>
            <div><dt>Job ID</dt><dd>{job.workNumber}</dd></div>
            <div><dt>Job / compliance</dt><dd className={registerStyles.detailAction}><span>{displayedLifecycle}</span>{canManageJobs && canManageFieldEvidence && <button type="button" onClick={() => setTab("review")}>Review</button>}</dd></div>
            {(canViewQuotes || canViewInvoices) && <div><dt>Customer billing</dt><dd className={registerStyles.detailAction}><span>{jobCustomerBillingStatus(job) || "Restricted"}</span>{canViewQuotes && <button type="button" onClick={() => setTab("quote")}>{supportReadOnly || isLost ? "View quote" : "Edit quote"}</button>}{canViewInvoices && <button type="button" onClick={() => setTab("invoice")}>{supportReadOnly || isLost ? "View invoice" : "Edit invoice"}</button>}</dd></div>}
            {canViewInvoices && <div><dt>Invoice payment</dt><dd className={registerStyles.detailAction}><JobInvoiceStatus job={job} />{canManageInvoices && <button type="button" onClick={onEditPayment}>Edit payment</button>}</dd></div>}
            <div><dt>Work type</dt><dd>{serviceLabels[job.serviceCategory] || job.serviceCategory || "Not added"}</dd></div>
            <div><dt>Assigned worker</dt><dd>{job.assigneeLabel || "Unassigned"}</dd></div>
            <div><dt>Scheduled date</dt><dd>{job.scheduledStart ? dateLabel(job.scheduledStart, true) : "Unassigned"}</dd></div>
            <div><dt>Priority</dt><dd>{job.priority ? job.priority[0].toUpperCase() + job.priority.slice(1) : "Standard"}</dd></div>
          </dl>
        </section>
        <section className={`${registerStyles.detailSection} ${isProtected ? registerStyles.protectedCustomer : ""}`} aria-labelledby={`customer-information-${job.id}`}>
          <div className={registerStyles.detailHeading}><div><span>{customerContextLabel}</span><h4 id={`customer-information-${job.id}`}>Customer information</h4></div>{canManageCustomerRecords && !isProtected && customer?.id && <button type="button" onClick={() => onOpenCustomer(customer.id)}>Edit customer</button>}</div>
          {isProtected ? <div className="crm-customer-boundary protected"><span>Australian Energy Assessments protected customer</span><strong>Protected reference {job.customerReference || job.workNumber}</strong><p>Australian Energy Assessments manages the household relationship. Only the project scope, broad service region and protected reference are available until the customer authorises contact.</p></div> : customer ? <>
            <dl className={registerStyles.detailGrid}>
              <div><dt>First name</dt><dd>{customer.firstName || "Not added"}</dd></div>
              <div><dt>Last name</dt><dd>{customer.lastName || "Not added"}</dd></div>
              <div><dt>Contact number</dt><dd>{customer.phone ? <a href={phoneHref(customer.phone)}>{customer.phone}</a> : "Not added"}</dd></div>
              <div><dt>Email</dt><dd>{customer.email ? canEmailCustomer ? <TradeCustomerEmailComposer user={user} workOrderId={job.id} recipient={customer.email} recipientName={customer.displayName} /> : customer.email : "Not added"}</dd></div>
              <div className={registerStyles.wideDetail}><dt>Street address</dt><dd>{[jobSite?.addressLine1 || customer.addressLine1, jobSite?.addressLine2 || customer.addressLine2].filter(Boolean).join(", ") || "Not added"}</dd></div>
              <div><dt>Suburb</dt><dd>{jobSite?.suburb || customer.suburb || "Not added"}</dd></div>
              <div><dt>State</dt><dd>{jobSite?.addressState || customer.addressState || "Not added"}</dd></div>
              <div><dt>Postcode</dt><dd>{jobSite?.postcode || customer.postcode || "Not added"}</dd></div>
            </dl>
            <p className={registerStyles.contextNote}>{isReleasedLead ? "This customer-authorised lead contains only the contact and property details disclosed to your business." : hasCustomerContext ? "This customer contacted your business directly." : "The customer is linked, but contact and address details have not been added."}</p>
          </> : <p className={registerStyles.contextNote}>No customer is linked to this internal job.</p>}
        </section>
      {canOpenDirectCustomerCompliance && job.serviceSiteId && customer?.id === job.crmCustomerId && <TradeSiteRecords key={job.id} user={user} workOrderId={job.id} onOpenJob={onOpenJob} />}
      {!isLost && requiresBookingDocuments && <TradeCustomerDocumentDeliveryPanel delivery={job.customerDocuments} jobId={job.id} onReload={onReload} user={user} />}
      {canManageJobs && <details className="crm-field-secondary"><summary>Edit job details</summary><form className="crm-form" onSubmit={saveSummary}><fieldset style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}>
        <div className="crm-form-grid">{canSearchCustomerRecords && !isProtected && !isReleasedLead && <CustomerLookupSelect user={user} initialCustomer={customer} />}{!isProtected && !isReleasedLead && customer && <label><span>Authoritative service site</span><select name="serviceSiteId" defaultValue={job.serviceSiteId}><option value="">Choose later</option>{sites.map((site) => <option key={site.id} value={site.id}>{site.siteLabel} | {[site.suburb, site.addressState, site.postcode].filter(Boolean).join(" ") || "Address not added"}</option>)}</select></label>}<label><span>Building type</span><select name="buildingType" defaultValue={job.buildingType || "not_sure"}>{[["house_townhouse", "House or townhouse"], ["apartment_unit", "Apartment or unit"], ["commercial_office", "Commercial or office"], ["retail_hospitality", "Retail or hospitality"], ["industrial_warehouse", "Industrial or warehouse"], ["institutional_community_health", "Institutional, community or health"], ["other", "Other"], ["not_sure", "Not sure"]].map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label><span>Priority</span><select name="priority" defaultValue={job.priority}><option value="low">Low</option><option value="standard">Standard</option><option value="high">High</option><option value="urgent">Urgent</option></select></label></div>
        <details className={registerStyles.planningDetails}><summary>Work planning</summary><p>Sales stages are managed in Sales. Billing comes from the quote and invoice; compliance follows the completed work and review.</p><div className="crm-form-grid"><label><span>Work planning</span><select name="stage" disabled={isImported} defaultValue={job.stage}>{Object.entries(workStageLabels).filter(([value]) => value !== "imported" || isImported).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></div></details>
        {canManageJobs && <button className="btn" disabled={busy === `job:${job.id}`}>Save details</button>}
      </fieldset></form></details>}
      {canOpenDirectCustomerCompliance && unlinkedComplianceIntents.length > 0 && <details className="crm-field-secondary"><summary>Optional compliance case setup</summary><p>Field forms are available in the app. Use this section only to link an existing governed case.</p>{unlinkedComplianceIntents.map((intent) => <TradeComplianceIntake key={intent.id} user={user} workOrderId={job.id} initialIntent={intent} onChanged={onReload} />)}</details>}
      {canOpenDirectCustomerCompliance && customer && complianceIntents.length === 0 && complianceCases.length === 0 && <TradeComplianceIntake user={user} workOrderId={job.id} onChanged={onReload} />}
      {complianceCases.length > 0 && <section className="crm-job-compliance"><header><div><span>Compliance intake</span><h4>{complianceCases.length} linked case{complianceCases.length === 1 ? "" : "s"}</h4></div><strong>Compliance review required</strong></header><div>{complianceCases.map((item) => <article key={item.id}><div><span>{item.caseNumber} | activity date {item.activityDate}</span><strong>{item.programCode} | {item.registryActivityCode || item.activityKey} | {item.title} | v{item.version}</strong><p>{[item.productCategory, item.scenarioCode ? `scenario ${item.scenarioCode}` : "", item.scenario].filter(Boolean).join(" | ")}</p></div><dl><div><dt>Case</dt><dd>{item.status.replaceAll("_", " ")}</dd></div><div><dt>Evidence</dt><dd>{item.evidenceStatus.replaceAll("_", " ")}</dd></div></dl>{item.officialSourceUrl && <a href={item.officialSourceUrl} target="_blank" rel="noreferrer">Open official {item.officialSourceVersion || item.officialSourceTitle || "activity"} source</a>}</article>)}</div><p>TLink has preserved the selected rule version for intake. This is not an eligibility decision, certificate calculation, evidence acceptance or rebate promise.</p></section>}
    </section>}
    {canViewFieldEvidence && <section className="crm-job-section" hidden={activeTab !== "files" && activeTab !== "forms"} aria-label="Job files and forms">
      {formsOpened && <div hidden={!formList} id="job-forms-list">
        <TradeJobAnswersPanel initialIndex={job.formIndex} active={formList} refreshKey={job.revision + filesRevision} supportReadOnly={supportReadOnly} key={job.id} user={user} workOrderId={job.id}
        canManage={canManageFieldEvidence && job.stage !== "cancelled"} onChanged={refreshJobFiles}
        onOpen={openAttachedForm} onAdd={canAddForms ? () => openFileSection("job-files-form-library") : undefined}
        onAddActivity={canAddForms ? () => openFileSection("job-files-add-activity") : undefined} />
      </div>}
      {activeTab === "files" && <div id="job-files-field" tabIndex={-1} hidden={!showFilePage("job-files-field")}>
        <section id="job-files-electrical-assessments">
          <TradeVeuElectricalAssessmentPanel user={user} workOrderId={job.id} readOnly={!canManageFieldEvidence} refreshKey={filesRevision} />
        </section>
        <TradeFieldWorkPanel user={user} workOrderId={job.id} isProtected={isProtected} readOnly={!canManageFieldEvidence} showProgress={false} showElectricalAssessment={false} embedded canOpenInvoice={canViewInvoices} refreshKey={job.revision + filesRevision} onNavigate={(next) => {
          if (next === "forms") openForms();
          else if (next === "rental-assessment") openFileSection("job-files-rental");
          else if (next === "activity-forms") openFileSection("job-files-activity-records");
          else if (allowedTabs.includes(next)) setTab(next);
        }} onChanged={refreshJobFiles} />
        {!permissions && canManageFieldEvidence && <details className="crm-field-secondary" id="field-work-plan" open={workPlanOpen} onToggle={(event) => setWorkPlanOpen(event.currentTarget.open)}><summary>Work plan and actual costs</summary><TradeJobReadinessPanel key={job.id} user={user} workOrderId={job.id} onChanged={onReload} onOpenTeam={() => { if (canOpenJobSchedule) setTab("schedule"); }} /></details>}
      </div>}
      <div id={selectedFilePage === "job-files-add-activity" ? "job-files-add-activity" : "job-files-rental"} tabIndex={-1}
        hidden={!showFilePage("job-files-rental") && !showFilePage("job-files-add-activity")}>
        <TradeRentalActivityPicker key={job.id} user={user} workOrderId={job.id} refreshKey={job.revision}
          moduleId={formTarget.startsWith("rental:") ? formTarget.slice(7) : ""}
          active={supportReadOnly || rentalOpened || selectedFilePage === "job-files-add-activity"} readOnly={!canManageFieldEvidence}
          indexedRentalCount={indexedRentalCount} initiallyAttached={rentalAttached} open={selectedFilePage === "job-files-add-activity"}
          onOpenChange={open => openFileSection(open ? "job-files-add-activity" : rentalAttached ? "job-files-rental" : "job-files-archive")}
          onChanged={refreshJobFiles} onAttachmentChanged={setRentalAttached} />
      </div>
      {(complianceIntents.length > 0 || activityRecordsRequested) && <div id="job-files-activity-records" tabIndex={-1} hidden={!showFilePage("job-files-activity-records")}><TradeActivityFieldRecords key={user.uid + job.id} user={user} workOrderId={job.id} canShare={canManageFieldEvidence} refreshKey={job.revision} /></div>}
      <div id="job-files-forms" tabIndex={-1} hidden={!showFilePage("job-files-forms") && !showFilePage("job-files-form-library") && !showFilePage("job-files-safety")}>
        <TradeJobFormsPanel user={user} workOrderId={job.id} readOnly={!canAddForms} canManageSafetyDelivery={canManageFieldEvidence && job.stage !== "cancelled"}
          target={formTarget} onCloseLibrary={openForms}
          loadBusiness={supportReadOnly || businessFormsOpened} loadSafety={supportReadOnly || safetyOpened}
          page={supportReadOnly ? undefined : selectedFilePage === "job-files-safety" ? "safety" : selectedFilePage === "job-files-form-library" ? "library" : "business"}
          libraryOpen={selectedFilePage === "job-files-form-library"} onLibraryOpenChange={open => open ? openFileSection("job-files-form-library") : openForms()} onChanged={refreshJobFiles} />
      </div>
      {activeTab === "files" && <>
        {canRequestPhotos && <div id="job-files-request" tabIndex={-1} hidden={!showFilePage("job-files-request")}><TradePhotoRequestPanel user={user} workOrderId={job.id} /></div>}
        <div id="job-files-archive" tabIndex={-1} hidden={!showFilePage("job-files-archive")}>
          <TradeJobFilesPanel key={`${job.revision}:${filesRevision}`} user={user} workOrderId={job.id} includeRentalReports={rentalAttached} includeHandover={supportReadOnly || !permissions} includeQuotes={canViewQuotes} includeInvoices={canViewInvoices} />
          {(supportReadOnly || !permissions) && job.handoverStatus && <TradeHandoverHistory user={user} workOrderId={job.id} />}
        </div>
      </>}
    </section>}
    {activeTab === "review" && (supportReadOnly || canManageJobs && canViewFieldEvidence && canManageFieldEvidence) && <section className="crm-job-section" aria-label="Business job review"><TradeJobReviewPanel user={user} workOrderId={job.id} onChanged={onReload} />{supportReadOnly && <TradeJobFilesPanel user={user} workOrderId={job.id} includeRentalReports={rentalAttached} includeHandover={supportReadOnly || !permissions} includeQuotes={canViewQuotes} includeInvoices={canViewInvoices} />}</section>}
    {activeTab === "schedule" && canOpenJobSchedule && <section className="crm-job-section crm-job-schedule-workspace">
      <div className="crm-job-schedule-layout">
        {!supportReadOnly && <TradeScheduleWorkspace
          user={user}
          permissions={permissions}
          variant="job"
          initialWeekStart={appointmentStartsAt.slice(0, 10)}
          focusedMemberId={jobAssigneeId}
          proposal={bookingDraftOpen && canAddJobAppointment ? {
            startsAt: appointmentStartsAt,
            appointmentType,
            workOrderId: job.id,
            serviceSiteId: appointmentSite?.id,
            addressLine1: appointmentSite?.addressLine1,
            addressLine2: appointmentSite?.addressLine2,
            addressSuburb: appointmentSite?.suburb,
            addressPostcode: appointmentSite?.postcode,
            durationMinutes: appointmentDuration,
            assigneeMemberId: jobAssigneeId,
            assigneeLabel: selectedJobAssigneeLabel,
            title: `${job.workNumber} | ${job.title}`,
          } : undefined}
          refreshNonce={jobScheduleRefreshNonce}
          proposalStatusId={proposalStatusId}
          onProposalValidation={handleProposalValidation}
          onProposalChange={bookingDraftOpen && canAddJobAppointment && !refreshing ? handleScheduleProposalChange : undefined}
          onScheduleChanged={onReload}
          onOpenJob={onOpenJob}
        />}
        <div className="crm-job-schedule-controls">
          <section className="crm-job-schedule-panel"><div className="crm-section-heading"><div><h4>Appointments</h4></div></div>{visibleJobAppointments.length ? <ol className="crm-job-appointments">{visibleJobAppointments.map((item) => <li key={item.id}><div><span>{appointmentLabels[item.appointmentType] || item.appointmentType}</span><strong>{item.title}</strong><small>{dateLabel(item.startsAt, true)} | {item.endsAt ? durationLabel(appointmentDurationMinutes(item.startsAt, item.endsAt)) : "Duration not supplied"}{item.assigneeLabel ? ` | ${item.assigneeLabel}` : ""}</small>{item.notes && <p>{item.notes}</p>}</div>{item.status === "imported" && <span>Imported</span>}{canCompleteAppointment(item) && <button type="button" disabled={item.status !== "scheduled" || busy === `appointment:${item.id}`} onClick={() => void completeAppointment(item.id)}>{item.status === "scheduled" ? "Complete" : item.status.replaceAll("_", " ")}</button>}</li>)}</ol> : <div className="crm-empty"><strong>No appointments in your schedule</strong><span>{permissions?.scheduleScope === "own" ? "Only appointments assigned to you appear here." : "Choose the worker and time below."}</span></div>}
            {bookingDraftOpen && canPrepareJobAppointment && <form className="crm-job-booking-form" onSubmit={addAppointment}><fieldset disabled={bookingControlsBlocked} aria-describedby={proposalStatusId}><label><span>Worker attending this visit</span><select value={jobAssigneeId} disabled={!canAssignJobs || refreshing || jobAssigneesLoading || appointmentBusy} onChange={(event) => { setAssignmentStatus(""); setJobAssigneeId(event.target.value); }}><option value="">Choose worker</option>{jobAssigneeId && !allowedJobAssignees.some((member) => member.id === jobAssigneeId) && <option value={jobAssigneeId}>{job.assigneeLabel || "Current assignee"}</option>}{allowedJobAssignees.map((member) => <option value={member.id} key={member.id}>{member.displayName}{member.isSelf ? " (you)" : member.isOwner ? " (owner)" : ""}</option>)}</select></label><label><span>Appointment type</span><select name="appointmentType" value={appointmentType} onChange={(event) => setAppointmentType(event.target.value)}>{Object.entries(appointmentLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label><span>Start time</span><input type="datetime-local" min={minimumStart} step="900" required value={appointmentStartsAt} onChange={(event) => setAppointmentStartsAt(event.target.value)} /></label><label className="schedule-duration"><span>Duration <strong>{durationLabel(appointmentDuration)}</strong></span><input type="range" min="15" max="480" step="15" value={appointmentDuration} onChange={(event) => setAppointmentDuration(Number(event.target.value))} /></label><label><span>Work for this visit</span><textarea name="notes" maxLength={1000} rows={3} placeholder="For example, electrician: wire the system; plumber: connect the pipework" /></label><button className="btn" disabled={bookingSubmitBlocked}>{bookingButtonLabel}</button></fieldset></form>}
            {!bookingDraftOpen && canPrepareJobAppointment && <button type="button" className="btn crm-add-another-appointment" title="Add a separate visit for each worker, at the same time or on another day" onClick={() => { setAppointmentStartsAt(nextAppointmentSlot()); setAppointmentDuration(60); setBookingDraftOpen(true); }}>Add another appointment</button>}
            {assignmentStatus && <p className="crm-status" role="status">{assignmentStatus}</p>}
            {!jobReadyForScheduling && isReleasedLead && <p className="crm-form-note">Wait for the customer to accept the current quote before adding an appointment.</p>}
            {!supportReadOnly && jobReadyForScheduling && !canPrepareJobAppointment && job.assigneeMemberId && <p className="crm-form-note">Your schedule access does not allow booking this job for its current assignee.</p>}
          </section>
        </div>
      </div>
    </section>}
    {activeTab === "tasks" && <section className="crm-job-section"><div className="crm-section-heading"><div><h4>Tasks</h4></div></div>{job.tasks.length ? <ul className="crm-task-list">{job.tasks.map((task) => <li key={task.id} className={task.status === "done" ? "done" : ""}><label><input type="checkbox" checked={task.status === "done"} disabled={isImported || !canManageJobs || busy === `task-toggle:${task.id}`} onChange={(event) => void onWorkOrder("PATCH", { action: "update_task", taskId: task.id, status: event.target.checked ? "done" : "pending" }, `task-toggle:${task.id}`, event.target.checked ? "Task completed." : "Task reopened.")} /><span>{task.title}</span></label><small>{task.dueAt ? `Due ${dateLabel(task.dueAt)}` : "No due date"}</small></li>)}</ul> : <div className="crm-empty"><strong>No tasks yet</strong><span>Add clear steps for the office or field team.</span></div>}{!isImported && canManageJobs && <form className="crm-inline-form task" onSubmit={addTask}><input name="title" required maxLength={180} placeholder="Add a task" /><input type="date" name="dueAt" aria-label="Task due date" /><button disabled={busy === `task:${job.id}`}>Add task</button></form>}</section>}
    {activeTab === "quote" && <section className="crm-job-section"><TradeQuotePanel user={user} workOrderId={job.id} available={isReleasedLead || (!isProtected && Boolean(customer) && Boolean(job.serviceSiteId))} readOnly={!canManageQuotes} canSend={canSendQuotes} onOpenPriceBook={supportReadOnly ? undefined : onOpenPriceBook} onOpenCustomer={!supportReadOnly && canViewCustomerRecords ? onOpenCustomer : undefined} onScheduleJob={canStartJobScheduling && !isReleasedLead ? () => setTab("schedule") : undefined} onChanged={onReload} /></section>}
    {activeTab === "invoice" && <section className="crm-job-section"><TradeQuickInvoicePanel user={user} workOrderId={job.id} customerName={jobCustomerName} jobTitle={job.title} readOnly={!canManageInvoices} onOpenIntegrations={permissions ? undefined : onOpenIntegrations} onChanged={onReload} />{!supportReadOnly && !permissions && !isLost && <TradeCommercialHandoffPanel user={user} workOrderId={job.id} isProtected={isProtected} hasDirectCustomer={Boolean(customer)} customerName={jobCustomerName} jobTitle={`${job.workNumber} | ${job.title}`} onOpenIntegrations={onOpenIntegrations} onChanged={onReload} />}{canManageInvoices && <details className="crm-commercial-scope crm-manual-finance"><summary>Manual totals for work without a TLink quote</summary><form className="crm-form" onSubmit={saveFinancials}><div className="crm-section-heading"><div><span>Optional fallback</span><h4>Record outside invoice totals</h4><p>Only use this when the work did not follow the accepted quote and invoice preview above.</p></div></div><div className="crm-finance-summary"><article><span>Estimate</span><strong>{money(job.estimatedValueCents)}</strong></article><article><span>Quoted</span><strong>{money(job.quotedValueCents)}</strong></article><article><span>Invoiced</span><strong>{money(job.invoicedValueCents)}</strong></article><article><span>Paid</span><strong>{money(job.paidValueCents)}</strong></article></div><div className="crm-form-grid"><label><span>Estimate amount</span><input type="number" name="estimatedValue" min="0" step="0.01" defaultValue={(job.estimatedValueCents / 100).toFixed(2)} /></label><label><span>Invoice amount</span><input type="number" name="invoicedValue" min="0" step="0.01" defaultValue={(job.invoicedValueCents / 100).toFixed(2)} /></label><label><span>Amount paid</span><input type="number" name="paidValue" min="0" step="0.01" defaultValue={(job.paidValueCents / 100).toFixed(2)} /></label><label><span>Invoice status</span><select name="invoiceStatus" defaultValue={job.invoiceStatus}><option value="not_started">Not started</option><option value="draft">Draft</option><option value="issued">Issued</option><option value="part_paid">Part paid</option><option value="paid">Paid</option><option value="overdue">Overdue</option><option value="void">Void</option></select></label><label><span>Payment due</span><input type="date" name="paymentDueAt" defaultValue={job.paymentDueAt} /></label></div><button className="btn" disabled={busy === `finance:${job.id}`}>Save outside totals</button></form></details>}</section>}
    {activeTab === "notes" && <section className="crm-job-section"><div className="crm-section-heading"><div><h4>Private job notes</h4></div></div><form className="crm-form crm-notes-summary" onSubmit={saveNotes}><fieldset disabled={!canManageJobs} style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}><div className="crm-form-grid"><label className="wide"><span>Next action</span><input name="nextAction" defaultValue={job.nextAction} maxLength={200} placeholder="What should happen next?" /></label><label className="wide"><span>Job description and instructions</span><textarea name="description" defaultValue={job.description} maxLength={3000} rows={4} /></label><label className="wide"><span>Tags</span><input name="tags" defaultValue={job.tags.join(", ")} maxLength={400} placeholder="heat pump, awaiting parts" /></label></div>{canManageJobs && <button className="btn" disabled={busy === `job-notes:${job.id}`}>Save job notes</button>}</fieldset></form>{canManageJobs && <form className="crm-inline-form note" onSubmit={addNote}><select name="noteType" aria-label="Record type"><option value="internal">Internal note</option><option value="issue">Issue to resolve</option></select><textarea name="body" required maxLength={4000} rows={3} aria-label="New note or issue" placeholder="Record a decision, update or problem" /><button disabled={busy === `note:${job.id}`}>Add record</button></form>}{job.notes.length ? <ol className="crm-notes-list">{job.notes.map((note) => <li key={note.id} className={note.noteType === "issue" ? `issue ${note.issueStatus}` : ""}><div><span>{note.noteType === "issue" ? `Issue | ${note.issueStatus}` : "Internal note"}</span><p>{note.body}</p><small>{dateLabel(note.createdAt, true)}</small></div>{canManageJobs && note.noteType === "issue" && <button type="button" disabled={busy === `issue:${note.id}`} onClick={() => void onCrm("PATCH", { action: "resolve_issue", noteId: note.id, issueStatus: note.issueStatus === "open" ? "resolved" : "open" }, `issue:${note.id}`, note.issueStatus === "open" ? "Issue resolved." : "Issue reopened.")}>{note.issueStatus === "open" ? "Resolve" : "Reopen"}</button>}</li>)}</ol> : <div className="crm-empty"><strong>No internal history yet</strong><span>Add notes as the job develops.</span></div>}</section>}
  </article>;
}

function CustomerDetail({ user, customer, sites, jobs, busy, readOnly = false, canUseSms, onOpenIntegrations, onSave, onOpenJob }: {
  user: User; customer: Customer; sites: ServiceSite[]; jobs: Job[]; busy: string; readOnly?: boolean; canUseSms: boolean; onOpenIntegrations: () => void;
  onSave: (method: "POST" | "PATCH", body: Record<string, unknown>, key: string, success: string) => Promise<boolean>;
  onOpenJob: (id: string) => void;
}) {
  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    await onSave("PATCH", { action: "update_customer", customerId: customer.id, firstName: data.get("firstName"), lastName: data.get("lastName"), businessName: data.get("businessName"), email: data.get("email"), phone: data.get("phone"), ...addressFormPayload(data), tags: data.get("tags"), privateNotes: data.get("privateNotes") }, `customer:${customer.id}`, "Customer account saved.");
  }
  const customerKind = customer.customerType === "business" ? "Business customer" : "Residential customer";
  return <section className={`crm-customer-detail ${registerStyles.customerEditor}`}>
    <header><div><span>{customer.customerNumber}</span><h3>{customer.displayName}</h3><small>{customerKind}</small></div><div className="crm-customer-header-actions"><strong>Private installer record</strong><div className="crm-customer-contact-actions">{customer.phone && <a className="crm-customer-call-action" href={phoneHref(customer.phone)}>Call {customer.phone}</a>}{customer.email && <TradeCustomerEmailComposer user={user} customerId={customer.id} recipient={customer.email} recipientName={customer.displayName} label="Email customer" className="crm-customer-email-action" />}</div></div></header>
    <fieldset className={registerStyles.customerFieldset} disabled={readOnly}>
    {canUseSms && <TradeCustomerSmsPanel user={user} customerId={customer.id} onOpenIntegrations={onOpenIntegrations} />}

    <details className={registerStyles.customerPanel} open>
      <summary><span><strong>Customer details</strong><small>Name, contact information and main address</small></span><b>{readOnly ? "View" : "Edit"}</b></summary>
      <div className={registerStyles.panelBody}>
        <form className={registerStyles.customerForm} onSubmit={saveAccount}>
          <div className={registerStyles.customerFormGrid}>
            <label><span>First name</span><input name="firstName" defaultValue={customer.firstName} maxLength={80} autoComplete="given-name" /></label>
            <label><span>Last name</span><input name="lastName" defaultValue={customer.lastName} maxLength={80} autoComplete="family-name" /></label>
            <label><span>Business name</span><input name="businessName" defaultValue={customer.businessName} maxLength={140} autoComplete="organization" /></label>
            <label className={registerStyles.spanTwo}><span>Email</span><input type="email" name="email" defaultValue={customer.email} maxLength={180} autoComplete="email" /></label>
            <label><span>Phone</span><input type="tel" name="phone" defaultValue={customer.phone} maxLength={40} inputMode="tel" autoComplete="tel" /></label>
            <CrmAddressFields user={user} initialValue={customer} />
            <label className={registerStyles.wideField}><span>Tags</span><input name="tags" defaultValue={customer.tags.join(", ")} placeholder="VIP, property manager, preferred customer" /></label>
            <label className={registerStyles.wideField}><span>Private account notes</span><textarea name="privateNotes" defaultValue={customer.privateNotes} rows={4} maxLength={2000} /></label>
          </div>
          {!readOnly && <div className={registerStyles.formActions}><button disabled={busy === `customer:${customer.id}`}>{busy === `customer:${customer.id}` ? "Saving..." : "Save customer"}</button></div>}
        </form>
        <p className={registerStyles.recordDates}>Created {dateLabel(customer.createdAt)} | Last updated {dateLabel(customer.updatedAt, true)}</p>
      </div>
    </details>

    <details className={registerStyles.customerPanel}>
      <summary><span><strong>Jobs</strong><small>Work linked to this customer</small></span><b>{jobs.length}</b></summary>
      <div className={registerStyles.panelBody}>{jobs.length ? <div className={registerStyles.customerJobs}>{jobs.map((job) => <button type="button" key={job.id} onClick={() => onOpenJob(job.id)}><span>{job.workNumber}</span><strong>{job.title}</strong><small>{sites.find((site) => site.id === job.serviceSiteId)?.siteLabel || "Site not selected"} | {pipelineLabels[job.pipelineStage] || job.pipelineStage} | {job.scheduledStart ? `Scheduled ${dateLabel(job.scheduledStart)}` : `Created ${dateLabel(job.createdAt)}`}</small></button>)}</div> : <p className={registerStyles.emptyMessage}>No jobs linked yet.</p>}</div>
    </details>
  </fieldset></section>;
}

function CustomerQa({ customerId, jobs, target }: {
  customerId: string; jobs: Job[]; target?: TLinkCommandTarget;
}) {
  const eligibleJobs = jobs.filter(job => job.crmCustomerId === customerId && job.sourceType === "public_lead"
    && job.customerSource === "public_lead_released" && job.recordStatus !== "archived");
  const section = useRef<HTMLDetailsElement | null>(null);
  const entries = useRef<Record<string, HTMLDetailsElement | null>>({});
  const applied = useRef<number | null>(null);
  const targetId = target?.kind === "customer" && target.id === customerId && target.customerSection === "qa" ? target.workOrderId : undefined;
  const matchedId = eligibleJobs.find(job => job.id === targetId)?.id;
  useEffect(() => {
    if (!target || !matchedId || applied.current === target.nonce) return;
    const entry = entries.current[matchedId];
    if (!section.current || !entry) return;
    section.current.open = true; entry.open = true;
    entry.scrollIntoView({ behavior: "smooth", block: "start" });
    entry.querySelector("summary")?.focus({ preventScroll: true });
    applied.current = target.nonce;
  }, [matchedId, target]);
  if (!eligibleJobs.length) return null;
  return <details ref={section} className={registerStyles.customerPanel}>
    <summary><span><strong>Customer Q&amp;A</strong><small>Shared questions, answers and files for TLink enquiries</small></span><b>{eligibleJobs.length}</b></summary>
    <div className={registerStyles.panelBody}>
      {targetId && !matchedId && <p className={registerStyles.emptyMessage}>This conversation is no longer available in this customer record.</p>}
      {eligibleJobs.map(job => <CustomerQaJob key={job.id} job={job} questionId={targetId === job.id ? target?.questionId : undefined} navigationNonce={target?.nonce} register={element => { entries.current[job.id] = element; }} />)}
    </div>
  </details>;
}

function CustomerQaJob({ job, register, questionId, navigationNonce }: { job: Job; register: (element: HTMLDetailsElement | null) => void; questionId?: string; navigationNonce?: number }) {
  const [opened, setOpened] = useState(false);
  return <details ref={register} className={registerStyles.customerPanel} onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary><span><strong>{job.workNumber} | {job.title}</strong><small>Shared customer conversation</small></span></summary>
    {opened && <TradeCustomerHubPanel workOrderId={job.id} questionId={questionId} navigationNonce={navigationNonce} />}
  </details>;
}
