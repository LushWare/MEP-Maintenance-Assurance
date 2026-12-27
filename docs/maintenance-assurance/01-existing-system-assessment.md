# 01. Existing system assessment

**Status:** Completed (investigation). **Scope:** the HVACtor FSM platform as found on 2026-12-27.

## 1. What was investigated

| Item | Finding |
|---|---|
| Repository | `d:/Web Development/LushWare Org/HVAC Software/HVAC-Software` (sibling of this repo). |
| Authoritative branch | `origin/main` at commit `355c740` (2026-12-15). The checked-out branch `agentic-system-mvp` is 56 commits behind and was **not** used or modified. A read-only `git archive` snapshot of `origin/main` was inspected. |
| Not inspected (deliberately) | `.env` files and credential files in the parent folder. Nothing in this work needs secrets. |
| This repository | Was an empty git repository with no commits. It is used as the Phase 1 staging area for the assurance module (see §6). |

## 2. Platform architecture (as built)

| Concern | Existing implementation | Evidence |
|---|---|---|
| Monorepo | Turborepo + pnpm (a `preinstall` hook enforces pnpm) | `turbo.json`, root `package.json` |
| Backend services | NestJS 10 + Prisma 5, one service per domain: crm (3001), jobs (3002), scheduling (3003, **Go**), finance (3004), comms (3005), analytics (3006), inventory (3007), chat (3008), partner-api (3009) | `apps/*-service`, `apps/partner-api` |
| Database | One Supabase Postgres 17.6 (+ PostGIS) database, **one schema per service**, selected by `?schema=<name>` in `<SERVICE>_DATABASE_URL` (pgbouncer, port 6543) and `<SERVICE>_DIRECT_DATABASE_URL` (5432). Documented rule: *don't introduce a second Postgres database; add a schema instead.* | `.env.example`, `apps/*/prisma/schema.prisma` |
| Data conventions | TEXT uuid ids, snake_case via `@map`/`@@map`, `company_id` on every tenant row, cross-service references are soft (no FK) | e.g. `apps/partner-api/prisma/schema.prisma` |
| Async | Redis + BullMQ through `packages/queue` | `packages/queue` |
| Audit | `packages/activity-log`: fire-and-forget BullMQ, mutations only, stored in comms Postgres, 90-day retention | `packages/activity-log` |
| AI | `packages/ai`: provider gateway (OpenAI / Google GenAI), guard, usage and pricing accounting | `packages/ai/src/gateway.ts`, `guard.ts`, `usage.ts` |
| Object storage | MinIO (dev) / Google Cloud Storage (prod) | service configs |
| Gateway | Nginx routes `/api/<service>/` | `infrastructure/nginx/nginx.conf`, `nginx.cloud.conf` |
| Hosting | GCP Cloud Run (asia-northeast3); web apps on Firebase Hosting | deploy config |
| Auth | Auth0 RS256 or local HS256 JWT. `packages/auth-client`: `JwtAuthGuard`, `RolesGuard`, `@Roles`, `@CurrentUser`, `mintServiceToken` / `serviceAuthHeaders` (2-minute service JWTs carrying `company_id`) | `packages/auth-client` |
| RBAC | `super_admin, company_admin, office_manager, dispatcher, technician, customer`. **No supervisor or engineer role.** | `packages/auth-client`, crm schema |
| Partner / overlay | `apps/partner-api`: API keys (hashed), scopes, webhooks, `PartnerEventType`. "MEP Operational Intelligence" read scopes and approved writes `v1/actions/:type` with `X-Approval-Grant` + `Idempotency-Key`. `mep-canonical.ts` mirrors an external MEP platform's `packages/connector-sdk` (that repo is not available locally). | `apps/partner-api/src/v1/actions/mep-canonical.ts` |
| Clients | Admin dashboard (React 19, Vite, Tailwind 3, TanStack Query, lucide-react, recharts, Poppins). Technician app (Expo, MMKV-persisted query cache). Customer app and portal. Landing site. | `apps/admin-dashboard`, `apps/technician-app` |
| Product direction | Landing: "integration-first operational intelligence", sold as a full FSM **or** as standalone intelligence modules incl. predictive maintenance and post-maintenance performance. Planning docs: Postgres-first, a new `ops` schema, module-first that can later become its own service, "overlay mode" for third-party FSMs. | `apps/hvac-landing`, `docs/hvactor-planning/source/doc1.cjs` |

## 3. Relevant domain data that already exists

