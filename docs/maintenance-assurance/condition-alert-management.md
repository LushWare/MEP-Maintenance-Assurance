# Condition alert management (Phase 4, Milestone 3)

An **anomaly** is a detected abnormal condition and the evidence for it. An **alert** is the request for attention that the anomaly causes. They are separate records with separate statuses (ADR-057). Neither status is the status of a recommendation, a work order, an inspection or an assurance outcome.

> No notification interval, repeat window or escalation time is built into the software. Each tenant sets them in its notification policy. Where nothing is set, nothing repeats or escalates by itself (ADR-059).

## One alert per anomaly

Every anomaly raised by a rule or by sensor health gets exactly one alert. A unique index on `alerts.anomaly_id` enforces this. Everything that happens afterwards is recorded against that alert:

- **reminders, escalations, assignments and recovery notices** are notifications (`alert_notifications`), never new alerts;
- **a condition that clears and returns** is a new anomaly occurrence (ADR-055), so it gets a new alert, linked to the previous one when its notification is suppressed as a repeat.

### Alert kinds

| Kind | From the anomaly |
|---|---|
| EQUIPMENT | any equipment condition not listed below (threshold, baseline, multi-parameter, statistical, condition, event) |
| TREND | detection method TREND |
| SENSOR | a SENSOR_HEALTH anomaly with category SENSOR_FAULT or DATA_QUALITY |
| COMMUNICATION | a SENSOR_HEALTH anomaly with category COMMUNICATION_FAULT |
| MAINTENANCE_DUE | a maintenance-schedule rule |

Warning and critical alerts are the anomaly's severity. Persistent conditions are covered by reminders, and recovered conditions by recovery notices.

## Lifecycle

The status column holds only what moves forward: **OPEN → ACKNOWLEDGED → RESOLVED → CLOSED**, or OPEN → RESOLVED directly. Assignment and escalation are attributes of the alert, because an alert can be both assigned and escalated. The **stage** shown to users is derived from status, assignment and escalation (`alertStage`), and it is the brief's lifecycle:

| Stage | When |
|---|---|
| NEW | open, not acknowledged, not assigned, not escalated |
| ACKNOWLEDGED | someone acknowledged it |
| ASSIGNED | it has a person or a role queue |
| ESCALATED | escalation level ≥ 1 |
| RESOLVED | its anomaly closed |
| CLOSED | a person closed it after resolution, with a note |

Escalation level is not severity. Severity follows the anomaly (and only rises). The escalation level counts how far up the organisation the alert has gone.

| Action | Who | Rules |
|---|---|---|
| Acknowledge | technician, supervisor, engineer, manager | only while OPEN. The first acknowledgement also acknowledges the anomaly. The anomaly endpoint acknowledges all its open alerts through the same path. |
| Assign | supervisor, engineer, manager | a person (who has used the alert centre with a technician, supervisor or engineer role) or a role queue, never both. A technician can only take it (assign it to themself). |
| Comment | technician, supervisor, engineer, manager | not on a closed alert |
| Escalate | technician, supervisor, engineer, manager | a reason of 10 characters or more, and the roles to tell; raises the level by one |
| Resolve | supervisor, engineer, manager | **refused while the condition is still detected** (409). The alert follows its anomaly (ADR-058). |
| Close | supervisor, engineer, manager | only when RESOLVED, with a note of 10 characters or more |

### Resolution

An alert resolves when its anomaly closes. The resolution says how:

| Resolution | Anomaly closed by | Meaning shown |
|---|---|---|
| CONDITION_CLEARED | the rule | "The condition is no longer detected. This is not a verified maintenance outcome." |
| INSTRUMENTATION_RESTORED | sensor health | usable data returned; the equipment was not judged |
| DISMISSED_FALSE_POSITIVE | a FALSE_POSITIVE review (ADR-054) | reviewed as a false positive by an engineer or supervisor |
| RESOLVED_BY_MAINTENANCE | verified maintenance (Milestone 6) | maintenance was verified and the condition recovered |

The only way a person can resolve the alert of an open condition is to review the anomaly as a false positive. This keeps an active condition from being hidden by closing its alert.

## Notifications

`alert_notifications` records every notification: its kind, recipients (roles and/or users), message, and status. The status is SENT or SUPPRESSED, and a suppressed notification records why.

