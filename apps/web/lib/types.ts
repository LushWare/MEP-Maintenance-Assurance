/** Response shapes of the services, as the web app uses them. */
/** A client organisation: the facilities (branches) of one infrastructure (ADR-101). */
export interface Organization { id: string; code: string; name: string; sector: string | null; description: string | null; facilityCount: number; equipmentCount: number; createdAt: string }
export interface OrganizationLimits { facilitiesPerOrganization: number; equipmentPerFacility: number }
export interface OrganizationList { limits: OrganizationLimits; organizations: Organization[] }
export interface Facility {
  id: string; code: string; name: string; timezone: string; facilityType: string | null; organizationId: string;
  organization?: { id: string; code: string; name: string }; _count?: { assets: number; buildings: number };
}
export interface AssetRow {
  id: string; assetTag: string; name: string; equipmentType: string; status: string; criticality: string | null; monitoringEnabled: boolean;
  facility: { id: string; code: string; name: string; organizationId: string }; template: { key: string; version: string; status: string };
}
export interface TemplateRow {
  id: string; templateKey: string; name: string; equipmentType: string; scope: string;
  versions: { id: string; version: string; status: string; illustrative: boolean; configurationOptions: { key: string; label: string; values: string[]; default?: string }[] }[];
}
export interface Anomaly {
  id: string; assetId: string; status: string; severity: string; anomalyType: string; explanation: string; raisedAt: string; conditionSince: string;
  dataUnknownSince: string | null; rule: { ruleKey: string; name: string } | null;
  category: string; detectionMethod: string; parameterKeys: string[]; subjectKey: string | null; operatingMode: string | null; operatingState: string | null;
  detectionCount: number; lastDetectedAt: string | null; lastEvaluatedAt: string; recommendedAction: string | null; componentId: string | null;
  /** Phase 4 M2 */
  confidence: 'HIGH' | 'MEDIUM' | 'LOW' | null; confidenceFactors: { level: string; factor: string }[] | null;
  reviewOutcome: 'CONFIRMED' | 'FALSE_POSITIVE' | 'INCONCLUSIVE' | null; reviewedBy: string | null; reviewedAt: string | null; reviewNotes: string | null;
  occurrence: number; previousOccurrenceId: string | null;
}
export interface Baseline {
  id: string; assetId: string; parameterKey: string; operatingMode: string | null; kind: string; version: number; status: string;
  periodFrom: string; periodTo: string; runningOnly: boolean; unit: string | null;
  statistics: { mean: number; stdDev: number; min: number; max: number; p05: number; p50: number; p95: number; sampleCount: number };
  dataQuality: { total: number; good: number; uncertain: number; bad: number; nonNumeric: number; excludedNotRunning: number; excludedRunUnknown: number; firstAt: string | null; lastAt: string | null };
  rationale: string; assuranceRecordId: string | null; calculatedBy: string; calculatedAt: string; contentSha256: string;
  decidedBy: string | null; decidedAt: string | null; supersededAt: string | null;
}
export const INSTRUMENTATION = ['SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY'];
export const isInstrumentation = (a: { category: string }) => INSTRUMENTATION.includes(a.category);
/** Display label: an instrumentation anomaly has no rule, its title is its kind. */
export const anomalyTitle = (a: Pick<Anomaly, 'rule' | 'anomalyType' | 'parameterKeys'>) =>
  a.rule?.name ?? `${a.anomalyType.replace(/^INSTRUMENTATION_/, '').replaceAll('_', ' ').toLowerCase()}: ${a.parameterKeys.join(', ')}`;
