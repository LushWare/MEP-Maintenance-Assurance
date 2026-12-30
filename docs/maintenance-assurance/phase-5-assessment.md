# Phase 5 assessment: assurance and context awareness

**Status:** Inspection completed 2026-12-30 on branch `phase5-assurance-context` (from `phase4-anomaly-fsm` at 6009d08). This document records what Phases 1 to 4 already provide, what is missing, and how Phase 5 fills the gaps without a new service or database. The design that follows is in [phase-5-architecture.md](phase-5-architecture.md).

## 1. What already exists

The platform has four NestJS services plus a gateway (ADR-019), one `assurance` Postgres schema with strict per-service table ownership (`pnpm check:ownership`), a transactional outbox to BullMQ, and a deterministic engine library (`@tscrm/assurance-core`). Phase 5 builds on these parts:

| Area | Existing implementation | Phase 5 use |
|---|---|---|
| Assurance record | `assurance_records` with three independent statuses (execution, verification, outcome), a derived assurance status, a hash-chained history (`assurance_record_events`), and sealing columns (`sealed_at`, `final_snapshot`, `snapshot_sha256`) guarded by a trigger | The record stays the unit of assurance. **Sealing columns exist but nothing seals a record yet**: Phase 5 adds finalization. |
| Measurements | `inspection_measurements`: append-only revisions, phase `PRE`/`DURING`/`POST`, value, unit, uncertainty, method (`MANUAL_INSTRUMENT`, `TELEMETRY_WINDOW`, `BMS_READING`, `VFD_READING`), instrument, telemetry window and sample count, operating-condition confirmation. Telemetry capture exists (`POST …/inspection/measurements/telemetry`, mean of GOOD samples over the step's window) | Reused as the measurement record. Missing provenance (location, operating state, data quality, data points, calibration snapshot, component) is added as columns. A `FOLLOW_UP` stage is added. No second measurement store. |
| Acceptance criteria | Criteria live in the approved, versioned procedure version (`hvactor.assurance.maintenance-procedure/v1`): `WITHIN_LIMIT`, `IMPROVEMENT`, `BASELINE_TOLERANCE`, `TELEMETRY_STABLE`, `STEPS_COMPLETED`, `EVIDENCE_PRESENT`, `NO_OPEN_DEFECT`, PRIMARY/SECONDARY. Values resolve only from approved limit sets and asset settings; nothing defaults. The record pins its procedure version | Reused. Phase 5 adds range, target-with-tolerance and trend-stabilisation kinds, and versioned **acceptance criteria sets**: tenant-governed criteria that use the same criterion contract and the same approved values, pinned on each record at issue. |
| Verification engine | `evaluateVerification` separates procedural results (verification status) from measured results (outcome); every run is stored with an inputs hash (`verification_evaluations`) | Reused unchanged. Phase 5 adds an **outcome assessment** layer on top of it: comparability, comparisons, the brief's classification rules, exceptions. |
| Review | Supervisor verify/reject/return (four-eyes, no self-review); engineering review and resolution of INCONCLUSIVE; clarification requests | Reused. Phase 5 adds approval policy (auto, supervisor, engineer, dual), override with preserved automated result, measurement requests, finalization, reopen and amendment. |
| Post-maintenance monitoring | `post_maintenance_sessions` and `maintenance_recurrences` (monitoring-service) | Read for follow-up observation and recurrence analytics. |
| Facility context | `facilities` (type, time zone), `buildings`, `operational_areas` (purpose, criticality, context attributes, profile), `asset_area_services` (many-to-many), `asset_dependencies` (directed asset to asset), `environmental_requirements` (versioned, approval and source CHECK, immutable once approved), `operating_schedules` with rules and exceptions, `criticality_assessments`, `context_profiles` | The tables exist from Phase 1 but have **no API**. Only `engineeringContext` reads them (area criticality, profile type and schedules for rule applicability). Phase 5 adds the API, the missing profile fields and the context engine. |
| Occupancy | `scheduleStateAt` / `occupancyAt` in core (time zone aware, overnight rules, dated exceptions) | Extended for schedule scopes, effective dates, multi-day exceptions and equipment run expectations. |
| Priority | `recommendationPriority` and `assessPriority`: severity base, raised by criticality, deterioration and recurrence, lowered only by an opted-in, available standby; urgent work is never below HIGH | Reused. Context gives a floor to maintenance priority. It never lowers it. |
| Alerts | One alert per anomaly, raised inside the detection transaction, hash-chained history | Alerts gain a contextual priority. It is assessed after the detection transaction commits, so that detection never waits for another service. |
| Roles | TECHNICIAN, MAINTENANCE_SUPERVISOR, HVAC_ENGINEER, FACILITY_MANAGER, SYSTEM_ADMIN (Supabase `app_metadata`) | Reused; no new role. |

## 2. Gaps against the brief

| Brief section | Gap |
|---|---|
| §6 measurement record | Location, operating state, operating conditions, data quality, sensor reference, calibration, component and evidence reference are not stored. There is no follow-up stage. |
| §7 comparability | Only an operating-point check inside some criteria. No unit normalisation and no comparability status with reasons. |
| §8 comparison | Improvement criteria compute change, but nothing reports absolute and percentage change for every pre/post pair, nothing guards near-zero baselines, and nothing compares trends. |
| §9 criteria | No range, target-tolerance or trend-stabilisation kinds. Criteria can change only by republishing a procedure. No equipment- or component-level criteria with their own approval and effective dates. |
| §10 classification | Phase 3 classes a failed primary criterion as UNSUCCESSFUL even when the condition clearly improved, and has no PENDING_VERIFICATION. It has no explicit lists of measurements used and rejected, and no human override that preserves the automated result. |
| §11–13 record, review, exceptions | No finalization or immutable final snapshot in practice, no approval policy, no reopen or amendment, no exception records. |
| §14 analytics | Nothing. |
| §16–19 context | No API for facilities' profile fields, areas, requirements, equipment-area links, dependencies or schedules. Schedules exist only per area. No facility, equipment or shift schedules. |
| §20–21 context engine | No affected-area traversal, no contextual profile, no context evaluation and no contextual priority. Technical severity and operational priority are not separated on alerts. |
| §22–24 integration and dashboards | No dashboard, no area condition view, no area-level compliance check. |

## 3. Approach

1. **No new service.** Engine A lives in assurance-service, which owns records, inspections and measurements. Engine B lives in asset-service, which owns facilities, areas and assets. Each adds core modules to `@tscrm/assurance-core`. monitoring-service gains contextual alert priority. Cross-service reads use the existing internal HTTP endpoints.
2. **Extend, do not duplicate.** Measurement provenance becomes columns on `inspection_measurements`. Context fields go on `facilities`, `operational_areas`, `asset_area_services`, `asset_dependencies`, `environmental_requirements` and `operating_schedules`. New tables exist only where nothing similar exists: criteria sets, outcome assessments, exceptions, decisions, review policy, area measurements, context evaluations and the context priority policy.
3. **Never invent values.** Every threshold, target, tolerance, rate and window still resolves from an approved limit set or setting, or from an approved environmental requirement. Criteria sets carry references, never numbers. The review policy and the context priority policy are organisational choices. With none approved, the engine applies the conservative default: human approval, and no contextual change to priority.
4. **Deterministic and explainable.** Classification, comparability, priority and stage are pure functions with reasons and unit tests. AI is not used in any of them.
5. **Separate facts stay separate.** Work-order completion, procedure verification, the automated outcome, the approved outcome, equipment-level assurance and area-level compliance each have their own field. Technical severity, operational impact, alert priority and work-order priority are four separate values.
6. **Immutable history.** Assessments, decisions, exceptions (apart from resolving one), area measurements and context evaluations are append-only. A finalized record is sealed, and the database refuses any change to it. Reopening and amendment append decisions and start a follow-up. They never edit.

## 4. Milestones

| Milestone | Scope |
|---|---|
| 1 | Measurement provenance columns, `FOLLOW_UP` stage, unit normalisation, comparability, measurement set API |
| 2 | Comparison engine, new criterion kinds, acceptance criteria sets (draft, submit, four-eyes approval, versions, pinning) |
| 3 | Outcome classification, assessments, exceptions, review policy, approvals, override, measurement requests, finalization, reopen, amendment |
| 4 | Facility and area profiles, area templates, requirements workflow, equipment-area links, dependencies |
| 5 | Schedules (facility, building, area, equipment, shift), exceptions, contextual profile, affected areas, context evaluation |
| 6 | Context priority policy, contextual alert priority, maintenance priority floor, assurance-context integration (area compliance, dependants) |
| 7 | Dashboard, record detail, facility and area views, effectiveness analytics, scenarios, documentation |

## 5. Risks and dependencies

- **The local stack needs Docker.** Live scenarios run only with Supabase, Redis and the services up. Unit tests, `db:verify` (PGlite) and type checks do not need it.
- **Engineering content stays DRAFT.** Scenarios approve labelled test fixtures in the local tenant through the API, as in Phases 3 and 4. No numeric engineering value is added to code or content.
- **The classification change is deliberate.** A failed mandatory criterion whose parameter measurably improved is now PARTIALLY_SUCCESSFUL. Phase 3 classed it UNSUCCESSFUL. Where an approved minimum improvement exists and is not met, the result stays UNSUCCESSFUL. Phase 3 scenario 4 keeps its result (ADR-087).
