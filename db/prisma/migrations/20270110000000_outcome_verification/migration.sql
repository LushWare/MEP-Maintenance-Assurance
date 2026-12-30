-- Phase 5 Milestones 1-3: Maintenance Outcome Verification Engine (Engine A).
-- Measurement provenance, acceptance criteria sets (versioned, four-eyes), deterministic outcome
-- assessments (append-only), assurance exceptions, review decisions (append-only, hash-chained)
-- and review policies. Additive only; nothing existing changes meaning.

-- CreateEnum
CREATE TYPE "MeasurementQuality" AS ENUM ('GOOD', 'UNCERTAIN', 'BAD');

-- CreateEnum
CREATE TYPE "OutcomeClassification" AS ENUM ('PENDING_VERIFICATION', 'SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE');

-- CreateEnum
CREATE TYPE "AssuranceExceptionStatus" AS ENUM ('OPEN', 'RESOLVED', 'WAIVED', 'CLEARED');

-- CreateEnum
CREATE TYPE "AssuranceDecisionKind" AS ENUM ('APPROVE', 'REJECT', 'OVERRIDE', 'REQUEST_MEASUREMENTS', 'FINALIZE', 'REOPEN', 'AMEND');

-- AlterEnum
ALTER TYPE "MeasurementPhase" ADD VALUE 'FOLLOW_UP';

-- AlterEnum
ALTER TYPE "ApprovalSubject" ADD VALUE 'ACCEPTANCE_CRITERIA';

-- AlterTable
ALTER TABLE "assurance_records" ADD COLUMN     "acceptance_criteria_version_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "final_outcome" "OutcomeStatus",
ADD COLUMN     "follow_up_of_record_id" TEXT,
ADD COLUMN     "review_requirement" TEXT;

-- AlterTable
ALTER TABLE "inspection_instances" ADD COLUMN     "work_completed_at" TIMESTAMP(3),
ADD COLUMN     "work_started_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "inspection_measurements" ADD COLUMN     "component_id" TEXT,
ADD COLUMN     "data_point_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "data_quality" "MeasurementQuality",
ADD COLUMN     "evidence_item_id" TEXT,
ADD COLUMN     "instrument_calibration" JSONB,
ADD COLUMN     "measurement_location" TEXT,
ADD COLUMN     "operating_conditions" JSONB,
ADD COLUMN     "operating_state" TEXT,
ADD COLUMN     "request_decision_id" TEXT;

-- CreateTable
CREATE TABLE "acceptance_criteria_sets" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "set_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acceptance_criteria_sets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acceptance_criteria_set_versions" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "set_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "document" JSONB NOT NULL,
    "document_sha256" TEXT NOT NULL,
    "change_note" TEXT NOT NULL,
    "equipment_types" TEXT[],
    "effective_from" TIMESTAMP(3),
    "effective_to" TIMESTAMP(3),
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_by" TEXT,
    "submitted_at" TIMESTAMP(3),
    "approval_id" TEXT,
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),

    CONSTRAINT "acceptance_criteria_set_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outcome_assessments" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "evaluation_id" TEXT NOT NULL,
    "classification" "OutcomeClassification" NOT NULL,
    "explanation" TEXT NOT NULL,
    "assessment" JSONB NOT NULL,
    "criteria_version_ids" TEXT[],
    "engineering_review_required" BOOLEAN NOT NULL,
    "inputs_sha256" TEXT NOT NULL,
    "engine_version" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outcome_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assurance_exceptions" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "blocking" BOOLEAN NOT NULL,
    "follow_up" TEXT NOT NULL,
    "assigned_role" TEXT NOT NULL,
    "status" "AssuranceExceptionStatus" NOT NULL DEFAULT 'OPEN',
    "raised_by_assessment_id" TEXT NOT NULL,
    "raised_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_by_assessment_id" TEXT,
    "closed_by" TEXT,
    "closed_at" TIMESTAMP(3),
    "resolution" TEXT,

    CONSTRAINT "assurance_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assurance_decisions" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" "AssuranceDecisionKind" NOT NULL,
    "assessment_id" TEXT,
    "automated_outcome" "OutcomeClassification",
    "final_outcome" "OutcomeStatus",
    "reason" TEXT,
    "explanation" TEXT,
    "details" JSONB,
    "decided_by" TEXT NOT NULL,
    "decided_roles" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prev_hash" TEXT,
    "entry_hash" TEXT NOT NULL,

    CONSTRAINT "assurance_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assurance_review_policies" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "change_note" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assurance_review_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "acceptance_criteria_sets_company_id_set_key_key" ON "acceptance_criteria_sets"("company_id", "set_key");