/** Phase 4 M4: maintenance recommendation (assurance-service). */
export interface Recommendation {
  id: string; assetId: string; status: string; priority: string; triggerKind: string; explanation: string; proposedAt: string; anomalyId: string | null;
  componentId: string | null; title: string; outcome: string; path: string; source: string; approver: string; confidence: string | null;
  dueBy: string | null; proposedBy: string; decidedBy: string | null; decidedAt: string | null; parentRecommendationId: string | null;
  basisSha256?: string | null;
  /** null: monitoring, instrumentation and some inspections name no requirement. */
  requirementVersion: { version: string; status: string; requirement: { requirementKey: string; title: string } } | null;
  records: { id: string; recordNumber: string; assuranceStatus: string; workOrderLinks: { fsm: string; fsmJobNumber: string | null; fsmStatus: string | null }[] }[];
}
export interface RecommendationEventRow { seq: number; eventType: string; fromStatus: string | null; toStatus: string | null; actorId: string; payload: unknown; occurredAt: string }
export interface RecommendationPolicyVersion { id: string; version: number; document: Record<string, unknown>; changeNote: string; createdBy: string; createdAt: string }
export interface RecordRow {
  id: string; recordNumber: string; assetId: string; triggerKind: string; executionStatus: string; verificationStatus: string; outcomeStatus: string;
  assuranceStatus: string; engineeringReviewRequired: boolean; createdAt: string; sealedAt: string | null;
  procedureVersion: { version: string; status: string; procedure: { procedureKey: string; title: string } };
  /** Phase 4 M3: the recommendation the record carries out, and its FSM work orders. */
  recommendationId?: string | null;
  workOrderLinks?: { fsm: string; fsmJobId: string; fsmJobNumber: string | null; fsmStatus: string | null; lastSyncedAt: string | null }[];
}

// ------------------------------------------------------------------ condition alerts (Phase 4 M3)

export interface AlertRow {
  id: string; assetId: string; componentId: string | null; anomalyId: string | null; severity: string; status: string; stage: string; kind: string;
  title: string; message: string; groupKey: string | null; repeatOfAlertId: string | null; acknowledgedAt: string | null; acknowledgedBy: string | null;
  assignedTo: string | null; assignedRole: string | null; assignedAt: string | null; escalationLevel: number; escalatedAt: string | null;
  resolution: string | null; resolvedAt: string | null; closedAt: string | null; closedBy: string | null; closureNote: string | null;
  lastNotifiedAt: string | null; nextReminderAt: string | null; nextEscalationAt: string | null; createdAt: string;
  /** Phase 5: contextual priority beside technical severity (null until assessed). */
  contextPriority?: string | null; operationalImpact?: string | null; contextEvaluatedAt?: string | null;
  context?: { reasons: string[]; policyApplied: boolean; policyVersion: number | null; areas: { areaId: string; code: string; relation: string; occupancy: string | null; impact: string | null }[] } | null;
  anomaly: { id: string; status: string; severity: string; category: string; detectionMethod: string; parameterKeys: string[]; confidence: string | null; occurrence: number; reviewOutcome: string | null; raisedAt: string; clearedAt: string | null; clearedBy: string | null } | null;
}
export interface AlertGroup {
  groupKey: string; assetId: string; componentId: string | null; count: number; bySeverity: Record<string, number>; highest: string; kinds: string[];
  unacknowledged: number; escalated: number; oldestAt: string; alertIds: string[];
}
export interface AlertNotification {
  id: string; kind: string; status: string; channel: string; recipientRoles: string[]; recipientUserIds: string[]; message: string; reason: string | null; createdAt: string;
  alert?: { id: string; title: string; severity: string; status: string; kind: string; assetId: string };
}
export interface AlertEventRow { seq: number; eventType: string; fromStatus: string | null; toStatus: string | null; actorId: string; payload: unknown; occurredAt: string }
export interface AlertDetail extends Omit<AlertRow, 'anomaly'> {
  resolutionMeaning: string | null;
  anomaly: (NonNullable<AlertRow['anomaly']> & {
    confidenceFactors: { level: string; factor: string }[] | null; previousOccurrenceId: string | null; conditionSince: string; operatingMode: string | null; operatingState: string | null;
    observed: Record<string, { value: unknown; unit?: string; newestAt?: string; sampleCount?: number }>; latestObserved: Record<string, { value: unknown; unit?: string; newestAt?: string }> | null;
    limitsUsed: Record<string, { value: number; unit?: string; level?: string; kind?: string; version?: string | number }>; explanation: string; interpretation: string | null; recommendedAction: string | null;
    ruleVersionId: string | null; rule: { ruleKey: string; name: string } | null;
  }) | null;
  events: AlertEventRow[];
  historyIntegrity: { valid: boolean; brokenAt: number | null };
  notifications: AlertNotification[];
  assignments: { id: string; assignedTo: string | null; assignedRole: string | null; assignedBy: string; note: string | null; createdAt: string }[];
  acknowledgements: { userId: string; comment: string | null; acknowledgedAt: string }[];
  repeatOf: { id: string; createdAt: string; resolvedAt: string | null; status: string } | null;
  correlations: { alertId: string; reason: string; alert: { id: string; title: string; severity: string; kind: string; status: string; createdAt: string } }[];
  condition: { operatingMode: string; operatingState: string; modeReason: string; evaluatedAt: string } | null;
  effectivePolicy: { version: number | null; configured: boolean; notifyRoles: string[]; reminderIntervalSeconds?: number | null; suppressRepeatWithinSeconds?: number | null; escalation?: { afterSeconds: number; notifyRoles: string[] }[] };
}
export interface AlertResponder { userId: string; email: string | null; roles: string[]; lastSeenAt: string }
export interface AlertPolicyVersion { id: string; version: number; document: { severities: Record<string, unknown> }; changeNote: string; createdBy: string; createdAt: string }
export interface HealthResponse { gateway: 'ok'; services: Record<string, { status: 'ok' | 'down'; detail?: unknown }> }

