# FSM integration (Phase 4, Milestone 5)

An approved maintenance recommendation is work. Someone must assign it, schedule it and do it. The HVACtor FSM already does all three, so the assurance platform does not copy any of it. It asks the FSM for a **job**, links that job to the recommendation, the anomaly and an assurance record, and follows what the FSM says about the job.

> The FSM is the system of record for the work. The status shown here is the FSM's own value, as last read. Assurance never invents a work-order lifecycle. A completed FSM job means the work was done. It does not mean the condition is resolved. That follows only from the assurance record's inspection, verification and outcome (Phase 3), and from post-maintenance monitoring (Milestone 6).

Code:

- pure logic: `packages/assurance-core/src/fsm-integration.ts`;
- service: `apps/assurance-service/src/fsm/` (the adapter, the token, the work-order service, the scheduler and the controllers);
- monitoring side: `apps/monitoring-service/src/work-orders/` (anomaly and alert history only);
- contracts: `WORK_ORDER_*`, `FSM_JOB_*` and `FsmIntegrationSettingsDocument` in `packages/assurance-contracts/src/types.ts`, and the `WorkOrderCreated` and `WorkOrderStatusChanged` events in `domain-event.schema.json`;
- local test double: `apps/fsm-sandbox/`.

## What the FSM offers (verified on HVACtor `origin/main`)

| Need | FSM endpoint (job-service unless stated) |
|---|---|
| Create a job | `POST /jobs`. Required: `customerId`, `customerName`, `serviceAddress` (≤300 characters), `title` (≤200). Unknown fields are refused (`forbidNonWhitelisted`). |
| Read a job | `GET /jobs/:id`, with `statusHistory` |
| Find jobs for equipment | `GET /jobs?equipmentId=&limit=` (`search` does not cover tags) |
| Raise the priority | `PATCH /jobs/:id` `{ priority }` |
| Customer name and address | crm-service `GET /customers/:id` and `GET /customers/:id/addresses` |
| Authentication | An HS256 service token signed with the FSM `JWT_SECRET`: `sub: svc:<actor>`, `company_id`, `role`, `svc: true`, `iss`, valid for 120 seconds |

Job statuses (`JobStatus`) are PENDING, SCHEDULED, EN_ROUTE, ON_SITE, COMPLETED, INVOICED, PAID, CANCELLED and ON_HOLD. PAID is terminal, and a CANCELLED job can be reopened to PENDING. Priorities are LOW, NORMAL, HIGH and EMERGENCY. The FSM has **no idempotency key, no webhook and no status event**.

## Workflows (brief §12.2)

A facility manager sets the tenant's **FSM integration settings**: a versioned and append-only document, checked by `checkFsmSettings`:

```json
{ "enabled": true, "fsmCompanyId": "<company id in the FSM>", "creation": { "default": "APPROVAL", "byOutcome": { "URGENT_MAINTENANCE": "AUTOMATIC" } }, "jobTypeId": "<optional>" }
```

| Workflow | What happens after the recommendation is approved |
|---|---|
| AUTOMATIC (A) | A request is queued and attempted at once (actor `system:fsm-workflow`) |
| APPROVAL (B) | A request waits in PENDING_APPROVAL. A maintenance supervisor or facility manager approves or rejects it, and that person is never the requester (four-eyes, enforced by the database) |
| MANUAL (C) | Nothing happens until a supervisor or facility manager asks for the work order, or links an existing FSM job |

CONTINUE_MONITORING never creates a work order, and ENGINEERING_REVIEW is always MANUAL. With no settings, or with `enabled: false`, nothing is ever sent to the FSM. The settings hold organisational choices only. The FSM's address and service secret are deployment configuration (`FSM_*` environment variables) and are never stored in the database.

## Request lifecycle

`work_order_requests.status`: PENDING_APPROVAL → QUEUED → CREATED, or LINKED (covered by an existing job), FAILED, REJECTED or CANCELLED. A FAILED request goes back to QUEUED on a retry. The database guards each transition, the frozen content, the record and the decision. At most one request per recommendation is in flight (a partial unique index).

One creation attempt (`WorkOrdersService.attempt`):

