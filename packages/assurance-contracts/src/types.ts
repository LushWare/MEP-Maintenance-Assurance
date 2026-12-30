/**
 * TypeScript mirror of the JSON Schemas in ../schemas. The schemas are the
 * authority (they are what the validators enforce); these types exist so the
 * core library and services can be written against them. Keep in step:
 * test/contracts.test.ts fails when content stops validating.
 */

export type ApprovalStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'SUPERSEDED' | 'RETIRED' | 'REJECTED';

export type LimitLevel =
  | 'design'
  | 'expected_min'
  | 'expected_max'
  | 'warning_low'
  | 'warning_high'
  | 'critical_low'
  | 'critical_high';

export const LIMIT_LEVELS: readonly LimitLevel[] = [
  'design', 'expected_min', 'expected_max', 'warning_low', 'warning_high', 'critical_low', 'critical_high',
];

export type Quantity =
  | 'temperature' | 'relative_humidity' | 'differential_pressure' | 'pressure' | 'electric_current'
  | 'voltage' | 'power' | 'energy' | 'vibration_velocity_rms' | 'vibration_acceleration_rms'
  | 'rotational_speed' | 'frequency' | 'volume_flow' | 'air_velocity' | 'position_percent'
  | 'state' | 'runtime' | 'count' | 'dimensionless';

export type DataSourceKind = 'SENSOR' | 'BMS' | 'VFD' | 'PLC' | 'MANUAL' | 'DERIVED';

export interface SourceReference { referenceKey: string; section?: string; note?: string }

export interface ConfigurationCondition { option: string; in: string[] }

/** Applies only when an earlier SELECTION or MULTI_SELECT step is answered with one of the values. */
export interface AnswerCondition { stepKey: string; in: string[] }

export interface Approval { approvedBy: string; approvedAt: string; approverRole?: string }

// ---------------------------------------------------------------- templates

export interface EquipmentTemplate {
  schema: 'hvactor.assurance.equipment-template/v1';
  templateKey: string;
  version: string;
  status: ApprovalStatus;
  equipmentType: string;
  title: string;
  description?: string;
  illustrative: boolean;
  configurationOptions?: { key: string; label: string; values: string[]; default?: string; description?: string }[];
  operatingModes: { key: string; label: string; description?: string }[];
  components: TemplateComponent[];
  specificationFields: TemplateSpecificationField[];
  parameters: TemplateParameter[];
  sensorSlots: TemplateSensorSlot[];
  settings?: TemplateSetting[];
  maintenanceCategories: string[];
  inspectionCategories: string[];
  procedureKeys?: string[];
  ruleKeys?: string[];
  sourceReferences?: SourceReference[];
}

export interface TemplateComponent {
  key: string;
  componentType: string;
  label: string;
  parentKey?: string;
  condition?: ConfigurationCondition;
  description?: string;
}

export interface TemplateSpecificationField {
  key: string;
  label: string;
  group: 'identity' | 'performance' | 'electrical' | 'mechanical' | 'filtration' | 'thermal' | 'hydraulic' | 'controls' | 'limits_oem';
  componentKey?: string;
  dataType: 'number' | 'string' | 'boolean' | 'enum' | 'date';
  unit?: string;
  enumValues?: string[];
  condition?: ConfigurationCondition;
  required?: false;
  helpText?: string;
}

export interface TemplateParameter {
  key: string;
  name: string;
  quantity: Quantity;
  unit: string;
  componentKey?: string;
  operatingModes?: string[];
  expectedSources: DataSourceKind[];
  derivation?: { operator: 'difference' | 'sum' | 'ratio'; operands: [string, string] };
  limitsPolicy: 'REQUIRES_APPROVAL' | 'NONE';
  condition?: ConfigurationCondition;
  description?: string;
}

export interface TemplateSensorSlot {
  key: string;
  parameterKey: string;
  classification: 'MANDATORY' | 'OPTIONAL' | 'FUTURE';
  measurementPoint: string;
  acceptableSources: Exclude<DataSourceKind, 'DERIVED'>[];
  recommendedSignal?: string;
  condition?: ConfigurationCondition;
  rationale: string;
}

export interface TemplateSetting {
  key: string;
  label: string;
  unit: string;
  purpose: string;
  requiresApproval: true;
  typicalSource?: string;
  condition?: ConfigurationCondition;
}

// ---------------------------------------------------------------- rules

export type Comparator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';

export type Operand =
  | { input: string }
  | { limit: { parameterKey?: string; level: LimitLevel } }
  | { setting: string }
  | { constant: { value: number | string | boolean; unit?: string; rationale: string } }
  /** A statistic of the asset's APPROVED baseline for the parameter (Phase 4). */
  | { baseline: { parameterKey?: string; statistic: BaselineStatistic } };

