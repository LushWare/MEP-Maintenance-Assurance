# Contextual priority management

## Scale

ROUTINE, LOW, MEDIUM, HIGH, CRITICAL, EMERGENCY. Contextual priority is **separate** from technical severity (INFO/WARNING/CRITICAL), from alert status and from work-order priority (ADR-090).

## Without a policy

Priority = severity baseline: INFO→LOW, WARNING→MEDIUM, CRITICAL→HIGH. The reason says so.

## With an approved policy (`context_priority_policies`)

Proposed by a facility manager, maintenance supervisor or HVAC engineer, decided once by **another** of them (DB four-eyes; the decision is final). The latest approved version is in force.

```json
{
  "matrix": { "WARNING": { "HIGH": "HIGH", "SEVERE": "CRITICAL" }, "CRITICAL": { "SEVERE": "EMERGENCY" } },
  "raiseWhenNoBackup": true,
  "lowerWhenInactive": true,
  "complianceMinimum": "HIGH",
  "unknownScheduleIsOperational": true
}
```
(illustrative; the cells are the tenant's choice)

Steps, each recorded as a reason:

1. matrix cell for (severity, impact); a missing cell or UNKNOWN impact keeps the baseline;
2. `raiseWhenNoBackup`: impact HIGH or SEVERE with no declared alternative supply → one level up;
3. `lowerWhenInactive`: every affected area out of use → one level down, **but never** for a CRITICAL condition, a compliance-critical area or unknown impact;
4. `complianceMinimum` for compliance-critical areas;
5. safeguard: a CRITICAL condition is never below HIGH. `checkContextPriorityPolicy` refuses a CRITICAL cell below HIGH, and the DB check `alerts_critical_not_lowered` enforces it on stored alerts.

## Where it is applied

- **Alerts** (monitoring-service `AlertContextService`): assessed after the alert is committed, by the alert scheduler tick for new and stale alerts (`ALERT_CONTEXT_REASSESS_SECONDS`, default 900, because occupancy follows the schedule) or on request (`POST /api/monitoring/v1/alerts/:id/context`). Stored in `context_priority`, `operational_impact`, `context` (reasons, areas, policy version) and `context_evaluated_at`. A change appends a CONTEXT_ASSESSED alert event and emits `ConditionAlertContextAssessed.v1`. If asset-service cannot be reached, the alert keeps its severity. Nothing is guessed.
- **Recommendations**: with an approved policy, the work priority is raised to the floor implied by the contextual priority (`maintenanceFloor`: CRITICAL maps to HIGH on the 5-level work scale, and EMERGENCY stays EMERGENCY). It is never lowered. The reason is added to the priority reasons.
- **Review requirement**: the served area's criticality counts toward the record's criticality.

Screens: `/context-policy`, alert list and detail ("context priority" chip, operating context card).
