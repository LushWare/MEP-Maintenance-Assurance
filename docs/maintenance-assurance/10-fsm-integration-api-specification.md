# 10. FSM integration and API specification

**Status:** Schema-design completed (boundaries, adapter port, endpoint contracts, event contracts). Event and payload schemas: Fully implemented (JSON Schema + tests). Service endpoints and adapter: Not started (Phase 2, weeks 3–11). *Update, Phase 4 Milestone 5:* the work-order part of the adapter (create, find by tag, read, raise priority, customer location) and its endpoints are built; see [fsm-integration.md](fsm-integration.md). The paths there supersede E10 and E22 below: approval and creation are separate steps (`/v1/work-orders/requests`), and the push is `POST /v1/fsm/events`, which only triggers a read-back. Checklist templates, checklist completions and photos are still to come. *Update, Milestone 6:* the job description links to the record page when `ASSURANCE_WEB_URL` is set, and the link detail returns the pinned procedure version, its acceptance criteria and the inspections; see [procedure-integration.md](procedure-integration.md).

## 1. Boundary: what the assurance engine does and does not do

The FSM remains the system of record for customers, sites/addresses, equipment register, jobs, scheduling, crews, invoicing and photos. The assurance service **does not** schedule, dispatch, invoice or keep its own job list. It owns engineering configuration, telemetry, rules and anomalies, recommendations, inspections-as-evidence, verification, outcomes and sealed records, and it links to FSM objects by id.

| Capability (brief) | Owner | How |
|---|---|---|
| Retrieve equipment records | FSM (crm) | Adapter `getEquipment` → crm-service |
| Synchronise equipment identifiers | Assurance | `assets.fsm_equipment_id` (unique per tenant); asset created by "enable assurance" |
| Retrieve facility and location | FSM (crm customers/addresses) + assurance (facility/building/area) | Adapter `getLocation`; assurance facility links `customer_id`, `address_id` |
| Associate equipment with assurance records | Assurance | `assurance_records.asset_id` → asset → `fsm_equipment_id` |
| Generate maintenance recommendations | Assurance | Engine → `maintenance_recommendations` |
| Create work orders | FSM (jobs) | Adapter `createWorkOrder` after supervisor approval |
| Update work order priority | FSM (jobs) | Adapter `updatePriority` (from assurance UI or when anomaly severity escalates; supervisor action) |
| Retrieve work order status | FSM (jobs) | Adapter `getStatus` → `executionFromFsm()` |
| Retrieve assigned technician | FSM (jobs/scheduling) | Adapter `getAssignment` (`crewUserIds`, lead) → `assurance_records.performed_by` |
| Associate records with work orders | Assurance | `fsm_work_order_links` |
| Transfer digital inspection procedures | Assurance → technician app (native) or FSM checklist (fallback) | Inspection API / `toFsmChecklist()` → job template per procedure version |
| Retrieve inspection completion, responses, evidence, technician completion | Assurance (native) or FSM (fallback) | Inspection API; fallback `getChecklistCompletions`, `getPhotos` |
| Previous maintenance / historical work orders | FSM (jobs) | Adapter `listJobsForEquipment` |
| Relate history to condition trends | Assurance | History endpoint overlays FSM jobs and assurance records on telemetry |

## 2. Service, auth and conventions

