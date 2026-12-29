# Threshold detection (Phase 4, Milestone 1)

A threshold rule compares one parameter with approved limit levels. It may be gated by operating conditions, and it may escalate from WARNING to CRITICAL. This document covers how a threshold decision is made and what it needs. The engine around it is described in [anomaly-detection-engine.md](anomaly-detection-engine.md).

> No threshold value appears in code, in rules or in this document. Every number comes from a limit set or setting that an HVAC engineer approved for the asset (ADR-010). Without one, the rule is NOT_EVALUABLE, and the asset's detection readiness says which value is missing.

## Anatomy, using the platform rule `AHU.FILTER_FINAL_DP_HIGH`

| Part | In the rule | Meaning |
|---|---|---|
| Applicability | AHU, component FILTER_BANK, modes `running_occupied` / `running_unoccupied`, `fan_speed_control` in VFD | evaluated only on matching assets, in those modes |
| Input | `ffdp`: `ahu.final_filter.dp`, AVG over `windowSeconds`, at least `minSamples` readings, newest no older than `maxAgeSeconds` | the value judged |
| Gate | `freq` (MIN over the window) `gte` setting `assessment.filter_dp.min_fan_frequency` | judge DP only at a fan speed where it means something |
| Comparison | `ffdp gte limit warning_high` | the threshold |
| Persistence | `forSeconds` | how long the condition must hold before it raises |
| Severity | WARNING | severity when raised |

The timing values in the platform content are draft placeholders of the rule's shape, not approved guidance, like everything under `content/`.

## Decision

1. **Applicability.** The equipment type, component and configuration must match, and the current mode must be one of the rule's modes. If the run status is missing or stale, the state is UNKNOWN and the outcome is NOT_EVALUABLE, not NOT_APPLICABLE, so missing data stays visible.
2. **Inputs.** Only GOOD readings are used, and UNCERTAIN ones too if the input accepts them. They must lie inside the window. Too few samples, or a newest sample that is too old, make the input unknown.
3. **Limits.** `resolveLimit(ctx, parameterKey, level, at, mode)`:
   - finds the asset's limit sets for the parameter;
   - keeps only APPROVED sets valid at the evaluation time;
   - prefers the set for the current operating mode over the general set, then the highest version;
   - returns the value of the requested level.

   It never falls back to a default. The failure reasons are UNCONFIGURED, NOT_APPROVED, NOT_VALID_AT_TIME and LEVEL_NOT_SET.
4. **Comparison.** Comparators are `gt`, `gte`, `lt`, `lte`, `eq` and `neq`, compared in the limit set's unit.
   - Logic is three-valued (Kleene): an unknown operand makes the comparison UNKNOWN.
   - `all` is FALSE if any branch is FALSE, and UNKNOWN if any is unknown and none is FALSE.
   - `any` is TRUE if any branch is TRUE.
   - An UNKNOWN result is NOT_EVALUABLE, never NOT_TRIGGERED.
5. **Persistence and clearing.**
   - The condition must be TRUE continuously for `persistence.forSeconds` (PENDING, then RAISED).
   - A FALSE reading while PENDING abandons it.
   - Once ACTIVE, it clears when the condition is FALSE, and also requires the `clearCondition` to be TRUE if the rule has one. The clear condition normally compares with a lower limit level, so the anomaly does not flap around one value.
   - NOT_EVALUABLE never clears.
6. **Escalation** (ADR-049). A rule may list up to four steps of the form `{severity, condition, label}`, for example `ffdp gte limit critical_high` → CRITICAL. While the main condition is TRIGGERED, the highest step whose condition is TRUE sets the severity.
   - A step that cannot be evaluated is reported as unknown and does not escalate.
   - On an open anomaly, an escalation raises the severity of the anomaly and its open alerts, and appends SEVERITY_ESCALATED with the limits used.
   - Severity is never lowered on an open anomaly. A trigger enforces this.

## What gets recorded

The anomaly carries the following (shown on `/condition/anomalies/:id`):

- `observed`: each input's value, unit and time;
- `limits_used`: each limit's value, unit and limit-set version;
- `settings_used`;
- the operating mode and state;
- category (from the parameter's quantity; DIFFERENTIAL_PRESSURE here) and method THRESHOLD, with the basis;
- `interpretation` and `recommended_action` from the approved rule;
- an explanation in plain words.

From these, a reviewer can rebuild the decision from the approved versions it used.

## Readiness for a threshold rule

`GET /v1/assets/:id/detection-readiness` reports a threshold rule as READY only when all of these hold:

- the rule is approved and adopted for the tenant;
- every input parameter exists on the asset and has a mapped data point;
- every limit level the main condition uses has an approved value, in each of the rule's operating modes;
- every setting it uses has an approved value.

Missing escalation levels (for example no approved `critical_high`) are listed as non-blocking gaps: the rule raises WARNING but cannot escalate.

## Data quality versus a threshold breach

A threshold rule never raises on bad data:

- BAD readings are excluded, so a sensor stuck out of range makes the input unknown, not high.
- The instrumentation problem is raised separately as a SENSOR_HEALTH anomaly (SENSOR_FAULT, COMMUNICATION_FAULT or DATA_QUALITY) and the equipment condition becomes UNKNOWN.
- A technician is sent to the sensor or gateway, not to the filter.

## Tests

- `packages/assurance-core/test/rule-engine.test.ts`: limits, Kleene logic, persistence, hysteresis, NOT_EVALUABLE on missing limits (Phase 1).
- `packages/assurance-core/test/detection.test.ts`: escalation (WARNING to CRITICAL; a missing critical limit does not escalate), the UNKNOWN state, classification as THRESHOLD and DIFFERENTIAL_PRESSURE, and readiness gaps for missing or unapproved limits, missing settings and unmapped sensors.
- `pnpm scenarios`: the five scenarios run through the changed evaluation path. They use time- and event-based rules. A live threshold scenario with test telemetry is part of Milestone 7.
