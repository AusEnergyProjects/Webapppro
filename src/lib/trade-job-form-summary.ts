export type JobFormSummary = {
  key: string;
  safetyKind?: string;
  removalKey: string;
  title: string;
  source: string;
  recordedAt: string;
  status: string;
  revision: number;
  amendmentNumber: number;
  versionNumber?: number;
  removed: boolean;
};
export type JobFormIndex = {
  workOrderId: string;
  forms: JobFormSummary[];
  businessReportRecipient?: string;
  hasActivities: boolean;
  canManage: boolean;
};
