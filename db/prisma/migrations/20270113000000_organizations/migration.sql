-- Organisations (ADR-101): a client organisation groups the facilities (branches) of one
-- infrastructure, and the portal shows one organisation at a time. Limits: at most 3 facilities
-- per organisation and at most 6 equipment units (not decommissioned) per facility. The asset
-- service checks both with a clear message; the triggers below keep them true for every writer.
--
-- Existing facilities are put in one "Unassigned sites" organisation per tenant, so the column can
-- be NOT NULL. Rows that exist before this migration are not counted against the limits (the
-- triggers fire on new inserts and moves only); move them into real organisations from the portal.

-- CreateTable
CREATE TABLE "organizations" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sector" TEXT,
    "description" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_company_id_code_key" ON "organizations"("company_id", "code");

-- AlterTable
ALTER TABLE "facilities" ADD COLUMN "organization_id" TEXT;

-- Backfill: one "Unassigned sites" organisation per tenant that already has facilities.
INSERT INTO "organizations" ("id", "company_id", "code", "name", "description", "updated_at")
SELECT gen_random_uuid()::text, "company_id", 'UNASSIGNED', 'Unassigned sites',
       'Created by migration 20270113000000_organizations for sites that existed before organisations.', CURRENT_TIMESTAMP
FROM "facilities" GROUP BY "company_id";

UPDATE "facilities" f SET "organization_id" = o."id"
FROM "organizations" o WHERE o."company_id" = f."company_id" AND o."code" = 'UNASSIGNED';

ALTER TABLE "facilities" ALTER COLUMN "organization_id" SET NOT NULL;

-- CreateIndex
CREATE INDEX "facilities_organization_id_idx" ON "facilities"("organization_id");

-- AddForeignKey
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------ limits

-- A facility joins an organisation of its own tenant that has fewer than 3 facilities. The
-- organisation row is locked so two concurrent inserts cannot both take the last place.
CREATE OR REPLACE FUNCTION "assurance_facility_organization_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  org_company TEXT;
  n INT;
BEGIN
  -- NULL is left to the NOT NULL constraint; an unchanged organisation needs no check.
  IF NEW."organization_id" IS NULL OR (TG_OP = 'UPDATE' AND NEW."organization_id" IS NOT DISTINCT FROM OLD."organization_id") THEN
    RETURN NEW;
  END IF;
  SELECT "company_id" INTO org_company FROM "organizations" WHERE "id" = NEW."organization_id" FOR UPDATE;
  IF org_company IS DISTINCT FROM NEW."company_id" THEN
    RAISE EXCEPTION 'assurance: facility % and organization % belong to different tenants', NEW."id", NEW."organization_id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO n FROM "facilities" WHERE "organization_id" = NEW."organization_id" AND "id" <> NEW."id";
  IF n >= 3 THEN
    RAISE EXCEPTION 'assurance: organization % already has the maximum of 3 facilities', NEW."organization_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "facilities_organization_limit" BEFORE INSERT OR UPDATE OF "organization_id" ON "facilities"
  FOR EACH ROW EXECUTE FUNCTION "assurance_facility_organization_limit"();

-- A facility holds at most 6 equipment units that are not decommissioned. Checked when a unit is
-- added, moved to another facility, or brought back from DECOMMISSIONED.
CREATE OR REPLACE FUNCTION "assurance_asset_facility_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  n INT;
BEGIN
  IF NEW."status" = 'DECOMMISSIONED' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."facility_id" IS NOT DISTINCT FROM OLD."facility_id" AND OLD."status" <> 'DECOMMISSIONED' THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM "facilities" WHERE "id" = NEW."facility_id" FOR UPDATE;
  SELECT count(*) INTO n FROM "assets"
   WHERE "facility_id" = NEW."facility_id" AND "id" <> NEW."id" AND "status" <> 'DECOMMISSIONED';
  IF n >= 6 THEN
    RAISE EXCEPTION 'assurance: facility % already has the maximum of 6 equipment units', NEW."facility_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "assets_facility_limit" BEFORE INSERT OR UPDATE OF "facility_id", "status" ON "assets"
  FOR EACH ROW EXECUTE FUNCTION "assurance_asset_facility_limit"();
