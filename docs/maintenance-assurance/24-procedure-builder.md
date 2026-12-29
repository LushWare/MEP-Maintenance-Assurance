# 24. Procedure builder (Phase 3, Milestone 3)

**Status:** Implemented and verified on the local stack (2026-12-29). Platform procedures remain Prototype content (DRAFT, illustrative). A procedure is used for work only after a tenant engineer adopts or writes it and a second engineer approves it.

Until this milestone, procedures existed only as content files: nothing could approve them, so readiness always reported "procedure not approved". The builder lets an organisation's HVAC engineers keep their own versions of a procedure. They adopt a platform example or start from a skeleton, edit, check, preview the inspection form, compare versions, submit, and have another engineer approve the version. Approval publishes it. The builder works on the existing procedure schema ([doc 06](06-initial-maintenance-procedures.md)), the existing `maintenance_procedures` tables and the existing issue path. There is no new service and no new document format.

## 1. Workflow

```
platform example ──adopt──▶ DRAFT ──submit──▶ IN_REVIEW ──approve──▶ APPROVED (published)
skeleton ─────────create──▶   ▲  ◀──withdraw──    │                      │
                              └──── edit ◀── REJECTED ◀──reject───┘      └─▶ SUPERSEDED (when the next version is published)
published ──new version──▶ DRAFT (copy of the published document, next version number)
```

| Action | Who | Rules |
|---|---|---|
| Adopt | HVAC engineer | Copies the newest platform version into the tenant, keeping its version number and lineage (`based_on_version_id`). Once per procedure key. |
| Create | HVAC engineer | A new key that does not exist on the platform. The equipment type must have a template, and the requirements must exist. Starts from a skeleton that passes every check: an isolation gate, one check step, a sign-off, and a steps-completed criterion. |
| New version | HVAC engineer | One version in progress (DRAFT, IN_REVIEW or REJECTED) per procedure. Copies the published version, or the newest one. The number is the highest with the minor part raised. |
| Save | HVAC engineer | DRAFT or REJECTED only. The whole document is saved even when checks fail, and the issues are returned. The server sets key, version, status and approval. Every editor is added to `contributors`. |
| Submit | HVAC engineer | No check errors. `illustrative` must be cleared: the engineer confirms this is the organisation's content, not an example. At least one source must be cited, and a change note is required. |
| Withdraw | Submitter or author | IN_REVIEW back to DRAFT. |
| Approve (publish) | Another HVAC engineer | Not the author, an editor or the submitter. The checks are re-run against the current catalogue, and every cited source must be an APPROVED document. An `approvals` row records the document's SHA-256. The previous published version becomes SUPERSEDED. |
| Reject | Another HVAC engineer | A reason is required. The author edits the version and submits it again. |
| Delete | HVAC engineer | DRAFT or REJECTED only, and not used by any inspection or record. Deleting the only version removes the tenant procedure. |

Platform versions are never edited, only adopted. Everyone can read every version.

**Which version work uses.** The content resolver uses:

1. the tenant's published version;
2. otherwise the tenant's version under review (simulation only);
3. otherwise the platform version.

A tenant DRAFT or REJECTED version is never used for work. Work already issued keeps the version it was issued with.

## 2. Data and integrity

Migration `20261231000000_procedure_builder` adds these columns to `maintenance_procedure_versions`:

- `based_on_version_id`
- `change_note`
- `contributors`
- `updated_by` and `updated_at`
- `submitted_by` and `submitted_at`
- `approved_by` and `approved_at`

| Rule | Enforced by |
|---|---|
| An approved version records who approved it and when | CHECK `procedure_versions_approval_complete` |
| The approver is not the creator, the submitter or any editor | CHECK `procedure_versions_approver_independent` (and `approvals_not_self`) |
| At most one published version per procedure | Partial unique index `maintenance_procedure_versions_one_approved` |
| A tenant version under review cannot change; a version becomes APPROVED only from review | Trigger `maintenance_procedure_versions_review_guard` |
| A published, superseded or archived version is immutable and never deleted | Existing trigger `maintenance_procedure_versions_guard` (migration 2) |

The approval binds to the exact reviewed content. The document cannot change while it is IN_REVIEW, and the `approvals` row stores its SHA-256.

## 3. Checks

`checkProcedure` in `@tscrm/assurance-core` runs the JSON schema, then the references. Errors block submission; warnings are for the reviewer.

**Errors:**