| Kind | When | To |
|---|---|---|
| INITIAL | the alert is created | the policy's roles for its severity |
| REMINDER | the policy's reminder interval passed since the last notification, while unresolved | the assignee, or else the policy's roles |
| ESCALATION | a person or the policy escalated it | the roles named, plus the assignee |
| SEVERITY_RAISED | the anomaly's severity rose | the new severity's roles and the assignee |
| ASSIGNMENT | it was assigned | the person or role queue |
| RECOVERY | it resolved | the assignee and the policy's roles |

Notifications are delivered **in the application**. The alert centre shows "Notifications for you": everything addressed to the user or to one of their roles. No email, SMS or push channel is connected. The outbox events below let one subscribe later without changing the alert centre.

### Duplicate suppression

When a new occurrence is raised and the previous occurrence's alert resolved less than `suppressRepeatWithinSeconds` ago, the condition is flapping. The new alert is still created, so nothing is hidden from the record. Its initial notification is SUPPRESSED with the reason, and `repeat_of_alert_id` names the earlier alert.

### Correlation and grouping

- **Correlation** (`correlateAlerts`) lists the asset's other unresolved alerts, strongest reason first:
  1. *measurement in doubt*: an instrumentation alert on a parameter an equipment alert reads, or the reverse;
  2. the same component;
  3. a shared parameter;
  4. the same asset.

  It is recorded in the CREATED history entry as it was at the time, and recomputed on the detail page.
- **Grouping**: `GET /alerts/groups` groups unresolved alerts per asset and component (`group_key`), worst first, with counts by severity, kinds, unacknowledged and escalated counts.

Neither merges alerts or anomalies. What was detected stays as it was detected.

## Notification policy

`alert_policies` holds a tenant's policy as versions: append-only, each with a change note and its author. The newest version applies. It is set by a facility manager or maintenance supervisor at `POST /v1/alert-policy` or on `/alerts/policy`. Per severity:

| Field | If absent |
|---|---|
| `notifyRoles` (required for a severity that is listed) | — |
| `reminderIntervalSeconds` | no reminders |
| `suppressRepeatWithinSeconds` | every occurrence notifies |
| `escalation`: up to 5 steps `{afterSeconds, notifyRoles}`, later each time | no automatic escalation |

A severity that is not listed notifies supervisors, engineers and managers once, and nothing else. Times are whole seconds of at least 60, because the scheduler looks for due work once a minute (`MONITORING_ALERT_TICK_SECONDS`; this is how often it looks, not a policy time). `checkAlertPolicy` refuses unknown roles, severities and fields, and refuses steps that are not in order.

**Scheduling.** Each alert stores `next_reminder_at` and `next_escalation_at`, computed from the policy (`nextAlertActions`). Saving a policy version recomputes them for every unresolved alert of the tenant. `AlertScheduler` applies what is due (`dueAlertActions`):

- Automatic escalation applies only while the alert is **not acknowledged**, and only to an alert below the step's level, so a manual escalation is not repeated.
- After downtime, only the highest overdue step is applied, so people are told once.
- Reminders continue until the alert is resolved.

Each alert is locked while it is processed, so several monitoring instances can run the scheduler.

Alerts that existed before Milestone 3 have no schedule until a policy version is saved.

## Who can be assigned

`alert_responders` is a directory of people who have opened the alert centre. It holds the user id, email and roles, copied from their verified token on each visit. Assignment to a person is limited to this directory and to technician, supervisor or engineer roles (ADR-060). Supabase Auth remains the source of truth. A person whose roles changed shows the new roles at their next visit.

## History and integrity

`alert_events` is append-only and hash-chained per alert, like the anomaly history. The event types are CREATED, ACKNOWLEDGED, ASSIGNED, COMMENTED, ESCALATED (`by: USER | POLICY`), SEVERITY_RAISED, RESOLVED and CLOSED. `GET /alerts/:id` and `GET /alerts/:id/history` return `historyIntegrity`.

The database enforces the following:

| Rule | How |
|---|---|
| no deletes; what an alert is about is fixed (anomaly, asset, component, kind, title, message, group, repeat link, creation time) | trigger `assurance_guard_alert` |
| status forward only; a closed alert is final | trigger |
| severity and escalation level never decrease | trigger |
| acknowledgement and resolution are final | trigger |
| resolution and resolution time exactly when RESOLVED or CLOSED | CHECK `alerts_resolution` |
| closure time, author and a note of at least 10 characters exactly when CLOSED | CHECK `alerts_closed` |
| acknowledged alerts say who and when | CHECK `alerts_acknowledged` |
| a person or a role queue, not both, with the assignment time | CHECK `alerts_assignee` |
| escalation time exactly when the level is above zero | CHECK `alerts_escalation` |
| one alert per anomaly | unique index |
| history, notifications, assignments and policy versions are append-only | `assurance_reject_mutation` |
| child rows are in the alert's tenant; an alert is in its asset's tenant | tenant triggers |
| notifications have recipients; a suppressed one says why; a policy has severities and a change note | CHECKs |

