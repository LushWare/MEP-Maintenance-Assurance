import type { DomainServiceName } from './config';

/**
 * Data ownership (ADR-019). The four services share one `assurance` Postgres schema for now,
 * because Phase 1 relations cross these boundaries with real foreign keys. Ownership is still
 * strict: a service reads and writes ONLY the Prisma models listed for it, and gets anything
 * else through the owner's HTTP API or its events. `pnpm check:ownership` enforces this.
 *
 * Shared tables every service writes its OWN rows to: `outboxEvent` and `idempotencyKey`
 * (infrastructure) and `approval` (governance: the service that owns a subject records the
 * human decision on it, e.g. monitoring-service for rule versions).
 */
export const TABLE_OWNERSHIP: Record<DomainServiceName, readonly string[]> = {
  'asset-service': [
    'organization', 'facility', 'building', 'operationalArea', 'equipmentSystem', 'equipmentType', 'equipmentTemplate',
    'equipmentTemplateVersion', 'asset', 'assetSystemMembership', 'assetAreaService', 'assetDependency',
    'assetComponent', 'assetEvent', 'assetSpecification', 'parameter', 'parameterLimitSet', 'assetSetting',
    'engineeringReference', 'contextProfile', 'environmentalRequirement', 'operatingSchedule',
    'operatingScheduleRule', 'operatingScheduleException', 'criticalityAssessment',
    'configurationChange', 'userAssuranceRole',
    // engineering knowledge (ADR-028; moved from monitoring-service, which never used it)
    'knowledgeItem', 'knowledgeItemSource', 'knowledgeLink', 'engineeringDocumentVersion',
    'failureMode', 'failureSymptom', 'failureModeSymptom', 'correctiveAction', 'knowledgeAnswer',
    // Phase 5: context awareness (Engine B)
    'areaMeasurement', 'contextPriorityPolicy',
  ],
  'telemetry-service': [
    'gateway', 'device', 'dataPoint', 'sensorConfiguration', 'sensorMapping', 'sensorCalibration',
    'telemetryIngestBatch', 'deviceStatusEvent', 'gatewayMqttAccount', 'telemetryMessageRejection',
    // Phase 6: sensor commissioning
    'sensorCommissioningRecord',
    // raw SQL tables (not Prisma models): telemetry, telemetry_rollups
  ],
  'monitoring-service': [
    'engineeringRule', 'engineeringRuleVersion', 'ruleEvaluation', 'ruleState', 'anomaly', 'anomalyEvent', 'assetConditionState', 'equipmentBaseline', 'alert',
    'alertAcknowledgement', 'alertEvent', 'alertNotification', 'alertAssignment', 'alertPolicy', 'alertResponder',
    // Phase 4 M6: post-maintenance monitoring
    'postMaintenancePolicy', 'postMaintenanceSession', 'maintenanceRecurrence',
  ],
  'assurance-service': [
    'maintenanceRequirement', 'maintenanceRequirementVersion', 'maintenanceProcedure',
    'maintenanceProcedureVersion', 'maintenanceRecommendation', 'assuranceRecord', 'fsmWorkOrderLink',
    'inspectionInstance', 'inspectionResponse', 'inspectionMeasurement', 'inspectionFinding', 'inspectionSyncBatch', 'clarificationRequest',
    'evidenceItem', 'verificationEvaluation', 'assuranceRecordEvent', 'assuranceReport',
    'measurementInstrument',
    // Phase 4 M4: recommendation engine
    'recommendationEvent', 'recommendationPolicy',
    // Phase 4 M5: FSM integration
    'workOrderRequest', 'workOrderEvent', 'fsmIntegrationSettings',
    // Phase 5: outcome verification (Engine A)
    'acceptanceCriteriaSet', 'acceptanceCriteriaSetVersion', 'outcomeAssessment', 'assuranceException',
    'assuranceDecision', 'assuranceReviewPolicy',
    // Phase 6: pilot deployment, engineering commissioning, KPIs, validation runs, defects
    'pilotDeployment', 'pilotEvent', 'pilotCommissioningReview', 'pilotKpiSnapshot', 'validationRun', 'defect', 'defectEvent',
  ],
};

export const SHARED_INFRA_MODELS = ['outboxEvent', 'idempotencyKey', 'approval'] as const;
