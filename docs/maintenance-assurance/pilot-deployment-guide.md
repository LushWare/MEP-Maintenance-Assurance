# Pilot deployment guide (Phase 4)

This guide takes the Phase 4 MVP from a working local stack to a controlled pilot at one facility. The pilot's purpose, scope, success measures and timeline are in [15-mvp-pilot-plan.md](15-mvp-pilot-plan.md). This guide is the technical and operational checklist. It sets no engineering value: every limit, setting, baseline, rule, procedure and policy used in the pilot is entered and approved by the pilot's own engineers.

## 1. Readiness summary

| Area | State at the end of M7 |
|---|---|
| Detection (threshold, trend, baseline, multi-parameter, sensor health) | Implemented and validated live (scenarios 6–9) |
| Alert centre | Implemented; in-app notifications only |
| Recommendations | Implemented; every recommendation needs a person's approval |
| FSM work orders and synchronisation | Implemented against the FSM contract; validated on the sandbox, **not yet against a live FSM** |
| Inspection and verification on the pinned procedure | Implemented (Phase 3), linked to the work order (M6) |
| Monitoring after maintenance | Implemented; needs an approved tenant policy |
| Platform engineering content | DRAFT and illustrative by design. The pilot tenant adopts and approves what it uses. |
| Instrumentation work orders | Gap: no approved instrumentation requirement or procedure exists yet (section 8) |

## 2. Environments

| Component | Pilot hosting (doc 19) | Notes |
|---|---|---|
| api-gateway, asset, telemetry, monitoring, assurance services | Container platform (Cloud Run or equivalent), one instance each | The evaluation, FSM and post-maintenance schedulers run inside monitoring-service and assurance-service. Keep **one instance** of each for the pilot (minimum and maximum 1), so that no scheduler pass runs twice; scaling out is a post-pilot change |
| Web app | Next.js host | `NEXT_PUBLIC_SUPABASE_*`, `API_GATEWAY_URL` |
| Database and auth | Supabase project (Postgres 15+), schema `assurance` | Separate project from development; point-in-time recovery on |
| Redis | Managed Redis | Required: without it events stay PENDING and recommendations, work orders and monitoring after maintenance do not follow detection |
| MQTT broker (if gateways use MQTT) | Mosquitto with TLS (doc 20) | HTTPS uplink works without it |
| Evidence, documents, reports | Object storage (`EVIDENCE_DIR`, `DOCUMENT_DIR`, `REPORTS_DIR`) | Content-addressed by SHA-256 |
| FSM | The customer's HVACtor FSM (job-service, crm-service) | Reached over HTTPS with a service token |

The `fsm-sandbox` is for development and tests only. It refuses to start with `NODE_ENV=production`.

## 3. Configuration

Set in each service's environment. Secrets go in the platform's secret store, never in the repository or the database.

| Variable | Pilot value |
|---|---|
| `NODE_ENV` | `production` |
| `ALLOW_DRAFT_SIMULATION` | `false`: the services refuse to start in production otherwise |
| `ASSURANCE_DATABASE_URL`, `ASSURANCE_DIRECT_DATABASE_URL` | Pilot database (pooled, and direct for migrations) |
| `SUPABASE_URL`, keys | Pilot Supabase project |
| `REDIS_URL` | Managed Redis (TLS) |
| `FSM_JOB_SERVICE_URL`, `FSM_CRM_SERVICE_URL` | The customer's FSM |
| `FSM_SERVICE_TOKEN_SECRET` | The FSM's `JWT_SECRET`, shared through the secret store with the FSM owner |
| `FSM_TOKEN_ISSUER`, `FSM_TOKEN_ROLE` | As the FSM expects (defaults `tscrm-local`, `dispatcher`; confirm with the FSM owner) |
| `ASSURANCE_WEB_URL` | The pilot web URL (record link in FSM job descriptions) |
| `MONITORING_EVALUATION_INTERVAL_SECONDS` | Default 300 (platform timing, not an engineering value) |
| `POST_MAINTENANCE_SCHEDULER_SECONDS` | Default 60 |
| `FSM_SCHEDULER_SECONDS`, `FSM_SYNC_SECONDS` | Defaults 30 and 120 |
| `MQTT_*` | Only if the gateways use MQTT (doc 20) |
| `KNOWLEDGE_ANSWER_PROVIDER` | `none` unless the customer agrees to the model provider (doc 26 §4) |

