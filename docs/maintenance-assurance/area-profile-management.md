# Area profile management

An operational area (`operational_areas`) is a floor, zone, room or process area, nested through `parent_area_id`. Phase 5 adds what makes an area sensitive.

| Field | Purpose |
|---|---|
| `areaType`, `operationalPurpose`, `description` | what the area is |
| `activities`, `products`, `materials` | what happens there and what is stored |
| `occupancyType`, `typicalOccupancy`, `maxOccupancy` | who uses it (DB: typical ≤ max) |
| `responsibleDepartment`, `responsiblePersons` | who to tell |
| `complianceCritical` | safety- or compliance-critical: **its priority is never lowered** for being unoccupied |
| `criticality` | set only through an assessment with a rationale (append-only `criticality_assessments`) |
| `status` | ACTIVE, INACTIVE (out of use: not affected by anything), DECOMMISSIONED |
| `contextProfileId` | an area profile template (see below) |

## Templates

`context_profiles` (platform and tenant) are starting points for an area type, for example "ambient storage" or "cleanroom". A template gives an area its profile type and descriptive attributes. **It never gives it a requirement or a criticality.** Those are approved per area. `GET /api/asset/v1/area-profile-templates`.

## Environmental requirements (four eyes)

`environmental_requirements`: per area, parameter and (optionally) occupancy state, versioned.

- Values: minimum, maximum, target with a tolerance. At least one is required. DB-checked: a tolerance needs a target, and the target must lie inside min/max.
- Each requirement needs at least one **source reference** (client specification, standard, regulation, product data). Values are never assumed.
- Optional: where it is measured from telemetry (asset and parameter key, both or neither).
- Workflow: DRAFT (HVAC engineer) → submit → approved or rejected by **another** HVAC engineer (DB `env_req_four_eyes`; an `approvals` row of subject ENVIRONMENTAL_REQUIREMENT). Approving supersedes the version in force. Retire with a reason.
- In force: APPROVED, within its effective dates. A state-specific version wins over the any-state one.

## Area readings and compliance

`area_measurements` are append-only readings (manual or telemetry, with quality, instrument and an optional assurance record), idempotent by `clientMutationId`. `areaCompliance()` checks the newest GOOD reading against the requirement in force at that reading's occupancy and converts units only where the conversion is exact. Results: MET, NOT_MET, NOT_EVALUABLE (no reading, poor quality, unit cannot be converted) and NO_REQUIREMENT.

## API

`GET/POST /api/asset/v1/areas`, `POST buildings/:id/areas`, `GET/POST areas/:id`, `POST areas/:id/criticality`, `POST areas/:id/environmental-requirements`, `POST environmental-requirements/:id/{submit,decision,retire}`, `POST areas/:id/measurements`. Screen: `/areas/:id`.
