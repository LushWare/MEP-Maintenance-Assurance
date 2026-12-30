# Phase 4 assessment: anomaly detection and FSM integration

**Status:** Assessment completed 2026-12-29 on branch `phase4-anomaly-fsm` (based on `phase3-engineering-knowledge`). Milestone 1 (detection infrastructure) implemented and verified on the local stack, see [phase-4-architecture.md](phase-4-architecture.md), [anomaly-detection-engine.md](anomaly-detection-engine.md), [threshold-detection.md](threshold-detection.md) and ADR-046 to ADR-050. Milestone 2 (trend, baseline, multi-parameter, confidence, review and recurrence) implemented and verified on the local stack, see [trend-detection.md](trend-detection.md), [baseline-management.md](baseline-management.md), [multi-parameter-rules.md](multi-parameter-rules.md), [anomaly-classification.md](anomaly-classification.md) and ADR-051 to ADR-056. Milestone 3 (alert centre) implemented and verified on the local stack, see [condition-alert-management.md](condition-alert-management.md) and ADR-057 to ADR-061. Milestone 4 (recommendation engine) implemented and verified on the local stack, see [maintenance-recommendation-engine.md](maintenance-recommendation-engine.md) and ADR-062 to ADR-068. Milestone 5 (FSM integration) implemented, see [fsm-integration.md](fsm-integration.md) and ADR-069 to ADR-075. Milestone 6 (inspection and lifecycle integration, monitoring after maintenance) implemented and verified on the local stack, see [procedure-integration.md](procedure-integration.md), [post-maintenance-monitoring.md](post-maintenance-monitoring.md) and ADR-076 to ADR-081. Milestone 7 (integration, security, performance and scenario validation; documentation; pilot preparation) completed, see [testing-and-validation.md](testing-and-validation.md), [pilot-deployment-guide.md](pilot-deployment-guide.md) and ADR-082 to ADR-084.

This document compares the Phase 4 brief with what the repository already contains, and records the decisions that shape the implementation. Phase 4 extends Phases 1 to 3. It does not rebuild them.

## 1. Existing architecture

The product is standalone (ADR-019, ADR-020). It has four NestJS 11 domain services behind an API gateway, a Next.js 16 backend-for-frontend, and Supabase Postgres (schema `assurance`) and Supabase Auth. Redis (BullMQ) carries the domain events, and Mosquitto provides the optional MQTT uplink. See [19](19-software-architecture.md) for the topology and run steps.

| Service | Owns (relevant to Phase 4) |
|---|---|
| asset-service | facilities, buildings, assets, components, parameters, **approved limit sets and settings**, specifications, engineering knowledge, asset events, criticality |
| telemetry-service | gateways (status, last seen), data points (unit, sensor range, `stale_after_seconds`), sensor mappings, calibrations, partitioned telemetry with per-reading quality and flags |
| monitoring-service | rule catalogue and versions, tenant adoption and four-eyes approval, rule evaluations, rule state (persistence), **anomalies, alerts** |
| assurance-service | requirements, procedures (builder, versions), **recommendations** with a frozen basis, assurance records, inspections, verification, reports, `fsm_work_order_links` (unused) |

Cross-service reads use `/v1/internal/*` with tenant-bound service tokens. State changes in another domain go through the transactional outbox and BullMQ, and table ownership is enforced by `pnpm check:ownership`.

The HVACtor FSM is a separate repository. This repository never modifies it (ADR-020). Its job-service API on `origin/main` was read for this assessment (§7).

## 2. Reusable modules (already implemented)

