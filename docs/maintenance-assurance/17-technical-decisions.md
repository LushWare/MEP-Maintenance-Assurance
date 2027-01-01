# 17. Technical decisions (ADRs)

Format: decision, context, consequences. Status **Accepted** = decided for Phase 1/MVP; **Provisional** = recommended, needs confirmation by the named owner.

| # | Decision | Status |
|---|---|---|
| ADR-001 | One new NestJS `assurance-service` (port 3010, `/api/assurance/`) with internal modules, not several microservices | Superseded by ADR-019 |
| ADR-002 | Build Phase 1 as portable `@tscrm/*` packages in this repo; move into the FSM monorepo in Phase 2 week 1–3 | Superseded by ADR-020 |
| ADR-003 | Own `assurance` schema in the same Postgres; asset = 1:1 profile of `crm.equipment`; soft refs to other schemas | Accepted |
| ADR-004 | Telemetry on native declarative partitioning (monthly), not TimescaleDB | Accepted |
| ADR-005 | Gateway → cloud via HTTPS batch upload with per-gateway credential; mTLS later; MQTT optional with the same envelope | Accepted (mTLS Provisional); amended by ADR-025 |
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
| ADR-025 | MQTT uplink next to HTTPS: same batch envelope, Mosquitto 2.1 over TLS only, topics `hvactor/v1/{company}/{serial}/{channel}`, one credential per gateway for both transports | Accepted (mTLS Provisional) |
| ADR-026 | Broker accounts and ACLs through Mosquitto's dynamic-security plugin, managed by telemetry-service with a least-privilege provisioning account | Accepted |
| ADR-027 | MQTT delivery: QoS 1, persistent ingestion session, PUBACK after the database commit, application ack to the gateway, gateway keeps custody until that ack, poison messages given up after 5 attempts | Accepted |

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

### ADR-025: MQTT uplink next to HTTPS (amends ADR-005)

**Context.** Phase 2 Milestone 1 (2026-12-28) brings the MQTT option of ADR-005 forward: the product owner chose MQTT as the IoT foundation for the gateway uplink. Doc 14 already set the requirements (TLS 1.2+ on 8883, a credential per gateway hashed at rest, ACLs limiting each gateway to its own topics, no anonymous access, QoS 1, `batchId` idempotency, the same `hvactor.telemetry.batch/v1` validated before writing). **Decision.** Eclipse Mosquitto 2.1 (pinned `eclipse-mosquitto:2.1.4-alpine`) with a TLS-only listener; MQTT 5 (3.1.1 clients accepted). Topics `hvactor/v1/{companyId}/{gatewaySerial}/{telemetry|status|ack|config}`; the `v1` level is added to doc 14's pattern so the topic layout can be versioned. The batch payload is unchanged and transport-independent; two new contracts are added: `hvactor.gateway.status/v1` (retained status, also the will) and `hvactor.telemetry.ack/v1` (application acknowledgement). HTTPS stays fully supported and unchanged; a gateway uses one credential for both transports (the HTTPS `Authorization: Gateway` value is the MQTT password). Telemetry-service runs HTTPS-only when `MQTT_URL` is unset. **Consequences.** A broker must be operated, monitored and backed up (persistence volume). Cloud Run cannot host a long-lived TCP listener, so production needs a broker on a VM/GKE or a managed MQTT service, and a telemetry-service replica that keeps its subscriber connection (min instances ≥ 1). Payload ceiling 5 MB on both transports. **Provisional:** client-certificate authentication (mTLS), which needs a device PKI.

### ADR-026: Broker accounts through dynamic security

