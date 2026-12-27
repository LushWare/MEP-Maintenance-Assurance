# 17. Technical decisions (ADRs)

Format: decision, context, consequences. Status **Accepted** = decided for Phase 1/MVP; **Provisional** = recommended, needs confirmation by the named owner.

| # | Decision | Status |
|---|---|---|
| ADR-001 | One new NestJS `assurance-service` (port 3010, `/api/assurance/`) with internal modules, not several microservices | Superseded by ADR-019 |
| ADR-002 | Build Phase 1 as portable `@tscrm/*` packages in this repo; move into the FSM monorepo in Phase 2 week 1–3 | Superseded by ADR-020 |
| ADR-003 | Own `assurance` schema in the same Postgres; asset = 1:1 profile of `crm.equipment`; soft refs to other schemas | Accepted |
| ADR-004 | Telemetry on native declarative partitioning (monthly), not TimescaleDB | Accepted |
| ADR-005 | Gateway → cloud via HTTPS batch upload with per-gateway credential; mTLS later; MQTT optional with the same envelope | Accepted (mTLS Provisional) |
| ADR-006 | All acceptance and safety decisions deterministic; AI assistive only | Accepted |
| ADR-007 | Transactional outbox → BullMQ `assurance-events`, CloudEvents envelope | Accepted |
| ADR-008 | Store canonical SI units; display per tenant | Accepted |
| ADR-009 | Assurance roles in `user_assurance_roles`, FSM role enum unchanged | Accepted |
| ADR-010 | Rules contain no thresholds; unresolved limits → NOT_EVALUABLE; three-valued logic | Accepted |
| ADR-011 | Separate execution / verification / outcome statuses; conservative outcome aggregation | Accepted |
| ADR-012 | No Postgres RLS in the MVP (consistent with FSM services); repository-level tenant scoping | Provisional (security review) |
| ADR-013 | Sealed records hashed with canonical JSON + SHA-256; hash-chained histories | Accepted (RFC 8785 Provisional) |
| ADR-014 | Procedure version = inspection template version; FSM checklist only as fallback | Accepted |
| ADR-015 | Field protocols: Modbus RTU, Modbus TCP, BACnet/IP, read-only | Accepted |
| ADR-016 | pgvector retrieval deferred until embedding model and approved corpus exist | Accepted (deferral) |
| ADR-017 | Telemetry tables SQL-managed outside Prisma models; no `prisma migrate dev` | Accepted |
| ADR-018 | Platform catalogue rows with `company_id = NULL`, tenant overrides by key | Accepted |
| ADR-019 | Four domain microservices + API gateway, sharing the `assurance` schema with enforced table ownership | Accepted (schema split Provisional) |
| ADR-020 | Standalone product in this repo; integrates with the HVACtor FSM over HTTP only | Accepted |
| ADR-021 | Supabase Auth; tenant and roles in `app_metadata`; services verify every token | Accepted (role table sync Provisional) |
| ADR-022 | NestJS 11 (CommonJS), not NestJS 12 (ESM-only) | Accepted |
| ADR-023 | Next.js web app as backend-for-frontend: server-side calls through the gateway only | Accepted |
| ADR-024 | Unapproved rules run in simulation only: logged, never raise anomalies; tenant adopts + second engineer approves | Accepted |

---

### ADR-001: One assurance service with modules

**Context.** The FSM is one NestJS service per business domain. The planning docs prefer "module-first that can later move to its own service". Assurance needs ingestion, monitoring, planning, inspection and verification, which share the same data. **Decision.** One service, internal modules, one BullMQ worker role for condition monitoring. **Consequences.** One deployable, one schema, transactions across modules. Ingestion can be split into its own Cloud Run service later without changing contracts (HTTP + events).

### ADR-002: Portable packages staged in this repo

