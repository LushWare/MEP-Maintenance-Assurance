-- Phase 4, Milestone 2: baselines, statistical detection, anomaly confidence, review and recurrence.
-- Additive only. No engineering value is stored by this migration.

-- CreateEnum
CREATE TYPE "BaselineKind" AS ENUM ('COMMISSIONING', 'POST_MAINTENANCE', 'HISTORICAL');

-- CreateEnum
CREATE TYPE "ConfidenceLevel" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "AnomalyReviewOutcome" AS ENUM ('CONFIRMED', 'FALSE_POSITIVE', 'INCONCLUSIVE');

-- AlterEnum
ALTER TYPE "ApprovalSubject" ADD VALUE 'BASELINE';

-- AlterTable
ALTER TABLE "anomalies" ADD COLUMN     "confidence" "ConfidenceLevel",
ADD COLUMN     "confidence_factors" JSONB,
ADD COLUMN     "occurrence" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "previous_occurrence_id" TEXT,
ADD COLUMN     "review_notes" TEXT,
ADD COLUMN     "review_outcome" "AnomalyReviewOutcome",
ADD COLUMN     "reviewed_at" TIMESTAMP(3),
ADD COLUMN     "reviewed_by" TEXT;

-- CreateTable
CREATE TABLE "equipment_baselines" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "parameter_key" TEXT NOT NULL,
    "operating_mode" TEXT,
    "kind" "BaselineKind" NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'IN_REVIEW',
    "period_from" TIMESTAMP(3) NOT NULL,
    "period_to" TIMESTAMP(3) NOT NULL,
    "running_only" BOOLEAN NOT NULL,
    "unit" TEXT,
    "statistics" JSONB NOT NULL,
    "data_quality" JSONB NOT NULL,
    "rationale" TEXT NOT NULL,
    "assurance_record_id" TEXT,
    "calculated_by" TEXT NOT NULL,
    "calculated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "content_sha256" TEXT NOT NULL,
    "approval_id" TEXT,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "superseded_at" TIMESTAMP(3),

    CONSTRAINT "equipment_baselines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "equipment_baselines_company_id_asset_id_parameter_key_idx" ON "equipment_baselines"("company_id", "asset_id", "parameter_key");

-- AddForeignKey
ALTER TABLE "equipment_baselines" ADD CONSTRAINT "equipment_baselines_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- baselines

ALTER TABLE "equipment_baselines"
  ADD CONSTRAINT "equipment_baselines_period" CHECK ("period_to" > "period_from"),
  ADD CONSTRAINT "equipment_baselines_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "equipment_baselines_sha256" CHECK ("content_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "equipment_baselines_rationale" CHECK (length(btrim("rationale")) >= 10),
  ADD CONSTRAINT "equipment_baselines_samples" CHECK (("statistics"->>'sampleCount') ~ '^[0-9]+$' AND ("statistics"->>'sampleCount')::int >= 2),
  ADD CONSTRAINT "equipment_baselines_status" CHECK ("status" IN ('IN_REVIEW', 'APPROVED', 'REJECTED', 'SUPERSEDED', 'RETIRED')),
  -- Decided baselines carry the decision; nobody approves a baseline they calculated.
  ADD CONSTRAINT "equipment_baselines_decision" CHECK (
    ("status" = 'IN_REVIEW') = ("decided_by" IS NULL)
    AND ("decided_by" IS NULL OR ("decided_at" IS NOT NULL AND "approval_id" IS NOT NULL AND "decided_by" <> "calculated_by"))),
  ADD CONSTRAINT "equipment_baselines_post_maintenance" CHECK ("kind" <> 'POST_MAINTENANCE' OR "assurance_record_id" IS NOT NULL);

-- Version numbers are per (asset, parameter, operating mode); at most one APPROVED at a time.
CREATE UNIQUE INDEX "equipment_baselines_version_key" ON "equipment_baselines" ("asset_id", "parameter_key", (COALESCE("operating_mode", '')), "version");
CREATE UNIQUE INDEX "equipment_baselines_one_approved" ON "equipment_baselines" ("asset_id", "parameter_key", (COALESCE("operating_mode", ''))) WHERE "status" = 'APPROVED';

