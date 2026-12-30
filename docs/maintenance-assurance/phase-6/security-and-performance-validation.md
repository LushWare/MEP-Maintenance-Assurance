# Security and performance validation

Validated on the isolated local stack (scenarios 11, 20 and 21, and `db:verify`). Read with [14-security-and-governance.md](../14-security-and-governance.md) and [security-and-permissions.md](../security-and-permissions.md).

## 1. Authentication

| Check | Result (s11) |
|---|---|
| API call without a token | 401 |
| Forged user token | 401 |
| Unknown gateway credential | 401 |
| Gateway credential used for another gateway id | 401 (s18) |
| FSM push with the wrong secret | 403 |
| Valid FSM token of another company | Accepted but touches nothing (`synced: 0`) |

## 2. Tenant isolation

| Layer | Check | Result |
|---|---|---|
| API, by id | 13 reads (asset, facility, record, outcome, recommendation, anomaly, gateway, commissioning, pilot, checklist, KPIs, run, defect) by a user of another tenant | All 404 (s21) |
| API, writes | 10 writes (verify commissioning, commission a point, data-point details, prepare and decide a review, activate, snapshot KPIs, move a defect, run on the pilot, pilot on the facility) | All refused: 404, or 400 "Pilot not found" (s21) |
| API, lists | 8 lists, integration health, validation summary | No row of the other tenant (s21) |
| Cross-tenant evidence | Defect of tenant B verified with tenant A's passed run | 404 (s21) |
| Database | Commissioning record pointing at another tenant's data point | Refused by trigger (s20) |
| Database | Defect verified by a run of another tenant | Refused by trigger; statement rolled back (s20) |
| Ownership | Each service touches only its own tables | `check:ownership` OK (105 models) |

Not found is returned rather than forbidden, so the existence of another tenant's id is not disclosed.

## 3. Roles and four eyes (Phase 6 additions)

| Rule | Result |
|---|---|
| Technician cannot create a pilot, snapshot KPIs, record a run, move a defect | 403 (s20) |
| Performer cannot verify their own commissioning | 403 (s20); CHECK `commissioning_four_eyes` |
| Failed commissioning cannot be accepted | 400 (s20); CHECK `commissioning_no_accept_failed` |
| Preparer cannot approve the commissioning review; a supervisor cannot approve it | 403 / 403 (s20); CHECKs `pilot_review_four_eyes`, `pilot_review_approver_engineer` |
| A review with a blocking gap cannot be approved | 409 (s20); CHECK `pilot_review_no_blocking` |
| A demonstration cannot be ACTUAL; a run on a simulated pilot cannot be ACTUAL | 400 / 400 (s20); CHECK `pilot_demo_not_actual` |
| History is append-only (pilot events, KPI snapshots, validation runs, defect events, commissioning results) | Refused in the database (s20, db:verify) |

## 4. Performance (sanity only)

| Measure | Local stack | Note |
|---|---|---|
| Ingestion burst | 60 batches × 3 readings in 5.9 s; p50 80 ms, p95 111 ms, max 120 ms | s11; one laptop |
| Evaluation after the burst | 217 ms after the last batch | s11 |
| Delivery latency (KPI) | p50 40 ms, p95 546 ms | s20 KPI window |
| Interactive transaction | One record-issuing transaction took 5.19 s under CPU contention (limit 5 s) | DEF-007, not reproduced |

These are sanity bounds on a developer laptop, not service levels. Load targets must be agreed with the pilot owner, then tested (roadmap R-12).

## 5. Not tested

- Penetration test, dependency vulnerability scan and TLS configuration of a deployed environment.
- MQTT broker ACLs on the isolated stack (covered by Phase 2 tests and telemetry service tests only).
- Backup and restore (roadmap R-13).
