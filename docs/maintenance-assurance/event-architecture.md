# Event architecture (Phase 4)

Phase 4 adds no new messaging infrastructure. It uses the Phase 1 to 3 pattern: a transactional outbox per service, a relay into one BullMQ queue per subscribing service, and a strict schema for every event. This document lists the events the Phase 4 flow depends on: who emits each, who consumes it, and the guarantees. The telemetry path (gateway → ingestion → `TelemetryReceived`) is in [07-telemetry-and-event-architecture.md](07-telemetry-and-event-architecture.md) and [20-iot-foundation-mqtt.md](20-iot-foundation-mqtt.md).

## Mechanics (unchanged from Phase 1)

- **Envelope.** CloudEvents 1.0 fields (`specversion`, `id`, `type`, `source`, `time`, `subject`, `companyid`, optional `correlationid` and `causationid`, and `data`), checked by `packages/assurance-contracts/schemas/domain-event.schema.json`. The schema is strict: `additionalProperties: false` on every `data` shape. `OutboxService.build` refuses an invalid event, so the state change that wanted it rolls back too.
- **Atomicity.** `outbox.add(tx, …)` writes the `outbox_events` row in the same transaction as the state change (ADR-007). An event exists if and only if the change committed.
- **Relay.** Each service polls PENDING rows with `FOR UPDATE SKIP LOCKED`, so concurrent relays are safe. It copies each row into the queue `assurance-events.<service>` of every subscriber in `EVENT_ROUTES`, using the event id as the BullMQ job id. A failed copy backs off exponentially (1 s doubling, capped at 60 s). After 10 attempts the row is FAILED.
- **Consumption.** `EventConsumer` runs the service's handler map (concurrency 4; BullMQ retries 5 times). Handlers are idempotent. Monitoring deduplicates history on the event id, post-maintenance sessions are unique per (anomaly, record), and a rule recommendation is unique per anomaly and requirement (a partial unique index).
- **No Redis, no events.** Without `REDIS_URL` the services still run. Events stay PENDING, and monitoring runs only on the scheduler and on demand.
- **Tenant.** `companyid` is on every event, and every handler uses it for its queries. No handler trusts a tenant id from `data`.

## The Phase 4 flow as events

```
telemetry ──TelemetryReceived──▶ monitoring: evaluate asset
                                    │ rule triggers after persistence
                                    ├─ anomaly + alert (same transaction)
                                    ├──AnomalyDetected────────────▶ assurance: propose recommendation (AUTO_PROPOSE)
                                    └──ConditionAlertCreated        (no subscriber yet: notification channel hook)
person approves recommendation ──MaintenanceRecommendationDecided──▶ assurance: start the tenant's workflow
FSM job created / linked / covered ──WorkOrderCreated──────────────▶ monitoring: anomaly + alert history
FSM job changes (poll or push) ──WorkOrderStatusChanged────────────▶ monitoring: history; COMPLETED → post-maintenance session
technician submits inspection ──InspectionCompleted (anomalyIds)──▶ monitoring: history; session (if first completion)
supervisor verifies / rejects ──MaintenanceVerified (anomalyIds)───▶ monitoring: history; session verification
monitoring after maintenance ──PostMaintenanceMonitoringStarted / PostMaintenanceObservationCompleted
same condition returns after maintenance ──AnomalyRecurrenceDetected
anomaly cleared (rule, sensor health, a person, verified maintenance) ──AnomalyCleared──▶ assurance: expire open recommendations
```

## Event catalogue (Phase 4 relevant)

