# Database schema (Phase 4)

Phase 4 extends the single Postgres schema `assurance` (Supabase). It adds no second database and no copy of FSM data. The column-level reference is generated from `db/prisma/schema.prisma` into [db/DATA-DICTIONARY.md](../../db/DATA-DICTIONARY.md) (`pnpm db:doc`). The design rules are in [09-database-architecture.md](09-database-architecture.md). This page lists what Phase 4 added, which service owns each table, and the integrity rules the database itself enforces.

## Migrations

| Migration | Milestone | Adds |
|---|---|---|
| `20270103000000_detection_infrastructure` | M1 | `anomaly_events`, `asset_condition_states`; anomaly classification (`AnomalyCategory`, `DetectionMethod`), operating state, sensor-health (instrumentation) anomalies, escalation and severity guards |
| `20270104000000_baselines_and_anomaly_review` | M2 | `equipment_baselines` (`BaselineKind`), anomaly review (`AnomalyReviewOutcome`), confidence (`ConfidenceLevel`), recurrence links |
| `20270105000000_alert_centre` | M3 | `alert_events`, `alert_notifications`, `alert_assignments`, `alert_policies`, `alert_responders`; alert kind, resolution and escalation columns |
| `20270106000000_recommendation_engine` | M4 | `recommendation_events`, `recommendation_policies`; recommendation outcome, path, source and approver |
| `20270107000000_fsm_integration` | M5 | `work_order_requests`, `work_order_events`, `fsm_integration_settings`; FSM fields on `fsm_work_order_links` |
| `20270108000000_post_maintenance_monitoring` | M6 | `post_maintenance_policies`, `post_maintenance_sessions`, `maintenance_recurrences` |
| `20270109000000_tenant_rule_authoring` | M7 | `engineering_rule_versions.change_note` (NULL or 10+ characters) |

All are additive. Phase 1 to 3 tables gained columns. None were rebuilt, and no Phase 1 to 3 data is rewritten.

## Ownership (one writer per table)

`packages/service-kit/src/ownership.ts` declares the owning service of every model. `pnpm check:ownership` fails the build when a service writes to a table it does not own (89 models and 570 Prisma calls checked at M7).

| Owner | Phase 4 tables |
|---|---|
| monitoring-service | `anomalies`, `anomaly_events`, `asset_condition_states`, `rule_states`, `rule_evaluations`, `engineering_rules`, `engineering_rule_versions`, `equipment_baselines`, `alerts` and the alert tables, `post_maintenance_policies`, `post_maintenance_sessions`, `maintenance_recurrences` |
| assurance-service | `maintenance_recommendations`, `recommendation_events`, `recommendation_policies`, `work_order_requests`, `work_order_events`, `fsm_work_order_links`, `fsm_integration_settings` |
| telemetry-service | gateways, data points, sensor mappings, telemetry samples (unchanged) |

Services read across boundaries through each other's APIs, never by writing each other's tables.

## Tenant isolation in the database

Every Phase 4 table has `company_id`. Rows that refer to another row carry a **tenant trigger**: the referenced asset, anomaly, recommendation, record or alert must belong to the same company. A cross-tenant reference is refused at insert, even if application code got it wrong. `verify-migrations` checks this on every Phase 4 table ("… is in the asset's tenant").

## What the database enforces (Phase 4)

Each rule below is a constraint or trigger, tested by `db/scripts/verify-migrations.mjs` sections 12–18 on PGlite. At M7 the script passes 400 checks; the Phase 4 sections hold over 200 of them.

**Detection (12, 13)**
- A rule anomaly has its rule and version. A sensor-health anomaly has none, has an instrumentation category and names its subject.
- Detection evidence (observed values, classification) is immutable. Severity is never lowered automatically, and counts never decrease. An anomaly is never deleted.
- Anomaly history is append-only and hash-chained, with one sequence number per entry.
- Baselines: at least two samples; a period that ends after it starts; a rationale. The calculating engineer cannot approve. Approved statistics are immutable, the decision is final, there is one approved baseline per parameter and mode, and a baseline is never deleted.
- Review: a false positive needs notes, and an anomaly is dismissed only as a reviewed false positive. Recurrence links are fixed at detection.

**Alerts (14)**
- One alert per anomaly; a repeat is a notification. Acknowledgement and resolution are final. Escalation and severity are never lowered. Closing needs a note, and an open alert cannot be closed directly. Alerts are never deleted. Alert history, notifications and assignments are append-only.

**Recommendations (15)**
- One rule recommendation per anomaly and requirement. Maintenance work names its requirement. Monitoring has the monitoring path, and an inspection is not equipment maintenance.
- Engineering review, and AI-assisted content (with its knowledge answer), are decided by an HVAC engineer.
- A decision is final. Priority and the linked requirement are fixed once decided. A closed recommendation stays closed, and recommendations are never deleted. History is hash-chained.

**Work orders (16)**
- At most one creation in flight per recommendation. Only an approval-based request is decided, never by its requester (four-eyes), and a rejection has a comment.
- The content sent to the FSM is frozen with its hash. The record is fixed once set. The cover is set once, together with LINKED.
- The link's FSM status is one of the nine FSM values. A follow-up is decided once, with a person, a time and a comment. A closed link stays closed. Nothing is deleted. `work_order_events` is append-only and hash-chained.

**Monitoring after maintenance (17)**
- A policy version needs a change note and is four-eyes: the proposer cannot approve it, a rejection says why, the decision is final, and a version is immutable and never deleted. (Every value being present and in range is checked by the service, `checkPostMaintenancePolicy`.)
- There is one session per anomaly and record, and only an approved policy is applied. Observing needs a full window, fixed once applied. What was maintained is fixed. A conclusion has an outcome and is final, the status never goes back, and sessions are never deleted. A telemetry conclusion needs an approved window; a condition telemetry does not measure is concluded without one.
- A recurrence matches its session, names the new occurrence and comes after the maintenance.

**Tenant rule authoring (18)**
- A rule version's change note is NULL (versions written before M7, and adopted platform copies) or at least 10 characters.

## Status columns kept apart (non-negotiable)

| Status | Column |
|---|---|
| Anomaly | `anomalies.status` (ACTIVE, ACKNOWLEDGED, CLEARED, RESOLVED_BY_MAINTENANCE, DISMISSED) |
| Alert | `alerts.status` (OPEN, ACKNOWLEDGED, RESOLVED, CLOSED) and `alerts.resolution` |
| Recommendation | `maintenance_recommendations.status` |
| Work-order request | `work_order_requests.status` |
| FSM job | `fsm_work_order_links.fsm_status` (the FSM's value) |
| Inspection, verification, outcome, assurance | `assurance_records.execution_status`, `verification_status`, `outcome_status`, `assurance_status` |
| Observation after maintenance | `post_maintenance_sessions.status` and `.outcome` |

No trigger or job copies one of these into another. A completed FSM job, a verified record and an APPARENTLY_RECOVERED observation are three separate facts. Only a person, through `resolve-by-maintenance`, turns the last two into `RESOLVED_BY_MAINTENANCE` on the anomaly.

## Retention and volume (pilot)

- `rule_evaluations` stores only change points and an hourly heartbeat per rule and asset (ADR-079). Evaluation volume therefore grows with condition changes, not with the sampling rate.
- Telemetry samples are partitioned by month (`partition-maintenance.ts`, Phase 2).
- The history tables (anomaly, alert, recommendation, work-order and record events) are append-only by design. A pilot needs no purge. A retention policy is a post-pilot decision (see [pilot-deployment-guide.md](pilot-deployment-guide.md)).