// ---- Phase 4 M5: FSM work orders. The FSM status is the FSM's own value; record statuses are separate.
export interface WorkOrderLinkRow {
  id: string; fsm: string; fsmJobId: string; fsmJobNumber: string | null; fsmStatus: string | null; fsmPriority: string | null; phase: string;
  assignedToId: string | null; assignedToName: string | null; crewUserIds: string[]; scheduledStart: string | null; scheduledEnd: string | null; fsmCompletedAt: string | null;
  lastSyncedAt: string | null; closedAt: string | null; followUpRequired: boolean; followUpDecision: string | null; followUpBy: string | null; followUpAt: string | null; followUpComment: string | null;
  syncFailures: number; lastSyncError: string | null; kind: string; recommendationId: string | null; anomalyId: string | null; requestId: string | null; assuranceRecordId: string; createdAt: string;
  recommendation?: { id: string; title: string; outcome: string; priority: string; status: string } | null;
  record?: { id: string; recordNumber: string; assetId?: string; executionStatus: string; verificationStatus: string; outcomeStatus?: string; assuranceStatus: string } | null;
  coveredRequests?: { id: string; recommendationId: string; coverReason: string | null; createdAt?: string }[];
}
export interface WorkOrderRequestRow {
  id: string; status: string; workflow: string; requestedBy: string; requestedAt: string; decidedBy: string | null; decidedAt: string | null; attempts: number; nextAttemptAt: string | null; lastError: string | null;
  coverReason: string | null; coveredByLinkId: string | null; assetId: string; anomalyId: string | null; createdAt: string;
  recommendation: { id: string; title: string; outcome: string; priority: string; status: string } | null;
  record: { id: string; recordNumber: string } | null;
  link: { id: string; fsmJobNumber: string | null; fsmStatus: string | null } | null;
  coveredBy: { id: string; fsmJobNumber: string | null; fsmStatus: string | null } | null;
}
export interface WorkOrderEventRow { seq: number; eventType: string; fromStatus: string | null; toStatus: string | null; actorId: string; source: string; payload: unknown; occurredAt: string; linkId: string | null }
export interface WorkOrderList {
  requests: WorkOrderRequestRow[]; workOrders: WorkOrderLinkRow[]; connection: { ok: boolean; missing: string[] };
  statuses: { requests: string[]; fsm: string[] };
}
export interface WorkOrderRequestDetail extends Omit<WorkOrderRequestRow, 'link' | 'coveredBy'> {
  decisionComment: string | null; content: { title: string; description: string; priority: string; tags: string[] } | null; contentSha256: string | null;
  link: WorkOrderLinkRow | null; coveredBy: WorkOrderLinkRow | null; settings: { version: number } | null;
  events: WorkOrderEventRow[]; integrity: { valid: boolean; brokenAt: number | null }; canDecide: boolean;
}
export interface WorkOrderDetail extends Omit<WorkOrderLinkRow, 'record'> {
  record: (NonNullable<WorkOrderLinkRow['record']> & Pick<WorkOrderRecordLinkage, 'procedure' | 'requirementVersion' | 'inspections'>) | null;
  request: { id: string; workflow: string; status: string; content: { title: string; description: string; priority: string; tags: string[] } | null; contentSha256: string | null } | null;
  events: WorkOrderEventRow[]; integrity: { valid: boolean; brokenAt: number | null };
}
export interface FsmSettingsVersion { id: string; version: number; document: { enabled: boolean; fsmCompanyId: string; creation: { default: string; byOutcome?: Record<string, string> }; jobTypeId?: string }; changeNote: string; createdBy: string; createdAt: string }

