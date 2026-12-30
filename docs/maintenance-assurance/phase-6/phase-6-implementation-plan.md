# Phase 6 implementation plan: integration, pilot and validation

> **Status (2026-12-30).** M1–M6 are implemented; M7 has the demonstration runner (`pnpm demo:run`), the hardening from the scenario findings and the 17 documents. Changes against this plan: ADR-099 (`storableJson`, DEF-002) and ADR-100 (reference clock tolerance, DEF-006) were added; scenario 21 checks a second tenant through the API, with a second local user in `dev-seed`; no separate demonstration pilot is seeded (one can be created on the Pilots page, kind DEMONSTRATION, SIMULATED only). Results are in the [completion report](phase-6-completion-report.md).

Read with the [audit](existing-system-integration-audit.md). This plan builds only what the audit found missing. No new service, app or database; every addition goes into the service that owns the data, and every rule of earlier phases still holds (no invented engineering values, four-eyes on approvals, append-only history, strict table ownership).

## 1. Milestones

| # | Scope | Service and files | Database |
|---|---|---|---|
| M1 | Field devices, calibrations, data-point detail, sensor commissioning with reference check and four-eyes verification; commissioning status in sensor health | telemetry-service `devices/*` (new module); `assurance-core/commissioning.ts` | `devices` + accuracy, datasheet reference; `data_points` + installation location, measurement type; `sensor_mappings` + `component_id`; new `sensor_commissioning_records` (append-only apart from a one-time verification) |
| M2 | Integration health: outbox backlog and failures, silent gateways, stale points, rejections, MQTT, FSM requests in error, evaluation lag; one aggregated endpoint | `/v1/internal/integration-health` in each service; `/v1/integration-health` in assurance-service; `assurance-core/integration-health.ts` | none |
| M3 | Pilot deployments, computed engineering commissioning checklist, four-eyes approval bound to the checklist hash, activation refused if the configuration changed | assurance-service `pilot/*`; `assurance-core/pilot-commissioning.ts` | `pilot_deployments`, `pilot_events`, `pilot_commissioning_reviews` |
| M4 | Pilot KPIs computed from records (with "not measured" and reason), KPI snapshots, validation runs, defect register | assurance-service `pilot/kpi.*`, `validation/*`, `defects/*`; internal KPI endpoints in telemetry and monitoring | `pilot_kpi_snapshots`, `validation_runs`, `defects`, `defect_events` |
| M5 | Live scenarios: successful, partial, unsuccessful, inconclusive and pending outcomes, recurrence, context prioritisation, data quality and failures, offline sync, commissioning and pilot, second-tenant isolation; runner records validation runs | `scripts/scenarios/s12…s20` | none |
| M6 | Web: commissioning on the devices page, pilot page (checklist, approval, KPIs, validation runs), defects page, home dashboard (integration health, data quality, verification and review backlog, recurrence) | `apps/web` | none |
| M7 | Demonstration environment (demonstration pilot, `pnpm demo:run`), hardening from M5 findings, the 17 documents | `scripts/demo`, docs | none |

All Phase 6 tables arrive in one additive migration, `20270112000000_phase6_commissioning_pilot`, with CHECK constraints and guard triggers in SQL, and `db:verify` sections for each.

## 2. Design decisions

