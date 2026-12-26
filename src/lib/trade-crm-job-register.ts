import {
  deriveTradeJobLifecycle,
  deriveTradeJobLifecycleStatus,
  TRADE_JOB_LIFECYCLE_STATUSES,
  type TradeJobAuditOutcome,
  type TradeJobLifecycleInput,
} from "./trade-job-lifecycle.ts";

export const JOB_REGISTER_OPERATIONAL_STATUSES = TRADE_JOB_LIFECYCLE_STATUSES;

export type JobRegisterOperationalStatus =
  typeof JOB_REGISTER_OPERATIONAL_STATUSES[number];

export const JOB_REGISTER_COLUMN_KEYS = [
  "jobId",
  "actions",
  "firstName",
  "lastName",
  "contactNumber",
  "email",
  "streetAddress",
  "postcode",
  "suburb",
  "state",
  "assignedWorker",
  "scheduleDate",
  "createdDate",
  "operationalStatus",
  "customerBilling",
  "invoicePayment",
  "quoteTotalExGst",
  "stc",
  "veec",
  "esc",
  "otherCertificates",
  "service",
] as const;

export type JobRegisterCertificates = {
  state: "pending" | "recorded";
  stc: number;
  veec: number;
  esc: number;
  other: number;
};

export type JobRegisterRecord = {
  jobId: string;
  firstName: string;
  lastName: string;
  contactNumber: string;
  email: string;
  streetAddress: string;
  postcode: string;
  suburb: string;
  state: string;
  assignedWorker: string;
  scheduleDate: string;
  createdDate: string;
  operationalStatus: JobRegisterOperationalStatus;
  auditOutcome: TradeJobAuditOutcome | null;
  quoteTotalExGstCents: number | null;
  certificates: JobRegisterCertificates;
  importedVeecCount: number | null;
  service: string;
  quoteStatus: string;
  updatedAt: string;
};

export type JobRegisterProjectionInput = {
  jobId: unknown;
  firstName?: unknown;
  lastName?: unknown;
  contactNumber?: unknown;
  email?: unknown;
  addressLine1?: unknown;
  addressLine2?: unknown;
  postcode?: unknown;
  suburb?: unknown;
  state?: unknown;
  assigneeMemberId?: unknown;
  assignedWorker?: unknown;
  importedWorkerLabel?: unknown;
  scheduleDate?: unknown;
  createdAt?: unknown;
  workStage?: unknown;
  pipelineStage?: unknown;
  hasProgress?: unknown;
  auditOutcome?: unknown;
  authoritativeStatus?: unknown;
  certificates?: Partial<Record<"stc" | "veec" | "esc" | "other", unknown>>;
  importedVeecCount?: unknown;
  service?: unknown;
  quoteStatus?: unknown;
  quoteTotalExGstCents?: unknown;
  updatedAt?: unknown;
  canViewCustomer: boolean;
};

export const JOB_REGISTER_CUSTOMER_CONTEXT_SQL = "w.source_type <> 'opportunity' AND COALESCE(d.customer_source, '') <> 'platform_private'";

export function protectedJobCustomerText(expression: string) {
  return `CASE WHEN ${JOB_REGISTER_CUSTOMER_CONTEXT_SQL} THEN COALESCE(${expression}, '') ELSE '' END`;
}

const streetTypes = [
  ["road", "rd"], ["street", "st"], ["avenue", "ave"], ["drive", "dr"], ["lane", "ln"],
  ["court", "ct"], ["place", "pl"], ["crescent", "cres"], ["highway", "hwy"], ["parade", "pde"],
  ["terrace", "tce"], ["boulevard", "blvd"], ["circuit", "cct"], ["close", "cl"],
];

