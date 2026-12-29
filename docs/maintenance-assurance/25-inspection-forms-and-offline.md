# 25. Inspection forms: answer-based logic, field types and offline capture (Phase 3, Milestone 4)

**Status:** Implemented and verified on the local stack (2026-12-29). Platform procedures remain Prototype content (DRAFT, illustrative).

Milestone 4 makes the digital inspection fit the equipment and what the technician finds. Before this milestone, a form could only be tailored to the asset's configuration, fixed when the inspection started. It had eight step types and needed a connection for every answer. Three changes:

1. **Answer-based logic.** A step or a section can apply only when an earlier choice step was answered in a certain way (`showWhen`).
2. **More field types.** Multi-select, date and date-time, QR or barcode scan (optionally checked against the asset), and file attachment.
3. **Offline capture.** The technician keeps working without a connection. Answers, measurements, photos and files are kept on the device and synced later, through the same checks as online input. Every item synced, applied or not, is kept.

There is no new service, no new document format and no change to how verification decides. The procedure schema, the engine and the inspection tables are extended.

## 1. Answer-based logic

```json
{ "key": "exec.install", "stepType": "INSTRUCTION", "required": true,
  "showWhen": { "stepKey": "exec.decision", "in": ["BOTH", "PRE_ONLY", "FINAL_ONLY"] } }
```

| Rule | Where it is enforced |
|---|---|
| `showWhen` refers to an **earlier** SELECTION or MULTI_SELECT step, and only to options that step has. | Procedure builder (`checkProcedure`): an error blocks submission. |
| A step applies when the controlling step applies and its answer contains one of the values. A MULTI_SELECT answer matches when any chosen option is listed. | `formActivity` in assurance-core (`form-logic.ts`). |
| Until the controlling step is answered, the dependent step is *undetermined*: it is not shown and not required. | Same. |
| A step whose controlling step does not apply does not apply either (chains), and a section condition applies to all its steps. | Same. |
| A step that does not apply cannot be completed, measured or given evidence (409). | Inspection service. |
| A step that does not apply is not required. Its evidence is not demanded, and it is left out of STEPS_COMPLETED and EVIDENCE_PRESENT. | Verification engine. |
| A measurement criterion whose measurement comes only from steps that do not apply is NOT_APPLICABLE. If that is still undetermined, it is NOT_EVALUABLE. | Verification engine. |
| A safety gate or sign-off with a condition, or a PRIMARY criterion that is measured only for some answers, gets a warning for the reviewer. | Procedure builder. |

Changing an answer does not delete anything. The responses are append-only, so the answers given to a step that no longer applies stay in the record and are ignored. A finding raised by an earlier answer stays open until a supervisor resolves it.

The configuration conditions (`condition`) still render the form when the inspection starts. The answer conditions are evaluated against the current answers every time: in the service, in the engine, and in the browser, so the form can react while offline.

**Example in platform content.** `AHU.PROC.FILTER_INSPECT_REPLACE` is now v0.2.0, still DRAFT and illustrative. When the replacement decision is NONE, the install, filter-check, disposal and as-left photo steps no longer apply, and a required "Reason for no replacement" step appears. Before this change, a technician who replaced nothing still had to mark the install steps done and photograph the filters. The version also adds an optional asset-label scan.

## 2. Field types

| Step type | Answer | Checks |
|---|---|---|
| `MULTI_SELECT` | A list of option values, stored in procedure order without duplicates. | Each value must be an option. Completing the step needs `minSelections` options (default 1). Every chosen option with a defect level raises a finding. |
| `DATE` | `YYYY-MM-DD`, or with `dateMode: DATETIME` a date and time with its UTC offset, stored as UTC. | Must be a real calendar date. |
| `SCAN` | The code read from a QR code or barcode, or typed. | `scan.mustMatch: ASSET_TAG`: the code must be the asset tag (case and surrounding spaces ignored), the asset id, or a link whose last path segment or `asset` parameter is one of them. Otherwise it is refused: the technician is at the wrong unit. |
| `FILE` | One or more DOCUMENT evidence files (PDF or image). | The step can be marked done only after a file is attached. The files are hashed like all evidence. |