// ---- Phase 4 M6: procedure linkage, monitoring after maintenance and the unified lifecycle.
export interface WorkOrderProcedureLinkage {
  procedureVersionId: string; procedureKey: string; title: string; version: string; status: string; documentSha256: string; illustrative: boolean | null;
  acceptanceCriteria: { criterionKey: string; label: string; kind: string; significance: string }[];
  triggerRuleKeys: string[]; triggeredBy: string | null; inspectionsOnPinnedVersion: boolean;
}
export interface WorkOrderRecordLinkage {
  id: string; recordNumber: string; executionStatus: string; verificationStatus: string; outcomeStatus: string; assuranceStatus: string; triggerRuleKey: string | null;
  procedure: WorkOrderProcedureLinkage;
  requirementVersion: { id: string; version: string; status: string; documentSha256: string; requirement: { requirementKey: string; title: string } };
  inspections: { id: string; status: string; procedureVersionId: string; startedAt: string | null; submittedAt: string | null; submittedBy: string | null }[];
}
export interface PostMaintenanceSession {
  id: string; anomalyId: string; assetId: string; assuranceRecordId: string; recommendationId: string | null; workOrderLinkId: string | null; fsmJobNumber: string | null;
  trigger: 'FSM_COMPLETED' | 'INSPECTION_SUBMITTED'; status: 'AWAITING_POLICY' | 'OBSERVING' | 'CONCLUDED';
  outcome: 'APPARENTLY_RECOVERED' | 'PERSISTS' | 'RECURRING' | 'INSUFFICIENT_DATA' | 'NOT_OBSERVABLE' | null;
  maintenanceCompletedAt: string; windowSeconds: number | null; windowEndsAt: string | null; minEvaluations: number | null; minEvaluableShare: number | null;
  counts: { total: number; evaluable: number; triggered: number; lastEvaluableAt: string | null; lastTriggeredAt: string | null } | null; reasons: string[];
  verificationStatus: string | null; verificationAt: string | null; recurrenceAnomalyId: string | null; concludedAt: string | null; lastCheckedAt: string | null; createdAt: string;
  policy: { version: number } | null;
  anomaly?: { id: string; status: string; severity: string; category: string; anomalyType: string; raisedAt: string };
  resolution?: { ok: boolean; reason?: string };
}
export interface MaintenanceRecurrenceRow { id: string; sessionId: string; maintainedAnomalyId: string; anomalyId: string; assuranceRecordId: string; maintenanceCompletedAt: string; detectedAt: string; intervalSeconds: number; withinWindow: boolean | null }
export interface PostMaintenancePolicyVersion {
  id: string; version: number; status: 'PROPOSED' | 'APPROVED' | 'REJECTED';
  document: { observationWindowSeconds: number; minEvaluations: number; minEvaluableShare: number; recurrenceWindowSeconds: number; byEquipmentType?: Record<string, Partial<{ observationWindowSeconds: number; minEvaluations: number; minEvaluableShare: number; recurrenceWindowSeconds: number }>> };
  changeNote: string; proposedBy: string; proposedAt: string; decidedBy: string | null; decidedAt: string | null; decisionComment: string | null;
}
export interface LifecycleEntry { source: 'anomaly' | 'alert' | 'recommendation' | 'work-order' | 'assurance-record'; sourceId: string; seq: number; eventType: string; statusKind?: string | null; fromStatus: string | null; toStatus: string | null; actorId: string; origin?: string; occurredAt: string; payload: unknown }
export interface MonitoringLifecycle {
  anomaly: { id: string; assetId: string; status: string; raisedAt: string; clearedAt: string | null; clearedBy: string | null; occurrence: number };
  entries: LifecycleEntry[]; sessions: PostMaintenanceSession[]; recurrences: MaintenanceRecurrenceRow[]; alerts: { id: string; status: string }[];
}
export interface AssuranceLifecycle {
  anomalyId: string;
  recommendations: { id: string; title: string; status: string; outcome: string; priority: string }[];
  links: { id: string; fsmJobNumber: string | null; fsmStatus: string | null; assuranceRecordId: string }[];
  records: { id: string; recordNumber: string; executionStatus: string; verificationStatus: string; outcomeStatus: string; procedureVersion: { version: string; status: string; documentSha256: string; procedure: { procedureKey: string; title: string } } }[];
  entries: LifecycleEntry[];
}
