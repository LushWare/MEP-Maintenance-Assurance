# Pilot performance report

**Status on 2026-12-30: no pilot has run. There is no pilot performance to report.**

No pilot site, installed sensors, approved engineering content, customer FSM or pilot users were available during Phase 6. This report states that plainly, defines how the report will be produced when a pilot runs, and records what was measured in software only, clearly labelled.

## 1. Pilot performance

| KPI group | Value | Status |
|---|---|---|
| IoT and data (completeness, availability, error rate, latency, gateway uptime) | — | Not measured: no pilot |
| Condition monitoring (anomalies, false positives, missed conditions, time to detect) | — | Not measured: no pilot |
| Maintenance workflow (recommendations to work orders, evidence completeness, offline sync) | — | Not measured: no pilot |
| Maintenance assurance (pre/post availability, outcome distribution, verification time, recurrence) | — | Not measured: no pilot |
| User feedback | — | None collected: no pilot users |
| Savings, avoided failures, energy | — | Not claimed and not estimated |

## 2. How this report will be produced

1. The pilot deployment (kind PILOT, data ACTUAL) is activated after an approved commissioning review.
2. An engineer stores a KPI snapshot weekly and at the end (`POST /pilots/:id/kpi-snapshots`). Each snapshot is append-only, with its SHA-256.
3. The report quotes the snapshots: each KPI with numerator, denominator, window and data classification. A KPI that is NOT_MEASURED is shown as such, with its reason.
4. Targets are compared only when they were recorded with the pilot and with who agreed them.
5. Missed conditions come from the pilot engineers' independent validation log ([pilot plan](pilot-deployment-plan.md) §4).
6. User feedback is quoted verbatim with the person's role and date.
7. Defects found during the pilot come from the register, with severity and status.

## 3. What was measured in software (SIMULATED, not pilot performance)

Scenario 20, one AHU, about 15 s of test telemetry from a scenario gateway, on a laptop:

| KPI | Value | Basis |
|---|---|---|
| TELEMETRY_COMPLETENESS | 1 | 12 / 12 expected readings |
| TELEMETRY_AVAILABILITY | 1 | 12 / 12 |
| DATA_QUALITY_ERROR_RATE | 0 | 0 / 12 |
| DELIVERY_LATENCY_P50 / P95 | 40 ms / 546 ms | readings in the window |
| ANOMALIES_EQUIPMENT / INSTRUMENTATION | 0 / 0 | normal test readings |
| MISSED_CONDITIONS | NOT_MEASURED | needs an independent validation log |
| 25 other KPIs | NOT_MEASURED | no work, outcome or sync in the window |

These figures show that the KPI calculation works and labels its data. They say nothing about how the platform would perform on a site.

## 4. Validation of the software

The latest run of each of 21 scenarios passed (522 checks); see [test results](test-scenarios-and-test-results.md). Eight defects were found: six are verified fixed, one is open (DEF-005), and one could not be reproduced (DEF-007); see the [defect register](defect-register.md).
