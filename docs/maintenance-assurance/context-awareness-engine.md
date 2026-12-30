# Context awareness engine

`context-awareness.ts` holds pure functions over a `ContextGraph` (assets, areas with their effective schedules, service links, dependencies) that asset-service loads per tenant (`ContextService.graph`).

| Function | Answers |
|---|---|
| `affectedAreas(g, asset, at)` | which areas a condition on this asset affects: DIRECT, or INDIRECT through dependencies with the path, the service types, and the declared alternative servers |
| `downstreamAssets(g, asset, at)` | what depends on this asset |
| `operationalImpact(affected, at, opts)` | per area: occupancy now, active or not, and impact from the area's assessed criticality (LOW→LOW, MEDIUM→MODERATE, HIGH→HIGH, CRITICAL→SEVERE, none→UNKNOWN). Overall: the highest known impact, whether all areas are out of use, whether any is compliance-critical, whether every area has a declared alternative |
| `contextPriority(severity, impact, policy)` | see [contextual priority](contextual-priority-management.md) |
| `requirementInForce`, `areaCompliance`, `areaRestoration` | area requirements and condition |
| `wouldCreateCycle` | dependency loop check |

**Missing context is reported, not filled in** (principle 23): an area without criticality has UNKNOWN impact, an asset serving nothing has impact NONE with the reason "no served area is recorded", and occupancy without a schedule is unknown.

## Contextual equipment profile

`GET /api/asset/v1/assets/:id/context` returns what the asset serves (live or not), what it depends on and supplies, its own schedules, the affected areas with their impact now, the context policy in force and the condition of the directly served areas. `GET …/context-evaluation?severity=&at=` gives the evaluation for one severity. Screen: `/assets/:id/context`, which also shows the asset's assurance history.

## Equipment outcome vs area condition (scenario 7)

`areaRestoration(equipmentOutcome, checks)` keeps the two facts apart. The equipment may be restored while the area is still out of its requirement (another unit, load, building fabric, controls). That gives AREA_NOT_RESTORED next to the equipment classification, never instead of it. On the record, `POST …/records/:id/area-check` keeps one non-blocking AREA_REQUIREMENT_NOT_MET exception per area, and finalization seals the area state into the snapshot.

Internal endpoints (service tokens only): `GET /v1/internal/assets/:id/context-evaluation`, `/v1/internal/assets/:id/area-compliance?since=&recordId=`, `/v1/internal/assets-summary?ids=`.