- Service `apps/assurance-service` (NestJS), port **3010** (proposed; confirm free on `origin/main`), Nginx `location /api/assurance/` → service. Prefix **`/api/assurance/v1`**.
- **Authentication.** Users: existing `JwtAuthGuard` (`packages/auth-client`, Auth0 RS256 or HS256). Services: `mintServiceToken` / `serviceAuthHeaders`. Gateways: `Authorization: Gateway <gatewayId>:<secret>` checked against `gateways.credential_hash` (SHA-256, constant-time compare); mTLS later (ADR-005).
- **Authorization.** FSM role via `RolesGuard` (`company_admin`, `office_manager`, `dispatcher`, `technician`; `super_admin` for platform content) **and** assurance role via a new `AssuranceRoleGuard` reading `user_assurance_roles` (facility-scoped grants respected). Tenant = JWT `company_id`; every query scoped.
- **Validation.** DTOs with class-validator (house standard); documents (procedures, rules, batches) validated with the JSON Schemas in `@tscrm/assurance-contracts` (Ajv strict). Units must equal the parameter's canonical unit.
- **Errors.** `{"error":{"code","message","details","requestId"}}`. Codes: `VALIDATION_FAILED` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `SEGREGATION_OF_DUTIES` 403, `NOT_FOUND` 404, `CONFLICT` 409 (version / idempotency mismatch), `TRANSITION_NOT_ALLOWED` 409, `NOT_ISSUABLE` 422 (readiness gaps in `details`), `FSM_UNAVAILABLE` 502 (adapter failure; safe to retry), `RATE_LIMITED` 429.
- **Idempotency.** All POST/PUT accept `Idempotency-Key` (required on the endpoints marked ✱). Stored in `idempotency_keys` with request SHA-256 for 24 h: same key + same body → original response; same key + different body → 409. Inspection mutations are also idempotent by `clientMutationId`; telemetry by `batchId` and (data point, timestamp).
- **Concurrency.** Mutable resources return `version`; updates send `If-Match: <version>`; mismatch → 409.
- **Audit.** Every mutation of governed data writes a hash-chained `configuration_changes` entry; every record status change writes an `assurance_record_events` entry; FSM-facing mutations also write the existing `activity-log` entry so they appear in the FSM's activity feed.
- Pagination `?cursor=&limit=` (≤ 200). Times ISO-8601 UTC. Units canonical; `?units=display` converts for display.

## 3. Endpoint catalogue

✱ = `Idempotency-Key` required. Roles: TECH, SUP, ENG, FM, ADMIN (= SYSTEM_ADMIN), ANY (any assurance role).

| # | Method & URL | Purpose | Roles |
|---|---|---|---|
| E1 | `GET /v1/equipment/:fsmEquipmentId` | FSM equipment + location + assurance profile (if any) | ANY |
| E2 | `POST /v1/assets` ✱ | Enable assurance on an FSM equipment record (instantiate template) | ADMIN, ENG |
| E3 | `GET /v1/assets` · `GET /v1/assets/:id` | List / detail with condition, slots, limit status | ANY |
| E4 | `GET /v1/assets/:id/readiness?procedureKey=` | Procedure readiness gaps | ANY |
| E5 | `POST /v1/assets/:id/specifications` ✱ · `POST /v1/parameters/:id/limit-sets` ✱ · `POST /v1/assets/:id/settings` ✱ | Create DRAFT engineering values | ENG (SUP for interval settings if tenant policy allows) |
| E6 | `POST /v1/approvals` ✱ | Approve/reject a governed subject | ENG (≠ author) |
| E7 | `POST /v1/telemetry/batches` | Ingest gateway batch | Gateway credential |
| E8 | `GET /v1/assets/:id/telemetry` | Series (raw or rollup) with quality | ANY |
| E9 | `GET /v1/anomalies` · `POST /v1/anomalies/:id/acknowledge` ✱ | Anomalies / acknowledge | ANY / SUP, ENG, FM |
| E10 | `GET /v1/recommendations` · `POST /v1/recommendations/:id/approve` ✱ · `/reject` ✱ | Approval queue; approve creates record + FSM job | SUP |
| E11 | `PATCH /v1/records/:id/priority` ✱ | Change priority (propagates to FSM job) | SUP |
| E12 | `GET /v1/records/:id` · `GET /v1/records?assetId=&status=` | Record with statuses, timeline, links | ANY |
| E13 | `GET /v1/records/:id/inspection` | Frozen rendered form | TECH (assigned), SUP, ENG |
| E14 | `PUT /v1/inspections/:id/responses/:stepKey` · `PUT …/measurements/:measurementKey` | Append response/measurement revision | TECH (assigned) |
| E15 | `POST /v1/inspections/:id/evidence` ✱ | Register evidence (upload or link FSM photo) | TECH (assigned) |
| E16 | `POST /v1/inspections/:id/submit` ✱ | Submit → evaluation | TECH (assigned) |
| E17 | `POST /v1/records/:id/verification` ✱ | VERIFIED / REJECTED / INCOMPLETE | SUP, ENG (not performer) |
| E18 | `POST /v1/records/:id/engineering-review` ✱ | Review or resolve INCONCLUSIVE | ENG (not performer) |
| E19 | `GET /v1/records/:id/snapshot` · `POST /v1/records/:id/verify-integrity` | Sealed snapshot / recompute hash | ANY |
| E20 | `GET /v1/assets/:id/history?from=&to=` | FSM jobs + assurance records + condition trend markers | ANY |
| E21 | `GET /v1/dashboard/summary` | Dashboard counts | FM, SUP, ENG |
| E22 | `POST /v1/internal/fsm-events` | Job status change notification from job-service (when available) | Service token |
| E23 | Provisioning: `/v1/gateways`, `/v1/devices`, `/v1/data-points`, `/v1/data-points/:id/mappings` | IoT setup | ADMIN |
| E24 | Context: `/v1/facilities`, `/v1/buildings`, `/v1/areas`, `/v1/schedules`, `/v1/areas/:id/requirements`, `/v1/criticality-assessments` | Context setup | FM, ADMIN (requirements approved by ENG) |
| E25 | Content: `/v1/content/{templates,rules,procedures,requirements}` | List/version/import content | ENG (import: `super_admin` for platform rows) |

