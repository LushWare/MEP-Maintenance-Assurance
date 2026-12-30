# Testing and validation (Phase 4, Milestone 7)

This document records how Phase 4 was tested, what was found, and what it has not covered. The run recorded here took place on 2026-12-30, on branch `phase4-anomaly-fsm`, against local Supabase, Redis and the FSM sandbox.

**Result.** All automated layers pass. All eleven demonstration scenarios pass end to end: 262 checks, 0 failures. That covers the five Phase 3 scenarios and the six Phase 4 scenarios, which include the brief's five scenarios (§24). One defect was found and fixed during M7 (evidence confidence, ADR-084). One gap remains, and it is documented: an instrumentation work order (§24 scenario 4, step 6).

## 1. Test layers

| Layer | Command | Result (M7) |
|---|---|---|
| Contracts: schemas, including negative cases (forbidden fields, no success outcome on monitoring events) | `pnpm test` (assurance-contracts) | 107 passed |
| Pure engineering logic: rules, trends, baselines, confidence, recommendations, FSM mapping, post-maintenance | `pnpm test` (assurance-core) | 314 passed |
| Service units (outbox, consumers, MQTT handling, telemetry, monitoring, assurance) | `pnpm test` (service-kit and services) | 77 passed |
| Type-check, every package and app | `pnpm type-check` | clean |
| Prisma schema | `pnpm db:validate` | valid |
| Table ownership (no service writes another's tables) | `pnpm check:ownership` | 89 models, 570 Prisma calls: OK |
| Database integrity (constraints, triggers, four-eyes, append-only, tenant triggers) on PGlite | `pnpm db:verify` | 400 passed (sections 12–18 are Phase 4) |
| Live probes per milestone (M1–M6) on an isolated stack | scratch probes | all passed at each milestone (M6: 48/48) |
| Demonstration scenarios on the live stack | `pnpm scenarios` | 11/11 scenarios, 262 checks passed |

`pnpm verify` runs every layer above except the database integrity checks (`pnpm db:verify`) and the live layers. It exits 0.

## 2. How the live validation ran

- **Isolated stack.** The five services were built and run on ports 4010–4014, with Redis database 7, the HTTPS uplink only, and the FSM sandbox on 4090 with a fresh service-token secret. Scheduler intervals were shortened through platform timing variables only: FSM 5 s, post-maintenance 5 s. A developer's own `pnpm dev` processes are not touched.
- **Live telemetry.** Scenarios 6–11 provision a gateway, create data points with the sensor's range and stale-after time, and map them to the asset. They then stream batches every 3 s through the gateway endpoint, as a real gateway would. Nothing is written to the database behind the API, except for read-only checks.
- **Engineering values.** Every limit and setting comes from `scripts/scenarios/fixtures.mjs`. These are labelled test values, entered by engineer A and approved by engineer B through the API in the local tenant. The scenario rules (`SCN.*`) are tenant rules with windows of seconds (ADR-083). They are written through the new rule-authoring endpoint and approved by a second engineer. Platform content was not changed and stays DRAFT.
- **Post-maintenance policy.** A labelled test policy (60 s window) approved in the local tenant.

Running it yourself:

```bash
pnpm stack:up && pnpm db:migrate && pnpm seed:dev
pnpm fsm:setup            # FSM_* for the sandbox in .env (local only)
pnpm dev                  # services, web and the FSM sandbox
pnpm scenarios 6 7 8 9 10 11
```

On a stack where the sandbox secret is not in `.env`, pass `FSM_SECRET_FILE=<file>` or `FSM_SERVICE_TOKEN_SECRET`. A Phase 4 scenario takes about 80 to 110 s, because it waits for real persistence and observation windows.

## 3. The brief's scenarios (§24)

| Brief | Script | Checks | What is demonstrated |
|---|---|---|---|
| 1. AHU filter DP rises | `s6-ahu-filter-condition.mjs` | 34 | Live DP rises → threshold **and** trend (one rule, averaged DP ≥ approved warning limit, slope not falling) after persistence, with the unit running past its settle time → classified anomaly (differential pressure, threshold, filter loading), HIGH confidence → open equipment alert → filter recommendation → a technician cannot approve it; the supervisor does → FSM job created automatically → it pins the exact procedure version and hash, and names the triggering rule → crew and ON_SITE synced from the FSM, anomaly still ACTIVE → inspection on the pinned version → FSM COMPLETED → supervisor verifies → monitoring starts at the first completion → no resolution while observing → APPARENTLY_RECOVERED (20 of 20 evaluations evaluable, none triggered) → anomaly cleared by the rule, alert resolved → one lifecycle of 45 entries, every one with time and actor, hash chain intact |
| 2. Pump vibration and bearing temperature | `s7-pump-multi-parameter.mjs` | 19 | High vibration alone raises **nothing** → vibration and temperature together raise one CRITICAL multi-parameter anomaly (bearing distress) naming both parameters → critical alert → bearing recommendation at high priority → high-priority FSM job → crew, EN_ROUTE, ON_SITE → inspection with photo evidence → the technician cannot verify their own work → the supervisor verifies after the post-work telemetry window → lifecycle through to monitoring |
| 3. Gradual deterioration inside the absolute limit | `s8-gradual-deterioration.mjs` | 18 | Steady running → engineer A calculates a HISTORICAL baseline (running samples only) → A cannot approve it, B does → steady running raises nothing → slow rise → trend above the approved maximum trend **and** average above the baseline maximum, still below the warning limit → developing (trend) WARNING anomaly, MEDIUM confidence (judged against a baseline) → planned recommendation → tenant workflow APPROVAL: request PENDING_APPROVAL and nothing in the FSM → the facility manager approves → job created, not urgent |
| 4. Sensor or communication fault | `s9-sensor-fault.mjs` | 16 | DP readings outside the sensor's range → SENSOR_FAULT instrumentation anomaly; **no equipment anomaly**, although the value is far above the warning limit → sensor alert → instrument-check recommendation on the INSTRUMENTATION path, no equipment maintenance → no automatic FSM job; a manual request is refused because no requirement says what the work is (**gap**, section 6) → readings restored → anomaly cleared, alert resolved → gateway silent → COMMUNICATION_FAULT anomaly with a communication alert; the equipment rule is not evaluated without data |
| 5. Maintenance done, condition persists | `s10-condition-persists.mjs` | 16 | Detected → record issued **without an FSM job** (telemetry and monitoring do not depend on the FSM) → inspection submitted and verified → the session starts from the inspection → the rule kept triggering: PERSISTS → anomaly still ACTIVE, resolution by maintenance refused (409), alert still open → history records PERSISTS → the record is VERIFIED (work done), separately from the condition → published event carries the outcome and no success field |
| (M7) Security and performance | `s11-security-performance.mjs` | 24 | Section 4 |

The Phase 3 scenarios (1–5: inspection, verification, conditional steps, failed criteria and rework, knowledge retrieval) still pass unchanged: 135 checks.

## 4. Security and performance checks (scenario 11, and the scenarios above)

**Security**: all passed. The full table is in [security-and-permissions.md](security-and-permissions.md).

- Users: no token → 401; forged token → 401.
- Gateways: an unknown credential is refused; a reading for a data point of another gateway is rejected per reading, with the reason.
- FSM: a push signed with the wrong secret → 403; a valid token for another FSM company → `synced: 0`, with no effect.
- Rules: a technician or supervisor cannot write rules (403); a document claiming APPROVED, a constant without a reason, a rule-type change, or a missing change note is refused; the author cannot approve; one version in review at a time; a rejected version leaves the approved one in effect.
- Policies and settings: a technician cannot propose the post-maintenance policy or change FSM settings; a supervisor cannot change FSM settings; invalid FSM settings are refused with the reason.
- Four-eyes (scenarios 6–8): technician approval, self-verification and baseline self-approval are refused.
- Tenant isolation: enforced by queries scoped to the token's company, by the database tenant triggers (`db:verify`), and by FSM company matching (above). A second live tenant was not available locally (section 6).

**Performance** on this local stack (a Windows laptop, all services in one machine). These are measurements, not service levels:

| Measure | Result |
|---|---|
| Sequential ingestion, 60 batches × 3 readings, each followed by an asset evaluation | 17 batches/s; latency p50 30 ms, p95 299 ms, max 373 ms |
| Evaluation lag after the burst (newest readings evaluated) | 66 ms after the last batch |
| Streaming during the scenarios (one batch every 3 s, each scenario in turn, about 35 batches per scenario) | 0 send errors |
| Detection latency (first reading above the limit → anomaly) | the rule's persistence plus its window and minimum samples (about 30 s for the scenario rules); no measurable added delay |
| Events | 935 events in the run, **all PUBLISHED**, none refused by the schema |
| Service logs over the full run | no ERROR or WARN lines |

Telemetry samples are partitioned by month, and rule evaluations store only change points and hourly heartbeats, so stored volume grows with condition changes rather than with sampling. The pilot's volume (doc 15: 4 assets) is far below what was exercised here.

## 5. Defects found in M7

| Found by | Defect | Fix |
|---|---|---|
| Scenario 8 | A trend rule that also compares against an approved baseline reported HIGH confidence. The baseline factor applied only to rules declared BASELINE or STATISTICAL. | `assessConfidence` takes the number of baseline statistics used (ADR-084), with a unit test; scenario 8 now checks MEDIUM |
| Scenario 11 | `GET /v1/rules/:key` returns the *newest* version, not the one in effect; a test assumed otherwise | Tests read the catalogue (status per version). The endpoint is documented as "newest document" |
| Before M7 (M6 probe, for the record) | Post-maintenance counts read stored evaluations, which hold only change points; `triggeredBy` was empty because `trigger_rule_key` is never populated | Live counting (ADR-079); the linkage falls back to the recommendation's trigger |

## 6. Gaps and limits of this validation

| Gap | Effect | Proposed resolution |
|---|---|---|
| **§24 scenario 4, step 6: instrumentation work order via the FSM.** No approved instrumentation requirement or procedure exists in content, and work orders need a requirement (`workAllowed`). | An instrument check cannot become an FSM job through the platform. | Pilot engineers write and approve an instrumentation requirement and procedure. Until then, a supervisor creates the FSM job and links it (`POST /work-orders/link`). |
| Validated against the FSM **sandbox**, a contract double built from HVACtor `origin/main` | Differences in the customer's FSM deployment would show at go-live | Run the work-order flow against the customer's FSM staging (pilot checklist) |
| One tenant locally | Cross-tenant isolation was checked at the database and FSM levels, not with two live user tenants | Add a second seeded tenant and a cross-tenant scenario before production |
| Performance on one laptop | Not a load test | Measure on the pilot environment during shadow mode |
| The web UI was type-checked, not driven by a browser in M7 | UI regressions in the new pages would not be caught | A browser pass over the Phase 4 pages in pilot rehearsal; user acceptance checklist below |
| Outcome assurance from pre and post measurements | Phase 5 | — |

## 7. User acceptance checklist (pilot rehearsal)

To be walked through with the pilot's roles on a staging tenant, with their own approved values:

- [ ] **Engineer:** adopts or writes a rule, replays it on history, and has it approved by the second engineer; approves a baseline; approves the post-maintenance policy.
- [ ] **Technician:** sees an alert, acknowledges it, raises a manual recommendation, and does the inspection on a work order, online and offline.
- [ ] **Supervisor:** reads an anomaly's evidence and confidence; approves a recommendation; sees the FSM job, its crew and status; verifies an inspection; reads the lifecycle; resolves by maintenance only after recovery is observed.
- [ ] **Facility manager:** sets the FSM workflow; approves a work order under the APPROVAL workflow; reads "needs attention".
- [ ] **Everyone:** the statuses (anomaly, alert, recommendation, work order, inspection and verification, observation) are understood as separate. A completed job is not read as "fixed".


---

# Phase 5 testing

Run on 2026-12-30, branch `phase5-assurance-context`.

| Suite | Result |
|---|---|
| `packages/assurance-core` (jest) | 18 suites, 384 tests pass: `outcome-assurance.test.ts` (units, comparison incl. the zero guard and trend, comparability, classification incl. partial/unsuccessful/inconclusive/pending and follow-up, criteria sets, review requirement, approval state incl. performers and DUAL, override, finalize, reopen, stage); `context-awareness.test.ts` (affected areas direct/indirect, alternatives, cycles, impact, contextual priority safeguards, policy check, requirements, compliance with unit conversion, restoration, analytics, seasonal and multi-day schedules); `verification-phase5-kinds.test.ts` (WITHIN_RANGE, TARGET_TOLERANCE, TREND_STABLE, operating-state guard) |
| `node db/scripts/verify-migrations.mjs` (PGlite) | 500 checks pass, including section 19 (outcome verification) and section 20 (context awareness) |
| service tests (`pnpm test`) | all pass; assurance-service verification fixture updated for pinned criteria |
| `pnpm type-check` (all apps incl. web) | clean |
| `pnpm db:validate`, `pnpm check:ownership` | valid; OK (97 models) |

**Not yet run:** the demo scenarios against a live stack (s12–s18), browser testing of the new pages, and a load test of the per-tenant context graph. See the Phase 5 limitations in the completion report.
