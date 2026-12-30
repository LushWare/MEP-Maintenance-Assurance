# Anomaly classification, confidence, review and recurrence (Phase 4, Milestones 1 and 2)

Every anomaly states what kind of problem it is, how it was found, how far it can be relied on, what a person concluded about it, and whether it has happened before. These are separate fields with separate meanings. None of them is the anomaly's status, and none of them is the status of an alert, recommendation or work order.

## Category and detection method

The category and detection method are set at detection and never change (ADR-048, ADR-050). They are listed in [anomaly-detection-engine.md](anomaly-detection-engine.md#classification).

Milestone 2 extends the detection method rules, applied in this order:

1. If the rule states `classification`, it is used.
2. A `deviation` measured in SIGMA → STATISTICAL.
3. Any other use of a baseline (a baseline operand or a deviation in percent or units) → BASELINE. This applies to a rule that would otherwise be THRESHOLD or MULTI_PARAMETER.
4. A `trend` or `change` condition → TREND.
5. Otherwise as in Milestone 1.

The categories for instrumentation problems (SENSOR_FAULT, COMMUNICATION_FAULT, DATA_QUALITY) belong only to SENSOR_HEALTH anomalies, which have no rule. A database CHECK and the event schema both enforce this.

## Confidence

`confidence` is HIGH, MEDIUM or LOW, with `confidence_factors` listing why (`assessConfidence`, ADR-053). It is not a probability, and it uses no threshold. Each factor is a fact about the evidence and caps the level:

| Level | Factor |
|---|---|
| LOW | a parameter the rule reads has an open instrumentation finding: lost communication, stale, sensor fault, bad data quality or overdue calibration. The reading itself is in doubt. |
| MEDIUM | UNCERTAIN readings were used |
| MEDIUM | the method is BASELINE or STATISTICAL: a change from normal, not a breach of an approved limit |
| MEDIUM | the unit was STARTING or STOPPING |
| (listed only) | an escalation step could not be evaluated, so the severity may be understated |

Otherwise the level is HIGH, with the factor "GOOD data, approved values, steady operation".

Confidence is assessed when the anomaly is raised and again at each evaluation while it is open. When the level changes, a `CONFIDENCE_CHANGED` history entry is written. Confidence is information for the reviewer. It does not suppress an anomaly or change its severity: a LOW-confidence critical anomaly is still critical, and it tells the reviewer to check the sensor first.

## Review

An HVAC engineer or maintenance supervisor records what they concluded: `POST /v1/anomalies/:id/review` `{outcome, notes}` (ADR-054).

| Outcome | Notes | Effect on an open anomaly |
|---|---|---|
| CONFIRMED | optional | none; it stays open |
| INCONCLUSIVE | required (≥ 10 characters) | none |
| FALSE_POSITIVE | required (≥ 10 characters) | the anomaly becomes DISMISSED (cleared by USER), its open alerts are resolved, and `AnomalyCleared` is published with `clearedBy: USER` |

Each review is a `REVIEWED` history entry with the outcome and notes. A dismissal adds `DISMISSED`. A later review may change the outcome, except that a dismissed anomaly cannot be reviewed again (409), because it is closed. A review of an anomaly that already cleared is recorded and changes nothing else. Technicians and managers cannot review.

The database enforces the following:

- notes are required except for CONFIRMED;
- DISMISSED requires a FALSE_POSITIVE review;
- a review cannot be removed or back-dated;
- a closed anomaly (CLEARED, RESOLVED_BY_MAINTENANCE, DISMISSED) cannot change status.

Dismissal is the only way a person can close an anomaly. It records a human judgement on the evidence. It does not change the rule: if a rule produces false positives, the engineer revises and re-approves the rule or its limits. The review counts are the evidence for doing so.

## Recurrence

When a rule raises an anomaly on an asset where an earlier anomaly with the same dedupe key exists, the new one records:

- `previous_occurrence_id`: the most recent earlier anomaly;
- `occurrence`: that anomaly's occurrence plus one.

The first occurrence is 1 with no previous anomaly; a CHECK enforces this. The DETECTED entry, the `AnomalyDetected` event and the detail page carry both. The detail page also lists the asset's earlier occurrences (up to 20) with their status and review outcome. A recurring fault after maintenance is how the post-maintenance monitoring of Milestone 6 will find work that did not hold.

Occurrences are counted per rule and asset, whatever the time between them. Deciding when a recurrence is meaningful (for example, within a period after maintenance) is left to Milestone 6, with an approved setting.

## Filters and web

`GET /v1/anomalies` accepts `confidence=HIGH|MEDIUM|LOW` and `review=CONFIRMED|FALSE_POSITIVE|INCONCLUSIVE|UNREVIEWED`, and `status=DISMISSED`. The condition list shows chips for confidence, occurrence (from the second) and review. The anomaly detail page shows the confidence factors, the review form, the occurrence list, and baseline sources in the limits table.

## Tests

- `packages/assurance-core/test/baseline-statistics.test.ts`: confidence factors and caps, classification as BASELINE, STATISTICAL and TREND.
- `packages/assurance-contracts/test/negative.test.ts`: event fields.
- `db/scripts/verify-migrations.mjs` §13: the review, dismissal and occurrence CHECKs, and the guard trigger on closed anomalies and reviews.
- Live probe: review roles, notes required, CONFIRMED keeps the anomaly open, FALSE_POSITIVE dismisses it and resolves its alerts, a second review refused, the history chain intact.
