# Baseline management (Phase 4, Milestone 2)

A baseline records how one parameter of one asset behaved during a period that an engineer considers normal: after commissioning, after maintenance, or a representative stretch of history. Rules can then detect a departure from that behaviour, which a fixed limit misses when the normal value differs from unit to unit.

> A baseline is calculated from the asset's own telemetry and has no effect until a second HVAC engineer approves it. Nothing in the system judges whether a period was representative: that is the approving engineer's decision (ADR-051).

## The record

`equipment_baselines` (owned by monitoring-service):

| Field | Meaning |
|---|---|
| `asset_id`, `parameter_key`, `operating_mode` | what it describes; a null mode means any mode |
| `kind` | COMMISSIONING, POST_MAINTENANCE (names the assurance record it follows) or HISTORICAL |
| `version` | per asset, parameter and mode |
| `period_from`, `period_to`, `running_only` | the period, and whether only readings taken while the unit ran were used |
| `statistics` | mean, stdDev (sample, n−1), min, max, p05, p50, p95 and sampleCount |
| `data_quality` | readings in the period by quality, non-numeric ones, readings excluded because the unit was stopped or its run status unknown, first and last reading |
| `rationale` | why this period is normal (at least 10 characters) |
| `content_sha256` | hash of the canonical statistics, quality and period |
| `status` | IN_REVIEW → APPROVED or REJECTED; APPROVED → SUPERSEDED or RETIRED |
| `calculated_by`, `approval_id`, `decided_by` | four eyes: the decider differs from the calculator |

The database enforces this:

- the CHECKs above;
- one version number per asset, parameter and mode;
- at most one APPROVED baseline per asset, parameter and mode;
- the trigger `assurance_guard_baseline`: no deletes; only status, approval and supersession columns may change, along the transitions above; a decision is final;
- the tenant trigger: the asset must belong to the same company.

## Calculation

`POST /v1/assets/:assetId/baselines` (HVAC engineer) with `{parameterKey, operatingMode?, kind, from, to, runningOnly, rationale, assuranceRecordId?}`.

`calculateBaseline` (assurance-core) is deterministic:

1. Take the readings in the period.
2. Use GOOD numeric readings only. UNCERTAIN, BAD and non-numeric readings are counted, not used.
3. With `runningOnly`, a reading is used only if the newest GOOD run-status reading at or before it was *running* and is no older than the platform's run-status age (`RUN_STATUS_MAX_AGE_SECONDS`). Readings taken while stopped, or with unknown run status, are counted separately.
4. Compute the statistics. Percentiles use linear interpolation (as SQL `percentile_cont`).

It refuses with a reason and the data-quality counts: `NO_USABLE_SAMPLES`, `TOO_FEW_SAMPLES` (fewer than two) or `INVALID_PERIOD`.

The service also refuses:

- periods over 31 days, or ending in the future;
- periods holding 200 000 readings or more, because no reading may be silently left out;
- `runningOnly` on an asset with no run-status parameter;
- POST_MAINTENANCE without an assurance record.

The baseline is stored IN_REVIEW. The engineer sees its statistics and data quality before anyone approves it.

## Approval

`POST /v1/baselines/:id/decision` `{decision: APPROVED|REJECTED, notes}` (HVAC engineer):

- The engineer who calculated it cannot decide (409).
- The decision is recorded in the shared `approvals` table with subject type BASELINE.
- Approval supersedes the previously approved baseline for the same asset, parameter and mode in the same transaction.

## Use in rules

Two rule constructs read baselines. Both resolve through `resolveBaseline` only to an APPROVED baseline: the one for the current operating mode if there is one, otherwise the general one. Without one, the comparison is UNKNOWN and the rule NOT_EVALUABLE.

| Construct | Example | Meaning |
|---|---|---|
| operand `{baseline: {parameterKey?, statistic}}` | `dp gte {baseline: {statistic: "p95"}}` | compare with a statistic of the baseline |
| condition `deviation {input, measure, direction, op, right}` | `deviation {input: "dp", measure: "SIGMA", direction: "ABOVE", op: "gte", right: {setting: …}}` | how far the input is from the baseline mean, in standard deviations, percent or input units |

The size of a meaningful deviation is the rule's right operand: an approved setting or limit level, never a built-in number. A zero standard deviation (for SIGMA) or a zero mean (for PERCENT) makes the result UNKNOWN.

An anomaly raised with a baseline lists it in `limits_used` as `baseline:<parameterKey>.<statistic>`, with kind BASELINE and the baseline version, and its explanation names the baselines and their sample counts.

Classification: a `deviation` in SIGMA → STATISTICAL; any other baseline use → BASELINE (ADR-048 extended). Both lower confidence to MEDIUM (see [anomaly-classification.md](anomaly-classification.md)): they show a change from normal, not a breach of an approved limit.

## Readiness

`detectionReadiness` reports a missing approved baseline as a gap of kind BASELINE, in each operating mode the rule applies in. A rule whose main condition needs one is REQUIRES_ENGINEERING_CONFIGURATION. The asset page's readiness card links to the baselines page.

## Comparing a period with a baseline

`GET /v1/baselines/:id/compare?from&to` calculates the same statistics for another period (under the same running-only rule). It returns them next to the baseline's, with the mean shift in baseline standard deviations. This is information for the engineer, for example after maintenance. It decides nothing.

## Web

`/assets/:id/baselines`: the list by parameter with status, statistics and data quality; a calculation form; approve and reject buttons, shown only to an engineer other than the calculator; and the compare form.

## Tests

- `packages/assurance-core/test/baseline-statistics.test.ts`: statistics with excluded readings counted, running-only exclusions, failure reasons, comparison, the baseline operand, deviation in SIGMA, PERCENT and units and its directions, a draft baseline never used, zero spread or zero mean → UNKNOWN, mode-specific resolution, readiness gaps.
- `db/scripts/verify-migrations.mjs` §13: CHECKs, the guard trigger's transitions, one approved per key, tenant check.
- Live probe: a technician refused, the calculator's own approval refused, a second engineer's approval, supersession, compare, an empty period refused, an over-long period refused.
