# HVACtor Maintenance Assurance

The HVACtor Maintenance Assurance Engine detects maintenance need from equipment data using explainable deterministic rules. It then issues assurance records for the work, verifies that the work was done properly, and shows whether the equipment's condition actually improved.

The product is standalone (ADR-019). It has a NestJS microservice backend behind a gateway, a Next.js web app, and PostgreSQL and Auth in Supabase. See [docs/maintenance-assurance/19-software-architecture.md](docs/maintenance-assurance/19-software-architecture.md).

| Path | Contents |
|---|---|
| `apps/api-gateway` | NestJS gateway (:4000): routes `/api/<domain>/*`, blocks internal endpoints |
| `apps/asset-service` | Facilities, assets, templates, limits, settings, specifications, four-eyes approvals (:4001) |
| `apps/telemetry-service` | IoT gateways, data points, sensor mappings, telemetry ingest and queries (:4002) |
| `apps/monitoring-service` | Rule catalogue and approval, rule evaluation, anomalies, alerts (:4003) |
| `apps/assurance-service` | Procedures, requirements, recommendations, assurance records (:4004) |
| `apps/web` | Next.js 16 web app (:3000) |
| `apps/gateway-simulator` | Simulated IoT gateway for the MQTT uplink, and the live end-to-end test |
| `packages/service-kit` | Shared NestJS kit: config, Supabase JWT auth, Prisma, outbox and BullMQ events, service client |
| `packages/assurance-contracts` | JSON Schemas, TS types, validator, content tests |
| `packages/assurance-core` | Deterministic logic: rule engine, telemetry quality, verification and outcome, readiness, record sealing |
| `db` | Prisma schema and migrations for the `assurance` schema |
| `content` | DRAFT, illustrative engineering content |
| `supabase` | Supabase CLI project |
| `infra/mqtt` | Mosquitto broker configuration (TLS, dynamic security) |
| `docs/maintenance-assurance` | Documents 01–20 |

```bash
pnpm install
pnpm stack:up      # local Supabase + Redis (Docker Desktop required)
pnpm env:local     # write .env from the local Supabase
pnpm db:migrate    # apply migrations
pnpm seed:dev      # local dev users (password written to .env as DEV_USER_PASSWORD)
pnpm dev           # gateway, 4 services and web app → http://localhost:3000
pnpm dev:monolith  # same, but the gateway and 4 services run as one process on :4000 (apps/monolith)
pnpm seed:orgs     # sample data (services running): 4 organizations × 3 sites × 6 equipment
pnpm seed:activity # sample alerts, problems, suggested work, FSM work orders and assurance records for every unit
pnpm dev:reset --yes   # local only: delete all data of the demo tenant, then seed again

pnpm mqtt:setup    # optional MQTT uplink: local CA, broker accounts, starts Mosquitto (restart telemetry-service after)
pnpm mqtt:e2e      # live test: simulator → broker → ingestion (needs pnpm dev running)
pnpm gateway:sim --profile .data/simulator/<serial>.json

pnpm verify        # build, type-check, tests, prisma validate, ownership check
pnpm demo          # walk one AHU through a full assurance cycle with the engine (no database)
```

**Engineering safety.** No file here contains an approved engineering limit, interval or OEM value. Rules and procedures reference per-asset values, which must be entered from OEM documentation and approved by a second HVAC engineer. Until that happens, the engine reports NOT_EVALUABLE. Sensors and gateways must be installed by qualified personnel with appropriate isolation and protection.
