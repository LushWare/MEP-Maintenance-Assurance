# 08. Maintenance Assurance Engine design

**Status:** Fully implemented as a library (`@tscrm/assurance-core`: rules, anomaly state, verification, status model, readiness, sealing; 112 tests). Not started: NestJS service wiring (Phase 2).

## 1. The assurance cycle

```mermaid
stateDiagram-v2
  [*] --> Trigger
  Trigger: Trigger (rule / time / runtime / manual / corrective)
  Trigger --> Recommendation: engine proposes
  Recommendation --> Rejected: supervisor rejects
  Recommendation --> WorkOrder: supervisor approves → FSM job
  WorkOrder --> Execution: technician performs digital inspection
  Execution --> Verification: submit → supervisor review
  Verification --> Execution: returned (INCOMPLETE / REJECTED)
  Verification --> Outcome: VERIFIED
  Outcome --> Outcome: telemetry window pending
  Outcome --> EngineeringReview: UNSUCCESSFUL / INCONCLUSIVE / critical finding
  EngineeringReview --> Sealed
  Outcome --> Sealed: final
  Sealed --> [*]
```

No step is automatic past the recommendation: a human approves the work order, a human (not the performer) verifies, and the engine alone computes the outcome from measurements.

## 2. Three independent statuses + one derived

| Status | Values | Answers | Set by |
|---|---|---|---|
| Execution | NOT_STARTED, IN_PROGRESS, COMPLETED, CANCELLED | Was the work done? | FSM job status (mapped) / technician |
| Verification | NOT_SUBMITTED, PENDING_REVIEW, VERIFIED, REJECTED, INCOMPLETE | Was it done properly and evidenced? | Engine suggests; supervisor/engineer decides |
| Outcome | PENDING_MEASUREMENT, SUCCESSFUL, PARTIALLY_SUCCESSFUL, UNSUCCESSFUL, INCONCLUSIVE | Did the equipment condition improve as required? | Engine only (INCONCLUSIVE resolvable by an HVAC engineer with written justification) |
| Assurance (derived) | OPEN, AWAITING_EXECUTION, AWAITING_VERIFICATION, AWAITING_OUTCOME, ASSURED, PARTIALLY_ASSURED, NOT_ASSURED, REQUIRES_ENGINEERING_REVIEW, CANCELLED | What can we claim? | Pure function `deriveAssuranceStatus()` |

Completed work can be NOT_ASSURED (for example, filters replaced but DP still above the warning limit). Transition rules ([status.ts](../../packages/assurance-core/src/status.ts)): only supervisors/engineers verify; **the performer can never verify or resolve their own work** (segregation of duties); verified work cannot be reopened (a new cycle is raised); nobody can turn UNSUCCESSFUL into SUCCESSFUL; sealed records are immutable (also enforced by database trigger). FSM mapping: PENDING/SCHEDULED/EN_ROUTE → NOT_STARTED; ON_SITE/ON_HOLD → IN_PROGRESS; COMPLETED/INVOICED/PAID → COMPLETED; CANCELLED → CANCELLED; any unknown status → error, never guessed.

## 3. Rule engine

[rule-engine.ts](../../packages/assurance-core/src/rule-engine.ts). Rule types: THRESHOLD, OPERATING_RANGE, TIME_BASED, RUNTIME_BASED, CONDITION_BASED, TREND, MULTI_PARAMETER. Conditions: `all / any / not / compare / outsideRange / trend / elapsedSince / runtimeSince / state`. Operands: `input`, `limit {parameterKey?, level}`, `setting`, `constant {value, unit, rationale}`.

1. **Approval gate.** A non-APPROVED rule returns NOT_EVALUABLE unless run explicitly as a simulation (engineering test bench), and simulation results are flagged.
2. **Applicability.** Equipment type, configuration, operating mode, context attributes, effective dates. Not applicable → NOT_APPLICABLE (not an anomaly, not a gap).
3. **Evaluation.** Three-valued (Kleene) logic. UNKNOWN comes from missing/stale/sparse/BAD data or an unresolved limit or setting, with the reason recorded.
4. **Output.** TRIGGERED / NOT_TRIGGERED / NOT_EVALUABLE / NOT_APPLICABLE + observed values, every limit used (`limitSetId`, version), every setting used, a trace and a structured explanation.
5. **Persistence and hysteresis.** `advanceAnomalyState()`: CLEAR → PENDING → ACTIVE after `persistence.forSeconds`; a pending episode is abandoned if the condition stops; an ACTIVE anomaly clears only when the rule is NOT_TRIGGERED **and** its `clearCondition` (if any) is TRUE; NOT_EVALUABLE holds the state and records `unknownSince` (missing data never clears an alarm).
6. **Dedupe.** One open anomaly per (asset, rule): `dedupe_key` partial unique index.

### MVP rules (12, all DRAFT)

