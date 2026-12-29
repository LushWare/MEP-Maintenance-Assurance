# 21. Phase 3 assessment: engineering knowledge and digital inspection

**Status:** Assessment completed 2026-12-28. Milestone 1 (engineering knowledge foundation) implemented, see [22](22-engineering-knowledge.md). Milestone 2 (event and cycle rules, context-aware priority, traceable requirements) implemented, see [23](23-rules-and-requirements.md). Milestone 3 (procedure builder) implemented, see [24](24-procedure-builder.md). Milestone 4 (answer-based logic, field types, offline capture) implemented, see [25](25-inspection-forms-and-offline.md). Milestone 5 (clarification requests, verification report, cited answers from approved knowledge) implemented, see [26](26-review-report-and-knowledge-answers.md). Milestone 6 (scenario scripts, evidence-integrity tests, documentation) implemented, see [27](27-phase-3-testing-report.md) and the [completion report](28-phase-3-completion-report.md). Direct-to-storage upload (§4, risk 4) was not built and remains open.

This document compares the Phase 3 brief with what the repository already contains. Phase 3 builds on what exists; nothing here is rebuilt.

## 1. What already exists

The standalone product (ADR-019/020) already implements much of what the brief lists as Phase 3 work.

| Brief workstream | Already implemented | Where |
|---|---|---|
| C. Rule engine | Deterministic rules: threshold, operating range, sustained, trend, multi-parameter AND/OR, time-based (`elapsedSince` the last assured completion) and runtime-based (`runtimeSince`), with data-quality gating, NOT_EVALUABLE without approved limits, versioned rules with four-eyes approval, simulation for unapproved rules, evaluation log, open-anomaly de-duplication, `AnomalyDetected` event | `packages/assurance-core/src/rule-engine.ts`, monitoring-service, ADR-010, ADR-024 |
| C. Rule outputs | Anomaly → recommendation (`AUTO_PROPOSE`) → supervisor decision → assurance record with the requirement and procedure versions | assurance-service `recommendations` |
| D/E. AHU and pump content | 2 equipment templates (components, parameters, configuration options), rules, 4 procedures (filter, fan/motor, pump bearing, pump performance), requirements, all DRAFT and illustrative | `content/` |
| F. Procedures | Procedure schema with phases, steps, safety gates, measurements, evidence, OEM values, acceptance criteria and verification policy; readiness check before issue | `maintenance-procedure.schema.json`, `procedures.ts`, doc 06 |
| G. Dynamic forms | Inspection form rendered from the issued procedure version and the asset configuration (for example, belt-drive steps only for belt-driven fans), then frozen | assurance-service `inspections` |
| H. Technician interface | Step-by-step inspection screen, measurements with unit and method checks, telemetry-window measurements, sign-off | web `/records/:id/inspection` |
| I. Evidence | JPEG/PNG/WebP/PDF, signature-checked, SHA-256 content-addressed, append-only | `evidence.store.ts` |
| J/K. Review and verification | Separate execution, verification and outcome statuses; submit refused while required steps or evidence are missing; supervisor VERIFY/REJECT/RETURN; engineering review; segregation of duties; engine verification with stored input hashes | assurance-service `inspections`, `assurance-core/verification.ts`, doc 19 |
| Governance | Approvals table (author ≠ approver CHECK), approved-content immutability triggers, hash-chained configuration audit, append-only measurements and evidence | migrations `…000100_assurance_integrity` |

## 2. Gaps against the brief

| Gap | Milestone |
|---|---|
| No service or screen reads or writes `knowledge_items`, `failure_modes`, `failure_symptoms` or `corrective_actions`. No knowledge categories, relationships, provenance per item, versions or approval workflow. | 1 |
| `engineering_references` holds citations only: no file upload, versions, text extraction, approval or archiving. | 1 |
| No knowledge search or contextual retrieval. | 1 (structured and full-text); 5 (AI-assisted) |
| Event-based triggers (equipment fault, abnormal shutdown, component replacement, commissioning) and cycle-count usage rules are missing. So are context-aware priority (criticality, operating schedule), manual evaluation from the screen, and a requirement output that carries the engineering source and required measurements. | 2 |
| Procedures exist only as content files. There is no builder or editor, no tenant procedure versions, no approval endpoint for `PROCEDURE_VERSION`, and no comparison. Procedures therefore cannot become APPROVED, and readiness always reports the gap. | 3 |
| Form engine: no conditions on answers (only on configuration); field types are limited to the step kinds (no date/time, multi-select, file, QR). | 4 |
| No offline capture (client mutation ids are in place). No FSM work-order adapter: records are the work unit. | 4 |
| Verification report is not exported as one document; there is no "request clarification" action. | 5 |
| No end-to-end demonstration scripts for the five scenarios. | 6 |