**Context.** The FSM's local checkout is behind `origin/main`, and the task forbids disrupting the existing app. **Decision.** Build contracts, core and db as workspace packages using FSM conventions (pnpm, `@tscrm/*`, Prisma 5, jest, TS strict), with no FSM imports. **Consequences.** Zero risk to the FSM in Phase 1; the move is a copy plus wiring. The cost is that service-level integration is untested until Phase 2.

### ADR-003: `assurance` schema, asset as profile of `crm.equipment`

**Context.** House rule: one schema per service in the shared database; cross-service references are soft. `crm.equipment` is the equipment register used by jobs. **Decision.** New schema; `assets.fsm_equipment_id` unique per tenant; no copy of equipment master data except what the record snapshot needs. **Consequences.** No migration touches `crm`; the asset profile must be created explicitly (an "enable assurance" action), and equipment edits in CRM are read through crm-service when needed.

### ADR-004: Native partitioning instead of TimescaleDB

**Context.** TimescaleDB is not supported on Supabase Postgres 17 (Supabase docs and PG17 release notes); the FSM database is Postgres 17.6. **Decision.** Monthly RANGE partitions created ahead by a function, retention by dropping partitions, rollup table for aggregates; pg_partman where available. **Consequences.** No compression or continuous aggregates; rollups are computed by the service. Re-evaluate a dedicated time-series store if volume exceeds roughly 1 G rows/year or queries degrade. Sources:
- https://supabase.com/docs/guides/database/extensions/timescaledb
- https://supabase.com/docs/guides/database/migrating-to-pg-partman
- https://supabase.com/changelog/35851-forthcoming-postgres-17-release-notes

### ADR-005: HTTPS batch uplink

**Context.** The service runs on Cloud Run (HTTP); sites typically allow outbound 443; there is no MQTT broker on `origin/main`. **Decision.** `POST /v1/telemetry/batches` with `hvactor.telemetry.batch/v1`, `batchId` idempotency, gateway credential hashed at rest. **Consequences.** Latency of seconds to minutes (fine for maintenance decisions; not a control or life-safety alarm system). The same envelope can be carried over MQTT if a broker is added later.

### ADR-006: Deterministic decisions, bounded AI

**Context.** Safety and contractual evidence require reproducible, explainable decisions; the brief forbids AI setting safety thresholds. **Decision.** Limits, settings, rule outcomes, verification and outcome statuses come only from versioned content, approved values and data via `assurance-core`. AI (existing `packages/ai`) may only search approved knowledge, draft labelled explanations, and pre-fill DRAFT values from documents for engineer verification. **Consequences.** No "learned" thresholds in the MVP; anomaly detection beyond rules (for example statistical baselines) would enter as advisory INFO only, after a separate decision.

### ADR-007: Outbox + BullMQ, CloudEvents

**Context.** State changes and events must not diverge; the FSM already uses BullMQ through `packages/queue`. **Decision.** Write events to `outbox_events` in the same transaction; a relay publishes to `assurance-events`; CloudEvents 1.0 envelope with `companyid`, `correlationid`, `causationid`. **Consequences.** At-least-once delivery; consumers idempotent on event id.

### ADR-008: Canonical SI units

**Decision.** Parameters have one canonical unit (Pa, kPa for hydronic pressure, °C, K for differences, A, Hz, mm/s, m³/s, L/s, kW, h). Ingestion rejects unit mismatches (BAD), it does not convert silently; conversion is configured explicitly in `sensor_configurations.scaling`. Display conversion per tenant (for example inH₂O, °F, gpm). **Consequences.** One unit per parameter in the database; no ambiguous comparisons.

### ADR-009: Assurance roles outside the FSM enum

**Context.** FSM roles lack supervisor/engineer; changing the enum touches every service. **Decision.** `user_assurance_roles` with facility scope and grant history; an `AssuranceRoleGuard` in the service. **Consequences.** Users need two grants (FSM role for login/app, assurance role for assurance actions). Admin UI must show both.

