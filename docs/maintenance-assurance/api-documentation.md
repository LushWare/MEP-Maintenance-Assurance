# API documentation (Phase 4)

These are the HTTP endpoints added or extended in Phase 4, as served through the API gateway. Each service also publishes its full, generated OpenAPI description at `http://<service>/docs` (for example `http://127.0.0.1:4003/docs` for monitoring-service). Generated documentation is the reference for request and response bodies. This page says what each endpoint is for and who may call it.

## Conventions

- **Base URL.** The gateway (`API_GATEWAY_URL`, local `http://127.0.0.1:4000`) proxies `/api/asset`, `/api/telemetry`, `/api/monitoring` and `/api/assurance` to the services.
- **Authentication.** `Authorization: Bearer <Supabase access token>`. The tenant is the token's `app_metadata.company_id`, and the roles are `app_metadata.assurance_roles`. No endpoint takes a tenant id from the request. Two exceptions: telemetry uses `Authorization: Gateway <credential>`, and the FSM push uses an FSM service token.
- **Roles.** TECHNICIAN, MAINTENANCE_SUPERVISOR, HVAC_ENGINEER, FACILITY_MANAGER and SYSTEM_ADMIN. "Any" means any signed-in user of the tenant. See [security-and-permissions.md](security-and-permissions.md).
- **Errors.** 400 for invalid input (with the reasons), 401 for no or a bad token, 403 for the wrong role (or the same person where four-eyes applies), 404 for not found in this tenant (another tenant's ids are also 404), 409 for a state conflict (for example, already decided, or not resolvable yet), 422 for a document that fails its schema or checks (with `issues`), and 502 or 503 when a dependency is down.
- **Decisions.** Every approve or reject endpoint records the decider and the time. A rejection needs a comment of 10 or more characters, and an approval by the author is refused.

## Detection and condition (monitoring-service, `/api/monitoring/v1`)

| Endpoint | Who | Purpose |
|---|---|---|
| `POST /assets/:assetId/evaluate` | supervisor, engineer | Evaluate the asset now (the scheduler and telemetry do this too) |
| `GET /assets/:assetId/condition` | any | Overall condition, operating mode and state, sensor health, open anomalies, last outcome per rule |
| `GET /assets/:assetId/detection-readiness` | any | Which rules can be evaluated on this asset, and what is missing (values, mappings, approval) |
| `GET /assets/:assetId/sensor-health` | any | Per data point: OK, STALE, NO_DATA, COMMUNICATION_LOST, SENSOR_FAULT, DATA_QUALITY, CALIBRATION_OVERDUE |
| `GET /rules` | any | The rule catalogue: platform and tenant rules with every version, status and change note |
| `GET /rules/:ruleKey` | any | The newest document of a rule key (tenant copy first) |
| `POST /rules/:ruleKey/adopt` | engineer | Copy a platform rule into the tenant, IN_REVIEW |
| `POST /rules/:ruleKey/versions` `{ document, changeNote }` | engineer | **New in M7.** Write a tenant rule version (DRAFT document, schema-checked, same rule type as the key), stored IN_REVIEW |
| `POST /rule-versions/:id/test` | engineer | Replay a version over recorded telemetry (simulation, raises nothing) |
| `POST /rule-versions/:id/decision` `{ decision, comment? }` | engineer, not the author | Approve or reject a rule version |
| `POST /assets/:assetId/baselines` `{ parameterKey, kind, from, to, operatingMode?, runningOnly?, rationale }` | engineer | Calculate a baseline from telemetry, stored IN_REVIEW |
| `GET /assets/:assetId/baselines`, `GET /baselines/:id`, `GET /baselines/:id/compare?from&to` | any | Baselines, and a period compared with one |
| `POST /baselines/:id/decision` | engineer, not the calculator | Approve or reject a baseline |
| `GET /anomalies?status&assetId&category&detectionMethod&severity&kind&confidence&review` | any | Anomalies (open by default). `kind=equipment\|instrumentation` |
| `GET /anomalies/:id` | any | The anomaly with evidence, rule version, history (hash chain checked), alerts and earlier occurrences |
| `POST /anomalies/:id/acknowledge` | supervisor, engineer, facility manager | Acknowledge |
| `POST /anomalies/:id/review` `{ outcome, notes? }` | engineer, supervisor | CONFIRMED, INCONCLUSIVE or FALSE_POSITIVE (dismisses an open anomaly) |
| `GET /anomalies/:id/lifecycle` | any | **M6.** Anomaly, alert and monitoring entries of the whole lifecycle |
| `POST /anomalies/:id/resolve-by-maintenance` `{ sessionId, note }` | engineer, supervisor | **M6.** Resolve after APPARENTLY_RECOVERED **and** a VERIFIED record; otherwise 409 |

## Alerts (monitoring-service)

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /alerts?status&stage&severity&kind&assetId&groupKey&assigned`, `GET /alerts/groups` | any | Alert centre lists |
| `GET /alerts/:id`, `GET /alerts/:id/history` | any | Detail and hash-chained history |
| `POST /alerts/:id/acknowledge`, `/assign`, `/comments`, `/escalate` | technician, supervisor, engineer, facility manager | Alert handling |
| `POST /alerts/:id/resolve`, `/close` | supervisor, engineer, facility manager | Resolve (with a resolution) and close |
| `GET /alert-notifications/mine`, `GET /alert-responders` | any | In-app notifications; who can respond |
| `GET /alert-policy`, `POST /alert-policy` | read any; write facility manager, supervisor | Acknowledgement and escalation timing (tenant policy) |

## Monitoring after maintenance (monitoring-service, `/api/monitoring/v1/post-maintenance`)

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /sessions?assetId&anomalyId&status`, `GET /sessions/:id` | any | Sessions with window, counts, outcome and verification status |
| `POST /sessions/:id/check` | engineer, supervisor | Look at a session now (the scheduler does this every `POST_MAINTENANCE_SCHEDULER_SECONDS`) |
| `GET /policy` | any | The policy in force and every version |
| `POST /policy` `{ document, changeNote }` | engineer | Propose a version (every value required, no defaults) |
| `POST /policy/:id/decision` | engineer, not the proposer | Approve or reject |

## Recommendations (assurance-service, `/api/assurance/v1`)

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /recommendations?status&outcome&path&source&assetId&anomalyId`, `GET /recommendations/:id`, `GET /recommendations/:id/history` | any | Lists, detail with the basis (trigger, evidence, priority reasons), and history |
| `POST /recommendations` | technician, supervisor, engineer | A manual recommendation (with priority reason) |
| `POST /recommendations/:id/decision` | the role the recommendation names as approver (supervisor, or engineer for an engineering review) | Approve or reject; approval starts the tenant's work-order workflow |
| `POST /recommendations/:id/inspection-request`, `/priority`, `/requirement` | supervisor, engineer | Ask for an inspection first, change the priority (with a reason), link a requirement |
| `GET /recommendation-policy`, `POST /recommendation-policy` | read any; write facility manager, supervisor | Outcome by severity, low-confidence handling, escalation |

## Work orders and the FSM (assurance-service)

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /work-orders?view=OPEN\|ATTENTION\|ALL&recommendationId&anomalyId&assetId` | any | Requests and FSM links |
| `POST /work-orders/requests` `{ recommendationId, comment? }` | supervisor, facility manager | Ask for a work order (Workflow C, or B for a second person to approve). Refused when no requirement says what the work is |
| `GET /work-orders/requests/:id` | any | Request detail |
| `POST /work-orders/requests/:id/decision`, `/retry`, `/cancel` | supervisor, facility manager | Approve or reject (not your own), retry FAILED, cancel |
| `POST /work-orders/link` `{ recommendationId, fsmJobId, comment }` | supervisor, facility manager | Link an existing FSM job |
| `GET /work-orders/links/:id` | any | The FSM job as last synced, what was sent, history, and the record with its **pinned procedure** (key, version, document hash, acceptance criteria, triggering rule) |
| `POST /work-orders/links/:id/sync` | supervisor, facility manager, engineer | Read the job from the FSM now |
| `POST /work-orders/links/:id/follow-up` `{ decision, comment }` | supervisor, facility manager | After a cancellation or a missing job |
| `GET /fsm/settings` | any | Settings versions and whether the connection is configured |
| `POST /fsm/settings` `{ document, changeNote }` | facility manager | A new settings version |
| `POST /fsm/events` `{ jobId }` | the FSM (service token, no user) | Push hint: the job is read back from the FSM |

## Lifecycle (assurance-service)

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /lifecycle?anomalyId=` | any | **M6.** Recommendations, work-order requests and links, and records (with procedure version and inspections) for an anomaly, as time-ordered entries. The anomaly page joins it with the monitoring lifecycle |

## Telemetry (telemetry-service, `/api/telemetry/v1`; unchanged in Phase 4)

| Endpoint | Who | Purpose |
|---|---|---|
| `POST /gateways` `{ facilityId, serialNumber, name, mqtt? }` | system admin, supervisor, engineer | Provision a gateway; the credential is returned once |
| `POST /gateways/:id/data-points`, `POST /data-points/:id/mappings` | system admin (data points only), supervisor, engineer | Data points (with sensor range and stale-after time) and their mapping to asset parameters (the unit must match) |
| `POST /telemetry/batches` | gateway credential | Batch uplink (`hvactor.telemetry.batch/v1`), idempotent per batch and reading |
| `GET /assets/:assetId/latest`, `GET /assets/:assetId/series` | any | Latest values and time series |

## Example: from detection to work order

```http
GET  /api/monitoring/v1/anomalies?assetId=<asset>                      → the ACTIVE anomaly
GET  /api/assurance/v1/recommendations?assetId=<asset>                 → PROPOSED, with anomalyId
POST /api/assurance/v1/recommendations/<id>/decision {"decision":"APPROVED","comment":"…"}
GET  /api/assurance/v1/work-orders?view=ALL&recommendationId=<id>      → workOrders[0].fsmJobNumber (AUTOMATIC)
                                                                         or requests[0].status = PENDING_APPROVAL (APPROVAL)
GET  /api/monitoring/v1/post-maintenance/sessions?anomalyId=<anomaly>  → after completion: OBSERVING, then CONCLUDED
```

The Phase 4 scenario scripts (`scripts/scenarios/s6`–`s11`) use exactly these calls and are a working example of each flow.


---

# Phase 5 endpoints

Through the gateway. Roles are in brackets. All other reads are open to any signed-in role of the tenant.

## assurance-service (`/api/assurance`)

| Endpoint | Purpose |
|---|---|
| `POST /v1/records/:id/inspection/work` [field roles] | mark work STARTED / COMPLETED |
| `POST /v1/records/:id/inspection/follow-up-measurements` [technician, supervisor, engineer] | follow-up observation (manual or telemetry); re-evaluates |
| `GET /v1/acceptance-criteria-sets`, `GET /:id` | sets, versions, problems, records pinning them |
| `POST /v1/acceptance-criteria-sets`, `POST /:id/versions`, `POST /versions/:vid` [engineer] | create set, next draft, edit draft |
| `POST /versions/:vid/submit`, `/decision`, `/retire` [engineer] | workflow (four eyes) |
| `POST /versions/:vid/preview` | criteria resolved for a procedure and configuration |
| `GET /v1/outcome-assurance/dashboard` | dashboard and effectiveness |
| `GET /v1/outcome-assurance/assets/:assetId` | an asset's assurance history |
| `GET /v1/outcome-assurance/records/:id` | outcome view (stage, assessment, before/after pairs, review, decisions with chain check, exceptions, served areas) |
| `POST /v1/outcome-assurance/records/:id/decisions` [supervisor, engineer] | APPROVE, REJECT, OVERRIDE (engineer), REQUEST_MEASUREMENTS, AMEND |
| `POST …/records/:id/finalize` [supervisor, engineer] | seal |
| `POST …/records/:id/reopen` [supervisor, engineer, facility manager] | reopen (decision + follow-up) |
| `POST …/records/:id/area-check` [field roles, facility manager] | served-area compliance and AREA_REQUIREMENT_NOT_MET exceptions |
| `GET …/exceptions`, `POST …/exceptions/:id/close` | exception queue; resolve or waive |
| `GET/POST …/review-policy` [POST: facility manager, supervisor] | review policy versions |

## asset-service (`/api/asset`)

| Endpoint | Purpose |
|---|---|
| `GET /v1/area-profile-templates` | area profile templates |
| `GET /v1/facilities/:id/context`, `POST /v1/facilities/:id/profile` [admin, manager, supervisor, engineer] | facility context and profile |
| `GET /v1/areas`, `POST /v1/buildings/:id/areas`, `GET/POST /v1/areas/:id` | areas |
| `POST /v1/areas/:id/criticality` [engineer, facility manager] | criticality assessment with rationale |
| `POST /v1/areas/:id/environmental-requirements`, `POST /v1/environmental-requirements/:id/{submit,decision,retire}` [engineer] | requirements (four eyes) |
| `POST /v1/areas/:id/measurements` [technician, supervisor, engineer, manager] | area reading |
| `GET /v1/assets/:id/context`, `GET /v1/assets/:id/context-evaluation?severity=&at=` | contextual equipment profile and evaluation |
| `POST /v1/assets/:id/areas`, `POST /v1/area-links/:id/end` [manager, supervisor, engineer] | equipment–area links |
| `POST /v1/assets/:id/dependencies`, `POST /v1/dependencies/:id/end` [manager, supervisor, engineer] | dependencies (no cycles) |
| `GET/POST /v1/schedules`, `POST /v1/schedules/:id/exceptions`, `/status` [admin, manager, supervisor] | schedules at every level |
| `GET/POST /v1/context-priority-policies`, `POST /:id/decision` [manager, supervisor, engineer] | context priority policy (four eyes) |

Internal (service tokens only): `GET /v1/internal/assets/:id/context-evaluation`, `/v1/internal/assets/:id/area-compliance`, `/v1/internal/assets-summary`.

## monitoring-service (`/api/monitoring`)

| Endpoint | Purpose |
|---|---|
| `POST /v1/alerts/:id/context` [field roles, manager] | assess contextual priority now |
| internal `GET /v1/internal/assets/:id/measurement-health` | open sensor faults and operating state, for outcome verification |