## 4. Detailed contracts (integration-critical endpoints)

### E2 `POST /v1/assets` ✱: enable assurance on FSM equipment

- **Request:** `{ "fsmEquipmentId": "…", "facilityId": "…", "buildingId": "…"?, "templateKey": "AHU.CHW.DRAW_THROUGH.SINGLE_FAN", "templateVersion": "0.1.0", "configuration": {"fan_drive":"BELT",…}, "assetTag": "AHU-001", "name": "…", "componentLabels": {…}?, "excludeComponents": [ … ]? }`
- **Response 201:** `{ "id", "assetTag", "configuration", "components":[…], "parameters":[{"key","unit","limitStatus":"UNCONFIGURED"}], "mandatorySlotKeys":[…], "settings":[{"key","status":"UNCONFIGURED"}], "version": 1 }`
- **Validation:** equipment exists in crm for this tenant (adapter E1; 404 otherwise); not already enabled (409); template version usable (DRAFT allowed only with `simulation: true` in non-production tenants); configuration valid (`instantiateTemplate` errors → 400 with problems).
- **Errors:** 400, 403, 404, 409, 502 (crm unavailable).
- **Audit:** `configuration_changes` (entity `asset`, action `ENABLED`); activity-log entry on the FSM equipment.

### E7 `POST /v1/telemetry/batches`: gateway ingestion

- **Request:** `hvactor.telemetry.batch/v1` (≤ 5,000 readings; [schema](../../packages/assurance-contracts/schemas/telemetry-batch.schema.json)).
- **Response 202:** `{ "batchId", "accepted": 6, "rejected": 1, "duplicates": 0, "rejections": [{"index": 6, "dataPointId": "…", "flags": ["UNMAPPED"]}] }`; **200** with the original counts if the `batchId` was already processed.
- **Validation:** schema; gateway credential; every `dataPointId` belongs to this gateway (else rejected `UNMAPPED`); per-reading `assessReading()`. BAD readings are stored with flags (not dropped) unless the data point is unknown.
- **Errors:** 400 (schema), 401 (credential), 413 (> 5,000), 429.
- **Idempotency:** `telemetry_ingest_batches (gateway_id, batch_id)` + telemetry PK.
- **Audit:** batch ledger row; no per-reading audit (volume).

### E10 `POST /v1/recommendations/:id/approve` ✱: approve and create the work order

- **Request:** `{ "priority": "NORMAL", "dueBy": "2026-12-05", "comment": "…", "fsm": { "jobTypeId": "…"?, "notes": "…"? } }`
- **Response 201:** `{ "recommendationId", "assuranceRecord": {"id","recordNumber","executionStatus":"NOT_STARTED"}, "workOrder": {"fsm":"HVACTOR","jobId","jobNumber"} }`
- **Validation:** status PROPOSED (409 otherwise); readiness of the requirement's procedure for the asset has no blocking gaps (422 `NOT_ISSUABLE` with gaps); actor holds SUP for the asset's facility.
- **Behaviour:** one transaction creates the assurance record (procedure version frozen) and an `fsm_work_order_links` row with a generated `idempotency_key`; the adapter call `createWorkOrder` uses that key; on adapter failure the record stays with link status `PENDING_CREATE` and a retry job re-sends with the same key (no duplicate jobs).
- **Errors:** 403, 404, 409, 422, 502.
- **Audit:** record events `CREATED`, `WORK_ORDER_REQUESTED`, `WORK_ORDER_CREATED`; outbox `WorkOrderCreated`; FSM activity-log on the job.

