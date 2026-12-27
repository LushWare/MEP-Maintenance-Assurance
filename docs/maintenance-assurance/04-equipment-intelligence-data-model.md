# 04. Equipment intelligence data model

**Status:** Fully implemented (schema + migrations, verified on PGlite) for the data model; Prototype for template instantiation (library function, tested; no API yet).

## 1. Hierarchy

```mermaid
flowchart TD
  CO["Company (tenant)\ncrm.companies"] --> CU["Customer (client organisation)\ncrm.customers"]
  CU --> FA["Facility\nassurance.facilities"]
  FA --> BU["Building\nassurance.buildings"]
  BU --> AR["Operational area (nested)\nassurance.operational_areas"]
  FA --> SY["Equipment system\nassurance.equipment_systems"]
  SY -. membership .- AS["Asset\nassurance.assets\n(1:1 soft ref crm.equipment)"]
  AS -. serves .-> AR
  AS -. depends on .-> AS2["Other asset\nasset_dependencies"]
  AS --> CP["Components (tree)\nasset_components"]
  AS --> PA["Parameters\nparameters"]
  PA --> LS["Limit sets (versioned, approved)\nparameter_limit_sets"]
  PA --> MP["Sensor mappings (time-bounded)\nsensor_mappings"]
  MP --> DP["Data points\ndata_points"]
  DP --> TE[("telemetry\n(partitioned)")]
  AS --> SP["Specifications (typed, verified)\nasset_specifications"]
  AS --> ST["Settings (versioned, approved)\nasset_settings"]
```

**Tenant model.** The tenant is the HVACtor company (`company_id`, a contractor or an owner-operator). A contractor serves many client organisations (`crm.customers`), each with facilities. Every assurance row carries `company_id`. Catalogue rows (templates, rules, procedures, requirements, references) with `company_id = NULL` are HVACtor platform content; a tenant can override by creating its own row with the same key.

**The FSM stays the equipment register.** `assurance.assets` is an *assurance profile* of an existing `crm.equipment` row (`fsm_equipment_id`, unique per tenant). The FSM's equipment table is not duplicated or altered (ADR-003).

## 2. Templates → assets

An equipment template (`hvactor.assurance.equipment-template/v1`, [schema](../../packages/assurance-contracts/schemas/equipment-template.schema.json)) defines, for one equipment type and arrangement:

| Section | Contents | Values? |
|---|---|---|
| `configurationOptions` | variants (fan drive, speed control…) with conditions on everything below | n/a |
| `operatingModes` | off, start_up, running(_occupied/_unoccupied), maintenance | n/a |
| `components` | component tree with parent keys and conditions | n/a |
| `specificationFields` | nameplate, OEM, design fields with group, unit, `required: false` | **Never** in the template |
| `parameters` | monitored quantities, units, expected sources, derivations, `limitsPolicy` | **Never** in the template |
| `sensorSlots` | MANDATORY / OPTIONAL / FUTURE with rationale and conditions | n/a |
| `settings` | assessment, maintenance and verification settings (`requiresApproval: true`) | **Never** in the template |
| `procedureKeys`, `ruleKeys`, categories | links to content | n/a |

`instantiateTemplate()` ([templates.ts](../../packages/assurance-core/src/templates.ts)) validates the configuration, removes components whose conditions don't match (with their children), drops derived parameters whose operands are gone, and returns everything with **all limits and settings UNCONFIGURED** plus the list of mandatory sensor slots still unmapped. The service writes the result in one transaction.

## 3. Specifications, parameters, limits and settings

| Table | Key idea |
|---|---|
| `asset_specifications` | Typed value (`value_number` / `value_text` / `value_bool`, at most one, CHECK), unit, `verified` (requires `verified_by`, `verified_at`, `source_reference_id`, CHECK), versioned. Only verified values are used by procedure readiness. |
| `parameters` | One row per monitored quantity of an asset, unit fixed (canonical SI, ADR-008). |
| `parameter_limit_sets` | Versioned sets of `design_value, expected_min/max, warning_low/high, critical_low/high`, optional per operating mode, validity window, rationale, source references, approval. CHECKs enforce band ordering; APPROVED requires approval + source + rationale; trigger makes approved values immutable (only SUPERSEDED/RETIRED and `valid_to` may change). |
| `asset_settings` | Same governance for scalar settings (intervals, tolerances, windows). |
| `engineering_references` | Citable source (OEM manual, standard clause, SOP) with optional controlled copy (`storage_key`, `sha256`). |

Resolution at runtime ([engineering-context.ts](../../packages/assurance-core/src/engineering-context.ts)): approved only, valid at the evaluation time, the mode-specific set over the general one, then the highest version. **No defaults.** An unresolved limit returns `UNCONFIGURED`, `NOT_APPROVED`, `LEVEL_NOT_SET` or `NOT_VALID_AT_TIME`, and the decision that needed it becomes `NOT_EVALUABLE`.

## 4. IoT model

`gateways` → `devices` (kind, protocol, address, installation and commissioning evidence) → `data_points` (external ref used in batches, value type, unit, sensor measurement range, stale-after) → `sensor_mappings` (data point → asset parameter, `valid_from/valid_to`; partial unique indexes allow one open mapping per data point and per parameter) → `telemetry`. Calibrations (`sensor_calibrations`, append-only) and portable instruments (`measurement_instruments`) are tracked so a reading can be flagged UNCERTAIN when calibration is overdue.

## 5. Relationships beyond the tree

- `asset_system_memberships`: an asset can belong to several systems (AHU in "Level 2 air system" and in "CHW secondary loop" as a load).
- `asset_area_services`: which areas an asset serves. Used for context (05/11) and impact.
- `asset_dependencies`: directed (CHW pump → AHU coil). Used later to suppress downstream symptoms of an upstream fault (deferred logic, data model ready).

## 6. Data dictionary

The full column-level dictionary is generated from the schema: [db/DATA-DICTIONARY.md](../../db/DATA-DICTIONARY.md) (64 Prisma models, 2 SQL-managed telemetry tables, 41 enums).
