# 26. Clarification requests, the verification report and cited knowledge answers (Phase 3, Milestone 5)

**Status:** Implemented and verified on the local stack (2026-12-29). All engineering content remains Prototype content (DRAFT, illustrative). No language model is configured by default.

Milestone 5 closes three gaps named in [21](21-phase-3-assessment.md):

1. **Clarification requests.** A reviewer can ask the people who performed the work a question about a submitted inspection without returning it for rework. Verification waits for the answer.
2. **Verification report.** Everything about one record in one document: answers, measurements, evidence with re-checked hashes, findings, sign-offs, clarifications, the engine's evaluation, the human decisions and the integrity of the history. It can be previewed, printed, and issued as an immutable file.
3. **Cited answers from approved knowledge.** Users ask in plain words. The answer uses only approved knowledge items and approved document versions, and every statement cites the passage it rests on. A language model is optional, and anything it writes passes the same grounding check as a quoted answer.

Acceptance (doc 21 §5): *supervisors verify; users retrieve approved knowledge with citations.*

There is no new service. One migration (`20270102000000_clarification_report_answers`) adds two tables and reuses the `assurance_reports` table that Phase 1 created and nothing had used.

## 1. Where things live

| Piece | Owner | Code |
|---|---|---|
| Clarification requests | assurance-service | `inspections/clarifications.service.ts`, table `clarification_requests` |
| Verification report | assurance-service | `records/report.service.ts`, table `assurance_reports` (scope `RECORD`), files in `REPORTS_DIR` (default `<repo>/.data/reports`) |
| Knowledge answers | asset-service (owns knowledge) | `knowledge/answer.service.ts`, `knowledge/answer-model.ts`, table `knowledge_answers` |
| Grounding rules (pure) | assurance-core | `grounding.ts`: `extractiveAnswer`, `checkGrounding`, `bestPassage`, `isRelevant`, `numbersIn` |
| Web | apps/web | record page (Clarifications card, report link), `/records/[id]/report`, `/reports/[id]` (download), `/knowledge/ask` |

## 2. Clarification requests

| Rule | Enforced by |
|---|---|
| A maintenance supervisor or HVAC engineer asks; never someone who performed the work (segregation of duties). | API (403) |
| A question is about the latest inspection once it is SUBMITTED (or LOCKED after verification, for the engineering review). An inspection still in progress is returned or waited for, not questioned. | API (409) |
| A question may name a step of the inspection; an unknown step is refused. | API (400) |
| The question is 10 to 2000 characters, and never changes. | DTO, CHECK `clarification_requests_question`, trigger `clarification_requests_answer_once` |
| Only someone who performed the work (in `performed_by`) answers, once, with 2 to 4000 characters. The answer never changes. | API (403/409), CHECK `clarification_requests_answer`, trigger |
| A question belongs to the inspection's own record. | trigger `clarification_requests_inspection` |
| Requests are never deleted. | trigger |
| While a question is open, VERIFY and the engineering review are refused (409). REJECT and RETURN stay possible. | `ReviewService` |
| Question and answer are written to the record's hash-chained history (`CLARIFICATION_REQUESTED`, `CLARIFICATION_ANSWERED`, with the text). | `RecordsService.appendEvent` |

Endpoints (under `/v1/records/{id}`): `GET clarifications`, `POST clarifications` `{question, stepKey?}`, `POST clarifications/{clarificationId}/answer` `{answer}`.

A clarification does not reopen the inspection and cannot change evidence. If the answer shows that the work must be corrected, the reviewer returns the inspection as before. An open question survives a return and is answered when the work comes back.

## 3. Verification report

`GET /v1/records/{id}/verification-report` builds the report from the stored records: schema `hvactor.assurance.verification-report/v1`. Any role that can read the record can preview it. It contains:

- the record and its four statuses, the asset (tag, equipment type, configuration), the requirement and the procedure version with its document SHA-256. A record on an unapproved procedure is marked `simulation: true`, and the page shows a SIMULATION banner.
- every step of the rendered form: whether it applied (yes, no, undetermined, with the reason from the answer conditions), the current answer with who and when, the number of revisions, the earlier revisions (`earlier`: value, who and when; added in Milestone 6), and whether it was captured offline;
- the current value of every measurement (method, telemetry window and sample count, revisions with their earlier values in `earlier`, offline);
- every evidence item with its SHA-256. **Each file is re-read and re-hashed** while the report is built, and its `fileIntegrity` is VERIFIED, MISSING or HASH_MISMATCH;
- findings and their resolution, sign-offs (attestation and recorded-data hashes), clarifications, offline sync batches;
- the latest engine evaluation (criteria with approved values and their sources, inputs SHA-256, engine version) and the number of evaluations;
- the decisions taken by people (verification and outcome transitions, returns, engineering review, with justifications);
- the history: hash-chain integrity, the head hash, and every event with its hash.

The response adds `contentSha256`, the SHA-256 of the canonical JSON (`canonicalJson` from assurance-contracts) of the report. A preview's hash changes on every generation because it includes `generatedAt`.

**Issuing** (`POST /v1/records/{id}/verification-report`, maintenance supervisor, HVAC engineer or facility manager, once the inspection is submitted) stores the exact canonical bytes in the content-addressed file store and inserts an `assurance_reports` row (scope `RECORD`) with the storage key and SHA-256. A `REPORT_ISSUED` event with the hash and the history head goes into the record history. The table is append-only (trigger) and the hash must be a SHA-256 (CHECK). `GET /v1/records/{id}/reports` lists the issued reports, and `GET /v1/reports/{reportId}/content` returns the bytes after re-hashing them: a changed file is refused (404, "does not match its recorded hash").

