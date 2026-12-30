# Work-order synchronisation (Phase 4)

This document covers one question: how the assurance platform and the HVACtor FSM stay consistent about a work order once it exists. Creation, the three workflows, duplicate prevention and the job content are in [fsm-integration.md](fsm-integration.md). What happens to the condition after the work is in [post-maintenance-monitoring.md](post-maintenance-monitoring.md).

> **One owner for each fact.** The FSM owns the job: its status, crew, schedule, priority and completion time. Assurance owns the assurance record: inspection, evidence, verification and outcome. Monitoring owns the anomaly and its alert. Synchronisation copies the FSM's facts into assurance and never writes them back, apart from raising a priority (see below). No status of one owner is derived from another's (ADR-071).

## What is synchronised, and in which direction

| Fact | Direction | Where it is kept here | Notes |
|---|---|---|---|
| Job created (id, number) | assurance → FSM (create), then FSM → assurance | `fsm_work_order_links` | Idempotent through the job tag `mar:<request key>` |
| Job status (9 FSM values) | FSM → assurance | `fsm_work_order_links.fsm_status` | CHECK: only FSM values |
| Assigned technician, crew | FSM → assurance | `assigned_to_id`, `assigned_to_name`, `crew_user_ids` | |
| Scheduled start and end | FSM → assurance | `scheduled_start`, `scheduled_end` | |
| Priority | FSM → assurance; raised by assurance when a more urgent request is covered | `fsm_priority` | Assurance never lowers a priority |
| Completion time | FSM → assurance | `fsm_completed_at` | Starts monitoring after maintenance |
| Inspection, evidence, verification | assurance only | `assurance_records`, inspection tables | Not sent to the FSM in the MVP (FSM checklist import is later work) |
| Anomaly and alert | monitoring only | `anomalies`, `alerts` | The work order adds history entries only |

## How a change arrives

The FSM has no webhook and no status event (verified on HVACtor `origin/main`). Synchronisation therefore polls, and accepts a push as a hint.

1. **Poll.** `FsmScheduler` runs every `FSM_SCHEDULER_SECONDS` (default 30 s). It reads each open link whose next sync is due (`FSM_SYNC_SECONDS`, default 120 s) with `GET /jobs/:id`.
2. **Push (hint).** `POST /api/assurance/v1/fsm/events { jobId }`, signed with an FSM service token for the tenant's FSM company. The payload is not trusted: the job is read back from the FSM exactly as in a poll. A token signed with another secret is refused (403). A valid token for another FSM company changes nothing (`synced: 0`). Scenario 11 checks both.
3. **On demand.** "Check FSM now" (`POST /v1/work-orders/links/:id/sync`; supervisor, facility manager, HVAC engineer).

Each read is compared with the last synced copy (`syncChanges`). Each difference is one change: STATUS, ASSIGNMENT, SCHEDULE, PRIORITY or COMPLETED_AT. Every change is appended to the link's hash-chained `work_order_events` (source POLL or PUSH) and published once as `WorkOrderStatusChanged`, together with the phase. An unchanged job produces nothing.

## What a change does elsewhere

| FSM change | assurance | monitoring |
|---|---|---|
| SCHEDULED, crew assigned | link fields updated | anomaly and alert history: `WORK_ORDER_UPDATED` |
| EN_ROUTE, ON_SITE | phase "under maintenance" | anomaly page shows "under maintenance"; **the anomaly status does not change** |
| COMPLETED, INVOICED | phase "work completed (not yet verified)"; the event carries the record's execution, verification, outcome and assurance statuses | a post-maintenance session starts for the link's anomaly and the anomalies it covers (trigger `FSM_COMPLETED`), unless the inspection submission already started one |
| PAID | link closed (terminal) | none |
| CANCELLED, or the job is gone | follow-up decision required (NEW_WORK_ORDER or NO_FURTHER_WORK) | none: the anomaly and alert are kept as they are |

The assurance record is driven by the inspection, not by the FSM. A job can be COMPLETED while the inspection is still open. Both are shown side by side, and a technician can submit the inspection before or after the FSM completion. Monitoring after maintenance starts at whichever comes first: one session per anomaly and record (ADR-078).

## Failure handling

- **FSM unreachable during sync.** The link keeps its last known status, counts `sync_failures`, records the error, and retries with backoff. The work-order page and the "needs attention" view show it. Telemetry, detection, alerts and monitoring after maintenance never wait for the FSM. Scenario 10 runs the whole condition lifecycle without any FSM job.
- **FSM unreachable during creation.** The request stays QUEUED and is retried: 30 s doubling, capped at 30 min, up to 8 attempts. Then it is FAILED and a person can retry it. A lost create response is found again by its tag on the next attempt, not created twice.
- **The FSM refuses (4xx).** The request is FAILED at once with the FSM's message.
- **A job deleted in the FSM.** JOB_MISSING, and a follow-up decision is required.
- **Out-of-order or repeated pushes.** Each push only triggers a read, and an unchanged job produces no change. Monitoring deduplicates events on their id.

## Conflicts

There is no two-way write, so there is no merge conflict. The FSM's value is the value. Assurance writes to a job in two places only: creation, and a priority raise when a more urgent request is covered by an existing open job. The raise is checked against the job's current priority, which comes back on the next sync.

## Verified behaviour

The Phase 4 scenarios (see [testing-and-validation.md](testing-and-validation.md)) exercise synchronisation against the FSM sandbox:

- assignment (crew and technician name) and SCHEDULED → ON_SITE come back from the FSM (scenario 6);
- SCHEDULED → EN_ROUTE → ON_SITE → COMPLETED (scenario 7);
- completion is synchronised, and the anomaly is still ACTIVE while the job is in progress (scenario 6);
- the APPROVAL workflow: nothing reaches the FSM before the facility manager approves (scenario 8);
- pushes signed with the wrong secret, or for another company, are refused or ignored (scenario 11).

The Milestone 5 probe also covered retries after injected 5xx faults, a lost create response, cancellation with follow-up, and cover with a priority raise.