The migration backfills existing alerts: kind and component from their anomaly, acknowledgement from `alert_acknowledgements`, and resolution from the anomaly's `cleared_by`.

## Events

These events have no subscriber yet. The outbox publishes them, and an external channel can subscribe without changes to the alert centre.

| Event | Data |
|---|---|
| `ConditionAlertCreated.v1` | alert, anomaly, asset, component, severity, kind, title, repeat link, policy version, and whether the notification was SENT or SUPPRESSED (with its reason) |
| `ConditionAlertAcknowledged.v1` | who and when |
| `ConditionAlertAssigned.v1` | exactly one of a user and a role queue (`oneOf` in the schema) |
| `ConditionAlertEscalated.v1` | level (≥ 1), a user or POLICY, roles, reason |
| `ConditionAlertResolved.v1` | resolution, one of the four above |
| `ConditionAlertClosed.v1` | who and when |

Detection never waits for an alert recipient, and the FSM is not involved (Milestone 5).

## API (gateway prefix `/api/monitoring/v1`)

| Method and path | Purpose |
|---|---|
| `GET /alerts?status=&stage=&severity=&kind=&assetId=&groupKey=&assigned=me\|unassigned` | list; unresolved by default; `status=all` for everything |
| `GET /alerts/groups` | unresolved alerts per asset and component |
| `GET /alerts/:id` | detail: anomaly evidence, operating state now, correlations, repeat link, effective policy, notifications, assignments, history with chain check |
| `GET /alerts/:id/history` | history, notifications and assignments |
| `POST /alerts/:id/acknowledge`, `/assign`, `/comments`, `/escalate`, `/resolve`, `/close` | actions above |
| `GET /alert-notifications/mine` | notifications to the caller or their roles (latest 50) |
| `GET /alert-responders` | people who can be assigned |
| `GET /alert-policy`, `POST /alert-policy` | current policy and versions; save a version |

The assurance-service records list now includes `recommendationId` and the FSM work-order links. The alert detail page uses them to follow anomaly → recommendation → record → work order.

## Web

- **`/alerts`**: the alert centre. It has a list with filters (status, stage, severity, kind, assigned to me or unassigned), a view grouped by equipment, inline acknowledgement and "Notifications for you".
- **`/alerts/:id`**:
  - what needs attention, with the anomaly's classification, confidence, rule, interpretation, and the operating state at detection and now;
  - supporting telemetry: the values at detection and the latest seen, the approved limits and baselines compared with, and live readings;
  - the maintenance recommendation, assurance record and FSM work order;
  - related alerts;
  - the actions, according to role;
  - the effective policy and next reminder or escalation;
  - every notification, including suppressed ones;
  - the history, with its chain check.
- **`/alerts/policy`**: the policy in force per severity, a JSON editor for managers and supervisors, and the versions.
- The navigation has **Alert centre**. The dashboard has an **Unresolved alerts** card. The anomaly page links its alerts.

## Tests

| Where | What |
|---|---|
| `packages/assurance-core/test/alerts.test.ts` (13) | kind, stage, forward-only transitions, resolution wording, policy checks, no-policy behaviour, escalation timing and catch-up, no escalation after acknowledgement or past a manual step, reminders, repeat suppression, correlation ranking |
| `packages/assurance-contracts/test/negative.test.ts` | the six events: notification required, kinds, user or role (not both, not neither), resolutions, escalation level |
| `db/scripts/verify-migrations.mjs` §14 (43 checks) | every CHECK, the guard trigger's transitions and final fields, one alert per anomaly, append-only tables, hash-chain genesis, tenant triggers |
| `pnpm scenarios` | all five pass with alerts created through the alert centre |
| Live probe (Milestone 3) | 39 checks, all passed: roles, acknowledgement (alert and anomaly), assignment rules, comment, escalation, resolve refused while detected, dismissal → resolution → close, closed alert final in the database, full history sequence, the scheduler's policy escalation and reminder, the manager told; and the five pages rendered as signed-in users |

The repeat suppression and severity-raised paths are covered by unit tests only. The live data had no flapping condition and no severity escalation during the probe.
