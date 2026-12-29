# Trend detection (Phase 4, Milestone 2)

A trend rule judges how a parameter is moving, not where it is. A slowly rising filter differential pressure, a supply temperature drifting away from setpoint, or a motor current creeping up are visible as trends long before any limit is breached. This document covers the trend conditions, smoothing, and replaying a rule against history. The engine around them is in [anomaly-detection-engine.md](anomaly-detection-engine.md).

> No rate, change or smoothing value appears in code or in this document. The value a trend is compared with is a limit level or setting that an HVAC engineer approved, or a constant with a written rationale (ADR-010, ADR-052).

## Conditions

| Condition | Computes | Observed as |
|---|---|---|
| `trend` (Phase 1) | slope of a least-squares line through the window, per hour | `<alias>.slopePerHour` |
| `change` (Phase 4) | change over the window from the same fit: fitted end minus fitted start (`ABSOLUTE`), or that change relative to the fitted start (`PERCENT`) | `<alias>.change` or `<alias>.changePercent` |

Both take `input`, `windowSeconds`, `minSamples`, a comparator and a right operand. The schema requires `minSamples` ≥ 3 and `windowSeconds` ≥ 60 for `change`, because two points always make a line and say nothing about a trend.

A fit is used rather than the first and last readings, so one noisy reading at either end of the window does not decide the result.

The result is UNKNOWN (and the rule NOT_EVALUABLE) when:

- the window holds fewer than `minSamples` usable readings;
- every reading has the same timestamp;
- `PERCENT` is asked for and the fitted start is zero.

As everywhere, UNKNOWN never clears an open anomaly.

## Smoothing: the EWMA aggregation

An input may use `aggregation: "EWMA"` with `ewmaSpanSamples` (required with EWMA and refused otherwise, ≥ 2). The smoothing factor is `2 / (span + 1)`, seeded with the oldest reading in the window. EWMA gives a value that follows a drift but damps single readings. It suits a threshold or deviation check on a noisy signal. The span is part of the approved rule; no default exists.

## Classification

A rule whose condition contains `trend` or `change` is classified with detection method TREND, unless it also compares with a baseline (BASELINE, see [baseline-management.md](baseline-management.md)) or states its classification explicitly (ADR-048). The category is the quantity of the parameter, as for thresholds.

## Testing a rule against history

`POST /v1/rule-versions/:id/test` (HVAC engineer) replays a rule version over an asset's stored telemetry: `{assetId, from, to, stepSeconds}`, with `stepSeconds` between 60 and 86 400. It answers the question an engineer has before approving a rule: *how often would this have fired here, and why?* The replay (`replayRule` in assurance-core) evaluates the rule at each step exactly as the live engine does, including operating mode, persistence and clearing, with the asset's approved limits, settings and baselines.

The result gives:

- the count of each outcome;
- the steps where the outcome or anomaly phase changed (at most 1 000);
- each episode that raised an anomaly: when it became pending, when it raised, when it cleared, and its highest severity;
- how many pending episodes were abandoned before raising;
- the ten most frequent NOT_EVALUABLE reasons;
- notes on what the replay cannot reproduce.

Limits on a replay:

| Limit | Why |
|---|---|
| at most 5 000 steps (`REPLAY_MAX_STEPS`) | the replay runs in the request |
| period plus the rule's look-back within 90 days | telemetry is fetched in one call |
| the asset's equipment type must match the rule | applicability |
| refused (422) for rules using `elapsedSince`, `runtimeSince`, `cyclesSince` or `eventSince` | maintenance and runtime history at past times is not reconstructed |

The replay assumes no maintenance periods and uses the values approved *now*, not the ones approved at each past time. The result says so in its notes. A version that is not approved can be tested: the note says that live it would only run in simulation. A replay never writes anything.

The web page is `/rules/test`, linked from each rule version on `/rules`.

## Tests

- `packages/assurance-core/test/baseline-statistics.test.ts`: EWMA, change (absolute, percent, zero start, too few samples), classification as TREND, the replay (episodes, persistence, blockers, the step cap).
- `packages/assurance-contracts/test/negative.test.ts`: `ewmaSpanSamples` required with EWMA and refused without it; `change` minimums.
- The live replay was run on the local SIM asset for two platform rules, and was refused for a schedule rule.
