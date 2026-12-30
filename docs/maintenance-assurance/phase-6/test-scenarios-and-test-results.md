# Test scenarios and test results (Phase 6)

**Date:** 2026-12-30. **Branch:** `phase6-integration-pilot` (uncommitted changes on 6ba3130). **Data:** every run is SIMULATED. Readings come from scenario test gateways, engineering values are labelled scenario fixtures, users are the local dev users. Nothing here was measured on site equipment.

## 1. Environment

| Item | Value |
|---|---|
| Machine | One Windows 10 laptop |
| Database | Local Supabase Postgres (Docker), all migrations through `20270112000000_phase6_commissioning_pilot` |
| Services | Isolated stack: gateway 4010, asset 4011, telemetry 4012, monitoring 4013, assurance 4014, FSM sandbox 4091; Redis db 7; no MQTT broker |
| Scheduler settings | `VERIFICATION_WINDOW_CHECK_SECONDS=5`, `ALERT_CONTEXT_REASSESS_SECONDS=10`, FSM and post-maintenance schedulers 5 s (time-compressed for tests) |
| Harness | `scripts/scenarios/run.mjs` with `RECORD_RUNS=1` (each run stored through `POST /validation-runs`) |

## 2. Static checks

| Check | Result |
|---|---|
| `pnpm type-check` (all packages and the web app, with `next typegen`) | Pass |
| Unit tests: contracts | 112 / 112 |
| Unit tests: assurance-core | 417 / 417 |
| Service tests: gateway-simulator 4, asset 13, monitoring 14, assurance 16, telemetry 31 | Pass |
| `db:verify` (migrations and guards on PGlite) | 560 passed, 0 failed |
| `db:validate` | Schema valid |
| `check:ownership` | 105 models, 778 Prisma calls, ownership respected |
| `next build` (web) | Compiled; routes include `/commissioning`, `/pilots`, `/pilots/[id]`, `/validation` |
| `pnpm verify` end to end (build packages including `prisma generate`, type-check, tests, db:validate, ownership) | Pass, after the test stack was stopped (while it ran, the Prisma engine DLL was locked) |

## 3. Live scenarios

Regression 2 ran scenarios 1–20 in one pass. A retest then ran 6, 12, 16, 18, 20 and 21 after the defects were recorded, and 20 once more after DEF-008. The validation summary lists the latest run of each scenario.

| # | Scenario | Brief reference | Regression 2 | Latest run |
|---|---|---|---|---|
| 1 | AHU filter maintenance (Phase 3) | regression | 40/40 | PASSED 40/40 |
| 2 | Pump bearing inspection | regression | 30/30 | PASSED 30/30 |
| 3 | Conditional inspection | regression | 20/20 | PASSED 20/20 |
| 4 | Failed inspection criteria and rework | regression | 28/28 | PASSED 28/28 |
| 5 | Engineering knowledge retrieval | regression | 17/17 | PASSED 17/17 |
| 6 | AHU filter condition → FSM work order → monitoring after maintenance | Scenario 1 (AHU filter) | 13 passed, 2 failed (stopped, DEF-007) | PASSED 34/34 |
| 7 | Pump vibration and bearing temperature, multi-parameter | Scenario 2 (pump vibration) | 19/19 | PASSED 19/19 |
| 8 | Gradual deterioration within the limit (trend, baseline) | failure tests | 18/18 | PASSED 18/18 |
| 9 | Sensor fault and communication loss | failure tests | 16/16 | PASSED 16/16 |
| 10 | Maintenance completed but condition persists | outcome | 16/16 | PASSED 16/16 |
| 11 | Security and performance checks | security, performance | 24/24 | PASSED 24/24 |
| 12 | Successful outcome, approved and finalized | Scenario 3 (successful) | 29/29 | PASSED 29/29 |
| 13 | Partially successful outcome with follow-up | Scenario 4 (partial) | 16/16 | PASSED 16/16 |
| 14 | Work completed, outcome unsuccessful | Scenario 5 (unsuccessful) | 13/13 | PASSED 13/13 |
| 15 | Inconclusive outcome, measurements requested | Scenario 6 (inconclusive) | 17/17 | PASSED 17/17 |
| 16 | Condition recurs after finalized maintenance | Scenario 7 (recurring) | 24/24 | PASSED 24/24 |
| 17 | Context-aware prioritisation | context | 17/17 | PASSED 17/17 |
| 18 | Telemetry data quality, failures, gateway recovery | failure and data-quality tests | 23/23 | PASSED 23/23 |
| 19 | Offline capture and synchronization | offline sync | 18/18 | PASSED 18/18 |
| 20 | Sensor commissioning, pilot sign-off, KPIs, validation runs, defects | commissioning, pilot, KPIs, defects | 64/64 | PASSED 65/65 |
| 21 | Second tenant through the API | tenant isolation | not in regression 2 (new) | PASSED 38/38 |

