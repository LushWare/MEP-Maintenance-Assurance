# End-to-end system architecture (Phase 6)

Read with the [integration audit](existing-system-integration-audit.md). Phase 6 added no service, app or database: each addition lives in the service that owns the data. This document shows the whole chain as it runs now, and where Phase 6 changed it.

## 1. The chain

```
 field device ──(read-only)──► gateway ──HTTPS / MQTT──► telemetry-service ──outbox──► monitoring-service
   (sensor, VFD, BMS point)     (credential per gateway)   ingest, quality flags,        rules, anomalies,
                                                           commissioning (Phase 6)       alerts, post-maintenance
                                                                                               │ outbox
                                                                                               ▼
  web (Next.js) ◄──── api-gateway ◄──── asset-service                                   assurance-service
  pages, offline      /api/* proxy,     facilities, areas, assets,                      recommendations, FSM work orders,
  inspection queue    blocks internal   values + approvals, context                     records, inspections, offline sync,
                                                                                        outcome verification, pilots,
                                                                                        validation runs, defects (Phase 6)
                                                                                               │ REST (service token)
                                                                                               ▼
                                                                                        FSM (sandbox locally)
```

| Step | Owner | What happens | Phase 6 change |
|---|---|---|---|
| 1. Reading | gateway | A field device is read, never written to (no control output in the MVP) | none |
| 2. Ingestion | telemetry-service | Batch authenticated by gateway credential; each reading assessed (unit, range, numeric, source quality, time) and stored with flags; duplicates and replays absorbed | `hashCredential` moved to `gateways/credential.ts` (DEF-001) |
| 3. Commissioning | telemetry-service | Device, calibration, data-point details; commissioning record against a reference reading; second-person verification | new `devices/` module, `assurance-core/commissioning.ts` |
| 4. Detection | monitoring-service | Approved rules on approved values; anomalies (equipment or instrumentation); alerts with contextual priority | commissioning status shown in sensor health (information only, ADR-094) |
| 5. Recommendation | assurance-service | Recommendation with basis, approval, FSM work-order request | basis stored with `storableJson` (DEF-002) |
| 6. Work | assurance-service + FSM | Record issued, inspection form (online or offline), evidence, submission, supervisor verification | `assuranceStatus` stays AWAITING_OUTCOME until finalization (DEF-004) |
| 7. Outcome | assurance-service | Pre/post comparison, telemetry window, classification, review policy, decisions, finalization (sealed snapshot) | snapshot and decision details stored with `storableJson` |
| 8. After | monitoring-service | Post-maintenance monitoring, recurrence detection linked to the maintenance | none |
| 9. Pilot | assurance-service | Pilot deployment, computed commissioning checklist, four-eyes sign-off, activation, KPIs, snapshots | new `pilot/` module |
| 10. Validation | assurance-service | Validation runs (recorded by the scenario runner) and the defect register | new |

## 2. Cross-service reads added in Phase 6

All internal reads go through `ServiceClient` with a service token; the gateway refuses `/v1/internal/*` from outside.

| Caller | Called | Path | Purpose |
|---|---|---|---|
| assurance | telemetry | `/v1/internal/assets/:id/commissioning` | Sensor commissioning status for the checklist |
| assurance | telemetry | `/v1/internal/integration-health` | Gateways, stale points, ingestion, MQTT |
| assurance | monitoring | `/v1/internal/integration-health` | Evaluation lag |
| assurance | telemetry, monitoring | `/v1/internal/kpi-facts` | Counts for the pilot KPIs |
| assurance | asset, monitoring | existing readiness, context and policy endpoints | Checklist items |
| monitoring | telemetry | existing sensor-health input | now carries commissioning status |

A source that does not answer is reported UNAVAILABLE (checklist) or UNKNOWN (integration health) or NOT_MEASURED (KPI). It never counts as passed.

## 3. Data added (migration `20270112000000_phase6_commissioning_pilot`)

| Table | Owner | Guard |
|---|---|---|
| `sensor_commissioning_records` | telemetry | append-only apart from a one-time verification; tenant trigger (data point of the same tenant); performer cannot verify |
| `pilot_deployments`, `pilot_events` | assurance | events append-only; DEMONSTRATION is SIMULATED (CHECK) |
| `pilot_commissioning_reviews` | assurance | an APPROVED review has no blocking gap and a different decider (CHECK) |
| `pilot_kpi_snapshots` | assurance | append-only, SHA-256 of the KPI array |
| `validation_runs` | assurance | append-only; PASSED means every check passed |
| `defects`, `defect_events` | assurance | VERIFIED needs a PASSED run of the same tenant (trigger); events append-only |

`devices`, `sensor_calibrations` and `data_points` gained columns (accuracy, datasheet reference, installation location, measurement type); `sensor_mappings` gained `component_id`.

## 4. Hash chains and stored numbers (ADR-099)

Records hashed in Phases 3–5 (event chains, decisions, sealed snapshots, audit entries) hash `canonicalJson` of a value and then store it as JSONB through Prisma. Scenario 6 showed that a full-precision double such as `-2181.9514767748706` is stored as `-2181.951476774871`, so the stored row no longer matched its hash (DEF-002). Every hashed JSON value is now passed through `storableJson` first, which rounds non-integers to 15 significant digits (exactly representable through the JSONB round trip) and normalises dates and `undefined`. Rows written before the fix keep their original hash; the chain check reports them, and they are local test data.

## 5. What is not integrated

| Interface | State |
|---|---|
| Customer FSM | Sandbox only (`apps/fsm-sandbox`); contract per doc 10 |
| Physical gateways and sensors | Simulated gateway and scenario test gateways only |
| BMS | Not connected; BMS points are modelled as a data-point source |
| Equipment control | Not implemented, by design (MVP is read-only) |
