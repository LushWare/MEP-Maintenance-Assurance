-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'SUPERSEDED', 'RETIRED', 'REJECTED');

-- CreateEnum
CREATE TYPE "Criticality" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('PLANNED', 'ACTIVE', 'OUT_OF_SERVICE', 'DECOMMISSIONED');

-- CreateEnum
CREATE TYPE "LimitsPolicy" AS ENUM ('REQUIRES_APPROVAL', 'NONE');

-- CreateEnum
CREATE TYPE "GatewayStatus" AS ENUM ('PROVISIONED', 'ONLINE', 'OFFLINE', 'RETIRED');

-- CreateEnum
CREATE TYPE "DeviceKind" AS ENUM ('TRANSMITTER', 'VIBRATION_TRANSMITTER', 'CURRENT_TRANSDUCER', 'VFD', 'ENERGY_METER', 'FLOW_METER', 'BMS_CONTROLLER', 'OTHER');

-- CreateEnum
CREATE TYPE "FieldProtocol" AS ENUM ('MODBUS_RTU', 'MODBUS_TCP', 'BACNET_IP', 'BACNET_MSTP', 'ANALOG_4_20MA', 'DIGITAL_IO', 'OTHER');

-- CreateEnum
CREATE TYPE "DeviceStatus" AS ENUM ('PLANNED', 'INSTALLED', 'COMMISSIONED', 'FAULTY', 'REMOVED');

-- CreateEnum
CREATE TYPE "DataPointSource" AS ENUM ('SENSOR', 'BMS', 'VFD', 'METER', 'DERIVED');

-- CreateEnum
CREATE TYPE "ValueType" AS ENUM ('NUMBER', 'BOOLEAN', 'STRING');

-- CreateEnum
CREATE TYPE "DataPointStatus" AS ENUM ('ACTIVE', 'DISABLED', 'RETIRED');

-- CreateEnum
CREATE TYPE "CalibrationResult" AS ENUM ('PASS', 'ADJUSTED', 'FAIL');

-- CreateEnum
CREATE TYPE "InstrumentStatus" AS ENUM ('IN_SERVICE', 'CALIBRATION_DUE', 'OUT_OF_SERVICE');

