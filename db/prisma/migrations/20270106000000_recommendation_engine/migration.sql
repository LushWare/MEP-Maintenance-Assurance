-- Phase 4, Milestone 4: maintenance recommendation engine.
-- Recommendation outcome, source, path and approver; optional requirement; inspection requests;
-- supersession and expiry; a hash-chained history; a versioned tenant recommendation policy;
-- and the five-level maintenance priority (ROUTINE added, NORMAL renamed MEDIUM).

-- ------------------------------------------------------------------ enums

CREATE TYPE "RecommendationOutcome" AS ENUM ('CONTINUE_MONITORING', 'MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW', 'CRITICAL_ESCALATION');
CREATE TYPE "RecommendationSource" AS ENUM ('RULE', 'MANUAL', 'AI_ASSISTED');
CREATE TYPE "RecommendationPath" AS ENUM ('EQUIPMENT_MAINTENANCE', 'INSPECTION', 'INSTRUMENTATION', 'MONITORING');
CREATE TYPE "RecommendationApprover" AS ENUM ('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');

-- Same meaning, brief's name: existing NORMAL priorities become MEDIUM in place.
ALTER TYPE "Priority" RENAME VALUE 'NORMAL' TO 'MEDIUM';
ALTER TYPE "Priority" ADD VALUE 'ROUTINE' BEFORE 'LOW';
ALTER TYPE "RecommendationStatus" ADD VALUE 'INSPECTION_REQUESTED' AFTER 'PROPOSED';

-- ------------------------------------------------------------------ tables

CREATE TABLE "recommendation_policies" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "change_note" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendation_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recommendation_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "recommendation_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "actor_id" TEXT NOT NULL,
    "payload" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "prev_hash" TEXT,
    "entry_hash" TEXT NOT NULL,

    CONSTRAINT "recommendation_events_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "maintenance_recommendations" DROP CONSTRAINT "maintenance_recommendations_requirement_version_id_fkey";

ALTER TABLE "maintenance_recommendations" ADD COLUMN     "approver" "RecommendationApprover" NOT NULL DEFAULT 'MAINTENANCE_SUPERVISOR',
ADD COLUMN     "closed_at" TIMESTAMP(3),
ADD COLUMN     "closed_reason" TEXT,
ADD COLUMN     "component_id" TEXT,
ADD COLUMN     "confidence" "ConfidenceLevel",
ADD COLUMN     "knowledge_answer_id" TEXT,
ADD COLUMN     "outcome" "RecommendationOutcome",
ADD COLUMN     "parent_recommendation_id" TEXT,
ADD COLUMN     "path" "RecommendationPath",
ADD COLUMN     "policy_id" TEXT,
ADD COLUMN     "source" "RecommendationSource" NOT NULL DEFAULT 'RULE',
ADD COLUMN     "superseded_by_id" TEXT,
ADD COLUMN     "title" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "requirement_version_id" DROP NOT NULL;

-- ------------------------------------------------------------------ backfill
-- Recommendations proposed before the engine existed were all maintenance proposals for a named
-- requirement: they keep that meaning (no history is rewritten). Schedule rules planned the work,
-- event rules asked for an inspection, a CRITICAL condition was urgent, anything else planned.

UPDATE "maintenance_recommendations" SET
  "source" = CASE WHEN "trigger_kind"::text = 'MANUAL' THEN 'MANUAL'::"RecommendationSource" ELSE 'RULE'::"RecommendationSource" END,
  "outcome" = (CASE
    WHEN "trigger_kind"::text = 'EVENT_BASED' THEN 'MANUAL_INSPECTION'
    WHEN "trigger_kind"::text IN ('TIME_BASED', 'RUNTIME_BASED', 'CYCLE_BASED') THEN 'PLANNED_MAINTENANCE'
    WHEN "basis" -> 'trigger' ->> 'severity' = 'CRITICAL' THEN 'URGENT_MAINTENANCE'
    ELSE 'PLANNED_MAINTENANCE' END)::"RecommendationOutcome",
  "title" = COALESCE(NULLIF(btrim("basis" -> 'trigger' ->> 'ruleName'), ''), NULLIF(btrim(split_part("explanation", E'\n', 1)), ''), 'Maintenance recommendation'),
  "closed_at" = CASE WHEN "status"::text IN ('SUPERSEDED', 'EXPIRED') THEN COALESCE("decided_at", "proposed_at") END,
  "closed_reason" = CASE WHEN "status"::text IN ('SUPERSEDED', 'EXPIRED') THEN 'Closed before Phase 4 recommendation engine (no reason recorded)' END;
