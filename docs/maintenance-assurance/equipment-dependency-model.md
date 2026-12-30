# Equipment dependency model

`asset_dependencies` is directed: **upstream supplies downstream**. Examples: chiller → CHW pump → AHU cooling coil; cooling tower → condenser water → chiller; electrical board → fans.

| Field | Values |
|---|---|
| `dependencyType` | CHILLED_WATER, CONDENSER_WATER, HOT_WATER, POWER, CONTROL, … |
| `description`, `status`, `effectiveFrom`, `effectiveTo`, `createdBy` | |

Rules:

- No self-dependency (DB check).
- **No cycles.** `wouldCreateCycle()` checks first, under a tenant advisory lock, and a DB trigger repeats the check recursively for ACTIVE dependencies.
- Ending a dependency keeps its history.

## How it is used

`affectedAreas(graph, asset, at)` walks breadth-first from the asset through live dependencies. Every area served by the asset is DIRECT. Every area served by something downstream is INDIRECT, with the path of asset tags. `downstreamAssets()` lists what fails with the asset. This is how a fault on a shared chilled-water pump shows every zone of every AHU behind it (demo scenario 6).

API: `POST /api/asset/v1/assets/:id/dependencies` (`{ downstreamAssetId, dependencyType }`), `POST dependencies/:id/end`.