-- CreateIndex
CREATE INDEX "acceptance_criteria_set_versions_company_id_status_idx" ON "acceptance_criteria_set_versions"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "acceptance_criteria_set_versions_set_id_version_key" ON "acceptance_criteria_set_versions"("set_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "outcome_assessments_evaluation_id_key" ON "outcome_assessments"("evaluation_id");

-- CreateIndex
CREATE INDEX "outcome_assessments_assurance_record_id_created_at_idx" ON "outcome_assessments"("assurance_record_id", "created_at");

-- CreateIndex
CREATE INDEX "outcome_assessments_company_id_classification_idx" ON "outcome_assessments"("company_id", "classification");

-- CreateIndex
CREATE INDEX "assurance_exceptions_assurance_record_id_status_idx" ON "assurance_exceptions"("assurance_record_id", "status");

-- CreateIndex
CREATE INDEX "assurance_exceptions_company_id_status_category_idx" ON "assurance_exceptions"("company_id", "status", "category");

-- CreateIndex
CREATE INDEX "assurance_decisions_company_id_kind_created_at_idx" ON "assurance_decisions"("company_id", "kind", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "assurance_decisions_assurance_record_id_seq_key" ON "assurance_decisions"("assurance_record_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "assurance_review_policies_company_id_version_key" ON "assurance_review_policies"("company_id", "version");

-- AddForeignKey
ALTER TABLE "acceptance_criteria_set_versions" ADD CONSTRAINT "acceptance_criteria_set_versions_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "acceptance_criteria_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_assessments" ADD CONSTRAINT "outcome_assessments_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assurance_exceptions" ADD CONSTRAINT "assurance_exceptions_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assurance_decisions" ADD CONSTRAINT "assurance_decisions_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------ measurement provenance

ALTER TABLE "inspection_measurements"
  ADD CONSTRAINT "inspection_measurements_operating_conditions" CHECK ("operating_conditions" IS NULL OR jsonb_typeof("operating_conditions") = 'object'),
  ADD CONSTRAINT "inspection_measurements_calibration" CHECK ("instrument_calibration" IS NULL OR jsonb_typeof("instrument_calibration") = 'object'),
  ADD CONSTRAINT "inspection_measurements_operating_state" CHECK ("operating_state" IS NULL OR "operating_state" IN ('RUNNING', 'STARTING', 'STOPPING', 'STOPPED', 'STANDBY', 'MAINTENANCE', 'UNKNOWN')),
  -- A follow-up observation is keyed apart from the visit's own post measurement.
  ADD CONSTRAINT "inspection_measurements_follow_up_key" CHECK (("phase"::text = 'FOLLOW_UP') = ("measurement_key" LIKE 'followup.%'));

ALTER TABLE "inspection_instances"
  ADD CONSTRAINT "inspection_instances_work_window" CHECK ("work_completed_at" IS NULL OR ("work_started_at" IS NOT NULL AND "work_completed_at" >= "work_started_at"));

-- ------------------------------------------------------------------ acceptance criteria sets

ALTER TABLE "acceptance_criteria_sets"
  ADD CONSTRAINT "acceptance_criteria_sets_key" CHECK ("set_key" ~ '^[A-Z0-9][A-Z0-9_.]{2,79}$'),
  ADD CONSTRAINT "acceptance_criteria_sets_title" CHECK (char_length(btrim("title")) BETWEEN 3 AND 200);

ALTER TABLE "acceptance_criteria_set_versions"
  ADD CONSTRAINT "acceptance_criteria_set_versions_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "acceptance_criteria_set_versions_document" CHECK (jsonb_typeof("document") = 'object'),
  ADD CONSTRAINT "acceptance_criteria_set_versions_sha" CHECK ("document_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "acceptance_criteria_set_versions_change_note" CHECK (length(btrim("change_note")) >= 10),
  ADD CONSTRAINT "acceptance_criteria_set_versions_effective" CHECK ("effective_to" IS NULL OR "effective_from" IS NULL OR "effective_to" > "effective_from"),
  -- Four eyes: approved by an HVAC engineer other than the author, with the approval recorded.
  ADD CONSTRAINT "acceptance_criteria_set_versions_approved" CHECK (
    "status"::text NOT IN ('APPROVED', 'SUPERSEDED', 'RETIRED')
    OR ("approval_id" IS NOT NULL AND "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL AND "approved_by" <> "created_by")),
  ADD CONSTRAINT "acceptance_criteria_set_versions_submitted" CHECK ("status"::text = 'DRAFT' OR "status"::text = 'REJECTED' OR "submitted_by" IS NOT NULL);

-- At most one approved (current) version per set.
CREATE UNIQUE INDEX "acceptance_criteria_set_versions_one_approved" ON "acceptance_criteria_set_versions"("set_id") WHERE "status" = 'APPROVED';

CREATE TRIGGER "acceptance_criteria_set_versions_guard" BEFORE UPDATE OR DELETE ON "acceptance_criteria_set_versions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();

CREATE OR REPLACE FUNCTION "assurance_criteria_version_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "acceptance_criteria_sets" WHERE "id" = NEW."set_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: criteria set version in the wrong tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "acceptance_criteria_set_versions_tenant" BEFORE INSERT ON "acceptance_criteria_set_versions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_criteria_version_tenant"();

-- ------------------------------------------------------------------ outcome assessments, decisions

-- Children of an assurance record are in the record's tenant.
CREATE OR REPLACE FUNCTION "assurance_record_child_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "assurance_records" WHERE "id" = NEW."assurance_record_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: % row for record % is in the wrong tenant', TG_TABLE_NAME, NEW."assurance_record_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "outcome_assessments_append_only" BEFORE UPDATE OR DELETE ON "outcome_assessments" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "assurance_decisions_append_only" BEFORE UPDATE OR DELETE ON "assurance_decisions" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "assurance_review_policies_append_only" BEFORE UPDATE OR DELETE ON "assurance_review_policies" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "outcome_assessments_tenant" BEFORE INSERT ON "outcome_assessments" FOR EACH ROW EXECUTE FUNCTION "assurance_record_child_tenant"();
CREATE TRIGGER "assurance_decisions_tenant" BEFORE INSERT ON "assurance_decisions" FOR EACH ROW EXECUTE FUNCTION "assurance_record_child_tenant"();
CREATE TRIGGER "assurance_exceptions_tenant" BEFORE INSERT ON "assurance_exceptions" FOR EACH ROW EXECUTE FUNCTION "assurance_record_child_tenant"();

ALTER TABLE "outcome_assessments"
  ADD CONSTRAINT "outcome_assessments_evaluation_fkey" FOREIGN KEY ("evaluation_id") REFERENCES "verification_evaluations"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "outcome_assessments_json" CHECK (jsonb_typeof("assessment") = 'object'),
  ADD CONSTRAINT "outcome_assessments_sha" CHECK ("inputs_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "outcome_assessments_explained" CHECK (length(btrim("explanation")) > 0);

ALTER TABLE "assurance_decisions"
  ADD CONSTRAINT "assurance_decisions_seq" CHECK ("seq" >= 1),
  ADD CONSTRAINT "assurance_decisions_hash" CHECK ("entry_hash" ~ '^[0-9a-f]{64}$' AND ("prev_hash" IS NULL OR "prev_hash" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "assurance_decisions_genesis" CHECK (("seq" = 1) = ("prev_hash" IS NULL)),
  ADD CONSTRAINT "assurance_decisions_assessment_fkey" FOREIGN KEY ("assessment_id") REFERENCES "outcome_assessments"("id") ON DELETE RESTRICT,
  -- An override keeps the automated result beside it, differs from it and is justified.
  ADD CONSTRAINT "assurance_decisions_override" CHECK (
    "kind"::text <> 'OVERRIDE'
    OR ("automated_outcome" IS NOT NULL AND "final_outcome" IS NOT NULL AND "assessment_id" IS NOT NULL
        AND "final_outcome"::text <> "automated_outcome"::text
        AND length(btrim(COALESCE("reason", ''))) >= 20 AND length(btrim(COALESCE("explanation", ''))) >= 20)),
  ADD CONSTRAINT "assurance_decisions_reasoned" CHECK ("kind"::text NOT IN ('REJECT', 'REOPEN', 'AMEND', 'REQUEST_MEASUREMENTS') OR length(btrim(COALESCE("reason", ''))) >= 10),
  ADD CONSTRAINT "assurance_decisions_request" CHECK ("kind"::text <> 'REQUEST_MEASUREMENTS' OR (jsonb_typeof("details") = 'array' AND jsonb_array_length("details") > 0)),
  ADD CONSTRAINT "assurance_decisions_finalize" CHECK ("kind"::text <> 'FINALIZE' OR "final_outcome" IS NOT NULL);

-- One finalization and at most one reopening per record.
CREATE UNIQUE INDEX "assurance_decisions_one_finalize" ON "assurance_decisions"("assurance_record_id") WHERE "kind" = 'FINALIZE';
CREATE UNIQUE INDEX "assurance_decisions_one_reopen" ON "assurance_decisions"("assurance_record_id") WHERE "kind" = 'REOPEN';

-- ------------------------------------------------------------------ exceptions

ALTER TABLE "assurance_exceptions"
  ADD CONSTRAINT "assurance_exceptions_raised_by_fkey" FOREIGN KEY ("raised_by_assessment_id") REFERENCES "outcome_assessments"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "assurance_exceptions_closed_by_fkey" FOREIGN KEY ("closed_by_assessment_id") REFERENCES "outcome_assessments"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "assurance_exceptions_category" CHECK ("category" IN (
    'MISSING_MEASUREMENT', 'MISSING_BASELINE', 'INVALID_MEASUREMENT', 'SENSOR_FAULT', 'INCOMPATIBLE_OPERATING_CONDITION',
    'MISSING_ACCEPTANCE_CRITERIA', 'FAILED_ACCEPTANCE_CRITERION', 'MISSING_EVIDENCE', 'ENGINEERING_REVIEW_REQUIRED', 'AREA_REQUIREMENT_NOT_MET')),
  ADD CONSTRAINT "assurance_exceptions_closed" CHECK (
    ("status"::text = 'OPEN' AND "closed_at" IS NULL AND "closed_by" IS NULL AND "closed_by_assessment_id" IS NULL AND "resolution" IS NULL)
    OR ("status"::text = 'CLEARED' AND "closed_at" IS NOT NULL AND "closed_by_assessment_id" IS NOT NULL)
    OR ("status"::text IN ('RESOLVED', 'WAIVED') AND "closed_at" IS NOT NULL AND "closed_by" IS NOT NULL AND length(btrim(COALESCE("resolution", ''))) >= 10));

-- One open exception per record, category and subject.
CREATE UNIQUE INDEX "assurance_exceptions_one_open" ON "assurance_exceptions"("assurance_record_id", "category", "subject_key") WHERE "status" = 'OPEN';

-- An exception is closed once; afterwards (and its facts always) it is fixed. Never deleted.
CREATE OR REPLACE FUNCTION "assurance_guard_exception"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: exceptions are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status"::text <> 'OPEN' THEN
    RAISE EXCEPTION 'assurance: exception % is closed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(OLD) - ARRAY['status', 'closed_by_assessment_id', 'closed_by', 'closed_at', 'resolution'])
     IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['status', 'closed_by_assessment_id', 'closed_by', 'closed_at', 'resolution']) THEN
    RAISE EXCEPTION 'assurance: exception % facts are immutable', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "assurance_exceptions_guard" BEFORE UPDATE OR DELETE ON "assurance_exceptions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_exception"();

-- ------------------------------------------------------------------ records

ALTER TABLE "assurance_records"
  -- A finalized (sealed) record states its final outcome, unless it was cancelled.
  ADD CONSTRAINT "assurance_records_final_outcome" CHECK (
    "sealed_at" IS NULL OR "execution_status"::text = 'CANCELLED' OR ("final_outcome" IS NOT NULL AND "final_outcome"::text NOT IN ('PENDING_MEASUREMENT', 'INCONCLUSIVE'))),
  ADD CONSTRAINT "assurance_records_review_requirement" CHECK ("review_requirement" IS NULL OR "review_requirement" IN ('AUTO', 'SUPERVISOR', 'ENGINEER', 'DUAL')),
  ADD CONSTRAINT "assurance_records_follow_up_fkey" FOREIGN KEY ("follow_up_of_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "assurance_records_follow_up_self" CHECK ("follow_up_of_record_id" IS NULL OR "follow_up_of_record_id" <> "id");

ALTER TABLE "assurance_review_policies"
  ADD CONSTRAINT "assurance_review_policies_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "assurance_review_policies_change_note" CHECK (length(btrim("change_note")) >= 10),
  ADD CONSTRAINT "assurance_review_policies_document" CHECK (jsonb_typeof("document") = 'object');