UPDATE "maintenance_recommendations" SET
  "path" = (CASE WHEN "outcome"::text = 'MANUAL_INSPECTION' THEN 'INSPECTION' ELSE 'EQUIPMENT_MAINTENANCE' END)::"RecommendationPath";

ALTER TABLE "maintenance_recommendations"
  ALTER COLUMN "outcome" SET NOT NULL,
  ALTER COLUMN "path" SET NOT NULL,
  ALTER COLUMN "title" SET NOT NULL;

-- ------------------------------------------------------------------ indexes and keys

CREATE INDEX "recommendation_events_company_id_occurred_at_idx" ON "recommendation_events"("company_id", "occurred_at");
CREATE UNIQUE INDEX "recommendation_events_recommendation_id_seq_key" ON "recommendation_events"("recommendation_id", "seq");
CREATE UNIQUE INDEX "recommendation_policies_company_id_version_key" ON "recommendation_policies"("company_id", "version");
CREATE INDEX "maintenance_recommendations_anomaly_id_idx" ON "maintenance_recommendations"("anomaly_id");
CREATE INDEX "maintenance_recommendations_company_id_outcome_status_idx" ON "maintenance_recommendations"("company_id", "outcome", "status");

-- One rule recommendation per anomaly and requirement (or per anomaly, when it names none):
-- redelivered events and re-evaluations never duplicate work.
CREATE UNIQUE INDEX "maintenance_recommendations_rule_dedupe" ON "maintenance_recommendations"("anomaly_id", COALESCE("requirement_version_id", ''))
  WHERE "source" = 'RULE' AND "anomaly_id" IS NOT NULL AND "parent_recommendation_id" IS NULL;

ALTER TABLE "maintenance_recommendations" ADD CONSTRAINT "maintenance_recommendations_requirement_version_id_fkey" FOREIGN KEY ("requirement_version_id") REFERENCES "maintenance_requirement_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "maintenance_recommendations" ADD CONSTRAINT "maintenance_recommendations_parent_recommendation_id_fkey" FOREIGN KEY ("parent_recommendation_id") REFERENCES "maintenance_recommendations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "maintenance_recommendations" ADD CONSTRAINT "maintenance_recommendations_superseded_by_id_fkey" FOREIGN KEY ("superseded_by_id") REFERENCES "maintenance_recommendations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "maintenance_recommendations" ADD CONSTRAINT "maintenance_recommendations_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "recommendation_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "recommendation_events" ADD CONSTRAINT "recommendation_events_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "maintenance_recommendations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------ recommendation integrity