### ADR-010: No thresholds in rules; NOT_EVALUABLE

**Decision.** Rule operands reference `limit` levels or `setting` keys resolved per asset from approved, versioned values. `constant` exists only for physical constants/unit factors and requires a rationale; the content tests forbid it in MVP rules. Missing data, unresolved values and unapproved rules produce NOT_EVALUABLE with reasons (Kleene logic). **Consequences.** A freshly installed asset does nothing until configured. That is intended, and readiness and NOT_EVALUABLE reasons make the gap visible.

### ADR-011: Three statuses, conservative outcome

**Decision.** Execution, verification and outcome are separate and set by different actors; the overall assurance status is derived. Outcome aggregation: PRIMARY fail → UNSUCCESSFUL; PRIMARY pending → PENDING; PRIMARY not evaluable → INCONCLUSIVE; SECONDARY fail → PARTIALLY_SUCCESSFUL. **Consequences.** "Job completed" never implies "assured"; reports can show the gap between work done and work that worked.

### ADR-012: RLS not in MVP (provisional)

**Context.** FSM services connect via Prisma as a service role without RLS. **Decision.** Same for assurance; tenant scoping in a repository layer with tests. **Owner to confirm:** security review in weeks 14–16. RLS policies on `company_id` remain an option because every table carries it.

### ADR-013: Sealing and hash chains

**Decision.** Canonical JSON (sorted keys) + SHA-256 for snapshots and audit entries; database triggers make sealed rows immutable. **Provisional:** adopt RFC 8785 (JCS) before third parties verify hashes independently.

### ADR-014: Procedure version is the inspection template version

**Context.** FSM job templates are edited in place, which rewrites history. **Decision.** The approved procedure version (immutable) is the inspection template; each issued inspection freezes the rendered form and configuration. When the FSM checklist is used as fallback, each procedure version gets its own FSM template that is never edited. **Consequences.** The FSM may accumulate templates; they are tagged and can be hidden in FSM UI.

### ADR-015: Read-only field protocols

**Decision.** Modbus RTU (new transmitters), Modbus TCP (VFDs, meters), BACnet/IP (existing BMS); write operations disabled in the gateway. **Consequences.** HVACtor never affects plant control; supervisory control is explicitly out of scope.

### ADR-016: Retrieval deferred

**Decision.** Keep `knowledge_chunks` (pgvector) outside the migration chain until (a) the `vector` extension is enabled on the project, (b) the embedding model and dimension are chosen, (c) an approved corpus exists.

### ADR-017: SQL-managed telemetry

**Context.** Prisma 5 cannot declare partitioned tables, partial unique indexes or triggers; `prisma migrate dev` would try to drop them. **Decision.** Telemetry tables, partial indexes, CHECKs and triggers live in hand-written migrations; Prisma models cover everything else; the verifier checks the init migration equals what the schema generates; new migrations use `migrate diff` with review. **Consequences.** Telemetry access via `$queryRaw` / batched inserts (preferred for volume anyway).

### ADR-018: Platform catalogue rows

**Decision.** Templates, rules, procedures, requirements, references with `company_id = NULL` are platform content (unique by key via partial indexes); tenants override with their own rows. **Consequences.** Resolution order tenant → platform in the service.

### ADR-019: Four domain microservices + API gateway (supersedes ADR-001)

