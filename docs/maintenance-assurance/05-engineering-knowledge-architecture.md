# 05. Engineering knowledge architecture

**Status:** Schema-design completed (knowledge tables, content schemas, governance). Rules and procedures as content: Prototype (DRAFT, illustrative). Knowledge repository, documents and full-text retrieval: Implemented (Phase 3 Milestone 1, [doc 22](22-engineering-knowledge.md)). AI assistance: Deferred.

## 1. Kinds of knowledge and where each lives

| Knowledge | Form | Store | Who may change it |
|---|---|---|---|
| Equipment templates | JSON (`equipment-template/v1`) | `equipment_templates` + immutable `equipment_template_versions` | HVACtor engineering; tenant overrides |
| Engineering rules | JSON (`engineering-rule/v1`) | `engineering_rules` + immutable `engineering_rule_versions` | HVAC engineer, approved by a second engineer |
| Maintenance requirements | JSON (`maintenance-requirement/v1`) | `maintenance_requirements` + versions | Engineer / maintenance manager, approved |
| Maintenance procedures (= inspection templates) | JSON (`maintenance-procedure/v1`) | `maintenance_procedures` + versions | Engineer, approved |
| Asset-specific values | Typed rows | `asset_specifications`, `parameter_limit_sets`, `asset_settings` | Engineer, approved, cited |
| Sources | Document records + immutable, hashed file versions | `engineering_references` + `engineering_document_versions` (doc 22 §4) | Engineer registers, a second engineer approves |
| Failure knowledge | FAILURE-category knowledge items + typed links (ADR-029; the `failure_*` tables are unused) | `knowledge_items`, `knowledge_links` | Engineer, approved |
| Knowledge items (equipment, component, parameter, failure, maintenance, operational) | Text + citations + relationships | `knowledge_items`, `knowledge_item_sources`, `knowledge_links` (+ optional `knowledge_chunks` with pgvector, Milestone 5) | Engineer, approved by a second engineer |

The structured layers make decisions. The narrative layer only helps people find and read things.

## 2. Content as versioned, testable artefacts

Engineering content is authored as JSON in `content/`, validated by JSON Schema (Ajv, strict) and checked by [content.test.ts](../../packages/assurance-contracts/test/content.test.ts) for:

- **Referential integrity:** every parameter, limit level, setting, OEM value, step, measurement, tool, rule and requirement that something refers to exists in the matching template/procedure, with matching units.
- **Guard-rails:** no rule contains a numeric threshold (operands are only `limit`, `setting`, `input`, or a `constant` that requires a written rationale and is reserved for physical constants and unit factors); templates carry no limit values; nothing in the repo is APPROVED; all content is marked illustrative.
- **Safety structure:** every procedure with work on rotating or electrical equipment has an isolation `SAFETY_GATE` before work steps, and every evidence step declares the evidence it needs.

A content release loads into the version tables with a SHA-256 of the canonical document (`document_sha256`), so a decision can always cite the exact bytes it used.

## 3. Traceability chain

```mermaid
flowchart LR
  REF["engineering_references\n(OEM manual §, standard clause, SOP)"] --> LS["parameter_limit_sets v3\nAPPROVED by engineer B\n(author engineer A)"]
  REF --> ST["asset_settings v2"]
  RV["engineering_rule_versions\nAHU.FILTER_FINAL_DP_HIGH 1.0.0\nsha256 …"] --> EV["rule_evaluations\nobserved + limitsUsed{limitSetId, version}\n+ settingsUsed"]
  LS --> EV
  ST --> EV
  EV --> AN["anomalies"] --> RE["maintenance_recommendations\n(approved by supervisor)"] --> AR["assurance_records"]
  PV["maintenance_procedure_versions 1.2.0\nsha256 …"] --> AR
  AR --> VE["verification_evaluations\ncriteria with limitSource"] --> SEAL["sealed snapshot\nsha256"]
```

Every rule version, procedure version, limit set and setting has: a source (`sourceReferences` / `source_reference_ids`), a version, and an approval status with approver and time. Database CHECKs make "APPROVED without approval record or without source" impossible (see 09).

## 4. Approval workflow

1. Author creates DRAFT (content import, or the configuration UI for per-asset values).
2. Author submits → IN_REVIEW.
3. A *different* user holding `HVAC_ENGINEER` approves or rejects (`approvals` row; CHECK `decided_by <> authored_by`).
4. On approval the subject becomes APPROVED and immutable; the previous approved version becomes SUPERSEDED.
5. Every step writes a hash-chained `configuration_changes` entry.

Settings that affect safety (for example a vibration warning limit) and acceptance criteria thresholds may only be approved by `HVAC_ENGINEER`. Maintenance intervals may also be approved by `MAINTENANCE_SUPERVISOR` where the tenant's policy allows (configuration, Phase 2).

## 5. Role of AI (bounded)

AI never sets, proposes as default, or approves a threshold, limit, interval, tolerance or acceptance criterion, and never decides an execution, verification or outcome status. Those are deterministic (ADR-006).

AI may, through the existing `packages/ai` gateway (same provider controls, usage accounting and guardrails as the rest of HVACtor), and only once the retrieval layer is built:

| Use | Guard |
|---|---|
| Search approved knowledge items and manuals for a technician or engineer | Results cite `knowledge_item_id` / reference; only APPROVED items are indexed. |
| Draft a plain-language explanation of a deterministic result | The structured explanation (observed values, limits, versions) is the source of truth; the draft is labelled as AI-generated and is never stored as the explanation of record. |
| Help an engineer extract candidate values from an uploaded OEM document into a DRAFT | Output is DRAFT only, shows the page/section it came from, and must be verified and approved by an engineer like any manual entry. |

The optional `knowledge_chunks` table ([db/optional/knowledge_chunks_pgvector.sql](../../db/optional/knowledge_chunks_pgvector.sql)) needs the `vector` extension and a chosen embedding model. It is outside the migration chain until those are decided (ADR-016).

## 6. Failure-mode knowledge (superseded by doc 22 and ADR-029)

> Phase 3 models failure knowledge as knowledge items and typed links instead of the tables below; the tables remain but are not used.

`failure_modes` (per equipment type and component) ↔ `failure_symptoms` (linked to parameter keys and rule keys) with relation SUPPORTS / STRONGLY_SUPPORTS / CONTRADICTS, and `corrective_actions` pointing at requirement/procedure keys. In the MVP, rules map directly to requirements (`recommendedRequirementKeys`); the failure-mode graph is for explanation and later diagnostics. Content requires engineering authorship and is Awaiting engineering input.
