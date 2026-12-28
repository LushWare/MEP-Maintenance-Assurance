# 07. Telemetry and event architecture

**Status:** Fully implemented: contracts (JSON Schema + tests), quality/aggregation logic (library, tested), storage (partitioned tables, verified on PGlite). Prototype: none. Not started: ingestion endpoint, outbox relay, gateway agent (Phase 2).

## 1. Telemetry ingestion flow

```mermaid
sequenceDiagram
  participant GW as Gateway
  participant API as assurance-service /v1/telemetry/batches
  participant DB as Postgres (assurance)
  participant Q as BullMQ assurance-events
  participant CM as Condition monitoring worker
  GW->>API: POST batch (hvactor.telemetry.batch/v1), device credential
  API->>API: schema validate, authenticate gateway, check tenant
  API->>DB: INSERT telemetry_ingest_batches (gateway_id, batch_id) ON CONFLICT → 200 "duplicate batch"
  API->>API: per reading: resolve data point, assessReading() → GOOD/UNCERTAIN/BAD + flags
  API->>DB: INSERT telemetry … ON CONFLICT (data_point_id, measured_at) DO NOTHING
  API->>DB: UPDATE data_points.last_measured_at; outbox TelemetryReceived (same tx)
  API-->>GW: 202 {accepted, rejected, duplicates}
  DB-->>Q: outbox relay publishes
  Q->>CM: TelemetryReceived (assetIds)
  CM->>DB: load samples (requiredData per rule), engineering context
  CM->>CM: determineOperatingMode, evaluateRule, advanceAnomalyState
  CM->>DB: rule_states, anomalies, rule_evaluations (on change), outbox events
```

**MQTT uplink (Phase 2, Milestone 1).** A gateway can also publish the same `hvactor.telemetry.batch/v1` to `hvactor/v1/<companyId>/<gatewaySerial>/telemetry` over MQTT/TLS. telemetry-service validates it, authenticates the gateway against the topic and stores it through the same ingestion code as the HTTPS endpoint (same quality, idempotency and `TelemetryReceived` event), then publishes an `hvactor.telemetry.ack/v1` on the gateway's ack topic. Gateway online/offline comes from a retained `status` message and the MQTT will. See [20-iot-foundation-mqtt.md](20-iot-foundation-mqtt.md).

## 2. Data quality (deterministic, at ingestion)

`assessReading()` ([telemetry.ts](../../packages/assurance-core/src/telemetry.ts)):

| Quality | When | Use |
|---|---|---|
| BAD | Unmapped data point; source reports BAD; null value; wrong value type; outside the **sensor's** measurement range; unit mismatch; timestamp further in the future than allowed skew | Stored (for audit and diagnostics), never used for decisions |
| UNCERTAIN | Source UNCERTAIN; calibration overdue; gateway clock not synchronised | Used only by rules that set `acceptUncertainQuality: true` |
| GOOD | Otherwise | Used |
| (flag) LATE_ARRIVAL | Buffered data arriving late | Still GOOD: buffered data is valid data |

The raw value is stored as received. Nothing is interpolated or substituted. The sensor measurement range is a property of the installed device (from its datasheet), not an engineering limit of the equipment.

## 3. Storage

- `assurance.telemetry`: monthly RANGE partitions on `measured_at`, PK `(data_point_id, measured_at)` (idempotent writes), `company_id` indexed with time, FK to `data_points`, CHECKs on quality and single-value columns. Partitions are created ahead by `assurance_ensure_telemetry_partitions()` (daily job); retention drops whole partitions via `assurance_drop_telemetry_partitions_before()` only with an approved retention period. Readings for a month with no partition are rejected (verified).
- `assurance.telemetry_rollups`: 15 min / 1 h / 1 day buckets with counts by quality, min/max/avg, for dashboards and long trend windows.
- Why not TimescaleDB: not available for Postgres 17 on Supabase (ADR-004). Native partitioning works now; pg_partman can take over partition maintenance where the project has it enabled.

**Volume estimate (pilot, indicative).** 4 assets × ~15 points × 1 reading/min ≈ 86,400 readings/day ≈ 2.6 M/month. Well within one Postgres partition per month. At 100 sites, 1-minute data reaches roughly 2.6 G rows/year: still feasible with partitioning and rollups, and the point at which a dedicated time-series store should be re-evaluated (ADR-004 review trigger).

## 4. Evaluation windows and operating mode

Rules declare inputs with an aggregation (LATEST / AVG / MIN / MAX), a window, `maxAgeSeconds` and `minSamples`. `requiredData(rule)` tells the worker exactly which parameters and look-back to load. Missing, stale, sparse or BAD data → the input is UNKNOWN → Kleene logic → the rule is NOT_EVALUABLE unless the other operands already make the result certain (for example `all(...)` with a FALSE operand).

`determineOperatingMode()` ([operating-mode.ts](../../packages/assurance-core/src/operating-mode.ts)) classifies maintenance / off / start_up / running(_occupied/_unoccupied). An unknown run status is treated as off, and an unconfigured settle time keeps the unit in start_up. Either way condition rules are suppressed rather than run on transients.

## 5. Domain events

Envelope: CloudEvents 1.0 ([domain-event.schema.json](../../packages/assurance-contracts/schemas/domain-event.schema.json), [examples](../../content/examples/domain-events.illustrative.json)): `specversion, id (uuid), type, source, time, companyid, subject, correlationid, causationid, data`. Every event belongs to one tenant.

| Event type (`hvactor.assurance.*.v1`) | Emitted when | Consumers |
|---|---|---|
| `TelemetryReceived` | batch accepted (per batch, not per reading) | condition monitoring |
| `SensorDisconnected` | data point stale / fieldbus error / persistent BAD | alerts, dashboard |
| `EquipmentConditionChanged` | asset condition state changes (NORMAL/WATCH/WARNING/CRITICAL/UNKNOWN/NOT_MONITORED) | dashboard, partner webhooks (later) |
| `AnomalyDetected` / `AnomalyCleared` | anomaly raised / cleared (RULE, MAINTENANCE_VERIFIED, USER) | alerts, planning |
| `MaintenanceRecommended` | recommendation proposed | supervisor queue |
| `WorkOrderCreated` | FSM job created for a record | record timeline |
| `InspectionCompleted` | technician submits | verification |
| `MaintenanceVerified` | supervisor verifies / rejects / returns | verification |
| `AssuranceOutcomeGenerated` | outcome computed or record sealed | reports, FSM, partner webhooks (later) |

Delivery: **transactional outbox** (`assurance.outbox_events`, written in the same transaction as the state change) → relay → BullMQ queue `assurance-events` via the existing `packages/queue` (ADR-007). At-least-once; consumers are idempotent on `id`. `correlationid` = assurance record id once known, so a whole cycle can be traced.

## 6. Gateway / sensor health

`device_status_events` records gateway online/offline, fieldbus errors and staleness transitions. A data point is stale when `now - last_measured_at > stale_after_seconds`. Staleness of a MANDATORY slot sets the asset condition to UNKNOWN for the affected rules. It never clears an active anomaly (verified by the rule-engine tests).
