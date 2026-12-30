-- CreateEnum
CREATE TYPE "PostMaintenancePolicyStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PostMaintenanceSessionStatus" AS ENUM ('AWAITING_POLICY', 'OBSERVING', 'CONCLUDED');

-- CreateEnum
CREATE TYPE "PostMaintenanceOutcome" AS ENUM ('APPARENTLY_RECOVERED', 'PERSISTS', 'RECURRING', 'INSUFFICIENT_DATA', 'NOT_OBSERVABLE');

-- CreateEnum
CREATE TYPE "PostMaintenanceTrigger" AS ENUM ('FSM_COMPLETED', 'INSPECTION_SUBMITTED');

-- CreateTable
CREATE TABLE "post_maintenance_policies" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "change_note" TEXT NOT NULL,
    "status" "PostMaintenancePolicyStatus" NOT NULL DEFAULT 'PROPOSED',
    "proposed_by" TEXT NOT NULL,
    "proposed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_comment" TEXT,

    CONSTRAINT "post_maintenance_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_maintenance_sessions" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "anomaly_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "recommendation_id" TEXT,
    "work_order_link_id" TEXT,
    "fsm_job_number" TEXT,
    "trigger" "PostMaintenanceTrigger" NOT NULL,
    "maintenance_completed_at" TIMESTAMP(3) NOT NULL,
    "status" "PostMaintenanceSessionStatus" NOT NULL DEFAULT 'AWAITING_POLICY',
    "policy_id" TEXT,
    "window_seconds" INTEGER,
    "window_ends_at" TIMESTAMP(3),
    "min_evaluations" INTEGER,
    "min_evaluable_share" DOUBLE PRECISION,
    "outcome" "PostMaintenanceOutcome",
    "concluded_at" TIMESTAMP(3),
    "reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "counts" JSONB,
    "recurrence_anomaly_id" TEXT,
    "verification_status" TEXT,
    "verification_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "post_maintenance_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_recurrences" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "maintained_anomaly_id" TEXT NOT NULL,
    "anomaly_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "maintenance_completed_at" TIMESTAMP(3) NOT NULL,
    "detected_at" TIMESTAMP(3) NOT NULL,
    "interval_seconds" INTEGER NOT NULL,
    "within_window" BOOLEAN,
    "policy_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_recurrences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "post_maintenance_policies_company_id_status_idx" ON "post_maintenance_policies"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "post_maintenance_policies_company_id_version_key" ON "post_maintenance_policies"("company_id", "version");

-- CreateIndex
CREATE INDEX "post_maintenance_sessions_company_id_status_idx" ON "post_maintenance_sessions"("company_id", "status");

-- CreateIndex
CREATE INDEX "post_maintenance_sessions_asset_id_maintenance_completed_at_idx" ON "post_maintenance_sessions"("asset_id", "maintenance_completed_at");

