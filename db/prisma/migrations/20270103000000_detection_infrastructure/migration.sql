-- Phase 4 Milestone 1: detection infrastructure (docs/maintenance-assurance/anomaly-detection-engine.md).
-- Anomaly classification (category, detection method, parameters, operating state), instrumentation
-- anomalies without a rule, an append-only anomaly history, and the latest condition state per asset.
-- Generated with `prisma migrate diff` from the previous schema, plus the hand-written sections.

-- CreateEnum
CREATE TYPE "AnomalyCategory" AS ENUM ('TEMPERATURE', 'HUMIDITY', 'PRESSURE', 'DIFFERENTIAL_PRESSURE', 'VIBRATION', 'ELECTRICAL', 'FLOW', 'PERFORMANCE_DEGRADATION', 'OPERATING_BEHAVIOUR', 'MAINTENANCE_DUE', 'EQUIPMENT_EVENT', 'SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY', 'UNKNOWN_CONDITION');

-- CreateEnum
CREATE TYPE "DetectionMethod" AS ENUM ('THRESHOLD', 'TREND', 'BASELINE', 'MULTI_PARAMETER', 'STATISTICAL', 'CONDITION', 'MAINTENANCE_SCHEDULE', 'EVENT', 'SENSOR_HEALTH');

-- CreateEnum
CREATE TYPE "OperatingState" AS ENUM ('RUNNING', 'STARTING', 'STOPPING', 'STOPPED', 'STANDBY', 'MAINTENANCE', 'UNKNOWN');

