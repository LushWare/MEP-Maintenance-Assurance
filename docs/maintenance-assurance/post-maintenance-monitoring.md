# Monitoring after maintenance (Phase 4, Milestone 6)

When maintenance on an anomaly is done, the platform keeps watching the condition the anomaly describes. After a set window it records what it saw: the condition apparently recovered, it persists, it came back, there was not enough data to tell, or telemetry cannot see it at all.

> This is an observation of the condition, not a verdict on the maintenance. Completing a work order never clears an anomaly. A normal reading never declares maintenance successful (brief §15). An anomaly is resolved by maintenance only when a person decides so, after monitoring observed apparent recovery **and** a supervisor verified the assurance record. Full outcome assurance from pre- and post-maintenance measurements is Phase 5.

Code:

- pure logic: `packages/assurance-core/src/post-maintenance.ts`, with tests in `test/post-maintenance.test.ts`;
- service: `apps/monitoring-service/src/post-maintenance/` (service, scheduler, controllers);
- events emitted by assurance: `apps/assurance-service/src/records/lifecycle-events.ts`;
- schema: migration `20270108000000_post_maintenance_monitoring` (three tables, four enums);
- contracts: `POST_MAINTENANCE_*` and `PostMaintenancePolicyDocument` in `packages/assurance-contracts/src/types.ts`, and three events in `domain-event.schema.json`.

## What the brief asks, and where it is done

| Brief §15 | Implementation |
|---|---|
| 1. Identify the work order's anomaly | The `WorkOrderStatusChanged` event names the link's anomaly and the anomalies of the requests it covers. `InspectionCompleted` and `MaintenanceVerified` now carry `anomalyIds` too. |
| 2. Identify the affected parameters | The anomaly's rule (rule anomalies) or the asset's data flow (instrumentation anomalies). The parameters are the anomaly's `parameter_keys`. |
| 3. Resume or continue monitoring | Detection never stopped. Each evaluation run of the asset is counted for every session observing it. |
| 4. Compare against approved limits | The rule's own evaluation does this, with the same approved limits and baselines as at detection. Nothing new is compared here. |
| 5. Observe whether the anomaly persists | `TRIGGERED` evaluations of the rule in the window mean `PERSISTS`. |
| 6. Detect recurrence | A new occurrence of the same condition (the same dedupe key) after the maintenance is a `maintenance_recurrences` row. Inside the observation window it concludes the session `RECURRING`. |
| 7. Record the result | `post_maintenance_sessions.outcome`, a `RECOVERY_OBSERVED` anomaly history entry, and a `PostMaintenanceObservationCompleted` event. |
| Configurable window and data-quality requirements | The tenant's **post-maintenance monitoring policy**: four-eyes, HVAC engineers only, no defaults. |

## The policy

Each tenant has its own versioned policy, proposed by one HVAC engineer and approved by another (`POST /api/monitoring/v1/post-maintenance/policy`, then `/policy/:id/decision`). The newest approved version is in force. Every value is required, and the code supplies none, because how long a condition needs to show recovery is an engineering decision for each tenant and equipment type:

```json
{
  "observationWindowSeconds": "<engineers' value, at least 60>",
  "minEvaluations": "<at least 1>",
  "minEvaluableShare": "<0 to 1>",
  "recurrenceWindowSeconds": "<0 for none>",
  "byEquipmentType": { "AHU": { "observationWindowSeconds": "<override>" } }
}
```

| Field | Meaning |
|---|---|
| `observationWindowSeconds` | How long after the maintenance completed the condition is observed |
| `minEvaluations` | The fewest evaluable evaluations (TRIGGERED or NOT_TRIGGERED) the window must contain |
| `minEvaluableShare` | The smallest share of all evaluations in the window that must be evaluable. NOT_EVALUABLE and NOT_APPLICABLE count as missing data. |
| `recurrenceWindowSeconds` | A new occurrence within this time of the maintenance is flagged `withinWindow` on the recurrence. 0 records every recurrence without the flag. |
| `byEquipmentType` | Overrides by equipment type code, field by field |

The database refuses an edited or deleted policy version, a second decision, a self-approval and a rejection without a reason (`post_maintenance_policies_guard` and CHECKs). Without an approved policy a session waits in `AWAITING_POLICY`. Approval of a policy applies it to the waiting sessions at once.

This window is separate from the Phase 3 procedure's `postTelemetryWindowSetting`, which is part of the outcome criteria of one procedure. The policy here is about the anomaly's condition, whatever procedure was used.

## Sessions

One session per (anomaly, assurance record), created by whichever comes first:

- `FSM_COMPLETED`: the FSM reports the job WORK_COMPLETED. The start time is the FSM's completion time, or the time it was observed.
- `INSPECTION_SUBMITTED`: the technician submits the digital inspection.

The later of the two does not start a second session. Its history entry is still written.

```
AWAITING_POLICY ──policy approved──▶ OBSERVING ──window ended / recurrence──▶ CONCLUDED
       │                                                                          ▲
       └──────────── not observable (due date, equipment event) ──────────────────┘
```

| Status | Meaning |
|---|---|
| AWAITING_POLICY | No approved policy yet: no window, nothing counted |
| OBSERVING | The window (`window_ends_at`) is fixed from the policy version in force when observation started (`policy_id`). Evaluations are being counted. |
| CONCLUDED | The outcome is final. The database refuses any later change. |

