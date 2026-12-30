# Equipment–area relationships

`asset_area_services` is many-to-many. One AHU can serve several zones, and one zone can be served by several units.

| Field | Values |
|---|---|
| `serviceType` | COOLING, HEATING, VENTILATION, HUMIDITY, PRESSURISATION, … (free key) |
| `role` | PRIMARY, BACKUP, SHARED, SUPPLEMENTARY (declared by people) |
| `coverage` | FULL or PARTIAL |
| `status`, `effectiveFrom`, `effectiveTo` | only live links count |
| `responsibleEngineer`, `notes`, `createdBy` | |

Rules:

- The asset and the area must be in the same tenant (DB trigger `assurance_context_link_tenant`) and the same facility (service check).
- One live link per (asset, area, service). An ended link can be reactivated.
- Ending a link sets INACTIVE and an end date. History is kept, and the change is audited.

**Alternative supply** is *declared*: another live asset linked to the same area with the same service, and not itself dependent on the failing asset. The engine never judges whether a backup can actually carry the load. It reports what people recorded.

API: `POST /api/asset/v1/assets/:id/areas`, `POST area-links/:id/end`. Screen: `/assets/:id/context`.
