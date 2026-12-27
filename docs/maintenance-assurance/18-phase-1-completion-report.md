# 18. Phase 1 completion report

**Date:** 2026-12-27. **Scope:** HVACtor Maintenance Assurance MVP, Phase 1 (foundation and engineering design).

**Summary.** The existing FSM was investigated on its authoritative branch, and the assurance module was designed to reuse it: same Postgres, new schema, same auth, queue and deployment pattern, with the FSM staying the system of record for equipment and work. The foundation is built and tested in this repository:
- JSON contracts;
- a deterministic engine library (rules, anomaly persistence, verification, outcome, status model, readiness, sealing);
- the `assurance` database schema with integrity rules enforced in SQL;
- DRAFT engineering content for two equipment types.

200 automated checks pass (112 engine tests, 42 contract tests, 46 database checks). The main remaining blockers are outside software: engineering review and approval of every value, a pilot site, and hardware. Nothing in the FSM repository was changed, and nothing has been committed yet.

**Classification key.** Work items: **Fully implemented** · **Prototype** · **Schema/design completed** · **Awaiting engineering input** · **Awaiting hardware** · **Deferred**. Deliverables (§P): **Completed** · **Partially completed** · **Not started** · **Blocked**.

---

## A. Existing system assessment

See [01](01-existing-system-assessment.md). The FSM is a Turborepo/pnpm monorepo of NestJS + Prisma services on Supabase Postgres 17.6 with one schema per service, BullMQ queues, Auth0/JWT auth with service tokens, Cloud Run hosting, an Expo technician app and a React admin dashboard. It also has a partner API with an "MEP Operational Intelligence" overlay and an LLM gateway package.

**Reusable as is:** the database and schema pattern, auth guards and service tokens, the queue, object storage, the gateway and deployment, the design system, the AI gateway, and the partner-API patterns.

**Extend without changing behaviour:** read `crm.equipment`; create and track jobs through job-service; add a technician-app inspection component and an admin sidebar group.

**Missing (built new):**
- equipment intelligence (hierarchy, specifications, approved limits);
- commercial telemetry;
- rules and anomalies;
- versioned procedures with measurements and acceptance criteria;
- verification and outcome;
- evidence integrity;
- supervisor/engineer roles.

**Not reused:**
- `iot-alerts.service.ts`, because of its hard-coded thresholds and in-memory state;
- `activity-log` as the evidence trail, because of its 90-day retention and fire-and-forget delivery.

## B. Final MVP architecture

One new NestJS `assurance-service` (port 3010, `/api/assurance/`) with internal modules and its own `assurance` schema in the same database. It holds no decision logic itself: it uses three packages built here:

- `@tscrm/assurance-contracts`: schemas and types;
- `@tscrm/assurance-core`: pure, deterministic logic;
- `@tscrm/assurance-db`: Prisma schema and migrations.

Gateways upload HTTPS batches. Events go through a transactional outbox to BullMQ. The FSM is reached through an adapter port. Diagrams are in [12](12-overall-system-architecture.md); the decisions and their alternatives are in [17](17-technical-decisions.md).

**Why this architecture:**
- it follows the house architecture, so there is no new infrastructure class;
- the decision logic is testable without infrastructure;
- one deployable suits a small team;
- it splits cleanly later.

## C. Equipment engineering scope

See [02](02-mvp-equipment-scope.md).

- **AHU** (`AHU.CHW.DRAW_THROUGH.SINGLE_FAN`): chilled-water coil, draw-through, single supply fan. Belt or direct drive, VFD/EC/fixed speed, optional heating, optional airflow measurement. 16 components, 21 parameters, 20 sensor slots, 42 specification fields, 10 settings.
- **Pump** (`CHW_PUMP.END_SUCTION.FRAME_MOUNTED`): end-suction, frame-mounted. VFD or fixed speed, grease/oil/sealed bearings, strainer or suction diffuser. 17 components, 16 parameters, 14 slots, 31 specification fields, 13 settings.

Both templates are DRAFT, illustrative and carry no values.

## D. Hardware requirements

See [03](03-iot-hardware-architecture.md).

**New sensors:**
- AHU filter DP transmitters (2 per AHU);
- a fan- or motor-bearing vibration transmitter (1 per AHU);
- a pump-bearing vibration and temperature transmitter (1 per pump);
- suction and discharge pressure transmitters, if not already fitted.

**Existing sources:** other values come from the BMS (BACnet/IP) or VFDs (Modbus TCP), read-only.

**Gateway:** an edge gateway with RS-485, Ethernet and a store-and-forward buffer, outbound HTTPS only.

**Installation:** by qualified personnel under the site's permit-to-work, with isolation and electrical protection. Selection criteria are given, but no models are chosen. The BOM lists every line as "quote required", with no prices.