The existing types (SAFETY_GATE, INSTRUCTION, CHECK, SELECTION, MEASUREMENT, TEXT, PHOTO, SIGNOFF) are unchanged. All value checks are in one pure function (`checkAnswer`), used by the service for online and synced input. The asset tag reaches the service through the engineering-context API (`assetTag`).

**Scanning in the browser.** The form reads a code from a camera photo with the browser's `BarcodeDetector` where it exists (Chrome on Android, for example). Elsewhere the technician types the code printed on the label. No scanning library was added.

## 3. Offline capture

```
form ──▶ device outbox (IndexedDB) ──online──▶ POST /v1/records/:id/inspection/sync ──▶ each item, in capture order:
                │                                                                          same checks as online
                └── kept while offline, survives closing the browser                      APPLIED | REPLAYED | REJECTED | CONFLICT
                                                                                           └─▶ inspection_sync_batches (all items)
```

**On the device.** Every answer, measurement, photo and file goes to the device outbox first, with a client mutation id and the device time of capture. With a connection, the outbox is sent at once, so online use takes the same path. Without one, the items stay on the device, and they are sent when the browser reports it is back online or the technician presses *Send now*. A *Work offline* switch keeps everything on the device on purpose, for example in a plant room with a weak signal. The form overlays the unsent answers on the server's, marks them "on this device", and shows and hides dependent steps from them.

These actions need a connection:

- **Starting the inspection.** The form is fixed on the server when it starts.
- **Capturing a measurement from telemetry.**
- **Signing off.** The signature binds to everything recorded on the server.
- **Submitting.** Sign-off and submit stay hidden until the outbox is empty.

**On the server.** `POST /v1/records/:id/inspection/sync` accepts a batch with a `clientBatchId`, an optional `deviceId`, and up to 200 items. Each item has a type (RESPONSE, MEASUREMENT, EVIDENCE), a client mutation id, the capture time and the online endpoint's body.

1. A batch id that was seen before returns the stored results and applies nothing.
2. Each payload is validated with the online endpoint's DTO.
3. The items are applied in capture order, so an answer that switches steps on is applied before the answers to those steps.
4. Each item runs in its own savepoint and goes through the same code as online input. A refused item does not undo the others.
5. An item whose client mutation id already exists is REPLAYED, not stored twice.
6. The capture time must be after the inspection started and not in the future (five minutes of clock skew allowed). It becomes `responded_at`, `measured_at` or `captured_at`. The server's receipt time stays in `created_at`.
7. **Conflict rule.** An offline answer or measurement captured *before* the latest one already recorded for the same step is not applied (CONFLICT). The later value wins, whether it came online or from another device. The offline value is kept in the batch.
8. The batch row stores every item's result: status, message, and what was sent. For evidence, the SHA-256 and size are stored instead of the bytes. The batch's counts are recorded, and an `OFFLINE_SYNC` event goes into the record's hash-chained history.

The page shows items that were not applied, with the reason, and the technician enters them again if they are still right.

## 4. Data and integrity

Migration `20270101000000_inspection_fields_offline`:

| Change | Purpose |
|---|---|
| `inspection_sync_batches` (append-only trigger) | One row per batch received: `client_batch_id` (unique), device, submitter, counts, and the result of every item. |
| `sync_batch_id` on `inspection_responses`, `inspection_measurements` and `evidence_items` | Marks offline input and points to its batch. The foreign keys are checked at commit, because items are written before their batch row. |
| `evidence_items.client_mutation_id` (unique, nullable) | A retried upload is stored once, online or offline. |
| CHECK `inspection_sync_batches_counts`, `inspection_sync_batches_results` | Applied, replayed and rejected add up to the item count, and there is one result per item. |
| CHECK `*_not_future` on responses, measurements and evidence | A capture time is never more than five minutes after the server received it. |
| Constraint trigger `*_sync_batch_inspection` (deferred) | An offline item belongs to its batch's inspection. |

