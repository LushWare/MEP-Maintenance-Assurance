# 27. Phase 3 testing report (Phase 3, Milestone 6)

**Status:** All checks pass (2026-12-29). `pnpm verify` passes, with 519 automated tests plus the schema and ownership checks. The five scenario scripts pass on the local stack, with 135 of 135 checks. All engineering content remains Prototype content (DRAFT, illustrative). The scenarios run on local test data only (§4).

This report covers deliverable 17 of the Phase 3 brief (§24). It states what is tested, how to run it, the results, and what is not tested.

## 1. How to run

| What | Command | Needs |
|---|---|---|
| Everything that runs without the stack | `pnpm verify` | Nothing running. Packages are built, type-checked and tested; migrations are checked on an in-memory Postgres (PGlite); the Prisma schema and data ownership are checked. |
| The five scenarios | `pnpm scenarios`, or `pnpm scenarios 1 4` for some | Local Supabase and Redis (`pnpm stack:up:min`), `pnpm db:migrate`, `pnpm seed:dev`, and the services (`pnpm dev:services`). |

Stop `pnpm dev:services` before `pnpm verify` on Windows: running services lock the Prisma engine DLL, and `prisma generate` then fails with EPERM.

The scenario scripts live in [`scripts/scenarios/`](../../scripts/scenarios/):
- `run.mjs` is the runner;
- `lib.mjs` is the harness: API clients for the six local users, approval helpers and the form filler;
- `fixtures.mjs` holds the test values;
- `s1` to `s5` are the scenarios.

The scripts refuse to run unless Supabase, the gateway and the database are all on localhost.

## 2. Automated suites (`pnpm verify`)

| Suite | Tests | What it covers |
|---|---|---|
| Database migrations (`db/scripts/verify-migrations.mjs`) | 172 | Every migration is applied to a fresh database. CHECK constraints, triggers and append-only rules are each exercised: approvals, record events, procedure versions, offline batches, clarifications, issued reports and knowledge answers. Section 11 covers evidence integrity (§5). |
| Contracts (`packages/assurance-contracts`) | 95 | JSON schemas and all content files: templates, rules, procedures, requirements and knowledge. |
| Engine (`packages/assurance-core`) | 175 | Rule engine, telemetry assessment, verification and outcome, status model, procedure readiness, form logic and field types, procedure builder checks, grounding of answers, audit chain and record seal. |
| Service kit | 13 | Auth (user and service tokens), roles, file store. |
| Asset service | 14 | Knowledge and document services. |
| Assurance service | 15 | Evidence store (content addressing, tamper refusal), record status transitions, verification service. |
| Telemetry service | 31 | HTTPS and MQTT ingestion, idempotency, rejections. |
| Gateway simulator | 4 | Simulated gateway buffer and envelopes. |
| Prisma schema and ownership | 2 checks | `prisma validate`; 73 models owned, 348 Prisma calls respect service ownership. |

New in Milestone 6:
- 15 evidence-integrity checks in the migration suite;
- 1 grounding test, for a heading that should not be quoted in place of a sentence (§6).

## 3. The brief's test list, and where each item is tested

"Unit" means `pnpm verify`; "S1" to "S5" are the scenarios (§4). The milestone e2e runs of Milestones 1 to 5 are recorded in docs 22 to 26.

