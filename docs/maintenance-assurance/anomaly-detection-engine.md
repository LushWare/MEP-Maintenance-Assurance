# Anomaly detection engine (Phase 4, Milestones 1 and 2)

The engine turns telemetry, asset context and approved engineering content into anomaly records that can be audited. It is the Phase 1 rule engine extended, not a second engine (ADR-046). Threshold rules are covered in [threshold-detection.md](threshold-detection.md), trends in [trend-detection.md](trend-detection.md), baselines in [baseline-management.md](baseline-management.md), combinations and derived parameters in [multi-parameter-rules.md](multi-parameter-rules.md), confidence, review and recurrence in [anomaly-classification.md](anomaly-classification.md), and the alerts anomalies cause in [condition-alert-management.md](condition-alert-management.md). The service layout is in [phase-4-architecture.md](phase-4-architecture.md).

## What a rule may do

A rule is a versioned JSON document (`engineering-rule.schema.json`). It states:

- **applicability**: equipment type, configuration and operating modes;
- **inputs**: parameter, aggregation (LATEST, AVG, MIN, MAX, and from Milestone 2 EWMA) and window;
- **condition**: a tree of comparisons, trends, changes and baseline deviations, combined with `all`, `any` and `not`;
- **persistence** (`forSeconds`) and an optional **clearCondition** (hysteresis);
- **severity**, and from Phase 4 an optional **escalation** list and **classification**.

A rule contains no engineering numbers. A comparison names a limit level (`design`, `expected_min/max`, `warning_low/high`, `critical_low/high`), resolved at run time from the asset's APPROVED limit set (ADR-010). From Milestone 2 an operand may also name a statistic of the asset's APPROVED baseline. A constant operand needs a written rationale and is refused by the schema otherwise.

Rules that are not approved and adopted by the tenant run in simulation only and never raise an anomaly (ADR-024).

## One evaluation

`EvaluationService.run(companyId, assetId)` is called by the scheduler, or by `POST /v1/assets/:id/evaluate`:

1. Skip the asset unless monitoring is enabled and it is ACTIVE.
2. Fetch the effective rules, the asset parameters (with component and derivation), the maintenance context, and the per-point sensor-health inputs. A failure of the sensor-health call only skips the instrumentation check; rule evaluation goes on.
3. Fetch the samples the rules need, always including run status and run command. Derived parameters are computed from their operands (`withDerivedSeries`). The approved and in-review baselines are loaded when rules exist.
4. **Operating mode and state** (`determineOperatingMode`). The *mode* is the template mode that rules and limit sets are scoped to: `maintenance`, `off`, `start_up`, `running`, or for AHUs `running_occupied` / `running_unoccupied` (from the area schedule; unknown occupancy is treated as unoccupied). The mode logic is unchanged since Phase 1. The *state* is what the equipment is doing:

   | State | When |
   |---|---|
   | MAINTENANCE | an open inspection or a hand override |
   | UNKNOWN | run status missing or stale |
   | STOPPED / STARTING | not running; STARTING if commanded on |
   | STOPPING | running but commanded off |
   | STARTING / RUNNING | running, in or after the start-up window |

   STANDBY is in the enum but is not derived yet: the MVP equipment has no standby signal.
5. **Per rule:** `evaluateRule` returns TRIGGERED, NOT_TRIGGERED, NOT_EVALUABLE or NOT_APPLICABLE, with the observed values, the limits used and an explanation.
   - If the rule only applies in certain modes and the state is UNKNOWN, the outcome is NOT_EVALUABLE, not NOT_APPLICABLE. Missing run status is a data problem, and treating it as "not running" would hide it.
   - When the outcome is TRIGGERED, `evaluateSeverity` applies the escalation steps.
   - `classifyRule` derives the category and the detection method.
6. `advanceAnomalyState` applies persistence and clearing. A condition must hold for `persistence.forSeconds` before it raises. Once ACTIVE, the anomaly clears only when the condition is false *and*, if a `clearCondition` exists, that condition is TRUE. NOT_EVALUABLE never clears an anomaly. It only records `data_unknown_since`.
   - For a TRIGGERED result, `assessConfidence` sets the confidence from the open instrumentation findings, UNCERTAIN readings, method and state.
7. **Sensor health** (below) is checked for every mapped point. Since Milestone 2 it is computed before the rules, so confidence can use it.
8. The asset's mode, state and sensor summary are written to `asset_condition_states`.

Every change happens in one transaction: anomaly, alert, `anomaly_events` entry and outbox event.

## The anomaly record

Each anomaly row records the following:

| Field | Meaning |
|---|---|
| `rule_id`, `rule_version_id` | the exact rule version (null for sensor-health anomalies) |
| `category` | TEMPERATURE, HUMIDITY, PRESSURE, DIFFERENTIAL_PRESSURE, VIBRATION, ELECTRICAL, FLOW, PERFORMANCE_DEGRADATION, OPERATING_BEHAVIOUR, MAINTENANCE_DUE, EQUIPMENT_EVENT, SENSOR_FAULT, COMMUNICATION_FAULT, DATA_QUALITY, UNKNOWN_CONDITION |
| `detection_method` | THRESHOLD, TREND, BASELINE, MULTI_PARAMETER, STATISTICAL, CONDITION, MAINTENANCE_SCHEDULE, EVENT, SENSOR_HEALTH |
| `parameter_keys` | the parameters the condition tests, or the points affected |
| `classification_basis` | why it has that category and method |
| `subject_key` | what a sensor-health anomaly is about (`gateway:<id>:COMMUNICATION_LOST`, `point:<id>:<status>`) |
| `operating_mode`, `operating_state` | at detection |
| `observed`, `limits_used`, `settings_used` | values at detection, with the limit-set version of each limit |
| `latest_observed`, `last_detected_at`, `detection_count` | updated each time the condition is seen again while open |
| `interpretation`, `recommended_action` | the rule's description and recommended action, copied at detection |
| `severity` | can only increase while open |
| `confidence`, `confidence_factors` | HIGH, MEDIUM or LOW and why; updated while open (Milestone 2) |
| `review_outcome`, `reviewed_by`, `reviewed_at`, `review_notes` | the latest human review (Milestone 2) |
| `occurrence`, `previous_occurrence_id` | recurrence of the same rule on the asset (Milestone 2) |

The trigger `assurance_guard_anomaly` refuses deletes, and refuses changes to anything except the state columns (status, severity, timestamps, counts, latest values, confidence and review). A closed anomaly (CLEARED, RESOLVED_BY_MAINTENANCE, DISMISSED) cannot change status, and a review cannot be removed or back-dated. Severity cannot go down, and the count cannot decrease (ADR-050).

### History

`anomaly_events` is append-only and hash-chained per anomaly. Each entry has a sequence number and carries `prev_hash` and `entry_hash` (SHA-256 over the canonical entry). The event types are:

| Event | When |
|---|---|
| DETECTED | the anomaly is raised |
| SEVERITY_ESCALATED | an escalation step raised the severity |
| DATA_UNAVAILABLE / DATA_RESTORED | evaluation became, or stopped being, NOT_EVALUABLE while open |
| ACKNOWLEDGED | a user acknowledged an alert |
| CONFIDENCE_CHANGED | the confidence level changed while open |
| REVIEWED | an engineer or supervisor recorded a review |
| DISMISSED | a FALSE_POSITIVE review closed the anomaly |
| CLEARED | the condition cleared (by RULE, or SENSOR_HEALTH for instrumentation) |

`GET /v1/anomalies/:id` returns the history with `historyIntegrity: {valid, brokenAt}`. The web detail page shows it as a badge.

### Deduplication

There is at most one open (ACTIVE or ACKNOWLEDGED) anomaly per dedupe key, enforced by a partial unique index:

- Rule anomalies use the key `<assetId>:<ruleKey>`.
- Sensor-health anomalies use `<assetId>:sensor:<subjectKey>`.

Seeing the condition again increments `detection_count`; it never creates a second row. Once the anomaly has closed, a new one with the same key is a new occurrence, linked to the previous one. Anomalies of different rules are not merged; the alert centre groups and correlates their alerts without merging them (Milestone 3).

## Classification

`classifyRule(rule, quantities)` works in this order (ADR-048):

1. If the rule has a `classification`, it is used as written.
2. The **method** comes from the rule type:
   - schedule rules → MAINTENANCE_SCHEDULE;
   - event rules → EVENT;
   - condition-based rules, by the structure of the condition: a SIGMA deviation → STATISTICAL; other baseline use → BASELINE; a trend or change → TREND; comparisons on two or more parameters → MULTI_PARAMETER; one parameter against limit levels → THRESHOLD; otherwise CONDITION.
3. The **category** works the same way:
   - schedule rules → MAINTENANCE_DUE;
   - event rules → EQUIPMENT_EVENT;
   - rules on state only (run, command) → OPERATING_BEHAVIOUR;
   - otherwise, the quantity the tested parameters share (temperature, pressure, differential pressure and so on);
   - if they share none → UNKNOWN_CONDITION, with the basis "set classification.category on the rule".

Every platform rule in `content/engineering-rules` has a definite category under these rules, and a test asserts it.

## Detection readiness

`GET /v1/assets/:id/detection-readiness` reports, for each rule that would apply to the asset, whether detection can run there. The checks are pure (`detectionReadiness`).

| Status | Meaning |
|---|---|
| READY | approved, and every parameter, sensor, limit and setting it needs is present |
| NOT_APPLICABLE | the asset's configuration excludes the rule |
| NOT_APPROVED | no approved, adopted version for the tenant |
| REQUIRES_INSTRUMENTATION | a parameter has no mapped data point (for a derived parameter, its operands) |
| REQUIRES_ENGINEERING_CONFIGURATION | a limit level or a baseline (in each operating mode the rule applies in), or a setting, has no approved value |

Each gap names its kind, its key and whether it is blocking. Gaps that only affect an escalation step or a clear condition are not blocking: the rule runs, but the step never fires, or the anomaly clears without hysteresis.

