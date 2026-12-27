# 16. Development roadmap (16 weeks)

**Status:** Schema-design completed (plan). Much of the week 1–2 foundation was delivered in Phase 1 (see 18 §P).

**Assumed team (provisional):** BE1, BE2 = backend engineers; FE = frontend/mobile engineer; ENG = HVAC engineer (0.5 FTE, review and approvals); PM = product manager / QA (0.5 FTE); OPS = platform/DevOps (part-time, from the existing FSM team). If the team differs, scale durations; the dependency order still holds.

## 1. Phases and exit criteria

| Weeks | Theme | Exit criteria |
|---|---|---|
| 1–2 | Foundation | `assurance-service` boots on Cloud Run staging; migrations applied to a staging Supabase project; CI runs `pnpm verify` |
| 3–5 | IoT + equipment intelligence | Bench gateway uploads batches end to end; outage replay and duplicates tested; asset readiness API returns gaps |
| 6–8 | Knowledge + digital inspection | A technician completes the filter procedure offline in the app, syncs, record shows complete evidence |
| 9–11 | Anomaly detection + FSM integration | Simulated telemetry → anomaly → supervisor approval → exactly one FSM job → status sync |
| 12–13 | Outcome verification + context | Full cycles reach ASSURED and NOT_ASSURED with the real engine; sealed snapshot verifies |
| 14–16 | Integration, pilot, validation | Pilot go/no-go (15 §4) met; first live cycles sealed; pilot measures collected |

## 2. Prioritised tasks

P1 = on the critical path to the pilot; P2 = needed for the pilot but can slip a week; P3 = nice to have in the 16 weeks.

| ID | Wk | Task | Pri | Owner | Depends on | Est. |
|---|---|---|---|---|---|---|
| T01 | 1 | Branch from FSM `origin/main`; move `packages/assurance-*`, `db/` into the monorepo; turbo pipeline; CI `pnpm verify` | P1 | BE1 | — | 3 d |
| T02 | 1 | Staging Supabase project access, `ASSURANCE_*` env vars, Cloud Run service account, Nginx route | P1 | OPS | — | 2 d |
| T03 | 1–2 | Scaffold `apps/assurance-service` (NestJS, Prisma client, `JwtAuthGuard`, `AssuranceRoleGuard`, health, error envelope, idempotency middleware) | P1 | BE1 | T01 | 5 d |
| T04 | 2 | `prisma migrate deploy` on staging; restore test of the empty schema | P1 | BE2, OPS | T02 | 1 d |
| T05 | 2 | Engineering review kick-off: templates, rules, procedures (DRAFT → review comments) | P1 | ENG, PM | — | ongoing |
| T06 | 3 | Asset APIs: enable assurance (E2), detail (E3), readiness (E4); crm adapter `getEquipment/getLocation` | P1 | BE1 | T03 | 5 d |
| T07 | 3–4 | Engineering values APIs (E5) + approvals (E6) + `configuration_changes` hash chain | P1 | BE2 | T03 | 6 d |
| T08 | 3–4 | Telemetry ingestion (E7): auth, quality, idempotency, partition job, rollup job | P1 | BE1 | T03 | 6 d |
| T09 | 4 | Gateway hardware platform decision | P1 | ENG, PM | site survey | 2 d |
| T10 | 4–5 | Gateway agent prototype: Modbus RTU/TCP + BACnet read-only, buffer, batch upload, health | P1 | BE2 | T08, T09 | 8 d |
| T11 | 5 | IoT provisioning APIs (E23), mapping with unit checks | P2 | BE1 | T08 | 3 d |
| T12 | 6 | Content release loader (versions + sha256), platform vs tenant resolution | P1 | BE2 | T07 | 3 d |
| T13 | 6–7 | Inspection API (E13–E16): frozen forms, append-only responses/measurements, evidence with server-side sha256 | P1 | BE1 | T12 | 7 d |
| T14 | 6–8 | Technician app inspection component + MMKV outbox replay | P1 | FE | T13 | 10 d |
| T15 | 7 | FSM checklist fallback (`ensureChecklistTemplate`, completions parser) | P2 | BE2 | T12 | 3 d |
| T16 | 8 | Pilot site agreement and survey; hardware quotes requested | P1 | PM, ENG | — | ongoing |
| T17 | 9–10 | Condition-monitoring worker: operating mode, `requiredData` loading, evaluation, anomaly state, alerts, outbox relay | P1 | BE1 | T08, T12 | 8 d |
| T18 | 9–10 | Recommendations queue + approve → record + FSM job (E10, E11); job-service adapter; idempotency fallback | P1 | BE2 | T06, T13 | 7 d |
| T19 | 10 | Additive `Idempotency-Key` support in job-service `POST /jobs` (FSM change, reviewed by FSM owners) | P2 | BE2 | T18 | 2 d |
| T20 | 9–11 | Admin pages: Dashboard, Equipment Intelligence, Condition Monitoring, IoT Devices | P1 | FE | T06, T17 | 10 d |
| T21 | 11 | FSM status sync (poll; E22 if job-service events available) | P1 | BE2 | T18 | 2 d |
| T22 | 12 | Verification service: submission, telemetry-window job, supervisor review, engineering review, sealing (E16–E19) | P1 | BE1 | T13, T17 | 6 d |
| T23 | 12–13 | Context: schedules, occupancy resolution, criticality, prioritisation policy (E24) | P2 | BE2 | T06 | 5 d |
| T24 | 12–13 | Admin pages: Maintenance Assurance record, Knowledge, Context; Procedure Builder (read + edit DRAFT) | P2 | FE | T22, T12 | 8 d |
| T25 | 12–13 | Installation and commissioning at pilot site (qualified contractor, permit-to-work) | P1 | ENG, PM (contractor) | T16, quotes | 2 wk |
| T26 | 12–13 | Configuration sprint: OEM values, limits, settings for pilot assets; approvals | P1 | ENG | T07, T25 | 1–2 wk |
| T27 | 14 | Security review: gateway auth, tenant isolation tests, storage policies, RLS decision (ADR-012) | P1 | BE1, OPS | T22 | 3 d |
| T28 | 14 | Load test ingestion at 10× pilot volume; partition and rollup jobs under load | P2 | BE2 | T08 | 2 d |
| T29 | 14 | Shadow mode at pilot site | P1 | PM, ENG | T25, T26 | 1 wk |
| T30 | 15–16 | Live pilot, weekly reviews, fixes | P1 | all | T29 | 2 wk |
| T31 | 16 | Operations runbook, pilot report template, Phase 3 backlog | P2 | PM | T30 | 3 d |

## 3. Critical-path dependencies

1. **Engineering reviewer from week 2** (T05, T26). Without approved values, rules stay NOT_EVALUABLE and procedures are not issuable.
2. **Pilot site and hardware** (T16 → quotes → T25 in weeks 12–13). Mitigation: start with BMS/VFD-only points.
3. **Staging environment** (T02) in week 1.
4. **Gateway platform decision** (T09) by week 4.
5. **FSM owners' review** for the small additive job-service change (T19) and the technician-app change (T14).

## 4. Deferred beyond the 16 weeks

External FSM adapter (partner-API / MEP canonical); pgvector retrieval and AI-drafted explanations; failure-mode diagnostics; additional equipment types; PDF export; RLS hardening (if not adopted in T27); rule-evaluation partitioning; mTLS device certificates; MQTT option.
