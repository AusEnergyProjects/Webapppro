import { FieldOfficialAssessmentWizard } from './FieldVeuElectricalAssessmentWizard';

export function FieldSafetyCheckWizard(props: {
  workOrderId: string; recordId: string; online: boolean;
  onRevision?: (recordId: string) => void;
  onReturnToJob: () => void; onChanged: () => Promise<void>;
}) {
  return <FieldOfficialAssessmentWizard {...props} service="safety" />;
}