/** Statistics a baseline records (equipment_baselines.statistics). */
export const BASELINE_STATISTICS = ['mean', 'stdDev', 'min', 'max', 'p05', 'p50', 'p95'] as const;
export type BaselineStatistic = (typeof BASELINE_STATISTICS)[number];
export const BASELINE_KINDS = ['COMMISSIONING', 'POST_MAINTENANCE', 'HISTORICAL'] as const;
export type BaselineKind = (typeof BASELINE_KINDS)[number];

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { compare: { left: Operand; op: Comparator; right: Operand } }
  | { outsideRange: { input: string; low: Operand; high: Operand } }
  | { trend: { input: string; windowSeconds: number; minSamples: number; op: Comparator; right: Operand } }
  /** Change over the window from a least-squares fit: end minus start (ABSOLUTE) or relative to the start (PERCENT). */
  | { change: { input: string; method: 'ABSOLUTE' | 'PERCENT'; windowSeconds: number; minSamples: number; op: Comparator; right: Operand } }
  /** The input's value against the approved baseline mean: in standard deviations, percent or input units. */
  | { deviation: { input: string; measure: 'SIGMA' | 'PERCENT' | 'ABSOLUTE'; direction: 'ABOVE' | 'BELOW' | 'EITHER'; op: Comparator; right: Operand } }
  | { elapsedSince: { requirementKey: string; unit: 'days' | 'hours'; op: Comparator; right: Operand } }
  | { runtimeSince: { requirementKey: string; op: Comparator; right: Operand } }
  | { cyclesSince: { requirementKey: string; parameterKey?: string; op: Comparator; right: Operand } }
  | { eventSince: { requirementKey: string; eventTypes: AssetEventType[]; componentTypes?: string[]; op?: Comparator; right?: Operand } }
  | { state: { input: string; op: 'eq' | 'neq'; value: string | boolean | number } };

export type RuleType =
  | 'THRESHOLD' | 'OPERATING_RANGE' | 'TIME_BASED' | 'RUNTIME_BASED' | 'CYCLE_BASED' | 'EVENT_BASED' | 'CONDITION_BASED' | 'TREND' | 'MULTI_PARAMETER';

/** Recorded asset events (asset_events) that event-based rules react to. */
export const ASSET_EVENT_TYPES = ['EQUIPMENT_FAULT', 'ABNORMAL_SHUTDOWN', 'COMPONENT_REPLACED', 'COMMISSIONED', 'RECOMMISSIONED', 'MAJOR_REPAIR'] as const;
export type AssetEventType = (typeof ASSET_EVENT_TYPES)[number];

/** How a maintenance requirement was triggered (maintenance_recommendations.trigger_kind). */
export type TriggerKind = 'RULE' | 'TIME_BASED' | 'RUNTIME_BASED' | 'CYCLE_BASED' | 'EVENT_BASED' | 'MANUAL' | 'CORRECTIVE';

export type Severity = 'INFO' | 'WARNING' | 'CRITICAL';

// ---------------------------------------------------------------- anomaly classification (Phase 4)

/** What kind of condition an anomaly describes. Instrumentation categories are never raised by rules. */
export const ANOMALY_CATEGORIES = [
  'TEMPERATURE', 'HUMIDITY', 'PRESSURE', 'DIFFERENTIAL_PRESSURE', 'VIBRATION', 'ELECTRICAL', 'FLOW',
  'PERFORMANCE_DEGRADATION', 'OPERATING_BEHAVIOUR', 'MAINTENANCE_DUE', 'EQUIPMENT_EVENT',
  'SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY', 'UNKNOWN_CONDITION',
] as const;
export type AnomalyCategory = (typeof ANOMALY_CATEGORIES)[number];
export type InstrumentationCategory = Extract<AnomalyCategory, 'SENSOR_FAULT' | 'COMMUNICATION_FAULT' | 'DATA_QUALITY'>;
export const INSTRUMENTATION_CATEGORIES: readonly InstrumentationCategory[] = ['SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY'];
export type RuleAnomalyCategory = Exclude<AnomalyCategory, InstrumentationCategory>;

export const DETECTION_METHODS = [
  'THRESHOLD', 'TREND', 'BASELINE', 'MULTI_PARAMETER', 'STATISTICAL', 'CONDITION', 'MAINTENANCE_SCHEDULE', 'EVENT', 'SENSOR_HEALTH',
] as const;
export type DetectionMethod = (typeof DETECTION_METHODS)[number];
export type RuleDetectionMethod = Exclude<DetectionMethod, 'SENSOR_HEALTH'>;

/** How far an anomaly can be relied on, from the evidence behind it (assurance-core confidence.ts). */
export const CONFIDENCE_LEVELS = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];

/** A person's judgement of an anomaly; FALSE_POSITIVE dismisses it. */
export const ANOMALY_REVIEW_OUTCOMES = ['CONFIRMED', 'FALSE_POSITIVE', 'INCONCLUSIVE'] as const;
export type AnomalyReviewOutcome = (typeof ANOMALY_REVIEW_OUTCOMES)[number];

// ------------------------------------------------------------------ condition alerts (Phase 4, Milestone 3)

/**
 * Alert status. Assignment and escalation are attributes of an alert, not statuses: an alert can be
 * assigned and escalated at once. The lifecycle stage shown to users is derived (alertStage).
 */
