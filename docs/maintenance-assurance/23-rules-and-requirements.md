# 23. Rules, triggers and traceable requirements (Phase 3, Milestone 2)

**Status:** Implemented and verified on the local stack (2026-12-28). Platform rule content: Prototype (DRAFT, illustrative, no numeric limits, sources PENDING). Rules run in simulation until a tenant engineer adopts them and a second engineer approves them.

This milestone lets approved rules fire on more than live telemetry: on recorded asset events, on running hours and on start counts, using the asset's operating schedule and criticality. Every recommendation an approved rule proposes now carries a frozen *basis* that traces it to the rule, the requirement, the procedure, the sources and the approved knowledge it rests on. It builds on [doc 08](08-maintenance-assurance-engine-design.md) (engine), [doc 11](11-context-awareness-data-model.md) (context) and [doc 22](22-engineering-knowledge.md) (knowledge).

## 1. Principles

- **Rules hold no numbers.** Intervals, start-count limits and thresholds come from the asset's approved settings and limit sets. A rule names the setting, such as `maintenance.bearing_inspection.start_cycles`.
- **Unknown is not false.** Missing telemetry, events that cannot be fetched or a setting that is not approved make a condition NOT_EVALUABLE. They never make it pass.
- **Counts are lower bounds when coverage is incomplete.** If the run status has gaps, `runtime ≥ interval` can still be TRUE (the true runtime is at least as large), but `runtime < interval` cannot be shown.
- **Events are evidence.** They are never edited or deleted. A wrong entry is voided with a reason, and the void is itself audited.
- **Priority is proposed, not decided.** Criticality can only raise it. A maintenance supervisor still approves, rejects or re-prioritises.
- **The basis is assembled, not written.** Every field comes from a record. Gaps are listed, not filled in.

## 2. Rule types and conditions

| Rule type | Condition | Reference time | Source of the count |
|---|---|---|---|
| `RUNTIME_BASED` | `runtimeSince {requirementKey, op, right}` | Last ASSURED completion of the requirement, else commissioning | telemetry-service usage (run status) |
| `CYCLE_BASED` (new) | `cyclesSince {requirementKey, parameterKey?, op, right}` | Same | Starts (false → true) of `parameterKey`, default the asset's run status |
| `EVENT_BASED` (new) | `eventSince {requirementKey, eventTypes[], componentTypes?, op?, right?}` | Same; with no reference, every recorded event | asset-service event log (not voided, not in the future) |

Without `op`/`right`, `eventSince` holds when at least one matching event exists. This is structural ("anything after the last inspection"), not a threshold. With them, the event count is compared against an approved setting. The schema requires `op` and `right` together.

`TriggerKind` gains `CYCLE_BASED` and `EVENT_BASED`. The content test requires every requirement trigger's kind to match the type of the rule behind it, and every `cyclesSince` parameter to be boolean.

New platform drafts: `AHU.FAN_DRIVE_COMPONENT_REPLACED`, `AHU.FAN_FAULT_OR_ABNORMAL_SHUTDOWN`, `CHWP.FAULT_OR_ABNORMAL_SHUTDOWN`, `CHWP.COMMISSIONING_BASELINE_DUE`, `CHWP.BEARING_INSPECTION_START_CYCLES_DUE` (with the setting `maintenance.bearing_inspection.start_cycles`, unit `count`, on the pump template).

## 3. Asset events

Table `asset_events`, owned by asset-service. Each row holds the asset, an optional component (which must belong to the asset) or component type (which must be in the template), the event type, `occurred_at`, the source (`MANUAL`, `TELEMETRY`, `SYSTEM`), a description, an external reference, and who recorded it and when.

Event types: `EQUIPMENT_FAULT`, `ABNORMAL_SHUTDOWN`, `COMPONENT_REPLACED`, `COMMISSIONED`, `RECOMMISSIONED`, `MAJOR_REPAIR`.

| Rule | Enforced by |
|---|---|
| No deletes; only the three void columns change, once | Trigger `asset_events_guard` |
| A void has a time, a person and a non-blank reason, or none of them | CHECK `asset_events_void_complete` |
| `occurred_at` at most one hour after `recorded_at` | CHECK `asset_events_not_future` (and the API) |

API (`/api/asset/v1/assets/:id/events`):

- `GET`, with `?includeVoided=true` to include voided events.
- `POST` to record. Allowed for TECHNICIAN, MAINTENANCE_SUPERVISOR and HVAC_ENGINEER.
- `POST :eventId/void` with `{reason}`. Allowed for MAINTENANCE_SUPERVISOR and HVAC_ENGINEER.

Each record and void writes the hash-chained audit entry and the event `hvactor.assurance.AssetEventRecorded.v1` (`voided: true` on a void). monitoring-service handles that event by re-evaluating the asset straight away, so an event-based anomaly is raised on record and cleared on void without waiting for the scheduler.

## 4. Usage from telemetry

`GET /v1/internal/assets/:id/usage?key=&since=&at=` (service-only) returns `runtimeSeconds`, `starts`, `missingSeconds`, `complete`, the first and last sample times and the sample count. It is one SQL query over GOOD boolean readings, attributed through the sensor mapping that was valid at each reading, using `lag()`.