| Brief requirement | Already there | Where |
|---|---|---|
| Configurable thresholds from approved sources | Limit sets per parameter (design, expected min/max, warning low/high, critical low/high), per operating mode, versioned, approved by a second engineer, with source references. Rules reference **levels**, never numbers (ADR-010) | `parameter_limit_sets`, `engineering-context.ts` |
| Never invent thresholds | A missing or unapproved limit makes the rule NOT_EVALUABLE, with the reason | `rule-engine.ts` |
| Threshold, range, multi-parameter AND/OR/NOT, trend (least-squares slope), state rules | Rule document conditions with three-valued (Kleene) logic | `rule-engine.ts`, `engineering-rule.schema.json` |
| Persistence, recovery threshold, hysteresis | `persistence.forSeconds`, `clearCondition`; missing data never clears an anomaly | `advanceAnomalyState` |
| Consecutive abnormal readings | An input aggregated as `MIN` (rising limit) or `MAX` (falling limit) over a window with `minSamples` holds only if every reading in the window is abnormal | `aggregate()` |
| Rule versioning and approval | Platform DRAFT content, tenant adoption, four-eyes approval, `effective_from/to`; anomalies keep `rule_version_id` | `rules.service.ts` |
| Simulation of unapproved rules | Logged only, never anomalies or alerts (ADR-024) | `evaluation.service.ts` |
| Operating-state awareness | Operating mode from command, run status, settle time, maintenance override and occupancy schedule; rules scoped by mode; limits per mode | `operating-mode.ts` |
| Per-reading data quality | GOOD/UNCERTAIN/BAD with flags: source bad, null, non-numeric, outside sensor range, unit mismatch, future timestamp, clock unsynchronised, calibration overdue, unmapped; deduplicated by (data point, time); late arrival kept | `telemetry.ts`, ingestion |
| Duplicate anomaly prevention | One open anomaly per (asset, rule): a partial unique index plus an advisory lock | migration `…000100`, `persist()` |
| Anomaly → alert | One alert per anomaly, acknowledgement | `alerts`, `alert_acknowledgements` |
| Recommendation from engineering knowledge | `AUTO_PROPOSE`, a requirement and its procedure, context-aware priority, a frozen and hashed basis citing rule, requirement, procedure, sources and approved knowledge, with its gaps | `recommendations.service.ts`, ADR-034, ADR-035 |
| Procedure version pinned to the work | Records pin `procedure_version_id`; inspection form rendered and frozen; published versions immutable | assurance-service, ADR-014, ADR-036 |
| Inspection, evidence, supervisor verification, engineering review, report | Complete (Phase 3) | assurance-service |
| Separate execution, verification and outcome statuses | Three statuses plus derived assurance status (ADR-011) | `status.ts`, `record-status.ts` |
| Telemetry-window observation after submission | Re-evaluated at the end of an approved window | `verification.scheduler.ts` |
| Events | Outbox, relay, consumers, CloudEvents envelope; idempotent handlers | service-kit |
| Auth, roles, tenancy | Supabase JWT, `company_id` and assurance roles from `app_metadata`; every query scoped by tenant | service-kit |

## 3. Missing capabilities

| # | Gap | Milestone |
|---|---|---|
| 1 | Sensor and communication faults are not distinguished from equipment conditions: a dead sensor only makes rules NOT_EVALUABLE, and no instrumentation anomaly or alert is raised. Gateway status and data-point staleness are stored but never evaluated. | 1 |
| 2 | The anomaly record has no category, detection method, parameter list, component, operating state, detection count or history. `component_id` is always null. Evidence fields can be updated. | 1 |
| 3 | A rule has one fixed severity: a warning-then-critical threshold needs two rules and two anomalies. | 1 |
| 4 | Parameters that lack an approved limit or setting only appear as NOT_EVALUABLE reasons in the evaluation log. Nothing tells an engineer "this parameter requires engineering configuration" before it matters. | 1 |
| 5 | "Unknown" operating state (run status missing or stale) is treated as `off`, so restricted rules read NOT_APPLICABLE rather than NOT_EVALUABLE: missing data looks like a stopped unit. | 1 |
| 6 | No baselines (commissioned, approved, historical, per operating state), no baseline versions or approval. | 2 |
| 7 | Trend detection is slope-only: no rate of change, percentage change, EWMA or statistical deviation. No rule test against historical data. | 2 |
| 8 | No configurable severity framework, no confidence/evidence assessment, no false-positive / inconclusive lifecycle, no recurrence link. | 2 |
| 9 | Alerts: no assignment, escalation, comments, notification interval, grouping, recovery notification or audit history; no alert centre. | 3 |
| 10 | Recommendations: only `AUTO_PROPOSE` per rule; no outcome decision levels (monitor, inspect, planned, urgent, engineering review, escalate), no instrumentation path, no manual raise, no "request further inspection". Priority does not use deterioration rate, redundancy or maintenance history. | 4 |
| 11 | FSM: no adapter; `fsm_work_order_links` is unused; no work-order creation policy (automatic, approval, manual); no status synchronisation. | 5 |
| 12 | No post-maintenance monitoring of the original anomaly, no recurrence detection, no unified lifecycle timeline. | 6 |
| 13 | No condition-monitoring dashboard filters, anomaly detail page, rule editor for thresholds or baselines in the web app. | 1 to 7 |

## 4. Required schema changes (planned)

All tables keep a single owning service. Telemetry is never copied into anomaly tables: anomalies keep aggregated evidence (values, sample counts, newest timestamps) and the rule version and limit-set versions used.