**Context.** Gateway credentials are stored only as SHA-256 hashes (ADR-005), so the broker cannot check them against the database without a custom auth plugin, and Mosquitto's static password and ACL files need a reload on every change. **Decision.** Mosquitto's dynamic-security plugin holds broker accounts (PBKDF2-SHA512) and roles. Enabling MQTT for a gateway issues a new credential (the plaintext is needed once), creates the account (username = client id = serial, so a stolen credential cannot be used under another client id) and a per-gateway role: publish `…/telemetry` and `…/status`, subscribe `…/ack` and `…/config`; everything else is denied by the default ACL. telemetry-service does this with `svc-telemetry-provisioner` (role `hvactor-provisioner`: only `$CONTROL/dynamic-security/v1`). Ingestion uses `svc-telemetry-ingest` (subscribe to all gateways' telemetry and status, publish acks). `gateway_mqtt_accounts` records what was provisioned; `pnpm mqtt:setup` creates the two service accounts and removes the plugin's default `client` role, which grants `#`. **Consequences.** Disabling a gateway takes effect immediately (the broker disconnects it); ingestion also refuses messages from a gateway whose account is not ACTIVE, even if the broker could not be updated. The dynamic-security plugin cannot restrict which roles the provisioning account assigns, so whoever holds that password can administer every broker account: it belongs only to telemetry-service, in the secret store. If the broker's dynamic-security file is lost, gateways need MQTT enabled again (new credential).

### ADR-027: MQTT delivery semantics

**Decision.** QoS 1 everywhere. The ingestion client uses a persistent session (`clean=false`, session expiry 24 h, stable client id per replica) and an ordinary subscription to `hvactor/v1/+/+/telemetry` and `…/status`, so the broker queues messages while ingestion restarts (measured: 43 of 43 batches published during a telemetry-service restart were stored, no resends). MQTT 5 shared subscriptions (`$share/<group>/…`, to spread load over replicas) are available with `MQTT_SHARE_GROUP` but are off by default: Mosquitto 2.1.4 does not queue messages for a share group while none of its members is connected (in a broker-restart test only 14 of 21 PUBACKed messages reached the shared subscriber, 21 of 21 reached a plain persistent subscriber), so with shared subscriptions a gateway resend is the only thing that saves those messages. The inbound PUBACK is sent only after the handler finished, i.e. after the database commit (mqtt.js `handleMessage` callback), so a crash leads to redelivery, which `batchId` idempotency absorbs. Database outages are retried with back-off without acknowledging (back-pressure). A message failing for any other reason is retried 5 times, then recorded as `PROCESSING_FAILED`, acknowledged and skipped, so one poison message cannot block the queue. Ingestion answers every telemetry message on the gateway's ack topic. The PUBACK a gateway receives only means the broker has the message, so the gateway keeps each batch until the application ack arrives and resends it after a timeout under the same `batchId` (the simulator implements this; it is the requirement for the real gateway agent). Messages refused as a whole are stored in `telemetry_message_rejections` (append-only; payload hash and size, not the payload); only authenticated broker clients can produce them. **Consequences.** End-to-end at-least-once with exactly-once storage per batch. Rejection records are at-least-once too: a redelivered refused message can be recorded twice. Messages are processed one at a time; a single ingestion replica is the Milestone 1 configuration. Running several replicas needs a share group (and therefore depends on gateway resends) or a partitioned subscription per replica; this is decided when load requires it.

### ADR-024: Unapproved rules are simulation-only

**Context.** Platform rules are DRAFT (no engineering approval exists). Phase 1 allowed evaluating them "in simulation". **Decision.** A rule raises anomalies, alerts and events only if a tenant HVAC engineer has *adopted* it (a tenant copy, IN_REVIEW) and a *different* engineer has approved that version (`approvals` row, `effective_from`). Every other rule is evaluated only when `ALLOW_DRAFT_SIMULATION=true` (refused in production). Its results are written to `rule_evaluations` with `simulation = true` and to the rule state, and nothing else. **Consequences.** A pilot cannot produce actionable alarms from unreviewed content, even by misconfiguration.

### ADR-028: Engineering knowledge belongs to asset-service

**Context.** Doc 05 gave the knowledge tables to monitoring-service, which never used them. Knowledge is validated against equipment types, components and parameters, and cites engineering references, all of which asset-service owns. **Decision.** `knowledge_items`, `knowledge_item_sources`, `knowledge_links`, `engineering_document_versions` (and the unused `failure_*` tables) are owned by asset-service; no new service. **Consequences.** Vocabulary checks and citations stay inside one transaction. Other services read knowledge through the asset API or, later, through `EngineeringKnowledgeApproved` events.

### ADR-029: Failure knowledge as knowledge items plus typed links

**Context.** The Phase 1 `failure_modes`, `failure_symptoms`, `failure_mode_symptoms` and `corrective_actions` tables have no version, source or approval columns, so failure knowledge in them could not be governed. **Decision.** A failure mode is a FAILURE-category knowledge item. Causes, symptoms, detection, the requirements that address it and the procedures that perform them are typed `knowledge_links` asserted by approved items. The link vocabulary is fixed (12 node types, 12 relations) and checked against templates and content. **Consequences.** One governance path for all knowledge, and the relationship graph can be walked for context and gaps. The old tables stay (additive-only migrations) but nothing writes to them; dropping them is a later clean-up.

### ADR-030: Documents as content-addressed file versions with in-process text extraction

**Context.** Knowledge must cite the exact document it rests on, and the brief asks for document upload and search. **Decision.** Every upload is an immutable `engineering_document_versions` row with SHA-256, stored content-addressed by the shared `FileStore` (also used for inspection evidence), and re-hashed on every read. Text is extracted at upload: `unpdf` for PDF (page markers), a small built-in ZIP/XML reader for DOCX and XLSX, typed text for images and scans. Extraction never blocks an upload. **Consequences.** Citations can pin a file version, and an approved file can never change underneath the knowledge. Files are on local disk (like evidence) until object storage is chosen. There is no malware scanning or OCR yet (`scan_status = NOT_SCANNED`); both are required before files are accepted from outside the engineering team.

### ADR-031: Full-text retrieval now, embeddings with AI assistance later

**Context.** ADR-016 deferred semantic retrieval until an embedding model is chosen. Milestone 1 needs search. **Decision.** Structured filters and exact keys first, then Postgres full-text search (`english`, GIN indexes) over items and extracted document text, with snippets and page hints. Results are APPROVED-only unless drafts are asked for, and the response states when nothing approved matches. pgvector embeddings (the optional `knowledge_chunks`) and AI-written answers come with Milestone 5, after a provider decision. **Consequences.** Search is deterministic, explainable and free of external calls. It misses synonyms and paraphrases that embeddings would catch; exact keys and the relationship context cover the engineering lookups that matter most.

### ADR-032: Asset events as an append-only, voidable log in asset-service

**Context.** Event-based rules need faults, shutdowns, replacements and commissioning, and the brief forbids overwriting evidence. **Decision.** `asset_events` is owned by asset-service, next to the asset and its components. Rows are never updated or deleted, apart from a single void with a reason, and triggers and CHECKs enforce this. Recording or voiding emits `AssetEventRecorded`, and monitoring re-evaluates on it. A rule counts the valid events after the requirement's last ASSURED completion. **Consequences.** Mistakes stay visible, with who voided them and why. Event-based anomalies raise and clear within seconds. Telemetry-derived events (`source = TELEMETRY`) can be added later without a schema change.

### ADR-033: Usage computed in telemetry-service SQL, as a lower bound under gaps

**Context.** Runtime and start counts were placeholders (`runtimeHoursSince: null`). Moving months of samples to monitoring for each evaluation would not scale. **Decision.** telemetry-service computes runtime, starts and missing time in one window-function query over the mapped run-status readings. The earlier reading holds for at most the data point's staleness setting. `usageFromSamples` in assurance-core is the reference, and the live check compares the two. An incomplete count is a lower bound: comparisons that a larger true value could not overturn are decided, and the rest are NOT_EVALUABLE. **Consequences.** Telemetry gaps cannot silently postpone due maintenance, and they never make a maintenance item look not due when it is. Long periods on many assets will need a daily usage rollup.

### ADR-034: Context-aware priority that criticality can only raise

**Context.** The brief asks for priority that reflects the asset's and the area's importance. A low criticality must not hide a critical finding. **Decision.** Severity gives the base. The higher of the asset's and the served areas' assessed criticality raises it: HIGH raises it one level, up to HIGH, and CRITICAL raises it one level, up to EMERGENCY. LOW, MEDIUM and unassessed keep the base. The reasons are recorded. **Consequences.** It is explainable and conservative. The supervisor can still change the priority. Occupancy is recorded in the context, but it does not change the priority yet.

### ADR-035: A frozen, hashed recommendation basis assembled from records

**Context.** Approved rules must produce *traceable* requirements, and AI must not invent engineering content. **Decision.** When a recommendation is proposed, assurance-service assembles its basis from records: trigger, requirement, procedure output for the asset's configuration, cited sources with their status, the tenant's approved knowledge, priority reasons, and gaps. It stores the basis with its SHA-256, and a trigger refuses later changes. Reads re-verify the hash. **Consequences.** Anyone can see why the work was proposed and what is still unapproved, as it stood at that moment. Later approvals do not rewrite history; a new anomaly produces a new basis.

### ADR-036: Tenant procedure versions on the existing schema; approval publishes

**Context.** Milestone 3 needs procedures that engineers can build and approve. Procedures already had a schema, version rows, approved-is-immutable triggers and an issue path, but no way to become APPROVED. **Decision.** Tenant procedures are rows in the same `maintenance_procedures` tables, keyed like the platform ones. A version moves DRAFT → IN_REVIEW → APPROVED, and approval by a second engineer is the publication: it supersedes the previous published version, and a partial unique index allows one published version per procedure. Platform versions are adopted, never edited. Work uses the published tenant version, then a tenant version under review (simulation), then the platform version, and never a tenant draft. **Consequences.** There is no new service, format or issue path, and readiness and inspections work unchanged with tenant content. There is no separate publish step: what a reviewer approves is what technicians get.

### ADR-037: Four eyes over every editor, a frozen review and approved sources

**Context.** A procedure is safety-critical engineering content, and the brief says only approved knowledge is authoritative. **Decision.** Every editor of a version is recorded. The approver must differ from the author, the editors and the submitter (CHECK and API). A version under review cannot change (trigger), and the approval stores the document's SHA-256. Submission requires clearing the `illustrative` flag, at least one source and a change note. Approval requires every cited source to be an APPROVED document in the catalogue, and re-runs the checks. **Consequences.** Approval binds to exactly what was reviewed, and adapting an illustrative example becomes a deliberate, attributable step. Teams need at least two HVAC engineers, and the cited documents must go through the document workflow first.

### ADR-038: Save drafts as they are; one shared checker

**Context.** A procedure is a large nested document, and building it step by step passes through states that fail validation. **Decision.** Drafts are saved even when they fail the checks, and the issues are returned. Only submission requires a clean check. The checks are a pure function (`checkProcedure`) in assurance-core, run against the templates and the catalogue, and asserted over the platform procedures. Preview and compare need a schema-valid document. **Consequences.** Engineers can save their work at any point, and the same rules apply to platform content and tenant versions. The contracts content test keeps its own copy of these checks, which must be kept in step.

### ADR-039: Answer conditions on earlier choice steps, evaluated everywhere from the answers

**Context.** Milestone 4 needs forms that follow what the technician finds, not only the asset's configuration. A form engine with arbitrary expressions would make procedures hard to review and the engine hard to trust. **Decision.** A step or section may carry `showWhen: {stepKey, in}` on an earlier SELECTION or MULTI_SELECT step, and nothing more expressive. One pure function (`formActivity`) decides which steps apply from the current answers. The inspection service uses it to refuse input to steps that do not apply, the engine uses it for required steps, evidence and measurement criteria, and the browser uses a copy of it to show the form offline. A step that does not apply is not required, and its measurement criteria are NOT_APPLICABLE. **Consequences.** Reviewers can read every condition, and the builder checks them like any other reference. An answer change never deletes evidence (responses are append-only). Complex logic (AND/OR of several answers, numeric thresholds on answers) is not possible, by design: numeric limits stay in approved limit sets.

### ADR-040: Offline capture through a device outbox and an append-only sync batch

**Context.** Plant rooms often have no signal, and a technician's input must not be lost or silently changed. Client mutation ids already made each write idempotent. **Decision.** All input on the inspection form goes to a device outbox (IndexedDB) first and is sent when there is a connection, so there is one path online and offline. The server applies a batch in capture order through the same checks as online input, each item in its own savepoint. It keeps the device time of capture, refuses capture times before the inspection started or in the future, and stores every item's result in an append-only `inspection_sync_batches` row. An `OFFLINE_SYNC` event goes into the record history. Conflicts are resolved by capture time: an offline value older than the current one is not applied, and is kept in the batch. **Consequences.** Nothing captured in the field disappears without trace, and a reviewer can see what arrived offline and when it was captured. Starting, telemetry capture, sign-off and submission stay online. There is no merge UI. Without a service worker, the page must already be open when coverage is lost.

### ADR-041: Field types checked by one pure function; scan matched to the asset

**Context.** The brief asks for date/time, multi-select, file and QR fields. Validation spread over the web, the DTOs and the service would drift. **Decision.** New step types MULTI_SELECT, DATE (date or date-time with offset), SCAN and FILE. `checkAnswer` in assurance-core normalises and checks every value answer. A SCAN step can require the code to identify the asset: its tag, its id, or a link carrying either. A FILE step is completed only once a DOCUMENT is attached. Codes are read with the browser's own BarcodeDetector where available, and typed otherwise. **Consequences.** Online and synced input are checked identically. A wrong-unit scan is refused at the point of work. No scanning library was added, and browsers without BarcodeDetector need the code typed.

### ADR-042: Clarification is a question on the record, not a status

**Context.** Doc 21 found no way to ask the technician something without returning the work, which reopens the inspection and resets the outcome. **Decision.** A clarification request is its own row (`clarification_requests`) on the submitted inspection, asked by a reviewer who did not perform the work and answered once by someone who did. Neither the question nor the answer can change (trigger), and both go into the hash-chained history. Open questions block VERIFY and the engineering review; REJECT and RETURN stay available. No new verification status was added. **Consequences.** A reviewer can resolve a doubt in minutes without unpicking the inspection, and the exchange is part of the evidence. An answer is text: further evidence still means returning the work.

### ADR-043: The verification report is canonical JSON, issued as an immutable file; print for PDF

**Context.** The report must be one document an auditor can trust, and the phase forbids new services. The Phase 1 table `assurance_reports` (content-addressed file, SHA-256) had not been used. **Decision.** The report is built from the stored records as `hvactor.assurance.verification-report/v1` JSON and re-hashes every evidence file while it is built. Issuing stores the canonical bytes in the content-addressed file store, records them in `assurance_reports` (new scope `RECORD`, append-only), and writes `REPORT_ISSUED` with the hash into the record history. Reads re-hash the file. The web page is a printable layout, and the browser makes the PDF. **Consequences.** No PDF library, no headless browser and no new table. The JSON is the authoritative form, and its hash can be checked by anyone with `canonicalJson`. A printed PDF is a convenience copy, not hashed.

### ADR-044: Knowledge answers are quoted by default; a model is optional and checked

**Context.** ADR-016 and ADR-031 deferred AI-assisted answers until a provider decision. The brief allows AI assistance but forbids invented thresholds, and only approved knowledge is authoritative. **Decision.** The assistant answers only from passages of approved items and approved document versions that are relevant to the question, and every statement cites its passages. The default answer quotes sentences verbatim (no model, no external call). A model (Anthropic, `claude-opus-5-6` by default, through the official SDK) is used only when `KNOWLEDGE_ANSWER_PROVIDER=anthropic`. Whatever it writes passes `checkGrounding`: every statement cites offered passages, and every number appears in a passage it cites. Otherwise the quoted answer is returned with the reason. Every question and answer is logged append-only with its passages. Server-side model fallbacks are not used: the quoted answer is the fallback. **Consequences.** Without a model, answers are deterministic, cheap and verifiable, but terse. With one, answers read better, and a value that the approved knowledge does not contain cannot reach the user. The check cannot judge meaning, so the citations stay visible. Embeddings are still deferred.

### ADR-045: Scenarios run through the API in a local tenant with labelled test values

**Context.** The brief asks for end-to-end demonstrations, which need approved limits, settings and OEM values, but the platform content must stay DRAFT with no numbers (ADR-010). **Decision.** `pnpm scenarios` drives the five scenarios through the gateway as the six local users. It refuses to run against anything but localhost. Each value a workflow needs is proposed by one engineer and approved by another through the normal API, from `scripts/scenarios/fixtures.mjs`. Every value is labelled "SCENARIO TEST VALUE: local test data, not engineering guidance" and cites the local document `SCENARIO.TEST.SOURCE`. The database is used only to check what the API must refuse. **Consequences.** The scenarios exercise the same approval, readiness and verification paths as real work, and nothing in `content/` gains a number. Each run leaves append-only records in the local tenant, which only a database reset removes.

### ADR-046: Phase 4 detection lives in the existing services, not a new one

**Context.** The Phase 4 brief describes an anomaly detection engine, an alert centre, a recommendation engine and an FSM integration. The rule engine, anomaly state machine, alerts and recommendations already exist in monitoring-service and assurance-service (Phases 1 to 3). **Decision.** Detection logic is added as pure functions in `assurance-core` (`detection.ts`: classification, readiness, sensor health), and persistence stays in monitoring-service, which already owns anomalies and alerts. Telemetry-service only reports per-point health inputs through a new internal endpoint. No service was added. **Consequences.** One evaluation loop and one anomaly table. The detection functions are tested without a database. Monitoring-service still reads telemetry only through the internal API, and keeps evaluating when the FSM is down.

### ADR-047: Sensor and communication faults are anomalies without a rule

**Context.** A missing or bad reading used to make a rule NOT_EVALUABLE and nothing else, so an outage was invisible, and a frozen sensor could look like a fault in the equipment. **Decision.** `assessSensorHealth` classifies each mapped point from its own data (last reading, quality counts and flags in the stale window, gateway status, calibration date): COMMUNICATION_LOST, NO_DATA, STALE, SENSOR_FAULT, DATA_QUALITY, CALIBRATION_OVERDUE or OK. Findings become anomalies with detection method `SENSOR_HEALTH`, an instrumentation category (`SENSOR_FAULT`, `COMMUNICATION_FAULT`, `DATA_QUALITY`) and no rule. A database CHECK enforces that a rule is absent exactly for these, and that only these use the instrumentation categories. A gateway outage is one anomaly per gateway, not one per point. They never produce a recommendation. Missing data still never clears an equipment anomaly. **Consequences.** The condition view separates "the equipment is abnormal" from "we cannot see the equipment"; an instrumentation issue makes the condition UNKNOWN, not FAULT. The stale window and calibration interval are the per-point configured values; nothing new is assumed.

### ADR-048: Classification is derived from the rule, and an explicit classification wins

**Context.** The brief asks every anomaly to carry a category and a detection method. Adding both to every rule by hand would be repetitive, and guessing would be wrong where parameters disagree. **Decision.** `classifyRule` derives the method from the rule type and the structure of its condition (trend, several parameters, one parameter against limits), and the category from the quantity of the parameters the condition tests. If those disagree, the category is UNKNOWN_CONDITION and the basis says to set `classification.category` on the rule. A rule may state `classification` explicitly, and that is used as is. The basis is stored on the anomaly. Anomalies raised before Phase 4 are backfilled from the rule type with a basis that says so. **Consequences.** Every anomaly has a category without content changes, and the basis explains it. An ambiguous rule is visible as UNKNOWN_CONDITION rather than mislabelled.

### ADR-049: Severity escalates within a rule, and never decreases on an open anomaly

**Context.** The brief asks for warning and critical levels on the same parameter. Separate rules for each level would raise two anomalies for one condition. **Decision.** A rule may list `escalation` steps, each a condition (usually against a critical limit level) and a higher severity. While the main condition is TRIGGERED, `evaluateSeverity` takes the highest step that is TRUE. A step that cannot be evaluated is reported, not assumed. The anomaly and its open alerts move up and a `SEVERITY_ESCALATED` event is written. A trigger refuses a lower severity on an anomaly: de-escalation means clearing and raising again. **Consequences.** One anomaly per condition, with a history of how bad it got. The limits still come from approved limit sets; an escalation with no approved critical limit simply never fires (shown as a non-blocking readiness gap).

### ADR-050: Anomalies keep a hash-chained event history, and are otherwise frozen

**Context.** Phase 4 adds detection counts, last-observed values and escalation to anomalies, which makes the row mutable in new ways. An auditor must be able to see what was detected and when. **Decision.** `anomaly_events` is an append-only, hash-chained history per anomaly (DETECTED, SEVERITY_ESCALATED, DATA_UNAVAILABLE, DATA_RESTORED, ACKNOWLEDGED, CLEARED), written in the same transaction as the change. A trigger on `anomalies` refuses deletes and allows only the state columns to change; identity, classification and the rule version are fixed at detection. The asset's latest operating mode and state go into `asset_condition_states`, one row per asset. **Consequences.** The anomaly detail page can show the history and whether the chain is intact. Correcting a misclassified anomaly means clearing it and fixing the rule, not editing the row.

### ADR-051: Baselines are calculated from the asset's telemetry and approved by a second engineer

**Context.** The brief asks for detection against normal behaviour (commissioning, post-maintenance, historical). A baseline encodes a judgement that a period was normal, which is engineering content like a limit set. **Decision.** `equipment_baselines` stores, per asset, parameter and optional operating mode, the statistics of one period (mean, sample standard deviation, min, max, p05, p50, p95), the data quality behind them and a written rationale. The calculation is a pure function over GOOD numeric readings only, optionally only while running, and counts everything it excluded. A baseline is stored IN_REVIEW and has no effect until a different HVAC engineer approves it through the shared `approvals` table. Approval supersedes the previous one; a trigger makes the record append-only apart from its decision. Rules read only APPROVED baselines, preferring the current operating mode. **Consequences.** Deviation-from-normal detection exists without any built-in statistic or default. An unrepresentative period is a reviewer's call, helped by the recorded data quality. A period is limited to 31 days and fewer than 200 000 readings per calculation, so nothing is left out silently.

### ADR-052: Trend, change and deviation compare with approved values, never built-in ones

**Context.** Statistical detection invites hard-coded numbers ("three sigma", "10 % rise", a smoothing factor). **Decision.** The new conditions (`change`, `deviation`) and the EWMA aggregation take every number from the rule: the window, minimum samples and EWMA span are part of the approved rule; the size that matters is the right operand, an approved setting or limit level (or a constant with a rationale). Change uses a least-squares fit, not two raw readings. Division by a zero start, mean or standard deviation makes the result UNKNOWN. **Consequences.** ADR-010 holds for statistical rules too. A rule that needs a deviation size cannot run until an engineer approves one, which readiness shows.

### ADR-053: Confidence is a level capped by facts about the evidence, not a probability

**Context.** The brief asks for a confidence on each anomaly. A numeric score would need weights nobody approved. **Decision.** `assessConfidence` returns HIGH, MEDIUM or LOW with the factors. An open instrumentation finding on a parameter the rule reads caps it at LOW; UNCERTAIN readings, a BASELINE or STATISTICAL method, or a starting or stopping unit cap it at MEDIUM. It is reassessed while open, with a CONFIDENCE_CHANGED history entry. It never suppresses an anomaly or lowers its severity. **Consequences.** Reviewers see why to doubt an anomaly, for example to check the sensor first. The rules are few and explainable; new factors need a decision, not a weight.

### ADR-054: A person may dismiss an anomaly only by reviewing it as a false positive

**Context.** Users need to say that an anomaly was wrong, but anomalies are evidence and are otherwise frozen (ADR-050). **Decision.** `POST /anomalies/:id/review` records CONFIRMED, INCONCLUSIVE or FALSE_POSITIVE, by an HVAC engineer or supervisor, with notes except for CONFIRMED. FALSE_POSITIVE on an open anomaly sets DISMISSED (cleared by USER), resolves its alerts and publishes `AnomalyCleared`. The review is in the hash-chained history. A closed anomaly cannot change status, and a dismissed one cannot be reviewed again. **Consequences.** Dismissal has a named person and a reason, and the false-positive count per rule becomes the evidence for revising the rule. Dismissing does not change the rule, so the same condition will raise again if it returns.

### ADR-055: Recurrence links occurrences of the same rule on the same asset

**Context.** Post-maintenance monitoring (Milestone 6) needs to see a fault return. **Decision.** A new anomaly with the dedupe key of an earlier one records `previous_occurrence_id` and `occurrence` = previous + 1, enforced by a CHECK and a foreign key, and carried in the event. No time window is applied: when a recurrence matters is a later, approved setting. **Consequences.** The history of a fault on a unit is one link away, at no extra table. Anomalies of different rules are still separate; grouping is the alert centre's job.

### ADR-056: Rules can be replayed against history before approval, within stated limits

**Context.** An engineer approving a rule needs to know how it would have behaved on real data. **Decision.** `replayRule` evaluates a rule version at fixed steps over stored telemetry with the live engine, mode logic and persistence, and reports outcomes, episodes and NOT_EVALUABLE reasons. It writes nothing. It is limited to 5 000 steps and 90 days of telemetry, assumes no maintenance periods, uses the values approved now, and refuses rules based on maintenance, runtime, cycle or event history. Derived parameters are computed by pairing operand readings within `MONITORING_DERIVATION_ALIGNMENT_SECONDS`, a platform data-handling setting like the run-status age, not an engineering value. **Consequences.** Rule approval can rest on observed behaviour, and the limits of that evidence are stated in every result. History-dependent rules still need judgement.

### ADR-057: An alert is a separate record, one per anomaly; repeats are notifications

**Context.** The brief separates anomalies (conditions) from alerts (requests for attention) and asks for no duplicate alerts, while one anomaly may notify many times. Phase 1 had one minimal alert per anomaly. **Decision.** The existing `alerts` table is extended, with one alert per anomaly (unique index). Reminders, escalations, assignments and recovery notices are rows in an append-only `alert_notifications` table, including suppressed ones and why. Alert status holds only what moves forward (OPEN, ACKNOWLEDGED, RESOLVED, CLOSED). Assignment and escalation are attributes, and the lifecycle stage the brief lists (New … Closed) is derived from them. Alert history is append-only and hash-chained, like the anomaly history. **Consequences.** No duplicate alert can exist for one condition, and every notification is auditable. An alert can be assigned and escalated at once without a combined status. Escalation level and severity are kept apart.

### ADR-058: An alert resolves only when its anomaly closes

**Context.** If people could resolve or close alerts freely, an active condition could disappear from view while the equipment is still abnormal, and a cleared condition could look like a maintenance success. **Decision.** An alert resolves when its anomaly closes, with a resolution saying how: condition cleared, instrumentation restored, dismissed as a false positive, or resolved by verified maintenance. Only the last is a maintenance outcome, and the wording says so. `POST /alerts/:id/resolve` is refused while the condition is detected. The way for a person to end an open condition is the anomaly review (ADR-054). Closing is a separate step after resolution, with a note. **Consequences.** The alert list never hides a detected condition, and "resolved" never claims more than happened. A user who believes an alert is wrong must say so on the evidence, as a reviewed false positive.

### ADR-059: Notification timing is a versioned tenant policy with no defaults

**Context.** The brief asks for configurable notification intervals, duplicate suppression and escalation rules. Any built-in interval would be an invented value. **Decision.** `alert_policies` stores append-only versions of a per-severity document: who is told, reminder interval, repeat window, and up to five escalation steps. A facility manager or supervisor sets it with a change note. Absent values switch the action off. A severity not listed notifies alert handlers once. A scheduler applies due reminders and steps from times stored on each alert. Automatic escalation stops on acknowledgement, and after downtime only the highest overdue step is applied. **Consequences.** Nothing repeats or escalates until a tenant decides how. The policy history shows who changed what and why. The scheduler's one-minute resolution bounds the shortest policy time.

### ADR-060: Assignees come from a directory of people who used the alert centre

**Context.** Assignment needs a list of people, but users and roles live in Supabase Auth, and the services do not hold its admin key. **Decision.** Monitoring-service keeps `alert_responders`: user id, email and roles copied from the verified token whenever a user works in the alert centre. A person can be assigned only if they are in it with a technician, supervisor or engineer role. Role queues need no directory. **Consequences.** No service needs the Supabase service-role key, and assignment never names an unknown user. A person who has never opened the alert centre cannot be assigned yet, and role changes show at their next visit. A proper user directory belongs to a later identity integration.

### ADR-061: Notifications are delivered in the application; events allow other channels later

**Context.** The brief asks for real-time and recovery notifications. The product has no email, SMS or push service, and adding one is a provider decision. **Decision.** Notifications are recorded and shown in the application ("Notifications for you", the alert detail). Six outbox events (`ConditionAlertCreated`, `…Acknowledged`, `…Assigned`, `…Escalated`, `…Resolved`, `…Closed`) are published with no subscriber yet. **Consequences.** The alert centre works without an external provider, and a delivery service can later subscribe to the events without changing it. Until then, people must look at the application to be told.

### ADR-062: Five-level maintenance priority; NORMAL renamed MEDIUM in place

**Context.** The brief asks for Routine, Low, Medium, High and Emergency. The existing `Priority` enum had LOW, NORMAL, HIGH and EMERGENCY and was used only by recommendations. **Decision.** Rename NORMAL to MEDIUM (`ALTER TYPE … RENAME VALUE`), add ROUTINE before LOW, and keep the meaning of existing rows. **Consequences.** No data is rewritten. `MaintenanceRecommended.v1` changes its priority values; no subscriber existed before Milestone 4.

### ADR-063: The recommendation policy holds organisational choices; the engine falls back to stated defaults

**Context.** The brief asks for configurable outcomes and priorities, and forbids invented engineering thresholds. **Decision.** A versioned, append-only tenant policy (`recommendation_policies`) holds only these choices: outcome per severity, the low-confidence outcome, escalation, recurrence, instrumentation, the priority adjustments, timeframes and automatic approval. It holds no number that judges equipment. The defaults are documented and conservative, and the timeframes have none. **Consequences.** A tenant that sets nothing gets a reviewable, explained behaviour with no due dates invented. Every recommendation records the policy version it was proposed under.

### ADR-064: Sensor and communication faults follow an instrumentation path

**Context.** A sensor fault says nothing about the equipment. Before Milestone 4 such anomalies produced no recommendation. **Decision.** They produce MANUAL_INSPECTION on the INSTRUMENTATION path: "check the instrument". This path never names an equipment requirement and is never matched to equipment procedures. It expires when usable data returns. **Consequences.** Instrument problems reach people as work without being mistaken for equipment maintenance. Tenants can switch the path off (`instrumentation: NONE`).

### ADR-065: Procedures are matched and offered; only the rule's requirements are attached automatically

**Context.** The brief asks for procedure matching, and wrong automatic matches would send the wrong work. **Decision.** `matchRequirements` ranks candidates by stated reasons (rule outcome, rule trigger, corrective action, component, parameter, inspection activity). Only the requirements the approved rule names are attached. A person links any other one, once, before the decision. **Consequences.** Matching helps the decider without changing what was approved.

### ADR-066: Automatic approval only for a critical escalation on a fully approved basis

**Context.** The brief allows configurable automatic work-order creation for critical conditions, and forbids unapproved decisions. **Decision.** A tenant may list CRITICAL_ESCALATION in `autoApprove`. It applies only to RULE recommendations whose basis has no gaps: rule, requirement, procedure and sources all approved, and no unapproved interpretation. The actor is `system:recommendation-policy`. **Consequences.** While content is DRAFT nothing is approved automatically. Everything else waits for a person.

### ADR-067: Redundancy is declared by people and only lowers priority when the tenant opts in

**Context.** A condition on redundant, non-critical equipment may deserve a lesser response, but assuming a standby can take over is a safety risk. **Decision.** Redundancy is DUTY/STANDBY membership of the same system for assets of the same equipment type. A partner is counted only when it is shown to be available: ACTIVE, evaluated, in a known non-maintenance state, and without open condition or instrumentation anomalies. It lowers priority one level only with `redundancyLowersPriority`, and never for CRITICAL conditions, HIGH or CRITICAL equipment, EMERGENCY, or below LOW. **Consequences.** The default never lowers a priority. The reasons always state the standby's state.

### ADR-068: AI-assisted recommendations are an engineer's decision and never the author's

**Context.** The brief forbids safety-critical decisions on unapproved AI assumptions. **Decision.** A recommendation written from a stored knowledge answer is AI_ASSISTED. The database requires the HVAC_ENGINEER approver, the basis records the answer and reports it as a gap, and its author cannot decide it (the same holds for every manual recommendation). **Consequences.** AI output is evidence for an engineer, never an approval.

### ADR-069: The FSM job is the work order; assurance keeps a synced copy and its own request

**Context.** The brief forbids duplicating work orders or the work-order lifecycle (§12, §14), and the HVACtor FSM already assigns, schedules and executes jobs. **Decision.** Assurance-service creates or links an FSM job and stores only a link (`fsm_work_order_links`) with the FSM's own status values as last read, plus a request (`work_order_requests`) that tracks the asking, approval and creation, which the FSM has no notion of. The FSM status is a CHECK-constrained copy of the nine `JobStatus` values. **Consequences.** No assignment, scheduling or execution state lives here. The UI labels the status as the FSM's.

### ADR-070: Idempotency through a job tag, found by listing the equipment's jobs

**Context.** `POST /jobs` has no idempotency key, and the FSM's `search` does not cover tags. A lost response could otherwise create a second job on retry. **Decision.** Each request has a key `mar-wo-<uuid>`, stored before the first call and sent as the tag `mar:<key>`. Before every create, the adapter lists `GET /jobs?equipmentId=` and matches the tag on the client. The content is frozen on the first attempt and resent unchanged. **Consequences.** Retries after a timeout link the job instead of duplicating it. A narrow race remains between the list and the create; an idempotency key in job-service would remove it (an additive FSM change, outside this repository).

### ADR-071: The record's execution status is not derived from the FSM status

**Context.** The Phase 4 assessment planned to derive execution status from the FSM job. But an FSM job can be COMPLETED, INVOICED or PAID for commercial reasons while the assurance inspection is not submitted, and the brief requires work-order and inspection statuses to stay separate. **Decision.** The FSM status and the record's execution, verification and outcome statuses are kept and shown apart. A completed job only adds the record's statuses to the `WorkOrderStatusChanged` event. A cancelled job asks a person for a follow-up decision, and only then is a record with no completed work cancelled. **Consequences.** "Work completed in the FSM" never reads as "resolved". Resolution follows from verification, outcome and (Milestone 6) post-maintenance monitoring.

### ADR-072: Duplicate prevention by cover: one open job per condition

**Context.** Several anomalies or recommendations can describe the same condition, and the brief requires that a work order is not duplicated (§12.3). **Decision.** Before creating, `coveringWorkOrder` looks for an open, non-cancelled, not-completed job for the same recommendation, then for the same anomaly and requirement, then for the same asset and requirement. A covered request becomes LINKED with its reason, and the covering job's priority is raised (never lowered) if the new request is more urgent. A per-asset advisory lock and a wait-for-earlier-request rule stop two requests racing. **Consequences.** A second request for the same work joins the first job. Different requirements on the same asset still get their own jobs.

### ADR-073: Status is polled; an FSM push is only a hint

**Context.** The FSM has no webhook or status event. **Decision.** A scheduler reads each open link every 120 seconds, with backoff when the FSM is unreachable. `POST /v1/fsm/events` accepts a push authenticated with an FSM service token for the same company, and only triggers a read-back of the job. **Consequences.** Status lags by at most one poll interval, and a forged or stale push cannot set a status. When the FSM is down, the last known status stays visible with the error. Telemetry and detection never depend on the FSM.

### ADR-074: Workflows are tenant settings; automatic creation follows an approved recommendation only

**Context.** The brief asks for automatic, approval-based and manual creation (§12.2) without unapproved decisions. **Decision.** A versioned settings document chooses AUTOMATIC, APPROVAL or MANUAL by default and per outcome. Every workflow starts only from an APPROVED recommendation (a person, or ADR-066). APPROVAL is four-eyes, enforced in the database. ENGINEERING_REVIEW is always MANUAL, and CONTINUE_MONITORING never creates work. The FSM's address and secret stay in deployment configuration. **Consequences.** With the integration off (the default), nothing reaches the FSM.

### ADR-075: A local FSM sandbox as a contract test double

**Context.** The real FSM needs Auth0 and its own database and cannot run in this stack. Live checks need status changes, cancellations and faults. **Decision.** `apps/fsm-sandbox` implements only the endpoints the adapter uses, with the same DTO whitelist, status transitions and service token, plus `/__sandbox` controls for scenarios. It refuses production. **Consequences.** Creation, retry, idempotency, sync and follow-up can be exercised locally. The sandbox mirrors `origin/main` and must be updated if the FSM contract changes. Pointing the URL at job-service needs no code change.

### ADR-076: The observation window after maintenance is a four-eyes tenant policy with no default

**Context.** The brief asks for a configurable observation window and data-quality requirements (§15) and forbids invented engineering values. How long a condition needs to show recovery depends on the equipment and the condition. **Decision.** A versioned, append-only tenant policy (`post_maintenance_policies`) sets the window, the minimum evaluable evaluations and share, and a recurrence window, with overrides by equipment type. One HVAC engineer proposes it and another approves it, both enforced in the database. The code supplies no value. Without an approved policy, sessions wait. **Consequences.** Nothing is concluded until engineers have decided the window. A session's window is fixed from the policy version in force when observation started.

### ADR-077: Monitoring records observations; only a person resolves an anomaly by maintenance

**Context.** The brief forbids declaring maintenance successful from a normal reading and keeps work-order completion apart from maintenance success (§14.2, §15). **Decision.** A session concludes with an observation: APPARENTLY_RECOVERED, PERSISTS, RECURRING, INSUFFICIENT_DATA or NOT_OBSERVABLE. It never changes the anomaly. `resolve-by-maintenance` is a person's action (engineer or supervisor) and is allowed only for an open anomaly whose session observed apparent recovery and whose record was VERIFIED. **Consequences.** No status reads as success. RESOLVED_BY_MAINTENANCE always has a person, a note, the session and the verification behind it.

### ADR-078: A session per anomaly and record, started by the first of FSM completion and inspection submission

**Context.** The FSM may report a job completed before or after the technician submits the inspection, and one job can cover several anomalies (ADR-072). **Decision.** Whichever comes first starts one session per (anomaly, assurance record), under an advisory lock and a unique key. The later signal adds its history entry only. MAINTENANCE_DUE and EQUIPMENT_EVENT conditions conclude NOT_OBSERVABLE at once. **Consequences.** Covered anomalies are observed too, and no condition is observed twice for the same work.

### ADR-079: Evaluations are counted as they run, not read back from stored evaluations

**Context.** `rule_evaluations` keeps change points and hourly heartbeats, not every run, so it cannot give the number of evaluations in a window. The first live probe found an observation with zero evaluations although the rule had run three times. **Decision.** The evaluation service hands each run's rule outcomes to `recordEvaluation`, which adds them to the counts of each observing session on the asset (`tallyEvaluation`, under a row lock). NOT_EVALUABLE, NOT_APPLICABLE and a missing rule count as missing data, and simulations never count. **Consequences.** `minEvaluations` and `minEvaluableShare` mean what they say. Runs before a policy exists are not counted, so a late policy can lead to INSUFFICIENT_DATA but never to an unseen recovery.

### ADR-080: Recurrence after maintenance is recorded at detection; the rule state is not reset

**Context.** The brief asks to detect recurrence (§15.6), and Milestone 2 deferred a recurrence time window to an approved setting. **Decision.** When a new occurrence is raised, the same transaction looks for an earlier occurrence's session whose maintenance completed before. If there is one, it records a `maintenance_recurrences` row with the interval and `within_window` from the policy's recurrence window, writes history on both anomalies, and emits `AnomalyRecurrenceDetected`. A raise inside an observing window concludes it RECURRING. Maintenance and resolution never reset the rule's state. **Consequences.** A condition counts as recurring only when it actually cleared and returned. The interval since maintenance is kept for later reliability analysis.

### ADR-081: The lifecycle is read from each module's own history

**Context.** The brief asks for one chronological view from equipment to post-maintenance monitoring (§16), and forbids duplicate records. **Decision.** No timeline table. Monitoring serves the anomaly, alert and monitoring entries, assurance serves the recommendation, work-order and record entries, and the web app merges them and maps the 14 stages. `InspectionCompleted` and `MaintenanceVerified` are now emitted and carry the anomaly ids, so monitoring can add its entries without calling assurance. **Consequences.** The view cannot drift from the hash-chained histories. When one service is down, the other half is still shown, with a note.

### ADR-082: Tenant engineers write rule versions through the API, four-eyes, with a change note

**Context.** Before M7 a tenant could only adopt a platform rule unchanged. A pilot needs its own windows and persistence, which are its engineers' decisions, and a demonstration needs short ones. Rule documents are code-like and must not be edited in place. **Decision.** `POST /v1/rules/:ruleKey/versions { document, changeNote }` (HVAC engineer). The document must pass the strict `engineeringRule` schema, be written as DRAFT, name the same key and keep the key's rule type. The change note (10+ characters, a database CHECK) gives the engineering basis. The version is stored IN_REVIEW with its document hash and author, and only another engineer can approve it. There is one open version per key. A new key creates a tenant rule. **Consequences.** Tenant rules are versioned, attributable and reviewable like procedures. Nothing a tenant writes reaches detection without a second engineer. Platform content stays DRAFT.

### ADR-083: The demonstration scenarios use labelled, time-compressed tenant rules and live telemetry

**Context.** The brief's scenarios (§24) need detection, persistence and an observation window to happen while a script runs. The platform rules average over 15 minutes and persist for 30, and sensor mappings start when they are created, so readings cannot be back-dated. **Decision.** Scenarios 6–11 stream telemetry live through a provisioned gateway, every 3 seconds. They use `SCN.*` tenant rules written and approved through ADR-082, with windows of seconds. The rules are labelled as scenario test rules, cite the scenario test source and compare only against approved per-asset values (the labelled fixtures). Constants are used only for zero slopes, with a stated reason. **Consequences.** The full chain runs in about 90 seconds per scenario, on the same code paths as production. No threshold is added to code or content, and no platform rule changes.

### ADR-084: Any comparison with an approved baseline lowers evidence confidence to MEDIUM

**Context.** Confidence (M2) lowered to MEDIUM only for rules declared BASELINE or STATISTICAL. Scenario 8 showed a TREND rule that also requires a deviation above the baseline maximum reported HIGH confidence, although its judgement is "different from normal", not "beyond an approved limit". **Decision.** `assessConfidence` also takes the number of approved baseline statistics the evaluation used, and adds the baseline factor whenever it is above zero. **Consequences.** Confidence follows the evidence actually used, not only the declared method. The recommendation outcome is unchanged: only LOW confidence alters it.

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
| 005 | MQTT broker (Mosquitto / managed) as primary uplink | Needs a broker to run, harden and scale outside Cloud Run; no broker on `origin/main`. Kept as an option with the same envelope. (2026-12-28: MQTT added next to HTTPS, not instead of it: ADR-025.) |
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
| 025 | EMQX | Built-in HTTP/database authentication would fit the hashed credentials, but its 5.9+ licence is source-available (BSL) and the image is several times larger. Revisit for clustering needs. |
| 025 | Managed broker (AWS IoT Core, Azure IoT Hub, HiveMQ Cloud) | Viable for production; adds a cloud vendor next to GCP/Supabase and its own device identity model. Mosquitto keeps local development and the pilot self-contained; the topic and payload contracts are portable. |
| 025 | Broker embedded in telemetry-service (Aedes) | Couples broker availability to service deploys; a Node.js broker is not hardened for internet-facing device traffic. |
| 025 | Replace HTTPS with MQTT | Sites that only allow outbound 443 would lose the uplink; existing HTTPS clients would break. |
| 026 | Mosquitto password and ACL files | Every provisioning change needs a file rewrite and broker reload. |
| 026 | Custom auth plugin checking the SHA-256 hash in Postgres | The broker would need database access across the ownership boundary (ADR-019), and SHA-256 is weaker than PBKDF2 for a password store the broker holds. |
| 027 | Acknowledge on receipt (mqtt.js default) | A crash between PUBACK and commit loses the batch silently. |
| 027 | Gateway trusts the broker PUBACK | Observed in the Milestone 1 broker-restart test: the broker had accepted batches that never reached ingestion. The application ack closes that gap. |
| 028 | Keep knowledge in monitoring-service (doc 05) | It would have to call asset-service for every vocabulary check and citation; nothing in monitoring uses knowledge. |
| 028 | A new knowledge service | Another deployable for tables tightly bound to asset data; the brief asks not to add services. |
| 029 | Version and approve the `failure_*` tables | Four tables to govern separately, and the requirement/procedure links would still be missing. |
| 029 | Graph database | Another store for a graph of a few hundred edges per equipment type; Postgres handles the walk. |
| 030 | Store files in Postgres (`bytea`) | Bloats backups and the shared database; content-addressed files keep the same integrity guarantee. |
| 030 | External extraction service (Tika, cloud document AI) | Another service or an external call for every upload; the in-process readers cover the formats engineers use now. |
| 031 | pgvector now, with a local embedding model | Model choice and hosting are undecided (ADR-016), and embeddings would be computed again when the model changes. |
| 032 | Edit or delete wrong events | Destroys the evidence of what was believed when work was proposed; voiding keeps it. |
| 032 | Events in monitoring-service | Events reference components and are entered with the asset; monitoring only reads them. |
| 033 | Fetch raw samples into monitoring | Months of readings per evaluation; the database computes the same totals in one query. |
| 033 | Treat gaps as not running (or as running) | Either guess changes the outcome; a lower bound decides only what the data supports. |
| 034 | Criticality lowers priority too | A low-criticality label would suppress a critical finding. |
| 035 | Recompute the basis on each view | The explanation would change as content changes, and could no longer show what the decision rested on. |
| 036 | A separate publish step after approval | Two decisions for one fact; what the reviewer approved could differ from what is published. |
| 036 | Let tenants edit platform procedures in place | Platform content is shared and illustrative; changes would leak across tenants and lose the origin. |
| 037 | Approver only differs from the author | An engineer who edited a colleague's draft could approve their own changes. |
| 038 | Validate on every save | Engineers could not save half-built procedures; work would be lost or kept outside the system. |
| 039 | A general expression language for conditions (JSONLogic and similar) | Harder to review and to check against the procedure; numeric conditions on answers would bring thresholds into procedures. |
| 039 | Remove the answers of steps that stop applying | Destroys evidence of what was recorded; append-only responses keep it and the engine ignores it. |
| 040 | Separate offline and online code paths | Two sets of checks to keep in step; offline input would be validated differently from online input. |
| 040 | Last write wins by arrival time | A device syncing late would overwrite newer answers with older ones. |
| 040 | Drop refused offline items | Field input would disappear without a trace; the batch keeps every item and why it was refused. |
| 041 | A JavaScript barcode library | A new dependency and bundle size for a convenience; typing the printed code always works. |
| 042 | A new verification status (CLARIFICATION_REQUESTED) | Another state in a model whose transitions are already safety rules; questions on a record are data, not a state. |
| 042 | Use RETURN for questions | Reopens the inspection and resets the outcome for what may be a one-line answer. |
| 043 | Server-side PDF (headless browser or PDF library) | A heavy dependency or a new service for a copy that cannot be hashed more usefully than the JSON. |
| 043 | Store only the hash, rebuild the report on demand | The rebuilt report would change as records change; the issued bytes are what was stated. |
| 044 | Let the model answer from its own knowledge, with citations where possible | Unapproved engineering knowledge would reach technicians looking authoritative. |
| 044 | Trust the model's citations | A cited passage that lacks the stated value is exactly an invented threshold; the check makes it a refusal. |
| 044 | OR-ed full-text matching without a relevance rule | One shared word ("causes") made unrelated approved text an answer. |
| 045 | Seed approved values and records directly in the database for the scenarios | Would bypass the four-eyes approval, readiness and status checks the scenarios exist to prove. |
| 045 | Put example limits in platform content for the demo | Illustrative numbers would read as engineering guidance (ADR-010). |
| 046 | A separate anomaly-detection service | A second evaluation loop over the same rules, samples and anomalies; ownership and dedupe would have to be split. |
| 047 | Let rules report missing data as anomalies | The rule would have to know about sensors; a gateway outage would raise one anomaly per rule instead of one per gateway. |
| 047 | Treat a frozen or bad sensor as an equipment fault | The brief forbids it, and it sends technicians to fix equipment that is fine. |
| 048 | Require a classification on every rule | Repetition across the content; derivation with an explicit override gives the same result where the rule is unambiguous. |
| 049 | Separate warning and critical rules | Two anomalies, two alerts and possibly two work proposals for one condition. |
| 049 | Lower severity automatically when the value improves | The anomaly would lose how bad it got; clearing with hysteresis already handles recovery. |
| 050 | Audit anomalies through the generic audit log only | No per-anomaly sequence to show, and no chain to verify per record. |
| 051 | Compute baselines continuously (rolling) | "Normal" would follow a degrading unit, hiding the fault the baseline exists to show; nobody would approve it. |
| 051 | Built-in "good enough" checks on a baseline period | Would encode a sample-count or variance threshold nobody approved; the data quality is shown instead. |
| 052 | Default sigma or percent sizes | Invented thresholds, forbidden by the brief. |
| 053 | A numeric confidence score | Weights nobody can approve or explain. |
| 054 | Let users edit or delete wrong anomalies | Destroys evidence; the review records the judgement instead. |
| 055 | A recurrence window now | It is an engineering value; deferred to Milestone 6 as an approved setting. |
| 056 | Replay maintenance periods and past approvals | Needs reconstructing inspections, overrides and limit histories for past times; stated as a limit instead. |
| 057 | A new alert for each reminder or repeat | Duplicates the condition; counts of alerts would no longer mean anything. |
| 057 | ASSIGNED and ESCALATED as statuses | An alert can be both; a single status would lose one of them. |
| 058 | Let users resolve or close open alerts | Hides a condition that is still detected. |
| 059 | Default intervals and escalation times | Invented values; each organisation's response times differ. |
| 060 | Read users from Supabase Auth with the service-role key | Spreads the most powerful key to a domain service. |
| 061 | Add an email or SMS provider now | A provider and data-processing decision outside this milestone. |
| 062 | A second priority enum for recommendations | Two scales for the same meaning; the old one had no other user. |
| 063 | Default timeframes per priority | Invented response times; each organisation's differ. |
| 064 | Drop sensor-fault anomalies from recommendations | Instrument faults would reach nobody as work. |
| 065 | Attach the best-scoring match automatically | Unapproved routing of work; scores are aids, not approvals. |
| 066 | Auto-create work for every CRITICAL anomaly | Unreviewed work on unapproved content; the brief asks not to create work for every anomaly. |
| 067 | Lower priority whenever a standby exists | A standby that is down or unmonitored would hide risk. |
| 068 | Let a supervisor approve AI-assisted content | Engineering content needs an engineer's review. |
| 069 | A work-order table and lifecycle in assurance | Duplicates the FSM's job lifecycle, which the brief forbids. |
| 070 | Search jobs by title or notes for the key | `search` does not cover tags; titles can be edited in the FSM. |
| 071 | Derive record execution from the FSM status | A commercially completed job is not a submitted inspection. |
| 072 | One job per recommendation regardless of condition | Two technicians sent for the same fault. |
| 073 | Trust the pushed status | An unsigned or stale push could set a status; the read-back costs one call. |
| 074 | Automatic creation from an anomaly | Work without an approved recommendation. |
| 075 | Run the real FSM in the local stack | Needs Auth0 and the FSM database; not available here. |
| 076 | A default window in code | An invented engineering value; recovery times differ by equipment and condition. |
| 077 | Close the anomaly when recovery is observed | A normal reading would declare maintenance successful, which the brief forbids. |
| 078 | A session per work order | A job covering several anomalies would observe only one of them. |
| 079 | Count stored rule evaluations | Stored evaluations are change points; a stable outcome would look like missing data. |
| 080 | Reset the rule state after maintenance | The same episode would be raised again as a false recurrence. |
| 081 | A copied timeline table | A second record of the same facts that could drift from the audit chains. |
| 082 | Let tenants edit an approved rule in place | No history of what detection used; a change could take effect without review. |
| 082 | Copy every platform rule into each tenant to customise it | Duplicated content and update fan-out (see 018). |
| 083 | Back-date readings or shorten the platform rules | Back-dating is refused by the mapping validity; shortening platform rules would put demonstration values into content. |
| 084 | Lower confidence for every trend rule | A pure trend against an approved limit-based setting is not a baseline judgement. |

### ADR-085: Outcome classification is deterministic code; no language model decides it

**Context.** The brief requires an explainable, reproducible maintenance outcome. **Decision.** `assessOutcome` in assurance-core classifies from stored criterion results and measurements, stores the inputs SHA-256 and engine version, and explains each criterion. Knowledge answers (Phase 3) may inform people, never the classification. **Consequences.** The same inputs always give the same result, and any result can be re-derived.

### ADR-086: Acceptance criteria sets hold no numbers and are pinned at issue

**Context.** Tenants need their own definition of success without inventing limits. **Decision.** Sets refer to limit levels and setting keys of the asset, are approved by a second engineer, and the versions in force are pinned on the record when it opens. **Consequences.** Values stay in approved limit sets and settings. A later approval never changes an open record's criteria. A criterion that cannot be resolved is reported, not guessed.

### ADR-087: A failed mandatory criterion with measurable improvement is PARTIALLY_SUCCESSFUL

**Context.** Phase 3 classed any failed mandatory criterion UNSUCCESSFUL, hiding work that helped but did not reach the limit. **Decision.** Improvement beyond the combined uncertainty (and above any approved minimum improvement) gives PARTIALLY_SUCCESSFUL. Otherwise the result is UNSUCCESSFUL. **Consequences.** Phase 3 scenario 4 keeps its result. A shortfall still triggers a follow-up recommendation.

### ADR-088: The automated outcome and the final outcome are stored separately

**Context.** Overrides must not erase what the engine said. **Decision.** `outcome_status` stays the automated result. `final_outcome` is written once, at finalization. Overrides are decisions that keep `automated_outcome` (DB-checked). **Consequences.** Analytics can show the override rate, and audits see both results.

### ADR-089: A sealed record is never edited; reopening and amending are decisions

**Decision.** REOPEN and AMEND are appended to the hash-chained `assurance_decisions`. Reopening raises a follow-up recommendation, whose record links back through `follow_up_of_record_id`. **Consequences.** The sealed snapshot and its SHA-256 stay valid forever. Repeat work is measurable.

### ADR-090: Technical severity, contextual priority, alert status and work priority stay separate

**Decision.** Context never changes severity. Contextual priority is stored beside it with its reasons. The recommendation priority can only be raised to the contextual floor. **Consequences.** A reader always sees what was detected and why it matters here, without either overwriting the other.

### ADR-091: A CRITICAL condition is never below HIGH and never lowered for an empty area

**Decision.** Enforced in `contextPriority`, refused in policy documents (`checkContextPriorityPolicy`) and checked on stored alerts (`alerts_critical_not_lowered`). Compliance-critical areas and unknown impact are never lowered either. **Consequences.** A tenant policy cannot configure away a safety floor.

### ADR-092: Alert context is assessed after commit, not inside detection

**Context.** Detection must not depend on asset-service availability. **Decision.** `AlertContextService` runs in the alert scheduler tick and on request, and re-assesses stale alerts because occupancy changes. If the context cannot be read, the alert keeps its severity. **Consequences.** A short delay before the contextual priority appears; no detection is lost.

### ADR-093: Equipment outcome and area condition are separate facts

**Decision.** `areaRestoration` reports AREA_RESTORED, AREA_NOT_RESTORED or AREA_NOT_EVALUATED beside the equipment classification. AREA_REQUIREMENT_NOT_MET exceptions are non-blocking and assigned to the facility manager. **Consequences.** A successful repair is not shown as failed because of another cause, and an area problem is not hidden by a successful repair.

### ADR-094: Commissioning status is reported, not applied to reading quality

**Context.** An uncommissioned sensor may still be reading correctly, and Phase 4 rules already judge reading quality. **Decision.** Commissioning status appears in sensor health, detection readiness and the pilot checklist. It never changes a reading's quality or stops a rule. Whether an uncommissioned point may drive decisions is decided through the pilot checklist, which blocks activation. **Consequences.** Existing rule results do not change silently. A pilot cannot start on unverified sensors.

### ADR-095: The sensor reference check uses stated values only, and goes stale

**Decision.** `assessCommissioning` compares the mean of the GOOD readings in the window with a reference reading. The allowed difference is the device's stated accuracy plus the reference instrument's stated uncertainty. If either is missing, the check is MISSING, never PASS. Each record stores the SHA-256 of the device, data point, mapping and calibration it checked. A change makes the point RECOMMISSIONING_REQUIRED. A second person verifies, and a FAILED record cannot be accepted (also CHECK constraints). **Consequences.** No tolerance is invented, and a commissioning cannot outlive the configuration it checked.

### ADR-096: The pilot commissioning checklist is computed and its approval is bound to its hash

**Decision.** The checklist is recomputed from the owning services (asset, detection readiness, sensor commissioning, procedures, context, tenant policies) whenever it is read. A source that does not answer is UNAVAILABLE and blocks. A review stores the checklist and its SHA-256. Approval needs an HVAC engineer other than the preparer, no blocking gap, and an unchanged hash. Activation recomputes the checklist and refuses on any change, listing it. **Consequences.** Sign-off cannot be ticked by hand, and it cannot apply to a configuration other than the one reviewed.

### ADR-097: Pilot KPIs are counted from records and labelled with their data classification

**Decision.** `computePilotKpis` derives each KPI from facts read from the owning services, and states its numerator, denominator, unit and the deployment's data classification. A KPI without data, or one the platform cannot know (missed conditions), is NOT_MEASURED with a reason. Targets exist only when people record them with who agreed them. Snapshots are append-only with a SHA-256. **Consequences.** A simulated KPI cannot be presented as pilot performance, and an absent figure is never shown as zero.

### ADR-098: Validation runs and defects are records; VERIFIED needs a later passed run

**Decision.** The scenario runner records each run (`RECORD_RUNS=1`) as SIMULATED, with its checks. A run on a simulated deployment cannot claim ACTUAL data. Runs are append-only, and PASSED means every check passed (CHECK). Defects have an append-only history. VERIFIED needs a PASSED run of the same tenant recorded after the defect was RESOLVED (service rule and trigger). **Consequences.** "Fixed" always points to the evidence that the fix was retested.

### ADR-099: Hashed JSON is normalised to 15 significant digits before hashing and storing

**Context.** DEF-002: a double such as `-2181.9514767748706` is stored through Prisma JSONB as `-2181.951476774871`, so a row no longer matched the hash computed before the write. 2139 of 5000 random doubles drifted in a probe; none with 15 significant digits did. **Decision.** Every value that is hashed and stored as JSON (event payloads, recommendation basis, decision details, finalization snapshot, audit before/after, KPI snapshots) goes through `storableJson` from `@tscrm/assurance-contracts` first. **Consequences.** Chains verify after the round trip. Precision beyond 15 significant digits is not kept in hashed records, which is far below any measurement uncertainty. Rows written before the fix keep their mismatching hash (roadmap R-06).

### ADR-100: The reference reading's time may run up to 5 minutes past the window end

**Context.** DEF-006: a reference stamped "now" by the field device arrived 2 ms after the server closed the telemetry window, and the check failed. **Decision.** `REFERENCE_CLOCK_TOLERANCE_MS` (5 min, the same device-clock tolerance as offline inspection capture) applies to the end of the window only. **Consequences.** Normal clock skew does not fail a correct commissioning. A reference taken before the window, or long after it, still fails.

### ADR-101: Organizations group up to 3 sites of 6 equipment, and the portal shows one at a time

**Context.** One tenant (the HVACtor company) looks after several client infrastructures. Shown together, a dozen sites and over a hundred units on one screen were hard to work with. **Decision.** An `organizations` table (asset-service) groups facilities; every facility belongs to one (`facilities.organization_id`, NOT NULL). At most 3 facilities per organization and 6 equipment units per facility (decommissioned units not counted). The asset service refuses a breach with 409 and a plain message, and database triggers check again under a row lock for every writer. The portal header has an organization dropdown. The choice is a view preference kept in a cookie, not a security boundary (the tenant stays the boundary). List pages show the chosen organization's sites and equipment, and the alerts, problems, recommendations, work, records, gateways and pilots of that equipment. Tenant-wide content (rules, procedures, knowledge, policies, validation runs) is not split. Facilities that existed before the migration go into an "Unassigned sites" organization and count against the limits only once moved. **Consequences.** Each screen stays small. A detail page opened from a link still works when its organization is not the one chosen. The scenario harness runs in its own tenant and opens new test sites and organizations as they fill up.

---
