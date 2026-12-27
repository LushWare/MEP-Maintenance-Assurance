-- Hand-written. Integrity rules Prisma cannot express: partial unique indexes, CHECK
-- constraints, append-only and immutability triggers. Everything stays inside the
-- `assurance` schema (search_path from ?schema=assurance). Additive only: no DROP, no
-- change to any other service's schema.

-- ------------------------------------------------------------------ partial uniques

-- One open anomaly per (asset, rule): re-detection updates the open row instead of duplicating it.
CREATE UNIQUE INDEX "anomalies_open_dedupe_key"
  ON "anomalies" ("dedupe_key") WHERE "status" IN ('ACTIVE', 'ACKNOWLEDGED');

-- A data point feeds at most one parameter at a time; a parameter has at most one open mapping.
CREATE UNIQUE INDEX "sensor_mappings_open_data_point" ON "sensor_mappings" ("data_point_id") WHERE "valid_to" IS NULL;
CREATE UNIQUE INDEX "sensor_mappings_open_parameter" ON "sensor_mappings" ("parameter_id") WHERE "valid_to" IS NULL;

-- NULL operating_mode = general limit set; Postgres treats NULLs as distinct in the composite unique.
CREATE UNIQUE INDEX "parameter_limit_sets_general_version"
  ON "parameter_limit_sets" ("parameter_id", "version") WHERE "operating_mode" IS NULL;

-- Platform catalogue rows (company_id NULL) must still be unique by key.
CREATE UNIQUE INDEX "engineering_rules_platform_key" ON "engineering_rules" ("rule_key") WHERE "company_id" IS NULL;
CREATE UNIQUE INDEX "maintenance_procedures_platform_key" ON "maintenance_procedures" ("procedure_key") WHERE "company_id" IS NULL;
CREATE UNIQUE INDEX "maintenance_requirements_platform_key" ON "maintenance_requirements" ("requirement_key") WHERE "company_id" IS NULL;
CREATE UNIQUE INDEX "equipment_templates_platform_key" ON "equipment_templates" ("template_key") WHERE "company_id" IS NULL;
CREATE UNIQUE INDEX "engineering_references_platform_key" ON "engineering_references" ("reference_key") WHERE "company_id" IS NULL;

-- One active role grant per (user, role, facility scope).
CREATE UNIQUE INDEX "user_assurance_roles_active"
  ON "user_assurance_roles" ("company_id", "user_id", "role", COALESCE("facility_id", '')) WHERE "revoked_at" IS NULL;

-- ------------------------------------------------------------------ CHECK constraints

ALTER TABLE "parameter_limit_sets"
  ADD CONSTRAINT "limit_sets_expected_order" CHECK ("expected_min" IS NULL OR "expected_max" IS NULL OR "expected_min" <= "expected_max"),
  ADD CONSTRAINT "limit_sets_warning_order"  CHECK ("warning_low"  IS NULL OR "warning_high"  IS NULL OR "warning_low"  <= "warning_high"),
  ADD CONSTRAINT "limit_sets_critical_order" CHECK ("critical_low" IS NULL OR "critical_high" IS NULL OR "critical_low" <= "critical_high"),
  ADD CONSTRAINT "limit_sets_low_band"  CHECK ("critical_low"  IS NULL OR "warning_low"  IS NULL OR "critical_low" <= "warning_low"),
  ADD CONSTRAINT "limit_sets_high_band" CHECK ("critical_high" IS NULL OR "warning_high" IS NULL OR "warning_high" <= "critical_high"),
  ADD CONSTRAINT "limit_sets_validity"  CHECK ("valid_to" IS NULL OR "valid_from" IS NULL OR "valid_to" > "valid_from"),
  ADD CONSTRAINT "limit_sets_approved_traceable" CHECK (
    "status" <> 'APPROVED' OR ("approval_id" IS NOT NULL AND cardinality("source_reference_ids") > 0 AND length(trim("rationale")) > 0)
  );

ALTER TABLE "asset_settings"
  ADD CONSTRAINT "asset_settings_approved_traceable" CHECK (
    "status" <> 'APPROVED' OR ("approval_id" IS NOT NULL AND "value_number" IS NOT NULL AND cardinality("source_reference_ids") > 0)
  );

