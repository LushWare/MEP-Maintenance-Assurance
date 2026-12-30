import type { DomainServiceName } from '../config';

export const EVENT_TYPES = {
  TelemetryReceived: 'hvactor.assurance.TelemetryReceived.v1',
  SensorDisconnected: 'hvactor.assurance.SensorDisconnected.v1',
  EquipmentConditionChanged: 'hvactor.assurance.EquipmentConditionChanged.v1',
  AnomalyDetected: 'hvactor.assurance.AnomalyDetected.v1',
  AnomalyCleared: 'hvactor.assurance.AnomalyCleared.v1',
  MaintenanceRecommended: 'hvactor.assurance.MaintenanceRecommended.v1',
  WorkOrderCreated: 'hvactor.assurance.WorkOrderCreated.v1',
  InspectionCompleted: 'hvactor.assurance.InspectionCompleted.v1',
  MaintenanceVerified: 'hvactor.assurance.MaintenanceVerified.v1',
  AssuranceOutcomeGenerated: 'hvactor.assurance.AssuranceOutcomeGenerated.v1',
  EngineeringKnowledgeApproved: 'hvactor.assurance.EngineeringKnowledgeApproved.v1',
  AssetEventRecorded: 'hvactor.assurance.AssetEventRecorded.v1',
  // Phase 4, Milestone 3: condition alerts. No subscriber yet; an external notification channel can subscribe.
  ConditionAlertCreated: 'hvactor.assurance.ConditionAlertCreated.v1',
  ConditionAlertAcknowledged: 'hvactor.assurance.ConditionAlertAcknowledged.v1',
  ConditionAlertAssigned: 'hvactor.assurance.ConditionAlertAssigned.v1',
  ConditionAlertEscalated: 'hvactor.assurance.ConditionAlertEscalated.v1',
  ConditionAlertResolved: 'hvactor.assurance.ConditionAlertResolved.v1',
  ConditionAlertClosed: 'hvactor.assurance.ConditionAlertClosed.v1',
  // Phase 4, Milestone 4: recommendation decisions. FSM work-order creation subscribes (Milestone 5).
  MaintenanceRecommendationDecided: 'hvactor.assurance.MaintenanceRecommendationDecided.v1',
  MaintenanceRecommendationWithdrawn: 'hvactor.assurance.MaintenanceRecommendationWithdrawn.v1',
  // Phase 4, Milestone 5: a change to the FSM job, as synchronised from the FSM.
  WorkOrderStatusChanged: 'hvactor.assurance.WorkOrderStatusChanged.v1',
  // Phase 4 M6: monitoring of the condition after maintenance. No subscriber yet (lifecycle reads them from monitoring).
  PostMaintenanceMonitoringStarted: 'hvactor.assurance.PostMaintenanceMonitoringStarted.v1',
  PostMaintenanceObservationCompleted: 'hvactor.assurance.PostMaintenanceObservationCompleted.v1',
  AnomalyRecurrenceDetected: 'hvactor.assurance.AnomalyRecurrenceDetected.v1',
  // Phase 5: outcome assurance and context awareness. No subscriber yet (an external channel can subscribe).
  AssuranceRecordReopened: 'hvactor.assurance.AssuranceRecordReopened.v1',
  AcceptanceCriteriaSetApproved: 'hvactor.assurance.AcceptanceCriteriaSetApproved.v1',
  ConditionAlertContextAssessed: 'hvactor.assurance.ConditionAlertContextAssessed.v1',
} as const;
export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

/**
 * Who consumes which event. The outbox relay copies each event into one BullMQ queue per
 * subscriber (`assurance-events.<service>`), so every subscriber gets every event it subscribes
 * to (BullMQ queues are competing-consumer, not fan-out). Add a route only when the subscriber
 * has a handler: an unconsumed queue just grows.
 */
export const EVENT_ROUTES: Partial<Record<EventType, readonly DomainServiceName[]>> = {
  [EVENT_TYPES.TelemetryReceived]: ['monitoring-service'],
  [EVENT_TYPES.AnomalyDetected]: ['assurance-service'],
  // Phase 4 M4: a dismissed (false positive) or restored-instrument anomaly expires its open recommendations.
  [EVENT_TYPES.AnomalyCleared]: ['assurance-service'],
  [EVENT_TYPES.AssetEventRecorded]: ['monitoring-service'],
  // Phase 4 M5: an approved recommendation starts the tenant's work-order workflow.
  [EVENT_TYPES.MaintenanceRecommendationDecided]: ['assurance-service'],
  // Phase 4 M5: the anomaly and its alert record the work order and what the FSM says about it.
  [EVENT_TYPES.WorkOrderCreated]: ['monitoring-service'],
  [EVENT_TYPES.WorkOrderStatusChanged]: ['monitoring-service'],
  // Phase 4 M6: the inspection and its verification reach the anomaly history and post-maintenance monitoring.
  [EVENT_TYPES.InspectionCompleted]: ['monitoring-service'],
  [EVENT_TYPES.MaintenanceVerified]: ['monitoring-service'],
};

export const queueNameFor = (service: DomainServiceName): string => `assurance-events.${service}`;