// A single bound JSON value keeps the query size independent of the number of
// words. Each word must occur on this job, in any order, with literal punctuation
// in email addresses. Never include a contact in the index for a protected job.
export function jobRegisterSearch(search: string, fields: string) {
  const normalized = search.trim().toLowerCase().replace(/['’]/g, "");
  const digits = /^[+\d\s().-]+$/.test(normalized) ? normalized.replace(/\D/g, "") : "";
  let terms: string[][];
  if (digits.length >= 6) {
    terms = [[digits]];
    if (/^0[23478]/.test(digits)) terms[0].push("61" + digits.slice(1));
    if (/^61[23478]/.test(digits)) terms[0].push("0" + digits.slice(2));
  } else {
    terms = normalized.split(/\s+/).flatMap(part => part.includes("@") ? [part] : part.split(/[,./-]+/))
      .filter(Boolean).map(word => streetTypes.find(pair => pair.includes(word)) || [word]);
  }
  if (!terms.length) terms = [[search]];
  // A field appointment can use the active site's phone in preference to the
  // account phone. Match that same number without searching unrelated contacts.
  const sitePhone = digits ? protectedJobCustomerText(`(SELECT cc.phone FROM trade_crm_site_contacts sc
    JOIN trade_crm_customer_contacts cc ON cc.id = sc.customer_contact_id AND cc.firebase_uid = sc.firebase_uid
    WHERE sc.service_site_id = ss.id AND sc.firebase_uid = w.firebase_uid AND cc.customer_id = c.id
      AND sc.record_status = 'active' AND cc.record_status = 'active' AND cc.phone <> ''
    ORDER BY sc.is_primary DESC, sc.created_at LIMIT 1)`) : "''";
  const phone = `${protectedJobCustomerText("c.phone")} || '|' || ${sitePhone}`;
  const sql = `EXISTS (
    SELECT 1 FROM (SELECT LOWER(REPLACE(REPLACE(
      ${fields} || ' ' || REPLACE(COALESCE(w.work_number, ''), '-', '') || ' ' ||
      REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${phone}, ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''),
      '''', ''), '’', '')) AS job_text LIMIT 1)
    WHERE NOT EXISTS (SELECT 1 FROM json_each(?) term
      WHERE NOT EXISTS (SELECT 1 FROM json_each(term.value) alternative
        WHERE instr(job_text, alternative.value) > 0))
  )`;
  return { sql, terms: JSON.stringify(terms) };
}

const text = (value: unknown) => String(value || "").trim();

function count(value: unknown) {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : 0;
}

export function deriveJobRegisterOperationalStatus(input: TradeJobLifecycleInput): JobRegisterOperationalStatus {
  return deriveTradeJobLifecycleStatus(input);
}

export function projectJobRegisterRecord(input: JobRegisterProjectionInput): JobRegisterRecord {
  const certificates: JobRegisterCertificates = {
    state: "pending",
    stc: count(input.certificates?.stc),
    veec: count(input.certificates?.veec),
    esc: count(input.certificates?.esc),
    other: count(input.certificates?.other),
  };
  const certifiedQuantity = certificates.stc + certificates.veec + certificates.esc + certificates.other;
  if (certifiedQuantity > 0) certificates.state = "recorded";
  const customer = input.canViewCustomer;
  const lifecycle = deriveTradeJobLifecycle({
    workStage: input.workStage,
    pipelineStage: input.pipelineStage,
    scheduleDate: input.scheduleDate,
    hasProgress: input.hasProgress,
    auditOutcome: input.auditOutcome,
    authoritativeStatus: input.authoritativeStatus,
  });
  return {
    jobId: text(input.jobId),
    firstName: customer ? text(input.firstName) : "",
    lastName: customer ? text(input.lastName) : "",
    contactNumber: customer ? text(input.contactNumber) : "",
    email: customer ? text(input.email) : "",
    streetAddress: customer
      ? [text(input.addressLine1), text(input.addressLine2)].filter(Boolean).join(", ")
      : "",
    postcode: customer ? text(input.postcode) : "",
    suburb: customer ? text(input.suburb) : "",
    state: customer ? text(input.state).toUpperCase() : "",
    assignedWorker: text(input.assigneeMemberId) ? text(input.assignedWorker) || "Assigned"
      : customer && text(input.importedWorkerLabel) ? `${text(input.importedWorkerLabel)} (Imported)` : "Unassigned",
    scheduleDate: text(input.scheduleDate),
    createdDate: text(input.createdAt),
    operationalStatus: lifecycle.status,
    auditOutcome: lifecycle.auditOutcome,
    quoteTotalExGstCents: input.quoteTotalExGstCents === null || input.quoteTotalExGstCents === undefined
      ? null
      : Math.max(0, Math.round(Number(input.quoteTotalExGstCents) || 0)),
    certificates,
    importedVeecCount: customer && typeof input.importedVeecCount === "number"
      && Number.isSafeInteger(input.importedVeecCount) && input.importedVeecCount >= 0
      ? input.importedVeecCount : null,
    service: text(input.service),
    quoteStatus: text(input.quoteStatus),
    updatedAt: text(input.updatedAt),
  };
}