export const ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CLOSED'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
/** Lifecycle stage for display, derived from status, assignment and escalation. */
export const ALERT_STAGES = ['NEW', 'ACKNOWLEDGED', 'ASSIGNED', 'ESCALATED', 'RESOLVED', 'CLOSED'] as const;
export type AlertStage = (typeof ALERT_STAGES)[number];
/** What the alert is about, from the anomaly's category and detection method. */
export const ALERT_KINDS = ['EQUIPMENT', 'TREND', 'SENSOR', 'COMMUNICATION', 'MAINTENANCE_DUE'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
/** Why an alert was resolved. None of these is a maintenance success unless it says so. */
export const ALERT_RESOLUTIONS = ['CONDITION_CLEARED', 'INSTRUMENTATION_RESTORED', 'DISMISSED_FALSE_POSITIVE', 'RESOLVED_BY_MAINTENANCE'] as const;
export type AlertResolution = (typeof ALERT_RESOLUTIONS)[number];
export const ALERT_NOTIFICATION_KINDS = ['INITIAL', 'REMINDER', 'ESCALATION', 'SEVERITY_RAISED', 'ASSIGNMENT', 'RECOVERY'] as const;
export type AlertNotificationKind = (typeof ALERT_NOTIFICATION_KINDS)[number];
/** Roles that can receive and act on condition alerts. */
export const ALERT_HANDLER_ROLES = ['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER'] as const;
/** Roles an alert can be assigned to (as a person holding the role, or as a role queue). */
export const ALERT_ASSIGNABLE_ROLES = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'] as const;
export type AlertRole = 'TECHNICIAN' | 'MAINTENANCE_SUPERVISOR' | 'HVAC_ENGINEER' | 'FACILITY_MANAGER';

/**
 * A tenant's notification policy for one severity. These are operational choices of the tenant
 * (who is told, how often), not engineering values; nothing is assumed when a value is absent:
 * no reminder interval means no reminders, no escalation steps means no automatic escalation,
 * no suppression window means every new occurrence notifies.
 */
export interface AlertSeverityPolicy {
  /** Who receives the initial notification (and reminders while unassigned). */
  notifyRoles: AlertRole[];
  /** Repeat a reminder at this interval while the alert is unresolved. */
  reminderIntervalSeconds?: number | null;
  /** Do not notify a new occurrence of the same rule on the same asset when the previous alert resolved this recently (flapping). */
  suppressRepeatWithinSeconds?: number | null;
  /** Automatic escalation while the alert is not acknowledged: step n applies afterSeconds after the alert was created. */
  escalation?: { afterSeconds: number; notifyRoles: AlertRole[] }[];
}
export interface AlertPolicyDocument {
  severities: Partial<Record<Severity, AlertSeverityPolicy>>;
}

// ---------------------------------------------------------------- maintenance recommendations (Phase 4 M4)

/**
 * What the engine recommends doing about a condition (brief §10.3), in rising order of
 * intervention. ENGINEERING_REVIEW and CRITICAL_ESCALATION hand the decision to people
 * immediately; none of the outcomes ever commands equipment.
 */
export const RECOMMENDATION_OUTCOMES = [
  'CONTINUE_MONITORING',
  'MANUAL_INSPECTION',
  'PLANNED_MAINTENANCE',
  'URGENT_MAINTENANCE',
  'ENGINEERING_REVIEW',
  'CRITICAL_ESCALATION',
] as const;
export type RecommendationOutcome = (typeof RECOMMENDATION_OUTCOMES)[number];

/** Who wrote the recommendation: an approved rule's outcome, a person, or a person helped by a cited knowledge answer. */
export const RECOMMENDATION_SOURCES = ['RULE', 'MANUAL', 'AI_ASSISTED'] as const;
export type RecommendationSource = (typeof RECOMMENDATION_SOURCES)[number];

/**
 * What the recommended work is about. INSTRUMENTATION: the sensor or its communication, never
 * the equipment (a sensor fault says nothing about the equipment's condition).
 */
export const RECOMMENDATION_PATHS = ['EQUIPMENT_MAINTENANCE', 'INSPECTION', 'INSTRUMENTATION', 'MONITORING'] as const;
export type RecommendationPath = (typeof RECOMMENDATION_PATHS)[number];

/** Maintenance priority (brief §11). Separate from anomaly severity by design. */
export const MAINTENANCE_PRIORITIES = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'] as const;
export type MaintenancePriority = (typeof MAINTENANCE_PRIORITIES)[number];

export const RECOMMENDATION_STATUSES = ['PROPOSED', 'INSPECTION_REQUESTED', 'APPROVED', 'REJECTED', 'WORK_ORDER_CREATED', 'SUPERSEDED', 'EXPIRED'] as const;
export type RecommendationStatus = (typeof RECOMMENDATION_STATUSES)[number];

/** Who must decide a recommendation. */
export type RecommendationApprover = 'MAINTENANCE_SUPERVISOR' | 'HVAC_ENGINEER';

/**
 * A tenant's recommendation policy (versioned, recommendation_policies). Organisational
 * choices only: it holds no engineering value. Every field is optional; what is left out
 * falls back to the defaults documented in maintenance-recommendation-engine.md.
 */
export interface RecommendationPolicyDocument {
  /** Outcome for a rule anomaly by severity, before the adjustments below. */
  outcomeBySeverity?: Partial<Record<Severity, RecommendationOutcome>>;
  /** Outcome when the evidence confidence is LOW and the base outcome is maintenance. NONE keeps the base. */
  lowConfidenceOutcome?: 'MANUAL_INSPECTION' | 'ENGINEERING_REVIEW' | 'NONE';
  /** A CRITICAL anomaly on equipment (or served areas) assessed CRITICAL escalates. */
  escalateCriticalOnCriticalEquipment?: boolean;
  /** A recurring condition (occurrence > 1) is inspected rather than only monitored. */
  inspectRecurringConditions?: boolean;
  /** Propose an instrumentation check for sensor and communication anomalies. */
  instrumentation?: 'PROPOSE' | 'NONE';
  priority?: {
    raiseOnDeterioration?: boolean;
    raiseOnRecurrence?: boolean;
    /** Lowering is opt-in: a verified-available standby may lower a non-critical priority one level. */
    redundancyLowersPriority?: boolean;
  };
  /** Execution timeframe in seconds by priority. No default: without it no due date is set. */
  timeframes?: Partial<Record<MaintenancePriority, number>>;
  /** Outcomes approved without a person when the basis has no gaps. Only CRITICAL_ESCALATION is accepted. */
  autoApprove?: RecommendationOutcome[];
}

// ------------------------------------------------------------------ FSM integration (Phase 4 M5)

/**
 * How an approved recommendation becomes an FSM work order (brief §12.2).
 * AUTOMATIC: created as soon as the recommendation is approved.
 * APPROVAL: a creation request waits for a maintenance supervisor or facility manager.
 * MANUAL: a person starts the creation from the recommendation.
 */
export const WORK_ORDER_WORKFLOWS = ['AUTOMATIC', 'APPROVAL', 'MANUAL'] as const;
export type WorkOrderWorkflow = (typeof WORK_ORDER_WORKFLOWS)[number];

/** A work-order creation request. The FSM job's own status lives on the link, never here. */
export const WORK_ORDER_REQUEST_STATUSES = ['PENDING_APPROVAL', 'QUEUED', 'CREATED', 'LINKED', 'FAILED', 'REJECTED', 'CANCELLED'] as const;
export type WorkOrderRequestStatus = (typeof WORK_ORDER_REQUEST_STATUSES)[number];

/** The HVACtor FSM job statuses, unchanged (job-service JobStatus on origin/main). */
export const FSM_JOB_STATUSES = ['PENDING', 'SCHEDULED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED', 'INVOICED', 'PAID', 'CANCELLED', 'ON_HOLD'] as const;
export type FsmJobStatus = (typeof FSM_JOB_STATUSES)[number];
/** The HVACtor FSM job priorities (job-service JobPriority). */
export const FSM_JOB_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'EMERGENCY'] as const;
export type FsmJobPriority = (typeof FSM_JOB_PRIORITIES)[number];

