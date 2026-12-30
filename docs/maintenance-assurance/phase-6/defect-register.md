# Defect register (Phase 6)

Defects found while integrating and validating Phase 1–5 in Phase 6. Each is also recorded in the platform's own register (Validation and defects page, `defects` table) of the local tenant. "Verified" means a validation run that passed was recorded **after** the defect was marked RESOLVED, as the platform requires (ADR-098). Every run is SIMULATED: it proves the software, not site equipment.

| ID | Platform # | Severity | Category | Title | Found in | Status |
|---|---|---|---|---|---|---|
| DEF-001 | #3 | HIGH | DEPLOYMENT | telemetry-service did not start: dependency-injection import cycle | first start of the Phase 6 stack | Fixed, verified |
| DEF-002 | #4 | HIGH | EVIDENCE | Hash chains broken by float drift through JSONB | scenario 6, regression 1 | Fixed, verified |
| DEF-003 | #5 | LOW | USABILITY | Integration health listed the oldest 20 issues, hiding fresh failures | scenario 18 | Fixed, verified |
| DEF-004 | #6 | MEDIUM | OUTCOME_CLASSIFICATION | `assuranceStatus` ASSURED before the outcome was approved and finalized | scenario 12 | Fixed, verified |
| DEF-005 | #7 | MEDIUM | OUTCOME_CLASSIFICATION | A comparable follow-up measurement does not resolve an INCONCLUSIVE comparison | scenario 15 | Open (roadmap R-04) |
| DEF-006 | #8 | MEDIUM | EQUIPMENT_SENSOR_MAPPING | Reference reading stamped at submission fell outside the commissioning window | scenario 20 | Fixed, verified |
| DEF-007 | #9 | LOW | PERFORMANCE | Record issuing exceeded Prisma's 5 s interactive-transaction limit under CPU load | scenario 6, regression 2 | Open: not reproduced |
| DEF-008 | #11 | MEDIUM | PERFORMANCE | Telemetry completeness KPI above 100 % | scenario 20, regression 2 | Fixed, verified |

## 1. Details

### DEF-001: telemetry-service DI import cycle

- **Symptom.** Nest could not resolve `GatewaysService` (argument 4) at start-up; telemetry-service exited.
- **Cause.** A pre-existing cycle: `mqtt-ingestion → telemetry-message.handler → ingest.service → gateways.service` (for `hashCredential`) `→ mqtt-ingestion`. The new devices module changed the import order and exposed it.
- **Fix.** `hashCredential` moved to `gateways/credential.ts`, which imports nothing from the module.
- **Retest.** The service starts; telemetry unit tests pass; every scenario that sends telemetry passes.

### DEF-002: float drift breaks hash chains

- **Symptom.** Scenario 6: "anomaly history hash chain intact" failed.
- **Cause.** The CLEARED event payload held `slope: -2181.9514767748706`. It was hashed at that precision, but Prisma stored it in JSONB as `-2181.951476774871`. A probe found that 2139 of 5000 random full-precision doubles drift through a Prisma JSON write; none with 15 significant digits drift, and none drift through raw SQL.
- **Fix.** `storableJson` (`@tscrm/assurance-contracts`) rounds non-integers to 15 significant digits and normalises dates and `undefined`. It is applied before hashing and storing at every hashed JSON writer: anomaly, alert, work-order, recommendation and record event payloads; the recommendation basis; decision details; the finalization snapshot; asset audit before/after; KPI snapshots (ADR-099). Five unit tests.
- **Retest.** Scenarios 6, 12 and 16 verify the chains and the sealed snapshot after the fix.
- **Residual.** Rows written before the fix keep a mismatching hash. They are local test data; roadmap R-06 covers existing tenants.

### DEF-003: integration health hid fresh failures

- **Symptom.** Scenario 18: a gateway made silent by the test was not listed, because the list holds 20 issues, oldest first, and older test gateways filled it.
- **Fix.** Silent gateways and stale points are listed most recently lost first. Unit test added.
- **Retest.** Scenario 18 step 5.

### DEF-004: ASSURED before approval

