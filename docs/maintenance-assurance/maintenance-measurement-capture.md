# Maintenance measurement capture

Measurements are captured in the existing digital inspection (Phase 3). Phase 5 does not add a second measurement table. It adds provenance to `inspection_measurements` and two capture paths.

## Phases

| Phase | When | Source |
|---|---|---|
| `PRE` | before the work, as the procedure step asks | manual instrument, BMS, VFD, or telemetry window |
| `POST` | after the work | as above |
| `FOLLOW_UP` | after submission, e.g. after a settling period or on a reviewer's request | key `followup.<postKey>`; manual or telemetry |

DB rule: the key starts with `followup.` exactly when the phase is `FOLLOW_UP`.

## Provenance kept with every value

`componentId`, `measurementLocation`, `operatingState` (one of the platform operating states), `operatingConditions` (free JSON stated by the technician), `dataQuality` (GOOD/UNCERTAIN/BAD), `dataPointIds` (telemetry), `instrumentCalibration`, `evidenceItemId`, and `requestDecisionId` for a measurement that answers a reviewer's request.

- **Instrument calibration** is copied when the value is recorded: VALID, EXPIRED or UNKNOWN. A later recalibration does not rewrite history.
- **Telemetry** values keep their sample count and window. Data quality is GOOD only when every sample is GOOD. Otherwise it is UNCERTAIN.
- **Evidence** must belong to the same inspection.
- Revisions are append-only. The newest revision of a key is used, and older ones stay in the record.

## Work window

`POST /api/assurance/v1/records/:id/inspection/work` with `{ mark: STARTED | COMPLETED, at? }` records `workStartedAt` and `workCompletedAt`. These times let the comparability check confirm that pre-work values come before the work and post-work values come after it. DB rule: completed is not before started.

## Follow-up measurements

`POST /api/assurance/v1/records/:id/inspection/follow-up-measurements` (TECHNICIAN, MAINTENANCE_SUPERVISOR, HVAC_ENGINEER):

- allowed only after submission, before the record is final, and for POST measurement steps;
- `fromTelemetry: true` reads the mean of GOOD samples over the step's window;
- the outcome is re-evaluated straight away.

An acceptance criterion that names a follow-up key keeps the outcome PENDING until that value exists.

## Measurement health

At evaluation, assurance-service asks monitoring-service (`GET /v1/internal/assets/:id/measurement-health`) for open sensor-health anomalies and the current operating state. A measurement of a parameter with an open sensor fault is not comparable, and a SENSOR_FAULT exception is raised. If monitoring cannot be reached, the assessment carries a caveat. The value is still used, but its health is unknown.
