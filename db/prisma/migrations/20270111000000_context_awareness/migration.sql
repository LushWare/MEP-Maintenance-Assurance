-- Phase 5 Milestones 4-6: Context Awareness Engine (Engine B).
-- Facility and area profiles, equipment-area relationships and dependencies with their own
-- lifecycle, versioned environmental requirements with effective dates, schedules at facility,
-- building, area and equipment level, area measurements (append-only), a four-eyes context
-- priority policy, and the contextual priority of alerts. Additive only. Every value is entered
-- or approved by people; nothing here sets a requirement or a priority.

-- CreateEnum
CREATE TYPE "ContextPriority" AS ENUM ('ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "ContextPolicyStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "facilities" ADD COLUMN     "criticality" "Criticality",
ADD COLUMN     "description" TEXT,
ADD COLUMN     "industry" TEXT,
ADD COLUMN     "operating_model" TEXT,
ADD COLUMN     "profile" JSONB;

-- AlterTable
ALTER TABLE "operational_areas" ADD COLUMN     "activities" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "compliance_critical" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "materials" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "max_occupancy" INTEGER,
ADD COLUMN     "occupancy_type" TEXT,
ADD COLUMN     "products" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "responsible_department" TEXT,
ADD COLUMN     "responsible_persons" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "typical_occupancy" INTEGER;

-- AlterTable
ALTER TABLE "asset_area_services" ADD COLUMN     "coverage" TEXT,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "created_by" TEXT,
ADD COLUMN     "effective_from" TIMESTAMP(3),
ADD COLUMN     "effective_to" TIMESTAMP(3),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "responsible_engineer" TEXT,
ADD COLUMN     "role" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "asset_dependencies" ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "created_by" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "effective_from" TIMESTAMP(3),
ADD COLUMN     "effective_to" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "environmental_requirements" ADD COLUMN     "approved_at" TIMESTAMP(3),
ADD COLUMN     "approved_by" TEXT,
ADD COLUMN     "created_by" TEXT,
ADD COLUMN     "effective_from" TIMESTAMP(3),
ADD COLUMN     "effective_to" TIMESTAMP(3),
ADD COLUMN     "monitored_asset_id" TEXT,
ADD COLUMN     "monitored_parameter_key" TEXT,
ADD COLUMN     "rationale" TEXT,
ADD COLUMN     "submitted_by" TEXT,
ADD COLUMN     "tolerance" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "operating_schedules" ADD COLUMN     "asset_id" TEXT,
ADD COLUMN     "building_id" TEXT,
ADD COLUMN     "effective_from" DATE,
ADD COLUMN     "effective_to" DATE,
ADD COLUMN     "facility_id" TEXT,
ADD COLUMN     "schedule_kind" TEXT NOT NULL DEFAULT 'OPERATING',
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "operating_schedule_exceptions" ADD COLUMN     "end_date" DATE,
ADD COLUMN     "kind" TEXT;

-- AlterTable
ALTER TABLE "alerts" ADD COLUMN     "context" JSONB,
ADD COLUMN     "context_evaluated_at" TIMESTAMP(3),
ADD COLUMN     "context_priority" "ContextPriority",
ADD COLUMN     "operational_impact" TEXT;

-- CreateTable
CREATE TABLE "area_measurements" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "area_id" TEXT NOT NULL,
    "parameter_key" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "quality" TEXT NOT NULL DEFAULT 'GOOD',
    "source" TEXT NOT NULL,
    "measured_at" TIMESTAMP(3) NOT NULL,
    "assurance_record_id" TEXT,
    "instrument_ref" TEXT,
    "note" TEXT,
    "recorded_by" TEXT NOT NULL,
    "client_mutation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "area_measurements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "context_priority_policies" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "change_note" TEXT NOT NULL,
    "status" "ContextPolicyStatus" NOT NULL DEFAULT 'PROPOSED',
    "proposed_by" TEXT NOT NULL,
    "proposed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_comment" TEXT,

    CONSTRAINT "context_priority_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "area_measurements_client_mutation_id_key" ON "area_measurements"("client_mutation_id");

-- CreateIndex
CREATE INDEX "area_measurements_area_id_parameter_key_measured_at_idx" ON "area_measurements"("area_id", "parameter_key", "measured_at");

-- CreateIndex
CREATE INDEX "area_measurements_assurance_record_id_idx" ON "area_measurements"("assurance_record_id");

-- CreateIndex
CREATE INDEX "context_priority_policies_company_id_status_idx" ON "context_priority_policies"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "context_priority_policies_company_id_version_key" ON "context_priority_policies"("company_id", "version");

-- AddForeignKey
ALTER TABLE "area_measurements" ADD CONSTRAINT "area_measurements_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "operational_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------ profiles

ALTER TABLE "facilities"
  ADD CONSTRAINT "facilities_profile" CHECK ("profile" IS NULL OR jsonb_typeof("profile") = 'object');

ALTER TABLE "operational_areas"
  ADD CONSTRAINT "operational_areas_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'DECOMMISSIONED')),
  ADD CONSTRAINT "operational_areas_occupancy" CHECK (
    ("typical_occupancy" IS NULL OR "typical_occupancy" >= 0) AND ("max_occupancy" IS NULL OR "max_occupancy" >= 0)
    AND ("typical_occupancy" IS NULL OR "max_occupancy" IS NULL OR "typical_occupancy" <= "max_occupancy"));

-- ------------------------------------------------------------------ relationships

ALTER TABLE "asset_area_services"
  ADD CONSTRAINT "asset_area_services_role" CHECK ("role" IS NULL OR "role" IN ('PRIMARY', 'BACKUP', 'SHARED', 'SUPPLEMENTARY')),
  ADD CONSTRAINT "asset_area_services_coverage" CHECK ("coverage" IS NULL OR "coverage" IN ('FULL', 'PARTIAL')),
  ADD CONSTRAINT "asset_area_services_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
  ADD CONSTRAINT "asset_area_services_effective" CHECK ("effective_to" IS NULL OR "effective_from" IS NULL OR "effective_to" > "effective_from");

ALTER TABLE "asset_dependencies"
  ADD CONSTRAINT "asset_dependencies_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
  ADD CONSTRAINT "asset_dependencies_effective" CHECK ("effective_to" IS NULL OR "effective_from" IS NULL OR "effective_to" > "effective_from"),
  ADD CONSTRAINT "asset_dependencies_not_self" CHECK ("upstream_asset_id" <> "downstream_asset_id");

-- Links stay in one tenant; a dependency never closes a loop (the API refuses it first).
CREATE OR REPLACE FUNCTION "assurance_context_link_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'asset_area_services' THEN
    IF NOT EXISTS (SELECT 1 FROM "assets" WHERE "id" = NEW."asset_id" AND "company_id" = NEW."company_id")
       OR NOT EXISTS (SELECT 1 FROM "operational_areas" WHERE "id" = NEW."area_id" AND "company_id" = NEW."company_id") THEN
      RAISE EXCEPTION 'assurance: equipment-area link in the wrong tenant' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM "assets" WHERE "id" = NEW."upstream_asset_id" AND "company_id" = NEW."company_id")
       OR NOT EXISTS (SELECT 1 FROM "assets" WHERE "id" = NEW."downstream_asset_id" AND "company_id" = NEW."company_id") THEN
      RAISE EXCEPTION 'assurance: dependency in the wrong tenant' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (
      WITH RECURSIVE down(id) AS (
        SELECT NEW."downstream_asset_id"
        UNION
        SELECT d."downstream_asset_id" FROM "asset_dependencies" d JOIN down ON d."upstream_asset_id" = down.id
        WHERE d."status" = 'ACTIVE' AND d."id" <> NEW."id"
      ) SELECT 1 FROM down WHERE id = NEW."upstream_asset_id"
    ) THEN
      RAISE EXCEPTION 'assurance: dependency % -> % would create a cycle', NEW."upstream_asset_id", NEW."downstream_asset_id" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "asset_area_services_tenant" BEFORE INSERT OR UPDATE OF "company_id", "asset_id", "area_id" ON "asset_area_services"
  FOR EACH ROW EXECUTE FUNCTION "assurance_context_link_tenant"();
