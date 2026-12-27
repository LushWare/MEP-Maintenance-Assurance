# 19. Software architecture and running the system

This document describes the runnable software: NestJS microservices behind a gateway, a Next.js web app, and PostgreSQL in Supabase. The decisions behind it are ADR-019 to ADR-024 in [17-technical-decisions.md](17-technical-decisions.md). ADR-019 supersedes the earlier plan to fold the code into the FSM monorepo.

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
```

| Service | Gateway prefix | Owns |
|---|---|---|
| asset-service | `/api/asset` | facilities, buildings, assets, components, parameters, templates, limit sets, settings, specifications, engineering references, configuration-change audit |
| telemetry-service | `/api/telemetry` | gateways, data points, sensor mappings, ingest batches, telemetry samples (partitioned) |
| monitoring-service | `/api/monitoring` | rule catalogue and versions, rule evaluations and state, anomalies, alerts |
| assurance-service | `/api/assurance` | procedures, requirements, recommendations, assurance records and their event chain |

Each table has exactly one owning service (`packages/service-kit/src/ownership.ts`). `pnpm check:ownership` fails the build if a service touches another service's table through Prisma or raw SQL. Three infrastructure tables are shared, and each service writes only its own rows: `outbox_events`, `idempotency_keys` and `approvals`.

## How services talk

- **Synchronous reads** go through `ServiceClient` to `/v1/internal/*` endpoints. The caller authenticates with a short-lived service token (HS256, `SERVICE_JWT_SECRET`, subject `service:<name>`, bound to one `company_id`). Service tokens carry no roles, so they can never call a user endpoint guarded by `@Roles`. The gateway returns 404 for `/v1/internal/*`, so internal endpoints are not reachable from outside.
- **Events** use a transactional outbox. A service writes the event in the same transaction as its state change. `OutboxRelay` publishes PENDING rows to the BullMQ queue `assurance-events.<consumer>`, and `EventConsumer` dispatches them. The routes are:
  - `TelemetryReceived` → monitoring-service, which evaluates rules for the asset;
  - `AnomalyDetected` → assurance-service, which proposes a recommendation when the rule says `AUTO_PROPOSE`.

  If `REDIS_URL` is unset, the relay is off: events stay PENDING and are delivered once Redis is available.

## Authentication and authorisation

- Users sign in with Supabase Auth. Public sign-up is disabled in `supabase/config.jsonc`, so accounts are created by an administrator.
- Services verify the access token against the project JWKS, or against the legacy HS256 secret if `SUPABASE_JWT_SECRET` is set. They check issuer `<SUPABASE_URL>/auth/v1` and audience `authenticated`.
- The tenant and roles come only from `app_metadata`, which users cannot edit: `company_id` and `assurance_roles`. The roles are SYSTEM_ADMIN, HVAC_ENGINEER, MAINTENANCE_SUPERVISOR, TECHNICIAN and FACILITY_MANAGER.
- Gateways (IoT edge devices) authenticate ingest with `Authorization: Gateway <credential>`. The credential is shown once at provisioning; only its SHA-256 is stored.

## Engineering governance in the software

- Limits, settings, specifications and rule versions are created IN_REVIEW. Only a **different** HVAC_ENGINEER can approve them. Approval writes an `approvals` row, supersedes the previous approved version, and appends to the hash-chained configuration audit.
- Content files (templates, rules, procedures, requirements) are synced on startup as platform DRAFT rows. Code never marks content APPROVED.
- A rule without an approved tenant version runs in **simulation** when `ALLOW_DRAFT_SIMULATION=true` (refused in production). Simulation writes evaluations and rule state only, never anomalies, alerts or events (ADR-024). With no approved limit, a rule reports NOT_EVALUABLE.

## Web app

`apps/web` is a backend-for-frontend:

- Pages are server components, and changes go through server actions. Both call the gateway with the user's access token.
- No service URL or secret reaches the browser.
- `proxy.ts` only refreshes the Supabase session and redirects to `/login`.
- Screens: dashboard, facilities, equipment and asset detail, condition monitoring, recommendations, assurance records, engineering approvals, rules and IoT devices.

## Repository layout

| Path | Contents |
|---|---|
| `apps/api-gateway`, `apps/*-service` | NestJS 11 services |
| `apps/web` | Next.js 16 app |
| `packages/service-kit` | config, auth guard, token verification, Prisma service, outbox and relay, event consumer, service client, errors, health, bootstrap |
| `packages/assurance-contracts`, `packages/assurance-core` | schemas and deterministic engine (Phase 1) |
| `db` | Prisma schema and migrations for the `assurance` schema |
| `content` | DRAFT illustrative engineering content |
| `supabase` | Supabase CLI project (`config.jsonc`) |
| `scripts` | `env-local.mjs`, `dev-seed.mjs`, `check-ownership.mjs` |

## Running locally

Prerequisites: Node 22+, pnpm, and Docker Desktop.

```bash
pnpm install
pnpm stack:up        # local Supabase (Postgres, Auth, Studio) + Redis
pnpm env:local       # writes .env from `supabase status`; never overwrites existing keys
pnpm db:migrate      # applies Prisma migrations to the assurance schema
pnpm seed:dev        # local only: creates dev users in dev-company-0001
pnpm dev             # builds packages, then runs the gateway, 4 services and the web app
```

- Web app: http://localhost:3000. Sign in as `admin@mep.local`, `engineer.a@mep.local`, `engineer.b@mep.local`, `supervisor@mep.local`, `technician@mep.local` or `manager@mep.local`. The password is `DEV_USER_PASSWORD` in `.env`, which the seed generates.
- Gateway health: http://localhost:4000/api/health
- Each service's OpenAPI docs: `http://localhost:<port>/docs` (not in production).
- Supabase Studio: http://127.0.0.1:54323

On a slow connection, use `pnpm stack:up:min` instead of `pnpm stack:up`. It starts only what the app needs (Postgres, Auth, Kong, PostgREST) and skips Studio, Storage, Realtime, logging and the rest, which cuts the first image download from several GB to about the size of the Postgres image.

`pnpm seed:dev` refuses any Supabase URL that is not on localhost.

`pnpm verify` runs the build, type-check, tests, Prisma validation and the ownership check.

On Windows, if `supabase start` fails with `docker-credential-desktop` not found, add Docker Desktop's `resources/bin` directory to `PATH`.

## Deliberately not built yet

- Inspection capture and the verification and outcome UI. The engine supports them (Phase 1 core), but there are no endpoints or screens yet.
- An FSM adapter that turns an issued assurance record into an FSM job.
- A role administration screen. Roles are set in Supabase `app_metadata` (for local development, by `seed:dev`).
- A separate database schema per service. All services share the `assurance` schema, with ownership enforced in CI (ADR-020).
- Production deployment manifests.
