# Data quality and reliability report

What the platform does with bad, late, duplicated or missing data, and how it recovers. Validated on the isolated local stack with test gateways (scenarios 9, 11 and 18), not on site networks.

## 1. Reading quality

| Input | Stored as | Used for detection | Scenario |
|---|---|---|---|
| Valid reading | GOOD | Yes | s18 |
| Arriving 20 min late | GOOD + LATE_ARRIVAL | Yes | s18 |
| 10 min in the future | BAD (FUTURE_TIMESTAMP) | No | s18 |
| Different unit (inH2O on a Pa point) | BAD (UNIT_MISMATCH), never converted | No | s18 |
| Outside the sensor range | BAD (OUT_OF_SENSOR_RANGE) | No | s18 |
| Text on a numeric point | BAD (NON_NUMERIC) | No | s18 |
| Source says bad | BAD (SOURCE_BAD) | No | s18 |
| Older than the newest (out of sequence) | Stored at its own time | Yes | s18 |
| Point not on this gateway, or another gateway's point | Rejected (UNKNOWN_DATA_POINT) | — | s18, s11 |
| Mixed batch | PARTIALLY_ACCEPTED; good readings kept | — | s18 |

## 2. Duplicates and replays

| Case | Behaviour |
|---|---|
| Same batch id again (lost acknowledgement) | Answered from the stored result; no write |
| Same reading in a new batch | Counted as duplicate; one row stored |

## 3. Loss and recovery

| Case | Behaviour | Scenario |
|---|---|---|
| Sensor fault or frozen reading | Instrumentation anomaly, not an equipment condition | s9 |
| Gateway silent past its points' stale time | Listed as silent in integration health (most recent first, DEF-003); stale points listed | s18 |
| Gateway reports again | No longer listed; no restart needed | s18 |
| FSM call fails | Retried with back-off; no duplicate job (DEF-007 showed one real retry) | s6 |
| Event delivery | Transactional outbox; pending and failed counts in integration health | — |

## 4. Integrity

| Item | Result |
|---|---|
| Hash chains (anomaly, alert, work order, recommendation, record, decisions) | Intact in s6, s12, s16, s19 after DEF-002 |
| Sealed snapshots, KPI snapshots | Re-hash to the stored SHA-256 (s12, s20) |
| Append-only tables | Updates and deletes refused (s20, db:verify 560/0) |

## 5. Pilot-level data KPIs

`TELEMETRY_COMPLETENESS`, `TELEMETRY_AVAILABILITY`, `DATA_QUALITY_ERROR_RATE`, delivery latency p50/p95, gateway uptime and disconnections (MQTT only) are computed per pilot window. DEF-008 capped completeness and availability per point, so a fast-reporting point no longer hides a silent one. In scenario 20 (one AHU, about 15 s of test telemetry) every ratio was within 0..1; latency p50 40 ms and p95 546 ms on the local stack. These are not pilot figures.

## 6. Not established

Reliability over weeks, real network loss patterns, clock drift of field gateways, and the actual data-quality error rate of site sensors. They need the physical pilot.
