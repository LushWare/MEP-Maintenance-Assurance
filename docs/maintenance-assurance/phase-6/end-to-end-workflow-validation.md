# End-to-end workflow validation

The full chain from reading to sealed outcome, each step with the scenario check that proves it on the isolated local stack. Every reading is simulated test data. Results: [test results](test-scenarios-and-test-results.md).

| # | Step | Expected | Evidence | Result |
|---|---|---|---|---|
| 1 | Gateway sends readings | Accepted, assessed, stored once | s18 §1–3; s11 burst 180/180 | Pass |
| 2 | Point commissioned | Reference check, four eyes, COMMISSIONED | s20 §3 | Pass (software only) |
| 3 | Rule detects the condition | Only on approved values; after persistence; classified | s6 §2–3; s7; s8 | Pass |
| 4 | Instrumentation fault kept apart | Sensor or communication anomaly, not equipment | s9; s18 §5 | Pass |
| 5 | Alert with context | Severity unchanged; contextual priority with reasons | s6 §4; s17 | Pass |
| 6 | Recommendation | Proposed for a person; basis cited; technician cannot approve | s6 §5; s7 | Pass |
| 7 | FSM work order | Created after approval, idempotent, retried on failure | s6 §6–7 (retest); s11 FSM token checks | Pass against the sandbox |
| 8 | Record and inspection | Issued from the approved procedure; online and offline capture | s1–s4; s19 | Pass |
| 9 | Supervisor verification | Four eyes; execution and verification separate from outcome | s12 §1 | Pass |
| 10 | Monitoring after maintenance | Condition clears; APPARENTLY_RECOVERED (never "fixed") | s6; s16 §3 | Pass |
| 11 | Outcome | Classified from approved criteria; review by policy; final outcome sealed | s12–s15 | Pass |
| 12 | Follow-up | Raised for partial and unsuccessful; reopen once | s13, s14, s16 | Pass |
| 13 | Recurrence | Linked to the maintenance; sealed record unchanged | s16 §4–5 | Pass |
| 14 | Pilot sign-off | Checklist computed, four eyes, activation bound to the hash | s20 §2, §5 | Pass for every refusal path; **Blocked** for approval and activation (DRAFT requirements) |
| 15 | KPIs | From records, classified, NOT_MEASURED where unknown | s20 §6 | Pass |
| 16 | Validation and defects | Runs recorded; defect verified only by a later passed run | s20 §7–8; register | Pass |

## Breaks found along the chain

- Step 3 → 13: hash chains broke on float drift (DEF-002). Fixed; s16 proves the chains across detection, recurrence and finalization.
- Step 9 → 11: the record showed ASSURED before the outcome decision (DEF-004). Fixed.
- Step 7: a transient database transaction timeout delayed one FSM job by about 48 s (DEF-007). The retry absorbed it.
- Step 11: an INCONCLUSIVE comparison cannot be resolved by a follow-up measurement without an override (DEF-005, open).

## Not validated end to end

The physical part of steps 1–2 (site sensors and gateways), step 7 against a customer FSM, and step 14 activation.
