import type { CreditexPermission } from "./creditex-permissions";

export const CREDITEX_WORKSPACE_TABS = [
  "home", "connect", "wattzun", "tasks", "settings", "cases", "operations", "submissions", "sources",
  "forms", "onboarding", "compliance-questions", "governance", "team", "customers", "map", "calculator", "profile",
] as const;
export type CreditexWorkspaceTab = typeof CREDITEX_WORKSPACE_TABS[number];

/** Display and link eligibility only. Each API still enforces its own access checks. */
export function canOpenCreditexWorkspace(tab: string, member: {role: string; governanceIdentityVerified?: boolean},
  permitted: (key: CreditexPermission) => boolean): tab is CreditexWorkspaceTab {
  switch (tab) {
    case "home": case "profile": case "settings": case "wattzun": case "calculator": return true;
    case "cases": case "operations": return permitted("jobs");
    case "connect": return permitted("customers") || permitted("messages");
    case "map": return permitted("customers") || permitted("jobs");
    case "team": return permitted("team_details") || permitted("team_access");
    case "forms": return permitted("jobs") || permitted("forms");
    case "tasks": case "submissions": case "customers": return permitted(tab);
    case "sources": return permitted("governance");
    case "governance": return member.role === "admin" && permitted("governance");
    case "onboarding": return Boolean(member.governanceIdentityVerified) && ["admin", "reviewer"].includes(member.role) && permitted("governance");
    case "compliance-questions": return ["admin", "reviewer"].includes(member.role) && permitted("forms");
    default: return false;
  }
}

export function creditexWorkspaceFromSearch(search: string): CreditexWorkspaceTab | null {
  const params = new URLSearchParams(search);
  const tabs = params.getAll("workspace");
  if (params.has("invite") || tabs.length > 1 || (params.has("intentId") && !creditexAuditFromSearch(search))) return null;
  return tabs.length ? CREDITEX_WORKSPACE_TABS.find(tab => tab === tabs[0]) ?? null : "home";
}

const AUDIT_ID = /^[A-Za-z0-9:_-]{1,180}$/;
const PANELS = ["creditex-full-audit-title", "audit-records", "audit-files", "audit-requirements", "audit-findings"] as const;
export type CreditexAuditPanel = typeof PANELS[number];

export function creditexAuditPanelFromHash(hash: string): CreditexAuditPanel | null {
  return PANELS.find(panel => hash === `#${panel}`) ?? null;
}

/** A link selects an audit view only. Current job, role and assignment gates remain authoritative. */
export function creditexAuditFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.getAll("workspace").length !== 1 || params.get("workspace") !== "cases"
    || params.getAll("intentId").length !== 1) return null;
  const intentId = params.get("intentId");
  return intentId && AUDIT_ID.test(intentId) ? intentId : null;
}

export function creditexAuditHref(intentId: string, panel: CreditexAuditPanel = "creditex-full-audit-title"): string {
  if (!AUDIT_ID.test(intentId)) throw new Error("Choose a valid Creditex audit.");
  return `/creditex/compliance?workspace=cases&intentId=${encodeURIComponent(intentId)}#${panel}`;
}
