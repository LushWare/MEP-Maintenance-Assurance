# Offline synchronization validation

The offline inspection queue (`apps/web/lib/offline-queue.ts`) sends batches to `POST /records/:id/inspection/sync`. Phase 3 built the mechanism; scenario 19 validated it live on 2026-12-30 (18/18). It used the API directly, as the web queue does, with capture times set by the test.

## 1. Rules and results

| Rule | Test | Result |
|---|---|---|
| Offline capture needs an inspection started online (the form is fixed at start) | Batch before start | Refused with the reason |
| Items are applied one by one; one bad item does not block the batch | Batch of answers, measurements, a photo, one wrong unit | 6 APPLIED, 1 REJECTED (unit mA, procedure specifies A) |
| An older offline answer does not overwrite a later online one | Seal answer captured offline before the online answer | CONFLICT; online answer kept (INTACT) |
| Capture time is kept, not the sync time | Measurement and photo | Both keep their capture time; photo stored by hash |
| Device clocks may differ by up to 5 min; more is refused | Item captured 10 min before the start | Rejected |
| A batch sent twice is answered from the stored result | Same batch id | Same results, nothing written again |
| The same items in a new batch are not stored twice | New batch id, same items | All REPLAYED; exactly one reading stored |
| The sync log keeps the counts | Sync batches | applied 6, replayed 0, rejected 2 (1 conflict, 1 invalid) |
| Nothing changes after submission | Item after submit | Refused: inspection SUBMITTED |
| Sync is in the hash-chained record history | Record events | OFFLINE_SYNC entries, chain intact |

## 2. KPI

The pilot KPI `OFFLINE_SYNC_SUCCESS` (applied and replayed items over all items sent; the sync facts also report conflicts and rejections separately) is computed from the stored sync batches. In scenario 20's window no inspection took place, so it was NOT_MEASURED, as it should be.

## 3. Not validated

- The browser queue itself (IndexedDB, retry on reconnect) on a real mobile device in the field. It is unchanged since Phase 3; this session did not exercise it in a browser.
- Long offline periods (hours) and very large photo batches.
- Two technicians editing the same inspection offline. The conflict rule (later capture wins, older becomes CONFLICT) covers it by design, but it was not run.
