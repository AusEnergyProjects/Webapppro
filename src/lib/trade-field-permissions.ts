import type { TeamAccess } from "./trade-team-server";

/** UI projection only. Every write still rechecks the current Team grant. */
export function tradeFieldPermissions(access: TeamAccess) {
  const viewForms = access.isOwner || access.canViewFieldEvidence;
  const editForms = viewForms && (access.isOwner || access.canManageFieldEvidence);
  return {
    canViewJobForms: viewForms,
    canEditJobForms: editForms,
    canIssueAssignedReports: editForms && (access.isOwner || access.canRunReports),
    jobScope: access.isOwner ? "team" : access.jobScope,
    canCreateJobs: access.isOwner || access.canCreateJobs,
    canAssignJobs: access.isOwner || (access.canAssignJobs && access.canRescheduleJobs && ((access.jobScope === "team" && access.scheduleScope === "team") || access.crewLead === true)),
    canViewQuotes: access.isOwner || access.canViewQuotes,
    canManageQuotes: access.isOwner || (access.canViewQuotes && access.canManageQuotes),
    // Standalone quotes create a job and search across the business.
    canCreateQuickQuotes: access.isOwner || (access.jobScope === "team" && access.canCreateJobs && access.canViewQuotes && access.canManageQuotes),
    canSendQuotes: access.isOwner || (access.canViewQuotes && access.canManageQuotes && access.canSendQuotes),
    canViewInvoices: access.isOwner || access.canViewInvoices,
    canManageInvoices: access.isOwner || (access.canViewInvoices && access.canManageInvoices),
    canViewPriceBook: access.isOwner || access.canViewPriceBook,
    canManagePriceBook: access.isOwner || (access.canViewPriceBook && access.canManagePriceBook),
    canApplyDiscounts: access.isOwner || access.canApplyDiscounts,
  };
}