/** What a person decided after the FSM cancelled (or lost) a work order. */
export const WORK_ORDER_FOLLOW_UPS = ['NEW_WORK_ORDER', 'NO_FURTHER_WORK'] as const;
export type WorkOrderFollowUp = (typeof WORK_ORDER_FOLLOW_UPS)[number];

/**
 * A tenant's FSM integration settings (versioned, fsm_integration_settings). Organisational
 * choices only. Where the FSM is and its service secret are deployment configuration, never here.
 */
export interface FsmIntegrationSettingsDocument {
  /** false: no work order is created or synchronised; recommendations stay as they are. */
  enabled: boolean;
  /** The tenant's company id in the FSM (the company_id claim of the FSM service token). */
  fsmCompanyId: string;
  creation: {
    /** Workflow for outcomes not listed in byOutcome. */
    default: WorkOrderWorkflow;
    byOutcome?: Partial<Record<RecommendationOutcome, WorkOrderWorkflow>>;
  };
  /** FSM job type for the jobs created (job-service jobTypeId). Optional. */
  jobTypeId?: string;
}

/** Operating state, coarser than the template's operating modes; UNKNOWN is never treated as stopped. */
export type OperatingState = 'RUNNING' | 'STARTING' | 'STOPPING' | 'STOPPED' | 'STANDBY' | 'MAINTENANCE' | 'UNKNOWN';

export type ContextAttribute =
  | 'asset.criticality' | 'area.criticality' | 'area.profileType' | 'facility.facilityType' | 'schedule.occupancyState';

export interface RuleInput {
  alias: string;
  parameterKey: string;
  aggregation: 'LATEST' | 'AVG' | 'MIN' | 'MAX' | 'EWMA';
  windowSeconds?: number;
  maxAgeSeconds: number;
  minSamples?: number;
  acceptUncertainQuality?: boolean;
  /** EWMA only: span in samples; smoothing factor 2 / (span + 1). */
  ewmaSpanSamples?: number;
}

export interface EngineeringRule {
  schema: 'hvactor.assurance.engineering-rule/v1';
  ruleKey: string;
  version: string;
  status: ApprovalStatus;
  name: string;
  description: string;
  illustrative: boolean;
  ruleType: RuleType;
  applicability: {
    equipmentTypes: string[];
    componentTypes?: string[];
    operatingModes?: string[];
    configuration?: ConfigurationCondition[];
    context?: { attribute: ContextAttribute; in: string[] }[];
  };
  inputs: RuleInput[];
  condition: Condition;
  persistence?: { forSeconds: number };
  clearCondition?: Condition;
  severity: Severity;
  /** Graded severity within one rule; the highest TRUE level applies (Phase 4). */
  escalation?: { severity: Exclude<Severity, 'INFO'>; condition: Condition; label?: string }[];
  /** Explicit classification; derived from the rule when absent (assurance-core detection.ts). */
  classification?: { category?: RuleAnomalyCategory; detectionMethod?: RuleDetectionMethod };
  outcome: {
    anomalyType: string;
    recommendedAction: string;
    recommendedRequirementKeys?: string[];
    createRecommendation?: 'AUTO_PROPOSE' | 'NONE';
    explanationTemplate?: string;
  };
  sourceReferences: SourceReference[];
  effectiveFrom?: string;
  effectiveTo?: string;
  approval?: Approval | null;
  notes?: string;
}

// ---------------------------------------------------------------- procedures

export type ProcedurePhase = 'PREPARATION' | 'PRE_MEASUREMENT' | 'INSPECTION' | 'EXECUTION' | 'POST_MEASUREMENT' | 'CLOSE_OUT';
export type StepType =
  | 'SAFETY_GATE' | 'INSTRUCTION' | 'CHECK' | 'SELECTION' | 'MULTI_SELECT' | 'MEASUREMENT' | 'TEXT' | 'DATE' | 'SCAN' | 'PHOTO' | 'FILE' | 'SIGNOFF';