## 4. Deployment steps

1. **Database.** `pnpm db:migrate` against the pilot database (direct URL). Then `pnpm db:status`, which must show all 16 migrations applied, `20270109000000_tenant_rule_authoring` last.
2. **Build and deploy** the five services and the web app from one tagged commit, after `pnpm verify` passes on that commit.
3. **Health.** `GET /health` on the gateway and each service. Each reports whether its database is reachable and whether Redis is configured.
4. **Users.** Create the pilot users in Supabase with `app_metadata.company_id` and `assurance_roles`: at least two HVAC engineers (four-eyes), one supervisor, one facility manager and the technicians. `seed:dev` is for local Supabase only and must not be used.
5. **FSM connection.** The facility manager opens *Work orders → FSM settings*, checks that "connection configured" is shown, and saves `{ enabled: false, fsmCompanyId: <the customer's FSM company> }` first. Enable later (step 9).

## 5. Tenant configuration (by the pilot's people, in the app)

In this order. Every item is proposed by one person and approved by another where the platform requires it.

1. **Facility and assets.** Register each asset from its template. Set `fsm_equipment_id` to the FSM's equipment id, and the facility's `customer_id` (and `address_id`) to the FSM customer.
2. **Source documents.** Register the OEM manuals, filter datasheets and pump curves; an engineer approves them.
3. **Engineering values per asset.** Limits, settings (including `assessment.start_up_settle_seconds` and the assessment frequencies) and OEM specifications, proposed by engineer A and approved by engineer B, each citing its source. *Detection readiness* on each asset must show no blocking gap.
4. **Gateways and mappings.** Provision each gateway (the credential is shown once). Create data points with the sensor's physical range and a stale-after time, and map them to the asset parameters (units must match). Check *Sensor health*: every mandatory point OK.
5. **Rules.** Adopt the platform rules the pilot uses, or write tenant versions (`POST /rules/:key/versions`) with the pilot's windows and persistence. A second engineer approves each one. Test each rule with replay over the commissioning data before approval.
6. **Baselines** (for trend or deviation rules). After commissioning, calculate a COMMISSIONING baseline over a period of normal running. A second engineer approves it.
7. **Policies.**
   - Alert policy (acknowledgement and escalation timing): supervisor or facility manager.
   - Recommendation policy (outcome by severity, low-confidence handling): supervisor or facility manager.
   - Post-maintenance monitoring policy (window, minimum evaluations, evaluable share, recurrence window): engineer A proposes, engineer B approves. **Without it no observation concludes.**
8. **Procedures.** Adopt and publish the four MVP procedures as tenant versions with the pilot's references. Check *Readiness* for each asset.
9. **FSM workflow.** The facility manager sets `enabled: true` and the workflow. **APPROVAL is recommended for the pilot start**: a second person approves each work order before the FSM sees it. Move to AUTOMATIC per outcome later, if the pilot agrees.

## 6. Go-live sequence

| Stage | What runs | Exit criterion |
|---|---|---|
| Shadow (W14) | Detection, alerts and recommendations. FSM `enabled: false`. | Engineers review every anomaly (confirm or false positive); NOT_EVALUABLE reasons resolved |
| Live, approval workflow (W15–16) | Approved recommendations go to the FSM after a second approval | First cycles reach VERIFIED; sessions conclude with an outcome |
| Steady (extension) | As agreed: AUTOMATIC for selected outcomes | Pilot measures collected (doc 15 §6) |

## 7. Operations