CREATE TRIGGER "asset_dependencies_tenant" BEFORE INSERT OR UPDATE OF "company_id", "upstream_asset_id", "downstream_asset_id", "status" ON "asset_dependencies"
  FOR EACH ROW EXECUTE FUNCTION "assurance_context_link_tenant"();

-- ------------------------------------------------------------------ environmental requirements

ALTER TABLE "environmental_requirements"
  ADD CONSTRAINT "env_req_tolerance" CHECK ("tolerance" IS NULL OR ("tolerance" >= 0 AND "target_value" IS NOT NULL)),
  ADD CONSTRAINT "env_req_some_value" CHECK ("min_value" IS NOT NULL OR "max_value" IS NOT NULL OR "target_value" IS NOT NULL),
  ADD CONSTRAINT "env_req_effective" CHECK ("effective_to" IS NULL OR "effective_from" IS NULL OR "effective_to" > "effective_from"),
  ADD CONSTRAINT "env_req_monitoring" CHECK (("monitored_asset_id" IS NULL) = ("monitored_parameter_key" IS NULL)),
  -- Four eyes on requirements approved from Phase 5 on (rows approved earlier carry no approver).
  ADD CONSTRAINT "env_req_four_eyes" CHECK ("approved_by" IS NULL OR "created_by" IS NULL OR "approved_by" <> "created_by");

-- ------------------------------------------------------------------ schedules