**Context.** The product owner chose a microservices architecture when the software was initiated (2026-12-28). The Phase 1 schema already has clear domain groups, but they reference each other with real foreign keys. **Decision.** `asset-service` (facilities, assets, templates, specifications, limits, settings, approvals of those, configuration audit), `telemetry-service` (gateways, data points, mappings, ingestion, samples), `monitoring-service` (rules, evaluations, rule state, anomalies, alerts), `assurance-service` (requirements, procedures, recommendations, records, inspections, verification) and a thin `api-gateway`. They share the `assurance` schema for now; every Prisma model has exactly one owner (`packages/service-kit/src/ownership.ts`), and `pnpm check:ownership` fails the build if a service touches another service's tables in Prisma calls or raw SQL. `approvals`, `outbox_events` and `idempotency_keys` are shared tables, and each service writes only its own rows. Cross-service reads go through `/v1/internal/*` endpoints with service tokens; state changes in another domain go through outbox events. **Consequences.** Separate deployables and failure domains; no cross-service transactions (each service commits its own work plus its outbox row). The shared schema keeps the Phase 1 integrity rules (foreign keys, triggers) intact. **Provisional:** splitting into per-service Postgres schemas, which means replacing the cross-domain foreign keys with soft references, once the boundaries have been exercised in the pilot.

### ADR-020: Standalone product (supersedes ADR-002)

**Decision.** The apps live in this repo and talk to the HVACtor FSM only over its HTTP API (FsmAdapter, doc 10). The FSM remains the system of record for equipment and jobs (`assets.fsm_equipment_id`, `fsm_work_order_links`). **Consequences.** Independent release cycle; FSM conventions (pnpm, `@tscrm/*`, Prisma 5, one schema per service) are kept so a later merge stays possible.

### ADR-021: Supabase Auth (amends ADR-009)

**Decision.** Users sign in with Supabase Auth. The tenant (`company_id`) and assurance roles are in the user's `app_metadata`, which only the service role can write (never `user_metadata`, which users can edit). Every service verifies every token itself (JWKS for asymmetric keys, or the legacy HS256 secret while the project still uses one; issuer `<SUPABASE_URL>/auth/v1`, audience `authenticated`). Background work uses short-lived HS256 service tokens bound to one tenant, which carry no human role, so a service can never approve, verify or review. Public sign-up is off. **Consequences.** No session store in the services. **Provisional:** `user_assurance_roles` (ADR-009) becomes the source of truth once the role-administration screen exists; it will write the table and mirror the roles into `app_metadata`. Until then, `scripts/dev-seed.mjs` sets `app_metadata` directly, for local development only.

### ADR-022: NestJS 11, not 12

**Context.** NestJS 12 (2026-08) is ESM-only. The Phase 1 packages and Prisma 5's generated client are CommonJS. **Decision.** NestJS 11 (maintained, CommonJS) for all services. **Consequences.** Moving to NestJS 12 means converting the workspace to ESM, and should be done together with the Prisma upgrade.

### ADR-023: Next.js as backend-for-frontend

**Decision.** The browser talks only to the Next.js server. Pages and server actions call the API gateway server-side with the user's Supabase access token. The gateway routes `/api/<domain>/*` to the owning service, returns 404 for every `/v1/internal/*` path, and streams request bodies untouched. `proxy.ts` refreshes the session and redirects signed-out users to the login page, but it is not a security control: pages re-check the session and services re-check the token. **Consequences.** There is no CORS surface for the browser beyond the gateway's allow-list, and tokens are never handed to client-side code beyond the Supabase session cookie.

### ADR-024: Unapproved rules are simulation-only

**Context.** Platform rules are DRAFT (no engineering approval exists). Phase 1 allowed evaluating them "in simulation". **Decision.** A rule raises anomalies, alerts and events only if a tenant HVAC engineer has *adopted* it (a tenant copy, IN_REVIEW) and a *different* engineer has approved that version (`approvals` row, `effective_from`). Every other rule is evaluated only when `ALLOW_DRAFT_SIMULATION=true` (refused in production). Its results are written to `rule_evaluations` with `simulation = true` and to the rule state, and nothing else. **Consequences.** A pilot cannot produce actionable alarms from unreviewed content, even by misconfiguration.

---

## Alternatives considered

