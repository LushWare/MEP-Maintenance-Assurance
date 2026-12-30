-- Phase 4, Milestone 3: condition alert centre (lifecycle, history, notifications, assignment, policy).
-- Enum values are compared as text below: a value added in this migration cannot be used as an enum literal in the same transaction.

-- CreateEnum
CREATE TYPE "AlertKind" AS ENUM ('EQUIPMENT', 'TREND', 'SENSOR', 'COMMUNICATION', 'MAINTENANCE_DUE');

-- CreateEnum
CREATE TYPE "AlertResolution" AS ENUM ('CONDITION_CLEARED', 'INSTRUMENTATION_RESTORED', 'DISMISSED_FALSE_POSITIVE', 'RESOLVED_BY_MAINTENANCE');

-- CreateEnum
CREATE TYPE "AlertNotificationKind" AS ENUM ('INITIAL', 'REMINDER', 'ESCALATION', 'SEVERITY_RAISED', 'ASSIGNMENT', 'RECOVERY');

-- CreateEnum
CREATE TYPE "AlertNotificationStatus" AS ENUM ('SENT', 'SUPPRESSED');

-- AlterEnum
ALTER TYPE "AlertStatus" ADD VALUE 'CLOSED';

-- AlterTable
ALTER TABLE "alerts" ADD COLUMN     "acknowledged_at" TIMESTAMP(3),
ADD COLUMN     "acknowledged_by" TEXT,
ADD COLUMN     "assigned_at" TIMESTAMP(3),
ADD COLUMN     "assigned_role" "AssuranceRole",
ADD COLUMN     "assigned_to" TEXT,
ADD COLUMN     "closed_at" TIMESTAMP(3),
ADD COLUMN     "closed_by" TEXT,
ADD COLUMN     "closure_note" TEXT,
ADD COLUMN     "component_id" TEXT,
ADD COLUMN     "escalated_at" TIMESTAMP(3),
ADD COLUMN     "escalation_level" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "group_key" TEXT,
ADD COLUMN     "kind" "AlertKind" NOT NULL DEFAULT 'EQUIPMENT',
ADD COLUMN     "last_notified_at" TIMESTAMP(3),
ADD COLUMN     "next_escalation_at" TIMESTAMP(3),
ADD COLUMN     "next_reminder_at" TIMESTAMP(3),
ADD COLUMN     "policy_id" TEXT,
ADD COLUMN     "repeat_of_alert_id" TEXT,
ADD COLUMN     "resolution" "AlertResolution",
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "alert_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "alert_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "actor_id" TEXT NOT NULL,
    "payload" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "prev_hash" TEXT,
    "entry_hash" TEXT NOT NULL,

    CONSTRAINT "alert_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_notifications" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "alert_id" TEXT NOT NULL,
    "kind" "AlertNotificationKind" NOT NULL,
    "status" "AlertNotificationStatus" NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'IN_APP',
    "recipient_roles" "AssuranceRole"[],
    "recipient_user_ids" TEXT[],
    "message" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_assignments" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "alert_id" TEXT NOT NULL,
    "assigned_to" TEXT,
    "assigned_role" "AssuranceRole",
    "assigned_by" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_policies" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "change_note" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_responders" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "email" TEXT,
    "roles" "AssuranceRole"[],
    "last_seen_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alert_responders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "alert_events_company_id_occurred_at_idx" ON "alert_events"("company_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "alert_events_alert_id_seq_key" ON "alert_events"("alert_id", "seq");

-- CreateIndex
CREATE INDEX "alert_notifications_alert_id_created_at_idx" ON "alert_notifications"("alert_id", "created_at");