| Area | Existing | Gap for maintenance assurance |
|---|---|---|
| Equipment | `crm.equipment`: type, brand, model, serialNo, installDate, warrantyEnd, componentId, manualUrl, image scan. Related: `EquipmentErrorCode`, `EquipmentConsumable` (filters, `intervalDays`) | Flat record. No hierarchy (facility → system → component), no typed specifications, no parameters, no approved limits, no criticality, no served areas or dependencies. |
| Customers / sites | `crm.customers`, `crm.addresses`, `Project` / `ProjectComponent` (generic) | No facility / building / operational-area model, no operating context. |
| IoT | `CustomerIotConnection`, `IotDevice`, `IotDeviceHistory` (Honeywell/Nest thermostat cloud integrations). `apps/crm-service/src/iot/iot-alerts.service.ts` | Residential thermostats only. Hard-coded threshold (4 °F), in-memory dedup (lost on restart), creates jobs **without `equipmentId`**, no data quality, no time-series store, no gateway/field-bus concept. Mosquitto config exists only on the unmerged `failure-prediction-alert-system` branch (April 2026); there is no MQTT on main. |
| Work | `jobs.jobs` (equipmentId optional, templateId, priority LOW/NORMAL/HIGH/EMERGENCY, status PENDING → … → PAID, tags, crewUserIds), `JobStatusHistory`, `JobType`, `JobTemplate` (has `version`, but tasks are mutated in place), `JobTemplateTask` (taskName, isRequired, photoRequired, safetyNote), `JobCustomFieldDef/Value`, `WorkOrder`, `WorkOrderTaskCompletion` (boolean + photoUrl + notes), `JobPhoto` (BEFORE/AFTER…, s3Key) | No structured measurements, no versioned immutable procedures, no acceptance criteria, no verification or outcome, photos have no content hash, template edits rewrite history. |
| Technician app | Checklist UI in `apps/technician-app/app/job/[id].tsx`; MMKV-persisted **read** cache (`src/lib/queryPersistence.ts`) | No verified offline mutation queue; checklist is boolean-only. |
| Endpoints | `/jobs` (create accepts equipmentId, templateId, priority, tags), `/work-orders` (check-in/out, tasks), `/trade/job-types/...templates/tasks` | Sufficient to create and track work from the assurance service with service tokens. |

## 4. Reuse decisions

| Reuse as is | Extend (without changing existing behaviour) | Build new |
|---|---|---|
| Supabase Postgres + per-service schema pattern; NestJS + Prisma; `packages/auth-client` guards and service tokens; `packages/queue` (BullMQ); MinIO/GCS; Nginx `/api/<service>/`; Cloud Run; admin design system; `packages/ai` gateway; partner-API patterns (hashed credentials, Idempotency-Key, approval grants) | `crm.equipment` (read only; soft link from assurance assets). `jobs` job/work-order APIs (create jobs with `equipmentId`, `templateId`, tags; read status, completions, photos). Technician app job screen (new inspection component, Phase 2). Admin sidebar (new "Assurance" group). | `assurance` schema and `assurance-service`; equipment intelligence model; telemetry ingestion and storage; rule, verification and outcome engine; versioned procedures; evidence hashing; assurance roles and approvals. |

**Not reused, deliberately:** `iot-alerts.service.ts` (hard-coded thresholds, in-memory state). It stays untouched for the residential thermostat use case; commercial assurance telemetry goes through the new ingestion path. `activity-log` is not used as the assurance audit trail: its 90-day retention and fire-and-forget delivery do not meet the evidentiary requirement, so assurance keeps its own append-only, hash-chained history (§ 14).

## 5. Risks found

1. **Branch drift.** The local checkout is far behind `origin/main`. Integration work in Phase 2 must branch from `origin/main`.
2. **Template mutation in place.** `JobTemplateTask` edits change historic meaning. Assurance never relies on FSM templates for evidence; it snapshots the procedure version it issued (see 10).
3. **Roles.** There is no supervisor/engineer role. Adding roles to the FSM enum would touch every service; assurance roles are layered in the assurance schema instead (ADR-009).
4. **Offline.** No verified offline write queue in the technician app. The inspection API is designed for idempotent replay (`clientMutationId`) so an offline queue can be added safely (Phase 2).
5. **External MEP connector SDK not available locally.** Overlay-mode mappings to `mep-canonical.ts` are specified but not implemented (deferred).

## 6. Where Phase 1 code lives

The assurance module is built here as portable workspace packages with the FSM's conventions (`@tscrm/*` names, pnpm, Prisma 5, jest), so it can be moved into `apps/assurance-service` and `packages/assurance-*` of the FSM monorepo in Phase 2 week 3 without rewriting (ADR-002). Nothing in the FSM repository was modified.
