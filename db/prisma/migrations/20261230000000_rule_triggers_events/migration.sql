-- Phase 3 Milestone 2: event- and cycle-based rule triggers, recorded asset events, and the
-- basis of a maintenance recommendation (docs/maintenance-assurance/23-rules-and-requirements.md).
-- Generated with `prisma migrate diff` from the previous schema, plus the hand-written
-- integrity section at the end.

-- CreateEnum
CREATE TYPE "AssetEventType" AS ENUM ('EQUIPMENT_FAULT', 'ABNORMAL_SHUTDOWN', 'COMPONENT_REPLACED', 'COMMISSIONED', 'RECOMMISSIONED', 'MAJOR_REPAIR');

-- CreateEnum
CREATE TYPE "AssetEventSource" AS ENUM ('MANUAL', 'TELEMETRY', 'SYSTEM');

-- AlterEnum


ALTER TYPE "TriggerKind" ADD VALUE 'CYCLE_BASED';
ALTER TYPE "TriggerKind" ADD VALUE 'EVENT_BASED';

-- AlterTable
ALTER TABLE "maintenance_recommendations" ADD COLUMN     "basis" JSONB,
ADD COLUMN     "basis_sha256" TEXT;

-- CreateTable
CREATE TABLE "asset_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "component_id" TEXT,
    "component_type" TEXT,
    "event_type" "AssetEventType" NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "source" "AssetEventSource" NOT NULL DEFAULT 'MANUAL',
    "description" TEXT,
    "external_ref" TEXT,
    "recorded_by" TEXT NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMP(3),
    "voided_by" TEXT,
    "void_reason" TEXT,

    CONSTRAINT "asset_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_events_asset_id_occurred_at_idx" ON "asset_events"("asset_id", "occurred_at");

-- CreateIndex
CREATE INDEX "asset_events_company_id_occurred_at_idx" ON "asset_events"("company_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "asset_events" ADD CONSTRAINT "asset_events_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_events" ADD CONSTRAINT "asset_events_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "asset_components"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ------------------------------------------------------------------ hand-written integrity

ALTER TABLE "asset_events"
  ADD CONSTRAINT "asset_events_void_complete" CHECK (
    ("voided_at" IS NULL AND "voided_by" IS NULL AND "void_reason" IS NULL)
    OR ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL AND length(btrim("void_reason")) > 0)
  ),
  ADD CONSTRAINT "asset_events_not_future" CHECK ("occurred_at" <= "recorded_at" + interval '1 hour');

-- Asset events are append-only. The only change allowed is voiding a record once (who, when,
-- why); a voided record stays, so what a rule saw at the time can be reconstructed.
CREATE OR REPLACE FUNCTION "assurance_guard_asset_event"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: asset event % cannot be deleted; void it instead', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."voided_at" IS NOT NULL THEN
    RAISE EXCEPTION 'assurance: asset event % is already voided', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(OLD) - ARRAY['voided_at', 'voided_by', 'void_reason']) IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['voided_at', 'voided_by', 'void_reason']) THEN
    RAISE EXCEPTION 'assurance: asset event % is immutable; void it and record a new one', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "asset_events_guard" BEFORE UPDATE OR DELETE ON "asset_events"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_asset_event"();

-- A recommendation's basis is written with its hash, once.
ALTER TABLE "maintenance_recommendations"
  ADD CONSTRAINT "recommendations_basis_hash" CHECK (
    ("basis" IS NULL AND "basis_sha256" IS NULL)
    OR ("basis" IS NOT NULL AND "basis_sha256" IS NOT NULL AND "basis_sha256" ~ '^[0-9a-f]{64}$')
  );

CREATE OR REPLACE FUNCTION "assurance_guard_recommendation_basis"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."basis_sha256" IS NOT NULL AND (NEW."basis" IS DISTINCT FROM OLD."basis" OR NEW."basis_sha256" IS DISTINCT FROM OLD."basis_sha256") THEN
    RAISE EXCEPTION 'assurance: basis of recommendation % cannot change', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "maintenance_recommendations_basis_guard" BEFORE UPDATE ON "maintenance_recommendations"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_recommendation_basis"();