| Area (brief §22) | Item | Where |
|---|---|---|
| Knowledge | Create items; link to equipment and components | S1, S2 (items with equipment, component and parameter keys; context for the component); M1 e2e (doc 22) |
| | Upload documents; manage versions | M1 e2e (doc 22); S1 harness (approved source document); unit (document files, extraction) |
| | Approve and reject | S1, S2 (second engineer approves); M1 e2e (own approval refused, rejection needs a comment) |
| | Retrieve; source traceability | S5 (cited answer; document hash and page; download re-hashed); S1 (knowledge context) |
| Rule engine | Time-based; condition-based; multiple conditions | Unit (rule engine: elapsed, runtime, cycles, events, threshold, Kleene AND, trend); S1 (time-based, live); S2 and S3 (event-based, live) |
| | Missing, stale, invalid data | Unit (NOT_EVALUABLE on stale data, missing or unapproved limits, out-of-range values) |
| | Rule approval and versioning | S1, S2 (adopt by engineer A, approve by engineer B); unit (DRAFT rule never evaluated outside simulation; highest approved version used); migrations (rule versions append-only) |
| | No duplicate recommendations | S1 (re-evaluation raises no second recommendation; second work order refused); migrations (one open anomaly per asset and rule) |
| Procedures | Create, add steps, safety, measurements, criteria, evidence | Unit (procedure builder checks); M3 e2e (doc 24); S3 (a new conditional step published) |
| | Publish; version immutability | S1 to S3 (published with the document hash in the approval); migrations (published versions immutable); S3 (records pin the version) |
| Inspections | Generate; mandatory steps; skip optional steps | S1 to S4 |
| | Conditional fields | S1 (answer-based: replacement steps), S3 (configuration: belt against direct drive) |
| | Measurements; evidence; submit | S1, S2, S4 |
| | Incomplete submission refused | S1, S3 (409 with the missing steps) |
| Supervisor review | Approve | S1, S2, S3 |
| | Reject | S3 (reason required; recorded in the history) |
| | Request rework | S4 (RETURN with a reason; corrections as revisions; resubmission) |
| | Permissions | S1 (technician cannot verify own work); S2 (only a performer answers a clarification); unit (status model, segregation of duties) |
| | Audit records | S1 to S4 (hash-chained history verified); S4 (reason of the return in the history) |
| | Immutable historical submissions | S4 (original reading and answer kept as revision 1; database refuses UPDATE and DELETE; failed evaluation kept); migrations §11 |
| Integration | Equipment → knowledge → rule → requirement → procedure → work order → inspection → measurement and evidence → supervisor approval → verification record | S1 (AHU), S2 (pump) |

## 4. Scenario scripts

Each scenario creates a new asset from the platform template. It then goes through the API with the six local users:
- engineers A and B, so every approval has four eyes;
- the supervisor, the technician and the facility manager.

Database access is used only to check what the API must not be able to do: overwrite or delete a row, or change a file. No state is set directly in the database.

**Test values.** The platform content stays DRAFT with no limits (ADR-010), but a real workflow needs approved values. Engineer A enters each one through the API from `fixtures.mjs`, and engineer B approves it, exactly as with real values. Each one cites the approved local document `SCENARIO.TEST.SOURCE` and has the rationale "SCENARIO TEST VALUE: local test data, not engineering guidance." The values exist only in the local tenant and never in content (ADR-045).

**Reuse between runs.** Approved knowledge, tenant rules and procedure versions published by the harness are reused by later runs. Assets and records are new every run.

### 4.1 Scenario 1: AHU filter maintenance (`s1-ahu-filter.mjs`, 40 checks)

1. The supervisor registers an AHU from the template (belt drive, VFD, commissioned a year ago). The asset has two FILTER_BANK components and the filter pressure-drop parameters, with no limits yet.
2. A filter-maintenance knowledge item is created for AHU, FILTER_BANK and both pressure-drop parameters. It cites the approved source and is approved by engineer B, and the knowledge context for the filter bank lists it.
3. The time-based rule `AHU.FILTER_INSPECTION_DUE` is adopted and approved for the tenant. The filter procedure is published with the requirement it serves, and the approval records the document hash.
4. Readiness first lists the missing values: OEM final pressure drops and classifications, the warning limits, the fan current range and the settings. Once a second engineer approves those values (test fixtures, §4), the procedure can be issued.
5. The supervisor runs the evaluation. The rule proposes a TIME_BASED recommendation whose stored basis is intact and names the rule. Evaluating again adds no second recommendation.
6. The supervisor approves it and issues the work order (the assurance record, ADR-020). The record pins the approved version and is not a simulation, and the FSM checklist comes from the same version. A second work order for the recommendation is refused.
7. The technician starts the inspection, and an immediate submit is refused and lists the missing steps. The technician then completes it:
   - pressure drop recorded before and after (final filter 280 → 120 Pa);
   - both filters LOADED, decision "replace both", which shows the replacement steps and hides the reason for not replacing;
   - batch details and three photos as found and as left;
   - signature.
8. The submission goes to supervisor review. Every criterion passes against the approved values; the telemetry stability check stays PENDING until its window closes.
9. The technician cannot verify their own work; the supervisor verifies.
10. The verification report is issued. Its bytes match the recorded SHA-256, every evidence file is re-checked, and the hash chain of the history is intact.

### 4.2 Scenario 2: pump bearing inspection (`s2-pump-bearing.mjs`, 30 checks)

