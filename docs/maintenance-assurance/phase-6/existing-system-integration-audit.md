# Existing system integration audit (Phase 6, step 1)

**Date:** 2026-12-30. **Branch:** `phase6-integration-pilot`, from `phase5-assurance-context` at 6ba3130.
**Method:** read the code (4 NestJS services, the gateway, the web app, `@tscrm/assurance-core`, the Prisma schema and 18 migrations), the scenario harness, and the Phase 1–5 documents. Every row below names the code it is based on. Nothing here is assumed from the brief.

## 1. Architecture as found

| Part | What it is |
|---|---|
| `apps/api-gateway` | Thin proxy: `/api/asset`, `/api/telemetry`, `/api/monitoring`, `/api/assurance` to the four services; blocks `/v1/internal/*`; `/api/health` |
| `apps/asset-service` | Facilities, buildings, areas, assets, components, specifications, limit sets, settings, references, approvals, knowledge, context engine (Phase 5) |
| `apps/telemetry-service` | Gateways, data points, sensor mappings, HTTPS and MQTT ingestion, quality assessment, samples, sensor-health inputs, usage |
| `apps/monitoring-service` | Rules, evaluation scheduler, anomalies, baselines, alerts and alert context, post-maintenance monitoring |
| `apps/assurance-service` | Requirements, procedures and builder, recommendations, records, inspections, offline sync, evidence, verification, FSM integration, outcome assessment, review and finalization |
| `apps/web` | Next.js app, 45 pages, server actions, offline outbox (`lib/offline-queue.ts`) |
| `apps/fsm-sandbox`, `apps/gateway-simulator` | FSM contract double; simulated gateway (HTTPS and MQTT) |
| `packages/assurance-core` | Pure, deterministic engines with unit tests (rules, detection, trend, baseline, confidence, recommendations, FSM mapping, verification, comparability, comparison, classification, review, context, schedules) |
| Database | One `assurance` schema, 97 Prisma models, strict per-service ownership (`pnpm check:ownership`), append-only and four-eyes triggers checked on PGlite (`pnpm db:verify`, 500 checks) |
| Events | Transactional outbox to BullMQ, schema-checked envelopes |

## 2. Capability audit

| Capability (brief §3.1) | Existing implementation | Evidence in code |
|---|---|---|
| Organization and facility management | Tenancy from Supabase `app_metadata.company_id`; facilities, buildings | `facilities.controller.ts`, `service-kit/auth` |
| Buildings, areas, operational profiles | Areas with profile, criticality, compliance flag, requirements, area templates | `context.controller.ts` (Phase 5) |
| Equipment and components | Assets from templates, components tree | `assets.service.ts`, `AssetComponent` |
| Specifications and engineering parameters | Specifications, limit sets, settings, each with source reference and four-eyes approval | `engineering.controller.ts`, `approvals` |
| Sensor and gateway registration | Gateways (credential, MQTT account), data points, mappings to asset parameter. **Devices (sensors) and calibrations have tables but no API**: nothing writes `devices` or `sensor_calibrations` | `gateways.controller.ts`; grep for `prisma.device` finds no writer |
| IoT connectivity and ingestion | HTTPS batches and MQTT (TLS, per-gateway account, LWT status) | `ingest.service.ts`, `mqtt-ingestion.service.ts` |
| Historical telemetry | Monthly-partitioned `telemetry`, rollups, series and latest endpoints | `samples.controller.ts`, `partition-maintenance.ts` |
| Data quality | Per reading: unmapped, source quality, null, non-numeric, out of sensor range, unit mismatch, future timestamp, late arrival, unsynchronised clock, calibration overdue; batch and reading dedupe; sequence gaps | `assurance-core/telemetry.ts` |
| Device disconnection | MQTT LWT to `gateways.status` and `device_status_events`; stale points and silent gateways become instrumentation anomalies (`COMMUNICATION_FAULT`, `STALE`) | `telemetry-message.handler.ts`, `sensor-health.service.ts`, Phase 4 s9 |
| Engineering knowledge | Items, documents, links, search, cited answers | `knowledge/*` |
| Rule engine | Threshold, trend, baseline, multi-parameter, operating-state, event and cycle rules; tenant authoring with four-eyes | `rule-engine.ts`, `rules.controller.ts` |
| Procedures, digital inspections | Builder, versioning, answer logic, field types, evidence | `procedure-builder.*`, `inspections.*` |
| Evidence | Hashed evidence store, content endpoint, integrity tests | `evidence.store.ts`, migration suite §11 |
| Supervisor verification | Four-eyes verify, reject, return; engineering review | `review.service.ts` |
| Anomaly detection | Threshold, trend, baseline, multi-parameter, confidence, review, recurrence | Phase 4 M1–M2 |
| Recommendations | Engine with basis, priority, policy, approval | Phase 4 M4 |
| Alerts | Alert centre, policy, escalation, acknowledgement, contextual priority | Phase 4 M3, Phase 5 M6 |
| FSM work orders | Idempotent requests, workflows (AUTO, APPROVAL), retry, status sync, follow-up | Phase 4 M5 |
| Before/after measurement | `inspection_measurements` with provenance, PRE/DURING/POST/FOLLOW_UP, telemetry windows | Phase 5 M1 |
| Outcome verification | Comparability, comparison, five-way classification, assessments, exceptions | Phase 5 M2–M3 |
| Assurance records | Three separate statuses, hash-chained history, review policy, override preserving the automated result, finalization (seal + SHA-256), reopen, amend | Phase 5 M3 |
| Facility context and schedules | Schedules at four levels, exceptions, affected areas, context evaluation, priority policy | Phase 5 M4–M6 |
| Dashboards | Home counts and service health; assurance dashboard (outcome distribution, effectiveness); condition, alerts, work orders, records pages | `app/(app)/page.tsx`, `assurance/page.tsx` |

