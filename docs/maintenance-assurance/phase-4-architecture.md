# Phase 4 architecture: anomaly detection and FSM integration

**Status:** Milestones 1 to 7 implemented on branch `phase4-anomaly-fsm`. Milestone 7 validated the whole flow live (scenarios 6–11, [testing-and-validation.md](testing-and-validation.md)), added tenant rule authoring (ADR-082), and prepared the pilot ([pilot-deployment-guide.md](pilot-deployment-guide.md)). The reasoning behind this layout is in the [assessment](phase-4-assessment.md) and in ADR-046 to ADR-050 ([17](17-technical-decisions.md)).

## Where each capability lives

Phase 4 adds no service. Each capability goes into the service that already owns its data (ADR-046).

| Capability | Pure logic (`@tscrm/assurance-core`) | Persistence and API | Milestone |
|---|---|---|---|
| Rule evaluation, limits, operating mode and state | `rule-engine.ts`, `operating-mode.ts`, `limits.ts` | monitoring-service `evaluation/` | 1 (built) |
| Classification, detection readiness, sensor health | `detection.ts` | monitoring-service `evaluation/condition.service.ts` | 1 (built) |
| Per-point health inputs | none | telemetry-service `samples/sensor-health.service.ts` (internal API) | 1 (built) |
| Anomaly record and history | `audit-chain` (hashing) | monitoring-service `anomalies/` | 1 (built) |
| Trend, change, EWMA, baseline deviation, derived parameters | `rule-engine.ts`, `telemetry.ts`, `baseline.ts` | monitoring-service `evaluation/asset-data.service.ts` | 2 (built) |
| Baselines (calculation, four-eyes approval, compare) | `baseline.ts` | monitoring-service `baselines/` | 2 (built) |
| Confidence, review and dismissal, recurrence | `confidence.ts` | monitoring-service `anomalies/`, `evaluation/` | 2 (built) |
| Rule test against history | `replay.ts` | monitoring-service `rules/rule-test.service.ts` | 2 (built) |
| Alert centre (lifecycle, assignment, escalation, notifications, policy) | `alerts.ts` | monitoring-service `alerts/` | 3 (built) |
| Recommendation engine | `recommendation-engine` (outcome, path, priority, redundancy, matching, interpretation, approval), `recommendation` basis | assurance-service `recommendations/` (engine, decisions, policy, history); see [maintenance-recommendation-engine.md](maintenance-recommendation-engine.md) | 4 (built) |
| FSM adapter, work-order requests, duplicate cover, status sync, follow-up | `fsm-integration.ts` (workflow, priority mapping, cover, status meaning, content) | assurance-service `fsm/` plus a local `fsm-sandbox` test double; monitoring-service `work-orders/` (history only); see [fsm-integration.md](fsm-integration.md) | 5 (built) |
| Procedure linkage, inspection and verification events, unified lifecycle | none (reads of existing histories) | assurance-service `records/lifecycle-events.ts`, `records/lifecycle.controller.ts`, `fsm/` (linkage); monitoring-service `post-maintenance/` (anomaly lifecycle); see [procedure-integration.md](procedure-integration.md) | 6 (built) |
| Monitoring after maintenance, recurrence after maintenance, resolution by maintenance | `post-maintenance.ts` (policy check, window, tally, observation, recurrence, resolution check) | monitoring-service `post-maintenance/` (service, scheduler, controllers); see [post-maintenance-monitoring.md](post-maintenance-monitoring.md) | 6 (built) |

## Data flow (Milestone 1)

```
gateway ──MQTT/HTTPS──▶ telemetry-service ──▶ telemetry_samples, data_points.last_measured_at
                                  │
                                  └─ GET /v1/internal/assets/:id/sensor-health   (per-point inputs)
                                                         ▲
scheduler / POST /assets/:id/evaluate                    │
        │                                                │
        ▼                                                │
monitoring-service EvaluationService.run ────────────────┘
  1. asset context, effective rules, parameters, maintenance context   (asset-service, assurance-service)
  2. samples for the rules' inputs plus run status and command           (telemetry-service)
  3. determineOperatingMode -> {mode, state}                             (core)
  4. per rule: evaluateRule -> evaluateSeverity -> classifyRule -> advanceAnomalyState
  5. assessSensorHealth per point -> instrumentationFindings            (core)
  6. one transaction per change: anomaly, alert, anomaly_events, outbox (AnomalyDetected / AnomalyCleared)
  7. upsert asset_condition_states
        │
        ▼ outbox -> BullMQ
assurance-service: AnomalyDetected -> recommendation (equipment path for rule anomalies; SENSOR_HEALTH -> instrument check, never equipment maintenance)
assurance-service: AnomalyCleared (false positive / instrument restored) -> open recommendations expire
```

