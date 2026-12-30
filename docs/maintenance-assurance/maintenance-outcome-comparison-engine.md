# Maintenance outcome comparison engine

`outcome-comparison.ts` compares values. It never decides whether the maintenance worked. That is the classification's job, made against approved criteria.

## Methods

| Method | Function | Notes |
|---|---|---|
| Absolute change | `compareValues` → `absoluteChange` | post − pre, in the post unit after conversion |
| Improvement | `compareValues` with a direction | DECREASE, INCREASE, TOWARDS_TARGET or INTO_RANGE, taken from the criterion (`directionOf`) |
| Percentage | `percentChange` | **refused** (null with a note) when the pre value is zero or within its uncertainty of zero |
| Against a target | TARGET_TOLERANCE criterion (verification engine) | target and tolerance come from an approved setting |
| Against a range | WITHIN_RANGE criterion | range ends are approved limit levels |
| Trend | `trendSlope`, `compareTrends` | least-squares slope per hour; needs at least 3 usable samples spanning time |
| Multi-parameter | several criteria in one set | each criterion is compared on its own; the classification combines them |

## Uncertainty

The combined uncertainty is the root sum of squares of both values' uncertainty. A change within it is `UNCHANGED`, not an improvement. This keeps noise from counting as success.

## Verdicts

`IMPROVED`, `UNCHANGED`, `WORSENED`, or `NOT_DETERMINED` (no direction known). Each comes with an explanation that gives pre → post, the absolute and percentage change, the direction, the uncertainty and the verdict (format: `240 → 120 Pa: change -120 (-50%); …, uncertainty 2.83: improved`; the numbers here are illustrative).

## What it does not do

- It holds no thresholds. Limits come from the asset's approved limit sets and settings, through the criterion.
- It does not average across records. That is analytics, and every rate there is shown with its sample size.