export type DefectLevel = 'NONE' | 'MINOR' | 'MAJOR' | 'CRITICAL';
export type MeasurementPhase = 'PRE' | 'DURING' | 'POST' | 'FOLLOW_UP';
export type MeasurementMethod = 'MANUAL_INSTRUMENT' | 'TELEMETRY_WINDOW' | 'BMS_READING' | 'VFD_READING';

export interface ProcedureStep {
  key: string;
  title: string;
  instruction: string;
  stepType: StepType;
  required: boolean;
  safetyCritical?: boolean;
  condition?: ConfigurationCondition;
  /** Answer-based condition: the step applies only when an earlier step was answered so. */
  showWhen?: AnswerCondition;
  /** DATE steps. */
  dateMode?: 'DATE' | 'DATETIME';
  /** MULTI_SELECT steps: options to choose to complete the step (default 1). */
  minSelections?: number;
  /** SCAN steps. */
  scan?: { format?: 'QR' | 'BARCODE' | 'ANY'; mustMatch?: 'ASSET_TAG' };
  options?: { value: string; label: string; defect?: DefectLevel }[];
  measurement?: {
    measurementKey: string;
    parameterKey?: string;
    quantity: Quantity;
    unit: string;
    phase: MeasurementPhase;
    methods: MeasurementMethod[];
    telemetryWindowSeconds?: number;
    operatingCondition?: string;
    instrumentToolKey?: string;
  };
  evidence?: { kind: 'PHOTO' | 'DOCUMENT' | 'SIGNATURE'; minCount: number; label: string }[];
  onDefect?: 'STOP_AND_ESCALATE' | 'RAISE_FINDING' | 'CONTINUE';
  oemValueKeys?: string[];
}

export type CriterionKind =
  | 'WITHIN_LIMIT' | 'IMPROVEMENT' | 'BASELINE_TOLERANCE' | 'STEPS_COMPLETED' | 'EVIDENCE_PRESENT' | 'NO_OPEN_DEFECT' | 'TELEMETRY_STABLE'
  // Phase 5
  | 'WITHIN_RANGE' | 'TARGET_TOLERANCE' | 'TREND_STABLE';

/** Procedural criteria decide procedure verification status; measurement criteria decide the outcome. */
export const PROCEDURAL_CRITERION_KINDS: readonly CriterionKind[] = ['STEPS_COMPLETED', 'EVIDENCE_PRESENT', 'NO_OPEN_DEFECT'];

export interface AcceptanceCriterion {
  criterionKey: string;
  label: string;
  significance: 'PRIMARY' | 'SECONDARY';
  kind: CriterionKind;
  measurementKey?: string;
  preMeasurementKey?: string;
  postMeasurementKey?: string;
  limit?: { parameterKey: string; level: LimitLevel; op: 'lt' | 'lte' | 'gt' | 'gte' };
  improvement?: {
    direction: 'DECREASE' | 'INCREASE' | 'NOT_INCREASE' | 'NOT_DECREASE';
    minChangeSetting?: string;
    minChangeMode?: 'ABSOLUTE' | 'PERCENT';
  };
  baseline?: { parameterKey: string; toleranceSetting: string; toleranceMode?: 'ABSOLUTE' | 'PERCENT' };
  stepKeys?: string[];
  telemetry?: { parameterKey: string; limitLevelHigh?: LimitLevel; limitLevelLow?: LimitLevel };
  /** Phase 5: between two levels of the approved limit set (inclusive). */
  range?: { parameterKey: string; lowLevel: LimitLevel; highLevel: LimitLevel };
  /** Phase 5: within an approved tolerance of an approved target setting. */
  target?: { targetSetting: string; toleranceSetting: string; toleranceMode?: 'ABSOLUTE' | 'PERCENT' };
  /** Phase 5: post-maintenance rate of change (per hour) no faster than an approved setting. */
  trend?: { parameterKey: string; maxRateSetting: string; direction?: 'ANY' | 'INCREASE' | 'DECREASE' };
  /** Phase 5: the measurement counts only when taken in one of these operating states. */
  requiredOperatingState?: ('RUNNING' | 'STARTING' | 'STOPPING' | 'STOPPED' | 'STANDBY')[];
  condition?: ConfigurationCondition;
  appliesWhen?: { stepKey?: string; in?: string[]; triggerRuleKeys?: string[] };
  operatingPointCheck?: {
    measurementKey: string;
    referenceMeasurementKey?: string;
    referenceSetting?: string;
    toleranceSetting: string;
  };
  explanation?: string;
}

