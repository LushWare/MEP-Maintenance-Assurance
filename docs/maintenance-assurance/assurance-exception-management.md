# Assurance exception management

An exception (`assurance_exceptions`) is something that stands in the way of a trustworthy outcome and needs a person to act. Exceptions are raised by the outcome assessment or by the served-area check, never by hand, and they are never deleted.

## Categories

| Category | Typical cause | Blocking | Follow-up | For |
|---|---|---|---|---|
| MISSING_MEASUREMENT | a pre/post value is absent or stale | yes | REQUEST_MEASUREMENT | technician |
| MISSING_BASELINE | no approved baseline to compare with | yes | CONFIGURE_APPROVED_VALUES | engineer |
| INVALID_MEASUREMENT | not finite, BAD quality, not comparable | yes | REQUEST_MEASUREMENT | technician |
| SENSOR_FAULT | open sensor-health anomaly on the parameter | yes | INSTRUMENT_CHECK | technician |
| INCOMPATIBLE_OPERATING_CONDITION | pre and post taken in different operating states | yes | REQUEST_MEASUREMENT | technician |
| MISSING_ACCEPTANCE_CRITERIA | no measurable mandatory criterion, or an unapproved value | yes | CONFIGURE_APPROVED_VALUES | engineer |
| FAILED_ACCEPTANCE_CRITERION | a criterion failed | yes | FOLLOW_UP_MAINTENANCE / ENGINEERING_REVIEW | engineer |
| MISSING_EVIDENCE | required photos/documents missing | yes | PROVIDE_EVIDENCE | technician |
| ENGINEERING_REVIEW_REQUIRED | e.g. expired calibration, review comparability | yes | ENGINEERING_REVIEW | engineer |
| AREA_REQUIREMENT_NOT_MET | served area outside its approved requirement after the work | **no** | AREA_INVESTIGATION | facility manager |

(The table shows the usual assignments. The assessment sets each exception's fields.)

## Lifecycle

`OPEN` → `CLEARED` (a later assessment no longer raises it; system) · `RESOLVED` (a person fixed it) · `WAIVED` (a person accepts it).

- DB: one open exception per (record, category, subject). Facts are immutable, an exception is closed once, and it is never deleted.
- Closing needs a resolution of 10+ characters. Only an HVAC engineer waives a blocking exception. A supervisor may close those assigned to a technician or supervisor, and the assigned role may close its own.
- An exception people resolved or waived is not raised again by re-evaluation.
- Area exceptions are kept by the area check only. Engine re-runs do not clear them.

## API and screens

`GET /api/assurance/v1/outcome-assurance/exceptions?status=&category=&recordId=` · `POST …/exceptions/:id/close {status, resolution}`. Open and blocking counts and the breakdown by category are on the [dashboard](maintenance-assurance-dashboard.md).