-- CreateEnum
CREATE TYPE "IngestBatchStatus" AS ENUM ('ACCEPTED', 'PARTIALLY_ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OccupancyState" AS ENUM ('OCCUPIED', 'UNOCCUPIED', 'SETBACK', 'HOLIDAY');

-- CreateEnum
CREATE TYPE "KnowledgeKind" AS ENUM ('OEM_MANUAL', 'DATASHEET', 'STANDARD', 'GUIDELINE', 'SOP', 'ENGINEERING_NOTE', 'LESSON_LEARNED');

-- CreateEnum
CREATE TYPE "SymptomRelation" AS ENUM ('SUPPORTS', 'STRONGLY_SUPPORTS', 'CONTRADICTS');

-- CreateEnum
CREATE TYPE "RuleOutcome" AS ENUM ('TRIGGERED', 'NOT_TRIGGERED', 'NOT_EVALUABLE', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "AnomalyPhase" AS ENUM ('CLEAR', 'PENDING', 'ACTIVE');

-- CreateEnum
CREATE TYPE "AnomalyStatus" AS ENUM ('ACTIVE', 'ACKNOWLEDGED', 'CLEARED', 'RESOLVED_BY_MAINTENANCE', 'DISMISSED');

-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "TriggerKind" AS ENUM ('RULE', 'TIME_BASED', 'RUNTIME_BASED', 'MANUAL', 'CORRECTIVE');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "RecommendationStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED', 'WORK_ORDER_CREATED', 'SUPERSEDED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "FsmKind" AS ENUM ('HVACTOR', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "ExecutionStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "OutcomeStatus" AS ENUM ('PENDING_MEASUREMENT', 'SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE');

-- CreateEnum
CREATE TYPE "AssuranceStatus" AS ENUM ('OPEN', 'AWAITING_EXECUTION', 'AWAITING_VERIFICATION', 'AWAITING_OUTCOME', 'ASSURED', 'PARTIALLY_ASSURED', 'NOT_ASSURED', 'REQUIRES_ENGINEERING_REVIEW', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InspectionStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'SUBMITTED', 'RETURNED', 'LOCKED');

-- CreateEnum
CREATE TYPE "MeasurementPhase" AS ENUM ('PRE', 'DURING', 'POST');

-- CreateEnum
CREATE TYPE "MeasurementMethod" AS ENUM ('MANUAL_INSTRUMENT', 'TELEMETRY_WINDOW', 'BMS_READING', 'VFD_READING');

-- CreateEnum
CREATE TYPE "DefectLevel" AS ENUM ('NONE', 'MINOR', 'MAJOR', 'CRITICAL');

-- CreateEnum
CREATE TYPE "EvidenceKind" AS ENUM ('PHOTO', 'DOCUMENT', 'SIGNATURE');

-- CreateEnum
CREATE TYPE "VerificationTrigger" AS ENUM ('SUBMISSION', 'TELEMETRY_WINDOW_COMPLETE', 'RE_EVALUATION', 'ENGINEERING_RESOLUTION');

-- CreateEnum
CREATE TYPE "AssuranceRole" AS ENUM ('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER', 'SYSTEM_ADMIN');

-- CreateEnum
CREATE TYPE "ApprovalSubject" AS ENUM ('TEMPLATE_VERSION', 'SPECIFICATION', 'LIMIT_SET', 'SETTING', 'RULE_VERSION', 'REQUIREMENT_VERSION', 'PROCEDURE_VERSION', 'SENSOR_CONFIGURATION', 'ENVIRONMENTAL_REQUIREMENT', 'RECOMMENDATION', 'OUTCOME_RESOLUTION');

-- CreateEnum
CREATE TYPE "ApprovalDecision" AS ENUM ('APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "ReportScope" AS ENUM ('ASSET', 'SYSTEM', 'FACILITY', 'CUSTOMER');

-- CreateTable
CREATE TABLE "facilities" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "customer_id" TEXT,
    "address_id" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "facility_type" TEXT,
    "timezone" TEXT NOT NULL,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "buildings" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "facility_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "building_type" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operational_areas" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "building_id" TEXT NOT NULL,
    "parent_area_id" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "area_type" TEXT NOT NULL,
    "operational_purpose" TEXT,
    "context_attributes" JSONB,
    "floor" TEXT,
    "criticality" "Criticality",
    "context_profile_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operational_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_systems" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "facility_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "system_type" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "equipment_systems_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_types" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_templates" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "equipment_type_id" TEXT NOT NULL,
    "template_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_template_versions" (
    "id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "document" JSONB NOT NULL,
    "document_sha256" TEXT NOT NULL,
    "approval_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "fsm_equipment_id" TEXT NOT NULL,
    "facility_id" TEXT NOT NULL,
    "building_id" TEXT,
    "equipment_type_id" TEXT NOT NULL,
    "template_version_id" TEXT NOT NULL,
    "asset_tag" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "configuration" JSONB NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "criticality" "Criticality",
    "commissioned_at" TIMESTAMP(3),
    "monitoring_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_system_memberships" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "system_id" TEXT NOT NULL,
    "role" TEXT,

    CONSTRAINT "asset_system_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_area_services" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "area_id" TEXT NOT NULL,
    "service_type" TEXT NOT NULL,

    CONSTRAINT "asset_area_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_dependencies" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "upstream_asset_id" TEXT NOT NULL,
    "downstream_asset_id" TEXT NOT NULL,
    "dependency_type" TEXT NOT NULL,

    CONSTRAINT "asset_dependencies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_components" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "parent_component_id" TEXT,
    "template_component_key" TEXT,
    "component_type" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "manufacturer" TEXT,
    "model" TEXT,
    "serial_number" TEXT,
    "installed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_specifications" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "component_id" TEXT,
    "field_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "value_number" DOUBLE PRECISION,
    "value_text" TEXT,
    "value_bool" BOOLEAN,
    "unit" TEXT,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verified_by" TEXT,
    "verified_at" TIMESTAMP(3),
    "source_reference_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_specifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parameters" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "component_id" TEXT,
    "parameter_key" TEXT NOT NULL,
    "quantity" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "derivation" JSONB,
    "limits_policy" "LimitsPolicy" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parameters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parameter_limit_sets" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "parameter_id" TEXT NOT NULL,
    "operating_mode" TEXT,
    "version" INTEGER NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "unit" TEXT NOT NULL,
    "design_value" DOUBLE PRECISION,
    "expected_min" DOUBLE PRECISION,
    "expected_max" DOUBLE PRECISION,
    "warning_low" DOUBLE PRECISION,
    "warning_high" DOUBLE PRECISION,
    "critical_low" DOUBLE PRECISION,
    "critical_high" DOUBLE PRECISION,
    "valid_from" TIMESTAMP(3),
    "valid_to" TIMESTAMP(3),
    "rationale" TEXT NOT NULL,
    "source_reference_ids" TEXT[],
    "approval_id" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parameter_limit_sets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_settings" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "setting_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "value_number" DOUBLE PRECISION,
    "unit" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "source_reference_ids" TEXT[],
    "approval_id" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "engineering_references" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "reference_key" TEXT NOT NULL,
    "kind" "KnowledgeKind" NOT NULL,
    "title" TEXT NOT NULL,
    "publisher" TEXT,
    "document_number" TEXT,
    "edition" TEXT,
    "section" TEXT,
    "url" TEXT,
    "storage_key" TEXT,
    "sha256" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verified_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "engineering_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gateways" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "facility_id" TEXT NOT NULL,
    "serial_number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "GatewayStatus" NOT NULL DEFAULT 'PROVISIONED',
    "credential_hash" TEXT NOT NULL,
    "firmware_version" TEXT,
    "agent_version" TEXT,
    "last_seen_at" TIMESTAMP(3),
    "last_health" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gateways_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "gateway_id" TEXT,
    "kind" "DeviceKind" NOT NULL,
    "protocol" "FieldProtocol" NOT NULL,
    "address" TEXT,
    "manufacturer" TEXT,
    "model" TEXT,
    "serial_number" TEXT,
    "status" "DeviceStatus" NOT NULL DEFAULT 'PLANNED',
    "installed_at" TIMESTAMP(3),
    "installed_by" TEXT,
    "installation_notes" TEXT,
    "commissioning_evidence_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_points" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "gateway_id" TEXT,
    "device_id" TEXT,
    "external_ref" TEXT NOT NULL,
    "source" "DataPointSource" NOT NULL,
    "value_type" "ValueType" NOT NULL,
    "unit" TEXT NOT NULL,
    "measurement_range_min" DOUBLE PRECISION,
    "measurement_range_max" DOUBLE PRECISION,
    "sampling_interval_seconds" INTEGER,
    "stale_after_seconds" INTEGER NOT NULL,
    "status" "DataPointStatus" NOT NULL DEFAULT 'ACTIVE',
    "last_measured_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sensor_configurations" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "data_point_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "protocol_config" JSONB NOT NULL,
    "scaling" JSONB,
    "effective_from" TIMESTAMP(3),
    "approval_id" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sensor_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sensor_mappings" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "data_point_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "parameter_id" TEXT NOT NULL,
    "sensor_slot_key" TEXT,
    "valid_from" TIMESTAMP(3) NOT NULL,
    "valid_to" TIMESTAMP(3),
    "mapped_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sensor_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sensor_calibrations" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "device_id" TEXT,
    "data_point_id" TEXT,
    "calibrated_at" TIMESTAMP(3) NOT NULL,
    "due_at" TIMESTAMP(3),
    "method" TEXT NOT NULL,
    "result" "CalibrationResult" NOT NULL,
    "as_found" JSONB,
    "as_left" JSONB,
    "certificate_evidence_id" TEXT,
    "performed_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sensor_calibrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "measurement_instruments" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "manufacturer" TEXT,
    "model" TEXT,
    "serial_number" TEXT NOT NULL,
    "calibration_valid_until" TIMESTAMP(3),
    "certificate_ref" TEXT,
    "status" "InstrumentStatus" NOT NULL DEFAULT 'IN_SERVICE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "measurement_instruments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telemetry_ingest_batches" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "gateway_id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "buffered" BOOLEAN NOT NULL DEFAULT false,
    "reading_count" INTEGER NOT NULL,
    "accepted" INTEGER NOT NULL,
    "rejected" INTEGER NOT NULL,
    "duplicates" INTEGER NOT NULL,
    "status" "IngestBatchStatus" NOT NULL,
    "rejections" JSONB,

    CONSTRAINT "telemetry_ingest_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_status_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "gateway_id" TEXT,
    "device_id" TEXT,
    "data_point_id" TEXT,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_status_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "context_profiles" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "profile_key" TEXT NOT NULL,
    "profile_type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "attributes" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "context_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "environmental_requirements" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "area_id" TEXT NOT NULL,
    "parameter_key" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "min_value" DOUBLE PRECISION,
    "max_value" DOUBLE PRECISION,
    "target_value" DOUBLE PRECISION,
    "occupancy_state" "OccupancyState",
    "version" INTEGER NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "source_reference_ids" TEXT[],
    "approval_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "environmental_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operating_schedules" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "area_id" TEXT,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operating_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operating_schedule_rules" (
    "id" TEXT NOT NULL,
    "schedule_id" TEXT NOT NULL,
    "days_of_week" INTEGER[],
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "occupancy_state" "OccupancyState" NOT NULL,

    CONSTRAINT "operating_schedule_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operating_schedule_exceptions" (
    "id" TEXT NOT NULL,
    "schedule_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "start_time" TEXT,
    "end_time" TEXT,
    "occupancy_state" "OccupancyState" NOT NULL,
    "reason" TEXT,

    CONSTRAINT "operating_schedule_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "criticality_assessments" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT,
    "area_id" TEXT,
    "criticality" "Criticality" NOT NULL,
    "rationale" TEXT NOT NULL,
    "factors" JSONB,
    "assessed_by" TEXT NOT NULL,
    "assessed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "criticality_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_items" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "knowledge_key" TEXT NOT NULL,
    "kind" "KnowledgeKind" NOT NULL,
    "title" TEXT NOT NULL,
    "equipment_type_keys" TEXT[],
    "component_types" TEXT[],
    "body" TEXT,
    "reference_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "failure_modes" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "failure_mode_key" TEXT NOT NULL,
    "equipment_type_key" TEXT NOT NULL,
    "component_type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "effects" TEXT,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "failure_modes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "failure_symptoms" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "symptom_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "parameter_keys" TEXT[],
    "rule_keys" TEXT[],

    CONSTRAINT "failure_symptoms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "failure_mode_symptoms" (
    "id" TEXT NOT NULL,
    "failure_mode_id" TEXT NOT NULL,
    "symptom_id" TEXT NOT NULL,
    "relation" "SymptomRelation" NOT NULL,

    CONSTRAINT "failure_mode_symptoms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corrective_actions" (
    "id" TEXT NOT NULL,
    "failure_mode_id" TEXT NOT NULL,
    "action_key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "requirement_key" TEXT,
    "procedure_key" TEXT,

    CONSTRAINT "corrective_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "engineering_rules" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "rule_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rule_type" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "engineering_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "engineering_rule_versions" (
    "id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "document" JSONB NOT NULL,
    "document_sha256" TEXT NOT NULL,
    "effective_from" TIMESTAMP(3),
    "effective_to" TIMESTAMP(3),
    "approval_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "engineering_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_evaluations" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "rule_version_id" TEXT NOT NULL,
    "evaluated_at" TIMESTAMP(3) NOT NULL,
    "operating_mode" TEXT NOT NULL,
    "outcome" "RuleOutcome" NOT NULL,
    "simulation" BOOLEAN NOT NULL DEFAULT false,
    "observed" JSONB NOT NULL,
    "limits_used" JSONB NOT NULL,
    "settings_used" JSONB NOT NULL,
    "reasons" TEXT[],
    "explanation" TEXT NOT NULL,

    CONSTRAINT "rule_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_states" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "phase" "AnomalyPhase" NOT NULL DEFAULT 'CLEAR',
    "condition_since" TIMESTAMP(3),
    "unknown_since" TIMESTAMP(3),
    "last_outcome" "RuleOutcome",
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rule_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anomalies" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "component_id" TEXT,
    "rule_id" TEXT NOT NULL,
    "rule_version_id" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "status" "AnomalyStatus" NOT NULL DEFAULT 'ACTIVE',
    "severity" "Severity" NOT NULL,
    "anomaly_type" TEXT NOT NULL,
    "condition_since" TIMESTAMP(3) NOT NULL,
    "raised_at" TIMESTAMP(3) NOT NULL,
    "last_evaluated_at" TIMESTAMP(3) NOT NULL,
    "data_unknown_since" TIMESTAMP(3),
    "cleared_at" TIMESTAMP(3),
    "cleared_by" TEXT,
    "observed" JSONB NOT NULL,
    "limits_used" JSONB NOT NULL,
    "explanation" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "anomalies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "anomaly_id" TEXT,
    "asset_id" TEXT NOT NULL,
    "severity" "Severity" NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_acknowledgements" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "alert_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "comment" TEXT,
    "acknowledged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_acknowledgements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_requirements" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "requirement_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "equipment_type_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_requirement_versions" (
    "id" TEXT NOT NULL,
    "requirement_id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "document" JSONB NOT NULL,
    "document_sha256" TEXT NOT NULL,
    "approval_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_requirement_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_procedures" (
    "id" TEXT NOT NULL,
    "company_id" TEXT,
    "procedure_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "equipment_type_keys" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_procedures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_procedure_versions" (
    "id" TEXT NOT NULL,
    "procedure_id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "document" JSONB NOT NULL,
    "document_sha256" TEXT NOT NULL,
    "approval_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_procedure_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_recommendations" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "requirement_version_id" TEXT NOT NULL,
    "anomaly_id" TEXT,
    "trigger_kind" "TriggerKind" NOT NULL,
    "priority" "Priority" NOT NULL,
    "status" "RecommendationStatus" NOT NULL DEFAULT 'PROPOSED',
    "explanation" TEXT NOT NULL,
    "due_by" TIMESTAMP(3),
    "proposed_by" TEXT NOT NULL,
    "proposed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_comment" TEXT,

    CONSTRAINT "maintenance_recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assurance_records" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "record_number" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "recommendation_id" TEXT,
    "requirement_version_id" TEXT NOT NULL,
    "procedure_version_id" TEXT NOT NULL,
    "trigger_kind" "TriggerKind" NOT NULL,
    "trigger_rule_key" TEXT,
    "execution_status" "ExecutionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "verification_status" "VerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
    "outcome_status" "OutcomeStatus" NOT NULL DEFAULT 'PENDING_MEASUREMENT',
    "assurance_status" "AssuranceStatus" NOT NULL DEFAULT 'OPEN',
    "engineering_review_required" BOOLEAN NOT NULL DEFAULT false,
    "engineering_reviewed_by" TEXT,
    "engineering_reviewed_at" TIMESTAMP(3),
    "performed_by" TEXT[],
    "telemetry_window_ends_at" TIMESTAMP(3),
    "sealed_at" TIMESTAMP(3),
    "sealed_by" TEXT,
    "final_snapshot" JSONB,
    "snapshot_sha256" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assurance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fsm_work_order_links" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "fsm" "FsmKind" NOT NULL,
    "fsm_job_id" TEXT NOT NULL,
    "fsm_job_number" TEXT,
    "fsm_work_order_id" TEXT,
    "fsm_status" TEXT,
    "last_synced_at" TIMESTAMP(3),
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fsm_work_order_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_instances" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "procedure_version_id" TEXT NOT NULL,
    "status" "InspectionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "configuration" JSONB NOT NULL,
    "rendered_form" JSONB NOT NULL,
    "started_at" TIMESTAMP(3),
    "started_by" TEXT,
    "submitted_at" TIMESTAMP(3),
    "submitted_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspection_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_responses" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "inspection_id" TEXT NOT NULL,
    "step_key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "completed" BOOLEAN NOT NULL,
    "value" JSONB,
    "notes" TEXT,
    "responded_by" TEXT NOT NULL,
    "responded_at" TIMESTAMP(3) NOT NULL,
    "client_mutation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_measurements" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "inspection_id" TEXT NOT NULL,
    "measurement_key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "phase" "MeasurementPhase" NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "uncertainty" DOUBLE PRECISION,
    "method" "MeasurementMethod" NOT NULL,
    "instrument_id" TEXT,
    "measured_at" TIMESTAMP(3) NOT NULL,
    "telemetry_window_start" TIMESTAMP(3),
    "telemetry_window_end" TIMESTAMP(3),
    "sample_count" INTEGER,
    "operating_condition_confirmed" BOOLEAN,
    "recorded_by" TEXT NOT NULL,
    "client_mutation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_measurements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_findings" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "inspection_id" TEXT NOT NULL,
    "step_key" TEXT NOT NULL,
    "defect" "DefectLevel" NOT NULL,
    "description" TEXT,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "resolved_by" TEXT,
    "resolved_at" TIMESTAMP(3),
    "resolution_note" TEXT,
    "recommendation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_items" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT,
    "inspection_id" TEXT,
    "step_key" TEXT,
    "kind" "EvidenceKind" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "fsm_job_photo_id" TEXT,
    "captured_at" TIMESTAMP(3) NOT NULL,
    "captured_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_evaluations" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "procedure_version_id" TEXT NOT NULL,
    "trigger" "VerificationTrigger" NOT NULL,
    "evaluated_at" TIMESTAMP(3) NOT NULL,
    "criteria" JSONB NOT NULL,
    "outcome" "OutcomeStatus" NOT NULL,
    "outcome_explanation" TEXT NOT NULL,
    "suggested_verification_status" "VerificationStatus" NOT NULL,
    "engineering_review_required" BOOLEAN NOT NULL,
    "caveats" TEXT[],
    "inputs_sha256" TEXT NOT NULL,
    "engine_version" TEXT NOT NULL,

    CONSTRAINT "verification_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assurance_record_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "assurance_record_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "status_kind" TEXT,
    "from_status" TEXT,
    "to_status" TEXT,
    "actor_id" TEXT NOT NULL,
    "actor_roles" TEXT[],
    "justification" TEXT,
    "payload" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prev_hash" TEXT,
    "entry_hash" TEXT NOT NULL,

    CONSTRAINT "assurance_record_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assurance_reports" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "scope" "ReportScope" NOT NULL,
    "scope_id" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "parameters" JSONB,
    "storage_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "generated_by" TEXT NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assurance_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "subject_type" "ApprovalSubject" NOT NULL,
    "subject_id" TEXT NOT NULL,
    "decision" "ApprovalDecision" NOT NULL,
    "decided_by" TEXT NOT NULL,
    "decided_role" "AssuranceRole" NOT NULL,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "comment" TEXT,
    "source_reference_ids" TEXT[],
    "authored_by" TEXT NOT NULL,
    "subject_sha256" TEXT,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "configuration_changes" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "seq" BIGINT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "actor_id" TEXT NOT NULL,
    "actor_roles" TEXT[],
    "reason" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prev_hash" TEXT,
    "entry_hash" TEXT NOT NULL,

    CONSTRAINT "configuration_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_assurance_roles" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "AssuranceRole" NOT NULL,
    "facility_id" TEXT,
    "competency_note" TEXT,
    "granted_by" TEXT NOT NULL,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "user_assurance_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_sha256" TEXT NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "facilities_company_id_customer_id_idx" ON "facilities"("company_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_company_id_code_key" ON "facilities"("company_id", "code");

-- CreateIndex
CREATE INDEX "buildings_company_id_idx" ON "buildings"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_facility_id_code_key" ON "buildings"("facility_id", "code");

-- CreateIndex
CREATE INDEX "operational_areas_company_id_idx" ON "operational_areas"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "operational_areas_building_id_code_key" ON "operational_areas"("building_id", "code");

-- CreateIndex
CREATE INDEX "equipment_systems_company_id_idx" ON "equipment_systems"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_systems_facility_id_code_key" ON "equipment_systems"("facility_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_types_key_key" ON "equipment_types"("key");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_templates_company_id_template_key_key" ON "equipment_templates"("company_id", "template_key");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_template_versions_template_id_version_key" ON "equipment_template_versions"("template_id", "version");

-- CreateIndex
CREATE INDEX "assets_facility_id_idx" ON "assets"("facility_id");

-- CreateIndex
CREATE UNIQUE INDEX "assets_company_id_asset_tag_key" ON "assets"("company_id", "asset_tag");

-- CreateIndex
CREATE UNIQUE INDEX "assets_company_id_fsm_equipment_id_key" ON "assets"("company_id", "fsm_equipment_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_system_memberships_asset_id_system_id_key" ON "asset_system_memberships"("asset_id", "system_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_area_services_asset_id_area_id_service_type_key" ON "asset_area_services"("asset_id", "area_id", "service_type");

-- CreateIndex
CREATE UNIQUE INDEX "asset_dependencies_upstream_asset_id_downstream_asset_id_de_key" ON "asset_dependencies"("upstream_asset_id", "downstream_asset_id", "dependency_type");

-- CreateIndex
CREATE UNIQUE INDEX "asset_components_asset_id_template_component_key_key" ON "asset_components"("asset_id", "template_component_key");

-- CreateIndex
CREATE UNIQUE INDEX "asset_specifications_asset_id_field_key_version_key" ON "asset_specifications"("asset_id", "field_key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "parameters_asset_id_parameter_key_key" ON "parameters"("asset_id", "parameter_key");

-- CreateIndex
CREATE INDEX "parameter_limit_sets_company_id_status_idx" ON "parameter_limit_sets"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "parameter_limit_sets_parameter_id_operating_mode_version_key" ON "parameter_limit_sets"("parameter_id", "operating_mode", "version");

-- CreateIndex
CREATE UNIQUE INDEX "asset_settings_asset_id_setting_key_version_key" ON "asset_settings"("asset_id", "setting_key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "engineering_references_company_id_reference_key_key" ON "engineering_references"("company_id", "reference_key");

-- CreateIndex
CREATE UNIQUE INDEX "gateways_serial_number_key" ON "gateways"("serial_number");

-- CreateIndex
CREATE INDEX "gateways_company_id_idx" ON "gateways"("company_id");

-- CreateIndex
CREATE INDEX "devices_company_id_idx" ON "devices"("company_id");

-- CreateIndex
CREATE INDEX "data_points_company_id_idx" ON "data_points"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "data_points_gateway_id_external_ref_key" ON "data_points"("gateway_id", "external_ref");

-- CreateIndex
CREATE UNIQUE INDEX "sensor_configurations_data_point_id_version_key" ON "sensor_configurations"("data_point_id", "version");

-- CreateIndex
CREATE INDEX "sensor_mappings_asset_id_parameter_id_idx" ON "sensor_mappings"("asset_id", "parameter_id");

-- CreateIndex
CREATE INDEX "sensor_calibrations_data_point_id_calibrated_at_idx" ON "sensor_calibrations"("data_point_id", "calibrated_at");

-- CreateIndex
CREATE UNIQUE INDEX "measurement_instruments_company_id_serial_number_key" ON "measurement_instruments"("company_id", "serial_number");

-- CreateIndex
CREATE INDEX "telemetry_ingest_batches_company_id_received_at_idx" ON "telemetry_ingest_batches"("company_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "telemetry_ingest_batches_gateway_id_batch_id_key" ON "telemetry_ingest_batches"("gateway_id", "batch_id");

-- CreateIndex
CREATE INDEX "device_status_events_company_id_occurred_at_idx" ON "device_status_events"("company_id", "occurred_at");

-- CreateIndex
CREATE INDEX "device_status_events_data_point_id_occurred_at_idx" ON "device_status_events"("data_point_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "context_profiles_company_id_profile_key_key" ON "context_profiles"("company_id", "profile_key");

-- CreateIndex
CREATE UNIQUE INDEX "environmental_requirements_area_id_parameter_key_occupancy__key" ON "environmental_requirements"("area_id", "parameter_key", "occupancy_state", "version");

-- CreateIndex
CREATE INDEX "operating_schedules_company_id_idx" ON "operating_schedules"("company_id");

-- CreateIndex
CREATE INDEX "operating_schedule_exceptions_schedule_id_date_idx" ON "operating_schedule_exceptions"("schedule_id", "date");

-- CreateIndex
CREATE INDEX "criticality_assessments_asset_id_assessed_at_idx" ON "criticality_assessments"("asset_id", "assessed_at");

-- CreateIndex
CREATE INDEX "criticality_assessments_area_id_assessed_at_idx" ON "criticality_assessments"("area_id", "assessed_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_items_company_id_knowledge_key_version_key" ON "knowledge_items"("company_id", "knowledge_key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "failure_modes_company_id_failure_mode_key_key" ON "failure_modes"("company_id", "failure_mode_key");

-- CreateIndex
CREATE UNIQUE INDEX "failure_symptoms_company_id_symptom_key_key" ON "failure_symptoms"("company_id", "symptom_key");

-- CreateIndex
CREATE UNIQUE INDEX "failure_mode_symptoms_failure_mode_id_symptom_id_key" ON "failure_mode_symptoms"("failure_mode_id", "symptom_id");

-- CreateIndex
CREATE UNIQUE INDEX "corrective_actions_failure_mode_id_action_key_key" ON "corrective_actions"("failure_mode_id", "action_key");

-- CreateIndex
CREATE UNIQUE INDEX "engineering_rules_company_id_rule_key_key" ON "engineering_rules"("company_id", "rule_key");

-- CreateIndex
CREATE UNIQUE INDEX "engineering_rule_versions_rule_id_version_key" ON "engineering_rule_versions"("rule_id", "version");

-- CreateIndex
CREATE INDEX "rule_evaluations_asset_id_rule_version_id_evaluated_at_idx" ON "rule_evaluations"("asset_id", "rule_version_id", "evaluated_at");

-- CreateIndex
CREATE INDEX "rule_evaluations_company_id_evaluated_at_idx" ON "rule_evaluations"("company_id", "evaluated_at");

-- CreateIndex
CREATE UNIQUE INDEX "rule_states_asset_id_rule_id_key" ON "rule_states"("asset_id", "rule_id");

-- CreateIndex
CREATE INDEX "anomalies_company_id_status_idx" ON "anomalies"("company_id", "status");

-- CreateIndex
CREATE INDEX "anomalies_asset_id_status_idx" ON "anomalies"("asset_id", "status");

-- CreateIndex
CREATE INDEX "alerts_company_id_status_created_at_idx" ON "alerts"("company_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_requirements_company_id_requirement_key_key" ON "maintenance_requirements"("company_id", "requirement_key");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_requirement_versions_requirement_id_version_key" ON "maintenance_requirement_versions"("requirement_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_procedures_company_id_procedure_key_key" ON "maintenance_procedures"("company_id", "procedure_key");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_procedure_versions_procedure_id_version_key" ON "maintenance_procedure_versions"("procedure_id", "version");

-- CreateIndex
CREATE INDEX "maintenance_recommendations_company_id_status_idx" ON "maintenance_recommendations"("company_id", "status");

-- CreateIndex
CREATE INDEX "maintenance_recommendations_asset_id_status_idx" ON "maintenance_recommendations"("asset_id", "status");

-- CreateIndex
CREATE INDEX "assurance_records_company_id_assurance_status_idx" ON "assurance_records"("company_id", "assurance_status");

-- CreateIndex
CREATE INDEX "assurance_records_asset_id_created_at_idx" ON "assurance_records"("asset_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "assurance_records_company_id_record_number_key" ON "assurance_records"("company_id", "record_number");

-- CreateIndex
CREATE UNIQUE INDEX "fsm_work_order_links_idempotency_key_key" ON "fsm_work_order_links"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "fsm_work_order_links_company_id_fsm_fsm_job_id_key" ON "fsm_work_order_links"("company_id", "fsm", "fsm_job_id");

-- CreateIndex
CREATE INDEX "inspection_instances_assurance_record_id_idx" ON "inspection_instances"("assurance_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_responses_client_mutation_id_key" ON "inspection_responses"("client_mutation_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_responses_inspection_id_step_key_revision_key" ON "inspection_responses"("inspection_id", "step_key", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_measurements_client_mutation_id_key" ON "inspection_measurements"("client_mutation_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_measurements_inspection_id_measurement_key_revis_key" ON "inspection_measurements"("inspection_id", "measurement_key", "revision");

-- CreateIndex
CREATE INDEX "inspection_findings_inspection_id_idx" ON "inspection_findings"("inspection_id");

-- CreateIndex
CREATE INDEX "evidence_items_assurance_record_id_idx" ON "evidence_items"("assurance_record_id");

-- CreateIndex
CREATE INDEX "evidence_items_inspection_id_step_key_idx" ON "evidence_items"("inspection_id", "step_key");

-- CreateIndex
CREATE INDEX "verification_evaluations_assurance_record_id_evaluated_at_idx" ON "verification_evaluations"("assurance_record_id", "evaluated_at");

-- CreateIndex
CREATE UNIQUE INDEX "assurance_record_events_assurance_record_id_seq_key" ON "assurance_record_events"("assurance_record_id", "seq");

-- CreateIndex
CREATE INDEX "assurance_reports_company_id_scope_scope_id_idx" ON "assurance_reports"("company_id", "scope", "scope_id");

-- CreateIndex
CREATE INDEX "approvals_company_id_subject_type_subject_id_idx" ON "approvals"("company_id", "subject_type", "subject_id");

-- CreateIndex
CREATE INDEX "configuration_changes_entity_type_entity_id_idx" ON "configuration_changes"("entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "configuration_changes_company_id_seq_key" ON "configuration_changes"("company_id", "seq");

-- CreateIndex
CREATE INDEX "user_assurance_roles_company_id_user_id_idx" ON "user_assurance_roles"("company_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_event_id_key" ON "outbox_events"("event_id");

-- CreateIndex
CREATE INDEX "outbox_events_status_available_at_idx" ON "outbox_events"("status", "available_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_company_id_key_key" ON "idempotency_keys"("company_id", "key");

-- AddForeignKey
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operational_areas" ADD CONSTRAINT "operational_areas_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operational_areas" ADD CONSTRAINT "operational_areas_parent_area_id_fkey" FOREIGN KEY ("parent_area_id") REFERENCES "operational_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operational_areas" ADD CONSTRAINT "operational_areas_context_profile_id_fkey" FOREIGN KEY ("context_profile_id") REFERENCES "context_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_systems" ADD CONSTRAINT "equipment_systems_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_templates" ADD CONSTRAINT "equipment_templates_equipment_type_id_fkey" FOREIGN KEY ("equipment_type_id") REFERENCES "equipment_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_template_versions" ADD CONSTRAINT "equipment_template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "equipment_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_equipment_type_id_fkey" FOREIGN KEY ("equipment_type_id") REFERENCES "equipment_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_template_version_id_fkey" FOREIGN KEY ("template_version_id") REFERENCES "equipment_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_system_memberships" ADD CONSTRAINT "asset_system_memberships_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_system_memberships" ADD CONSTRAINT "asset_system_memberships_system_id_fkey" FOREIGN KEY ("system_id") REFERENCES "equipment_systems"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_area_services" ADD CONSTRAINT "asset_area_services_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_area_services" ADD CONSTRAINT "asset_area_services_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "operational_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_dependencies" ADD CONSTRAINT "asset_dependencies_upstream_asset_id_fkey" FOREIGN KEY ("upstream_asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_dependencies" ADD CONSTRAINT "asset_dependencies_downstream_asset_id_fkey" FOREIGN KEY ("downstream_asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_components" ADD CONSTRAINT "asset_components_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_components" ADD CONSTRAINT "asset_components_parent_component_id_fkey" FOREIGN KEY ("parent_component_id") REFERENCES "asset_components"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_specifications" ADD CONSTRAINT "asset_specifications_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_specifications" ADD CONSTRAINT "asset_specifications_source_reference_id_fkey" FOREIGN KEY ("source_reference_id") REFERENCES "engineering_references"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parameters" ADD CONSTRAINT "parameters_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parameter_limit_sets" ADD CONSTRAINT "parameter_limit_sets_parameter_id_fkey" FOREIGN KEY ("parameter_id") REFERENCES "parameters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_settings" ADD CONSTRAINT "asset_settings_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gateways" ADD CONSTRAINT "gateways_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_gateway_id_fkey" FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_points" ADD CONSTRAINT "data_points_gateway_id_fkey" FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_points" ADD CONSTRAINT "data_points_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensor_configurations" ADD CONSTRAINT "sensor_configurations_data_point_id_fkey" FOREIGN KEY ("data_point_id") REFERENCES "data_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensor_mappings" ADD CONSTRAINT "sensor_mappings_data_point_id_fkey" FOREIGN KEY ("data_point_id") REFERENCES "data_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensor_mappings" ADD CONSTRAINT "sensor_mappings_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensor_mappings" ADD CONSTRAINT "sensor_mappings_parameter_id_fkey" FOREIGN KEY ("parameter_id") REFERENCES "parameters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensor_calibrations" ADD CONSTRAINT "sensor_calibrations_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensor_calibrations" ADD CONSTRAINT "sensor_calibrations_data_point_id_fkey" FOREIGN KEY ("data_point_id") REFERENCES "data_points"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telemetry_ingest_batches" ADD CONSTRAINT "telemetry_ingest_batches_gateway_id_fkey" FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environmental_requirements" ADD CONSTRAINT "environmental_requirements_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "operational_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operating_schedules" ADD CONSTRAINT "operating_schedules_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "operational_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operating_schedule_rules" ADD CONSTRAINT "operating_schedule_rules_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "operating_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operating_schedule_exceptions" ADD CONSTRAINT "operating_schedule_exceptions_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "operating_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "criticality_assessments" ADD CONSTRAINT "criticality_assessments_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "criticality_assessments" ADD CONSTRAINT "criticality_assessments_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "operational_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_reference_id_fkey" FOREIGN KEY ("reference_id") REFERENCES "engineering_references"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "failure_mode_symptoms" ADD CONSTRAINT "failure_mode_symptoms_failure_mode_id_fkey" FOREIGN KEY ("failure_mode_id") REFERENCES "failure_modes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "failure_mode_symptoms" ADD CONSTRAINT "failure_mode_symptoms_symptom_id_fkey" FOREIGN KEY ("symptom_id") REFERENCES "failure_symptoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_failure_mode_id_fkey" FOREIGN KEY ("failure_mode_id") REFERENCES "failure_modes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "engineering_rule_versions" ADD CONSTRAINT "engineering_rule_versions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "engineering_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_evaluations" ADD CONSTRAINT "rule_evaluations_rule_version_id_fkey" FOREIGN KEY ("rule_version_id") REFERENCES "engineering_rule_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_states" ADD CONSTRAINT "rule_states_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_states" ADD CONSTRAINT "rule_states_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "engineering_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anomalies" ADD CONSTRAINT "anomalies_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anomalies" ADD CONSTRAINT "anomalies_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "engineering_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_anomaly_id_fkey" FOREIGN KEY ("anomaly_id") REFERENCES "anomalies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_acknowledgements" ADD CONSTRAINT "alert_acknowledgements_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_requirement_versions" ADD CONSTRAINT "maintenance_requirement_versions_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "maintenance_requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_procedure_versions" ADD CONSTRAINT "maintenance_procedure_versions_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "maintenance_procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_recommendations" ADD CONSTRAINT "maintenance_recommendations_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_recommendations" ADD CONSTRAINT "maintenance_recommendations_requirement_version_id_fkey" FOREIGN KEY ("requirement_version_id") REFERENCES "maintenance_requirement_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_recommendations" ADD CONSTRAINT "maintenance_recommendations_anomaly_id_fkey" FOREIGN KEY ("anomaly_id") REFERENCES "anomalies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assurance_records" ADD CONSTRAINT "assurance_records_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assurance_records" ADD CONSTRAINT "assurance_records_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "maintenance_recommendations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assurance_records" ADD CONSTRAINT "assurance_records_requirement_version_id_fkey" FOREIGN KEY ("requirement_version_id") REFERENCES "maintenance_requirement_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assurance_records" ADD CONSTRAINT "assurance_records_procedure_version_id_fkey" FOREIGN KEY ("procedure_version_id") REFERENCES "maintenance_procedure_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fsm_work_order_links" ADD CONSTRAINT "fsm_work_order_links_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_instances" ADD CONSTRAINT "inspection_instances_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_instances" ADD CONSTRAINT "inspection_instances_procedure_version_id_fkey" FOREIGN KEY ("procedure_version_id") REFERENCES "maintenance_procedure_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_responses" ADD CONSTRAINT "inspection_responses_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_measurements" ADD CONSTRAINT "inspection_measurements_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_measurements" ADD CONSTRAINT "inspection_measurements_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "measurement_instruments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_items" ADD CONSTRAINT "evidence_items_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_evaluations" ADD CONSTRAINT "verification_evaluations_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assurance_record_events" ADD CONSTRAINT "assurance_record_events_assurance_record_id_fkey" FOREIGN KEY ("assurance_record_id") REFERENCES "assurance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

