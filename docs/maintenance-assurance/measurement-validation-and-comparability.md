# Measurement validation and comparability

Before two values are compared, `assessComparability(pre, post)` (`measurement-comparability.ts`) decides whether the comparison means anything. Each check returns OK, LIMITATION, REVIEW, MISSING or FAIL, with a sentence that says why.

## Checks on one value (`validateMeasurement`)

| Check | Result |
|---|---|
| value not finite | FAIL |
| data quality BAD / UNCERTAIN | FAIL / LIMITATION |
| telemetry reading without samples | FAIL |
| instrument calibration EXPIRED | REVIEW |
| manual instrument, calibration UNKNOWN | LIMITATION |
| step operating condition stated as not met | REVIEW |
| open sensor fault on the parameter | FAIL (and a SENSOR_FAULT exception) |

## Checks on the pair

| Check | Not comparable (FAIL) when | Limitation when |
|---|---|---|
| presence | — (MISSING: a value is absent) | |
| equipment | different assets | |
| component | different components | |
| parameter | different parameters | the parameter is not stated |
| unit | units cannot be converted (no assumed conversions) | |
| location | different stated locations | one side states no location |
| operating state | different operating states, or the criterion requires a state the values were not taken in | state not recorded |
| timestamp | the pre value is after the work started, or the post value is before the work completed | REVIEW: order or gap needs a person to look |
| staleness | — (MISSING: the pre value is older than the allowed age) | |
| method / instrument / sensor | | different method, instrument or data point |

## Status

| Status | From | Used for classification? |
|---|---|---|
| `COMPARABLE` | every check OK | yes |
| `COMPARABLE_WITH_LIMITATIONS` | only LIMITATION | yes, with the limitation listed |
| `REQUIRES_ENGINEERING_REVIEW` | a REVIEW | no: the criterion is NOT_EVALUABLE and an engineer is asked |
| `INSUFFICIENT_DATA` | a MISSING | no: MISSING_MEASUREMENT exception |
| `NOT_COMPARABLE` | a FAIL | no: INVALID_MEASUREMENT or INCOMPATIBLE_OPERATING_CONDITION exception |

A criterion whose measurements cannot be compared is never PASS. If it is mandatory, the outcome is INCONCLUSIVE until the issue is resolved. The checks never adjust a value to make it fit.

## Units

`units.ts` converts only within one quantity (pressure, temperature, flow, power, current, …), using exact factors. Temperature differences use `convertSpan`. An unknown unit or a cross-quantity pair is a reason, never a guess.