- No template exists for an equipment type.
- A component type is not in the template.
- A parameter is not in the template, or a measurement's unit differs from the parameter's unit.
- A setting or OEM specification field is missing.
- A configuration option or value is unknown.
- A requirement or rule is not in the catalogue.
- A step, section, measurement, tool or criterion key is duplicated.
- A criterion refers to a missing measurement, step or setting, or to a parameter with no approved-limits policy.
- An improvement criterion's pre and post measurements are not PRE and POST measurements of the same parameter.
- An EVIDENCE_PRESENT criterion names a step that asks for no evidence.
- There is no PRIMARY criterion.
- Isolation is required but no isolation or lockout gate comes before the first inspection or execution section.
- Lockout/tagout is required without isolation.

**Warnings:**

- A number with a unit appears in an instruction. Limits, tolerances and intervals belong in approved limit sets and settings.
- Phases are out of order.
- No source is cited.
- A cited source is not an APPROVED document.

The four platform procedures pass with no errors, and the core tests assert this. The contracts content test keeps its own copy of these checks over the content files.

The templates come from asset-service (`GET /v1/internal/templates`), the rule keys from monitoring-service, and the source status from asset-service (`GET /v1/internal/references/status`).

## 4. Preview and comparison

**Preview** (`GET /v1/procedure-versions/:id/preview`) renders the inspection form, for any version that matches the schema:

- for a chosen configuration (`configuration` JSON, checked against the template's options; defaults otherwise);
- or for a real asset (`assetId`), whose configuration is used and whose readiness gaps (OEM values, limits, settings) are listed.

It also returns:

- what the work must capture: safety, measurements, evidence, tools, competency and acceptance criteria (`procedureOutput`);
- the FSM checklist fallback (`toFsmChecklist`);
- how many steps the configuration hides.

**Compare** (`GET /v1/procedure-versions/compare?from=&to=`) compares two versions of the same key, including a tenant version against its platform origin, using `compareProcedures`:

- changed procedure fields, with before and after;
- sections, steps (keyed, including moves between sections) and acceptance criteria that were added, removed, changed or moved.

Version, status and approval are ignored.

## 5. Web

`/procedures` lists the organisation's procedures, with the published version and the version in progress. It also lists the platform examples, with *Adopt*, and has a form for a new procedure.

`/procedures/:id` is one version:

- **Status and notices:** a status banner that says what the status means for work.
- **Editor** (drafts, HVAC engineers): structured tabs for general fields, safety and tools, sections and steps (add, move, remove; step type, instruction, condition, options, measurement, evidence), acceptance and verification, and sources. A JSON tab covers anything the forms do not, and criteria and OEM values are edited as JSON. Checks are shown after each save.
- **Workflow cards:** submit with its blocking problems; review, offered only to an engineer allowed to decide, with approve-and-publish or reject.
- **Records:** governance (who created, edited, submitted and approved, the hash, where the version is used), sources with their catalogue status, the version history with compare links, and the decisions.

`/procedures/:id/preview` shows the form, a configuration or asset picker, and readiness. `/procedures/compare` shows the differences.

## 6. Verification

- `pnpm verify` is green. It includes 14 new core tests: checks, comparison, versions and skeleton.
- The migration verifier passes 122 checks, with 15 new in §8.
- The live end-to-end run on the local stack passed 50 of 50. It covered:
  - adopt, and the refusals (twice, by a technician, editing platform content);
  - a save with mistakes that is kept and reported, and submission refused on errors or while illustrative;
  - edits by two engineers, with server-owned fields;
  - preview for belt and direct drive (27 against 18 steps) and for a real asset with readiness;
  - comparison with the platform version;
  - submit, then a frozen version under review;
  - submitter and editor unable to approve, and withdraw;
  - approval refused until the cited source was registered and approved as a document, then approval by another engineer with the document hash recorded;
  - edit and delete of the published version refused;
  - readiness switching to the published tenant version, while a new draft does not;
  - create from scratch and delete.
- The pages were rendered for an engineer and a technician.

## 7. Limits and open points

- The editor's browser interactions (typing, reordering, saving through the server action) were not clicked through in a browser. The save path was exercised through the same API, and the pages render.
- Acceptance criteria, OEM values, materials and triggers are edited as JSON inside the editor. Structured forms for them, together with answer-based conditions, belong with Milestone 4.
- Draft edits are not in the hash-chained audit log (it belongs to asset-service). The version row (editors, times, change note) and the `approvals` row record the governed facts.
- There is no archive (retire) action for a published procedure yet. Publishing a newer version supersedes it.
- Local dev data left by the check: a published tenant version of `AHU.PROC.FAN_MOTOR_INSPECT` (v0.1.0) and an approved E2E source document.
