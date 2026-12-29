# 28. Phase 3 completion report: engineering knowledge and digital inspection

**Status:** Phase 3 software complete (2026-12-29), on branch `phase3-engineering-knowledge`.
- **Tests:** `pnpm verify` passes, and the five demonstration scenarios pass end to end: 135 of 135 checks (doc 27).
- **Not yet in use:**
  - All engineering content is still Prototype content (DRAFT, illustrative), with no limits. Until a qualified engineer approves real values and sources in a tenant, the product cannot issue real work on it.
  - The FSM is not integrated: the assurance record is the work order (ADR-020).

This report covers deliverable 18 of the Phase 3 brief (§24).

## 1. What was built

| Milestone | Scope | Commit | Doc |
|---|---|---|---|
| Assessment | Existing system against the brief; discrepancies resolved; plan | (with M1) | [21](21-phase-3-assessment.md) |
| 1 | Engineering knowledge: 6 categories, typed relationships, per-item sources with locator, documents with versions and text extraction, four-eyes approval, full-text and contextual retrieval, screens | `990c05a` | [22](22-engineering-knowledge.md) |
| 2 | Event-based and cycle-count rules, asset events, usage from telemetry, context-aware priority, recommendation basis that traces to the rule, requirement, procedure and source | `82ecd1f` | [23](23-rules-and-requirements.md) |
| 3 | Procedure builder: tenant versions, editor, checks, preview, compare, approval and publish with the document hash | `7e1e354` | [24](24-procedure-builder.md) |
| 4 | Answer-based conditional logic; date, multi-select, scan and file fields; offline capture with an append-only sync batch | `cb8babe` | [25](25-inspection-forms-and-offline.md) |
| 5 | Clarification requests, the issued verification report, cited answers from approved knowledge | `112fb52` | [26](26-review-report-and-knowledge-answers.md) |
| 6 | Five scenario scripts, evidence-integrity tests, earlier revisions in the report, testing and completion reports | (uncommitted) | [27](27-phase-3-testing-report.md), this doc |

The phase added no new service and no new infrastructure. Knowledge lives in asset-service (ADR-028), rules in monitoring-service, and procedures, inspections and reports in assurance-service. Decisions are ADR-028 to ADR-045 in [17](17-technical-decisions.md).

## 2. Required deliverables (brief §24)

| # | Deliverable | Where |
|---|---|---|
| 1 | Engineering knowledge architecture | [05](05-engineering-knowledge-architecture.md) (updated); [22](22-engineering-knowledge.md) §1 |
| 2 | Engineering knowledge data model | [22](22-engineering-knowledge.md) §2; [09](09-database-architecture.md) §3 (knowledge tables); ADR-029 |
| 3 | Knowledge source and document management | [22](22-engineering-knowledge.md) §3–4 (sources, document versions, extraction, approval, archiving) |
| 4 | Knowledge retrieval architecture | [22](22-engineering-knowledge.md) §5 (full-text, contextual); [26](26-review-report-and-knowledge-answers.md) §4 (cited answers); ADR-044 |
| 5 | Engineering rule engine | [08](08-maintenance-assurance-engine-design.md); [23](23-rules-and-requirements.md) §2–7 |
| 6 | Initial AHU knowledge and rules | `content/knowledge/ahu.knowledge.json`, `content/engineering-rules/ahu.rules.json`; [22](22-engineering-knowledge.md) §8; [23](23-rules-and-requirements.md) |
| 7 | Initial pump knowledge and rules | `content/knowledge/chw-pump.knowledge.json`, `content/engineering-rules/chw-pump.rules.json`; same docs |
| 8 | Procedure builder | [24](24-procedure-builder.md) |
| 9 | AHU procedure templates | `content/maintenance-procedures/` (filter, fan and motor); [06](06-initial-maintenance-procedures.md) |
| 10 | Pump procedure templates | `content/maintenance-procedures/` (bearing, performance); [06](06-initial-maintenance-procedures.md) |
| 11 | Dynamic inspection form architecture | [25](25-inspection-forms-and-offline.md) §1–2; [06](06-initial-maintenance-procedures.md) §2 |
| 12 | Technician inspection workflow | [25](25-inspection-forms-and-offline.md) §3, §5; [13](13-ui-ux-specification.md); scenario 1 in [27](27-phase-3-testing-report.md) §4.1 |
| 13 | Measurement and evidence management | [25](25-inspection-forms-and-offline.md) §4; [27](27-phase-3-testing-report.md) §5; ADR-011, ADR-013 |
| 14 | Supervisor review and verification | [26](26-review-report-and-knowledge-answers.md) §2–3; [19](19-software-architecture.md); ADR-042, ADR-043 |
| 15 | Database schema and API documentation | [09](09-database-architecture.md); `db/migrations/`; the API sections of [22](22-engineering-knowledge.md) §6 and docs 23 to 26 |
| 16 | Security and engineering governance | [14](14-security-and-governance.md); [21](21-phase-3-assessment.md) §3 (roles, four eyes); ADR-009, ADR-010, ADR-037 |
| 17 | Phase 3 testing report | [27](27-phase-3-testing-report.md) |
| 18 | Phase 3 completion report | this document |

