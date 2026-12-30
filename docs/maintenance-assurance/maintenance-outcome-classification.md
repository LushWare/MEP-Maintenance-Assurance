# Maintenance outcome classification

`assessOutcome()` (`outcome-classification.ts`) is deterministic and explainable. No language model takes part (ADR-085). The same stored inputs always give the same result. The inputs SHA-256 and the engine version are stored with each assessment.

## Rules

| Classification | When |
|---|---|
| `SUCCESSFUL` | every mandatory criterion passed on valid, comparable measurements; steps, evidence and findings are in order; no optional criterion failed |
| `PARTIALLY_SUCCESSFUL` | a mandatory criterion failed but its parameter measurably improved (beyond uncertainty) and any approved minimum improvement was met; or only optional criteria failed |
| `UNSUCCESSFUL` | a mandatory criterion failed with no measurable improvement (or below the approved minimum improvement), or a major/critical finding is unresolved |
| `INCONCLUSIVE` | a mandatory criterion could not be evaluated (missing, invalid or non-comparable measurement, unapproved value, missing evidence), or no measurable mandatory criterion applies |
| `PENDING_VERIFICATION` | not submitted, an observation window is open, or a follow-up observation is awaited |

Incomplete verification is never SUCCESSFUL. A partially successful result says which criterion failed and what improved.

**Changed from Phase 3 (ADR-087):** a failed mandatory criterion whose parameter measurably improved used to be UNSUCCESSFUL. It is now PARTIALLY_SUCCESSFUL. Where an approved minimum improvement exists and was not met, the result stays UNSUCCESSFUL.

## What is stored

Each run appends an `outcome_assessments` row: classification, explanation, every criterion with its comparability and comparison, the measurements used and rejected, caveats, and whether engineering review is required. The record's `outcome_status` stays the automated result (ADR-088). The final outcome is written separately at finalization (`final_outcome`).

## Exceptions

The assessment raises exceptions (see [assurance-exception-management.md](assurance-exception-management.md)): MISSING_MEASUREMENT, MISSING_BASELINE, INVALID_MEASUREMENT, SENSOR_FAULT, INCOMPATIBLE_OPERATING_CONDITION, MISSING_ACCEPTANCE_CRITERIA, FAILED_ACCEPTANCE_CRITERION, MISSING_EVIDENCE and ENGINEERING_REVIEW_REQUIRED. Blocking exceptions prevent SUCCESSFUL. The next run clears exceptions that are no longer raised.

## Override

An HVAC engineer may override the automated result to SUCCESSFUL, PARTIALLY_SUCCESSFUL or UNSUCCESSFUL. The override needs a reason and an engineering explanation of at least 20 characters each, and a second person must approve it. The automated result stays on the record and in the decision (DB CHECK: `automated_outcome` is kept and differs from `final_outcome`). Performers of the work cannot override or approve their own work.
