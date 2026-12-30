# Phase 6 completion report: integration, pilot and validation

**Date:** 2026-12-30. **Branch:** `phase6-integration-pilot` (from 6ba3130; not committed). **Data:** all validation is SIMULATED, on a local isolated stack.

## 1. Summary

The software is integrated end to end and validated with 21 live scenarios. The latest run of each passed, 522 checks in all, and each run is stored in the platform with its checks. Phase 6 added sensor commissioning, integration health, pilot deployments with a computed and four-eyes commissioning sign-off, pilot KPIs, validation runs and a defect register, plus the matching web pages. It found eight defects: six are fixed and verified by a later passed run, one is open (DEF-005), and one could not be reproduced (DEF-007).

**Phase 6 is not complete as a pilot.** No physical equipment, site, approved engineering content, customer FSM or pilot users were available. Everything that depends on them is reported **Blocked**, and no pilot result, user feedback or saving is claimed.

## 2. What was built

| Area | Implementation | Tests |
|---|---|---|
| Sensor commissioning | telemetry-service `devices/` (devices, calibrations, data-point details, commissioning, verification, asset status); `assurance-core/commissioning.ts` | 13 unit, db:verify §21, s20 |
| Integration health | internal endpoints in telemetry and monitoring; `GET /v1/integration-health`; `assurance-core/integration-health.ts` | 7 unit, s18 |
| Pilot deployments and sign-off | assurance-service `pilot/` (pilots, checklist, reviews, activation); `assurance-core/pilot-commissioning.ts` | 7 unit, db:verify §22, s20 |
| Pilot KPIs | KPI facts from three services; `assurance-core/pilot-kpis.ts`; snapshots | 6 unit, s20 |
| Validation runs and defects | `ValidationService`; runner `RECORD_RUNS=1` | db:verify §23, s20, s21 |
| Hash-safe JSON | `storableJson` at every hashed JSON writer (DEF-002) | 5 unit, s6, s12, s16 |
| Assurance status | AWAITING_OUTCOME until finalization (DEF-004) | record-status service tests, s12 |
| Web | `/commissioning`, `/pilots`, `/pilots/[id]`, `/validation`; home: integration health and maintenance assurance overview | type-check, `next build` |
| Scenarios | s12–s21; `pnpm demo:run`; second local tenant in `dev-seed` | as listed |
| Database | Migration `20270112000000_phase6_commissioning_pilot` (8 new tables, CHECKs and triggers) | db:verify 560/0 |
| Decisions | ADR-094 to ADR-100 | — |

## 3. Final acceptance criteria