-- CreateIndex
CREATE UNIQUE INDEX "post_maintenance_sessions_anomaly_id_assurance_record_id_key" ON "post_maintenance_sessions"("anomaly_id", "assurance_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_recurrences_anomaly_id_key" ON "maintenance_recurrences"("anomaly_id");

-- CreateIndex
CREATE INDEX "maintenance_recurrences_company_id_detected_at_idx" ON "maintenance_recurrences"("company_id", "detected_at");

-- CreateIndex
CREATE INDEX "maintenance_recurrences_asset_id_idx" ON "maintenance_recurrences"("asset_id");

-- AddForeignKey
ALTER TABLE "post_maintenance_sessions" ADD CONSTRAINT "post_maintenance_sessions_anomaly_id_fkey" FOREIGN KEY ("anomaly_id") REFERENCES "anomalies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_maintenance_sessions" ADD CONSTRAINT "post_maintenance_sessions_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "post_maintenance_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_recurrences" ADD CONSTRAINT "maintenance_recurrences_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "post_maintenance_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_recurrences" ADD CONSTRAINT "maintenance_recurrences_maintained_anomaly_id_fkey" FOREIGN KEY ("maintained_anomaly_id") REFERENCES "anomalies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_recurrences" ADD CONSTRAINT "maintenance_recurrences_anomaly_id_fkey" FOREIGN KEY ("anomaly_id") REFERENCES "anomalies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ================================================================== Phase 4 M6: integrity (hand-written)

-- ------------------------------------------------------------------ policy: proposed by one engineer, decided once by another

ALTER TABLE "post_maintenance_policies"
  ADD CONSTRAINT "post_maintenance_policies_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "post_maintenance_policies_change_note" CHECK (length(btrim("change_note")) >= 10),
  ADD CONSTRAINT "post_maintenance_policies_document" CHECK (jsonb_typeof("document") = 'object'),
  ADD CONSTRAINT "post_maintenance_policies_decision" CHECK (
    ("status"::text = 'PROPOSED' AND "decided_by" IS NULL AND "decided_at" IS NULL)
    OR ("status"::text <> 'PROPOSED' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "post_maintenance_policies_four_eyes" CHECK ("decided_by" IS NULL OR "decided_by" <> "proposed_by"),
  ADD CONSTRAINT "post_maintenance_policies_rejection" CHECK ("status"::text <> 'REJECTED' OR length(btrim(COALESCE("decision_comment", ''))) >= 10);

CREATE OR REPLACE FUNCTION "assurance_guard_post_maintenance_policy"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: post-maintenance policy % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."document"::text IS DISTINCT FROM OLD."document"::text OR NEW."change_note" IS DISTINCT FROM OLD."change_note"
     OR NEW."proposed_by" IS DISTINCT FROM OLD."proposed_by" OR NEW."proposed_at" IS DISTINCT FROM OLD."proposed_at" THEN
    RAISE EXCEPTION 'assurance: post-maintenance policy % is immutable; propose a new version', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status"::text <> 'PROPOSED' AND (NEW."status" IS DISTINCT FROM OLD."status" OR NEW."decided_by" IS DISTINCT FROM OLD."decided_by"
     OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at" OR NEW."decision_comment" IS DISTINCT FROM OLD."decision_comment") THEN
    RAISE EXCEPTION 'assurance: post-maintenance policy % decision is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "post_maintenance_policies_guard" BEFORE UPDATE OR DELETE ON "post_maintenance_policies"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_post_maintenance_policy"();

-- ------------------------------------------------------------------ sessions

ALTER TABLE "post_maintenance_sessions"
  ADD CONSTRAINT "post_maintenance_sessions_concluded" CHECK (
    ("status"::text = 'CONCLUDED') = ("outcome" IS NOT NULL) AND ("outcome" IS NULL) = ("concluded_at" IS NULL)
  ),
  ADD CONSTRAINT "post_maintenance_sessions_window" CHECK (
    ("policy_id" IS NULL AND "window_ends_at" IS NULL AND "window_seconds" IS NULL)
    OR ("policy_id" IS NOT NULL AND "window_ends_at" IS NOT NULL AND COALESCE("window_seconds", 0) >= 60
        AND COALESCE("min_evaluations", 0) >= 1 AND COALESCE("min_evaluable_share", -1) BETWEEN 0 AND 1)
  ),
  ADD CONSTRAINT "post_maintenance_sessions_observing" CHECK ("status"::text <> 'OBSERVING' OR "policy_id" IS NOT NULL),
  -- Every telemetry-based conclusion was reached under an approved window; only NOT_OBSERVABLE needs none.
  ADD CONSTRAINT "post_maintenance_sessions_outcome_policy" CHECK ("outcome" IS NULL OR "outcome"::text = 'NOT_OBSERVABLE' OR "policy_id" IS NOT NULL),
  ADD CONSTRAINT "post_maintenance_sessions_recurring" CHECK ((COALESCE("outcome"::text, '') = 'RECURRING') = ("recurrence_anomaly_id" IS NOT NULL));

CREATE OR REPLACE FUNCTION "assurance_post_maintenance_session_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "anomalies" WHERE "id" = NEW."anomaly_id" AND "company_id" = NEW."company_id" AND "asset_id" = NEW."asset_id") THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % does not match its anomaly (tenant or asset)', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."policy_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "post_maintenance_policies" WHERE "id" = NEW."policy_id" AND "company_id" = NEW."company_id" AND "status"::text = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % policy is not an approved policy of its tenant', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."recurrence_anomaly_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "anomalies" WHERE "id" = NEW."recurrence_anomaly_id" AND "company_id" = NEW."company_id" AND "asset_id" = NEW."asset_id"
  ) THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % recurrence is not on the same asset', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "post_maintenance_sessions_tenant" BEFORE INSERT OR UPDATE OF "company_id", "asset_id", "anomaly_id", "policy_id", "recurrence_anomaly_id"
  ON "post_maintenance_sessions" FOR EACH ROW EXECUTE FUNCTION "assurance_post_maintenance_session_tenant"();

-- What was maintained and when is fixed; the policy is applied once; status only moves forward;
-- a conclusion is final (only the record's verification status is still reported afterwards).
CREATE OR REPLACE FUNCTION "assurance_guard_post_maintenance_session"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  f text := OLD."status"::text;
  t text := NEW."status"::text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."asset_id" IS DISTINCT FROM OLD."asset_id" OR NEW."anomaly_id" IS DISTINCT FROM OLD."anomaly_id"
     OR NEW."assurance_record_id" IS DISTINCT FROM OLD."assurance_record_id" OR NEW."trigger" IS DISTINCT FROM OLD."trigger"
     OR NEW."maintenance_completed_at" IS DISTINCT FROM OLD."maintenance_completed_at" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % identity is fixed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF f <> t AND NOT ((f = 'AWAITING_POLICY' AND t IN ('OBSERVING', 'CONCLUDED')) OR (f = 'OBSERVING' AND t = 'CONCLUDED')) THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % cannot go from % to %', OLD."id", f, t USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."policy_id" IS NOT NULL AND (NEW."policy_id" IS DISTINCT FROM OLD."policy_id" OR NEW."window_ends_at" IS DISTINCT FROM OLD."window_ends_at"
     OR NEW."window_seconds" IS DISTINCT FROM OLD."window_seconds" OR NEW."min_evaluations" IS DISTINCT FROM OLD."min_evaluations"
     OR NEW."min_evaluable_share" IS DISTINCT FROM OLD."min_evaluable_share") THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % window is fixed once applied', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF f = 'CONCLUDED' AND (NEW."outcome" IS DISTINCT FROM OLD."outcome" OR NEW."concluded_at" IS DISTINCT FROM OLD."concluded_at"
     OR NEW."reasons" IS DISTINCT FROM OLD."reasons" OR NEW."counts"::text IS DISTINCT FROM OLD."counts"::text
     OR NEW."recurrence_anomaly_id" IS DISTINCT FROM OLD."recurrence_anomaly_id") THEN
    RAISE EXCEPTION 'assurance: post-maintenance session % conclusion is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "post_maintenance_sessions_guard" BEFORE UPDATE OR DELETE ON "post_maintenance_sessions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_post_maintenance_session"();

-- ------------------------------------------------------------------ recurrences: append-only

ALTER TABLE "maintenance_recurrences"
  ADD CONSTRAINT "maintenance_recurrences_interval" CHECK ("interval_seconds" >= 0 AND "detected_at" >= "maintenance_completed_at"),
  ADD CONSTRAINT "maintenance_recurrences_distinct" CHECK ("anomaly_id" <> "maintained_anomaly_id");

CREATE OR REPLACE FUNCTION "assurance_maintenance_recurrence_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "post_maintenance_sessions" s
    WHERE s."id" = NEW."session_id" AND s."company_id" = NEW."company_id" AND s."asset_id" = NEW."asset_id"
      AND s."anomaly_id" = NEW."maintained_anomaly_id" AND s."assurance_record_id" = NEW."assurance_record_id"
      AND s."maintenance_completed_at" = NEW."maintenance_completed_at"
  ) THEN
    RAISE EXCEPTION 'assurance: recurrence % does not match its post-maintenance session', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "anomalies" WHERE "id" = NEW."anomaly_id" AND "company_id" = NEW."company_id" AND "asset_id" = NEW."asset_id") THEN
    RAISE EXCEPTION 'assurance: recurrence % anomaly is not on the same asset', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "maintenance_recurrences_tenant" BEFORE INSERT ON "maintenance_recurrences"
  FOR EACH ROW EXECUTE FUNCTION "assurance_maintenance_recurrence_tenant"();
CREATE TRIGGER "maintenance_recurrences_append_only" BEFORE UPDATE OR DELETE ON "maintenance_recurrences"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
