# 19. Software architecture and running the system

This document describes the runnable software: NestJS microservices behind a gateway, a Next.js web app, and PostgreSQL in Supabase. The MQTT uplink (Phase 2, Milestone 1) is described in [20-iot-foundation-mqtt.md](20-iot-foundation-mqtt.md). The decisions behind it are ADR-019 to ADR-027 in [17-technical-decisions.md](17-technical-decisions.md). ADR-019 supersedes the earlier plan to fold the code into the FSM monorepo.

## Topology

```
Browser ──> web (Next.js 16, :3000)          server components and server actions only
              │  Bearer <Supabase access token>
              ▼
           api-gateway (:4000)               routing, CORS, /api/health; blocks /v1/internal/*
   ┌──────────┼──────────────┬───────────────┐
   ▼          ▼              ▼               ▼
asset      telemetry      monitoring      assurance
:4001      :4002          :4003           :4004
   └──────────┴──────┬───────┴───────────────┘
                     ▼
     Supabase Postgres, schema "assurance"     Redis (BullMQ) for domain events
     Supabase Auth (JWT, JWKS)

Gateways ──HTTPS──> api-gateway ──> telemetry-service       (Authorization: Gateway <credential>)
Gateways ──MQTT/TLS :8883──> Mosquitto ──> telemetry-service (optional, MQTT_URL set; doc 20)
```

| Service | Gateway prefix | Owns |
|---|---|---|
| asset-service | `/api/asset` | facilities, buildings, assets, components, parameters, templates, limit sets, settings, specifications, engineering references and document files, engineering knowledge (items, sources, links, search and context), configuration-change audit |
| telemetry-service | `/api/telemetry` | gateways, gateway MQTT accounts, data points, sensor mappings, ingest batches, refused messages, telemetry samples (partitioned) |
| monitoring-service | `/api/monitoring` | rule catalogue and versions (tenant authoring since Phase 4 M7), rule evaluations and state, anomalies and their history, condition state, baselines, the alert centre (alerts, history, notifications, assignments, policy), monitoring after maintenance (policy, sessions, recurrences) |
| assurance-service | `/api/assurance` | procedures, requirements, recommendations (with history and policy), assurance records and their event chain, FSM work orders (requests, links, history, settings) and the lifecycle read |

Each table has exactly one owning service (`packages/service-kit/src/ownership.ts`). `pnpm check:ownership` fails the build if a service touches another service's table through Prisma or raw SQL. Three infrastructure tables are shared, and each service writes only its own rows: `outbox_events`, `idempotency_keys` and `approvals`.

## How services talk

- **Synchronous reads** go through `ServiceClient` to `/v1/internal/*` endpoints. The caller authenticates with a short-lived service token (HS256, `SERVICE_JWT_SECRET`, subject `service:<name>`, bound to one `company_id`). Service tokens carry no roles, so they can never call a user endpoint guarded by `@Roles`. The gateway returns 404 for `/v1/internal/*`, so internal endpoints are not reachable from outside.
- **Events** use a transactional outbox. A service writes the event in the same transaction as its state change. `OutboxRelay` publishes PENDING rows to the BullMQ queue `assurance-events.<consumer>`, and `EventConsumer` dispatches them. The routes are:
  - `TelemetryReceived` → monitoring-service, which evaluates rules for the asset;
  - `AnomalyDetected` → assurance-service, which proposes a recommendation when the rule says `AUTO_PROPOSE`;
  - Phase 4: `AnomalyCleared`, `MaintenanceRecommendationDecided` → assurance-service; `WorkOrderCreated`, `WorkOrderStatusChanged`, `InspectionCompleted`, `MaintenanceVerified` → monitoring-service. The full Phase 4 catalogue is in [event-architecture.md](event-architecture.md).
- **The FSM** is reached over HTTPS by assurance-service only (`apps/assurance-service/src/fsm/`), with an FSM service token. In local development `apps/fsm-sandbox` (:4090) stands in for job-service and crm-service ([fsm-integration.md](fsm-integration.md), [work-order-synchronization.md](work-order-synchronization.md)).

  If `REDIS_URL` is unset, the relay is off: events stay PENDING and are delivered once Redis is available.

## Authentication and authorisation

- Users sign in with Supabase Auth. Public sign-up is disabled in `supabase/config.jsonc`, so accounts are created by an administrator.
- Services verify the access token against the project JWKS, or against the legacy HS256 secret if `SUPABASE_JWT_SECRET` is set. They check issuer `<SUPABASE_URL>/auth/v1` and audience `authenticated`.
- The tenant and roles come only from `app_metadata`, which users cannot edit: `company_id` and `assurance_roles`. The roles are SYSTEM_ADMIN, HVAC_ENGINEER, MAINTENANCE_SUPERVISOR, TECHNICIAN and FACILITY_MANAGER.
- Gateways (IoT edge devices) authenticate ingest with `Authorization: Gateway <credential>`. The credential is shown once at provisioning; only its SHA-256 is stored. Over MQTT, the same credential is the password of the gateway's own broker account, whose ACL limits it to its own topics (doc 20 §2).

