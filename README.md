# HVACtor Maintenance Assurance (Phase 1)

Foundation for the HVACtor Maintenance Assurance Engine: detect maintenance need from equipment data with explainable deterministic rules, issue work through the existing HVACtor FSM, verify it was done properly, and show whether the equipment condition actually improved.

Built as portable packages that follow the FSM monorepo's conventions (pnpm, `@tscrm/*`, NestJS/Prisma 5 target, jest), to be moved into the FSM in Phase 2.

| Path | Contents |
|---|---|
| `packages/assurance-contracts` | JSON Schemas (templates, rules, procedures, requirements, telemetry batch, domain events, assurance record), TS types, validator, content tests |
| `packages/assurance-core` | Deterministic logic: rule engine, anomaly persistence, telemetry quality, verification and outcome, status model, template instantiation, procedure readiness, FSM checklist mapping, record sealing |
| `db` | Prisma schema and migrations for the `assurance` schema, PGlite verifier, data dictionary |
| `content` | DRAFT, illustrative engineering content: AHU and CHW pump templates, 12 rules, 4 procedures, 4 requirements, examples |
| `docs/maintenance-assurance` | Phase 1 documents 01–18 |

```bash
pnpm install
pnpm verify        # type-check + all tests + DB verification + prisma validate
pnpm demo          # walk one AHU through a full assurance cycle with the real engine
```

**Engineering safety.** No file here contains an approved engineering limit, interval or OEM value. Rules and procedures reference per-asset values that must be entered from OEM documentation and approved by an HVAC engineer; until then the engine reports NOT_EVALUABLE. Sensors and gateways must be installed by qualified personnel with appropriate isolation and protection.