## 3. Discrepancies resolved

| Brief or earlier doc | Implementation | Resolution |
|---|---|---|
| Brief: "build on the existing HVACtor FSM entities (work orders, technicians)". | ADR-020: standalone product. The FSM repository must not be modified. | Phase 3 uses the standalone entities. The assurance record is the work order. The FSM adapter stays a separate, later item (doc 10). |
| Brief: inspection states Draft → In Progress → Submitted → Pending Review → Approved / Rejected / Requires Rework / Cancelled. | Execution status plus verification status (NOT_SUBMITTED, PENDING_REVIEW, VERIFIED, REJECTED, INCOMPLETE) plus outcome status (ADR-011). | Kept as is. The brief's states map onto the two existing statuses (§14.4 of the brief asks for the same separation). "Requires rework" is RETURN, which sets verification back to NOT_SUBMITTED with a note. |
| Brief: knowledge statuses Draft, Submitted, Under Review, Approved, Rejected, Superseded, Archived. | `ApprovalStatus` enum: DRAFT, IN_REVIEW, APPROVED, SUPERSEDED, RETIRED, REJECTED, shared by every governed table. | Reused. Submitted and under review are both IN_REVIEW. Archived is RETIRED, shown as "Archived" on screen. |
| Brief roles: Administrator, Engineering Manager, Maintenance Engineer, Supervisor, Technician, Auditor. | Roles: SYSTEM_ADMIN, HVAC_ENGINEER, MAINTENANCE_SUPERVISOR, TECHNICIAN, FACILITY_MANAGER. | Maintenance engineer and engineering manager are both HVAC_ENGINEER. Approval needs a *different* HVAC_ENGINEER (four eyes), which gives the manager control without a new role. Auditor/viewer is FACILITY_MANAGER (read-only). |
| Doc 05: knowledge tables owned by monitoring-service. | Nothing in monitoring-service uses them. | Moved to asset-service, which owns equipment types, components, parameters and references (ADR-028). |
| Doc 05: failure knowledge in `failure_modes` / `failure_symptoms` / `corrective_actions`. | These tables have no version, source or approval columns. | Failure knowledge becomes versioned, sourced and approved knowledge items, and their relationships are typed links (ADR-029). The old tables stay (additive-only rule) but are not used. |
| Brief: pgvector semantic search. | ADR-016: retrieval deferred until an embedding model is chosen. | Milestone 1 uses Postgres full-text search plus structured filters. Embeddings and AI answers are Milestone 5 and need a provider decision (ADR-031). |

## 4. Integration risks

1. **Engineering input.** Every item, rule and procedure in the repository is an illustrative DRAFT. The demonstration scenarios need a real engineer to approve values and sources in a tenant. Code never marks content APPROVED.
2. **Shared schema (ADR-020).** New tables join the shared `assurance` schema. Ownership is enforced by `pnpm check:ownership`.
3. **File storage.** Documents and evidence are on local disk until object storage is configured. There is no malware scanning, and the scan status is recorded as NOT_SCANNED.
4. **Upload size.** Documents travel as base64 JSON through the web server action and the gateway. The limit is 20 MB per file. Larger manuals need direct-to-storage upload (Milestone 6).
5. **PDF text extraction** uses `unpdf` (pdf.js). Scanned PDFs have no text layer, so they need the manual-text option or OCR (not planned).
6. **Phase 2 is unfinished.** Milestones 2 onward of Phase 2 (device health, dashboards) are open. Phase 3 Milestone 2 (rules on telemetry) works with the existing ingestion.

## 5. Milestone plan

| # | Scope | Acceptance |
|---|---|---|
| 1 | Knowledge items (6 categories), typed relationships, per-item sources with locator, document repository with versions and text extraction, approval workflow, platform content for AHU and pump, full-text and contextual retrieval, screens | Engineers create, manage, approve and retrieve structured AHU and pump knowledge |
| 2 | Event-based and cycle-count rule types; context-aware priority; manual evaluation; requirement output with procedure, source and required measurements | Approved rules produce traceable requirements |
| 3 | Procedure builder over the existing procedure schema: tenant versions, editor, preview, compare, approval and publish | Engineers publish reusable AHU and pump procedures |
| 4 | Answer-based conditional logic, more field types, offline drafts | Technicians run equipment-specific inspections |
| 5 | Clarification requests, verification report, AI-assisted retrieval with citations | Supervisors verify; users retrieve approved knowledge with citations |
| 6 | Scenario scripts 1–5, evidence integrity tests, documentation | All five scenarios pass end to end |