- **Symptom.** Scenario 12: right after supervisor verification, the record's `assuranceStatus` was ASSURED. The Phase 5 documents say the assurance status is derived at finalization, after the outcome review.
- **Cause.** `recordStatus` derived the status from the verification alone.
- **Fix.** A verified record whose derived status would be ASSURED, PARTIALLY_ASSURED or NOT_ASSURED is AWAITING_OUTCOME until finalization. NOT_ASSURED from the work itself (verification rejected) is unchanged. Tests updated and one added.
- **Retest.** Scenario 12 checks AWAITING_OUTCOME before finalization and the final outcome after it.
- **Residual.** Unsealed local records written before the fix keep their stored status (no data migration).

### DEF-005: follow-up does not resolve INCONCLUSIVE

- **Symptom.** Scenario 15: pre and post readings were taken at different locations, so the comparison is NOT_COMPARABLE and the outcome INCONCLUSIVE. The engineer requested a follow-up measurement, and a comparable follow-up was recorded against the request. The request was satisfied, but the classification stayed INCONCLUSIVE, because the comparison still uses the non-comparable POST reading. Finalization then needed an engineer's override.
- **Impact.** No wrong outcome is produced, but the reviewer has to override when the data now supports a decision.
- **Status.** Open. Design change: the comparison should prefer a comparable FOLLOW_UP reading that answers the request (roadmap R-04).

### DEF-006: reference reading just after the window

- **Symptom.** Scenario 20: a correct reference reading failed REFERENCE_CHECK: "reference taken at …53.530Z, outside the telemetry window … to …53.528Z".
- **Cause.** The window ends when the server receives the commissioning. A reference stamped "now" by the client, on a clock 2 ms ahead, falls after it.
- **Fix.** `REFERENCE_CLOCK_TOLERANCE_MS` (5 min, the device-clock tolerance used for offline capture) applies to the end of the window only (ADR-100). Unit test added.
- **Retest.** Scenario 20 step 3.

## 2. Under observation

### DEF-007: interactive transaction timeout under load

- **Symptom.** Regression 2, scenario 6: the automatic FSM work-order attempt failed with "Transaction already closed … timeout 5000 ms, 5193 ms passed" inside record issuing. The outbox relay logged the same error at about the same time. The retry created the job on attempt 2 with no duplicate, but after the scenario's 30 s wait.
- **Likely cause.** CPU contention on the test laptop: a web type-check and route generation ran during the scenario.
- **Behaviour that held.** Idempotent retry; no duplicate job; the failed attempt is in the work-order history.
- **Retest.** In the quiet retest, scenario 6 created the job on the first attempt (34/34). All transaction errors in the stack logs fall within one 3-second window (16:25:16–16:25:19 local), during the concurrent type-check.
- **Status.** Open, not reproduced. If it reproduces without contention, issuing does too much inside one interactive transaction and needs work (roadmap R-12).

### DEF-008: completeness KPI above 100 %

- **Symptom.** Scenario 20: `TELEMETRY_COMPLETENESS` = 1.25.
- **Cause.** The numerator summed every received reading. A point reporting faster than its configured interval, or a short window where the expected count rounds down, gave more than expected, and that could hide a silent point.
- **Fix.** Each point counts at most its own expected readings (completeness and availability). Unit test added; scenario 20 checks that every measured ratio is within 0..1.
- **Retest.** Scenario 20 run `8b3048ad`: completeness 12/12.

## 3. Platform records

The platform numbers are in the table above. The retest run of each verified defect is listed in [test results](test-scenarios-and-test-results.md) §4.

## 4. Harness and environment issues (not product defects)

| Issue | Fix |
|---|---|
| Scenario 4 checked the evidence file on disk without the stack's `EVIDENCE_DIR` | Pass `EVIDENCE_DIR` to the harness |
| Scenario 5 document download hash: the isolated stack used a separate `DOCUMENT_DIR` | Launcher points `DOCUMENT_DIR` to the repository `.data/documents` |
| Scenario 18 matched the second test gateway by serial prefix | Match `serial:` exactly |
| Phase 5 verification scheduler default (300 s) kept outcomes pending in tests | Stack sets `VERIFICATION_WINDOW_CHECK_SECONDS=5` |
| Git Bash rewrote `/api/...` arguments into Windows paths | Probe tools take paths without the leading slash |