| Change | Owner | Milestone |
|---|---|---|
| `anomalies`: `category`, `detection_method`, `parameter_keys`, `operating_mode`, `operating_state`, `detection_count`, `last_detected_at`, `latest_observed`, `subject_key`; `rule_id`/`rule_version_id` nullable only for sensor-health anomalies (CHECK); evidence columns immutable (trigger) | monitoring | 1 |
| `anomaly_events`: append-only, hash-chained anomaly history | monitoring | 1 |
| `asset_condition_states`: latest operating state, sensor health and evaluation time per asset (dashboard and scheduler) | monitoring | 1 |
| `equipment_baselines` (versioned, approved, calculation period, sample count, data-quality summary, operating state) | monitoring | 2 |
| Severity framework, confidence, extended anomaly lifecycle | monitoring | 2 |
| Alert lifecycle: `alert_events`, assignment, escalation, notification interval policy | monitoring | 3 |
| Recommendation outcome level, source (rule, AI-assisted, manual), "further inspection" | assurance | 4 |
| `fsm_connections` (tenant FSM settings and work-order creation policy), `fsm_work_order_links` extended with status history and creation state, `fsm_sync_events` | assurance | 5 |
| Post-maintenance observation per record and anomaly. *As built:* `post_maintenance_policies`, `post_maintenance_sessions` and `maintenance_recurrences`, all in monitoring; assurance only emits events (ADR-076 to ADR-081) | monitoring + assurance | 6 |

## 5. Required APIs (planned)

| Group | Endpoints | Milestone |
|---|---|---|
| Detection readiness | `GET /api/monitoring/v1/assets/:id/detection-readiness` | 1 |
| Sensor health | `GET /api/monitoring/v1/assets/:id/sensor-health`; internal `GET /v1/internal/assets/:id/sensor-health` (telemetry-service) | 1 |
| Anomalies | `GET /v1/anomalies` (filters: category, method, severity, asset), `GET /v1/anomalies/:id` (with history), acknowledge | 1; status changes in 2 |
| Detection rules | adopt, approve (exist); author tenant rule versions; test against history | 2 |
| Baselines | create, calculate, approve, compare, history | 2 |
| Alerts | list, acknowledge, assign, comment, escalate, resolve, history | 3 |
| Recommendations | decision levels, request inspection, manual raise, create work order | 4, 5 |
| FSM | create work order from recommendation, link existing work order, sync status (poll + internal push), connection settings | 5 |
| Lifecycle | anomaly timeline; post-maintenance observations | 6 |

The conventions are the existing ones: class-validator DTOs, `@Roles`, tenant from the token, `{ message }` errors through the shared filter, and `take: 200` lists.

## 6. Required integrations

| Integration | How |
|---|---|
| Telemetry → detection | Existing `TelemetryReceived` event and the periodic scheduler. Telemetry ingestion never waits for detection or FSM. |
| Sensor health | New internal endpoint on telemetry-service (owner of data points and gateways) |
| Detection → recommendation | Existing `AnomalyDetected` event, extended with classification. Sensor-health anomalies are routed to instrumentation requirements only (Milestone 4). |
| Recommendation → FSM | `FsmAdapter` in assurance-service (doc 10 §5), outbox-driven, idempotent, retried |
| FSM → assurance | Polling of open links, plus an internal push endpoint for when job-service emits status events |
| Inspection → anomaly lifecycle | `InspectionCompleted` / `MaintenanceVerified` emitted by assurance-service with the anomaly ids, consumed by monitoring-service (built in Milestone 6) |

## 7. The FSM, as it is on `origin/main`

Read-only review of `apps/job-service` in the FSM repository:

- `POST /jobs` (`CreateJobDto`) requires `customerId`, `customerName`, `serviceAddress` and `title`. Optional fields are `priority` (LOW, NORMAL, HIGH, EMERGENCY), `equipmentId` (crm.equipment), `templateId`, `jobTypeId`, `assignedToId`, `scheduledStart` and `scheduledEnd`, `tags`, `notes`, `internalNotes` and `customFields`.
- `GET /jobs/:id`, `GET /jobs?equipmentId=&search=`, `PATCH /jobs/:id` (priority, assignment, schedule) and `PATCH /jobs/:id/status`.
- Job status (`JobStatus`): PENDING, SCHEDULED, EN_ROUTE, ON_SITE, COMPLETED, INVOICED, PAID, CANCELLED and ON_HOLD, with a transition table. Assignment fields: `assignedToId` (lead) and `crewUserIds`. History: `job_status_history`.
- Service-to-service auth: an HS256 token signed with the FSM `JWT_SECRET`, carrying `company_id`, `role` and `svc: true`, valid for 2 minutes (`packages/auth-client/src/service-token.ts`).
- There is no idempotency key on `POST /jobs`, no webhook and no status event.

