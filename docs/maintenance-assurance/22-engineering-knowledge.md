# 22. Engineering knowledge (Phase 3, Milestone 1)

**Status:** Implemented and verified on the local stack (2026-12-28). Platform knowledge content: Prototype (DRAFT, illustrative, no sources). Cited answers from approved knowledge: implemented in Milestone 5, see [26](26-review-report-and-knowledge-answers.md) (ADR-044). Embeddings: still deferred (ADR-016, ADR-031).

This milestone gives engineers a governed place for what is known about equipment: knowledge items, the documents they rest on, and the relationships between equipment, components, parameters, failure modes, requirements and procedures. It refines [doc 05](05-engineering-knowledge-architecture.md) §1 and §6. Doc 21 lists the gaps and the plan for the later milestones.

## 1. Principles

- **Only approved knowledge is authoritative.** Drafts, items under review and platform content are shown only when asked for, and are always labelled *not approved*.
- **Knowledge rests on sources.** An item cannot be submitted without at least one cited document. It cannot be approved unless every cited document, and every cited file version, is approved.
- **Four eyes.** An engineer other than the author and the submitter approves, and for a document also other than whoever uploaded the pending file. The `approvals` CHECK `decided_by <> authored_by` and the row CHECKs `approved_by <> created_by` back this up.
- **Approved means frozen.** Database triggers refuse changes to an approved item, its sources and links, an approved document record, and any file version. Changes are new versions.
- **No numbers in knowledge.** Limits, intervals and acceptance values stay in the per-asset, approved configuration (limit sets, settings, specifications). The platform content test fails on any digit in item text.
- **Not answering is a valid answer.** Retrieval reports gaps, such as "no approved knowledge" or "a failure mode with no requirement addressing it", instead of filling them in.

## 2. Data model

All tables are in the shared `assurance` schema, owned by asset-service (ADR-028). Migration: `20261229000000_engineering_knowledge`.

| Table | Purpose | Key rules |
|---|---|---|
| `knowledge_items` (extended) | One version of a knowledge item: `knowledge_key` + `version`, `category` (EQUIPMENT, COMPONENT, PARAMETER, FAILURE, MAINTENANCE, OPERATIONAL), title, summary, body, equipment types, component types, parameter keys, optional manufacturer and model. | Unique per company and key and version; a partial unique index does the same for platform rows (company NULL). APPROVED needs `approval_id`, `approved_by`, `approved_at`. Frozen once APPROVED, except `effective_to`, `updated_at` and `last_reviewed_at`. |
| `knowledge_item_sources` | Citation of a document, optionally pinned to a file version, with a locator (page, section) and a short excerpt. | Changes only while the item is DRAFT or REJECTED. |
| `knowledge_links` | Typed relationship asserted by an item, `from (type, key) –relation→ to (type, key)`. | Same as sources; no self-loops. |
| `engineering_references` (extended) | A document record: key, kind (OEM manual, datasheet, standard, SOP, design document, commissioning report, …), publisher, number, edition, dates, applicability, status and approval. | Frozen once APPROVED, except `updated_at` and `last_reviewed_at`. |
| `engineering_document_versions` | An uploaded file: version number, file name, MIME type, size, SHA-256, storage key, extracted text and its status, scan status, change note, uploader. | Append-only. Only `status` and `approval_id` change (once set, `approval_id` is fixed). A version is deleted only while DRAFT, IN_REVIEW or REJECTED. |

Statuses reuse `ApprovalStatus`. RETIRED is shown as *Archived*.

Node types: EQUIPMENT_TYPE, COMPONENT, PARAMETER, FAILURE_MODE, CAUSE, SYMPTOM, DETECTION_METHOD, REQUIREMENT, PROCEDURE, RULE, ACCEPTANCE_CRITERION (`PROC#criterionKey`), KNOWLEDGE_ITEM.

Relations: HAS_COMPONENT, HAS_PARAMETER, HAS_FAILURE_MODE, INDICATED_BY, CAUSED_BY, DETECTED_BY, ADDRESSED_BY, PERFORMED_BY, VERIFIED_BY, ACCEPTED_BY, DEPENDS_ON, RELATED_TO.

Component types and parameter keys are checked against the equipment templates. Platform content is also checked against the real rules, requirements, procedures and criteria (`knowledge-content.test.ts`).

Failure knowledge is FAILURE-category items plus links. The Phase 1 `failure_*` tables stay but are not used (ADR-029).

## 3. Workflow

```mermaid
stateDiagram-v2
  [*] --> DRAFT: create / adopt / new version
  DRAFT --> IN_REVIEW: submit (summary + ≥1 source)
  IN_REVIEW --> DRAFT: withdraw
  IN_REVIEW --> APPROVED: approve (other engineer, approved sources)
  IN_REVIEW --> REJECTED: reject (comment required)
  REJECTED --> DRAFT: edit
  APPROVED --> SUPERSEDED: a newer version is approved
  DRAFT --> RETIRED: archive
  APPROVED --> RETIRED: archive
```

- **Approval** records an `approvals` row whose `subject_sha256` is the SHA-256 of the item's content fields, sources and links (`knowledgeDigest`). It supersedes the previous approved version (setting its `effective_to`), sets `effective_from`, writes the audit chain, and emits `EngineeringKnowledgeApproved.v1`. Nothing consumes that event yet.
- **New version** copies content, sources and links into a DRAFT numbered after the newest version. It can start from the newest version or from the live approved one. The approved version stays authoritative until its successor is approved.
- **Adopt** copies a platform item into the tenant as v1 DRAFT with its links but without sources, because a tenant cites its own documents.
- **Confirm still valid** stamps `last_reviewed_at` on an approved item with a reason in the audit log, without changing it.

