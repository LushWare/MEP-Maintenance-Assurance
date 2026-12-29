/** Shapes returned by assurance-service GET /v1/records/:id/inspection. */

export interface ProcedureStep {
  key: string;
  title: string;
  instruction: string;
  stepType: 'SAFETY_GATE' | 'INSTRUCTION' | 'CHECK' | 'SELECTION' | 'MULTI_SELECT' | 'MEASUREMENT' | 'TEXT' | 'DATE' | 'SCAN' | 'PHOTO' | 'FILE' | 'SIGNOFF';
  required: boolean;
  safetyCritical?: boolean;
  showWhen?: AnswerCondition;
  dateMode?: 'DATE' | 'DATETIME';
  minSelections?: number;
  scan?: { format?: 'QR' | 'BARCODE' | 'ANY'; mustMatch?: 'ASSET_TAG' };
  options?: { value: string; label: string; defect?: string }[];
  measurement?: {
    measurementKey: string;
    parameterKey?: string;
    quantity: string;
    unit: string;
    phase: 'PRE' | 'DURING' | 'POST';
    methods: string[];
    telemetryWindowSeconds?: number;
    operatingCondition?: string;
  };
  evidence?: { kind: 'PHOTO' | 'DOCUMENT' | 'SIGNATURE'; minCount: number; label: string }[];
  onDefect?: 'STOP_AND_ESCALATE' | 'RAISE_FINDING' | 'CONTINUE';
}

export interface AnswerCondition { stepKey: string; in: string[] }

export interface Section { key: string; title: string; phase: string; showWhen?: AnswerCondition; steps: ProcedureStep[] }

export type AnswerValue = string | number | boolean | string[] | null;

export type Activity = { active: true } | { active: false; undetermined: boolean; reason: string };
export interface FormActivity { sections: Record<string, Activity>; steps: Record<string, Activity> }

export interface SyncItemResult {
  clientMutationId: string;
  type: 'RESPONSE' | 'MEASUREMENT' | 'EVIDENCE';
  stepKey: string | null;
  capturedAt: string;
  status: 'APPLIED' | 'REPLAYED' | 'REJECTED' | 'CONFLICT';
  message?: string;
}

export interface Criterion {
  criterionKey: string;
  label: string;
  kind: string;
  significance: 'PRIMARY' | 'SECONDARY';
  procedural: boolean;
  result: 'PASS' | 'FAIL' | 'NOT_EVALUABLE' | 'PENDING' | 'NOT_APPLICABLE';
  preValue: number | null;
  postValue: number | null;
  limitValue: number | null;
  limitSource: { kind: string; key: string; version: number } | null;
  explanation: string;
}

export interface Procedural { complete: boolean; missingSteps: string[]; missingEvidence: string[]; openDefects: { stepKey: string; defect: string; description?: string }[] }

export interface InspectionView {
  record: {
    id: string; recordNumber: string; assetId: string;
    executionStatus: string; verificationStatus: string; outcomeStatus: string; assuranceStatus: string;
    engineeringReviewRequired: boolean; engineeringReviewedBy: string | null; engineeringReviewedAt: string | null;
    performedBy: string[]; telemetryWindowEndsAt: string | null; sealedAt: string | null;
    procedure: { version: string; status: string; procedure: { procedureKey: string; title: string } };
  };
  signOffStatement: string;
  latestEvaluation: {
    id: string; trigger: string; evaluatedAt: string; outcome: string; outcomeExplanation: string; suggestedVerificationStatus: string;
    engineeringReviewRequired: boolean; caveats: string[]; inputsSha256: string; engineVersion: string;
    criteria: { criteria: Criterion[]; procedural: Procedural };
  } | null;
  inspection: {
    id: string; status: 'NOT_STARTED' | 'IN_PROGRESS' | 'SUBMITTED' | 'RETURNED' | 'LOCKED';
    configuration: Record<string, string>; sections: Section[];
    startedAt: string | null; startedBy: string | null; submittedAt: string | null; submittedBy: string | null;
  } | null;
  inputs: {
    responses: Record<string, { completed: boolean; value: AnswerValue; notes?: string | null; revision: number; respondedBy: string; respondedAt: string; evidence?: Record<string, number> }>;
    measurements: Record<string, { value: number; unit: string; uncertainty?: number | null; method?: string; revision: number; phase: string; measuredAt: string; sampleCount: number | null; telemetryWindowStart: string | null; telemetryWindowEnd: string | null }>;
    findings: { id: string; stepKey: string; defect: string; resolved: boolean; description?: string; resolvedBy: string | null; resolutionNote: string | null; createdAt: string }[];
  } | null;
  activity: FormActivity | null;
  evidence: { id: string; stepKey: string | null; kind: string; mimeType: string; sizeBytes: number; sha256: string; capturedAt: string; capturedBy: string }[];
  preview: { procedural: Procedural; criteria: Criterion[]; outcome: string; outcomeExplanation: string; caveats: string[]; engineeringReviewRequired: boolean } | null;
  window: { endsAt: string | null; status: 'NOT_STARTED' | 'PENDING' | 'COMPLETE' | 'UNAVAILABLE'; detail: string } | null;
}