ALTER TABLE "operating_schedules"
  ADD CONSTRAINT "operating_schedules_kind" CHECK ("schedule_kind" IN ('OPERATING', 'SHIFT', 'SEASONAL', 'MAINTENANCE_WINDOW')),
  ADD CONSTRAINT "operating_schedules_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
  ADD CONSTRAINT "operating_schedules_effective" CHECK ("effective_to" IS NULL OR "effective_from" IS NULL OR "effective_to" >= "effective_from"),
  ADD CONSTRAINT "operating_schedules_seasonal" CHECK ("schedule_kind" <> 'SEASONAL' OR ("effective_from" IS NOT NULL AND "effective_to" IS NOT NULL));
-- Exactly one owner. NOT VALID: enforced for every new or changed schedule; rows from before
-- Phase 5 (area schedules) already satisfy it.
ALTER TABLE "operating_schedules"
  ADD CONSTRAINT "operating_schedules_one_owner" CHECK (num_nonnulls("facility_id", "building_id", "area_id", "asset_id") = 1) NOT VALID;

ALTER TABLE "operating_schedule_exceptions"
  ADD CONSTRAINT "operating_schedule_exceptions_range" CHECK ("end_date" IS NULL OR "end_date" >= "date"),
  ADD CONSTRAINT "operating_schedule_exceptions_kind" CHECK ("kind" IS NULL OR "kind" IN ('HOLIDAY', 'SHUTDOWN', 'SPECIAL_EVENT', 'EXTENDED_HOURS', 'OTHER'));

-- ------------------------------------------------------------------ area measurements

ALTER TABLE "area_measurements"
  ADD CONSTRAINT "area_measurements_quality" CHECK ("quality" IN ('GOOD', 'UNCERTAIN', 'BAD')),
  ADD CONSTRAINT "area_measurements_source" CHECK ("source" IN ('MANUAL', 'TELEMETRY')),
  ADD CONSTRAINT "area_measurements_finite" CHECK ("value" = "value" AND "value" NOT IN ('Infinity'::float8, '-Infinity'::float8)),
  ADD CONSTRAINT "area_measurements_not_future" CHECK ("measured_at" <= "created_at" + interval '5 minutes');
CREATE TRIGGER "area_measurements_append_only" BEFORE UPDATE OR DELETE ON "area_measurements" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();

-- ------------------------------------------------------------------ context priority policy

ALTER TABLE "context_priority_policies"
  ADD CONSTRAINT "context_priority_policies_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "context_priority_policies_change_note" CHECK (length(btrim("change_note")) >= 10),
  ADD CONSTRAINT "context_priority_policies_document" CHECK (jsonb_typeof("document") = 'object'),
  ADD CONSTRAINT "context_priority_policies_decision" CHECK (
    ("status"::text = 'PROPOSED' AND "decided_by" IS NULL AND "decided_at" IS NULL)
    OR ("status"::text <> 'PROPOSED' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)),
  ADD CONSTRAINT "context_priority_policies_four_eyes" CHECK ("decided_by" IS NULL OR "decided_by" <> "proposed_by"),
  ADD CONSTRAINT "context_priority_policies_rejection" CHECK ("status"::text <> 'REJECTED' OR length(btrim(COALESCE("decision_comment", ''))) >= 10);

CREATE OR REPLACE FUNCTION "assurance_guard_context_policy"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: context priority policy % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."document"::text IS DISTINCT FROM OLD."document"::text OR NEW."change_note" IS DISTINCT FROM OLD."change_note"
     OR NEW."proposed_by" IS DISTINCT FROM OLD."proposed_by" OR NEW."proposed_at" IS DISTINCT FROM OLD."proposed_at" THEN
    RAISE EXCEPTION 'assurance: context priority policy % is immutable; propose a new version', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status"::text <> 'PROPOSED' THEN
    RAISE EXCEPTION 'assurance: context priority policy % decision is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "context_priority_policies_guard" BEFORE UPDATE OR DELETE ON "context_priority_policies"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_context_policy"();

-- ------------------------------------------------------------------ alerts

ALTER TABLE "alerts"
  ADD CONSTRAINT "alerts_context" CHECK (
    ("context_priority" IS NULL AND "context_evaluated_at" IS NULL)
    OR ("context_priority" IS NOT NULL AND "context_evaluated_at" IS NOT NULL AND jsonb_typeof("context") = 'object')),
  ADD CONSTRAINT "alerts_operational_impact" CHECK ("operational_impact" IS NULL OR "operational_impact" IN ('NONE', 'LOW', 'MODERATE', 'HIGH', 'SEVERE', 'UNKNOWN')),
  -- A CRITICAL condition is never given a contextual priority below HIGH (brief §16).
  ADD CONSTRAINT "alerts_critical_not_lowered" CHECK ("severity"::text <> 'CRITICAL' OR "context_priority" IS NULL OR "context_priority"::text IN ('HIGH', 'CRITICAL', 'EMERGENCY'));