## Engineering governance in the software

- Limits, settings, specifications and rule versions are created IN_REVIEW. Only a **different** HVAC_ENGINEER can approve them. Approval writes an `approvals` row, supersedes the previous approved version, and appends to the hash-chained configuration audit.
- Content files (templates, rules, procedures, requirements, knowledge) are synced on startup as platform DRAFT rows. Code never marks content APPROVED.
- Knowledge items and engineering documents follow the same four-eyes approval; an item needs approved sources, and approved items, sources, links and files are frozen by triggers (doc 22).
- A rule without an approved tenant version runs in **simulation** when `ALLOW_DRAFT_SIMULATION=true` (refused in production). Simulation writes evaluations and rule state only, never anomalies, alerts or events (ADR-024). With no approved limit, a rule reports NOT_EVALUABLE.

## Web app

`apps/web` is a backend-for-frontend:

- Pages are server components, and changes go through server actions. Both call the gateway with the user's access token.
- No service URL or secret reaches the browser.
- `proxy.ts` only refreshes the Supabase session and redirects to `/login`.
- Screens: dashboard, facilities, equipment and asset detail, condition monitoring, recommendations, assurance records (with verification), inspection, engineering approvals, rules, engineering knowledge (library, documents, search and context) and IoT devices.

## Inspection and verification

An issued assurance record is carried out as a digital inspection (assurance-service, `/v1/records/:id/inspection*` and `/v1/records/:id/verification/*`; screens `/records/:id/inspection` and `/records/:id`).

| Step | Who | What happens |
|---|---|---|
| Start | Technician or supervisor | The procedure version issued with the record is rendered for the asset's configuration and frozen with the inspection. Execution becomes IN_PROGRESS. |
| Record | Technician or supervisor | Answers are append-only revisions, each with a client mutation id so retries are recorded once. Measurements must use the unit and a method the step allows; a telemetry measurement is the mean of GOOD samples over the step's window. An option that carries a defect raises a finding. Evidence (JPEG, PNG, WebP, PDF up to 10 MB) is checked against its declared type and stored by SHA-256. Sign-off is an attestation by the signed-in user, bound to a digest of everything recorded. Whoever records anything is added to the record's performers. |
| Submit | Technician or supervisor | Refused while required steps or evidence are missing (the screen shows the list live). Otherwise execution becomes COMPLETED, the engine runs, and every run is stored with a hash of its inputs and the engine version. Verification goes to PENDING_REVIEW, or INCOMPLETE if a procedural criterion fails (for example an unresolved major finding). The outcome is the engine's result. |
| Observation window | Engine | Starts at submission only if the asset has an APPROVED `verification.post_telemetry_window_seconds`; when it ends, a scheduler re-evaluates telemetry stability. With no approved window, telemetry stability is reported as not evaluated. |
| Review | Supervisor or engineer who did not perform the work | VERIFY, REJECT (note required) or RETURN for rework (note required: verification goes back to NOT_SUBMITTED, execution to IN_PROGRESS, the outcome to PENDING_MEASUREMENT). Findings are resolved here, with a note. |
| Engineering review | HVAC engineer who did not perform the work | Required when the procedure or a critical finding says so. CONFIRM accepts the engine's result; an INCONCLUSIVE outcome must be resolved to a result with a written justification. People never set or change an outcome result otherwise. |

Every status change goes through the status model in `@tscrm/assurance-core` and is written to the record's hash-chained history; the overall assurance status is always derived. Evidence is stored on local disk (`EVIDENCE_DIR`, default `.data/evidence`) until object storage is configured.

## Repository layout

| Path | Contents |
|---|---|
| `apps/api-gateway`, `apps/*-service` | NestJS 11 services |
| `apps/web` | Next.js 16 app |
| `apps/gateway-simulator` | simulated IoT gateway (MQTT) and the live end-to-end test `pnpm mqtt:e2e` |
| `infra/mqtt` | Mosquitto configuration (TLS listener, dynamic security) |
| `packages/service-kit` | config, auth guard, token verification, Prisma service, outbox and relay, event consumer, service client, errors, health, bootstrap |
| `packages/assurance-contracts`, `packages/assurance-core` | schemas and deterministic engine (Phase 1) |
| `db` | Prisma schema and migrations for the `assurance` schema |
| `content` | DRAFT illustrative engineering content |
| `supabase` | Supabase CLI project (`config.jsonc`) |
| `scripts` | `env-local.mjs`, `dev-seed.mjs`, `check-ownership.mjs`, `mqtt-setup.mjs` |

## Running locally

