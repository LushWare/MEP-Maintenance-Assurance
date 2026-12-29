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
