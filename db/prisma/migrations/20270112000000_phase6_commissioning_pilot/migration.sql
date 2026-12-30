-- Phase 6: integration, pilot and validation.
-- Sensor commissioning (telemetry-service), pilot deployments with engineering commissioning
-- sign-off, KPI snapshots, validation runs and defects (assurance-service). Additive only.
-- Nothing here holds an engineering value: accuracy, uncertainty and KPI targets are entered by
-- people, and the commissioning tolerance is derived from what they entered (ADR-095).

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "accuracy" JSONB,
ADD COLUMN     "datasheet_ref" TEXT;

-- AlterTable
ALTER TABLE "data_points" ADD COLUMN     "installation_location" TEXT,
ADD COLUMN     "measurement_type" TEXT;

-- CreateTable
CREATE TABLE "sensor_commissioning_records" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "data_point_id" TEXT NOT NULL,
    "device_id" TEXT,
    "gateway_id" TEXT,
    "mapping_id" TEXT,
    "asset_id" TEXT,
    "parameter_key" TEXT,
    "component_id" TEXT,
    "result" TEXT NOT NULL,
    "checks" JSONB NOT NULL,
    "reference_check" JSONB,
    "reading_window" JSONB NOT NULL,
    "snapshot" JSONB NOT NULL,
    "snapshot_sha256" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "notes" TEXT,
    "performed_by" TEXT NOT NULL,
    "performed_roles" TEXT[],
    "performed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verification_decision" TEXT,
    "verified_by" TEXT,
    "verified_role" TEXT,
    "verified_at" TIMESTAMP(3),
    "verification_comment" TEXT,

    CONSTRAINT "sensor_commissioning_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pilot_deployments" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "data_classification" TEXT NOT NULL,
    "facility_id" TEXT NOT NULL,
    "asset_ids" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PLANNING',
    "objectives" TEXT,
    "kpi_targets" JSONB,
    "starts_on" TIMESTAMP(3),
    "ends_on" TIMESTAMP(3),
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pilot_deployments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pilot_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "pilot_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "actor_id" TEXT NOT NULL,
    "actor_roles" TEXT[],
    "reason" TEXT,
    "payload" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pilot_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pilot_commissioning_reviews" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "pilot_id" TEXT NOT NULL,
    "checklist" JSONB NOT NULL,
    "checklist_sha256" TEXT NOT NULL,
    "blocking_gaps" INTEGER NOT NULL,
    "warnings" INTEGER NOT NULL,
    "prepared_by" TEXT NOT NULL,
    "prepared_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "decision" TEXT,
    "decided_by" TEXT,
    "decided_role" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_comment" TEXT,

    CONSTRAINT "pilot_commissioning_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pilot_kpi_snapshots" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "pilot_id" TEXT NOT NULL,
    "window_from" TIMESTAMP(3) NOT NULL,
    "window_to" TIMESTAMP(3) NOT NULL,
    "data_classification" TEXT NOT NULL,
    "kpis" JSONB NOT NULL,
    "sha256" TEXT NOT NULL,
    "computed_by" TEXT NOT NULL,
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pilot_kpi_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "validation_runs" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "pilot_id" TEXT,
    "suite" TEXT NOT NULL,
    "scenario_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "data_classification" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "passed" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "checks" JSONB NOT NULL,
    "environment" JSONB,
    "git_commit" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3) NOT NULL,
    "recorded_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "validation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "defects" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "affected_area" TEXT,
    "reproduction" TEXT,
    "found_in_run_id" TEXT,
    "found_in" TEXT,
    "resolution" TEXT,
    "retest_run_id" TEXT,
    "reported_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "defects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "defect_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "defect_id" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "comment" TEXT,
    "retest_run_id" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "defect_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sensor_commissioning_records_data_point_id_performed_at_idx" ON "sensor_commissioning_records"("data_point_id", "performed_at");