Prerequisites: Node 22+, pnpm, and Docker Desktop.

```bash
pnpm install
pnpm stack:up        # local Supabase (Postgres, Auth, Studio) + Redis
pnpm env:local       # writes .env from `supabase status`; never overwrites existing keys
pnpm db:migrate      # applies Prisma migrations to the assurance schema
pnpm seed:dev        # local only: creates dev users in dev-company-0001 (and the scenario tenant)
pnpm dev             # builds packages, then runs the gateway, 4 services and the web app
pnpm seed:orgs       # sample organizations, sites and equipment (with the services running)
pnpm seed:activity   # sample conditions, FSM work orders and assurance records for every unit (needs the FSM sandbox)
pnpm seed:criteria   # optional: illustrative acceptance criteria (DRAFT)
pnpm seed:approvals  # optional: test-value proposals on the Engineering Approvals page
```

Sample data and limits (ADR-101): the portal shows one **organization** at a time, chosen from the header dropdown. `seed:orgs` creates four illustrative organizations (Food Manufacturing Plant, Food & Beverage Warehouse, Supermarket, Hospital), each with 3 sites and 6 equipment per site, which are also the limits (3 sites per organization, 6 equipment per site). `seed:activity` gives every unit an alert, a problem and suggested work from an approved rule, and takes the units in turn through six stages: found, seen, work ordered (FSM job), technician on site, work done, and assured (outcome approved and finalized). It goes through the API like the scenarios, with the same labelled test fixtures approved by two engineers, and turns the FSM integration on (AUTOMATIC) against the local sandbox. `pnpm dev:reset --yes [tenant]` deletes every assurance row of a local tenant (default `dev-company-0001`) so it can be seeded again; it refuses a non-local database.

The scenario harness (`pnpm scenarios`) signs in as `*@scenario.local` users of their own tenant, `dev-company-scenarios`, so its test data never shows up in the demo tenant. Sign in as one of them to look at what a scenario left behind.

- Web app: http://localhost:3000. Sign in as `admin@mep.local`, `engineer.a@mep.local`, `engineer.b@mep.local`, `supervisor@mep.local`, `technician@mep.local` or `manager@mep.local`. The password is `DEV_USER_PASSWORD` in `.env`, which the seed generates.
- Gateway health: http://localhost:4000/api/health
- Each service's OpenAPI docs: `http://localhost:<port>/docs` (not in production).
- Supabase Studio: http://127.0.0.1:54323

On a slow connection, use `pnpm stack:up:min` instead of `pnpm stack:up`. It starts only what the app needs (Postgres, Auth, Kong, PostgREST) and skips Studio, Storage, Realtime, logging and the rest, which cuts the first image download from several GB to about the size of the Postgres image.

`pnpm seed:dev` refuses any Supabase URL that is not on localhost.

MQTT uplink (optional): `pnpm mqtt:setup` creates a local CA and server certificate, adds the `MQTT_*` keys to `.env` and starts Mosquitto on 127.0.0.1:8883. Restart telemetry-service to connect it. Then `pnpm mqtt:e2e` runs the live end-to-end test, and `pnpm gateway:sim --profile .data/simulator/<serial>.json` runs a simulated gateway. Without `MQTT_URL` the services run as before, HTTPS uplink only.

`pnpm verify` runs the build, type-check, tests, Prisma validation and the ownership check. `pnpm scenarios` runs the demonstration scenarios against the running local stack: 1–5 (Phase 3) and 6–11 (Phase 4, which also need the FSM sandbox: `pnpm fsm:setup`, then `pnpm dev`). See [testing-and-validation.md](testing-and-validation.md).

On Windows, if `supabase start` fails with `docker-credential-desktop` not found, add Docker Desktop's `resources/bin` directory to `PATH`.

## Deliberately not built yet

- Sealing a final record (snapshot validated against `assurance-record.schema.json` and hashed).
- Object storage for evidence and engineering documents (Supabase Storage or S3); both are on local disk for now (`EVIDENCE_DIR`, `DOCUMENT_DIR`).
- Malware scanning and OCR for uploaded documents (doc 22 §4).
- Offline capture on the technician's device; the client mutation ids are in place for it.
- A role administration screen. Roles are set in Supabase `app_metadata` (for local development, by `seed:dev`).
- A separate database schema per service. All services share the `assurance` schema, with ownership enforced in CI (ADR-020).
- Production deployment manifests, including hosting for the MQTT broker. The pilot checklist is in [pilot-deployment-guide.md](pilot-deployment-guide.md).
- External notification channels (e-mail, SMS, push) for condition alerts; alerts are in-app.
- An approved instrumentation requirement and procedure, so that an instrument check can become an FSM work order (see [testing-and-validation.md](testing-and-validation.md)).
- Remote gateway configuration over MQTT (the `config` topic is reserved) and per-device client certificates.