-- CreateIndex
CREATE INDEX "alert_notifications_company_id_created_at_idx" ON "alert_notifications"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "alert_assignments_alert_id_created_at_idx" ON "alert_assignments"("alert_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "alert_policies_company_id_version_key" ON "alert_policies"("company_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "alert_responders_company_id_user_id_key" ON "alert_responders"("company_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "alerts_anomaly_id_key" ON "alerts"("anomaly_id");

-- CreateIndex
CREATE INDEX "alerts_company_id_asset_id_status_idx" ON "alerts"("company_id", "asset_id", "status");

-- CreateIndex
CREATE INDEX "alerts_company_id_assigned_to_status_idx" ON "alerts"("company_id", "assigned_to", "status");

-- CreateIndex
CREATE INDEX "alerts_next_reminder_at_idx" ON "alerts"("next_reminder_at");

-- CreateIndex
CREATE INDEX "alerts_next_escalation_at_idx" ON "alerts"("next_escalation_at");

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_repeat_of_alert_id_fkey" FOREIGN KEY ("repeat_of_alert_id") REFERENCES "alerts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "alert_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_notifications" ADD CONSTRAINT "alert_notifications_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_assignments" ADD CONSTRAINT "alert_assignments_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- backfill existing alerts (before the guard exists)

UPDATE "alerts" al SET
  "kind" = (CASE
    WHEN an."detection_method"::text = 'SENSOR_HEALTH' AND an."category"::text = 'COMMUNICATION_FAULT' THEN 'COMMUNICATION'
    WHEN an."detection_method"::text = 'SENSOR_HEALTH' THEN 'SENSOR'
    WHEN an."detection_method"::text = 'MAINTENANCE_SCHEDULE' OR an."category"::text = 'MAINTENANCE_DUE' THEN 'MAINTENANCE_DUE'
    WHEN an."detection_method"::text = 'TREND' THEN 'TREND'
    ELSE 'EQUIPMENT' END)::"AlertKind",
  "component_id" = an."component_id",
  "group_key" = al."asset_id" || ':' || COALESCE(an."component_id", 'asset')
FROM "anomalies" an WHERE an."id" = al."anomaly_id";
UPDATE "alerts" SET "group_key" = "asset_id" || ':asset' WHERE "group_key" IS NULL;

UPDATE "alerts" al SET "acknowledged_at" = ack."at", "acknowledged_by" = ack."user_id"
FROM (SELECT DISTINCT ON ("alert_id") "alert_id", "acknowledged_at" AS "at", "user_id" FROM "alert_acknowledgements" ORDER BY "alert_id", "acknowledged_at") ack
WHERE ack."alert_id" = al."id";
-- Acknowledged before Phase 4 without a recorded acknowledgement: the time is unknown, so the creation time is used and the actor says so.
UPDATE "alerts" SET "acknowledged_at" = "created_at", "acknowledged_by" = 'unknown:before-phase-4'
WHERE "status"::text = 'ACKNOWLEDGED' AND "acknowledged_at" IS NULL;

UPDATE "alerts" al SET "resolution" = (CASE an."cleared_by"::text
    WHEN 'SENSOR_HEALTH' THEN 'INSTRUMENTATION_RESTORED'
    WHEN 'USER' THEN 'DISMISSED_FALSE_POSITIVE'
    WHEN 'MAINTENANCE_VERIFIED' THEN 'RESOLVED_BY_MAINTENANCE'
    ELSE 'CONDITION_CLEARED' END)::"AlertResolution"
FROM "anomalies" an WHERE an."id" = al."anomaly_id" AND al."status"::text = 'RESOLVED';
UPDATE "alerts" SET "resolution" = 'CONDITION_CLEARED' WHERE "status"::text = 'RESOLVED' AND "resolution" IS NULL;
UPDATE "alerts" SET "resolved_at" = "created_at" WHERE "status"::text = 'RESOLVED' AND "resolved_at" IS NULL;

-- ---------------------------------------------------------------- alerts: lifecycle consistency

ALTER TABLE "alerts"
  ADD CONSTRAINT "alerts_resolution" CHECK (
    ("status"::text IN ('RESOLVED', 'CLOSED')) = ("resolution" IS NOT NULL)
    AND ("status"::text IN ('RESOLVED', 'CLOSED')) = ("resolved_at" IS NOT NULL)),
  ADD CONSTRAINT "alerts_closed" CHECK (
    ("status"::text = 'CLOSED') = ("closed_at" IS NOT NULL) AND ("closed_at" IS NULL) = ("closed_by" IS NULL)
    AND ("closed_at" IS NULL OR length(btrim(COALESCE("closure_note", ''))) >= 10)),
  ADD CONSTRAINT "alerts_acknowledged" CHECK (
    ("acknowledged_at" IS NULL) = ("acknowledged_by" IS NULL)
    AND ("status"::text <> 'ACKNOWLEDGED' OR "acknowledged_at" IS NOT NULL)),
  -- A user or a role queue, never both; assigned_at exactly when assigned.
  ADD CONSTRAINT "alerts_assignee" CHECK (
    num_nonnulls("assigned_to", "assigned_role") <= 1
    AND (num_nonnulls("assigned_to", "assigned_role") = 1) = ("assigned_at" IS NOT NULL)),
  ADD CONSTRAINT "alerts_escalation" CHECK ("escalation_level" >= 0 AND ("escalation_level" = 0) = ("escalated_at" IS NULL)),
  ADD CONSTRAINT "alerts_repeat" CHECK ("repeat_of_alert_id" IS NULL OR "repeat_of_alert_id" <> "id");

-- Alerts are never deleted. What an alert is about is fixed; status moves forward only; severity and
-- escalation level never go down; an acknowledgement, a resolution and a closure are final.
CREATE OR REPLACE FUNCTION "assurance_guard_alert"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fixed text[] := ARRAY['id', 'company_id', 'anomaly_id', 'asset_id', 'component_id', 'kind', 'title', 'message', 'group_key', 'repeat_of_alert_id', 'created_at'];
  o text := OLD."status"::text;
  n text := NEW."status"::text;
  k text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: alert % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  FOREACH k IN ARRAY fixed LOOP
    IF (to_jsonb(OLD) -> k) IS DISTINCT FROM (to_jsonb(NEW) -> k) THEN
      RAISE EXCEPTION 'assurance: % of alert % cannot change', k, OLD."id" USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;
  IF o = 'CLOSED' AND (to_jsonb(OLD) - 'updated_at') IS DISTINCT FROM (to_jsonb(NEW) - 'updated_at') THEN
    RAISE EXCEPTION 'assurance: alert % is closed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF o <> n AND NOT ((o = 'OPEN' AND n IN ('ACKNOWLEDGED', 'RESOLVED')) OR (o = 'ACKNOWLEDGED' AND n = 'RESOLVED') OR (o = 'RESOLVED' AND n = 'CLOSED')) THEN
    RAISE EXCEPTION 'assurance: alert % cannot go from % to %', OLD."id", o, n USING ERRCODE = 'restrict_violation';
  END IF;
  IF (CASE NEW."severity" WHEN 'INFO' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END)
     < (CASE OLD."severity" WHEN 'INFO' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END) THEN
    RAISE EXCEPTION 'assurance: severity of alert % cannot be lowered', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."escalation_level" < OLD."escalation_level" THEN
    RAISE EXCEPTION 'assurance: escalation of alert % cannot be lowered', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."acknowledged_at" IS NOT NULL AND (OLD."acknowledged_at", OLD."acknowledged_by") IS DISTINCT FROM (NEW."acknowledged_at", NEW."acknowledged_by") THEN
    RAISE EXCEPTION 'assurance: the acknowledgement of alert % is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."resolution" IS NOT NULL AND (OLD."resolution", OLD."resolved_at") IS DISTINCT FROM (NEW."resolution", NEW."resolved_at") THEN
    RAISE EXCEPTION 'assurance: the resolution of alert % is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "alerts_guard" BEFORE UPDATE OR DELETE ON "alerts"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_alert"();
-- An alert is in its asset's tenant (the function checks NEW.asset_id / NEW.company_id).
CREATE TRIGGER "alerts_tenant" BEFORE INSERT ON "alerts"
  FOR EACH ROW EXECUTE FUNCTION "assurance_condition_state_tenant"();

-- ---------------------------------------------------------------- alert history, notifications, assignments, policies: append-only

CREATE OR REPLACE FUNCTION "assurance_alert_child_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "alerts" WHERE "id" = NEW."alert_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: % row for alert % is in the wrong tenant', TG_TABLE_NAME, NEW."alert_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "alert_events_append_only" BEFORE UPDATE OR DELETE ON "alert_events" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "alert_notifications_append_only" BEFORE UPDATE OR DELETE ON "alert_notifications" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "alert_assignments_append_only" BEFORE UPDATE OR DELETE ON "alert_assignments" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "alert_policies_append_only" BEFORE UPDATE OR DELETE ON "alert_policies" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "alert_events_tenant" BEFORE INSERT ON "alert_events" FOR EACH ROW EXECUTE FUNCTION "assurance_alert_child_tenant"();
CREATE TRIGGER "alert_notifications_tenant" BEFORE INSERT ON "alert_notifications" FOR EACH ROW EXECUTE FUNCTION "assurance_alert_child_tenant"();
CREATE TRIGGER "alert_assignments_tenant" BEFORE INSERT ON "alert_assignments" FOR EACH ROW EXECUTE FUNCTION "assurance_alert_child_tenant"();

ALTER TABLE "alert_events"
  ADD CONSTRAINT "alert_events_seq" CHECK ("seq" >= 1),
  ADD CONSTRAINT "alert_events_hash" CHECK ("entry_hash" ~ '^[0-9a-f]{64}$' AND ("prev_hash" IS NULL OR "prev_hash" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "alert_events_genesis" CHECK (("seq" = 1) = ("prev_hash" IS NULL));
ALTER TABLE "alert_notifications"
  ADD CONSTRAINT "alert_notifications_recipients" CHECK (COALESCE(cardinality("recipient_roles"), 0) + COALESCE(cardinality("recipient_user_ids"), 0) > 0),
  ADD CONSTRAINT "alert_notifications_suppressed" CHECK ("status"::text <> 'SUPPRESSED' OR length(btrim(COALESCE("reason", ''))) > 0);
ALTER TABLE "alert_assignments"
  ADD CONSTRAINT "alert_assignments_target" CHECK (num_nonnulls("assigned_to", "assigned_role") = 1);
ALTER TABLE "alert_policies"
  ADD CONSTRAINT "alert_policies_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "alert_policies_change_note" CHECK (length(btrim("change_note")) >= 10),
  ADD CONSTRAINT "alert_policies_document" CHECK (jsonb_typeof("document") = 'object' AND COALESCE(jsonb_typeof("document" -> 'severities'), '') = 'object');