ALTER TABLE "maintenance_recommendations"
  -- Maintenance work always says what the work is.
  ADD CONSTRAINT "recommendations_requirement" CHECK ("outcome"::text NOT IN ('PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE') OR "requirement_version_id" IS NOT NULL),
  -- The path agrees with the outcome; INSTRUMENTATION is never monitoring-only.
  ADD CONSTRAINT "recommendations_path" CHECK (
    (("path"::text = 'MONITORING') = ("outcome"::text = 'CONTINUE_MONITORING'))
    AND ("path"::text <> 'EQUIPMENT_MAINTENANCE' OR "outcome"::text IN ('PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'CRITICAL_ESCALATION'))
    AND ("path"::text <> 'INSPECTION' OR "outcome"::text IN ('MANUAL_INSPECTION', 'ENGINEERING_REVIEW'))
  ),
  -- Engineering review and AI-assisted content are decided by an engineer.
  ADD CONSTRAINT "recommendations_approver" CHECK (("source"::text <> 'AI_ASSISTED' AND "outcome"::text <> 'ENGINEERING_REVIEW') OR "approver"::text = 'HVAC_ENGINEER'),
  -- An AI-assisted recommendation names the cited answer it was written from, and only it does.
  ADD CONSTRAINT "recommendations_ai_answer" CHECK (("source"::text = 'AI_ASSISTED') = ("knowledge_answer_id" IS NOT NULL)),
  ADD CONSTRAINT "recommendations_title" CHECK (length(btrim("title")) > 0),
  -- Superseded and expired recommendations say when and why; nothing else is closed.
  ADD CONSTRAINT "recommendations_closed" CHECK (
    ("status"::text IN ('SUPERSEDED', 'EXPIRED')) = ("closed_at" IS NOT NULL)
    AND ("closed_at" IS NULL OR length(btrim(COALESCE("closed_reason", ''))) > 0)
    AND ("superseded_by_id" IS NULL OR "status"::text = 'SUPERSEDED')
  ),
  ADD CONSTRAINT "recommendations_not_self" CHECK (COALESCE("parent_recommendation_id", '') <> "id" AND COALESCE("superseded_by_id", '') <> "id");

-- Everything a recommendation references is in its tenant, and on its asset.
CREATE OR REPLACE FUNCTION "assurance_recommendation_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "assets" WHERE "id" = NEW."asset_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: recommendation % asset is in the wrong tenant', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."anomaly_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "anomalies" WHERE "id" = NEW."anomaly_id" AND "company_id" = NEW."company_id" AND "asset_id" = NEW."asset_id") THEN
    RAISE EXCEPTION 'assurance: recommendation % anomaly is in the wrong tenant or on another asset', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."component_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "asset_components" WHERE "id" = NEW."component_id" AND "asset_id" = NEW."asset_id") THEN
    RAISE EXCEPTION 'assurance: recommendation % component is not on its asset', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."parent_recommendation_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "maintenance_recommendations" WHERE "id" = NEW."parent_recommendation_id" AND "company_id" = NEW."company_id" AND "asset_id" = NEW."asset_id") THEN
    RAISE EXCEPTION 'assurance: recommendation % parent is in the wrong tenant or on another asset', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."superseded_by_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "maintenance_recommendations" WHERE "id" = NEW."superseded_by_id" AND "company_id" = NEW."company_id" AND "asset_id" = NEW."asset_id") THEN
    RAISE EXCEPTION 'assurance: recommendation % successor is in the wrong tenant or on another asset', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."policy_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "recommendation_policies" WHERE "id" = NEW."policy_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: recommendation % policy is in the wrong tenant', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."knowledge_answer_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "knowledge_answers" WHERE "id" = NEW."knowledge_answer_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: recommendation % knowledge answer is in the wrong tenant', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."requirement_version_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "maintenance_requirement_versions" v JOIN "maintenance_requirements" r ON r."id" = v."requirement_id"
    WHERE v."id" = NEW."requirement_version_id" AND (r."company_id" IS NULL OR r."company_id" = NEW."company_id")
  ) THEN
    RAISE EXCEPTION 'assurance: recommendation % requirement is in the wrong tenant', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "maintenance_recommendations_tenant" BEFORE INSERT OR UPDATE OF "company_id", "asset_id", "anomaly_id", "component_id", "parent_recommendation_id", "superseded_by_id", "policy_id", "knowledge_answer_id", "requirement_version_id"
  ON "maintenance_recommendations" FOR EACH ROW EXECUTE FUNCTION "assurance_recommendation_tenant"();

-- What a recommendation is stays fixed; its status only moves forward; a decision is final
-- (a requested inspection is decided once, later); a requirement can be linked once, and the
-- priority set by a person, only while undecided.
CREATE OR REPLACE FUNCTION "assurance_guard_recommendation"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  f text := OLD."status"::text;
  t text := NEW."status"::text;
  open_before boolean := f IN ('PROPOSED', 'INSPECTION_REQUESTED');
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."asset_id" IS DISTINCT FROM OLD."asset_id"
     OR NEW."anomaly_id" IS DISTINCT FROM OLD."anomaly_id" OR NEW."component_id" IS DISTINCT FROM OLD."component_id"
     OR NEW."trigger_kind" IS DISTINCT FROM OLD."trigger_kind" OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."outcome" IS DISTINCT FROM OLD."outcome" OR NEW."path" IS DISTINCT FROM OLD."path" OR NEW."approver" IS DISTINCT FROM OLD."approver"
     OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."explanation" IS DISTINCT FROM OLD."explanation" OR NEW."confidence" IS DISTINCT FROM OLD."confidence"
     OR NEW."proposed_by" IS DISTINCT FROM OLD."proposed_by" OR NEW."proposed_at" IS DISTINCT FROM OLD."proposed_at"
     OR NEW."parent_recommendation_id" IS DISTINCT FROM OLD."parent_recommendation_id" OR NEW."policy_id" IS DISTINCT FROM OLD."policy_id"
     OR NEW."knowledge_answer_id" IS DISTINCT FROM OLD."knowledge_answer_id" THEN
    RAISE EXCEPTION 'assurance: what recommendation % is cannot change', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF f <> t AND NOT (
    (f = 'PROPOSED' AND t IN ('APPROVED', 'REJECTED', 'INSPECTION_REQUESTED', 'SUPERSEDED', 'EXPIRED'))
    OR (f = 'INSPECTION_REQUESTED' AND t IN ('APPROVED', 'REJECTED', 'EXPIRED'))
    OR (f = 'APPROVED' AND t = 'WORK_ORDER_CREATED')
  ) THEN
    RAISE EXCEPTION 'assurance: recommendation % cannot go from % to %', OLD."id", f, t USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."decided_by" IS DISTINCT FROM OLD."decided_by" OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at" OR NEW."decision_comment" IS DISTINCT FROM OLD."decision_comment")
     AND NOT (open_before AND f <> t AND t IN ('APPROVED', 'REJECTED', 'INSPECTION_REQUESTED')) THEN
    RAISE EXCEPTION 'assurance: the decision on recommendation % is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."closed_at" IS DISTINCT FROM OLD."closed_at" OR NEW."closed_reason" IS DISTINCT FROM OLD."closed_reason" OR NEW."superseded_by_id" IS DISTINCT FROM OLD."superseded_by_id")
     AND NOT (f <> t AND t IN ('SUPERSEDED', 'EXPIRED')) THEN
    RAISE EXCEPTION 'assurance: recommendation % is closed only by superseding or expiring it', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."requirement_version_id" IS DISTINCT FROM OLD."requirement_version_id" AND NOT (OLD."requirement_version_id" IS NULL AND open_before) THEN
    RAISE EXCEPTION 'assurance: the requirement of recommendation % is linked once, before the decision', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."priority" IS DISTINCT FROM OLD."priority" OR NEW."due_by" IS DISTINCT FROM OLD."due_by") AND NOT open_before THEN
    RAISE EXCEPTION 'assurance: the priority of recommendation % is set before the decision', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "maintenance_recommendations_guard" BEFORE UPDATE ON "maintenance_recommendations"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_recommendation"();

