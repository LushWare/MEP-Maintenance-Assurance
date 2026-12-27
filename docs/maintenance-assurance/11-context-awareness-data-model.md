# 11. Context awareness data model

**Status:** Schema-design completed and implemented in the database (context tables, verified). Rule-side context applicability: Fully implemented (library, tested). Context resolution service and criticality calculation: Not started. Criticality weighting policy: Awaiting engineering input.

## 1. Why context matters

The same reading means different things in different places. A supply-air deviation in an unoccupied office at night is not urgent; the same deviation in a pharmacy store room or a data hall is. Context changes **whether a rule applies** and **how a finding is prioritised**. It never changes an approved limit implicitly: if an area needs tighter limits, the engineer approves a separate limit set (optionally per operating mode) or an environmental requirement.

## 2. Model

```mermaid
erDiagram
  OPERATIONAL_AREA ||--o{ ASSET_AREA_SERVICE : "served by"
  ASSET ||--o{ ASSET_AREA_SERVICE : serves
  OPERATIONAL_AREA }o--|| CONTEXT_PROFILE : "has profile"
  OPERATIONAL_AREA ||--o{ ENVIRONMENTAL_REQUIREMENT : requires
  OPERATIONAL_AREA ||--o{ OPERATING_SCHEDULE : "operates on"
  OPERATING_SCHEDULE ||--o{ OPERATING_SCHEDULE_RULE : weekly
  OPERATING_SCHEDULE ||--o{ OPERATING_SCHEDULE_EXCEPTION : "dated exceptions"
  ASSET ||--o{ CRITICALITY_ASSESSMENT : history
  OPERATIONAL_AREA ||--o{ CRITICALITY_ASSESSMENT : history
  ASSET ||--o{ ASSET_DEPENDENCY : upstream
```

| Table | Content |
|---|---|
| `facilities.facility_type`, `buildings.building_type` | Facility and building type (free text in the MVP, catalogue later). |
| `operational_areas.operational_purpose`, `.context_attributes` | What the area is for, plus typed details validated against the profile type's attribute schema (§6). |
| `context_profiles` | Reusable profile per area type (OFFICE, DATA_CENTRE, CLEANROOM, HEALTHCARE, LABORATORY, RETAIL, HOTEL, WAREHOUSE, MANUFACTURING, OTHER) with free-form `attributes` (for example `humidityControlled: true`). Platform rows plus tenant overrides. Profiles carry **no numeric limits**. |
| `environmental_requirements` | Approved per-area conditions: parameter key, unit, min/max/target, optional occupancy state, versioned, approval + source required (CHECK), immutable once approved. |
| `operating_schedules` / `_rules` / `_exceptions` | Weekly occupancy rules in local time + dated exceptions (holidays, events), per area. |
| `criticality_assessments` | Append-only history of asset and area criticality with rationale, factors and assessor. The current value is cached on `assets.criticality` / `operational_areas.criticality`. |
| `asset_area_services`, `asset_dependencies` | What an asset serves; what it depends on. |

## 3. Context attributes available to rules

Rules reference context only through `applicability.context` with a fixed attribute set (schema-enforced):

| Attribute | Resolved from |
|---|---|
| `asset.criticality` | `assets.criticality` |
| `area.criticality` | Highest criticality among areas the asset serves |
| `area.profileType` | Profile of the served areas (any match) |
| `facility.facilityType` | `facilities.facility_type` |
| `schedule.occupancyState` | Served area schedule at evaluation time, exceptions first. Unknown → attribute absent → rule NOT_APPLICABLE (never assumed OCCUPIED). |

Example: `AHU.SAT_DEVIATION_CAPACITY` applies only when `schedule.occupancyState = OCCUPIED` (tested: unknown occupancy → NOT_APPLICABLE).

## 4. Prioritisation (provisional, needs engineering sign-off)

The recommendation's proposed priority = f(rule severity, max(asset criticality, served-area criticality), whether an environmental requirement of a served area is currently breached). A provisional matrix is below. It is a **policy setting per tenant**, to be approved, and the supervisor can always override it:

| Severity \ criticality | LOW | MEDIUM | HIGH | CRITICAL |
|---|---|---|---|---|
| INFO | LOW | LOW | NORMAL | NORMAL |
| WARNING | LOW | NORMAL | HIGH | HIGH |
| CRITICAL | NORMAL | HIGH | EMERGENCY | EMERGENCY |

Priorities map 1:1 to the FSM's existing job priorities (LOW / NORMAL / HIGH / EMERGENCY).

## 5. Criticality assessment

Factors recorded per assessment (structure, no scoring weights yet): consequence for occupants/process, regulatory/contractual environment requirements, redundancy (N, N+1), time to restore, served-area profile. The scoring method is Awaiting engineering input; until it is decided, criticality is entered directly by a FACILITY_MANAGER or HVAC_ENGINEER with a rationale.

## 6. Extensible context profiles (data model now, content later)

Phase 1 implements only the generic model. Industry detail lives in `operational_areas.context_attributes` (and profile defaults in `context_profiles.attributes`), validated by a JSON Schema per `profile_type` that will be added as content (`content/context-profiles/*.schema.json`, Not started). Numbers that matter for decisions (for example a storage temperature range) **never** live in these attributes: they become approved `environmental_requirements` rows. The attributes describe *what* the area is; requirements say *what must be maintained*.

| Profile family | Attributes the schema will cover (descriptive) | Becomes an approved requirement |
|---|---|---|
| Manufacturing | products manufactured, production processes, production machinery served, cleanroom classification and standard cited, process shifts | process temperature/RH bands, pressure cascade, air-change or particle requirements |
| Warehousing | stored product categories, storage zones, storage conditions class, product sensitivity, storage criticality, regulatory regime (for example GDP for pharmaceuticals) | temperature and humidity bands per zone, excursion tolerance |
| Commercial buildings | building usage, occupancy pattern and density, tenant identity and lease requirements, indoor environment class | indoor temperature/RH bands per occupancy state, tenant SLA conditions |

Example (illustrative only, values invented):

```json
{
  "profileType": "WAREHOUSE",
  "operationalPurpose": "Ambient pharmaceutical storage, zone B",
  "contextAttributes": {
    "storedProductCategories": ["pharmaceutical_ambient"],
    "storageZone": "B",
    "storageCriticality": "HIGH",
    "regulatoryRegime": "GDP (to be confirmed by the customer)"
  }
}
```

The temperature band for zone B would be an `environmental_requirements` row with its source (customer's quality agreement) and an engineer's approval.

## 7. Dependencies

Operational dependency (`asset_dependencies`) plus served areas lets later phases answer "what is affected if CHWP-001 fails" and suppress downstream symptoms. Phase 1: data model only.