1. **Commissioning does not change telemetry quality.** An uncommissioned point is reported as such in sensor health, detection readiness and the pilot checklist, but its readings keep the quality the ingestion assessment gives them. Changing quality would silently change every existing rule result; whether an uncommissioned point may drive decisions is the pilot's engineering decision, made through the checklist (ADR-094).
2. **The reference check uses only stated values.** Telemetry is compared with a reference reading from a calibrated instrument. The allowed difference is the device's stated accuracy plus the instrument's stated uncertainty, both entered by people from datasheets and certificates. With either missing, the check is MISSING, not PASS (ADR-095).
3. **Commissioning goes stale.** Each record stores a hash of the device, data point, mapping and calibration it checked. If any of those change, the point's status becomes RECOMMISSIONING_REQUIRED (ADR-095).
4. **The pilot checklist is computed, never ticked by hand.** It reads the existing readiness sources (engineering context, detection readiness, procedure readiness, sensor commissioning, context, review policy). An engineer other than the preparer approves it; the approval stores the checklist hash; activation recomputes and refuses if the hash differs (ADR-096).
5. **KPIs are counted from records.** Each KPI states its numerator, denominator and window, and its data classification. A KPI without data is NOT_MEASURED with a reason. No KPI has a built-in target; targets are recorded by people with the pilot (ADR-097).
6. **Validation runs and defects are records.** The scenario runner stores each run with its data classification (SIMULATED for every scenario). Defects keep an append-only history and need a retest reference to close as fixed (ADR-098).

## 3. APIs

| Method and path (via gateway) | Roles |
|---|---|
| `GET/POST /api/telemetry/v1/devices`, `POST …/devices/:id` | read: all; write: SYSTEM_ADMIN, HVAC_ENGINEER, MAINTENANCE_SUPERVISOR |
| `POST /api/telemetry/v1/data-points/:id/details` | as above |
| `GET/POST /api/telemetry/v1/calibrations` | write: TECHNICIAN and above |
| `POST /api/telemetry/v1/data-points/:id/commissioning`, `GET …/commissioning` | perform: TECHNICIAN, HVAC_ENGINEER, MAINTENANCE_SUPERVISOR |
| `POST /api/telemetry/v1/commissioning/:id/verify` | HVAC_ENGINEER, MAINTENANCE_SUPERVISOR; not the performer |
| `GET /api/assurance/v1/integration-health` | all authenticated |
| `GET/POST /api/assurance/v1/pilots`, `GET …/pilots/:id`, `POST …/:id/status` | write: FACILITY_MANAGER, HVAC_ENGINEER, SYSTEM_ADMIN |
| `GET …/pilots/:id/checklist`, `POST …/:id/commissioning-reviews`, `POST …/commissioning-reviews/:id/decision` | prepare: HVAC_ENGINEER, MAINTENANCE_SUPERVISOR; decide: HVAC_ENGINEER, not the preparer |
| `GET …/pilots/:id/kpis`, `POST …/:id/kpi-snapshots`, `GET …/kpi-snapshots` | read: all; snapshot: HVAC_ENGINEER, FACILITY_MANAGER, SYSTEM_ADMIN |
| `GET/POST /api/assurance/v1/validation-runs` | write: SYSTEM_ADMIN, HVAC_ENGINEER |
| `GET/POST /api/assurance/v1/defects`, `POST …/defects/:id/transition` | all except FACILITY_MANAGER write limited to reporting |

## 4. Tests

- Unit: `commissioning.test.ts`, `pilot-commissioning.test.ts`, `pilot-kpis.test.ts`, `integration-health.test.ts` in assurance-core.
- Database: `db:verify` sections 21–23 (commissioning records, pilot reviews, KPI snapshots, validation runs, defects).
- Live: scenarios 12–20 on an isolated stack.
- `pnpm verify` green before every commit.

## 5. Dependencies that make the schedule unrealistic if absent

| Dependency | Needed for | Status on 2026-12-30 |
|---|---|---|
| Pilot facility, access and permits | Workstream 2, 9 | Not available |
| Sensors and gateways purchased and installed by qualified personnel | Workstream 2 | Not available |
| OEM data, design specifications and commissioning records for pilot AHUs and pumps | Workstream 3 | Not available |
| Two qualified engineers to author and approve values (four-eyes) | Workstream 3 | Not available |
| Customer FSM staging | Workstream 1 step 5 against the real FSM | Not available (sandbox only) |
| Technicians and supervisors for real maintenance | Workstream 4, 9 | Not available |

Everything that can be built and validated without these is built in M1–M7 and validated with clearly labelled simulated data. What depends on them is reported as **Blocked**, never as done.
