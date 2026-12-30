# Maintenance outcome verification validation

The Phase 5 outcome engine (Engine A) had unit and database tests but had never run live. Phase 6 ran it end to end in scenarios 12–16, on records issued from approved recommendations, with readings entered as test values by the technician and, in scenario 16, live test telemetry.

## 1. Classification

| Case | Inputs (test values) | Expected | Observed | Scenario |
|---|---|---|---|---|
| Successful | Final filter 280 → 120 Pa, pre-filter 170 → 80 Pa | SUCCESSFUL | SUCCESSFUL; all mandatory criteria PASS; comparison names the approved minimum (20 %) and comparability | s12 |
| Successful on telemetry | DP held at ~122 Pa after replacement | Telemetry criterion PASS | PASS on 20 samples (max 124 vs warning 250) | s16 |
| No telemetry | No readings for the point | Not passed by default | NOT_EVALUABLE; SENSOR_FAULT exception (non-blocking) | s12 |
| Partial | 420 → 270 Pa (improved, still above warning) | PARTIALLY_SUCCESSFUL | PARTIALLY_SUCCESSFUL; names the failed criterion | s13 |
| Unsuccessful | 300 → 290 Pa | UNSUCCESSFUL | UNSUCCESSFUL; completed and verified work did not change that | s14 |
| Inconclusive | Pre and post at different locations | INCONCLUSIVE | INCONCLUSIVE (NOT_COMPARABLE: location) | s15 |
| Pending | Before the observation window closes | PENDING_VERIFICATION / awaiting | Outcome waited for the window, then concluded | s12–s16 |
| Persists | Condition still present after maintenance | Not successful | PERSISTS (Phase 4 s10) | s10 |

## 2. Review, decisions and finalization

| Rule | Observed |
|---|---|
| A SUCCESSFUL result needs a supervisor approval before finalization | Finalize refused before approval (s12) |
| The technician who did the work cannot approve | 403 (s12) |
| One person cannot approve twice | Refused (s12) |
| Anything other than SUCCESSFUL needs an HVAC engineer | A supervisor approval is not enough (s13); engineer approves (s13, s14) |
| INCONCLUSIVE is never approved or finalized as is | Both refused (s15) |
| Override only by an engineer, with reasons, and a second person's approval | Supervisor refused, short reason refused (s14); engineer override plus second approval accepted (s15) |
| The automated result is kept beside the final outcome | INCONCLUSIVE / SUCCESSFUL both on the record (s15); SUCCESSFUL / SUCCESSFUL (s12) |
| Finalization seals a snapshot with SHA-256 | Re-hashes to the stored value (s12) |
| A sealed record is not changed | Re-finalize and reject refused; amendment appended, snapshot unchanged (s12) |
| Follow-up on partial and unsuccessful | ENGINEERING_REVIEW proposals raised (s13, s14) |
| Reopen once, with follow-up | s16 |
| Assurance status derived at finalization | AWAITING_OUTCOME before, ASSURED / PARTIALLY_ASSURED / NOT_ASSURED after (DEF-004 fixed) |

## 3. Findings

- **DEF-004 (fixed).** The status was ASSURED as soon as the work was verified.
- **DEF-002 (fixed).** Decision details and the finalization snapshot are now stored with `storableJson`, so the hashes survive the JSONB round trip.
- **DEF-005 (open).** A comparable follow-up measurement answers the measurement request but does not replace the non-comparable post reading in the comparison. The result stays INCONCLUSIVE and needs an override. No wrong outcome is produced; the reviewer has more work (roadmap R-04).
- Observation: a recurrence is recorded in monitoring and linked to the record, but assurance does not flag the finalized record on its own; reopening is a person's decision (roadmap R-05).

## 4. Limits of this validation

The acceptance criteria and limits used are the labelled scenario fixtures, not engineering values for any real AHU. The outcome logic was validated; the engineering adequacy of any criterion was not, and cannot be without approved content.