| Event (`hvactor.assurance.<Name>.v1`) | Emitted by | Consumed by | Key data |
|---|---|---|---|
| `TelemetryReceived` | telemetry-service (ingestion) | monitoring-service: `evaluateAsset` | gateway, batch, asset ids |
| `AnomalyDetected` | monitoring-service (evaluation, sensor health) | assurance-service: recommendation engine | anomaly, rule and version, category, detection method, severity, confidence, occurrence, observed values |
| `AnomalyCleared` | monitoring-service | assurance-service: expires open recommendations when dismissed or restored (instrumentation) | `clearedBy`: RULE, SENSOR_HEALTH, USER (false positive), MAINTENANCE_VERIFIED |
| `ConditionAlertCreated`, `…Acknowledged`, `…Assigned`, `…Escalated`, `…Resolved`, `…Closed` | monitoring-service (alert centre) | none yet: the hook for an external notification channel | alert, anomaly, kind, severity, stage |
| `MaintenanceRecommended` | assurance-service | none (audit and integration) | recommendation, outcome, path, priority |
| `MaintenanceRecommendationDecided` | assurance-service | assurance-service: work-order workflow | decision, decider, outcome |
| `MaintenanceRecommendationWithdrawn` | assurance-service | none | reason |
| `WorkOrderCreated` | assurance-service | monitoring-service: anomaly and alert history | kind CREATED, LINKED_EXISTING or COVERED; FSM job, workflow, priority |
| `WorkOrderStatusChanged` | assurance-service (FSM sync) | monitoring-service: history; post-maintenance start on WORK_COMPLETED | changes, phase, source POLL or PUSH, covered anomalies, record statuses |
| `InspectionCompleted` | assurance-service | monitoring-service: history; post-maintenance start | record, inspection, `anomalyIds`, work-order link, FSM job number |
| `MaintenanceVerified` | assurance-service (supervisor review) | monitoring-service: history; session verification status | verification status, reviewer, `anomalyIds` |
| `PostMaintenanceMonitoringStarted` | monitoring-service | none (the lifecycle view reads monitoring's own history) | session, trigger, window end, policy version |
| `PostMaintenanceObservationCompleted` | monitoring-service | none | outcome APPARENTLY_RECOVERED, PERSISTS, RECURRING, INSUFFICIENT_DATA or NOT_OBSERVABLE; counts. **There is no success field**: the schema refuses one (negative contract test). |
| `AnomalyRecurrenceDetected` | monitoring-service | none | new occurrence, previous occurrence, session, time since maintenance |

Routes are declared in `packages/service-kit/src/events/event-routes.ts`. A route is added only when the subscriber has a handler, because an unconsumed queue just grows.

## Guarantees the Phase 4 flow relies on

1. **No event, no state change; no state change, no event.** Detection writes the anomaly, its history, its alert and `AnomalyDetected` in one transaction. A recommendation exists only after the anomaly does.
2. **At-least-once delivery, idempotent handling.** A redelivered `InspectionCompleted` does not start a second session, because a unique key and an advisory lock guard each (anomaly, record) pair. A redelivered `WorkOrderCreated` does not add a second history entry, because entries are deduplicated on the event id.
3. **Ordering is not assumed.** `InspectionCompleted` can arrive before or after the FSM completion's `WorkOrderStatusChanged`. Whichever arrives first starts the session; the other is recorded as history.
4. **The FSM is never on the event path for detection.** Telemetry → evaluation → anomaly → alert → recommendation runs with the FSM switched off (scenario 10) or unreachable.
5. **Causation.** Handlers pass the incoming event id as `causationid` on the events they emit, so a chain can be followed from telemetry to monitoring after maintenance.

## Observed in validation

On the isolated stack, every Phase 4 event emitted during the probes and scenarios passed the strict schema and was PUBLISHED. The M6 probe checked the outbox for PostMaintenance\*, InspectionCompleted and MaintenanceVerified rows that were not published, and found none. See [testing-and-validation.md](testing-and-validation.md).

## Not in Phase 4

- A notification channel (e-mail, SMS, push) subscribing to `ConditionAlert*`. In-app notifications exist (`alert_notifications`).
- An FSM-side event stream: job-service has no status events, so synchronisation polls (see [work-order-synchronization.md](work-order-synchronization.md)).
- A dead-letter view for FAILED outbox rows. They are visible in the database only.


---

# Phase 5 events

| Event | Emitter | When | Consumers |
|---|---|---|---|
| `AssuranceOutcomeGenerated.v1` (extended) | assurance-service | a record is finalized; now carries `recordNumber`, `classification`, `finalOutcome`, `overridden`, `reviewRequirement`, `assessmentId`, `finalizedBy` | none subscribed yet (FSM write-back and reporting later) |
| `AssuranceRecordReopened.v1` | assurance-service | a final record is reopened | none subscribed yet |
| `AcceptanceCriteriaSetApproved.v1` | assurance-service | a criteria set version is approved | none subscribed yet |
| `ConditionAlertContextAssessed.v1` | monitoring-service | an alert's contextual priority is assessed and changed | none subscribed yet |

All four go through the transactional outbox and are validated against `domain-event.schema.json`. Calls between services stay synchronous and read-only: assurance → monitoring (measurement health), assurance → asset (context, area compliance, asset summaries), monitoring → asset (context evaluation). Each call is made after commit or outside the transaction. A failure degrades the result with a stated caveat and never blocks the original action.