## 3. Gap analysis

| Area | Existing implementation | Missing functionality | Required action |
|---|---|---|---|
| IoT integration | Gateways, data points, mappings, HTTPS and MQTT ingestion, LWT status | No API for field devices (manufacturer, model, serial, accuracy) or calibrations, so `CALIBRATION_OVERDUE` can never fire; no component on a mapping; no installation location | Device, calibration and data-point detail API; `component_id` on mappings |
| Sensor commissioning | `devices.commissioning_evidence_id` column only | No commissioning record, checks, reference comparison, verification or status | Commissioning engine (core), append-only records with four-eyes verification, status per data point, invalidation on configuration change |
| Integration health | `/api/health` (process up/down); MQTT status for admins | No view of outbox backlog or failures, silent gateways, stale points, rejection rate, FSM sync failures, scheduler lag | Per-service internal health, one aggregated endpoint, dashboard card |
| Equipment intelligence | Complete for MVP | Commissioning status not visible next to sensor health | Add commissioning status to the sensor-health response (information only) |
| Engineering rules | Complete, four-eyes, sources required | No pilot-level view of what is still unapproved across assets | Pilot commissioning checklist |
| Engineering commissioning approval | Per-item approvals; per-procedure readiness | No checklist across a pilot's assets, no sign-off, no proof that the configuration has not changed since sign-off | Pilot deployment, computed checklist with hash, four-eyes approval, activation refused when the configuration changed |
| Anomaly detection | Complete | Phase 6 data-quality and failure cases not run as one suite | Data-quality scenario |
| FSM integration | Complete against the sandbox | Not run against a customer FSM | External dependency (documented) |
| Digital inspection and offline | Offline outbox, idempotent sync batches, per-item conflict | Not validated live as a scenario (replay, conflict, preserved timestamps, submission after change) | Offline scenario |
| Outcome verification | Engines and API complete (Phase 5) | **Never run live**: Phase 5 scenarios s12–s18 were planned but not written. No service tests for `OutcomeAssuranceService` | Live scenarios for successful, partial, unsuccessful, inconclusive and pending outcomes; fix what they find |
| Context awareness | Engine and API complete (Phase 5) | Never run live | Context prioritisation scenario |
| Dashboard | Counts, service health, assurance analytics | No connected equipment, data-quality problems, pending supervisor verification, outstanding engineering reviews or recurrence on the home view | Extend the home dashboard from existing endpoints plus integration health |
| Pilot KPIs | Nothing | Everything in brief §12.3 | KPI computation from records, each KPI with numerator, denominator and "not measured" reason; append-only snapshots |
| Validation records and defects | Scenario output on the console only | No stored test results or defect register | Validation runs recorded by the scenario runner; defect records with history |
| Demonstration environment | Scenario harness with labelled fixtures | No pilot record marking demonstration data, no demo mapping | Demonstration pilot (kind DEMONSTRATION, data SIMULATED), demo aliases in the runner |
| Physical pilot | Gateway simulator only | No site, sensors, gateways or approved values | **External dependency.** Interfaces and commissioning workflow are built; physical validation is reported as Blocked |

## 4. Technical risks found

1. Phase 5 code paths have unit and database tests but no end-to-end run. Defects are likely and are what Phase 6 week 15 is for.
2. The user's own `pnpm dev` holds the Prisma engine DLL, so `prisma generate` fails while it runs; live tests use an isolated stack on ports 4010–4014 (as in Phase 4).
3. One local tenant only. Tenant isolation was checked in the database and at the FSM boundary, never with two live user tenants.
4. All engineering values in the local tenant are labelled scenario fixtures. No real OEM or design value is available, and none will be invented.
