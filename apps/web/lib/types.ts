/** Response shapes of the services, as the web app uses them. */
export interface Facility { id: string; code: string; name: string; timezone: string; facilityType: string | null; _count?: { assets: number; buildings: number } }
export interface AssetRow {
  id: string; assetTag: string; name: string; equipmentType: string; status: string; criticality: string | null; monitoringEnabled: boolean;
  facility: { code: string; name: string }; template: { key: string; version: string; status: string };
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
export interface Recommendation {
  id: string; assetId: string; status: string; priority: string; triggerKind: string; explanation: string; proposedAt: string; anomalyId: string | null;
  basisSha256?: string | null;
  requirementVersion: { version: string; status: string; requirement: { requirementKey: string; title: string } };
}
export interface RecordRow {
  id: string; recordNumber: string; assetId: string; triggerKind: string; executionStatus: string; verificationStatus: string; outcomeStatus: string;
  assuranceStatus: string; engineeringReviewRequired: boolean; createdAt: string; sealedAt: string | null;
  procedureVersion: { version: string; status: string; procedure: { procedureKey: string; title: string } };
}
export interface HealthResponse { gateway: 'ok'; services: Record<string, { status: 'ok' | 'down'; detail?: unknown }> }