ALTER TABLE "environmental_requirements"
  ADD CONSTRAINT "env_req_order" CHECK ("min_value" IS NULL OR "max_value" IS NULL OR "min_value" <= "max_value"),
  ADD CONSTRAINT "env_req_approved_traceable" CHECK ("status" <> 'APPROVED' OR ("approval_id" IS NOT NULL AND cardinality("source_reference_ids") > 0));

ALTER TABLE "engineering_rule_versions"
  ADD CONSTRAINT "rule_versions_approved" CHECK ("status" <> 'APPROVED' OR ("approval_id" IS NOT NULL AND "effective_from" IS NOT NULL));
ALTER TABLE "maintenance_procedure_versions"
  ADD CONSTRAINT "procedure_versions_approved" CHECK ("status" <> 'APPROVED' OR "approval_id" IS NOT NULL);
ALTER TABLE "maintenance_requirement_versions"
  ADD CONSTRAINT "requirement_versions_approved" CHECK ("status" <> 'APPROVED' OR "approval_id" IS NOT NULL);
ALTER TABLE "equipment_template_versions"
  ADD CONSTRAINT "template_versions_approved" CHECK ("status" <> 'APPROVED' OR "approval_id" IS NOT NULL);
ALTER TABLE "sensor_configurations"
  ADD CONSTRAINT "sensor_configurations_approved" CHECK ("status" <> 'APPROVED' OR "approval_id" IS NOT NULL);

ALTER TABLE "asset_specifications"
  ADD CONSTRAINT "asset_specifications_one_value" CHECK (num_nonnulls("value_number", "value_text", "value_bool") <= 1),
  ADD CONSTRAINT "asset_specifications_verified" CHECK (NOT "verified" OR ("verified_by" IS NOT NULL AND "verified_at" IS NOT NULL AND "source_reference_id" IS NOT NULL));

-- Segregation of duties: nobody approves their own work.
ALTER TABLE "approvals"
  ADD CONSTRAINT "approvals_not_self" CHECK ("decided_by" <> "authored_by");

ALTER TABLE "sensor_mappings"
  ADD CONSTRAINT "sensor_mappings_validity" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");

ALTER TABLE "assurance_records"
  ADD CONSTRAINT "assurance_records_number_format" CHECK ("record_number" ~ '^MAR-[0-9]{4}-[0-9]{5,}$'),
  ADD CONSTRAINT "assurance_records_sealed_complete" CHECK (
    "sealed_at" IS NULL OR ("final_snapshot" IS NOT NULL AND "snapshot_sha256" ~ '^[a-f0-9]{64}$' AND "sealed_by" IS NOT NULL)
  ),
  ADD CONSTRAINT "assurance_records_sealable_status" CHECK (
    "sealed_at" IS NULL OR "assurance_status" IN ('ASSURED', 'PARTIALLY_ASSURED', 'NOT_ASSURED', 'CANCELLED')
  );

ALTER TABLE "evidence_items"
  ADD CONSTRAINT "evidence_items_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "evidence_items_owner" CHECK ("assurance_record_id" IS NOT NULL OR "inspection_id" IS NOT NULL);

ALTER TABLE "inspection_measurements"
  ADD CONSTRAINT "inspection_measurements_uncertainty" CHECK ("uncertainty" IS NULL OR "uncertainty" >= 0),
  ADD CONSTRAINT "inspection_measurements_window" CHECK (
    "method" <> 'TELEMETRY_WINDOW' OR ("telemetry_window_start" IS NOT NULL AND "telemetry_window_end" > "telemetry_window_start" AND "sample_count" > 0)
  );

ALTER TABLE "criticality_assessments"
  ADD CONSTRAINT "criticality_assessments_subject" CHECK (num_nonnulls("asset_id", "area_id") = 1);

ALTER TABLE "data_points"
  ADD CONSTRAINT "data_points_range" CHECK ("measurement_range_min" IS NULL OR "measurement_range_max" IS NULL OR "measurement_range_min" < "measurement_range_max"),
  ADD CONSTRAINT "data_points_stale_after" CHECK ("stale_after_seconds" > 0);