| Acceptance area | Status | Test method | Evidence | References | Outstanding |
|---|---|---|---|---|---|
| Equipment integration | **Blocked** | — | No pilot equipment, site or gateway. Software path (provision, map, ingest, commission) passes with test gateways | s18, s20; [commissioning guide](iot-and-physical-commissioning-guide.md) | Physical installation and commissioning on site (P1, P2) |
| Data reliability | **Passed** (simulated) | Live scenarios with test gateways | Missing, stale, invalid, duplicated, late, future, foreign and disconnected cases handled; recovery without restart | s9, s18, s11; [data quality report](data-quality-and-reliability-report.md) | Reliability over weeks on site networks |
| Engineering configuration | **Blocked** | Live sign-off | Four-eyes approval with cited sources works for values, rules, procedures, policies (s1–s20). No *actual* engineering requirements exist: catalogue requirements are DRAFT, so no pilot can be signed off | s20 §4–5; [engineering configuration](engineering-configuration-and-commissioning.md) | Approved OEM/design values and requirements (P3–P5); in-app requirement approval (R-03) |
| Anomaly detection | **Passed** (simulated) | Live scenarios | Approved rules detect and explain threshold, trend, baseline and multi-parameter conditions; instrumentation kept apart | s6–s10, s16 | Detection on real equipment behaviour |
| Maintenance recommendations | **Passed** (simulated) | Live scenarios | Proposals with cited basis, human approval, no automatic dispatch | s6, s7, s13, s14, s17 | — |
| FSM integration | **Passed against the sandbox**; customer FSM **Blocked** | Live scenarios against `apps/fsm-sandbox` | Idempotent creation after approval, retry (DEF-007 showed a real retry with no duplicate), status sync, cross-tenant token refused | s6, s11 | Customer FSM staging (P6) |
| Digital maintenance | **Passed** (simulated) | Live scenarios | Records issued from approved procedures, answers, measurements, evidence, conditional steps, rework, verification | s1–s4, s12–s16, s19 | Field use by technicians |
| Outcome verification | **Passed** (simulated) | Live scenarios | Before/after compared against approved criteria, comparability stated, telemetry window evaluated, sealed snapshot | s12, s16; [outcome validation](maintenance-outcome-verification-validation.md) | Criteria are scenario fixtures, not approved engineering values |
| Failed maintenance detection | **Passed** (simulated) | Live scenarios | Completed and verified work classified UNSUCCESSFUL and PARTIALLY_SUCCESSFUL; follow-ups raised | s13, s14, s10 | — |
| Inconclusive verification | **Passed** (simulated), with an open defect | Live scenario | Non-comparable readings give INCONCLUSIVE; approve and finalize refused; no false success | s15 | DEF-005: a comparable follow-up does not resolve it without an override |
| Offline operation | **Passed** (simulated, API level) | Live scenario | Applied, conflict, rejected, replayed; one row stored; capture times kept; nothing after submission | s19; [offline validation](offline-synchronization-validation.md) | Browser queue on a field device not exercised |
| Auditability | **Passed** | Live scenarios, db:verify | Hash chains intact after DEF-002; append-only history; automated and final outcomes both kept; decisions chained | s6, s12, s15, s16, s19, s20; db:verify 560/0 | Pre-fix rows keep mismatching hashes (R-06) |
| Context awareness | **Passed** (simulated) | Live scenario | Same condition: contextual priority CRITICAL vs MEDIUM by served area, severity unchanged, reasons recorded | s17 | Work priority equal (HIGH) in the test: raising beyond HIGH not exercised |
| Pilot validation | **Blocked** | — | No pilot. KPI calculation validated in software (SIMULATED, labelled) | s20 §6; [pilot performance report](pilot-performance-report.md) | Pilot run, KPI snapshots, validation log, user feedback |
| Product readiness | **Passed** for software; physical readiness **Blocked** | Regression, retest, defect lifecycle | All HIGH defects fixed and verified; latest run of every scenario passed; demonstrations repeatable (`pnpm demo:run`) | [test results](test-scenarios-and-test-results.md), [defect register](defect-register.md) | DEF-005 open (MEDIUM); web pages not exercised in a browser this session |

### Dashboard validation (brief §15)

| View | Status | Where |
|---|---|---|
| Facility overview: equipment, monitored, anomalies, critical alerts, maintenance activities | Available | Home |
| Connected equipment and data-quality problems | Partly: integration health (gateways, stale points) and a count of equipment with sensor or communication problems | Home |
| Equipment condition: current condition, trends, alerts, components, rules, operating state | Available (Phases 4–5) | Asset, condition, alert pages |
| Maintenance operations: work orders, in progress, completed, pending verification | Available | Work orders, records, home overview |
| Overdue maintenance | Not available as a dashboard figure | Roadmap |
| Maintenance assurance: pending measurement, successful, partial, unsuccessful, inconclusive, outstanding engineering reviews, recurring conditions | Available | Home overview, Assurance page |
| Context: facility and area criticality, affected areas, equipment serving multiple areas, schedules | Available (Phase 5) | Facilities, areas, asset context |

All dashboard views were type-checked and built. They were not reviewed in a browser in this session.

## 4. Defects

| ID | Severity | Status |
|---|---|---|
| DEF-001 DI cycle | HIGH | Verified |
| DEF-002 hash chains and float drift | HIGH | Verified |
| DEF-003 integration-health ordering | LOW | Verified |
| DEF-004 ASSURED before finalization | MEDIUM | Verified |
| DEF-005 follow-up does not resolve INCONCLUSIVE | MEDIUM | Open |
| DEF-006 reference clock tolerance | MEDIUM | Verified |
| DEF-007 transaction timeout under load | LOW | Open, not reproduced |
| DEF-008 completeness above 100 % | MEDIUM | Verified |

## 5. Dependencies that block completion

Pilot site and access; installed sensors and gateways; OEM and design data; two qualified engineers to approve values and requirements; customer FSM staging; technicians and supervisors for real maintenance; agreed KPI targets. See the [pilot deployment plan](pilot-deployment-plan.md) §2.

## 6. Next

The [post-MVP roadmap](post-mvp-development-roadmap.md). The first items are physical commissioning, customer FSM, in-app requirement approval (R-03) and DEF-005 (R-04).
