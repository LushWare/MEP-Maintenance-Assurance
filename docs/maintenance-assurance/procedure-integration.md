# Procedure, inspection and lifecycle integration (Phase 4, Milestone 6)

Phase 4 connects detection to the Phase 3 work flow without copying it. An approved recommendation becomes an FSM job and an assurance record (Milestone 5). This milestone makes three links visible and auditable:

- the exact procedure version the job is done to;
- the inspection, the supervisor's verification and the monitoring that follow;
- the whole lifecycle of the anomaly, on one page.

Code:

- work-order linkage: `withProcedureLinkage` in `apps/assurance-service/src/fsm/work-orders.service.ts`;
- events with lifecycle context: `apps/assurance-service/src/records/lifecycle-events.ts`;
- lifecycle reads: `apps/assurance-service/src/records/lifecycle.controller.ts` and `AnomalyLifecycleController` in `apps/monitoring-service/src/post-maintenance/post-maintenance.controller.ts`;
- screens: `apps/web/components/lifecycle-ui.tsx`, the anomaly page, and the work-order page.

## Procedure linkage (brief §13)

The assurance record pins one procedure version and one requirement version when it is created (Phase 3, ADR-020). Nothing in Phase 4 changes that: a later procedure version is never followed silently.

`GET /api/assurance/v1/work-orders/links/:id` now returns, under `record`:

| Field | Source |
|---|---|
| `procedure.procedureKey`, `version`, `status`, `documentSha256` | The record's pinned `maintenance_procedure_versions` row |
| `procedure.acceptanceCriteria` | Key, label, kind and significance from the pinned document (Phase 3 criteria) |
| `procedure.triggerRuleKeys` | The rules the procedure names as its triggers |
| `procedure.triggeredBy` | The rule that triggered this work: the record's `trigger_rule_key`, else the recommendation's stored basis |
| `procedure.inspectionsOnPinnedVersion` | Whether every inspection of the record uses the pinned version (a defect if not) |
| `requirementVersion` | The pinned requirement, its key and hash |
| `inspections` | Each inspection's status, start and submission |

The FSM job's description (Milestone 5) names the pinned procedure version and record. When `ASSURANCE_WEB_URL` is set (an `http(s)` address of the web app), it also carries a link to the record page, so the technician can open the inspection from the job. The content is frozen on the first attempt, so a later configuration change does not alter a job already sent.

The work-order page shows this as a **Procedure and inspection form** card: version, hash, acceptance criteria, triggering rule and the inspections.

## Inspection submission and supervisor verification

Phase 3 defined `InspectionCompleted` and `MaintenanceVerified` events but did not emit them. They are emitted now, inside the same transaction as the change:

- `InspectionCompleted`: when the technician submits (`InspectionsService.submit`).
- `MaintenanceVerified`: when the supervisor verifies, or rejects and returns the inspection (`ReviewService`). `verificationStatus` is VERIFIED or REJECTED.

Both carry the lifecycle context so that consumers need no further call: `assetId`, `recordNumber`, `recommendationId`, `anomalyIds` (the recommendation's anomaly and the anomalies of the requests covered by the record's work order), `workOrderLinkId` and `fsmJobNumber`.

monitoring-service consumes them:

- the anomaly history gets `INSPECTION_SUBMITTED`, then `MAINTENANCE_VERIFIED` or `VERIFICATION_REJECTED`, once per event;
- the post-maintenance session records the verification status;
- an inspection submitted before the FSM reports completion starts monitoring ([post-maintenance-monitoring.md](post-maintenance-monitoring.md)).

Verification is about the work done, from the inspection. It does not change the anomaly's status. The anomaly is resolved by maintenance only after observed recovery as well.

## The unified lifecycle (brief §16)

Every module keeps its own hash-chained history: anomaly, alert, recommendation, work-order request and assurance record. The lifecycle is read from those histories. Nothing is copied into a timeline table, so the lifecycle cannot drift from its sources.

| Endpoint | Returns |
|---|---|
| `GET /api/monitoring/v1/anomalies/:id/lifecycle` | The anomaly's history and its alerts' histories in time order, the post-maintenance sessions and the recurrences |
| `GET /api/assurance/v1/lifecycle?anomalyId=` | The recommendations for the anomaly (or whose request covers it), their work-order requests and FSM links, the records with their pinned procedure and inspections, and all their history entries in time order |

Each entry has `source` (anomaly, alert, recommendation, work-order, assurance-record), the source id, the event type, the statuses, the actor and the time. The responsible user is the actor id. System steps have `system:` actors, for example `system:fsm-workflow` or `system:post-maintenance-monitoring`.

The anomaly page merges the two in a **Maintenance lifecycle** card. A stepper shows the 14 stages of the brief's example, each with its first matching entry, time and actor:

| # | Stage | First entry matching |
|---|---|---|
| 1 | Equipment condition detected as abnormal | anomaly `DETECTED` (time: the condition's start) |
| 2 | Anomaly created | anomaly `DETECTED` |
| 3 | Condition alert generated | alert `CREATED` |
| 4 | Alert acknowledged | alert or anomaly `ACKNOWLEDGED` |
| 5 | Engineering recommendation generated | recommendation `PROPOSED` |
| 6 | Recommendation approved | recommendation `DECIDED` to APPROVED |
| 7 | FSM work order created | work order `CREATED`, `FOUND_EXISTING`, `LINKED_EXISTING` or `COVERED_BY_EXISTING` |
| 8 | Technician assigned | work order `ASSIGNMENT_CHANGED` to a person |
| 9 | Work order started | work order `STATUS_CHANGED` to EN_ROUTE or ON_SITE |
| 10 | Digital inspection completed | record `INSPECTION_SUBMITTED` |
| 11 | Supervisor verification completed | record verification `STATUS_CHANGED` to VERIFIED or REJECTED |
| 12 | Work order closed in the FSM | work order `STATUS_CHANGED` to COMPLETED, INVOICED or PAID |
| 13 | Equipment condition monitored again | anomaly `MAINTENANCE_MONITORING_STARTED` |
| 14 | Anomaly recovered or remains unresolved | the latest anomaly `RECOVERY_OBSERVED` or `RESOLVED_BY_MAINTENANCE` |

Below the stepper, every entry is listed with a link to its record. The stages need not happen in this order: the FSM may report completion before the inspection is submitted. If assurance-service is unavailable, the monitoring part is shown and a note says which stages are missing.

## Status separation, unchanged

Each stage keeps its own status. Work-order completion (FSM), verification of the work (supervisor), the observation of the condition (monitoring) and the anomaly's status are four different facts, and the lifecycle shows them as four. See the status table in [phase-4-architecture.md](phase-4-architecture.md).