1. A chilled-water pump (VFD, greased bearings) is registered with its four BEARING components and the bearing frame.
2. Bearing knowledge is approved. The event-based rule `CHWP.FAULT_OR_ABNORMAL_SHUTDOWN` and the bearing procedure are approved.
3. Readiness needs the lubricant specification for a greased pump; optional OEM values do not block.
4. The technician records an ABNORMAL_SHUTDOWN on the inboard bearing. That raises an EVENT_BASED recommendation that names the event, with its priority explained, and the supervisor issues the work order.
5. The form includes the VFD and grease steps. The technician records:
   - vibration (pump 3.1 → 2.2 mm/s) and bearing temperature (52 → 47 °C);
   - noise and seal observations;
   - photos of the seal, coupling and guard.
6. The technician submits. The supervisor asks a clarification about the alignment readings, and VERIFY is refused until the technician answers.
7. Criteria pass. The vibration-reduction criterion is NOT_APPLICABLE, because this work was raised by a shutdown and not by a vibration rule.
8. The supervisor verifies, and the issued report holds the measurements, evidence and the clarification.

### 4.3 Scenario 3: conditional inspection (`s3-conditional.mjs`, 20 checks)

1. A new version of the fan procedure adds a direct-drive-only step (`insp.direct_fan_mount`) next to the belt-only steps, and is published. The builder preview renders different forms for BELT and DIRECT.
2. Two AHUs are registered: belt-drive and direct-drive. A fan fault on each raises a work order on the same procedure version. Only the belt unit needs belt and fan-bearing values before issue.
3. Irrelevant steps are excluded:
   - the belt form has the belt-only steps and not the direct-drive check, and the direct form has the opposite;
   - an answer to a belt step on the direct-drive inspection is refused;
   - belt-only criteria do not apply to the direct unit.
4. Required steps stay mandatory:
   - each incomplete submission is refused with its own missing steps, and none of the excluded ones;
   - leaving out one required belt measurement still blocks the submission;
   - optional steps are skipped without blocking.
5. Both inspections are submitted. The supervisor:
   - rejects the direct-drive one (a reason is required, and it is recorded in the hash-chained history);
   - verifies the belt-drive one.

### 4.4 Scenario 4: failed inspection criteria (`s4-failed-criteria.mjs`, 28 checks)

1. A filter work order is issued with an approved final-filter warning limit.
2. The technician records 330 → 310 Pa after replacing the final filter only.
3. The engine fails `ff_dp_below_warning` against the approved limit, and names the limit set it used. `ff_dp_reduced` fails as well: 6 % against an approved minimum of 20 %. The pre-filter criterion does not apply.
4. The submission is accepted: a failed criterion is a result, not a missing step. The evaluation stored with the failure is append-only, and the record goes to review with outcome UNSUCCESSFUL.
5. The supervisor returns the work. A reason is required.
6. The technician corrects the seal answer and re-measures (140 Pa), adding a new photo. Nothing of the original is lost:
   - the original reading and answer are kept as revision 1;
   - every original evidence item keeps its hash;
   - the database refuses to overwrite the reading or delete the evidence;
   - changed bytes on disk are refused by the API (404), and served again once restored.
7. After resubmission the criteria pass and the supervisor verifies. The record keeps everything:
   - both submission evaluations (the failure and the pass);
   - submit, return, resubmit and verify, with the reason, in an intact hash chain;
   - the issued report shows each corrected value with the original beside it.

### 4.5 Scenario 5: engineering knowledge retrieval (`s5-knowledge-retrieval.mjs`, 17 checks)

1. The technician opens an AHU filter work order and asks how filter loading is detected and what to inspect.
2. The answer is quoted from approved knowledge:
   - every statement cites a passage and appears word for word in it;
   - every passage is an approved item or an approved document version (checked in the database).
3. The task shows its approved procedure version and the approved sources it cites, and the knowledge context lists the approved documents for the filter bank.
4. The manufacturer datasheets the platform procedure relies on are shown as not approved (`NOT_IN_CATALOGUE`): a stated gap, not a source.
5. Each passage names its item and version, or its document version, file hash and page. The cited document downloads with exactly that hash, and the question is logged.
6. Missing information is stated as a gap:
   - a pump impeller question that only drafts cover gets no statements and the "no approved knowledge" notice;
   - search and the knowledge context state the gap too;
   - asked for a limit, the answer states no number that is not in a cited approved source, and carries the caveat.

