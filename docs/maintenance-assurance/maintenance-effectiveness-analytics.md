# Maintenance effectiveness analytics

`assurance-analytics.ts` summarises **final** records only. Every rate is shown as count / sample. These are descriptive figures, never predictions or benchmarks.

## Measures

| Measure | Definition |
|---|---|
| successful / partial / unsuccessful rate | share of final (non-cancelled) records with that final outcome |
| overridden rate | share where an engineer overrode the automated result |
| reopened rate | share reopened after finalization |
| repeat-work rate | share that are a follow-up of an earlier record |
| measured improvement | median absolute and median percentage change per parameter over comparable pairs (percentages exclude zero baselines; both sample counts shown) |
| trend | final outcomes per calendar month (UTC) |

Groups: by equipment type, by procedure, by asset. Groups below the minimum sample (the dashboard asks for 5) are flagged `lowSample` and shown with a note. Cancelled records are excluded from rates.

## Data path

`OutcomeAssuranceService.dashboard()` reads the records in scope with their latest assessment and decisions. It asks asset-service (`GET /v1/internal/assets-summary`) for asset tag, equipment type and facility, builds `RecordOutcomeRow`s and calls `effectivenessGroups`, `improvementSummary` and `outcomeTrend`. Filters: facility, equipment type, from/to (default the last 365 days).

## Limits of the figures

- A small pilot gives small samples. The flag and the counts are there so nobody reads a percentage of three records as a trend.
- Improvement medians mix units only within one unit per row. No conversion across rows is assumed.