Working software deliverables: all are in place except **FSM integration** (§4, item 19).

## 3. Demonstration

`pnpm scenarios` runs the demonstration on a local stack (doc 27 §1):

| Scenario | Shows |
|---|---|
| 1 | **The complete AHU workflow**: equipment → knowledge → rule → requirement → procedure → work order → inspection → measurements and evidence → supervisor verification → issued report |
| 2 | **The complete pump workflow**, raised by an abnormal shutdown, with a clarification before verification |
| 3 | Conditional inspection: belt-drive and direct-drive fans get different forms from one procedure version |
| 4 | Failed criteria, return for rework, corrections as revisions, tamper refusal, resubmission |
| 5 | Knowledge retrieval with citations; gaps stated, never filled |

The same flows can be followed on screen. Sign in as the local users of `pnpm seed:dev` and open the records the scenarios leave on the assets `SCN1-AHU-…` and `SCN2-CHWP-…`: the record, its inspection, its history and its issued report.

## 4. Definition of done (brief §26)

| # | Item | Status |
|---|---|---|
| 1 | Engineers create and manage structured knowledge | Done (M1; S1, S2) |
| 2 | Documents uploaded and associated with equipment and components | Done (M1). Limit: 20 MB per file through the gateway (§5) |
| 3 | Sources and versions traceable | Done: item and document versions, document hash and page on every citation (M1, M5; S5) |
| 4 | Knowledge approval workflow | Done: four eyes, own approval refused, rejection needs a comment (M1) |
| 5 | Approved rules configurable | Done: tenant adoption and approval of rule versions (M2; S1, S2) |
| 6 | Rule conditions evaluated against equipment data | Done: telemetry, elapsed time, runtime, cycles and events; NOT_EVALUABLE without approved limits or fresh data (M2; unit tests) |
| 7 | AHU rules configured | Done as DRAFT platform content; approved per tenant by an engineer |
| 8 | Pump rules configured | As 7 |
| 9 | Procedures created with a builder | Done (M3; S3 publishes a new conditional step) |
| 10 | Procedures approved and versioned | Done: published versions immutable; records pin their version (M3; S1 to S3) |
| 11 | Forms generated from procedures | Done: from the pinned version, the asset configuration and the answers given (M4; S1, S3) |
| 12 | Technicians execute inspections | Done: web screens, offline capture (M4; S1 to S4) |
| 13 | Measurements recorded | Done: unit and method checks, revisions (S1, S2, S4) |
| 14 | Evidence uploaded | Done: signature-checked, content-addressed, re-hashed on read (S1, S2, S4) |
| 15 | Incomplete inspections not submitted as complete | Done (S1, S3) |
| 16 | Supervisors approve or reject | Done: verify, reject, return, clarification (M5; S1 to S4) |
| 17 | Procedural compliance verification | Done: criteria against approved values, stored evaluations, outcome separate from completion (S1, S4) |
| 18 | Contextual knowledge retrieval | Done: context by equipment, component and parameter; cited answers (M1, M5; S5) |
| 19 | Workflow integrated with the existing FSM | **Not done.** ADR-020 made the product standalone and the FSM repository must not change. The assurance record is the work order, and an FSM checklist is exported from the procedure version (S1). The adapter specified in [10](10-fsm-integration-api-specification.md) remains a separate piece of work. |
| 20 | Automated tests and end-to-end demonstrations pass | Done (doc 27) |

One AHU workflow and one pump workflow are demonstrated (scenarios 1 and 2).

## 5. Open points

1. **Engineering approval of real content.** Every knowledge item, rule, procedure and requirement in `content/` is DRAFT and illustrative, and no limit or OEM value is supplied. A qualified engineer has to approve real sources, limits and OEM values in the pilot tenant. The scenario values are labelled test fixtures in a local tenant only (ADR-045).
2. **FSM adapter** (DoD 19): see above.
3. **Large documents.** Uploads travel as base64 JSON (20 MB limit). Direct-to-storage upload, planned for Milestone 6 in doc 21 §4, was not built. Object storage and malware scanning are still open (scan status NOT_SCANNED).
4. **Model-written answers** are implemented and checked (ADR-044) but untested against the live API here; quoted answers are the default.
5. **Embeddings** for semantic search remain deferred (ADR-016, ADR-031).
6. **Browser tests.** No browser automation; server rendering was checked (doc 27 §7).
7. **Phase 2 milestones 2 onward** (device health, dashboards) are still open.

## 6. Next steps

1. Review and merge `phase3-engineering-knowledge`.
2. Engineering review of the platform content for the pilot site, then tenant approval of real values.
3. Decide on the FSM adapter, or confirm the standalone record as the pilot's work order.
4. Object storage with direct upload and scanning before real OEM manuals are loaded.