-- CreateIndex
CREATE INDEX "sensor_commissioning_records_company_id_asset_id_idx" ON "sensor_commissioning_records"("company_id", "asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "pilot_deployments_company_id_code_key" ON "pilot_deployments"("company_id", "code");

-- CreateIndex
CREATE INDEX "pilot_events_pilot_id_occurred_at_idx" ON "pilot_events"("pilot_id", "occurred_at");

-- CreateIndex
CREATE INDEX "pilot_commissioning_reviews_pilot_id_prepared_at_idx" ON "pilot_commissioning_reviews"("pilot_id", "prepared_at");

-- CreateIndex
CREATE INDEX "pilot_kpi_snapshots_pilot_id_computed_at_idx" ON "pilot_kpi_snapshots"("pilot_id", "computed_at");

-- CreateIndex
CREATE INDEX "validation_runs_company_id_scenario_key_created_at_idx" ON "validation_runs"("company_id", "scenario_key", "created_at");

-- CreateIndex
CREATE INDEX "defects_company_id_status_severity_idx" ON "defects"("company_id", "status", "severity");

-- CreateIndex
CREATE UNIQUE INDEX "defects_company_id_number_key" ON "defects"("company_id", "number");

-- CreateIndex
CREATE INDEX "defect_events_defect_id_occurred_at_idx" ON "defect_events"("defect_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "sensor_commissioning_records" ADD CONSTRAINT "sensor_commissioning_records_data_point_id_fkey" FOREIGN KEY ("data_point_id") REFERENCES "data_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pilot_events" ADD CONSTRAINT "pilot_events_pilot_id_fkey" FOREIGN KEY ("pilot_id") REFERENCES "pilot_deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pilot_commissioning_reviews" ADD CONSTRAINT "pilot_commissioning_reviews_pilot_id_fkey" FOREIGN KEY ("pilot_id") REFERENCES "pilot_deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pilot_kpi_snapshots" ADD CONSTRAINT "pilot_kpi_snapshots_pilot_id_fkey" FOREIGN KEY ("pilot_id") REFERENCES "pilot_deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "validation_runs" ADD CONSTRAINT "validation_runs_pilot_id_fkey" FOREIGN KEY ("pilot_id") REFERENCES "pilot_deployments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "defect_events" ADD CONSTRAINT "defect_events_defect_id_fkey" FOREIGN KEY ("defect_id") REFERENCES "defects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------ devices and data points
ALTER TABLE "devices"
  ADD CONSTRAINT "devices_accuracy" CHECK (
    "accuracy" IS NULL OR (
      jsonb_typeof("accuracy") = 'object'
      AND jsonb_typeof("accuracy"->'value') = 'number' AND ("accuracy"->>'value')::float8 >= 0
      AND "accuracy"->>'basis' IN ('ABSOLUTE', 'PERCENT_OF_READING', 'PERCENT_OF_SPAN')));

-- ------------------------------------------------------------------ sensor commissioning records
ALTER TABLE "sensor_commissioning_records"
  ADD CONSTRAINT "commissioning_result" CHECK ("result" IN ('PASSED', 'FAILED')),
  ADD CONSTRAINT "commissioning_checks" CHECK (jsonb_typeof("checks") = 'array' AND jsonb_array_length("checks") > 0),
  ADD CONSTRAINT "commissioning_evidence" CHECK (jsonb_typeof("evidence") = 'array'),
  ADD CONSTRAINT "commissioning_snapshot_sha" CHECK ("snapshot_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "commissioning_verification" CHECK (
    ("verification_decision" IS NULL AND "verified_by" IS NULL AND "verified_at" IS NULL)
    OR ("verification_decision" IN ('ACCEPTED', 'REJECTED') AND "verified_by" IS NOT NULL AND "verified_at" IS NOT NULL)),
  -- A failed check is never accepted; a rejection says why.
  ADD CONSTRAINT "commissioning_no_accept_failed" CHECK ("verification_decision" IS DISTINCT FROM 'ACCEPTED' OR "result" = 'PASSED'),
  ADD CONSTRAINT "commissioning_rejection_reason" CHECK ("verification_decision" IS DISTINCT FROM 'REJECTED' OR length(btrim(COALESCE("verification_comment", ''))) >= 10),
  ADD CONSTRAINT "commissioning_four_eyes" CHECK ("verified_by" IS NULL OR "verified_by" <> "performed_by");

-- Append-only; the only change allowed is the one-time verification.
CREATE OR REPLACE FUNCTION "assurance_guard_commissioning"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: commissioning record % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."verification_decision" IS NOT NULL THEN
    RAISE EXCEPTION 'assurance: commissioning record % is already verified', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['verification_decision', 'verified_by', 'verified_role', 'verified_at', 'verification_comment'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['verification_decision', 'verified_by', 'verified_role', 'verified_at', 'verification_comment']) THEN
    RAISE EXCEPTION 'assurance: commissioning record % is immutable; only its verification can be recorded', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "sensor_commissioning_records_guard" BEFORE UPDATE OR DELETE ON "sensor_commissioning_records"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_commissioning"();

CREATE OR REPLACE FUNCTION "assurance_commissioning_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "data_points" WHERE "id" = NEW."data_point_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: commissioning record in the wrong tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "sensor_commissioning_records_tenant" BEFORE INSERT ON "sensor_commissioning_records"
  FOR EACH ROW EXECUTE FUNCTION "assurance_commissioning_tenant"();

-- ------------------------------------------------------------------ pilot deployments
ALTER TABLE "pilot_deployments"
  ADD CONSTRAINT "pilot_kind" CHECK ("kind" IN ('PILOT', 'DEMONSTRATION', 'VALIDATION')),
  ADD CONSTRAINT "pilot_data_classification" CHECK ("data_classification" IN ('ACTUAL', 'SIMULATED', 'MIXED')),
  -- A demonstration never claims actual data.
  ADD CONSTRAINT "pilot_demo_not_actual" CHECK ("kind" <> 'DEMONSTRATION' OR "data_classification" = 'SIMULATED'),
  ADD CONSTRAINT "pilot_status" CHECK ("status" IN ('PLANNING', 'COMMISSIONING', 'ACTIVE', 'SUSPENDED', 'CLOSED')),
  ADD CONSTRAINT "pilot_code" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_.-]{1,39}$'),
  ADD CONSTRAINT "pilot_dates" CHECK ("ends_on" IS NULL OR "starts_on" IS NULL OR "ends_on" >= "starts_on"),
  ADD CONSTRAINT "pilot_kpi_targets" CHECK ("kpi_targets" IS NULL OR jsonb_typeof("kpi_targets") = 'object');

CREATE OR REPLACE FUNCTION "assurance_guard_pilot"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: pilot deployment % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."code" IS DISTINCT FROM OLD."code"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."data_classification" IS DISTINCT FROM OLD."data_classification"
     OR NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'assurance: pilot % identity and data classification are fixed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'CLOSED' THEN
    RAISE EXCEPTION 'assurance: pilot % is closed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  -- Scope and facility change only before activation (after it, open a new deployment).
  IF OLD."status" IN ('ACTIVE', 'SUSPENDED') AND (NEW."asset_ids" IS DISTINCT FROM OLD."asset_ids" OR NEW."facility_id" IS DISTINCT FROM OLD."facility_id") THEN
    RAISE EXCEPTION 'assurance: pilot % scope is fixed once active', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "pilot_deployments_guard" BEFORE UPDATE OR DELETE ON "pilot_deployments"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_pilot"();

CREATE TRIGGER "pilot_events_append_only" BEFORE UPDATE OR DELETE ON "pilot_events" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();

-- ------------------------------------------------------------------ engineering commissioning reviews
ALTER TABLE "pilot_commissioning_reviews"
  ADD CONSTRAINT "pilot_review_sha" CHECK ("checklist_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "pilot_review_counts" CHECK ("blocking_gaps" >= 0 AND "warnings" >= 0),
  ADD CONSTRAINT "pilot_review_checklist" CHECK (jsonb_typeof("checklist") = 'object'),
  ADD CONSTRAINT "pilot_review_decision" CHECK (
    ("decision" IS NULL AND "decided_by" IS NULL AND "decided_at" IS NULL)
    OR ("decision" IN ('APPROVED', 'REJECTED') AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)),
  ADD CONSTRAINT "pilot_review_four_eyes" CHECK ("decided_by" IS NULL OR "decided_by" <> "prepared_by"),
  -- A checklist with a blocking gap is never approved.
  ADD CONSTRAINT "pilot_review_no_blocking" CHECK ("decision" IS DISTINCT FROM 'APPROVED' OR "blocking_gaps" = 0),
  ADD CONSTRAINT "pilot_review_approver_engineer" CHECK ("decision" IS DISTINCT FROM 'APPROVED' OR "decided_role" = 'HVAC_ENGINEER'),
  ADD CONSTRAINT "pilot_review_reason" CHECK ("decision" IS NULL OR length(btrim(COALESCE("decision_comment", ''))) >= 10);

CREATE OR REPLACE FUNCTION "assurance_guard_pilot_review"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: commissioning review % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."decision" IS NOT NULL THEN
    RAISE EXCEPTION 'assurance: commissioning review % decision is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['decision', 'decided_by', 'decided_role', 'decided_at', 'decision_comment'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['decision', 'decided_by', 'decided_role', 'decided_at', 'decision_comment']) THEN
    RAISE EXCEPTION 'assurance: commissioning review % is immutable; prepare a new one', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "pilot_commissioning_reviews_guard" BEFORE UPDATE OR DELETE ON "pilot_commissioning_reviews"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_pilot_review"();

-- ------------------------------------------------------------------ KPI snapshots, validation runs
ALTER TABLE "pilot_kpi_snapshots"
  ADD CONSTRAINT "kpi_snapshot_window" CHECK ("window_to" > "window_from"),
  ADD CONSTRAINT "kpi_snapshot_classification" CHECK ("data_classification" IN ('ACTUAL', 'SIMULATED', 'MIXED')),
  ADD CONSTRAINT "kpi_snapshot_kpis" CHECK (jsonb_typeof("kpis") = 'array'),
  ADD CONSTRAINT "kpi_snapshot_sha" CHECK ("sha256" ~ '^[0-9a-f]{64}$');
CREATE TRIGGER "pilot_kpi_snapshots_append_only" BEFORE UPDATE OR DELETE ON "pilot_kpi_snapshots" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();

ALTER TABLE "validation_runs"
  ADD CONSTRAINT "validation_classification" CHECK ("data_classification" IN ('SIMULATED', 'CONTROLLED', 'ACTUAL')),
  ADD CONSTRAINT "validation_status" CHECK ("status" IN ('PASSED', 'FAILED', 'ERROR')),
  ADD CONSTRAINT "validation_counts" CHECK ("passed" >= 0 AND "failed" >= 0),
  -- PASSED means every check passed and there was at least one.
  ADD CONSTRAINT "validation_passed_means_passed" CHECK ("status" <> 'PASSED' OR ("failed" = 0 AND "passed" > 0)),
  ADD CONSTRAINT "validation_checks" CHECK (jsonb_typeof("checks") = 'array'),
  ADD CONSTRAINT "validation_times" CHECK ("finished_at" >= "started_at");
CREATE TRIGGER "validation_runs_append_only" BEFORE UPDATE OR DELETE ON "validation_runs" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();

-- ------------------------------------------------------------------ defects
ALTER TABLE "defects"
  ADD CONSTRAINT "defect_severity" CHECK ("severity" IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  ADD CONSTRAINT "defect_status" CHECK ("status" IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'VERIFIED', 'WONT_FIX', 'DUPLICATE')),
  ADD CONSTRAINT "defect_number" CHECK ("number" >= 1),
  ADD CONSTRAINT "defect_title" CHECK (length(btrim("title")) >= 5),
  -- Resolved needs a resolution; verified also needs the retest that proved it.
  ADD CONSTRAINT "defect_resolution" CHECK ("status" NOT IN ('RESOLVED', 'VERIFIED', 'WONT_FIX', 'DUPLICATE') OR length(btrim(COALESCE("resolution", ''))) >= 10),
  ADD CONSTRAINT "defect_verified_retest" CHECK ("status" <> 'VERIFIED' OR "retest_run_id" IS NOT NULL);

CREATE OR REPLACE FUNCTION "assurance_guard_defect"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: defect % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."number" IS DISTINCT FROM OLD."number"
     OR NEW."reported_by" IS DISTINCT FROM OLD."reported_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'assurance: defect % identity is fixed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  -- The retest run that verified a fix must exist and have passed.
  IF NEW."status" = 'VERIFIED' AND NEW."retest_run_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "validation_runs" WHERE "id" = NEW."retest_run_id" AND "company_id" = NEW."company_id" AND "status" = 'PASSED') THEN
    RAISE EXCEPTION 'assurance: defect % can be verified only by a passed validation run of the same tenant', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "defects_guard" BEFORE UPDATE OR DELETE ON "defects" FOR EACH ROW EXECUTE FUNCTION "assurance_guard_defect"();
CREATE TRIGGER "defect_events_append_only" BEFORE UPDATE OR DELETE ON "defect_events" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