-- AlterTable
ALTER TABLE "anomalies" ADD COLUMN     "category" "AnomalyCategory" NOT NULL DEFAULT 'UNKNOWN_CONDITION',
ADD COLUMN     "classification_basis" TEXT,
ADD COLUMN     "detection_count" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "detection_method" "DetectionMethod" NOT NULL DEFAULT 'CONDITION',
ADD COLUMN     "interpretation" TEXT,
ADD COLUMN     "last_detected_at" TIMESTAMP(3),
ADD COLUMN     "latest_observed" JSONB,
ADD COLUMN     "operating_mode" TEXT,
ADD COLUMN     "operating_state" "OperatingState",
ADD COLUMN     "parameter_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recommended_action" TEXT,
ADD COLUMN     "subject_key" TEXT,
ALTER COLUMN "rule_id" DROP NOT NULL,
ALTER COLUMN "rule_version_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "anomaly_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "anomaly_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "actor_id" TEXT NOT NULL,
    "payload" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "prev_hash" TEXT,
    "entry_hash" TEXT NOT NULL,

    CONSTRAINT "anomaly_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_condition_states" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "operating_mode" TEXT NOT NULL,
    "operating_state" "OperatingState" NOT NULL,
    "mode_reason" TEXT NOT NULL,
    "evaluated_at" TIMESTAMP(3) NOT NULL,
    "rules_evaluated" INTEGER NOT NULL,
    "sensor_health" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_condition_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "anomaly_events_company_id_occurred_at_idx" ON "anomaly_events"("company_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "anomaly_events_anomaly_id_seq_key" ON "anomaly_events"("anomaly_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "asset_condition_states_asset_id_key" ON "asset_condition_states"("asset_id");

-- CreateIndex
CREATE INDEX "asset_condition_states_company_id_idx" ON "asset_condition_states"("company_id");

-- CreateIndex
CREATE INDEX "anomalies_company_id_category_status_idx" ON "anomalies"("company_id", "category", "status");

-- AddForeignKey
ALTER TABLE "anomaly_events" ADD CONSTRAINT "anomaly_events_anomaly_id_fkey" FOREIGN KEY ("anomaly_id") REFERENCES "anomalies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_condition_states" ADD CONSTRAINT "asset_condition_states_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------ hand-written: backfill

-- Anomalies raised before Phase 4 get a method from their rule type. Their category is derived
-- in SQL only where it does not depend on parameter quantities; the rest stay UNKNOWN_CONDITION
-- (stated in classification_basis), never guessed.
UPDATE "anomalies" a SET
  "detection_method" = (CASE r."rule_type"
    WHEN 'THRESHOLD' THEN 'THRESHOLD' WHEN 'OPERATING_RANGE' THEN 'THRESHOLD' WHEN 'TREND' THEN 'TREND'
    WHEN 'MULTI_PARAMETER' THEN 'MULTI_PARAMETER' WHEN 'TIME_BASED' THEN 'MAINTENANCE_SCHEDULE'
    WHEN 'RUNTIME_BASED' THEN 'MAINTENANCE_SCHEDULE' WHEN 'CYCLE_BASED' THEN 'MAINTENANCE_SCHEDULE'
    WHEN 'EVENT_BASED' THEN 'EVENT' ELSE 'CONDITION' END)::"DetectionMethod",
  "category" = (CASE r."rule_type"
    WHEN 'TIME_BASED' THEN 'MAINTENANCE_DUE' WHEN 'RUNTIME_BASED' THEN 'MAINTENANCE_DUE' WHEN 'CYCLE_BASED' THEN 'MAINTENANCE_DUE'
    WHEN 'EVENT_BASED' THEN 'EQUIPMENT_EVENT' ELSE 'UNKNOWN_CONDITION' END)::"AnomalyCategory",
  "classification_basis" = 'raised before Phase 4; method from rule type ' || r."rule_type" || '; category not derived retrospectively',
  "last_detected_at" = a."last_evaluated_at"
FROM "engineering_rules" r WHERE r."id" = a."rule_id";

ALTER TABLE "anomalies" ALTER COLUMN "category" DROP DEFAULT, ALTER COLUMN "detection_method" DROP DEFAULT;

-- ------------------------------------------------------------------ hand-written: integrity

-- Only sensor-health detection raises anomalies without an engineering rule, and only it raises
-- instrumentation categories: a sensor fault can never read as an equipment condition, or the reverse.
ALTER TABLE "anomalies"
  ADD CONSTRAINT "anomalies_rule_iff_not_sensor_health" CHECK (
    ("detection_method" = 'SENSOR_HEALTH' AND "rule_id" IS NULL AND "rule_version_id" IS NULL AND "subject_key" IS NOT NULL)
    OR ("detection_method" <> 'SENSOR_HEALTH' AND "rule_id" IS NOT NULL AND "rule_version_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "anomalies_instrumentation_category" CHECK (
    ("detection_method" = 'SENSOR_HEALTH') = ("category" IN ('SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY'))
  ),
  ADD CONSTRAINT "anomalies_detection_count" CHECK ("detection_count" >= 1);

-- The evidence an anomaly was raised on is immutable; only its lifecycle and latest values move.
-- Severity may rise (escalation) but is never lowered automatically. Anomalies are never deleted.
CREATE OR REPLACE FUNCTION "assurance_guard_anomaly"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  movable text[] := ARRAY['status', 'severity', 'last_evaluated_at', 'detection_count', 'last_detected_at',
    'data_unknown_since', 'cleared_at', 'cleared_by', 'latest_observed', 'updated_at'];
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
  RETURN NEW;
END $$;

CREATE TRIGGER "anomalies_guard" BEFORE UPDATE OR DELETE ON "anomalies"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_anomaly"();

-- Anomaly history is append-only and gap-free per anomaly.
CREATE TRIGGER "anomaly_events_append_only" BEFORE UPDATE OR DELETE ON "anomaly_events"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
ALTER TABLE "anomaly_events"
  ADD CONSTRAINT "anomaly_events_seq" CHECK ("seq" >= 1),
  ADD CONSTRAINT "anomaly_events_hash" CHECK ("entry_hash" ~ '^[0-9a-f]{64}$' AND ("prev_hash" IS NULL OR "prev_hash" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "anomaly_events_genesis" CHECK (("seq" = 1) = ("prev_hash" IS NULL));

-- One condition state row per asset, in the asset's own tenant.
CREATE OR REPLACE FUNCTION "assurance_condition_state_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "assets" WHERE "id" = NEW."asset_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: condition state for asset % is in the wrong tenant', NEW."asset_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "asset_condition_states_tenant" BEFORE INSERT OR UPDATE ON "asset_condition_states"
  FOR EACH ROW EXECUTE FUNCTION "assurance_condition_state_tenant"();