export interface MaintenanceProcedure {
  schema: 'hvactor.assurance.maintenance-procedure/v1';
  procedureKey: string;
  version: string;
  status: ApprovalStatus;
  title: string;
  objective: string;
  illustrative: boolean;
  equipmentTypes: string[];
  componentTypes?: string[];
  requirementKeys: string[];
  triggers?: { kind: TriggerKind; ruleKey?: string; description: string }[];
  competency: string[];
  estimatedDurationMinutes?: number | null;
  tools: { key: string; label: string; calibrationRequired: boolean; condition?: ConfigurationCondition }[];
  materials?: { key: string; label: string; specificationSource: string; condition?: ConfigurationCondition }[];
  safety: {
    isolationRequired: boolean;
    lockoutTagoutRequired?: boolean;
    permitsRequired?: string[];
    hazards: string[];
    precautions: string[];
    ppe: string[];
    siteRulesApply?: boolean;
  };
  oemValuesRequired?: { key: string; label: string; unit?: string; usedIn: string[]; blocking?: boolean; condition?: ConfigurationCondition }[];
  sections: { key: string; title: string; phase: ProcedurePhase; condition?: ConfigurationCondition; showWhen?: AnswerCondition; steps: ProcedureStep[] }[];
  acceptanceCriteria: AcceptanceCriterion[];
  verification: {
    supervisorReviewRequired: boolean;
    engineeringReview: 'ALWAYS' | 'ON_FAILURE_OR_INCONCLUSIVE' | 'NEVER';
    postTelemetryWindowSetting?: string;
  };
  references: SourceReference[];
  fsmMapping?: { jobTitlePrefix?: string; checklistFromSteps?: boolean };
  approval?: Approval | null;
}

export interface MaintenanceRequirement {
  schema: 'hvactor.assurance.maintenance-requirement/v1';
  requirementKey: string;
  version: string;
  status: ApprovalStatus;
  illustrative: boolean;
  title: string;
  equipmentTypes: string[];
  componentTypes?: string[];
  maintenanceCategory?: string;
  activity: string;
  objective: string;
  triggers: { kind: TriggerKind; ruleKey?: string; intervalSetting?: string; description?: string }[];
  competency: string[];
  procedureKey: string;
  verificationMethod: string;
  requiredEvidence: string[];
  references: SourceReference[];
  approval?: Approval | null;
}

// ---------------------------------------------------------------- telemetry

export type SourceQuality = 'GOOD' | 'UNCERTAIN' | 'BAD';

export interface TelemetryReading {
  dataPointId: string;
  measuredAt: string;
  value: number | boolean | string | null;
  unit?: string;
  seq?: number;
  sourceQuality?: SourceQuality;
  sourceStatus?: string;
}

export interface TelemetryBatch {
  schema: 'hvactor.telemetry.batch/v1';
  gatewayId: string;
  batchId: string;
  sentAt: string;
  clockSync?: { source?: 'NTP' | 'GPS' | 'PTP' | 'NONE'; synchronized?: boolean; offsetMs?: number };
  buffered?: boolean;
  readings: TelemetryReading[];
  gatewayHealth?: Record<string, unknown>;
}

/** hvactor.gateway.status/v1 (gateway-status.schema.json): MQTT status topic and will. */
export interface GatewayStatusMessage {
  schema: 'hvactor.gateway.status/v1';
  gatewayId: string;
  state: 'ONLINE' | 'OFFLINE';
  reason?: 'CONNECTED' | 'SHUTDOWN' | 'CONNECTION_LOST';
  at?: string;
  agentVersion?: string;
  firmwareVersion?: string;
}

/** Why a whole MQTT message was refused (telemetry-ack.schema.json#/$defs/rejectionCode). */
export type TelemetryRejectionCode =
  | 'INVALID_TOPIC'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_JSON'
  | 'SCHEMA_INVALID'
  | 'GATEWAY_MISMATCH'
  | 'UNKNOWN_GATEWAY'
  | 'TENANT_MISMATCH'
  | 'GATEWAY_RETIRED'
  | 'MQTT_NOT_ENABLED'
  | 'PROCESSING_FAILED';

/** hvactor.telemetry.ack/v1 (telemetry-ack.schema.json): sent to the gateway after ingestion. */
export interface TelemetryAck {
  schema: 'hvactor.telemetry.ack/v1';
  gatewayId: string;
  batchId: string | null;
  status: 'ACCEPTED' | 'PARTIALLY_ACCEPTED' | 'REJECTED';
  replay?: boolean;
  accepted?: number;
  rejected?: number;
  duplicates?: number;
  receivedAt: string;
  rejections?: { index: number; dataPointId: string; reason: string }[];
  error?: { code: TelemetryRejectionCode; message: string; details?: string[] };
}

// ---------------------------------------------------------------- statuses

export type ExecutionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type VerificationStatus = 'NOT_SUBMITTED' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED' | 'INCOMPLETE';
export type OutcomeStatus = 'PENDING_MEASUREMENT' | 'SUCCESSFUL' | 'PARTIALLY_SUCCESSFUL' | 'UNSUCCESSFUL' | 'INCONCLUSIVE';
/** Derived overall status shown to users. Never stored independently of the three above. */
export type AssuranceStatus =
  | 'OPEN'
  | 'AWAITING_EXECUTION'
  | 'AWAITING_VERIFICATION'
  | 'AWAITING_OUTCOME'
  | 'ASSURED'
  | 'PARTIALLY_ASSURED'
  | 'NOT_ASSURED'
  | 'REQUIRES_ENGINEERING_REVIEW'
  | 'CANCELLED';

// ------------------------------------------------------------------ engineering knowledge (Phase 3)

export type KnowledgeCategory = 'EQUIPMENT' | 'COMPONENT' | 'PARAMETER' | 'FAILURE' | 'MAINTENANCE' | 'OPERATIONAL';
export const KNOWLEDGE_CATEGORIES: readonly KnowledgeCategory[] = ['EQUIPMENT', 'COMPONENT', 'PARAMETER', 'FAILURE', 'MAINTENANCE', 'OPERATIONAL'];

export type KnowledgeNodeType =
  | 'EQUIPMENT_TYPE' | 'COMPONENT' | 'PARAMETER' | 'FAILURE_MODE' | 'CAUSE' | 'SYMPTOM' | 'DETECTION_METHOD'
  | 'REQUIREMENT' | 'PROCEDURE' | 'RULE' | 'ACCEPTANCE_CRITERION' | 'KNOWLEDGE_ITEM';
