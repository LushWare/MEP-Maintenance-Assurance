-- AlterTable
ALTER TABLE "maintenance_procedure_versions" ADD COLUMN     "approved_at" TIMESTAMP(3),
ADD COLUMN     "approved_by" TEXT,
ADD COLUMN     "based_on_version_id" TEXT,
ADD COLUMN     "change_note" TEXT,
ADD COLUMN     "contributors" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "submitted_at" TIMESTAMP(3),
ADD COLUMN     "submitted_by" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3),
ADD COLUMN     "updated_by" TEXT;

-- AddForeignKey
ALTER TABLE "maintenance_procedure_versions" ADD CONSTRAINT "maintenance_procedure_versions_based_on_version_id_fkey" FOREIGN KEY ("based_on_version_id") REFERENCES "maintenance_procedure_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ------------------------------------------------------------------ hand-written (doc 24 §2)

-- An approved procedure version records who approved it and when.
ALTER TABLE "maintenance_procedure_versions"
  ADD CONSTRAINT "procedure_versions_approval_complete"
  CHECK ("status" <> 'APPROVED' OR ("approved_by" IS NOT NULL AND "approved_at" IS NOT NULL));

-- Four eyes: the approver did not create, edit or submit this version.
ALTER TABLE "maintenance_procedure_versions"
  ADD CONSTRAINT "procedure_versions_approver_independent"
  CHECK (
    "approved_by" IS NULL OR (
      "approved_by" IS DISTINCT FROM "created_by"
      AND "approved_by" IS DISTINCT FROM "submitted_by"
      AND NOT ("approved_by" = ANY (COALESCE("contributors", ARRAY[]::TEXT[])))
    )
  );

-- At most one APPROVED (published) version per procedure; the previous one is SUPERSEDED.
CREATE UNIQUE INDEX "maintenance_procedure_versions_one_approved"
  ON "maintenance_procedure_versions" ("procedure_id") WHERE "status" = 'APPROVED';

-- A tenant version under review is frozen (the reviewer approves exactly what was submitted),
-- and a version becomes APPROVED only from review. Approved content is guarded by
-- assurance_guard_approved_version (migration 2).
CREATE OR REPLACE FUNCTION "assurance_guard_procedure_review"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  tenant boolean;
BEGIN
  IF NEW."status" = 'APPROVED' AND OLD."status" <> 'APPROVED' AND OLD."status" <> 'IN_REVIEW' THEN
    RAISE EXCEPTION 'assurance: procedure version % can be approved only from IN_REVIEW (is %)', OLD."id", OLD."status" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'IN_REVIEW'
     AND (NEW."document" IS DISTINCT FROM OLD."document" OR NEW."document_sha256" IS DISTINCT FROM OLD."document_sha256") THEN
    SELECT p."company_id" IS NOT NULL INTO tenant FROM "maintenance_procedures" p WHERE p."id" = OLD."procedure_id";
    IF tenant THEN
      RAISE EXCEPTION 'assurance: procedure version % is under review; withdraw it to edit', OLD."id" USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "maintenance_procedure_versions_review_guard" BEFORE UPDATE ON "maintenance_procedure_versions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_procedure_review"();
