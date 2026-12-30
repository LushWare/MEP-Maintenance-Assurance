# Acceptance criteria engine

What counts as "successful" for a piece of equipment is a tenant's engineering decision. Phase 5 keeps that decision in **acceptance criteria sets**: versioned, approved by four eyes, pinned on records, and free of numbers.

## Two sources of criteria

1. **The procedure's own criteria** (Phase 3). These are always evaluated.
2. **Tenant criteria sets** (`acceptance_criteria_sets`, `acceptance_criteria_set_versions`, schema `hvactor.assurance.acceptance-criteria/v1`). These are added to the procedure's criteria when they apply.

## A set document

```json
{
  "schema": "hvactor.assurance.acceptance-criteria/v1",
  "setKey": "TENANT_AHU_FILTER_OUTCOME",
  "title": "AHU filter replacement: what counts as successful",
  "applicability": { "equipmentTypes": ["AHU"], "procedureKeys": ["..."], "requirementKeys": ["..."] },
  "criteria": [ { "criterionKey": "...", "kind": "LIMIT", "limit": { "parameterKey": "...", "level": "warning_high", "op": "lte" }, "mandatory": true } ],
  "sourceReferenceKeys": ["..."]
}
```

A criterion names a **limit level or setting key**, never a value. At evaluation, `resolveSetCriteria` turns it into an engine criterion against the asset's approved values. A criterion that cannot be resolved for an asset is reported as NOT_EVALUABLE (or NOT_APPLICABLE when its configuration does not apply), with the reason. Examples: the parameter is missing, the limit is unapproved, or the measurement step is not in the procedure. It is never guessed.

Kinds: LIMIT, IMPROVEMENT, WITHIN_RANGE, TARGET_TOLERANCE, TREND_STABLE, TELEMETRY_STABLE, plus the procedural kinds. `checkCriteriaSet` validates the document beyond the JSON schema: unique keys, a parameter for each measured kind, no inline numbers.

## Lifecycle

| Step | Who | Rule |
|---|---|---|
| create / next version (DRAFT) | HVAC engineer | one open draft or review per set |
| edit draft | its author | |
| submit (IN_REVIEW) | HVAC engineer | |
| approve / reject | **another** HVAC engineer | DB: `approved_by <> created_by`; an `approvals` row (subject ACCEPTANCE_CRITERIA) with the document SHA-256; approving supersedes the previous approved version |
| retire | HVAC engineer | status RETIRED; the approved content stays immutable (DB guard) |

Event: `AcceptanceCriteriaSetApproved.v1`.

## Pinning (ADR-086)

When a record is opened (`RecordsService.openRecord`), the approved versions in force are selected for the asset's equipment type, procedure and requirement (`selectCriteriaVersions`). They are stored in `assurance_records.acceptance_criteria_version_ids`, and the skipped sets with their reasons go into the `RECORD_OPENED` event. A later approval never changes the criteria of a record already open. History stays reproducible.

## API

`/api/assurance/v1/acceptance-criteria-sets`: `GET`, `GET :id`, `POST` (new set), `POST :id/versions`, `POST versions/:versionId` (edit), `…/submit`, `…/decision`, `…/retire`, and `…/preview`, which shows what the criteria resolve to for a procedure and configuration without touching any record.