**Decision for Milestone 5.** The FSM stays the system of record for work orders, technicians and scheduling. Assurance-service gets an `FsmAdapter` (doc 10 §5) that calls job-service over HTTP with an FSM service token minted from a configured secret:

- **Idempotency.** Each creation has a key, stored before the call. The adapter first searches for a job tagged `mar:<key>`, then creates the job with that tag.
- **Status sync.** Status is polled, because there is no webhook yet. Assurance keeps a synced copy of the FSM status, never its own work-order lifecycle. The FSM's actual status values are used unchanged.
- **Local testing.** The real FSM cannot run in this repository's local stack (Auth0, separate database). For development, scenarios and the pilot rehearsal, a small `fsm-sandbox` app implements only the job-service endpoints the adapter uses, with the same DTO fields, status machine and token check. It is a contract test double, not a second work-order system. Pointing `FSM_BASE_URL` at the real job-service needs no code change.

The assurance record remains the unit of assurance evidence (ADR-020). *Changed in Milestone 5:* execution status is **not** derived from the FSM job status; the two are kept and shown apart (ADR-071). The sandbox base URL setting is `FSM_JOB_SERVICE_URL`.

## 8. Technical dependencies

- No new infrastructure. Baselines and statistics are computed in SQL and TypeScript over the existing partitioned telemetry. No time-series database and no ML library.
- Docker Desktop for the local stack (Supabase, Redis).
- FSM: for a live pilot, network access to job-service, its service-token secret and the tenant's FSM `company_id`. Each asset needs `fsm_equipment_id` set to a real crm.equipment id, and each facility needs `customer_id` and an address.
- Engineering: every limit, baseline, setting and rule needs approval by a tenant HVAC engineer. The platform content stays DRAFT and illustrative.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Detection on unapproved content produces actionable alarms | Unchanged: only tenant-approved rule versions raise anomalies (ADR-024). Sensor-health anomalies use only data-point configuration (sensor range, stale-after), never equipment limits. |
| Missing data read as normal | Unknown operating state makes mode-restricted rules NOT_EVALUABLE; stale or failed sensors raise instrumentation anomalies; data loss never clears an anomaly. |
| Duplicate work orders | Idempotency key before the call, tag search, unique link per (anomaly condition, open work order), one recommendation per (anomaly, requirement). |
| FSM unavailable | Creation and sync are outbox jobs with retry; telemetry and detection never call the FSM. |
| FSM contract drift | Adapter contract tests against the sandbox use FSM DTO field names; payload differences surface as 4xx with the response logged. The real API is confirmed at pilot onboarding. |
| Work-order completion taken as success | Separate statuses are kept; post-maintenance observation compares the original anomaly's parameters (Milestone 6); only verified maintenance plus recovery resolves an anomaly. |
| Statistics over too little or mixed data | Baselines record sample count, period, quality and operating state. They are computed only from GOOD samples in one operating state, and need engineer approval before use. |
| Scope: 7 milestones in one phase | Milestones are delivered and verified one at a time. |

## 10. Plan

| Milestone | Scope |
|---|---|
| 1 | Detection infrastructure: anomaly classification (category, method, parameters, component, operating state), anomaly history, severity escalation within a rule, detection readiness ("requires engineering configuration"), operating state (including UNKNOWN), sensor and communication health with instrumentation anomalies, condition state per asset, anomaly list and detail screens |
| 2 | Baselines; statistical trend methods (rate of change, percent change, EWMA, deviation); severity framework and confidence; extended lifecycle (false positive, inconclusive, recurrence); rule test against history |
| 3 | Alert centre: lifecycle, assignment, escalation, comments, deduplication and notification interval, recovery notifications |
| 4 | Recommendation engine: decision levels, instrumentation path, manual recommendation, further inspection, priority with deterioration rate and redundancy |
| 5 | FSM adapter, sandbox, work-order creation policy, linking, duplicate prevention, sync, retry |
| 6 | Procedure and inspection linkage on the work order, post-maintenance monitoring, recurrence, lifecycle timeline |
| 7 | Scenarios 1 to 5 end to end, performance and security checks, documentation, pilot guide |