## E. Equipment intelligence model

See [04](04-equipment-intelligence-data-model.md) and [db/DATA-DICTIONARY.md](../../db/DATA-DICTIONARY.md).

- **Hierarchy:** company → customer → facility → building → area, plus systems. An asset is a 1:1 profile of `crm.equipment`, with a component tree, typed and verified specifications, and parameters.
- **Limits and settings:** versioned, approval-controlled limit sets (per operating mode) and settings.
- **Sensors:** time-bounded sensor mappings.
- **Templates:** instantiated by `instantiateTemplate()`, which leaves every limit and setting UNCONFIGURED.

## F. Engineering knowledge framework

See [05](05-engineering-knowledge-architecture.md) and [06](06-initial-maintenance-procedures.md).

- **Knowledge categories:** templates, rules, requirements, procedures, asset values, references, failure modes and narrative knowledge. Each is versioned, sourced and approval-controlled.
- **Rules:** a JSON DSL with seven rule types, Kleene logic, persistence and hysteresis. There are no numbers in rules; operands are approved limits or settings only. 12 DRAFT rules.
- **Procedures and requirements:** 4 DRAFT procedures with safety gates, LOTO, OEM-value requirements, structured steps, measurements, evidence and acceptance criteria, plus 4 requirements.
- **AI:** bounded to search and labelled drafting through the existing `packages/ai` gateway.

## G. Telemetry architecture

See [07](07-telemetry-and-event-architecture.md).

- **Ingestion:** HTTPS batch contract with idempotency and a deterministic per-reading quality model (GOOD/UNCERTAIN/BAD with flags).
- **Storage:** native monthly partitions (TimescaleDB is unavailable on Supabase PG17), plus rollups.
- **Rule inputs:** window aggregation with staleness and minimum-sample checks, and operating-mode determination.
- **Events:** ten CloudEvents types via the outbox to BullMQ.

## H. Maintenance Assurance Engine

See [08](08-maintenance-assurance-engine-design.md). The cycle runs trigger → recommendation (human approval) → FSM work order → digital inspection → supervisor verification → engine outcome → engineering review when needed → sealed record.

- **Statuses:** execution, verification and outcome are independent, and the assurance status is derived from them. Transitions enforce segregation of duties.
- **Criteria:** procedural criteria drive verification; measurement criteria drive the outcome. Outcome aggregation is conservative, with uncertainty-aware improvement checks and operating-point comparability.
- **Records:** sealed with SHA-256 over canonical JSON; the status history is hash-chained.
- **Example:** a full engine-generated example record is in [content/examples](../../content/examples/assurance-record.illustrative.json).

## I. Database schema

See [09](09-database-architecture.md).

- **Size:** 64 Prisma-managed tables plus 2 SQL-managed telemetry tables, 41 enums, 10 partial unique indexes, 30 CHECK constraints and 18 triggers, in 3 migrations.
- **Existing entities:** none extended; they are referenced softly (`crm.equipment`, `crm.customers`, `crm.addresses`, `jobs.jobs`, `jobs.work_orders`, `jobs.job_photos`, FSM users).
- **Compatibility:** additive only, and the verifier enforces it.
- **Verification:** on PGlite (Postgres 16), not yet on Supabase.

## J. FSM integration

See [10](10-fsm-integration-api-specification.md).

- **Boundary:** the FSM stays the system of record for equipment and work.
- **Endpoints:** 25 groups under `/api/assurance/v1`, with detailed contracts for the integration-critical ones (auth, authorisation, validation, errors, idempotency, audit).
- **Adapter:** an `FsmAdapter` port with ten operations, mapped to verified job-service routes.
- **Fallback:** the FSM checklist, until the technician app renders inspections.
- **Events:** contracts defined and tested.

## K. UI/UX foundation

See [13](13-ui-ux-specification.md). Eight pages are specified with roles, objectives, structure, components, data, interactions and empty/loading/error states, with wireframes in the existing design-system tokens:

1. Dashboard
2. Equipment Intelligence
3. IoT Devices
4. Engineering Knowledge
5. Procedure Builder
6. Condition Monitoring
7. Maintenance Assurance record (plus the technician inspection view)
8. Context Management

## L. Pilot plan

See [15](15-mvp-pilot-plan.md).

- **Scope:** 1 facility, 2 AHUs and 2 CHW pumps, the 4 procedures and 12 rules.
- **Gates:** site selection criteria and go/no-go preconditions, including approved values and qualified installation.
- **Costs:** cost categories without figures.
- **Success measures:** listed, with numeric targets left for the pilot agreement.
- **Schedule:** shadow mode, then live operation; risks and mitigations are listed.

