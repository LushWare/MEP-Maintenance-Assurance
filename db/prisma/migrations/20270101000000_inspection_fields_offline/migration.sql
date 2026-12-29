-- AlterTable
ALTER TABLE "inspection_responses" ADD COLUMN     "sync_batch_id" TEXT;

-- AlterTable
ALTER TABLE "inspection_measurements" ADD COLUMN     "sync_batch_id" TEXT;

-- AlterTable
ALTER TABLE "evidence_items" ADD COLUMN     "client_mutation_id" TEXT,
ADD COLUMN     "sync_batch_id" TEXT;

-- CreateTable
CREATE TABLE "inspection_sync_batches" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "inspection_id" TEXT NOT NULL,
    "client_batch_id" TEXT NOT NULL,
    "device_id" TEXT,
    "submitted_by" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "item_count" INTEGER NOT NULL,
    "applied" INTEGER NOT NULL,
    "replayed" INTEGER NOT NULL,
    "rejected" INTEGER NOT NULL,
    "results" JSONB NOT NULL,

    CONSTRAINT "inspection_sync_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inspection_sync_batches_client_batch_id_key" ON "inspection_sync_batches"("client_batch_id");

-- CreateIndex
CREATE INDEX "inspection_sync_batches_inspection_id_received_at_idx" ON "inspection_sync_batches"("inspection_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_items_client_mutation_id_key" ON "evidence_items"("client_mutation_id");

-- AddForeignKey
ALTER TABLE "inspection_sync_batches" ADD CONSTRAINT "inspection_sync_batches_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_responses" ADD CONSTRAINT "inspection_responses_sync_batch_id_fkey" FOREIGN KEY ("sync_batch_id") REFERENCES "inspection_sync_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "inspection_measurements" ADD CONSTRAINT "inspection_measurements_sync_batch_id_fkey" FOREIGN KEY ("sync_batch_id") REFERENCES "inspection_sync_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "evidence_items" ADD CONSTRAINT "evidence_items_sync_batch_id_fkey" FOREIGN KEY ("sync_batch_id") REFERENCES "inspection_sync_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;


-- ------------------------------------------------------------------ hand-written (doc 25 §4)

-- Offline items are written before their batch row (the batch is stored, with every item's
-- result, once all items were processed): the batch foreign keys above are checked at commit.

-- A sync batch is a record of what arrived from the field: append-only, and its counts add up.
CREATE TRIGGER "inspection_sync_batches_append_only" BEFORE UPDATE OR DELETE ON "inspection_sync_batches"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();

ALTER TABLE "inspection_sync_batches"
  ADD CONSTRAINT "inspection_sync_batches_counts"
  CHECK ("applied" >= 0 AND "replayed" >= 0 AND "rejected" >= 0 AND "applied" + "replayed" + "rejected" = "item_count"),
  ADD CONSTRAINT "inspection_sync_batches_results"
  CHECK (jsonb_typeof("results") = 'array' AND jsonb_array_length("results") = "item_count");

-- Capture times are device times when offline, but never later than the server received them
-- (a few minutes of clock skew allowed). Times before the inspection started are refused by the API.
ALTER TABLE "inspection_responses"
  ADD CONSTRAINT "inspection_responses_not_future" CHECK ("responded_at" <= "created_at" + interval '5 minutes');
ALTER TABLE "inspection_measurements"
  ADD CONSTRAINT "inspection_measurements_not_future" CHECK ("measured_at" <= "created_at" + interval '5 minutes');
ALTER TABLE "evidence_items"
  ADD CONSTRAINT "evidence_items_not_future" CHECK ("captured_at" <= "created_at" + interval '5 minutes');

-- An item synced in a batch belongs to the batch's inspection (checked at commit, when the
-- batch row exists).
CREATE OR REPLACE FUNCTION "assurance_check_sync_batch_inspection"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  batch_inspection TEXT;
BEGIN
  IF NEW."sync_batch_id" IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT "inspection_id" INTO batch_inspection FROM "inspection_sync_batches" WHERE "id" = NEW."sync_batch_id";
  IF batch_inspection IS DISTINCT FROM NEW."inspection_id" THEN
    RAISE EXCEPTION 'assurance: % % belongs to inspection %, its sync batch to %', TG_TABLE_NAME, NEW."id", NEW."inspection_id", batch_inspection
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "inspection_responses_sync_batch_inspection" AFTER INSERT ON "inspection_responses"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "assurance_check_sync_batch_inspection"();
CREATE CONSTRAINT TRIGGER "inspection_measurements_sync_batch_inspection" AFTER INSERT ON "inspection_measurements"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "assurance_check_sync_batch_inspection"();
CREATE CONSTRAINT TRIGGER "evidence_items_sync_batch_inspection" AFTER INSERT ON "evidence_items"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "assurance_check_sync_batch_inspection"();
