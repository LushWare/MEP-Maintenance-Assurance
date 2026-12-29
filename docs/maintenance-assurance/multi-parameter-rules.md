# Multi-parameter rules (Phase 4, Milestone 2)

Many faults are visible only in a combination: a fan commanded on with no airflow proof, a coil valve wide open with the supply temperature off setpoint, a pump running with low differential pressure. A multi-parameter rule combines conditions on several inputs. This document covers how the combination is evaluated, and how derived parameters (calculated from two measured ones) are used.

## Combining conditions

A rule condition is a tree. Leaves compare inputs, limits, settings, baselines and states. Nodes combine them:

| Node | TRUE when | FALSE when | otherwise |
|---|---|---|---|
| `all` | every branch is TRUE | any branch is FALSE | UNKNOWN |
| `any` | any branch is TRUE | every branch is FALSE | UNKNOWN |
| `not` | the branch is FALSE | the branch is TRUE | UNKNOWN |

This is three-valued (Kleene) logic. One missing input does not make the whole rule NOT_EVALUABLE if the result is already decided by the others. For example, `all` with one FALSE branch is FALSE whatever the unknown one would be. If the unknown input could change the result, the rule is NOT_EVALUABLE, never NOT_TRIGGERED.

Each input has its own window and aggregation, so a rule can combine "minimum fan frequency over 10 minutes" with "average DP over 10 minutes". Run status and run command are always available as state inputs.

A rule is classified MULTI_PARAMETER when it compares two or more parameters and none of the more specific methods (trend, baseline, statistical) applies. Its category is the shared quantity of those parameters, or OPERATING_BEHAVIOUR for state-only rules. If they share no quantity it is UNKNOWN_CONDITION, and the rule should state `classification.category` (ADR-048).

## Derived parameters

An equipment template can define a parameter as a `derivation` of two others: `difference`, `sum` or `ratio`. Pump differential pressure is discharge minus suction. Until Phase 4 the derivation was used only for readiness (are both operands mapped?). Since Milestone 2 the evaluation computes it.

`AssetDataService.samples` asks telemetry-service for the operands of every derived parameter a rule needs. It then calls `withDerivedSeries` (assurance-core):

- Each reading of the first operand is paired with the nearest reading of the second.
- A pair is used only if the readings are no further apart than the alignment tolerance, `MONITORING_DERIVATION_ALIGNMENT_SECONDS` (a platform data-handling setting; ADR-056). Unpaired readings produce nothing, so no value is interpolated.
- The derived reading takes the worse quality of the two. A ratio with a zero denominator produces no reading.
- If the derived parameter is also measured directly, the measured series is used as is.

The derived series then goes through the rule like any other: windows, aggregation, quality filtering, limits from the approved limit set for the derived parameter.

Sensor health stays with the operands. A fault on the suction sensor raises a SENSOR_FAULT on that point, and confidence in any anomaly on the derived DP drops to LOW because the rule reads it through that operand.

## Deduplication and repeated anomalies

Two rules that detect the same condition are two separate anomalies, each with its own dedupe key (`<assetId>:<ruleKey>`). Milestone 2 does not merge anomalies across rules. The alert centre (Milestone 3) groups alerts per equipment and correlates related ones, without changing what was detected; see [condition-alert-management.md](condition-alert-management.md).

A rule that raises again after its anomaly cleared is linked to the earlier one (see [anomaly-classification.md](anomaly-classification.md), recurrence).

## Tests

- `packages/assurance-core/test/rule-engine.test.ts` (Phase 1): Kleene logic for `all`, `any` and `not`.
- `packages/assurance-core/test/detection.test.ts`: MULTI_PARAMETER classification, UNKNOWN_CONDITION on mixed quantities, readiness of a derived pump DP.
- `packages/assurance-core/test/baseline-statistics.test.ts`: a derived series computed from its operands with the worse quality, nothing produced where the operands are not aligned within the tolerance, no reading for a zero-denominator ratio, a directly measured series kept as is.
- Live probe: the platform rule `FAN_COMMANDED_NOT_PROVEN` (command and proof) replayed against the local SIM asset.