Counting: the evaluation service passes every run's rule outcomes to `recordEvaluation`. For a rule anomaly, the outcome of its rule counts (if the rule is no longer in effect, the run counts as missing data). For an instrumentation anomaly, a run counts as evaluable when any rule could be evaluated, because data was being judged. Simulations never count. The counts are kept on the session (`tallyEvaluation`) because stored rule evaluations are only change points and hourly heartbeats, not every run. Runs while a session waits for a policy are not counted, so a late policy can lead to `INSUFFICIENT_DATA`, never to a recovery that was not seen.

The scheduler (`POST_MAINTENANCE_SCHEDULER_SECONDS`, default 60, 0 disables) looks at waiting and observing sessions and concludes those whose window has ended. `POST /v1/post-maintenance/sessions/:id/check` does it at once. This interval is how often due work is looked for. It is not an engineering value.

## Outcomes

`observeRecovery` decides, in this order:

| Order | Condition | Outcome |
|---|---|---|
| 1 | The anomaly's category is MAINTENANCE_DUE or EQUIPMENT_EVENT | `NOT_OBSERVABLE`, at once. Telemetry does not measure a due date or a recorded fault, so the inspection and its verification judge it. |
| 2 | The same condition was raised again inside the window | `RECURRING`, at once |
| 3 | The window has not ended | still observing |
| 4 | Fewer evaluable evaluations than `minEvaluations`, or a smaller share than `minEvaluableShare` | `INSUFFICIENT_DATA`. Missing data is never read as recovery. |
| 5 | Instrumentation anomaly still open at the end | `PERSISTS`; otherwise `APPARENTLY_RECOVERED` |
| 6 | Any evaluable evaluation was TRIGGERED | `PERSISTS` |
| 7 | Otherwise | `APPARENTLY_RECOVERED` |

The outcome names say what was observed, and the reasons record the counts. In the web app `APPARENTLY_RECOVERED` is shown as information, not green.

## Recurrence after maintenance

When the evaluation raises a new occurrence of a condition (the same dedupe key, with a previous occurrence), `onOccurrenceRaised` runs in the same transaction. It looks for the newest session of an earlier occurrence on the asset whose maintenance completed before the new raise. If there is one:

- a `maintenance_recurrences` row: the maintained anomaly, the new one, the record, the interval since the maintenance and `within_window` (from the policy's recurrence window, null without one);
- `RECURRED_AFTER_MAINTENANCE` in both anomalies' histories;
- an `AnomalyRecurrenceDetected` event;
- an observing session whose window contains the raise concludes `RECURRING`.

The rule's state is never reset by maintenance or resolution. A condition clearing and returning is what makes a new occurrence, as in Milestone 2.

## Resolution by maintenance

`POST /api/monitoring/v1/anomalies/:id/resolve-by-maintenance` with `{ sessionId, note }` (HVAC engineer or maintenance supervisor) sets the anomaly to `RESOLVED_BY_MAINTENANCE` with `cleared_by = MAINTENANCE_VERIFIED`. It resolves the anomaly's alerts and publishes `AnomalyCleared`. `resolutionByMaintenanceAllowed` requires all three:

- the anomaly is still open;
- the session concluded `APPARENTLY_RECOVERED`;
- the session recorded `VERIFIED` from the supervisor's review (`MaintenanceVerified`).

Otherwise the request is refused with the reason. A verified record whose condition is still observing, persists or was not observable does not resolve the anomaly. A not-observable condition (due date, recorded fault) is closed by the rule's own clearing, as before.

## Events

| Event | When | Consumed by |
|---|---|---|
| `InspectionCompleted` (Phase 3 contract, emitted since M6) | Inspection submitted | monitoring-service: history, session start |
| `MaintenanceVerified` (Phase 3 contract, emitted since M6) | Supervisor verified or rejected | monitoring-service: history, session verification |
| `PostMaintenanceMonitoringStarted` | Session created | not consumed (audit, integrations) |
| `PostMaintenanceObservationCompleted` | Session concluded | not consumed |
| `AnomalyRecurrenceDetected` | Recurrence recorded | not consumed |

All are in the strict schema. The outcome enum has no value that reads as maintenance success; the contract tests check that `MAINTENANCE_SUCCESSFUL`, `RESOLVED` and `VERIFIED` are refused.

## Screens

- **Anomaly page**: a **Maintenance lifecycle** card (see [procedure-integration.md](procedure-integration.md)) and a **Monitoring after maintenance** card with the sessions, their window, counts, reasons and verification, the recurrences, and the "Resolve by maintenance" action when allowed.
- **`/condition/post-maintenance`**: the policy in force, the versions with four-eyes decisions, the proposal form (every value entered, none suggested), and all sessions.

## Limits of the milestone

- Only conditions that a rule evaluates are observed. A condition that only an inspection can see is `NOT_OBSERVABLE` here and is left to verification and Phase 5.
- The observation does not compare the pre- and post-maintenance values against the procedure's acceptance criteria. That is the Phase 3 outcome evaluation, and Phase 5 strengthens it.
- There are no notifications for observation results. They are in the anomaly history, the lifecycle and the event stream.