export const KNOWLEDGE_NODE_TYPES: readonly KnowledgeNodeType[] = [
  'EQUIPMENT_TYPE', 'COMPONENT', 'PARAMETER', 'FAILURE_MODE', 'CAUSE', 'SYMPTOM', 'DETECTION_METHOD',
  'REQUIREMENT', 'PROCEDURE', 'RULE', 'ACCEPTANCE_CRITERION', 'KNOWLEDGE_ITEM',
];

export type KnowledgeRelation =
  | 'HAS_COMPONENT' | 'HAS_PARAMETER' | 'HAS_FAILURE_MODE' | 'INDICATED_BY' | 'CAUSED_BY' | 'DETECTED_BY'
  | 'ADDRESSED_BY' | 'PERFORMED_BY' | 'VERIFIED_BY' | 'ACCEPTED_BY' | 'DEPENDS_ON' | 'RELATED_TO';
export const KNOWLEDGE_RELATIONS: readonly KnowledgeRelation[] = [
  'HAS_COMPONENT', 'HAS_PARAMETER', 'HAS_FAILURE_MODE', 'INDICATED_BY', 'CAUSED_BY', 'DETECTED_BY',
  'ADDRESSED_BY', 'PERFORMED_BY', 'VERIFIED_BY', 'ACCEPTED_BY', 'DEPENDS_ON', 'RELATED_TO',
];

export interface KnowledgeNodeRef {
  type: KnowledgeNodeType;
  key: string;
  label?: string;
}

export interface KnowledgeLinkDoc {
  from: KnowledgeNodeRef;
  relation: KnowledgeRelation;
  to: KnowledgeNodeRef;
  note?: string;
}

/** hvactor.assurance.knowledge-item/v1 (platform content in content/knowledge). */
export interface KnowledgeItemDoc {
  schema: 'hvactor.assurance.knowledge-item/v1';
  knowledgeKey: string;
  version: number;
  status: ApprovalStatus;
  illustrative: boolean;
  category: KnowledgeCategory;
  kind?: string;
  title: string;
  summary: string;
  body?: string;
  equipmentTypes: string[];
  componentTypes?: string[];
  parameterKeys?: string[];
  sourcesNeeded?: string[];
  links?: KnowledgeLinkDoc[];
}

// ---------------------------------------------------------------- Phase 4 M6: post-maintenance monitoring

/**
 * What monitoring after maintenance observed about the original condition (brief §15). Never a
 * maintenance outcome: Phase 3 verification and (Phase 5) outcome assurance judge success.
 */
export const POST_MAINTENANCE_OUTCOMES = [
  /** Evaluated often enough, and the original condition was not seen again in the window. */
  'APPARENTLY_RECOVERED',
  /** The original condition was still observed after the maintenance was completed. */
  'PERSISTS',
  /** The condition cleared and a new occurrence was raised within the window. */
  'RECURRING',
  /** Too few evaluable evaluations in the window (data missing, unit off, sensor faults). */
  'INSUFFICIENT_DATA',
  /** Not measured by telemetry (maintenance due, recorded events): the inspection judges it. */
  'NOT_OBSERVABLE',
] as const;
export type PostMaintenanceOutcome = (typeof POST_MAINTENANCE_OUTCOMES)[number];

export const POST_MAINTENANCE_SESSION_STATUSES = ['AWAITING_POLICY', 'OBSERVING', 'CONCLUDED'] as const;
export type PostMaintenanceSessionStatus = (typeof POST_MAINTENANCE_SESSION_STATUSES)[number];

/** What started the observation: the FSM job reported completed, or the inspection submitted. */
export const POST_MAINTENANCE_TRIGGERS = ['FSM_COMPLETED', 'INSPECTION_SUBMITTED'] as const;
export type PostMaintenanceTrigger = (typeof POST_MAINTENANCE_TRIGGERS)[number];

export interface PostMaintenanceWindow {
  /** How long after the maintenance the condition is observed. At least 60 s. */
  observationWindowSeconds: number;
  /** Fewest evaluable evaluations (TRIGGERED or NOT_TRIGGERED) needed for a conclusion. At least 1. */
  minEvaluations: number;
  /** Fewest evaluable evaluations as a share of all evaluations in the window (0 to 1). */
  minEvaluableShare: number;
  /** A new occurrence within this time after the maintenance is a recurrence after maintenance. 0 = none. */
  recurrenceWindowSeconds: number;
}

/**
 * A tenant's post-maintenance monitoring policy (versioned, post_maintenance_policies). Proposed by
 * an HVAC engineer and approved by a second one; nothing is observed against an unapproved policy.
 * No default exists: these are engineering choices.
 */
export interface PostMaintenancePolicyDocument extends PostMaintenanceWindow {
  /** Overrides per equipment type (e.g. AHU, CHW_PUMP). */
  byEquipmentType?: Record<string, Partial<PostMaintenanceWindow>>;
}

// ---------------------------------------------------------------- Phase 5: assurance and context awareness

/** Selects a measurement by parameter and stage, whichever procedure step captured it. */
export interface MeasurementSelector {
  parameterKey: string;
  phase: MeasurementPhase;
}

