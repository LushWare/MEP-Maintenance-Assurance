# @tscrm/assurance-db

Prisma schema and SQL migrations for the `assurance` Postgres schema (same Supabase database as the HVACtor FSM, selected with `?schema=assurance`).

| Command | What it does |
|---|---|
| `pnpm --filter @tscrm/assurance-db validate` | `prisma validate` (placeholder URLs if none are set) |
| `pnpm --filter @tscrm/assurance-db verify` | Static checks, schema/migration sync, applies all migrations to PGlite, exercises the integrity rules |
| `pnpm --filter @tscrm/assurance-db doc` | Regenerates [DATA-DICTIONARY.md](DATA-DICTIONARY.md) |
| `pnpm --filter @tscrm/assurance-db migration:diff` | Prints the SQL the Prisma schema generates from empty |

## Migrations

1. `20261227000000_assurance_init`: generated from `prisma/schema.prisma`. The verifier fails if it differs from what the schema generates.
2. `20261227000100_assurance_integrity`: hand-written partial unique indexes, CHECK constraints and triggers.
3. `20261227000200_assurance_telemetry`: hand-written partitioned `telemetry`, `telemetry_rollups`, partition maintenance and retention functions.

`optional/knowledge_chunks_pgvector.sql` is outside the chain (Deferred, ADR-016).

## Rules

- **Never run `prisma migrate dev`** against this schema: it would try to drop the SQL-managed objects. Use `prisma migrate diff` with a disposable shadow database, review the SQL, then `pnpm verify` (see `docs/maintenance-assurance/09-database-architecture.md` §6).
- Additive only. No statement may touch another service's schema.
- Deploy with `prisma migrate deploy` using `ASSURANCE_DIRECT_DATABASE_URL`, as the other services do.
- The service calls `assurance_ensure_telemetry_partitions(current month, 4)` daily; retention (`assurance_drop_telemetry_partitions_before`) only with an approved retention period.

PGlite is Postgres 16 in WASM: it checks DDL and constraint behaviour, not production performance. A staging run on the Supabase Postgres 17 project is still required.
