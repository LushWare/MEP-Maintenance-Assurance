-- Hand-written. Time-series storage on native declarative partitioning.
-- TimescaleDB is not available for Postgres 17 on Supabase (see docs/maintenance-assurance/17-technical-decisions.md),
-- so telemetry uses monthly RANGE partitions created ahead of time by
-- assurance_ensure_telemetry_partitions(), which the service calls daily. pg_partman can take this over
-- where the project has it enabled. These tables are intentionally NOT Prisma models: they are written
-- with multi-row INSERT ... ON CONFLICT DO NOTHING and read with $queryRaw.

CREATE TABLE "telemetry" (
  "company_id"     TEXT             NOT NULL,
  "data_point_id"  TEXT             NOT NULL,
  "measured_at"    TIMESTAMPTZ(3)   NOT NULL,
  "received_at"    TIMESTAMPTZ(3)   NOT NULL DEFAULT now(),
  "value_num"      DOUBLE PRECISION,
  "value_bool"     BOOLEAN,
  "value_text"     TEXT,
  "unit"           TEXT,
  "quality"        TEXT             NOT NULL,
  "quality_flags"  TEXT[]           NOT NULL DEFAULT '{}',
  "source_quality" TEXT,
  "source_status"  TEXT,
  "seq"            BIGINT,
  "batch_id"       TEXT,
  CONSTRAINT "telemetry_pkey" PRIMARY KEY ("data_point_id", "measured_at"),
  CONSTRAINT "telemetry_quality" CHECK ("quality" IN ('GOOD', 'UNCERTAIN', 'BAD')),
  CONSTRAINT "telemetry_one_value" CHECK (num_nonnulls("value_num", "value_bool", "value_text") <= 1),
  CONSTRAINT "telemetry_data_point_fkey" FOREIGN KEY ("data_point_id") REFERENCES "data_points" ("id")
) PARTITION BY RANGE ("measured_at");

CREATE INDEX "telemetry_company_measured_at" ON "telemetry" ("company_id", "measured_at");

-- Pre-aggregated buckets for dashboards and trend rules (15 min and 1 h). Small enough to stay unpartitioned in the MVP.
CREATE TABLE "telemetry_rollups" (
  "company_id"      TEXT             NOT NULL,
  "data_point_id"   TEXT             NOT NULL,
  "bucket_seconds"  INTEGER          NOT NULL,
  "bucket_start"    TIMESTAMPTZ(3)   NOT NULL,
  "sample_count"    INTEGER          NOT NULL,
  "good_count"      INTEGER          NOT NULL,
  "uncertain_count" INTEGER          NOT NULL,
  "bad_count"       INTEGER          NOT NULL,
  "min_value"       DOUBLE PRECISION,
  "max_value"       DOUBLE PRECISION,
  "avg_value"       DOUBLE PRECISION,
  "computed_at"     TIMESTAMPTZ(3)   NOT NULL DEFAULT now(),
  CONSTRAINT "telemetry_rollups_pkey" PRIMARY KEY ("data_point_id", "bucket_seconds", "bucket_start"),
  CONSTRAINT "telemetry_rollups_bucket" CHECK ("bucket_seconds" IN (900, 3600, 86400)),
  CONSTRAINT "telemetry_rollups_counts" CHECK ("sample_count" = "good_count" + "uncertain_count" + "bad_count"),
  CONSTRAINT "telemetry_rollups_data_point_fkey" FOREIGN KEY ("data_point_id") REFERENCES "data_points" ("id")
);
CREATE INDEX "telemetry_rollups_company_bucket" ON "telemetry_rollups" ("company_id", "bucket_start");

-- Creates monthly partitions telemetry_pYYYYMM covering [from_month, from_month + months). Idempotent.
CREATE OR REPLACE FUNCTION "assurance_ensure_telemetry_partitions"(from_month DATE, months INTEGER)
RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE
  start_d DATE := date_trunc('month', from_month)::date;
  i INTEGER;
  p_start DATE;
  p_end DATE;
  p_name TEXT;
  created INTEGER := 0;
BEGIN
  FOR i IN 0 .. months - 1 LOOP
    p_start := (start_d + make_interval(months => i))::date;
    p_end := (p_start + interval '1 month')::date;
    p_name := 'telemetry_p' || to_char(p_start, 'YYYYMM');
    IF to_regclass(format('%I.%I', current_schema(), p_name)) IS NULL THEN
      EXECUTE format('CREATE TABLE %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)',
        current_schema(), p_name, current_schema(), 'telemetry', p_start::timestamptz, p_end::timestamptz);
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END $$;

-- Detaches and drops whole monthly partitions strictly older than cutoff. Retention is a governed
-- setting: the service calls this only with an approved retention period. Never DELETEs rows.
CREATE OR REPLACE FUNCTION "assurance_drop_telemetry_partitions_before"(cutoff DATE)
RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE
  r RECORD;
  dropped INTEGER := 0;
BEGIN
  FOR r IN
    SELECT c.relname
    FROM pg_inherits inh
    JOIN pg_class c ON c.oid = inh.inhrelid
    JOIN pg_class p ON p.oid = inh.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE p.relname = 'telemetry' AND n.nspname = current_schema() AND c.relname ~ '^telemetry_p[0-9]{6}$'
  LOOP
    IF (to_date(substring(r.relname FROM 12 FOR 6), 'YYYYMM') + interval '1 month')::date <= cutoff THEN
      EXECUTE format('ALTER TABLE %I.%I DETACH PARTITION %I.%I', current_schema(), 'telemetry', current_schema(), r.relname);
      EXECUTE format('DROP TABLE %I.%I', current_schema(), r.relname);
      dropped := dropped + 1;
    END IF;
  END LOOP;
  RETURN dropped;
END $$;

-- Previous month through three months ahead, so buffered gateway data from the last weeks is accepted.
SELECT "assurance_ensure_telemetry_partitions"((date_trunc('month', now()) - interval '1 month')::date, 5);
