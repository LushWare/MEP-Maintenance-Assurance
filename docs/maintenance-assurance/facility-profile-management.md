# Facility profile management

A facility (`facilities`, Phase 1) gains a profile that people state. Nothing in it is inferred.

| Field | Example (illustrative) |
|---|---|
| `industry` | pharmaceutical distribution, office, food processing |
| `facilityType` | WAREHOUSE, OFFICE, FACTORY, HOSPITAL |
| `operatingModel` | "24/7 operation", "Office hours Mon–Fri", "Two shifts" |
| `criticality` | LOW, MEDIUM, HIGH, CRITICAL (assessed by the organisation) |
| `description` | free text |
| `profile` | further typed details (JSON object, DB-checked as an object) |
| `timezone` | IANA time zone: the default for every schedule in the facility |

API: `GET /api/asset/v1/facilities/:id/context` returns the buildings, the areas with occupancy now, schedule source and condition, and the facility and building schedules. `POST /api/asset/v1/facilities/:id/profile` is open to the system admin, facility manager, maintenance supervisor and HVAC engineer. Every change is written to the hash-chained configuration audit with before and after values.

Screen: `/facilities/:id`.