CREATE OR REPLACE FUNCTION "assurance_reject_recommendation_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'assurance: recommendation % cannot be deleted', OLD."id" USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER "maintenance_recommendations_no_delete" BEFORE DELETE ON "maintenance_recommendations"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_recommendation_delete"();

-- ------------------------------------------------------------------ history and policy: append-only

CREATE OR REPLACE FUNCTION "assurance_recommendation_child_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "maintenance_recommendations" WHERE "id" = NEW."recommendation_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: % row for recommendation % is in the wrong tenant', TG_TABLE_NAME, NEW."recommendation_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "recommendation_events_append_only" BEFORE UPDATE OR DELETE ON "recommendation_events" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "recommendation_policies_append_only" BEFORE UPDATE OR DELETE ON "recommendation_policies" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "recommendation_events_tenant" BEFORE INSERT ON "recommendation_events" FOR EACH ROW EXECUTE FUNCTION "assurance_recommendation_child_tenant"();

ALTER TABLE "recommendation_events"
  ADD CONSTRAINT "recommendation_events_seq" CHECK ("seq" >= 1),
  ADD CONSTRAINT "recommendation_events_hash" CHECK ("entry_hash" ~ '^[0-9a-f]{64}$' AND ("prev_hash" IS NULL OR "prev_hash" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "recommendation_events_genesis" CHECK (("seq" = 1) = ("prev_hash" IS NULL));
ALTER TABLE "recommendation_policies"
  ADD CONSTRAINT "recommendation_policies_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "recommendation_policies_change_note" CHECK (length(btrim("change_note")) >= 10),
  ADD CONSTRAINT "recommendation_policies_document" CHECK (jsonb_typeof("document") = 'object');