### E11 `PATCH /v1/records/:id/priority` ✱

- **Request:** `{ "priority": "HIGH", "reason": "Vibration rising" }` with `If-Match`. **Response 200:** `{ "priority", "fsmSynced": true }`.
- **Validation:** execution not COMPLETED/CANCELLED; reason required. **Behaviour:** adapter `updatePriority`; FSM remains the source for scheduling consequences. **Audit:** record event `PRIORITY_CHANGED`.

### E14 `PUT /v1/inspections/:id/measurements/:measurementKey`

- **Request:** `{ "clientMutationId": "uuid", "value": 104, "unit": "Pa", "method": "MANUAL_INSTRUMENT", "instrumentId": "…", "uncertainty": 5?, "measuredAt": "…", "operatingConditionConfirmed": true, "telemetryWindow": {"start","end"}? }`
- **Response 200:** `{ "measurementKey", "revision": 2, "accepted": true }` (a replay of the same `clientMutationId` returns the original revision).
- **Validation:** inspection IN_PROGRESS and assigned to the caller; key exists in the frozen form; unit equals the step's unit; instrument calibration valid at `measuredAt` (otherwise accepted but flagged, and the criterion using it records a caveat); value within the instrument range if known; TELEMETRY_WINDOW method → server computes the value from telemetry (client value ignored).
- **Errors:** 400, 403, 404, 409 (inspection not editable). **Audit:** append-only row (revision), no update.

### E16 `POST /v1/inspections/:id/submit` ✱

- **Response 200:** `{ "verificationStatus": "PENDING_REVIEW" | "INCOMPLETE", "missingSteps": [...], "missingEvidence": [...], "openDefects": [...], "outcome": "PENDING_MEASUREMENT", "telemetryWindowEndsAt": "…" }`
- **Behaviour:** freezes inputs, runs `evaluateVerification`, writes `verification_evaluations` (with `inputs_sha256`, engine version), sets statuses through `status.ts` checks, schedules the telemetry-window job, emits `InspectionCompleted`.
- **Errors:** 409 if execution not COMPLETED in the FSM yet (the client may retry after the job is closed), 403.

### E17 `POST /v1/records/:id/verification` ✱

- **Request:** `{ "decision": "VERIFIED" | "REJECTED" | "INCOMPLETE", "comment": "…" }`. **Response 200:** record statuses.
- **Validation:** `checkVerificationTransition` (role, segregation of duties, state). **Errors:** 403 `SEGREGATION_OF_DUTIES`, 409 `TRANSITION_NOT_ALLOWED`. **Audit:** record event + outbox `MaintenanceVerified`.

### E20 `GET /v1/assets/:id/history?from=&to=`

- **Response:** `{ "jobs": [{ "jobId","jobNumber","status","completedAt","jobType","assuranceRecordId"? }], "records": [{ "id","recordNumber","assuranceStatus","sealedAt" }], "conditionMarkers": [{ "at","kind":"ANOMALY_RAISED|ANOMALY_CLEARED|MAINTENANCE_COMPLETED","ref" }] }`
- **Source:** adapter `listJobsForEquipment(fsmEquipmentId, from, to)` + assurance tables. Jobs without an assurance record are shown as "not assured" history (they never reset time-based requirements).

### E22 `POST /v1/internal/fsm-events`

- **Auth:** service token from job-service. **Request:** `{ "type": "job.status_changed", "jobId", "status", "occurredAt", "crewUserIds": [...] }`. **Idempotency:** `(jobId, status, occurredAt)`. Until job-service emits these, the assurance service polls `getStatus` for open links every few minutes.

## 5. FSM adapter (port)