## M. Development roadmap

See [16](16-development-roadmap.md). Six phases over 16 weeks, with 31 prioritised tasks, each with an owner role, dependencies and an estimate. The critical path runs through engineering review, the pilot site and hardware, the staging environment, the gateway platform decision, and FSM owners' review.

## N. Technical decisions

See [17](17-technical-decisions.md). 18 ADRs, each with alternatives considered. Three are provisional and need an owner's confirmation:
- ADR-005: mTLS for gateways;
- ADR-012: Postgres row-level security;
- ADR-013: RFC 8785 canonical JSON.

## O. Outstanding dependencies

| Category | Item | Needed by | Owner |
|---|---|---|---|
| Missing equipment specifications | Make, model, serial and configuration options of each pilot AHU and pump; nameplate data (motor FLA, speeds, pump duty point) | Week 12 (config sprint) | Pilot site / ENG |
| Missing manufacturer documentation | AHU O&M manuals; filter datasheets (recommended final pressure drop, classification); fan bearing lubrication spec; belt tension and pulley alignment spec; pump curves, NPSHr, minimum continuous flow; pump bearing lubrication; coupling alignment tolerance; seal permitted leakage; VFD manuals (register maps, DC-bus discharge time) | Week 12 | Pilot site / OEM |
| Missing facility requirements | Areas served by each unit, area profiles and purposes, occupancy schedules, environmental requirements with their sources, criticality, BMS object lists, site LOTO/permit procedures, IT network policy | Weeks 8–12 | Facility manager |
| Missing engineering thresholds | **All of them.** Per asset: limit sets for every REQUIRES_APPROVAL parameter, all assessment, maintenance and verification settings (intervals, tolerances, minimum reductions, observation windows, settle times), choice of vibration evaluation basis and machine classes, measurement uncertainty of instruments | Week 12–13 | HVAC engineer |
| Hardware procurement | Site survey; gateway and transmitter model selection; quotes; qualified installation contractor; VFD comm cards if absent; BMS integrator for BACnet exposure; cellular fallback if needed | Weeks 8–13 | PM / ENG |
| Required HVAC engineering approvals | Both templates; 12 rules; 4 procedures (against site safety rules); 4 requirements; every per-asset value; prioritisation matrix (11 §4); criticality method; which measurements may use telemetry windows | Weeks 2–13 | HVAC engineer (and a second engineer for segregation of duties) |
| Existing FSM limitations | No supervisor/engineer roles (handled by ADR-009); job templates edited in place (ADR-014); no `Idempotency-Key` on `POST /jobs` (fallback + additive change T19); no job status events on the queue (polling); technician app lacks an offline write queue (T14); boolean-only checklist (fallback parser); `iot-alerts` creates jobs without `equipmentId` (untouched); local checkout behind `origin/main` | Weeks 1–11 | FSM owners |
| Technical risks | Migrations verified on PGlite (PG16) not Supabase PG17 → staging run (T04); pgbouncer + Prisma behaviour for the new service (house-proven, verify); telemetry volume beyond the pilot (ADR-004 trigger); canonical JSON is not RFC 8785 (ADR-013); gateway agent reliability on chosen hardware (T10); configuration effort per asset may be high, so a fast configuration UI matters (T24); evidence retention vs Supabase backup retention (14 §12) | Throughout | BE / OPS |
| Decisions needed from the business | Pilot customer; RPO/RTO; evidence retention period; tenant policy on who approves intervals; RLS (ADR-012) | Weeks 2–14 | Product owner |

## P. Phase 1 completion assessment

### P.1 Deliverables