### 4.6 Results

| Run | S1 | S2 | S3 | S4 | S5 |
|---|---|---|---|---|---|
| 2026-12-29, final | 40/40 | 30/30 | 20/20 | 28/28 | 17/17 |

The whole set takes about a minute. Each scenario was also run twice in a row: the second run reuses the approved content and passes.

## 5. Evidence integrity

| Property | Enforced by | Tested in |
|---|---|---|
| Measurements, answers, evidence, evaluations and record events cannot be updated or deleted | Append-only triggers | Migrations §11 (UPDATE and DELETE of each, including rewriting a failed evaluation as a pass); S4 (live) |
| A correction is a new revision; the original stays | `revision` with a unique (inspection, key, revision) | Migrations §11; S4 (revision 1 = 310 Pa, revision 2 = 140 Pa) |
| Evidence bytes match their hash on every read | Content-addressed file store re-hashes on read | Assurance-service unit test (tampered file refused); S4 (live tamper and restore) |
| Issued reports match their hash | Same, plus append-only `assurance_reports` | M5 e2e (doc 26); S1, S2 (bytes re-hashed after download) |
| The record history is not rewritten | Hash chain plus append-only events | Unit (`verifyAuditChain` detects an edited entry); S1 to S4 (chain verified after every scenario) |
| Retried and offline uploads are stored once and not dated in the future | Unique client mutation id; CHECKs | Migrations §9; M4 e2e (doc 25) |
| A report shows what was corrected | Issued report lists earlier revisions (§6) | S4 |

## 6. Defects found by the scenarios, and fixed

1. **The issued report hid corrected values.** It showed the current answer or measurement and the number of revisions, but not the earlier values, so the original 310 Pa reading could not be read from the stored record. Each answer and measurement in `hvactor.assurance.verification-report/v1` now carries `earlier`: the superseded revisions with value, who and when. The report page lists them in the revisions column. Reports issued before the change are unchanged; they have no `earlier`.
2. **Headings quoted as answers.** In a document whose first line is a title before `[page 1]`, the title matched the question as well as the first sentence did, and won the tie. The answer then quoted "AHU filter bank guidance …" from a passage with no page. Now a punctuated sentence wins a tie over a heading, both in choosing the passage of a document and in choosing the sentence to quote. A unit test covers it.

## 7. Not tested

- **The model path of knowledge answers** (`KNOWLEDGE_ANSWER_PROVIDER=anthropic`). There is no API key here. The grounding check it must pass is unit-tested.
- **Browser interaction.** Printing, the camera scanner, the offline outbox in a real browser and client-side forms are not tested. The pages were checked by server rendering for the supervisor: the record page, the report page with the earlier revisions, and the Ask page.
- **The end of the observation window.** The scheduler checks every 300 s by default, so the scenarios stop at PENDING_MEASUREMENT for the stability criterion. The outcome transitions after the window are covered by unit tests of the status model and verification.
- **Telemetry-driven triggers in the scenarios.** Threshold rules on live telemetry are covered by unit tests and the Phase 3 Milestone 2 e2e (doc 23). The scenarios trigger by time and by events.
- **FSM work orders.** There is no FSM adapter (ADR-020): the assurance record is the work order. The FSM checklist export is checked (S1).
- **Load and concurrency** beyond the advisory locks used for numbering and history.

## 8. Local data the scenarios leave

Every run adds the following to the local tenant (`dev-company-0001`):
- assets tagged `SCN1-AHU-…`, `SCN2-CHWP-…`, `SCN3-BELT-…`, `SCN3-DIRECT-…` and `SCN4-AHU-…`;
- their approved test values, records, evidence files and issued reports.

The first run also adds:
- the approved document `SCENARIO.TEST.SOURCE`;
- the knowledge items `SCN.AHU.FILTER_MAINTENANCE` and `SCN.CHWP.BEARING_INSPECTION`;
- tenant versions of the filter, bearing and fan procedures, and the tenant rules `AHU.FILTER_INSPECTION_DUE` and `CHWP.FAULT_OR_ABNORMAL_SHUTDOWN`.

Records and evidence are append-only by design, so the only way to remove them is to reset the local database (`supabase db reset`, then `pnpm db:migrate` and `pnpm seed:dev`).