```ts
export interface FsmAdapter {
  getEquipment(companyId: string, fsmEquipmentId: string): Promise<{ id: string; type: string; brand?: string; model?: string; serialNo?: string; customerId: string; addressId?: string; installDate?: string } | null>;
  getLocation(companyId: string, customerId: string, addressId?: string): Promise<{ customerName: string; address?: string; geo?: { lat: number; lng: number } }>;
  createWorkOrder(input: {
    companyId: string; idempotencyKey: string;
    fsmEquipmentId: string; customerId: string; addressId?: string;
    title: string; description: string; priority: 'LOW' | 'NORMAL' | 'HIGH' | 'EMERGENCY';
    jobTypeId?: string; templateId?: string; tags: string[]; // 'assurance', 'mar:<recordNumber>'
  }): Promise<{ fsm: 'HVACTOR' | 'EXTERNAL'; jobId: string; jobNumber?: string; workOrderId?: string }>;
  updatePriority(companyId: string, jobId: string, priority: 'LOW' | 'NORMAL' | 'HIGH' | 'EMERGENCY'): Promise<void>;
  getStatus(companyId: string, jobId: string): Promise<{ status: string; updatedAt: string }>;
  getAssignment(companyId: string, jobId: string): Promise<{ leadUserId?: string; crewUserIds: string[]; scheduledStart?: string }>;
  ensureChecklistTemplate(companyId: string, procedureVersionId: string, tasks: FsmChecklistTask[]): Promise<{ templateId: string }>;
  getChecklistCompletions(companyId: string, jobId: string): Promise<{ assuranceStepKey?: string; completed: boolean; notes?: string; photoUrl?: string; completedBy?: string; completedAt?: string }[]>;
  getPhotos(companyId: string, jobId: string): Promise<{ photoId: string; kind: string; s3Key: string; takenAt: string; takenBy?: string }[]>;
  listJobsForEquipment(companyId: string, fsmEquipmentId: string, from: string, to: string): Promise<{ jobId: string; jobNumber?: string; status: string; completedAt?: string; jobTypeName?: string }[]>;
}
```

### HVACtor-native implementation (MVP)

| Adapter call | Existing FSM endpoint / table |
|---|---|
| `getEquipment`, `getLocation` | crm-service equipment, customer and address endpoints (service token) |
| `createWorkOrder` | `POST /jobs` (accepts `equipmentId`, `templateId`, `priority`, `tags`) |
| `updatePriority` | `PATCH /jobs/:id` (priority) |
| `getStatus`, `getAssignment` | `GET /jobs/:id` (status, `crewUserIds`) + `JobStatusHistory` |
| `ensureChecklistTemplate` | `/trade/job-types/:id/templates` + `/tasks`: one template **per procedure version**, never edited afterwards (ADR-014) |
| `getChecklistCompletions` | `/work-orders` task completions (notes parsed by `parseChecklistMeasurement`) |
| `getPhotos` | `jobs.job_photos` via job-service; imported as `evidence_items` with server-computed SHA-256 and `fsm_job_photo_id` |
| `listJobsForEquipment` | `GET /jobs?equipmentId=` |

Verified on `origin/main` (`apps/job-service/src/jobs/jobs.controller.ts`): `GET /jobs` (with `equipmentId` filter), `GET /jobs/:id`, `POST /jobs`, `PUT /jobs/:id`, `PATCH /jobs/:id`, `PATCH /jobs/:id/status`. Payload details to be confirmed when the adapter is built. **job-service has no `Idempotency-Key` handling today**, so the adapter first lists `GET /jobs?equipmentId=` and looks for a job tagged `mar:<idempotency key>` before creating one (as built in Milestone 5; `search` does not cover tags) (best effort; a narrow race remains). The preferred fix is an additive idempotency change in job-service (roadmap weeks 9–11).

### External FSM (overlay mode): Deferred

Same port, implemented over the partner-API / MEP canonical model (`apps/partner-api/src/v1/actions/mep-canonical.ts`, approved writes with `X-Approval-Grant`). Needs the external connector SDK.

## 6. Event contracts

Ten CloudEvents types (`hvactor.assurance.*.v1`), schema [domain-event.schema.json](../../packages/assurance-contracts/schemas/domain-event.schema.json), examples [domain-events.illustrative.json](../../content/examples/domain-events.illustrative.json), described in 07 §5. Outbound to partners: forward `AssuranceOutcomeGenerated` and `AnomalyDetected` as partner webhooks by adding `PartnerEventType` values in partner-api (Deferred, additive). Inbound from FSM: `job.status_changed` (E22) when available.

## 7. Technician app integration (Phase 2)

Inspection component inside `apps/technician-app/app/job/[id].tsx` for jobs tagged `assurance`: renders E13, writes E14–E16 through an MMKV-backed outbox replayed with `clientMutationId`, uploads photos with SHA-256. Fallback until then: FSM checklist (06 §5).