- The earlier reading holds until the next reading, for at most the data point's `stale_after_seconds`.
- Longer gaps, and any lead-in or tail beyond that allowance, count as missing.
- The period is capped at three years.

`usageFromSamples` in `@tscrm/assurance-core` is the reference implementation. The live check compares the two on real data: equal sample count, starts, runtime and missing time.

monitoring-service asks for the history the effective rules need (`requiredHistory`):

- one usage query per distinct (parameter, reference time);
- the event log only if some rule uses `eventSince`.

It fills `runtimeHoursSince`/`runtimeComplete`, `cycles` and `events`. assurance-service no longer reports `runtimeHoursSince: null`.

## 5. Context

asset-service's engineering context now includes:

- the facility type and time zone;
- the served areas' context profiles and operating schedules;
- `areaCriticality` (the highest of the served areas);
- the context attributes `area.criticality`, `area.profileType` and `facility.facilityType`.

`occupancyAt` works out the current state from the schedules in the facility's local time:

- Date exceptions win over weekly rules: all day, or for their [start, end) times.
- A rule whose end is not after its start runs overnight.
- With several schedules the most demanding state wins: OCCUPIED, then SETBACK, then HOLIDAY, then UNOCCUPIED.
- No schedule gives *unknown*.

Only OCCUPIED selects the occupied operating mode. The state is also exposed to rules as `schedule.occupancyState`.

AnomalyDetected now carries `ruleType`, `triggerKind`, `settingsUsed`, the triggering `events`, and `context` (asset criticality, area criticality, occupancy state, operating mode).

## 6. Priority

| Severity | Base | Asset or area criticality HIGH | CRITICAL |
|---|---|---|---|
| INFO | LOW | NORMAL | NORMAL |
| WARNING | NORMAL | HIGH | HIGH |
| CRITICAL | HIGH | HIGH | EMERGENCY |

The higher of the asset's and the served areas' criticality is used. LOW and MEDIUM keep the base. Without an assessment, the reasons say so. Each step is written into the basis (`recommendationPriority`).

## 7. Recommendation basis

On AnomalyDetected for an approved rule with `AUTO_PROPOSE`, assurance-service writes, per recommended requirement, a basis (`hvactor.assurance.recommendation-basis/v1`):

| Part | Content |
|---|---|
| `trigger` | Kind, anomaly, rule key, version, type, name, severity, explanation, observed values, limits, settings, events, context |
| `requirement` | Key, version, status, title, activity, objective, competency, verification method, required evidence |
| `procedure` | Key, version, status, document hash, and the output for *this asset's configuration*: measurements, evidence, isolation, LOTO, permits, safety gate steps, competency, tools, acceptance criteria |
| `sources` | Every reference cited by the rule, requirement or procedure, with who cites it and its catalogue status (`NOT_IN_CATALOGUE` for PENDING keys) |
| `knowledge` | The tenant's APPROVED knowledge items about the rule, requirement or procedure key (asset-service `knowledge/approved`) |
| `priority` | The priority and its reasons |
| `gaps` | Unapproved requirement or procedure, any source that is not APPROVED, no sources, no approved knowledge |

The basis is stored with `basis_sha256 = sha256(canonicalJson(basis))`. CHECK `recommendations_basis_hash` requires both or neither, and a hex hash. Trigger `maintenance_recommendations_basis_guard` refuses any change once set. The supervisor's decision still updates the row. `GET /api/assurance/v1/recommendations/:id` recomputes the hash on every read and returns `basisIntact`. MaintenanceRecommended carries `basisSha256`.

Web: the asset page has an *Asset events* card (list, record, void). `/recommendations/:id` shows the basis, its integrity, gaps, trigger, priority, requirement, procedure output, sources and approved knowledge.

## 8. Migration

`20261230000000_rule_triggers_events`:

- enums `AssetEventType` and `AssetEventSource`;
- `TriggerKind` gains `CYCLE_BASED` and `EVENT_BASED`;
- table `asset_events`;
- `maintenance_recommendations.basis` and `basis_sha256`.

It was generated with `prisma migrate diff`, plus hand-written CHECKs and triggers. It is verified on PGlite (`db/scripts/verify-migrations.mjs` §7).

## 9. Verification

- `pnpm verify` green. It includes the core tests for event, cycle and runtime lower bounds, usage, occupancy, priority and procedure output, and the content referential checks.
- The migration verifier passes 104 checks.
- The live end-to-end run on the local stack passed 36 of 37 checks; the failed check found a bug, since fixed. The re-run passed 35 of 35. It covered:
  - usage SQL parity with the reference;
  - two-engineer rule approval;
  - event validation;
  - event → anomaly → EVENT_BASED recommendation with a verified basis;
  - void → anomaly cleared.
- Direct SQL confirmed the event and basis triggers.

## 10. Limits and open points

- Events are entered by hand. Deriving `ABNORMAL_SHUTDOWN` from telemetry (`source = TELEMETRY`) is not built.
- Usage is recomputed on each evaluation, at one query per distinct reference. A per-day rollup may be needed for multi-year periods on many assets.
- Calendar intervals still use the existing `elapsedSince` condition. Due dates (`due_by`) on recommendations are not set yet.
- The basis records the knowledge approved when the recommendation was proposed. Later approvals do not change it, by design.