export interface SetCriterion {
  criterionKey: string;
  label: string;
  description?: string;
  /** Mandatory criteria decide the outcome (PRIMARY); optional ones support it (SECONDARY). */
  mandatory: boolean;
  kind: CriterionKind;
  componentTypes?: string[];
  measurement?: MeasurementSelector;
  preMeasurement?: MeasurementSelector;
  postMeasurement?: MeasurementSelector;
  limit?: AcceptanceCriterion['limit'];
  range?: AcceptanceCriterion['range'];
  target?: AcceptanceCriterion['target'];
  improvement?: AcceptanceCriterion['improvement'];
  baseline?: AcceptanceCriterion['baseline'];
  telemetry?: AcceptanceCriterion['telemetry'];
  trend?: AcceptanceCriterion['trend'];
  requiredOperatingState?: AcceptanceCriterion['requiredOperatingState'];
  stepKeys?: string[];
  evidenceRequired?: boolean;
  explanation?: string;
}

/**
 * hvactor.assurance.acceptance-criteria/v1. Tenant-governed outcome criteria. They carry references
 * to approved values, never numbers (schemas/acceptance-criteria-set.schema.json).
 */
export interface AcceptanceCriteriaSetDocument {
  schema: 'hvactor.assurance.acceptance-criteria/v1';
  setKey: string;
  title: string;
  description?: string;
  applicability: { equipmentTypes: string[]; componentTypes?: string[]; procedureKeys?: string[]; requirementKeys?: string[]; triggerRuleKeys?: string[] };
  criteria: SetCriterion[];
  sourceReferenceKeys: string[];
  notes?: string;
}

/** Formal maintenance outcome classes (brief §10). PENDING_VERIFICATION is never final. */
export const OUTCOME_CLASSIFICATIONS = ['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE', 'PENDING_VERIFICATION'] as const;
export type OutcomeClassification = (typeof OUTCOME_CLASSIFICATIONS)[number];

export const COMPARABILITY_STATUSES = ['COMPARABLE', 'COMPARABLE_WITH_LIMITATIONS', 'NOT_COMPARABLE', 'INSUFFICIENT_DATA', 'REQUIRES_ENGINEERING_REVIEW'] as const;
export type ComparabilityStatus = (typeof COMPARABILITY_STATUSES)[number];

export const ASSURANCE_EXCEPTION_CATEGORIES = [
  'MISSING_MEASUREMENT', 'INVALID_MEASUREMENT', 'MISSING_BASELINE', 'MISSING_ACCEPTANCE_CRITERIA', 'INCOMPATIBLE_OPERATING_CONDITION',
  'MISSING_EVIDENCE', 'FAILED_ACCEPTANCE_CRITERION', 'SENSOR_FAULT', 'ENGINEERING_REVIEW_REQUIRED', 'AREA_REQUIREMENT_NOT_MET',
] as const;
export type AssuranceExceptionCategory = (typeof ASSURANCE_EXCEPTION_CATEGORIES)[number];

export type ReviewRequirement = 'AUTO' | 'SUPERVISOR' | 'ENGINEER' | 'DUAL';

/**
 * A tenant's assurance review policy (organisational choice, no engineering value). The strictest
 * applicable requirement wins. Without a policy every result needs a supervisor, and every result
 * other than SUCCESSFUL needs an engineer.
 */
export interface AssuranceReviewPolicyDocument {
  /** Requirement for any record the rules below do not raise. Default SUPERVISOR. */
  default?: Exclude<ReviewRequirement, 'AUTO'>;
  /** By the highest criticality of the asset and the areas it serves. */
  byCriticality?: Partial<Record<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', Exclude<ReviewRequirement, 'AUTO'>>>;
  /** By automated classification. Results other than SUCCESSFUL never go below ENGINEER. */
  byOutcome?: Partial<Record<Exclude<OutcomeClassification, 'PENDING_VERIFICATION'>, Exclude<ReviewRequirement, 'AUTO'>>>;
  /** Let a SUCCESSFUL result on LOW or MEDIUM criticality equipment finalize without a person. Default false. */
  autoFinalizeSuccessful?: boolean;
  /** Raise a follow-up recommendation when a PARTIALLY_SUCCESSFUL or UNSUCCESSFUL result is finalized. Default true. */
  followUpOnShortfall?: boolean;
}

export const CONTEXT_PRIORITIES = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'EMERGENCY'] as const;
export type ContextPriority = (typeof CONTEXT_PRIORITIES)[number];
export const OPERATIONAL_IMPACTS = ['NONE', 'LOW', 'MODERATE', 'HIGH', 'SEVERE', 'UNKNOWN'] as const;
export type OperationalImpact = (typeof OPERATIONAL_IMPACTS)[number];

/**
 * A tenant's context priority policy (four-eyes approved). How operational impact adjusts alert and
 * maintenance priority. Without an approved policy, priority comes from technical severity alone.
 */
export interface ContextPriorityPolicyDocument {
  /** Priority per technical severity and operational impact. A missing cell keeps the severity baseline. */
  matrix?: Partial<Record<Severity, Partial<Record<Exclude<OperationalImpact, 'UNKNOWN'>, ContextPriority>>>>;
  /** Raise one level when impact is HIGH or SEVERE and no backup is available. Default false. */
  raiseWhenNoBackup?: boolean;
  /** Lower one level when every affected area is outside its schedule. Never for CRITICAL severity, safety or compliance areas. Default false. */
  lowerWhenInactive?: boolean;
  /** Minimum priority for an area flagged as safety or compliance critical. */
  complianceMinimum?: ContextPriority;
  /** Treat unknown occupancy as operational (the conservative reading). Default true. */
  unknownScheduleIsOperational?: boolean;
}