Telemetry and evaluation never call the FSM. If assurance-service is down, AnomalyDetected stays in the outbox and is delivered later. Detection does not wait for it.

## Status separation

The brief requires anomaly, alert, recommendation, work-order, inspection and outcome statuses to stay separate. Each one lives in its own table and is owned by one service:

| Status | Table | Owner | Values |
|---|---|---|---|
| Anomaly | `anomalies.status` | monitoring | ACTIVE, ACKNOWLEDGED, CLEARED, RESOLVED_BY_MAINTENANCE, DISMISSED |
| Alert | `alerts.status` | monitoring | OPEN, ACKNOWLEDGED, RESOLVED, CLOSED (stage derived; resolves only when its anomaly closes) |
| Recommendation | `maintenance_recommendations.status` | assurance | PROPOSED, INSPECTION_REQUESTED, APPROVED, REJECTED, WORK_ORDER_CREATED, SUPERSEDED, EXPIRED (outcome and path are separate attributes) |
| Work-order request | `work_order_requests.status` | assurance | PENDING_APPROVAL, QUEUED, CREATED, LINKED, FAILED, REJECTED, CANCELLED |
| Work order | `fsm_work_order_links.fsm_status` | assurance (copy) | the FSM's JobStatus as last synced (PENDING … PAID, CANCELLED, ON_HOLD); the FSM is the owner. Not used to derive execution (ADR-071) |
| Execution, verification | `assurance_records.execution_status`, `verification_status` | assurance | Phase 3 |
| Outcome | `assurance_records.outcome_status` | assurance | Phase 3 |
| Observation after maintenance | `post_maintenance_sessions.status`, `outcome` | monitoring | AWAITING_POLICY, OBSERVING, CONCLUDED; outcome APPARENTLY_RECOVERED, PERSISTS, RECURRING, INSUFFICIENT_DATA, NOT_OBSERVABLE (an observation, never a maintenance result) |

Clearing an anomaly never closes a work order and closes a recommendation only when the anomaly was dismissed as a false positive or an instrument check is no longer needed (expiry), and completing a work order never clears an anomaly. After maintenance the condition is observed for the tenant's approved window; the observation (`post_maintenance_sessions.outcome`) is its own fact, and only a person resolves the anomaly by maintenance, after observed recovery and a verified record (ADR-077).

## Equipment condition versus instrumentation

Every anomaly has a `detection_method`. `SENSOR_HEALTH` anomalies describe the instrumentation, not the equipment (ADR-047):

- They have no rule (`rule_id` null), enforced by the CHECK `anomalies_rule_iff_not_sensor_health`.
- Only they may use the categories SENSOR_FAULT, COMMUNICATION_FAULT and DATA_QUALITY (CHECK `anomalies_instrumentation_category`).
- The equipment condition (`GET /assets/:id/condition`) is computed from the other anomalies. Open instrumentation issues make it UNKNOWN, never FAULT.
- assurance-service ignores them, so they never propose maintenance.

## Security and tenancy

The rules are unchanged from Phase 3 ([14](14-security-and-governance.md)):

- Every new table carries `company_id`, with a tenant trigger where rows reference another table.
- Internal endpoints require a service token.
- Table ownership is checked by `pnpm check:ownership`. monitoring-service now also owns `anomaly_events`, `asset_condition_states`, (Milestone 2) `equipment_baselines`, and (Milestone 3) `alert_events`, `alert_notifications`, `alert_assignments`, `alert_policies` and `alert_responders`. monitoring-service (Milestone 6) also owns `post_maintenance_policies`, `post_maintenance_sessions` and `maintenance_recurrences`. assurance-service (Milestone 5) owns `work_order_requests`, `work_order_events` and `fsm_integration_settings`; the FSM service-token secret is deployment configuration, and the push endpoint `POST /v1/fsm/events` accepts only an FSM service token for the same company.
