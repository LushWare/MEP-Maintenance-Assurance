/**
 * Procedure document as the web edits it (maintenance-procedure.schema.json). The services are
 * the authority: they validate and check every save; these types only help the editor.
 */
export interface Condition { option: string; in: string[] }
/** Applies only when an earlier SELECTION or MULTI_SELECT step is answered with one of the values. */
export interface AnswerCondition { stepKey: string; in: string[] }
export interface ProcStep {
  key: string; title: string; instruction: string; stepType: string; required: boolean; safetyCritical?: boolean; condition?: Condition;
  showWhen?: AnswerCondition; dateMode?: string; minSelections?: number; scan?: { format?: string; mustMatch?: string };
  options?: { value: string; label: string; defect?: string }[];
  measurement?: { measurementKey: string; parameterKey?: string; quantity: string; unit: string; phase: string; methods: string[]; telemetryWindowSeconds?: number; operatingCondition?: string; instrumentToolKey?: string };
  evidence?: { kind: string; minCount: number; label: string }[];
  onDefect?: string;
  oemValueKeys?: string[];
}
export interface ProcSection { key: string; title: string; phase: string; condition?: Condition; showWhen?: AnswerCondition; steps: ProcStep[] }
export interface ProcDoc {
  schema: string; procedureKey: string; version: string; status: string; title: string; objective: string; illustrative: boolean;
  equipmentTypes: string[]; componentTypes?: string[]; requirementKeys: string[]; triggers?: unknown[]; competency: string[]; estimatedDurationMinutes?: number | null;
  tools: { key: string; label: string; calibrationRequired: boolean; condition?: Condition }[];
  materials?: unknown[];
  safety: { isolationRequired: boolean; lockoutTagoutRequired?: boolean; permitsRequired?: string[]; hazards: string[]; precautions: string[]; ppe: string[]; siteRulesApply?: boolean };
  oemValuesRequired?: unknown[];
  sections: ProcSection[];
  acceptanceCriteria: { criterionKey: string; label: string; kind: string; significance: string; [k: string]: unknown }[];
  verification: { supervisorReviewRequired: boolean; engineeringReview: string; postTelemetryWindowSetting?: string };
  references: { referenceKey: string; section?: string; note?: string }[];
  [k: string]: unknown;
}

export interface Issue { level: 'ERROR' | 'WARNING'; path: string; message: string }

export interface ProcedureVersionDetail {
  id: string; version: string; status: string; scope: 'TENANT' | 'PLATFORM'; document: ProcDoc; documentSha256: string; changeNote: string | null;
  basedOn: { id: string; version: string; status: string; scope: string } | null;
  createdBy: string | null; createdAt: string; updatedBy: string | null; updatedAt: string | null; submittedBy: string | null; submittedAt: string | null;
  approvedBy: string | null; approvedAt: string | null; contributors: string[];
  procedure: { id: string; procedureKey: string; title: string; equipmentTypes: string[] };
  versions: { id: string; version: string; status: string; createdAt: string; createdBy: string | null; submittedAt: string | null; approvedAt: string | null; approvedBy: string | null; changeNote: string | null }[];
  approvals: { id: string; decision: string; decidedBy: string; decidedAt: string; comment: string | null; subjectSha256: string | null }[];
  usage: { inspections: number; records: number };
  issues: Issue[];
  references: { referenceKey: string; id: string | null; title: string | null; status: string }[];
  workflow: {
    editable: boolean; submitProblems: string[]; approveProblems: string[]; canWithdraw: boolean; canDelete: boolean; canAdopt: boolean;
    canCreateVersion: boolean; openVersionId: string | null; excludedApprovers: string[];
  };
}

export const STEP_TYPES = ['SAFETY_GATE', 'INSTRUCTION', 'CHECK', 'SELECTION', 'MULTI_SELECT', 'MEASUREMENT', 'TEXT', 'DATE', 'SCAN', 'PHOTO', 'FILE', 'SIGNOFF'] as const;
export const CHOICE_TYPES = ['SELECTION', 'MULTI_SELECT'];
export const PHASES = ['PREPARATION', 'PRE_MEASUREMENT', 'INSPECTION', 'EXECUTION', 'POST_MEASUREMENT', 'CLOSE_OUT'] as const;
export const MEASUREMENT_PHASES = ['PRE', 'DURING', 'POST'] as const;
export const METHODS = ['MANUAL_INSTRUMENT', 'TELEMETRY_WINDOW', 'BMS_READING', 'VFD_READING'] as const;
export const QUANTITIES = [
  'temperature', 'relative_humidity', 'differential_pressure', 'pressure', 'electric_current', 'voltage', 'power', 'energy', 'vibration_velocity_rms',
  'vibration_acceleration_rms', 'rotational_speed', 'frequency', 'volume_flow', 'air_velocity', 'position_percent', 'state', 'runtime', 'count', 'dimensionless',
] as const;
export const ON_DEFECT = ['RAISE_FINDING', 'STOP_AND_ESCALATE', 'CONTINUE'] as const;
export const DEFECTS = ['NONE', 'MINOR', 'MAJOR', 'CRITICAL'] as const;
export const EVIDENCE_KINDS = ['PHOTO', 'DOCUMENT', 'SIGNATURE'] as const;
export const ENGINEERING_REVIEW = ['ALWAYS', 'ON_FAILURE_OR_INCONCLUSIVE', 'NEVER'] as const;

export const STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', IN_REVIEW: 'Under review', APPROVED: 'Published', SUPERSEDED: 'Superseded', RETIRED: 'Archived', REJECTED: 'Rejected' };