1. Claim the request (`FOR UPDATE`) and take a per-asset advisory lock.
2. **Duplicate check** (`coveringWorkOrder`, brief §12.3). An open FSM job is looked for, in this order: one for the same recommendation, one for the same anomaly and requirement, then one for the same condition (the same asset and requirement). If one exists, the request becomes LINKED to it (`coverReason`). No job is created, and the covering job's priority is raised if this request is more urgent (it is never lowered). Closed, cancelled, completed and follow-up jobs do not count as cover.
3. If an earlier request for the same requirement is still in flight, wait for it rather than race it.
4. **Prepare** the assurance record, the first time only. An unlinked NOT_STARTED record for the recommendation is reused; otherwise a record is issued through the Phase 3 readiness check. The job content (`workOrderContent`) is then frozen on the request with its SHA-256. A retry sends the same content.
5. **Idempotency.** The request's key `mar-wo-<uuid>` goes into the job as the tag `mar:<key>`. Before creating anything, the adapter lists the FSM jobs for the equipment and looks for that tag. A lost response is then linked on the next attempt, not created twice.
6. **Create** the job with `POST /jobs`: customer, service address, title, description, priority, equipment, tags and, optionally, the job type. In one transaction, the link is written, the request becomes CREATED, the recommendation becomes WORK_ORDER_CREATED and a `WorkOrderCreated` event is added to the outbox.
7. **Failure.** A network error, a 5xx, a 408 or a 429 is retried with exponential backoff (30 s doubling, capped at 30 min) up to 8 attempts, then the request is FAILED. A 4xx refusal is FAILED at once, with the FSM's message. A person can retry a FAILED request.

The job content (brief §12.1) is a title of the form `<action>: <recommendation title> (<asset tag>)`. The description names the record, the recommendation, the anomaly, the facility, the equipment, the component, the condition, the severity, the readings with their units, the priority, the recommended action, the reasons, the respond-by time, the requirement and procedure version, the required evidence and the references. It ends with a sentence saying that a completed job does not show recovery. The priority maps ROUTINE and LOW to LOW, MEDIUM to NORMAL, HIGH to HIGH and EMERGENCY to EMERGENCY.

## Linking an existing job

A supervisor or facility manager can link an FSM job that already exists, with a comment of 10 or more characters. The job must be open, on the same equipment, and not linked yet. The link has kind LINKED_EXISTING, and the request has workflow MANUAL and status CREATED.

## Status synchronisation (brief §14)

There is no FSM event to listen to, so `FsmScheduler` (every `FSM_SCHEDULER_SECONDS`, default 30) reads each open link that is due, every 120 s, and compares the job with the synced copy. Each change (STATUS, ASSIGNMENT, SCHEDULE, PRIORITY or COMPLETED_AT) is appended to the work-order history and published as `WorkOrderStatusChanged`. `POST /v1/fsm/events`, authenticated with an FSM service token for the same company, accepts a push from the FSM. The push is only a hint: the job is then read back from the FSM. "Check FSM now" in the UI does the same.

| FSM status | Shown as (phase) | Consequence here |
|---|---|---|
| PENDING | awaiting dispatch | none |
| SCHEDULED | scheduled | none |
| EN_ROUTE, ON_SITE | under maintenance | the anomaly page shows "under maintenance"; the anomaly status does not change |
| ON_HOLD | on hold in the FSM | none |
| COMPLETED, INVOICED | work completed (not yet verified) | the event carries the record's execution, verification, outcome and assurance statuses. **Nothing is resolved.** |
| PAID | work completed | the link is closed (terminal in the FSM) |
| CANCELLED | cancelled in the FSM | a follow-up decision is required; the anomaly is kept as it is |
| (job gone) | — | JOB_MISSING; a follow-up decision is required |

A CANCELLED job reopened in the FSM clears the follow-up flag. When the FSM cannot be reached, the link keeps its last known status, counts `syncFailures`, shows the error, and tries again with backoff. Telemetry and detection never wait for the FSM.

**Follow-up after a cancellation.** A supervisor or facility manager chooses NEW_WORK_ORDER or NO_FURTHER_WORK, with a comment. The link is closed, and a record with no completed work (NOT_STARTED or IN_PROGRESS, not sealed) is cancelled through the record status service. NEW_WORK_ORDER starts a new request under the current settings. The anomaly and its alert are never touched.

## Status separation

| Status | Where | Driven by |
|---|---|---|
| Work-order request | `work_order_requests.status` | this workflow |
| FSM job | `fsm_work_order_links.fsm_status` (one of the nine FSM values; a CHECK constraint) | the FSM only |
| Recommendation | `maintenance_recommendations.status` → WORK_ORDER_CREATED | creation or cover |
| Record execution, verification, outcome | `assurance_records` | the Phase 3 inspection and verification, not the FSM |
| Anomaly, alert | monitoring-service | detection and people; the work order only adds history (WORK_ORDER_LINKED, WORK_ORDER_UPDATED) |

The assessment had planned to derive the record's execution status from the FSM job status. It is not derived (ADR-071). An FSM job can be COMPLETED while the inspection is still open, and both facts are shown side by side.

## Integrity in the database

Migration `20270107000000_fsm_integration`, checked by `db/scripts/verify-migrations.mjs` section 16:

- `work_order_requests`: a tenant trigger; a guard trigger (identity, transitions, decision once from PENDING_APPROVAL, record fixed once set, content frozen, cover set once with LINKED, attempts never decrease); CHECKs (four-eyes, only the APPROVAL workflow is decided, a rejection comment, a CREATED request has a record and content, a LINKED request has a cover); no delete; at most one request in flight per recommendation.
- `fsm_work_order_links`: the FSM status is one of the FSM's values; a follow-up is decided once and only when required, with a person, a time and a comment, and closes the link; a closed link stays closed; the identity is fixed; no delete.
- `work_order_events`: append-only and hash-chained (`seq`, `prev_hash`, `entry_hash`, source USER, SYSTEM, CREATE, POLL or PUSH).
- `fsm_integration_settings`: append-only versions with a change note.

## Events

- `WorkOrderCreated` (assurance → monitoring): kind CREATED, LINKED_EXISTING or COVERED, with the request, link, recommendation, anomaly, asset, workflow, FSM status and priority.
- `WorkOrderStatusChanged` (assurance → monitoring): link, FSM job, FSM status, phase, the list of changes, source POLL or PUSH, whether a follow-up is required, the covered anomalies and, when the work is completed, the record's statuses.

monitoring-service records both on the anomaly and its alert as history only, and deduplicates on the event id.

## API (assurance-service, through the gateway at `/api/assurance`)

| Endpoint | Who |
|---|---|
| `GET /v1/work-orders?view=OPEN\|ATTENTION\|ALL&recommendationId=&anomalyId=&assetId=` | any signed-in user |
| `POST /v1/work-orders/requests` `{ recommendationId, comment? }` | supervisor, facility manager |
| `GET /v1/work-orders/requests/:id` | any |
| `POST /v1/work-orders/requests/:id/decision` `{ decision, comment? }`, `/retry`, `/cancel` `{ comment }` | supervisor, facility manager |
| `POST /v1/work-orders/link` `{ recommendationId, fsmJobId, comment }` | supervisor, facility manager |
| `GET /v1/work-orders/links/:id` | any |
| `POST /v1/work-orders/links/:id/sync` | supervisor, facility manager, HVAC engineer |
| `POST /v1/work-orders/links/:id/follow-up` `{ decision, comment }` | supervisor, facility manager |
| `GET /v1/fsm/settings`, `POST /v1/fsm/settings` `{ document, changeNote }` | read: any; write: facility manager |
| `POST /v1/fsm/events` `{ jobId }` | the FSM (service token) |

asset-service gains `GET /v1/internal/assets/:id/work-order-context` (asset, facility with `customerId` and `addressId`, component), for services only.

## Configuration

| Variable | Meaning |
|---|---|
| `FSM_JOB_SERVICE_URL` | job-service base URL |
| `FSM_CRM_SERVICE_URL` | crm-service base URL (defaults to the job-service URL) |
| `FSM_SERVICE_TOKEN_SECRET` | the FSM's service-token secret (its `JWT_SECRET`) |
| `FSM_TOKEN_ISSUER`, `FSM_TOKEN_ROLE` | token issuer (`tscrm-local`) and role (`dispatcher`) |
| `FSM_TIMEOUT_MS`, `FSM_SCHEDULER_SECONDS` | call timeout and scheduler interval |

When the URL or the secret is missing, requests wait and the UI says that the connection is not configured.

**Pilot prerequisites.** Each asset needs `fsm_equipment_id` set to the real crm equipment id. Each facility needs `customer_id` (and `address_id` for a specific address), so that the job has a customer and a service address.

## Local development: the FSM sandbox

The real FSM needs Auth0 and its own database, so it does not run in this stack. `apps/fsm-sandbox` (port 4090) is a contract test double. It implements only the endpoints above, with the same DTO whitelist, status transitions and token check. Its `/__sandbox` endpoints let a scenario add customers, move a job through its statuses, set a crew, delete a job and inject faults (a 5xx, a timeout, or a lost response after the create). It refuses to start with `NODE_ENV=production`. It is not a second work-order system: switching `FSM_JOB_SERVICE_URL` to the real job-service needs no code change.

```
pnpm fsm:setup                                   # adds FSM_* keys for the sandbox to .env (local only)
pnpm --filter @tscrm/fsm-sandbox dev             # the sandbox on :4090
```

## UI

- **Recommendation page, "FSM work order":** create a work order, link an existing job, approve or reject a request (not your own), retry, cancel, check the FSM now, and record a follow-up. The FSM status and the record statuses are shown apart.
- **Work orders** (`/work-orders`): open, needs attention (awaiting approval, failed, follow-up needed, sync errors) and all. A job page shows what was sent to the FSM, the FSM fields and the hash-chained history.
- **FSM settings** (`/work-orders/settings`): the versions, the connection state, and a new version (facility manager only).
- **Anomaly page:** its FSM jobs, and "under maintenance" while a job is en route or on site.

## Not in this milestone

FSM checklist templates per procedure version, and importing FSM photos and checklist completions as evidence, are later work (doc 10 §5). Post-maintenance monitoring, recurrence windows and the condition timeline are in Milestone 6. An idempotency key in job-service itself would remove the remaining small race in the tag search. That is an additive change to the FSM, outside this repository.