- **Daily.** Alert centre: open and overdue alerts. *Work orders → Needs attention*: awaiting approval, FAILED, follow-up needed, sync errors. *Sensor health*: instrumentation anomalies.
- **Weekly.** Engineer review of false positives and of `INSUFFICIENT_DATA` outcomes after maintenance. Rule or policy changes go through four-eyes versions, never edits.
- **Monitoring the platform.** Service health endpoints; outbox rows not PUBLISHED (`SELECT status, count(*) FROM assurance.outbox_events GROUP BY 1`); FSM `sync_failures` on links; telemetry rejections (`GET /api/telemetry/v1/rejections`).
- **Backups.** Supabase point-in-time recovery; object-storage versioning for evidence and reports (doc 14 §12).
- **Incidents.** If the FSM is unreachable, detection and alerts continue. Requests stay QUEUED and are retried, and links show the last known status. If Redis is down, events wait in the outbox and are delivered when it returns. Nothing is lost, because the outbox is in the database.

## 8. Known limitations for the pilot

| Limitation | Effect | Workaround |
|---|---|---|
| No approved instrumentation requirement or procedure in content | An instrument-check recommendation cannot become an FSM work order (refused: no requirement says what the work is) | The supervisor creates the FSM job by hand and links it, or the pilot engineers write and approve an instrumentation requirement and procedure |
| Validated against the FSM sandbox only | Contract differences with the customer's FSM would show at go-live | Run the M5 probe flow against the customer's FSM staging before enabling (section 9) |
| No external notification channel | Alerts are in-app only | The supervisor checks the alert centre; `ConditionAlert*` events are ready for a channel |
| FSM has no status events | Status lags by up to `FSM_SYNC_SECONDS` | A push from the FSM (when available) is accepted as a hint |
| Outcome assurance from pre and post measurements | Phase 5 | Monitoring after maintenance records observations only |

## 9. Pre-pilot acceptance checklist

- [ ] `pnpm verify` passes on the release commit; `pnpm db:verify` passes.
- [ ] Migrations applied to the pilot database; `db:status` is clean.
- [ ] `ALLOW_DRAFT_SIMULATION=false`, `NODE_ENV=production`; the services start.
- [ ] Against the customer's FSM **staging**: create a job (APPROVAL workflow), sync assignment and status, complete, cancel and follow up. This is the M5 probe flow.
- [ ] Each asset: detection readiness shows no blocking gap; sensor health is OK on mandatory points; the procedure readiness is issuable.
- [ ] Rules, baselines and the post-maintenance policy are approved by a second engineer, and each rule was replayed on commissioning data.
- [ ] Users and roles: at least two engineers, a supervisor, a facility manager and the technicians, each with only the roles they need.
- [ ] Technicians trained on the inspection form (and the offline mode).
- [ ] A rehearsal of scenarios 6 and 8 on a staging tenant with the pilot's real values (not the test fixtures).
- [ ] Rollback: the previous release tag can be redeployed. Migrations are additive, so the older services run on the newer schema.


---

# Phase 5 additions to the pilot checklist

1. **Migrations:** `pnpm db:migrate` applies `20270110000000_outcome_verification` and `20270111000000_context_awareness`. Run it before restarting the services.
2. **Context first:** record the facility profile, buildings, areas (type, purpose, compliance-critical), area criticality assessments with rationale, equipment–area links (role, coverage) and dependencies. Then add schedules at the facility or building level, plus area exceptions.
3. **Environmental requirements:** the pilot's engineers enter each from a cited source and a second engineer approves it. No value is pre-loaded.
4. **Acceptance criteria sets** (optional): engineers write and approve them. Without one, records use their procedure's criteria.
5. **Review policy:** decide who approves outcomes (for example `{"byCriticality":{"CRITICAL":"DUAL","HIGH":"ENGINEER"}}`). Leave `autoFinalizeSuccessful` off for the pilot.
6. **Context priority policy** (optional): propose it and have a second person decide. Without one, alert priority follows severity.
7. **Settings:** `ALERT_CONTEXT_REASSESS_SECONDS` (monitoring, default 900) and `VERIFICATION_WINDOW_CHECK_SECONDS` (assurance, default 300; it also drives auto-finalization).
8. **Check:** `/assurance` loads, a record's outcome page shows before/after values after pre and post measurements, an alert shows a contextual priority within one alert tick, and `/assets/:id/context` lists the affected areas.
