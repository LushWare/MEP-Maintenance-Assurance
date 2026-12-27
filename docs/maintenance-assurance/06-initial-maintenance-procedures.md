# 06. Initial maintenance procedures

**Status:** Schema-design completed (procedure schema). Prototype (4 procedures as DRAFT, illustrative content, validated and exercised by tests). Awaiting engineering input (review, OEM values, approval).

> These procedures are structured drafts for engineering review. They are **not** approved work instructions and must not be issued to technicians until an HVAC engineer has reviewed them against the site's safety rules and the OEM documentation for the specific units, filled the OEM values, and approved them. Isolation, lockout/tagout and permits follow the site's own procedures, which take precedence.

## 1. The four procedures

| Procedure | File | Steps | Engineering review | OEM values required (blocking) |
|---|---|---|---|---|
| `AHU.PROC.FILTER_INSPECT_REPLACE` | [ahu-filter-inspect-replace](../../content/maintenance-procedures/ahu-filter-inspect-replace.procedure.json) | 26 | On failure or inconclusive | Final and pre-filter recommended final pressure drop; filter classifications |
| `AHU.PROC.FAN_MOTOR_INSPECT` | [ahu-fan-motor-inspect](../../content/maintenance-procedures/ahu-fan-motor-inspect.procedure.json) | 26 | On failure or inconclusive | Belt tension spec; pulley alignment tolerance; bearing lubricant and quantity; VFD DC-bus discharge time |
| `CHWP.PROC.PUMP_BEARING_INSPECT` | [chwp-pump-bearing-inspect](../../content/maintenance-procedures/chwp-pump-bearing-inspect.procedure.json) | 25 | On failure or inconclusive | Bearing lubricant and quantity; post-relubrication run-in period; coupling alignment tolerance; seal permitted leakage |
| `CHWP.PROC.PERFORMANCE_INSPECT` | [chwp-performance-inspect](../../content/maintenance-procedures/chwp-performance-inspect.procedure.json) | 20 | **Always** | Pump curve reference; NPSH required at duty; minimum continuous flow |

## 2. Structure (common to all)

```
Procedure (versioned, approved, immutable once approved)
├─ triggers, competency, estimated duration
├─ tools (calibrationRequired), materials (specificationSource)
├─ safety: isolation, LOTO, permits, hazards, precautions, PPE
├─ oemValuesRequired: key, label, unit, usedIn, blocking, condition
├─ sections by phase: PREPARATION → PRE_MEASUREMENT → INSPECTION → EXECUTION → POST_MEASUREMENT → CLOSE_OUT
│   └─ steps: SAFETY_GATE | INSTRUCTION | CHECK | SELECTION | MEASUREMENT | TEXT | PHOTO | SIGNOFF
│       ├─ required, safetyCritical, condition (configuration)
│       ├─ options (SELECTION) with defect level NONE/MINOR/MAJOR/CRITICAL
│       ├─ measurement: key, parameter, unit, phase PRE/DURING/POST, methods, operating condition, instrument
│       └─ evidence: PHOTO/DOCUMENT/SIGNATURE with minCount
├─ acceptanceCriteria (see 08)
└─ verification: supervisorReviewRequired, engineeringReview, postTelemetryWindowSetting
```

## 3. Example walk-through: AHU filter inspection and replacement

1. **Preparation.** `prep.notify` (SAFETY_GATE): occupants/operator informed, permit obtained if required. `prep.materials`: replacement filters match the approved specification.
2. **Pre-measurement (unit running, at a stable operating point).** Fan output frequency, pre-filter DP, final filter DP and fan current. Each is recorded by instrument (manometer, calibration required) or as a telemetry window. `pre.sensor_crosscheck` compares the installed DP transmitter with the handheld reading (AGREES / DISAGREES (minor defect) / NOT_POSSIBLE).
3. **Isolation.** `iso.loto` (SAFETY_GATE): the unit is stopped and isolated per site LOTO. The fan must have stopped before doors are opened.
4. **Inspection.** Pre-filter and final filter condition (CLEAN / LOADED / DAMAGED → MAJOR / WET_OR_GROWTH → MAJOR) with an as-found photo each; frame seals (bypass corrected → MINOR, not corrected → MAJOR); housing.
5. **Execution.** Decision BOTH / PRE_ONLY / FINAL_ONLY / NONE; filter spec check against the OEM classification; installation; batch/lot record; as-left photo; disposal.
6. **Restore.** Doors secured, then `restore.unlock` (SAFETY_GATE).
7. **Post-measurement** at the same operating point (the frequency must be within the approved operating-point tolerance of the pre-measurement, otherwise the comparison is NOT_EVALUABLE).
8. **Close-out.** Notes and technician signature.

Acceptance criteria: final/pre-filter DP reduced by at least the approved minimum percentage (only for the filters that were replaced), both DPs below the approved warning limit, fan current not above the approved maximum (secondary), final filter DP stable through the post-maintenance observation window (secondary), required steps completed, evidence present, no unresolved MAJOR/CRITICAL finding.

## 4. Readiness before issue

`checkProcedureReadiness()` ([procedures.ts](../../packages/assurance-core/src/procedures.ts)) refuses to issue a procedure version for an asset while any of these are missing: procedure approval; a recorded **and verified** OEM value for every blocking `oemValuesRequired` entry that applies to the unit's configuration; an approved limit for every limit referenced by an applicable criterion; an approved value for every referenced setting. The gaps are listed for the engineer, so the configuration work needed before go-live is explicit.

## 5. Representation in the existing FSM

Until the technician app renders structured inspections (Phase 2), `toFsmChecklist()` converts the procedure (configuration conditions applied) into the existing `JobTemplateTask` shape: `taskName`, `description`, `taskOrder`, `isRequired`, `photoRequired`, `safetyNote` for safety gates, plus a stable `assuranceStepKey`. Measurement tasks ask the technician to write `measurementKey=<number> <unit>` in the task notes. `parseChecklistMeasurement()` accepts only exactly one well-formed value with the expected unit; anything else is treated as missing, so the criterion becomes NOT_EVALUABLE instead of guessing. This fallback is intended for the first pilot weeks only.

## 6. Open items for engineering review

- Confirm step order and wording against the site's LOTO and permit procedures.
- Fill OEM values for each pilot unit; confirm instruments and their calibration regime.
- Confirm which measurements may come from telemetry windows instead of handheld instruments.
- Approve limits/settings referenced by the acceptance criteria for each pilot asset.
- Decide supervisor and engineering review policy per tenant (defaults are in the files).