| # | Deliverable | Status | Work classification | Evidence |
|---|---|---|---|---|
| 1 | Existing system assessment | Completed | n/a | [01](01-existing-system-assessment.md) |
| 2 | MVP equipment scope | Completed (design) | Schema/design completed; values Awaiting engineering input | [02](02-mvp-equipment-scope.md), templates |
| 3 | IoT hardware architecture | Partially completed | Schema/design completed; Awaiting hardware (selection, quotes, install) | [03](03-iot-hardware-architecture.md) |
| 4 | Equipment intelligence data model | Completed | Fully implemented (schema + migrations, verified); template instantiation Prototype (library, tested; no API) | [04](04-equipment-intelligence-data-model.md), `templates.ts` |
| 5 | Engineering knowledge architecture | Completed (design) | Schema/design completed; retrieval Deferred; failure-mode content Awaiting engineering input | [05](05-engineering-knowledge-architecture.md) |
| 6 | Initial maintenance procedures (4) | Partially completed | Prototype (DRAFT content, schema-valid, exercised by tests); Awaiting engineering input (review, OEM values, approval) | [06](06-initial-maintenance-procedures.md), `content/maintenance-procedures` |
| 7 | Telemetry and event architecture | Completed (design + contracts + storage) | Contracts and quality/aggregation logic Fully implemented; storage Fully implemented (PGlite-verified); ingestion endpoint and outbox relay Not started | [07](07-telemetry-and-event-architecture.md) |
| 8 | Maintenance assurance engine design | Completed | Engine logic Fully implemented as a library (112 tests); service wiring Not started | [08](08-maintenance-assurance-engine-design.md), `packages/assurance-core` |
| 9 | Database architecture + migrations | Completed | Fully implemented; verified on PGlite; Supabase staging run pending | [09](09-database-architecture.md), `db/` |
| 10 | FSM integration API specification | Completed (design) | Schema/design completed; event/payload schemas Fully implemented; adapter Not started | [10](10-fsm-integration-api-specification.md) |
| 11 | Context awareness data model | Completed (design + tables) | Tables Fully implemented; rule-side context applicability Fully implemented; context resolution service Not started; industry attribute schemas Not started; criticality method Awaiting engineering input | [11](11-context-awareness-data-model.md) |
| 12 | Overall system architecture | Completed | Schema/design completed | [12](12-overall-system-architecture.md) |
| 13 | UI/UX specification | Completed (design) | Schema/design completed; implementation Not started | [13](13-ui-ux-specification.md) |
| 14 | Security and governance | Completed (design) | DB-level controls Fully implemented; service controls Not started | [14](14-security-and-governance.md) |
| 15 | MVP pilot plan | Completed (plan) | Schema/design completed; execution Blocked on pilot site selection | [15](15-mvp-pilot-plan.md) |
| 16 | Development roadmap | Completed | n/a | [16](16-development-roadmap.md) |
| 17 | Technical decisions | Completed | 3 ADRs provisional | [17](17-technical-decisions.md) |
| 18 | Completion report | Completed | n/a | this document |

### P.2 Implementation items (brief §20)

| Item | Status | Classification |
|---|---|---|
| Module boundaries | Completed | Fully implemented as packages (contracts / core / db) + service module design |
| Database migrations | Completed | Fully implemented (3 migrations, verified) |
| Entity models | Completed | Fully implemented (Prisma schema, TS types) |
| API contracts | Partially completed | Payload/event JSON Schemas Fully implemented; REST endpoints Schema/design completed |
| Equipment templates (AHU, CHW pump) | Partially completed | Prototype content; Awaiting engineering input |
| Engineering rule schema + ≥ 5 rules (filter DP, fan current, SAT, pump vibration, pump pressure) | Partially completed | Schema Fully implemented; 12 rules Prototype (DRAFT); Awaiting engineering input |
| 4 procedure schemas | Partially completed | Schema Fully implemented; content Prototype; Awaiting engineering input |
| Telemetry event contracts | Completed | Fully implemented |
| Test infrastructure | Completed | Fully implemented (jest, schema/integrity content tests, PGlite DB verifier, `pnpm verify`) |
| Development configuration | Completed | `.env.example`, workspace scripts, Prisma wrapper |
| Integration interfaces | Partially completed | `FsmAdapter` port specified; checklist mapping and FSM status mapping Fully implemented; adapter implementation Not started |
| Gateway agent | Not started | Awaiting hardware decision |
| assurance-service (NestJS) | Not started | Phase 2 week 1–2 |
| Admin and technician UI | Not started | Phase 2 |
| Knowledge retrieval / pgvector | Not started | Deferred (optional SQL prepared) |
| External FSM adapter | Not started | Deferred |

### P.3 Verification evidence (last run of `pnpm verify`, 2026-12-27)

| Suite | Result |
|---|---|
| TypeScript strict type-check (contracts, core) | pass |
| `@tscrm/assurance-contracts`: content validation, referential integrity, guard-rails, negative schema tests | 42 / 42 |
| `@tscrm/assurance-core`: rule engine (all 7 rule types, UNKNOWN handling, persistence, hysteresis), telemetry quality, verification and outcome aggregation, status transitions and segregation of duties, templates, readiness, FSM checklist, sealing and audit chain, engine-generated example record | 112 / 112 |
| `@tscrm/assurance-db`: additive-only and schema-isolation checks, schema/migration sync, migrations applied, integrity rules, telemetry partitioning | 46 / 46 |
| `prisma validate` | pass |

### P.4 Next development tasks (first two weeks of Phase 2)

1. T01: create a branch from FSM `origin/main` and move the packages in.
2. T02 and T04: get a staging Supabase project and run the migrations on PG17.
3. T03: scaffold `assurance-service`.
4. T05: start the engineering review of all DRAFT content.
5. T16: start pilot site selection and the survey.