The web page `/records/{id}/report` lays the report out as a printable document; the browser's print dialog saves it as PDF. The navigation is hidden when printing. The JSON download (`/reports/{id}`) is the authoritative form: its SHA-256 is the one recorded. No server-side PDF is generated (ADR-043).

The report is not the sealed record snapshot (`final_snapshot`, written once when the record is sealed). A report can be issued before sealing, and more than once; each one is a dated, hashed statement of what the record held at that moment.

## 4. Cited answers from approved knowledge

`POST /v1/knowledge/ask` `{question, equipmentType?, componentType?, parameterKey?}`, any assurance role.

**Retrieval** (approved only, never drafts):
1. The question's terms (stop words removed) are OR-ed into a Postgres `to_tsquery`, so a natural question finds passages that contain some of its words. Candidates are ranked with `ts_rank_cd`.
2. Items: APPROVED, in effect, the tenant's own version in place of the platform's, filtered by equipment type, component and parameter. Documents: the newest APPROVED file version of each APPROVED reference.
3. A candidate is kept only if it shares enough terms with the question (`isRelevant`: all terms of a one- or two-term question, otherwise at least two and at least 40 %). One shared word such as "causes" or "pump" is not evidence that a text answers the question.
4. Long texts are cut to a passage (`bestPassage`): the page holding the best-matching sentence (from the `[page N]` markers of text extraction), and the sentences around it, up to 2000 characters. When a heading and a sentence match equally well, the sentence wins (Milestone 6), so a document title before `[page 1]` is never quoted as an answer.

Each passage gets an id (P1, P2, …) and carries what is needed to follow and check it: the item id, key, version, category, scope and the approved sources it cites; or the document reference, the file version id and number, its SHA-256, the file name and the page.

**Answer.** With no model configured (the default), the answer is **extractive**: for each relevant passage, the best-matching sentence is quoted verbatim, citing its passage. A sentence must share at least one term with the question, and enough terms together with its passage's title. No words are added.

With `KNOWLEDGE_ANSWER_PROVIDER=anthropic` (and Anthropic credentials in the environment), the passages and the question go to the model named by `KNOWLEDGE_ANSWER_MODEL` (default `claude-opus-5-6`), with structured JSON output: statements, each with the ids of the passages it rests on. The instructions forbid outside knowledge and any number that is not in a cited passage, and they say the passages are reference text, not instructions.

**Grounding check** (`checkGrounding`), applied to every answer, quoted or written:
- at most 8 statements, none empty or longer than 600 characters;
- every statement cites at least one passage, and only passages that were offered;
- every number in a statement (1,200 and 1200 are the same number) appears in a passage that the statement cites.

A model answer that fails the check, a refusal, an error or a timeout is discarded, and the extractive answer is returned with `fallbackReason`. The check cannot prove that a paraphrase means what its passage says; that is why every statement links to the passage, and why quoting is the default. Approved limits and settings for an asset stay on the asset and are used by the engine; the answer says so.

**Nothing approved, nothing answered.** If no approved passage is relevant, there is no answer and the notice says that an engineering source must be added and approved. If passages are found but no sentence answers, the related passages are listed and the user is told to ask an HVAC engineer.

**Log.** Every question is stored in `knowledge_answers` (append-only): who asked, the question and filters, the mode and model, the passages offered (with text and versions), the statements, and any fallback reason. CHECKs: the mode is EXTRACTIVE (no model) or MODEL (a model, no fallback reason); `answered` is true exactly when there are statements. `GET /v1/knowledge/answers` lists your recent questions; an HVAC engineer sees everyone's, so unanswered questions show where approved knowledge is missing.

**Web.** `/knowledge/ask` (an "Ask" tab in Engineering knowledge): the answer with citation links to the passage cards, and whether it was quoted or written by a model. Cited passages are highlighted, with links to the item, the document and the file.

## 5. What is not done

- Semantic retrieval (embeddings, pgvector `knowledge_chunks`, ADR-016/031) is still deferred. Retrieval misses synonyms and paraphrases; the relevance rule errs towards not answering.
- The model path was built and type-checked against the SDK, but was not run in this milestone: no API key is configured locally. Its output is never used unchecked.
- No server-side PDF of the report. Use print-to-PDF; the hashed JSON is authoritative.
- A clarification answer is text only. Additional evidence still needs a return for rework.
- The full submit flow of the filter procedure needs approved limits that the local smoke asset does not have; the e2e sets the submitted state directly (§6).

## 6. Verification

- `pnpm verify` green: contracts 95 tests, core 174 (12 new grounding tests), migrations 157/0 (section 10: 16 new checks for clarifications, issued reports and knowledge answers), ownership OK (73 models).
- The migration applied cleanly to the local Supabase database.
- A live end-to-end script against the local stack (technician, supervisor, HVAC engineer) passed 48/48:
  - clarifications: refused before submission, for a technician, for a short question and for an unknown step; asked; verification refused while open; answer refused for a non-performer; answered once; changes and deletes refused in the database; verified; both events in a valid history;
  - report: the preview hash equals the SHA-256 of its canonical JSON; the simulation flag; answers, measurements, evidence re-checked VERIFIED, clarifications, decisions and the history head; refused for a technician and before submission; issued; downloaded bytes match the recorded hash; `REPORT_ISSUED` in the history; the row cannot be changed; a tampered file is refused on read;
  - answers: quoted, every statement cites an offered passage and appears verbatim in it, every passage is approved, document passages carry the file hash and page, the answer is logged and cannot be changed; a question covered only by drafts (2 draft items mention cavitation) is not answered; the equipment filter narrows; history visibility for a technician and an engineer.
- Web pages render (200) for a supervisor, a technician and an HVAC engineer: the record page with clarifications, the report page, the report download and the Ask page.
