-- Phase 4, Milestone 5: FSM integration.
-- Work-order creation requests (workflow, approval, retries, frozen job content), a synchronised
-- copy of the FSM job on fsm_work_order_links, a hash-chained work-order history and versioned
-- tenant FSM integration settings. The FSM stays the system of record for the job itself.

-- CreateEnum
CREATE TYPE "WorkOrderWorkflow" AS ENUM ('AUTOMATIC', 'APPROVAL', 'MANUAL');

-- CreateEnum
CREATE TYPE "WorkOrderRequestStatus" AS ENUM ('PENDING_APPROVAL', 'QUEUED', 'CREATED', 'LINKED', 'FAILED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FsmLinkKind" AS ENUM ('CREATED', 'LINKED_EXISTING');

-- CreateEnum
CREATE TYPE "WorkOrderFollowUp" AS ENUM ('NEW_WORK_ORDER', 'NO_FURTHER_WORK');

-- AlterTable
ALTER TABLE "fsm_work_order_links" ADD COLUMN     "anomaly_id" TEXT,
ADD COLUMN     "assigned_to_id" TEXT,
ADD COLUMN     "assigned_to_name" TEXT,
ADD COLUMN     "closed_at" TIMESTAMP(3),
ADD COLUMN     "crew_user_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "follow_up_at" TIMESTAMP(3),
ADD COLUMN     "follow_up_by" TEXT,
ADD COLUMN     "follow_up_comment" TEXT,
ADD COLUMN     "follow_up_decision" "WorkOrderFollowUp",
ADD COLUMN     "follow_up_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "fsm_completed_at" TIMESTAMP(3),
ADD COLUMN     "fsm_priority" TEXT,
ADD COLUMN     "kind" "FsmLinkKind" NOT NULL DEFAULT 'CREATED',
ADD COLUMN     "last_sync_error" TEXT,
ADD COLUMN     "next_sync_at" TIMESTAMP(3),
ADD COLUMN     "recommendation_id" TEXT,
ADD COLUMN     "request_id" TEXT,
ADD COLUMN     "scheduled_end" TIMESTAMP(3),
ADD COLUMN     "scheduled_start" TIMESTAMP(3),
ADD COLUMN     "sync_failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "work_order_requests" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "recommendation_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "anomaly_id" TEXT,
    "workflow" "WorkOrderWorkflow" NOT NULL,
    "status" "WorkOrderRequestStatus" NOT NULL,
    "settings_id" TEXT,
    "requested_by" TEXT NOT NULL,
    "requested_at" TIMESTAMP(3) NOT NULL,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_comment" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3),
    "last_error" TEXT,
    "assurance_record_id" TEXT,
    "covered_by_link_id" TEXT,
    "cover_reason" TEXT,
    "content" JSONB,
    "content_sha256" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_order_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "link_id" TEXT,
    "seq" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "actor_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "payload" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "prev_hash" TEXT,
    "entry_hash" TEXT NOT NULL,

    CONSTRAINT "work_order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fsm_integration_settings" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "change_note" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fsm_integration_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "work_order_requests_idempotency_key_key" ON "work_order_requests"("idempotency_key");

-- CreateIndex
CREATE INDEX "work_order_requests_company_id_status_idx" ON "work_order_requests"("company_id", "status");

-- CreateIndex
CREATE INDEX "work_order_requests_recommendation_id_idx" ON "work_order_requests"("recommendation_id");

-- CreateIndex
CREATE INDEX "work_order_requests_status_next_attempt_at_idx" ON "work_order_requests"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "work_order_events_company_id_occurred_at_idx" ON "work_order_events"("company_id", "occurred_at");

-- CreateIndex
CREATE INDEX "work_order_events_link_id_idx" ON "work_order_events"("link_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_events_request_id_seq_key" ON "work_order_events"("request_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "fsm_integration_settings_company_id_version_key" ON "fsm_integration_settings"("company_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "fsm_work_order_links_request_id_key" ON "fsm_work_order_links"("request_id");

-- CreateIndex
CREATE INDEX "fsm_work_order_links_company_id_closed_at_idx" ON "fsm_work_order_links"("company_id", "closed_at");

-- CreateIndex
CREATE INDEX "fsm_work_order_links_anomaly_id_idx" ON "fsm_work_order_links"("anomaly_id");

-- CreateIndex
CREATE INDEX "fsm_work_order_links_recommendation_id_idx" ON "fsm_work_order_links"("recommendation_id");

-- AddForeignKey
ALTER TABLE "fsm_work_order_links" ADD CONSTRAINT "fsm_work_order_links_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "maintenance_recommendations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fsm_work_order_links" ADD CONSTRAINT "fsm_work_order_links_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "work_order_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_requests" ADD CONSTRAINT "work_order_requests_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "maintenance_recommendations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_requests" ADD CONSTRAINT "work_order_requests_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_requests" ADD CONSTRAINT "work_order_requests_settings_id_fkey" FOREIGN KEY ("settings_id") REFERENCES "fsm_integration_settings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_requests" ADD CONSTRAINT "work_order_requests_covered_by_link_id_fkey" FOREIGN KEY ("covered_by_link_id") REFERENCES "fsm_work_order_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "work_order_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ================================================================== hand-written integrity rules

-- One creation on its way per recommendation at a time (a retry reuses the same request).
CREATE UNIQUE INDEX "work_order_requests_one_in_flight" ON "work_order_requests"("recommendation_id")
  WHERE "status" IN ('PENDING_APPROVAL', 'QUEUED', 'FAILED');

ALTER TABLE "work_order_requests"
  ADD CONSTRAINT "work_order_requests_attempts" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "work_order_requests_content" CHECK (("content" IS NULL) = ("content_sha256" IS NULL) AND ("content_sha256" IS NULL OR "content_sha256" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "work_order_requests_linked" CHECK (("status" = 'LINKED') = ("covered_by_link_id" IS NOT NULL)),
  ADD CONSTRAINT "work_order_requests_rejected" CHECK ("status" <> 'REJECTED' OR ("decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND length(btrim(COALESCE("decision_comment", ''))) >= 10)),
  -- Four eyes: whoever asked for an approval-based creation cannot approve it.
  ADD CONSTRAINT "work_order_requests_four_eyes" CHECK ("decided_by" IS NULL OR "decided_by" <> "requested_by"),
  ADD CONSTRAINT "work_order_requests_approval" CHECK ("workflow" = 'APPROVAL' OR "decided_by" IS NULL),
  ADD CONSTRAINT "work_order_requests_created" CHECK ("status" <> 'CREATED' OR ("assurance_record_id" IS NOT NULL AND "content" IS NOT NULL));

-- Everything a request references is in its tenant, and matches its recommendation.
CREATE OR REPLACE FUNCTION "assurance_work_order_request_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "maintenance_recommendations" r
    WHERE r."id" = NEW."recommendation_id" AND r."company_id" = NEW."company_id" AND r."asset_id" = NEW."asset_id"
      AND r."anomaly_id" IS NOT DISTINCT FROM NEW."anomaly_id"
  ) THEN
    RAISE EXCEPTION 'assurance: work-order request % does not match its recommendation (tenant, asset or anomaly)', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."assurance_record_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "assurance_records" WHERE "id" = NEW."assurance_record_id" AND "company_id" = NEW."company_id" AND "recommendation_id" = NEW."recommendation_id"
  ) THEN
    RAISE EXCEPTION 'assurance: work-order request % record is not one of its recommendation', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."settings_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "fsm_integration_settings" WHERE "id" = NEW."settings_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: work-order request % settings are in the wrong tenant', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."covered_by_link_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "fsm_work_order_links" WHERE "id" = NEW."covered_by_link_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: work-order request % covering work order is in the wrong tenant', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "work_order_requests_tenant" BEFORE INSERT OR UPDATE OF "company_id", "recommendation_id", "asset_id", "anomaly_id", "assurance_record_id", "settings_id", "covered_by_link_id"
  ON "work_order_requests" FOR EACH ROW EXECUTE FUNCTION "assurance_work_order_request_tenant"();

-- What a request is for stays fixed; its status follows the request state machine
-- (assurance-core requestTransitionAllowed); the creation decision, the record, the frozen
-- content and the covering work order are each set once; attempts only count up.
CREATE OR REPLACE FUNCTION "assurance_guard_work_order_request"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  f text := OLD."status"::text;
  t text := NEW."status"::text;
BEGIN
  IF NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."recommendation_id" IS DISTINCT FROM OLD."recommendation_id"
     OR NEW."asset_id" IS DISTINCT FROM OLD."asset_id" OR NEW."anomaly_id" IS DISTINCT FROM OLD."anomaly_id"
     OR NEW."workflow" IS DISTINCT FROM OLD."workflow" OR NEW."settings_id" IS DISTINCT FROM OLD."settings_id"
     OR NEW."requested_by" IS DISTINCT FROM OLD."requested_by" OR NEW."requested_at" IS DISTINCT FROM OLD."requested_at"
     OR NEW."idempotency_key" IS DISTINCT FROM OLD."idempotency_key" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'assurance: work-order request % identity is fixed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF f <> t AND NOT (
    (f = 'PENDING_APPROVAL' AND t IN ('QUEUED', 'REJECTED', 'CANCELLED'))
    OR (f = 'QUEUED' AND t IN ('CREATED', 'LINKED', 'FAILED', 'CANCELLED'))
    OR (f = 'FAILED' AND t IN ('QUEUED', 'CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'assurance: work-order request % cannot go from % to %', OLD."id", f, t USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."decided_by" IS DISTINCT FROM OLD."decided_by" OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at" OR NEW."decision_comment" IS DISTINCT FROM OLD."decision_comment")
     AND NOT (OLD."decided_by" IS NULL AND f = 'PENDING_APPROVAL' AND t IN ('QUEUED', 'REJECTED')) THEN
    RAISE EXCEPTION 'assurance: work-order request % creation decision is final', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."assurance_record_id" IS NOT NULL AND NEW."assurance_record_id" IS DISTINCT FROM OLD."assurance_record_id" THEN
    RAISE EXCEPTION 'assurance: work-order request % record is fixed once issued', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."content_sha256" IS NOT NULL AND (NEW."content_sha256" IS DISTINCT FROM OLD."content_sha256" OR NEW."content"::text IS DISTINCT FROM OLD."content"::text) THEN
    RAISE EXCEPTION 'assurance: work-order request % job content is frozen', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."covered_by_link_id" IS DISTINCT FROM OLD."covered_by_link_id" AND NOT (OLD."covered_by_link_id" IS NULL AND t = 'LINKED') THEN
    RAISE EXCEPTION 'assurance: work-order request % covering work order is set once, when linked', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."attempts" < OLD."attempts" THEN
    RAISE EXCEPTION 'assurance: work-order request % attempts cannot decrease', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "work_order_requests_guard" BEFORE UPDATE ON "work_order_requests"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_work_order_request"();

CREATE OR REPLACE FUNCTION "assurance_reject_work_order_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'assurance: % % cannot be deleted', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER "work_order_requests_no_delete" BEFORE DELETE ON "work_order_requests"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_work_order_delete"();

-- ------------------------------------------------------------------ links: the synchronised FSM job

ALTER TABLE "fsm_work_order_links"
  ADD CONSTRAINT "fsm_work_order_links_sync_failures" CHECK ("sync_failures" >= 0),
  ADD CONSTRAINT "fsm_work_order_links_follow_up" CHECK (
    "follow_up_decision" IS NULL
    OR ("follow_up_by" IS NOT NULL AND "follow_up_at" IS NOT NULL AND length(btrim(COALESCE("follow_up_comment", ''))) >= 10)
  ),
  ADD CONSTRAINT "fsm_work_order_links_follow_up_closes" CHECK ("follow_up_decision" IS NULL OR "closed_at" IS NOT NULL),
  ADD CONSTRAINT "fsm_work_order_links_status" CHECK ("fsm_status" IS NULL OR "fsm_status" IN ('PENDING', 'SCHEDULED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED', 'INVOICED', 'PAID', 'CANCELLED', 'ON_HOLD'));

CREATE OR REPLACE FUNCTION "assurance_work_order_link_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "assurance_records" WHERE "id" = NEW."assurance_record_id" AND "company_id" = NEW."company_id"
      AND (NEW."recommendation_id" IS NULL OR "recommendation_id" IS NOT DISTINCT FROM NEW."recommendation_id")
  ) THEN
    RAISE EXCEPTION 'assurance: work-order link % record is in the wrong tenant or of another recommendation', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."recommendation_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "maintenance_recommendations" WHERE "id" = NEW."recommendation_id" AND "company_id" = NEW."company_id" AND "anomaly_id" IS NOT DISTINCT FROM NEW."anomaly_id"
  ) THEN
    RAISE EXCEPTION 'assurance: work-order link % recommendation is in the wrong tenant or of another anomaly', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."request_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "work_order_requests" WHERE "id" = NEW."request_id" AND "company_id" = NEW."company_id" AND "recommendation_id" IS NOT DISTINCT FROM NEW."recommendation_id"
  ) THEN
    RAISE EXCEPTION 'assurance: work-order link % request is in the wrong tenant or of another recommendation', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "fsm_work_order_links_tenant" BEFORE INSERT OR UPDATE OF "company_id", "assurance_record_id", "recommendation_id", "anomaly_id", "request_id"
  ON "fsm_work_order_links" FOR EACH ROW EXECUTE FUNCTION "assurance_work_order_link_tenant"();

-- Which job, for what, stays fixed. The follow-up decision is taken once, only when the FSM
-- cancelled (or lost) the job; a closed link is never reopened.
CREATE OR REPLACE FUNCTION "assurance_guard_work_order_link"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."company_id" IS DISTINCT FROM OLD."company_id" OR NEW."assurance_record_id" IS DISTINCT FROM OLD."assurance_record_id"
     OR NEW."fsm" IS DISTINCT FROM OLD."fsm" OR NEW."fsm_job_id" IS DISTINCT FROM OLD."fsm_job_id"
     OR NEW."idempotency_key" IS DISTINCT FROM OLD."idempotency_key" OR NEW."recommendation_id" IS DISTINCT FROM OLD."recommendation_id"
     OR NEW."anomaly_id" IS DISTINCT FROM OLD."anomaly_id" OR NEW."request_id" IS DISTINCT FROM OLD."request_id"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'assurance: work-order link % identity is fixed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."closed_at" IS NOT NULL AND (NEW."closed_at" IS DISTINCT FROM OLD."closed_at" OR NEW."follow_up_required" IS DISTINCT FROM OLD."follow_up_required") THEN
    RAISE EXCEPTION 'assurance: work-order link % is closed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."follow_up_decision" IS DISTINCT FROM OLD."follow_up_decision" OR NEW."follow_up_by" IS DISTINCT FROM OLD."follow_up_by"
      OR NEW."follow_up_at" IS DISTINCT FROM OLD."follow_up_at" OR NEW."follow_up_comment" IS DISTINCT FROM OLD."follow_up_comment")
     AND NOT (OLD."follow_up_decision" IS NULL AND OLD."follow_up_required") THEN
    RAISE EXCEPTION 'assurance: work-order link % follow-up is decided once, after the FSM cancelled the job', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "fsm_work_order_links_guard" BEFORE UPDATE ON "fsm_work_order_links"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_work_order_link"();
CREATE TRIGGER "fsm_work_order_links_no_delete" BEFORE DELETE ON "fsm_work_order_links"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_work_order_delete"();

-- ------------------------------------------------------------------ history and settings: append-only

CREATE OR REPLACE FUNCTION "assurance_work_order_event_tenant"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "work_order_requests" WHERE "id" = NEW."request_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: work-order event for request % is in the wrong tenant', NEW."request_id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."link_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "fsm_work_order_links" WHERE "id" = NEW."link_id" AND "company_id" = NEW."company_id") THEN
    RAISE EXCEPTION 'assurance: work-order event for link % is in the wrong tenant', NEW."link_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "work_order_events_tenant" BEFORE INSERT ON "work_order_events" FOR EACH ROW EXECUTE FUNCTION "assurance_work_order_event_tenant"();
CREATE TRIGGER "work_order_events_append_only" BEFORE UPDATE OR DELETE ON "work_order_events" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "fsm_integration_settings_append_only" BEFORE UPDATE OR DELETE ON "fsm_integration_settings" FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();

ALTER TABLE "work_order_events"
  ADD CONSTRAINT "work_order_events_seq" CHECK ("seq" >= 1),
  ADD CONSTRAINT "work_order_events_hash" CHECK ("entry_hash" ~ '^[0-9a-f]{64}$' AND ("prev_hash" IS NULL OR "prev_hash" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "work_order_events_genesis" CHECK (("seq" = 1) = ("prev_hash" IS NULL)),
  ADD CONSTRAINT "work_order_events_source" CHECK ("source" IN ('CREATE', 'POLL', 'PUSH', 'USER', 'SYSTEM'));
ALTER TABLE "fsm_integration_settings"
  ADD CONSTRAINT "fsm_integration_settings_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "fsm_integration_settings_change_note" CHECK (length(btrim("change_note")) >= 10),
  ADD CONSTRAINT "fsm_integration_settings_document" CHECK (jsonb_typeof("document") = 'object');