Answers stay append-only, and evidence is never overwritten. A MULTI_SELECT answer is a JSON list in the existing `value` column.

## 5. Web

- **Inspection page.** The step cards are now one client component (`records/[id]/inspection/inspection-form.tsx`):
  - all eleven step types;
  - a connection and outbox status bar;
  - the *Work offline* switch and *Send now*;
  - steps that do not apply, with the reason ("Applies when … is answered …").
  - The step counters count only steps that apply.
  - Findings, review and the record page are unchanged.
- **Device outbox.** `lib/offline-queue.ts` uses IndexedDB, with no new dependency.
- **Client form logic.** `lib/form-activity.ts` is a copy of `formActivity`, so the form reacts offline. The web app does not depend on assurance-core, which uses Node APIs. The service is the authority, and the two must be kept in step.
- **Procedure builder.**
  - New step types, and settings for date mode, minimum selections and scan.
  - An *Only if the answer to … is …* editor on steps and sections. It offers only earlier choice steps.
  - Previews and version views show the conditions and field types.

## 6. Verification

- `pnpm verify` is green. It includes 16 new core tests (`form-logic.test.ts`):
  - activity and chains;
  - answer checks for every type;
  - asset matching;
  - the engine with conditional steps and measurements;
  - the builder checks.
- The migration verifier passes 138 checks, with 13 new in §9:
  - deferred batch links;
  - an item of the wrong inspection is refused;
  - counts and results add up;
  - append-only batches, and a batch applied once;
  - future-dated rows refused;
  - a retried upload stored once.
- The live end-to-end run on the local stack passed 44 of 44.
  - **Builder:** a condition on a later step is refused; a tenant fan-procedure version with scan, multi-select, file and date-time steps is checked, previewed, submitted by one engineer and published by another.
  - **Online inspection:**
    - a wrong scanned unit is refused, and a QR link with the tag is accepted;
    - a dependent step can't be completed early;
    - DEFECT switches on the dependent steps and raises a finding;
    - multi-select is ordered and raises its option's defect;
    - a file step can't be completed without a file;
    - a retried upload is stored once, and future-dated evidence is refused;
    - date-time with an offset is stored as UTC;
    - changing the answer back drops the dependent steps, and earlier findings stay open.
  - **Offline sync:**
    - sync is refused before the inspection starts;
    - a batch of 11 items is applied in capture order (6 applied; refused: install after the decision NONE, wrong unit, unknown option, capture before the start, an unknown field);
    - evidence is kept as a hash;
    - batch replay, and items replayed in a new batch;
    - device capture time and batch link are stored;
    - an older offline answer is a CONFLICT and the later answer stays current;
    - batches can't be changed in the database;
    - the OFFLINE_SYNC events keep the record history chain intact.
- The inspection pages were rendered for a technician, and the builder pages for an engineer.

## 7. Limits and open points

- **No service worker.** The inspection page must be open, or the browser must keep it in memory, before coverage is lost. Reloading the page with no connection fails. Unsent items in the outbox survive closing the browser, and are sent the next time the page opens online on that device. A service worker and offline page cache belong with the field app (Phase 4).
- **Not tested in a real browser.** The outbox, the offline switch and the camera scan were not clicked through in a browser. The server side of the sync was exercised through the API with real batches, and the page renders.
- **The browser decides when it is online.** A captive portal or a very weak link can look online. The send then fails and the items stay on the device, and the technician can switch to *Work offline*.
- **Conflicts are resolved by capture time** (the later value wins). There is no merge or prompt. The losing value is kept in the batch and shown to the technician.
- **Telemetry capture, sign-off, raising a manual finding and submitting need a connection.**
- **Local dev data left by the check:**
  - published tenant versions v0.2.0 and v0.3.0 of `AHU.PROC.FAN_MOTOR_INSPECT` (the latter superseding the former);
  - six test records `MAR-2026-80001` to `80006` on the smoke AHU, inserted directly because that asset has no approved limits and cannot be issued normally;
  - record `80003` points to what was then a draft version.
