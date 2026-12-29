# @tscrm/assurance-db

Prisma schema and SQL migrations for the `assurance` Postgres schema (same Supabase database as the HVACtor FSM, selected with `?schema=assurance`).

| Command | What it does |
|---|---|
| `pnpm --filter @tscrm/assurance-db validate` | `prisma validate` (placeholder URLs if none are set) |
| `pnpm --filter @tscrm/assurance-db verify` | Static checks, schema/migration sync, applies all migrations to PGlite, exercises the integrity rules |
| `pnpm --filter @tscrm/assurance-db doc` | Regenerates [DATA-DICTIONARY.md](DATA-DICTIONARY.md) |
| `pnpm --filter @tscrm/assurance-db migration:diff` | Prints the SQL the Prisma schema generates from empty |

## Migrations

1. `20261227000000_assurance_init`: generated from `prisma/schema.prisma` at the time.
2. `20261227000100_assurance_integrity`: hand-written partial unique indexes, CHECK constraints and triggers.
3. `20261227000200_assurance_telemetry`: hand-written partitioned `telemetry`, `telemetry_rollups`, partition maintenance and retention functions.
4. `20261228000000_mqtt_uplink`: `gateway_mqtt_accounts`, append-only `telemetry_message_rejections`, `telemetry_ingest_batches.transport` (generated with `prisma migrate diff` from the previous schema, plus hand-written CHECKs and trigger; see docs/maintenance-assurance/20-iot-foundation-mqtt.md §6).
5. `20261229000000_engineering_knowledge`: knowledge item governance columns, `knowledge_item_sources`, `knowledge_links`, `engineering_document_versions`, document governance on `engineering_references` (generated with `prisma migrate diff`, plus hand-written platform unique index, full-text GIN indexes, CHECKs and immutability triggers; see docs/maintenance-assurance/22-engineering-knowledge.md §2).
6. `20261230000000_rule_triggers_events`: `asset_events`, `TriggerKind` CYCLE_BASED and EVENT_BASED, the recommendation `basis` and `basis_sha256` (generated with `prisma migrate diff`, plus hand-written CHECKs and the event and basis guard triggers; see docs/maintenance-assurance/23-rules-and-requirements.md §8).
7. `20261231000000_procedure_builder`: builder workflow columns on `maintenance_procedure_versions` (lineage, change note, editors, submission, approval) (generated with `prisma migrate diff`, plus hand-written CHECKs, the one-published-version index and the review guard trigger; see docs/maintenance-assurance/24-procedure-builder.md §2).
8. `20270101000000_inspection_fields_offline`: offline sync batches (`inspection_sync_batches`, append-only), `sync_batch_id` on responses, measurements and evidence, and `client_mutation_id` on evidence (generated with `prisma migrate diff`, plus hand-written deferred foreign keys, count and not-in-the-future CHECKs and the batch-inspection constraint trigger; see docs/maintenance-assurance/25-inspection-forms-and-offline.md §4).
9. `20270102000000_clarification_report_answers`: `clarification_requests` (question fixed, answered once, never deleted; inspection must belong to the record), `knowledge_answers` (append-only log of cited answers), report scope `RECORD`, and append-only `assurance_reports` with a SHA-256 CHECK (generated with `prisma migrate diff`, plus hand-written triggers and CHECKs; see docs/maintenance-assurance/26-review-report-and-knowledge-answers.md).

The verifier applies the whole chain to PGlite and compares the resulting tables, columns, enums, indexes and keys with what `prisma/schema.prisma` generates from empty, so a schema change without a migration fails. Tables created only by SQL (`telemetry`, its partitions, `telemetry_rollups`) are allowed extras.

`optional/knowledge_chunks_pgvector.sql` is outside the chain (Deferred, ADR-016).

## Rules

- **Never run `prisma migrate dev`** against this schema: it would try to drop the SQL-managed objects. Use `prisma migrate diff` with a disposable shadow database, review the SQL, then `pnpm verify` (see `docs/maintenance-assurance/09-database-architecture.md` §6).
- Additive only. No statement may touch another service's schema.
- Deploy with `prisma migrate deploy` using `ASSURANCE_DIRECT_DATABASE_URL`, as the other services do.
- The service calls `assurance_ensure_telemetry_partitions(current month, 4)` daily; retention (`assurance_drop_telemetry_partitions_before`) only with an approved retention period.

PGlite is Postgres 16 in WASM: it checks DDL and constraint behaviour, not production performance. A staging run on the Supabase Postgres 17 project is still required.