The asset page shows this as the **Detection readiness** card. Nothing here proposes a value. It only states what an engineer must supply.

## Sensor and communication health

`assessSensorHealth(point, now)` judges each mapped data point from its own configured values (ADR-047). Statuses are checked in this order; the first that matches applies:

| Status | Condition | Category |
|---|---|---|
| INACTIVE | the data point is disabled | none raised |
| COMMUNICATION_LOST | stale, and its gateway is OFFLINE or silent too | COMMUNICATION_FAULT |
| NO_DATA | no reading since the mapping started | COMMUNICATION_FAULT |
| STALE | no reading for longer than the point's `stale_after_seconds` | COMMUNICATION_FAULT |
| SENSOR_FAULT | every reading in the window is BAD, and the readings carry a sensor flag (`OUT_OF_SENSOR_RANGE`, `SOURCE_BAD`, `NON_NUMERIC`, `NULL_VALUE`, `UNIT_MISMATCH`) | SENSOR_FAULT |
| DATA_QUALITY | every reading in the window is BAD, with other flags only | DATA_QUALITY |
| CALIBRATION_OVERDUE | the point's calibration due date has passed | DATA_QUALITY (severity INFO) |
| OK | otherwise | none raised |

A window with any GOOD or UNCERTAIN reading raises nothing, because a single bad value is not a fault. UNCERTAIN readings are used only by rules that accept them. The window is the point's stale window, limited to the time since the mapping started.

`instrumentationFindings` groups the results. All points lost behind one gateway make **one** anomaly for the gateway. Every other finding is per point. These anomalies:

- have no rule;
- appear under **kind = instrumentation** in the condition list;
- make the equipment condition UNKNOWN;
- list the rules they affect in their explanation;
- never propose maintenance.

They clear when the point reports usable data again, or when it is no longer mapped or active.

Telemetry-service provides the inputs through `GET /v1/internal/assets/:assetId/sensor-health?at=`. The endpoint returns the mappings valid at that time, with the data point, gateway, last calibration and quality counts in the window. `GET /v1/assets/:id/sensor-health` (monitoring-service) returns the same points with their findings for the asset page.

## API summary (Milestones 1 and 2)

| Method and path (gateway prefix `/api/monitoring/v1`) | Purpose |
|---|---|
| `POST /assets/:id/evaluate` | run one evaluation now; returns rule outcomes, mode and state, sensor health and instrumentation transitions |
| `GET /assets/:id/condition` | equipment condition, operating state, open anomalies, instrumentation issues |
| `GET /assets/:id/detection-readiness` | per-rule readiness and gaps |
| `GET /assets/:id/sensor-health` | per-point health and findings |
| `GET /anomalies?status=&assetId=&category=&detectionMethod=&severity=&kind=equipment\|instrumentation` | list |
| `GET /anomalies/:id` | detail with rule version, alerts, history and chain check |
| `POST /anomalies/:id/acknowledge` | acknowledge open alerts; appends ACKNOWLEDGED |
| `POST /anomalies/:id/review` | record CONFIRMED, FALSE_POSITIVE (dismisses) or INCONCLUSIVE (Milestone 2) |
| `POST /assets/:id/baselines`, `GET /assets/:id/baselines` | calculate (stored IN_REVIEW) and list baselines |
| `GET /baselines/:id`, `POST /baselines/:id/decision`, `GET /baselines/:id/compare` | read, approve or reject (four eyes), compare a period |
| `POST /rule-versions/:id/test` | replay a rule version against an asset's history |

The list also filters by `confidence` and `review` (including `UNREVIEWED`); the detail adds `occurrences`.

The events `AnomalyDetected.v1` and `AnomalyCleared.v1` (`domain-event.schema.json`) now carry `category`, `detectionMethod` and `parameterKeys`, and from Milestone 2 `AnomalyDetected` carries `confidence`, `occurrence` and `previousOccurrenceId`; `AnomalyCleared` may have `clearedBy: USER` (a dismissal). The schema requires a rule version unless the method is SENSOR_HEALTH, and refuses a rule key or an equipment category on a sensor-health event.

## Tests

| Where | What |
|---|---|
| `packages/assurance-core/test/detection.test.ts` | classification of every platform rule, operating state, UNKNOWN state → NOT_EVALUABLE, escalation, readiness (including a derived pump DP), sensor health statuses and grouping |
| `packages/assurance-contracts/test/negative.test.ts` | event schema: classification required, rule vs sensor-health consistency |
| `db/scripts/verify-migrations.mjs` §12 | CHECKs, the anomaly guard trigger, append-only history, tenant trigger, backfill |
| `packages/assurance-core/test/baseline-statistics.test.ts` | Milestone 2: EWMA, change, deviation, baselines, confidence, derived series, replay |
| `db/scripts/verify-migrations.mjs` §13 | baselines, review, dismissal and recurrence constraints |
| `pnpm scenarios` | the five Phase 3 scenarios run through the changed evaluation path |

All fixtures use labelled test values; none are engineering guidance.