ALTER TABLE "maintenance_recommendations"
  ADD CONSTRAINT "recommendations_decision" CHECK ("status" = 'PROPOSED' OR "status" = 'EXPIRED' OR "status" = 'SUPERSEDED' OR ("decided_by" IS NOT NULL AND "decided_at" IS NOT NULL));

-- ------------------------------------------------------------------ append-only tables

CREATE OR REPLACE FUNCTION "assurance_reject_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'assurance: % on %.% is not allowed (append-only)', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "assurance_record_events_append_only" BEFORE UPDATE OR DELETE ON "assurance_record_events"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "configuration_changes_append_only" BEFORE UPDATE OR DELETE ON "configuration_changes"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "approvals_append_only" BEFORE UPDATE OR DELETE ON "approvals"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "verification_evaluations_append_only" BEFORE UPDATE OR DELETE ON "verification_evaluations"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "inspection_responses_append_only" BEFORE UPDATE OR DELETE ON "inspection_responses"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "inspection_measurements_append_only" BEFORE UPDATE OR DELETE ON "inspection_measurements"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "criticality_assessments_append_only" BEFORE UPDATE OR DELETE ON "criticality_assessments"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "sensor_calibrations_append_only" BEFORE UPDATE OR DELETE ON "sensor_calibrations"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();
CREATE TRIGGER "evidence_items_append_only" BEFORE UPDATE OR DELETE ON "evidence_items"
  FOR EACH ROW EXECUTE FUNCTION "assurance_reject_mutation"();

-- ------------------------------------------------------------------ immutability of approved content

-- Approved versioned documents: content frozen; only status may move to SUPERSEDED/RETIRED
-- (and effective_to may be set on rule versions). Approved rows are never deleted.
CREATE OR REPLACE FUNCTION "assurance_guard_approved_version"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb;
  n jsonb;
BEGIN
  IF OLD."status" NOT IN ('APPROVED', 'SUPERSEDED', 'RETIRED') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: approved % % cannot be deleted', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  o := to_jsonb(OLD) - ARRAY['status', 'effective_to', 'valid_to'];
  n := to_jsonb(NEW) - ARRAY['status', 'effective_to', 'valid_to'];
  IF o IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'assurance: approved % % is immutable; create a new version', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT (
    NEW."status" = OLD."status"
    OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('SUPERSEDED', 'RETIRED'))
    OR (OLD."status" = 'SUPERSEDED' AND NEW."status" = 'RETIRED')
  ) THEN
    RAISE EXCEPTION 'assurance: % status % -> % not allowed', TG_TABLE_NAME, OLD."status", NEW."status" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "engineering_rule_versions_guard" BEFORE UPDATE OR DELETE ON "engineering_rule_versions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();
CREATE TRIGGER "maintenance_procedure_versions_guard" BEFORE UPDATE OR DELETE ON "maintenance_procedure_versions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();
CREATE TRIGGER "maintenance_requirement_versions_guard" BEFORE UPDATE OR DELETE ON "maintenance_requirement_versions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();
CREATE TRIGGER "equipment_template_versions_guard" BEFORE UPDATE OR DELETE ON "equipment_template_versions"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();
CREATE TRIGGER "parameter_limit_sets_guard" BEFORE UPDATE OR DELETE ON "parameter_limit_sets"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();
CREATE TRIGGER "asset_settings_guard" BEFORE UPDATE OR DELETE ON "asset_settings"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();
CREATE TRIGGER "sensor_configurations_guard" BEFORE UPDATE OR DELETE ON "sensor_configurations"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();
CREATE TRIGGER "environmental_requirements_guard" BEFORE UPDATE OR DELETE ON "environmental_requirements"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_approved_version"();

-- Sealed assurance records are immutable and cannot be deleted.
CREATE OR REPLACE FUNCTION "assurance_guard_sealed_record"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."sealed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'assurance: record % is sealed', OLD."record_number" USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assurance: assurance records are never deleted; cancel instead' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "assurance_records_guard" BEFORE UPDATE OR DELETE ON "assurance_records"
  FOR EACH ROW EXECUTE FUNCTION "assurance_guard_sealed_record"();
