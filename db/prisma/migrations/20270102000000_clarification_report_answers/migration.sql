-- AlterEnum
ALTER TYPE "ReportScope" ADD VALUE 'RECORD';

-- CreateTable
CREATE TABLE "clarification_requests" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "inspection_id" TEXT NOT NULL,
    "step_key" TEXT,
    "question" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answer" TEXT,
    "answered_by" TEXT,
    "answered_at" TIMESTAMP(3),

    CONSTRAINT "clarification_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_answers" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asked_by" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "mode" TEXT NOT NULL,
    "model" TEXT,
    "passages" JSONB NOT NULL,
    "statements" JSONB NOT NULL,
    "answered" BOOLEAN NOT NULL,
    "fallback_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clarification_requests_assurance_record_id_requested_at_idx" ON "clarification_requests"("assurance_record_id", "requested_at");

-- CreateIndex
CREATE INDEX "knowledge_answers_company_id_created_at_idx" ON "knowledge_answers"("company_id", "created_at");

-- AddForeignKey
ALTER TABLE "clarification_requests" ADD CONSTRAINT "clarification_requests_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clarification_requests" ADD CONSTRAINT "clarification_requests_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ------------------------------------------------------------------ hand-written (doc 26)

-- Issued reports are documents: append-only (the file is content-addressed, its hash stored here).
CREATE TRIGGER "assurance_reports_append_only" BEFORE UPDATE OR DELETE ON "assurance_reports"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
ALTER TABLE "assurance_reports"
  ADD CONSTRAINT "assurance_reports_sha256" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "assurance_reports_period" CHECK ("period_end" >= "period_start");

-- A clarification request: the question is fixed; the answer is written once, then fixed.
ALTER TABLE "clarification_requests"
  ADD CONSTRAINT "clarification_requests_question" CHECK (char_length(btrim("question")) BETWEEN 10 AND 2000),
  ADD CONSTRAINT "clarification_requests_answer" CHECK (
    ("answer" IS NULL AND "answered_by" IS NULL AND "answered_at" IS NULL)
    OR ("answer" IS NOT NULL AND "answered_by" IS NOT NULL AND "answered_at" IS NOT NULL
        AND char_length(btrim("answer")) BETWEEN 2 AND 4000 AND "answered_at" >= "requested_at"));

CREATE OR REPLACE FUNCTION "assurance_clarification_answer_once"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: DELETE on clarification_requests is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."answer" IS NOT NULL THEN
    RAISE EXCEPTION 'assurance: clarification % is already answered', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."company_id" IS DISTINCT FROM OLD."company_id"
     OR NEW."assurance_record_id" IS DISTINCT FROM OLD."assurance_record_id" OR NEW."inspection_id" IS DISTINCT FROM OLD."inspection_id"
     OR NEW."step_key" IS DISTINCT FROM OLD."step_key" OR NEW."question" IS DISTINCT FROM OLD."question"
     OR NEW."requested_by" IS DISTINCT FROM OLD."requested_by" OR NEW."requested_at" IS DISTINCT FROM OLD."requested_at" THEN
    RAISE EXCEPTION 'assurance: a clarification question cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."answer" IS NULL THEN
    RAISE EXCEPTION 'assurance: an update of clarification % must answer it', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "clarification_requests_answer_once" BEFORE UPDATE OR DELETE ON "clarification_requests"
  FOR EACH ROW EXECUTE FUNCTION "assurance_clarification_answer_once"();

-- The inspection a question is about belongs to the record it is filed on.
CREATE OR REPLACE FUNCTION "assurance_check_clarification_inspection"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inspection_record TEXT;
BEGIN
  SELECT "assurance_record_id" INTO inspection_record FROM "inspection_instances" WHERE "id" = NEW."inspection_id";
  IF inspection_record IS DISTINCT FROM NEW."assurance_record_id" THEN
    RAISE EXCEPTION 'assurance: inspection % does not belong to record %', NEW."inspection_id", NEW."assurance_record_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "clarification_requests_inspection" BEFORE INSERT ON "clarification_requests"
  FOR EACH ROW EXECUTE FUNCTION "assurance_check_clarification_inspection"();

-- What the knowledge assistant said, from which passages: append-only.
CREATE TRIGGER "knowledge_answers_append_only" BEFORE UPDATE OR DELETE ON "knowledge_answers"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
ALTER TABLE "knowledge_answers"
  ADD CONSTRAINT "knowledge_answers_mode" CHECK (
    ("mode" = 'EXTRACTIVE' AND "model" IS NULL) OR ("mode" = 'MODEL' AND "model" IS NOT NULL AND "fallback_reason" IS NULL)),
  ADD CONSTRAINT "knowledge_answers_json" CHECK (
    jsonb_typeof("filters") = 'object' AND jsonb_typeof("passages") = 'array' AND jsonb_typeof("statements") = 'array'),
  ADD CONSTRAINT "knowledge_answers_answered" CHECK ("answered" = (jsonb_array_length("statements") > 0)),
  ADD CONSTRAINT "knowledge_answers_question" CHECK (char_length(btrim("question")) BETWEEN 3 AND 500);
