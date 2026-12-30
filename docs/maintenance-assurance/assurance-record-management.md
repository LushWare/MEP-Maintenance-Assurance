# Assurance record management

An assurance record (`assurance_records`, Phase 1) is the single record of one piece of maintenance work. Phase 5 adds the outcome lifecycle and the final seal. It does not add a second record type.

## Status model (unchanged, extended)

Four statuses stay separate: execution, procedure verification, maintenance outcome and assurance (derived). `RecordStatusService.apply` is still the only way to move them. Phase 5 adds:

| Column | Meaning |
|---|---|
| `acceptance_criteria_version_ids` | criteria set versions pinned when the record was opened |
| `outcome_status` | the **automated** result, as the engine last set it |
| `final_outcome` | written once at finalization: the automated result, or the approved override |
| `review_requirement` | AUTO, SUPERVISOR, ENGINEER or DUAL, as applied at finalization |
| `follow_up_of_record_id` | the record whose shortfall or reopening led to this one |

## Lifecycle (derived, never stored)

`assuranceStage()` reads the stored facts and returns one of: NOT_STARTED, AWAITING_PRE_MEASUREMENTS, PRE_MAINTENANCE_CAPTURED, MAINTENANCE_IN_PROGRESS, AWAITING_POST_MEASUREMENTS, AWAITING_VERIFICATION, PENDING_ENGINEERING_REVIEW, INCONCLUSIVE, VERIFIED_SUCCESSFUL, VERIFIED_PARTIALLY_SUCCESSFUL, VERIFIED_UNSUCCESSFUL, REOPENED, CANCELLED. Because it is derived, it cannot drift from the facts.

## Finalization (seal)

`POST /api/assurance/v1/outcome-assurance/records/:id/finalize` (supervisor or engineer; the system for AUTO):

1. `canFinalize`: the record is verified, the outcome is not pending, INCONCLUSIVE only with an approved override, no open measurement request, not rejected, and the approvals meet the requirement.
2. A FINALIZE decision is appended.
3. The final snapshot is built and its canonical-JSON SHA-256 stored (`snapshot_sha256`). It holds the record, the outcome (automated, final, override, review requirement and reasons), the assessment with its criteria and measurements, every decision with its chain hash, the exceptions, the evidence hashes, and the served-area condition.
4. The assurance status is derived with the final outcome. Engineering review is marked done by the approving engineer where it was required.
5. `RECORD_FINALIZED` and `ASSURANCE_STATUS_DERIVED` record events and the `AssuranceOutcomeGenerated.v1` event.
6. On PARTIALLY_SUCCESSFUL or UNSUCCESSFUL (unless the review policy disables it), a follow-up ENGINEERING_REVIEW recommendation is raised and a `FOLLOW_UP_RAISED` event is written. A record opened from that recommendation is linked through `follow_up_of_record_id`.

DB rules: a sealed record is fully immutable (`assurance_guard_sealed_record`). A sealed, non-cancelled record has a final outcome that is neither PENDING nor INCONCLUSIVE.

## Reopen and amend (ADR-089)

A sealed record is never edited.

- **Reopen** (`…/reopen`, supervisor, engineer or facility manager, reason of 20 characters or more, once per record) appends a REOPEN decision and raises a follow-up recommendation. Event `AssuranceRecordReopened.v1`. The new work happens in the follow-up record.
- **Amend** (`decisions` with `kind: AMEND`) appends a note to the final record, with a reason.

## Automatic finalization

`VerificationScheduler` (every `VERIFICATION_WINDOW_CHECK_SECONDS`) calls `autoFinalizeDue()`. A record is finalized by the system only when the review requirement is AUTO, meaning the policy allows it, the result is SUCCESSFUL, and neither the equipment nor its served area is HIGH or CRITICAL.