Documents follow the same states. A new file on an approved document is a new file version that goes through review on its own. The document stays approved, and the previous approved file becomes SUPERSEDED when the new one is approved. Only one pending file version is allowed at a time, and a file identical to an existing version (same SHA-256) is refused.

## 4. Files

- Files are stored content-addressed (`sha256/xx/<sha256>`) by `FileStore` in `@tscrm/service-kit`, under `DOCUMENT_DIR` (default `.data/documents`). Inspection evidence uses the same store. Every read re-checks the hash (ADR-030).
- Accepted files: PDF, DOCX, XLSX, JPEG, PNG, WebP, plain text, Markdown, CSV, up to 20 MB. Each file is checked against its declared type: magic bytes, ZIP entries for OOXML, and valid UTF-8 for text.
- Text is extracted in-process: PDF with `unpdf` (with `[page N]` markers), and DOCX and XLSX with a small built-in ZIP and XML reader. Images and scans have no text unless the engineer types it in ("text for images or scans"). Extraction failure never blocks an upload: it is recorded as FAILED or NOT_SUPPORTED.
- Downloads go through the web app (`/documents/{id}/{versionId}`) with the user's token. Text, image and PDF files are served inline under a sandboxing CSP and everything else as an attachment. The response carries `x-document-sha256`.
- **Not done:** malware scanning (`scan_status` is NOT_SCANNED), object storage, and OCR. These are needed before a production pilot that accepts files from outside the engineering team.

## 5. Retrieval

`GET /v1/knowledge/search` runs structured filters first, then text:

1. Filters: equipment type, component type, parameter key, category, status (APPROVED only unless `includeDrafts=true`, which adds DRAFT and IN_REVIEW; SUPERSEDED and RETIRED are never returned).
2. An exact key (knowledge key, parameter key, component type, or any key an item links to) ranks first, with `matchedBy: KEY`.
3. Postgres full-text search (`english`, `websearch_to_tsquery`) over item text and the newest allowed file version of each document, with highlighted snippets and a page hint from the `[page N]` markers. GIN indexes cover both.
4. A tenant's own version of a key replaces the platform one.
5. `notice` says so when nothing approved matches.

`GET /v1/knowledge/context?equipmentType=…[&componentType|parameterKey|subjectKey]` returns, for one equipment context:

- the approved items by category;
- the relationship chain within four hops of the focus;
- drafts, listed separately;
- approved documents;
- **gaps**: no approved knowledge, related drafts awaiting approval, no approved document, a failure mode with no ADDRESSED_BY requirement, a requirement with no PERFORMED_BY procedure.

Milestone 4 (inspection) and Milestone 5 (AI assistance) build on this endpoint.

## 6. API (asset-service, through the gateway at `/api/asset`)

| Method and path | Who |
|---|---|
| `GET /v1/knowledge`, `/overview`, `/search`, `/context`, `/{id}` | any assurance role |
| `POST /v1/knowledge`, `PATCH /{id}`, `POST`/`DELETE /{id}/sources[/{sourceId}]`, `POST`/`DELETE /{id}/links[/{linkId}]` | HVAC_ENGINEER |
| `POST /{id}/submit`, `/withdraw`, `/decision`, `/versions`, `/archive`, `/review`, `/adopt` | HVAC_ENGINEER |
| `GET /v1/documents`, `/{id}`, `/{id}/versions/{versionId}/text`, `/content` | any assurance role |
| `POST /v1/documents`, `PATCH /{id}`, `POST /{id}/versions`, `DELETE /{id}/versions/{versionId}`, `POST /{id}/submit`, `/decision`, `/archive` | HVAC_ENGINEER |

Files are sent as base64 JSON. asset-service accepts bodies up to 28 MB, and the web app's server actions accept up to 21 MB.

## 7. Screens

*Engineering knowledge* in the sidebar, with three tabs:

- **Library:** counts, filters, your organisation's items, platform items to adopt, and a create form.
- **Documents:** list, filters, and a register form with an optional first file. Each document has a detail page with file versions, text preview, download, citations, decisions and audit.
- **Search and context:** search results with snippets, and the context view with its gaps.

Each item has a detail page with content, governance actions, sources, relationships, edit, versions, decisions and audit. Anything not approved is drawn with a warning banner or a dashed amber border.

## 8. Platform content

`content/knowledge/ahu.knowledge.json` (15 items) and `chw-pump.knowledge.json` (15 items) cover the AHU and the chilled-water pump: equipment, key components, parameters, failure modes with causes, symptoms and detection, maintenance and operating context. Everything is DRAFT and illustrative, with `sourcesNeeded` describing what an engineer should cite. The content contains no limits. It is synced on startup as platform rows. A changed file updates its DRAFT row in place, and an unchanged file is left alone.

## 9. Verification (2026-12-28)

- `pnpm verify` passes: migrations verified on PGlite (87 checks, including about 26 for this milestone), contract and content tests, service unit tests (document type checks, extraction, governance rules, digest), and the ownership check.
- On the local Supabase stack the migration applied cleanly. An end-to-end script with two engineers and a technician passed 38 of 38 checks: adopt, submit refused without a source, role checks, document upload and four-eyes approval, refused wrong-type file, byte-exact download with hash, citation pinned to the approved file, item four-eyes approval with digest, edits refused after approval, approved-only search, exact-key ranking, a no-approved-knowledge notice, context with chain and gaps, and new versions.
- Direct SQL updates and deletes of approved items, their sources and links, approved documents and file versions were all refused by the triggers.
- Every knowledge screen rendered for an engineer and a technician.