| Rule | Type | Condition (no numbers in the rule) |
|---|---|---|
| `AHU.FILTER_FINAL_DP_HIGH` | THRESHOLD | AVG final DP (15 min) ≥ approved `warning_high` AND MIN fan frequency ≥ approved setting; VFD units; running modes; 30 min persistence |
| `AHU.FILTER_PREFILTER_DP_HIGH` | THRESHOLD | Same for pre-filter |
| `AHU.SUPPLY_FAN_CURRENT_OUT_OF_RANGE` | OPERATING_RANGE | AVG current outside approved `expected_min..expected_max` |
| `AHU.SAT_DEVIATION_CAPACITY` | MULTI_PARAMETER + context | SAT deviation > approved `warning_high` AND valve ≥ approved saturation setting, occupied only |
| `AHU.FAN_COMMANDED_NOT_PROVEN` | CONDITION_BASED | command = true AND status = false, 5 min |
| `AHU.FILTER_INSPECTION_DUE` | TIME_BASED | days since last ASSURED completion ≥ approved interval |
| `AHU.FAN_MOTOR_INSPECTION_RUNTIME_DUE` | RUNTIME_BASED | runtime since last ASSURED completion ≥ approved hours |
| `CHWP.VIBRATION_HIGH` | THRESHOLD + hysteresis | AVG vibration ≥ `warning_high`; clears below `expected_max` |
| `CHWP.VIBRATION_RISING_TREND` | TREND | 7-day OLS slope > approved rate (min 48 samples) |
| `CHWP.DP_OUT_OF_APPROVED_WINDOW` | OPERATING_RANGE | DP outside approved window while frequency ≥ approved minimum |
| `CHWP.SUCTION_PRESSURE_LOW` | THRESHOLD | AVG suction pressure < approved `warning_low` |
| `CHWP.BEARING_INSPECTION_RUNTIME_DUE` | RUNTIME_BASED | runtime since last ASSURED completion ≥ approved hours |

Time- and runtime-based rules count from the last **ASSURED** (or PARTIALLY_ASSURED) completion, not the last job, so work that was done but not assured does not reset the clock.

## 4. Verification and outcome

[verification.ts](../../packages/assurance-core/src/verification.ts). Each acceptance criterion is evaluated to PASS / FAIL / NOT_EVALUABLE / PENDING / NOT_APPLICABLE.

| Kind | Meaning | Feeds |
|---|---|---|
| STEPS_COMPLETED, EVIDENCE_PRESENT, NO_OPEN_DEFECT | Procedural | Verification |
| WITHIN_LIMIT | Post value vs approved limit (op) | Outcome |
| IMPROVEMENT | Pre → post change in a direction, beyond combined measurement uncertainty √(u₁² + u₂²), and at least the approved minimum (absolute or %) | Outcome |
| BASELINE_TOLERANCE | Value vs approved design/baseline within approved tolerance | Outcome |
| TELEMETRY_STABLE | Post-maintenance window stays within approved limits | Outcome (PENDING until the window completes) |

Before a measurement comparison is evaluated, applicability (`condition`, `appliesWhen` e.g. only for filters actually replaced, or only when triggered by a given rule) and **operating-point comparability** (`operatingPointCheck`, e.g. post fan frequency within approved tolerance of pre) are checked. Not comparable → NOT_EVALUABLE.

**Outcome aggregation (conservative):**

1. Any PRIMARY FAIL → UNSUCCESSFUL.
2. Else any PRIMARY PENDING → PENDING_MEASUREMENT.
3. Else any PRIMARY NOT_EVALUABLE, or no PRIMARY measurable criterion → INCONCLUSIVE.
4. Else any SECONDARY PENDING → PENDING_MEASUREMENT.
5. Else any SECONDARY FAIL → PARTIALLY_SUCCESSFUL.
6. Else SUCCESSFUL. SECONDARY NOT_EVALUABLE results become caveats.

Engineering review is required when the procedure says ALWAYS, or ON_FAILURE_OR_INCONCLUSIVE with such an outcome, or when any CRITICAL finding is open.

## 5. Records and sealing

When the derived status is final (ASSURED, PARTIALLY_ASSURED, NOT_ASSURED, CANCELLED), the service builds a self-contained `hvactor.assurance.record/v1` snapshot ([schema](../../packages/assurance-contracts/schemas/assurance-record.schema.json), [engine-generated example](../../content/examples/assurance-record.illustrative.json)) with every version id, limit and setting used, measurements with instruments, evidence hashes, criteria results, approvals. `sealAssuranceRecord()` validates it, computes SHA-256 over canonical JSON, and the row is then immutable (trigger). Status history is in `assurance_record_events`, hash-chained (`chainAuditEntry` / `verifyAuditChain`), append-only.

## 6. Recommendation policy

Rules with `createRecommendation: AUTO_PROPOSE` create a PROPOSED recommendation linking the anomaly and requirement. A `MAINTENANCE_SUPERVISOR` approves (→ FSM job via the adapter, 10) or rejects with a comment. Duplicate proposals for the same asset and requirement while one is open are merged. Priority is proposed from rule severity and asset/area criticality (11); the supervisor can change it.