| ADR | Alternative | Why not chosen (for the MVP) |
|---|---|---|
| 001 | Separate microservices for ingestion, rules, verification | More deployables, cross-service transactions and contracts for a team of a few engineers; no scaling need at pilot volume. The module boundaries allow a later split. |
| 001 | Add assurance into existing job-service or crm-service | Mixes engineering evidence with operational FSM data; couples release cycles; breaks "one schema per service". |
| 002 | Develop directly in the FSM monorepo now | Local checkout is 56 commits behind `origin/main`; risk of disrupting the live app during design. |
| 003 | Extend `crm.equipment` with assurance columns | Every assurance concept (versions, limits, approvals) would leak into CRM; migrations on a production table owned by another service. |
| 003 | Separate Postgres database | Violates the house rule; complicates backups, connections and joins with soft refs. |
| 004 | TimescaleDB | Not available on Supabase Postgres 17. |
| 004 | Managed time-series service (for example BigQuery, InfluxDB Cloud) | Second data store and pipeline to operate and secure; unnecessary at pilot volume; revisit at the stated volume trigger. |
| 005 | MQTT broker (Mosquitto / managed) as primary uplink | Needs a broker to run, harden and scale outside Cloud Run; no broker on `origin/main`. Kept as an option with the same envelope. |
| 005 | Pull model (cloud polls site) | Needs inbound access to site networks; rejected by most site IT policies. |
| 006 | ML anomaly detection or LLM-set thresholds | Not explainable or reproducible enough for acceptance and safety decisions; no labelled data yet; explicitly excluded by the brief. |
| 007 | Publish to BullMQ directly inside the request | Events can be lost or emitted for rolled-back transactions. |
| 007 | Google Pub/Sub | Additional infrastructure; BullMQ is already the platform standard. |
| 008 | Store native units per sensor | Every comparison would need conversion with silent-error risk. |
| 009 | Add SUPERVISOR / ENGINEER to the FSM role enum | Touches auth in every service and the mobile apps; engineering competency is assurance-specific and facility-scoped. |
| 010 | Thresholds as numbers inside rule documents | A rule would then encode one site's values; impossible to approve per asset; drives silent defaults. |
| 011 | Single status field | Conflates "done" with "worked"; cannot represent completed-but-unsuccessful work. |
| 012 | Postgres RLS from day one | Inconsistent with every FSM service today and with Prisma connection pooling through pgbouncer; kept as hardening option. |
| 013 | Blockchain / external timestamping | Disproportionate for the MVP; hash chains + immutability triggers + backups give tamper evidence. External timestamping of daily chain heads is a possible later addition. |
| 014 | Use FSM `JobTemplate` as the inspection template | Templates are edited in place (history rewritten); no measurements or acceptance criteria. |
| 015 | Allow writes (setpoint changes, resets) | Turns HVACtor into a control system with safety and liability implications; out of scope. |
| 016 | External vector database | Another store; pgvector in the same Postgres is sufficient when needed. |
| 017 | Model telemetry in Prisma and accept drift | `migrate dev` would try to drop partitions and indexes; drift detection noise. |
| 018 | Copy platform content into every tenant | Duplication and update fan-out; platform updates would need per-tenant migrations. |
| 019 | Keep one service (ADR-001) | The product owner chose microservices. Ownership enforcement keeps the cost of a later schema split low. |
| 019 | Per-service schemas now | Phase 1's cross-domain foreign keys and triggers would have to be rewritten before any service has run against real data. Deferred until the boundaries are proven. |
| 021 | Auth0 (shared with the FSM) | A second identity provider next to Supabase, which already hosts the database. FSM users can be federated later. |
| 022 | NestJS 12 | ESM-only. It would require converting the whole workspace and the Prisma client at the same time as initiating the software. |
| 023 | Browser calls the gateway directly | Puts access tokens in client JavaScript and needs a wide CORS policy. |
| 024 | Evaluate DRAFT rules and raise flagged anomalies | Flags get ignored; unreviewed content would drive alerts and recommendations. |