**Latest state:** 21 of 21 scenarios PASSED, 522 checks. The validation summary also lists `s20-probe`, a 1-check run that scenario 20 records to test the defect lifecycle.

### What each Phase 6 scenario proves

| # | Key results |
|---|---|
| 12 | 280 → 120 Pa (test readings): SUCCESSFUL with all mandatory criteria PASS. The telemetry criterion is NOT_EVALUABLE when no telemetry exists and is raised as an exception, never assumed. The record is AWAITING_OUTCOME before finalization (DEF-004). A technician cannot approve, and the same person cannot approve twice. The sealed snapshot re-hashes to its SHA-256, an amendment does not change it, and the decision and record chains are intact. |
| 13 | 420 → 270 Pa: PARTIALLY_SUCCESSFUL; a supervisor approval is not enough (engineer required); PARTIALLY_ASSURED; ENGINEERING_REVIEW follow-up proposed. |
| 14 | 300 → 290 Pa: UNSUCCESSFUL. Completion and verification did not make it a success. A supervisor cannot override, and an override without reasons is refused. NOT_ASSURED with a follow-up. |
| 15 | Different measurement locations give NOT_COMPARABLE, so INCONCLUSIVE. Approve and finalize are refused. A measurement request is answered by a follow-up, but the result stays INCONCLUSIVE (DEF-005). Engineer override with a second-person approval, then finalize; the automated INCONCLUSIVE is kept. |
| 16 | Live telemetry. Detect, maintain, clear: APPARENTLY_RECOVERED; telemetry criterion PASS on 20 samples; SUCCESSFUL, finalized. The condition recurs: occurrence 2 linked to the first, recurrence recorded 117 s after maintenance, chains intact (DEF-002 fixed), event published. The sealed record is unchanged; reopened once with a follow-up. |
| 17 | Same WARNING on two AHUs: impact SEVERE vs LOW, contextual priority CRITICAL vs MEDIUM, severity unchanged, reasons name the area and the policy cell. Work priority HIGH for both: context did not lower the critical one, and it could not raise it further. Nothing dispatched automatically. |
| 18 | Replay, duplicate, out of sequence, late (kept, LATE_ARRIVAL), future (BAD), unit mismatch, out of range, non-numeric, source bad; unknown and foreign points rejected; wrong credential 401; partial batch. A gateway goes silent and is listed first (DEF-003), then recovers without a restart. |
| 19 | Offline needs an online start. One batch: answers, measurements and a photo APPLIED; the older seal answer is a CONFLICT and does not override the later online one; a wrong unit is REJECTED without blocking the batch; a capture 10 min before the start is rejected. Capture times are kept. Re-sending gives the stored result, items REPLAYED, one row stored. Submit; a later item is refused; the history chain is intact. |
| 20 | See [engineering configuration](engineering-configuration-and-commissioning.md) §4: commissioning with reference check (fail at 300 Pa vs 129.75, pass at −1.25 within ±21), four eyes, COMMISSIONED only after verification; checklist blocks; sign-off refusals; activation **Blocked** by DRAFT requirements; 33 KPIs SIMULATED, missed conditions NOT_MEASURED, every ratio within 0..1 (DEF-008); snapshot re-hashes; runs and defects lifecycle; database tenant and append-only guards. |
| 21 | 13 reads and 10 writes by real ids across tenants refused (404); a defect cannot be verified with another tenant's run; 8 lists and the integration-health and validation summaries show nothing of the other tenant. |

## 4. Defects found and their retest

See the [defect register](defect-register.md). Platform numbers in the local tenant: DEF-001 #3, DEF-002 #4, DEF-003 #5, DEF-004 #6, DEF-005 #7, DEF-006 #8, DEF-007 #9, DEF-008 #11. Numbers #1, #2, #10 and #12 are scenario 20's own test defects.

| Defect | Status | Retest run (scenario) |
|---|---|---|
| DEF-001 | VERIFIED | `8a570e34` (s18) |
| DEF-002 | VERIFIED | `aa526dd9` (s16) |
| DEF-003 | VERIFIED | `8a570e34` (s18) |
| DEF-004 | VERIFIED | `0e01a507` (s12) |
| DEF-005 | OPEN | — |
| DEF-006 | VERIFIED | `0aaae2f8` (s20) |
| DEF-007 | OPEN (not reproduced in the quiet retest: s6 created the job on attempt 1) | — |
| DEF-008 | VERIFIED | `8b3048ad` (s20) |

## 5. Not tested

| Item | Why |
|---|---|
| Physical sensors, gateways, site network | No pilot site or hardware |
| MQTT on the isolated stack | No broker in the stack; MQTT is covered by telemetry service tests (31) and Phase 2 |
| Customer FSM | Sandbox only |
| Load at pilot scale | Only the scenario 11 sanity burst (60 batches); no agreed load targets |
| Web pages in a browser | Pages are type-checked and built; they were not exercised in a browser in this session |
| Real users' feedback | No pilot users |