-- Statistics are immutable and never deleted; only the decision and supersession move, forward only.
CREATE OR REPLACE FUNCTION "assurance_guard_baseline"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  movable text[] := ARRAY['status', 'approval_id', 'decided_by', 'decided_at', 'superseded_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: baseline % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(OLD) - movable) IS DISTINCT FROM (to_jsonb(NEW) - movable) THEN
    RAISE EXCEPTION 'assurance: baseline % is immutable; calculate a new version', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" IS DISTINCT FROM NEW."status" AND NOT (
       (OLD."status" = 'IN_REVIEW' AND NEW."status" IN ('APPROVED', 'REJECTED'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('SUPERSEDED', 'RETIRED'))) THEN
    RAISE EXCEPTION 'assurance: baseline % cannot go from % to %', OLD."id", OLD."status", NEW."status" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."decided_by" IS NOT NULL AND (OLD."decided_by", OLD."decided_at", OLD."approval_id") IS DISTINCT FROM (NEW."decided_by", NEW."decided_at", NEW."approval_id") THEN
    RAISE EXCEPTION 'assurance: the decision on baseline % is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "equipment_baselines_guard" BEFORE UPDATE OR DELETE ON "equipment_baselines"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_baseline"();
-- Same tenant as the asset (the function checks NEW.asset_id / NEW.company_id).
CREATE TRIGGER "equipment_baselines_tenant" BEFORE INSERT OR UPDATE ON "equipment_baselines"
  FOR EACH ROW EXECUTE FUNCTION "assurance_condition_state_tenant"();

-- ---------------------------------------------------------------- anomalies: review, confidence, recurrence

ALTER TABLE "anomalies"
  ADD CONSTRAINT "anomalies_occurrence" CHECK ("occurrence" >= 1 AND (("occurrence" = 1) = ("previous_occurrence_id" IS NULL))),
  ADD CONSTRAINT "anomalies_previous_occurrence_fkey" FOREIGN KEY ("previous_occurrence_id") REFERENCES "anomalies"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "anomalies_review" CHECK (
    ("review_outcome" IS NULL) = ("reviewed_by" IS NULL) AND ("review_outcome" IS NULL) = ("reviewed_at" IS NULL)
    AND ("review_outcome" IS NULL OR "review_outcome" = 'CONFIRMED' OR length(btrim(coalesce("review_notes", ''))) >= 10)),
  -- Dismissal is a reviewed false positive, nothing else.
  ADD CONSTRAINT "anomalies_dismissed" CHECK ("status" <> 'DISMISSED' OR COALESCE("review_outcome"::text, '') = 'FALSE_POSITIVE');

CREATE OR REPLACE FUNCTION "assurance_guard_anomaly"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  movable text[] := ARRAY['status', 'severity', 'last_evaluated_at', 'detection_count', 'last_detected_at',
    'data_unknown_since', 'cleared_at', 'cleared_by', 'latest_observed', 'updated_at',
    'confidence', 'confidence_factors', 'review_outcome', 'reviewed_by', 'reviewed_at', 'review_notes'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: anomaly % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(OLD) - movable) IS DISTINCT FROM (to_jsonb(NEW) - movable) THEN
    RAISE EXCEPTION 'assurance: the detection evidence of anomaly % is immutable', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (CASE NEW."severity" WHEN 'INFO' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END)
     < (CASE OLD."severity" WHEN 'INFO' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END) THEN
    RAISE EXCEPTION 'assurance: severity of anomaly % cannot be lowered (% -> %)', OLD."id", OLD."severity", NEW."severity" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."detection_count" < OLD."detection_count" THEN
    RAISE EXCEPTION 'assurance: detection count of anomaly % cannot decrease', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  -- A dismissed or cleared anomaly stays closed; a review, once made, is replaced only by a newer review.
  IF OLD."status" IN ('CLEARED', 'RESOLVED_BY_MAINTENANCE', 'DISMISSED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'assurance: anomaly % is closed (%)', OLD."id", OLD."status" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."reviewed_at" IS NOT NULL AND (NEW."reviewed_at" IS NULL OR NEW."reviewed_at" < OLD."reviewed_at") THEN
    RAISE EXCEPTION 'assurance: the review of anomaly % cannot be removed or back-dated', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
