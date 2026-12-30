# 12. Overall system architecture

**Status:** Schema-design completed. Components marked (built) exist in this repo and are tested; everything else is specified. Section 3.1 shows the end-to-end flow as built through Phase 4.

## 1. Context

```mermaid
flowchart TB
  subgraph Users
    TECH["Technician\n(technician-app, Expo)"]
    SUP["Maintenance supervisor\n(admin-dashboard)"]
    ENG["HVAC engineer\n(admin-dashboard)"]
    FM["Facility manager / client\n(admin-dashboard, customer-portal)"]
  end
  subgraph Site
    SENS["Sensors / VFDs / BMS"] --> GW["Edge gateway"]
  end
  subgraph HVACtor["HVACtor platform (GCP Cloud Run, asia-northeast3)"]
    NGINX["Nginx gateway\n/api/<service>/"]
    AS["assurance-service :3010\n(NestJS, new)"]
    JOBS["job-service :3002"]
    CRM["crm-service :3001"]
    PART["partner-api :3009"]
    REDIS[("Redis / BullMQ\npackages/queue")]
    PG[("Supabase Postgres 17\nschemas: crm, jobs, …, assurance (new)")]
    OBJ[("MinIO / GCS\nevidence, references")]
    AI["packages/ai gateway\n(assistive only)"]
  end
  GW -- "HTTPS batches" --> NGINX
  TECH & SUP & ENG & FM --> NGINX
  NGINX --> AS & JOBS & CRM & PART
  AS -- "service token" --> JOBS
  AS -- "service token" --> CRM
  AS --> PG
  AS --> OBJ
  AS <--> REDIS
  JOBS --> PG
  CRM --> PG
  AS -. "explanations, search (deferred)" .-> AI
  PART -. "overlay FSMs (deferred)" .- EXT["External FSM / MEP platform"]
```

## 2. Inside the assurance service (modules, not microservices)

```mermaid
flowchart LR
  subgraph assurance-service
    API["HTTP controllers\n/api/assurance/v1"]
    ING["telemetry-ingestion"]
    CM["condition-monitoring\n(worker)"]
    PLAN["maintenance-planning"]
    FSMI["fsm-integration\n(FsmAdapter)"]
    INSP["inspections"]
    VER["verification"]
    CFG["configuration & approvals"]
    OUT["outbox relay"]
  end
  CORE["@tscrm/assurance-core\n(pure logic, built)"]
  CONTR["@tscrm/assurance-contracts\n(schemas, types, built)"]
  DBP["@tscrm/assurance-db\n(Prisma, migrations, built)"]
  API --> ING & PLAN & INSP & VER & CFG
  ING --> CORE
  CM --> CORE
  VER --> CORE
  INSP --> CORE
  PLAN --> FSMI
  ING & CM & PLAN & INSP & VER & CFG --> DBP
  OUT --> Q[("BullMQ assurance-events")]
  Q --> CM & VER & PLAN
  CORE --> CONTR
```

One deployable service with internal modules (ADR-001). The decision logic is a framework-free library, so it is tested without a database and can be reused by a worker, a CLI test bench or another FSM adapter. Condition monitoring runs as a BullMQ worker in the same codebase, scalable separately on Cloud Run if needed.

## 3. Main flow, end to end

```mermaid
sequenceDiagram
  autonumber
  participant G as Gateway
  participant A as assurance-service
  participant S as Supervisor
  participant J as job-service
  participant T as Technician
  participant E as Engineer
  G->>A: telemetry batches
  A->>A: quality → rules → anomaly (persistence) → recommendation (PROPOSED)
  A-->>S: approval queue
  S->>A: approve recommendation
  A->>J: POST /jobs (equipmentId, template, tags, Idempotency-Key)
  J-->>A: jobId
  T->>J: job status ON_SITE … COMPLETED
  T->>A: inspection responses, measurements, evidence, submit
  A->>A: evaluateVerification → PENDING_REVIEW
  S->>A: verify (segregation of duties)
  A->>A: telemetry window completes → outcome
  alt UNSUCCESSFUL / INCONCLUSIVE / critical finding
    A-->>E: engineering review
    E->>A: review / resolve with justification
  end
  A->>A: seal snapshot (sha256) → ASSURED / PARTIALLY_ASSURED / NOT_ASSURED
```

### 3.1 The flow as built in Phase 4

The Phase 1 design above put every step in one assurance service. Phase 4 built it on the four services of [19](19-software-architecture.md) (ADR-019). Telemetry, detection, alerts and monitoring after maintenance are in monitoring-service. Recommendations, the FSM work order, the inspection and verification are in assurance-service. The FSM stays the system of record for the work. Details: [phase-4-architecture.md](phase-4-architecture.md), [event-architecture.md](event-architecture.md) and [work-order-synchronization.md](work-order-synchronization.md).

```mermaid
sequenceDiagram
  autonumber
  participant G as Gateway
  participant TS as telemetry-service
  participant M as monitoring-service
  participant A as assurance-service
  participant S as Supervisor
  participant F as FSM job-service
  participant T as Technician
  G->>TS: telemetry batch (Gateway credential)
  TS-->>M: TelemetryReceived
  M->>M: operating mode → rules (threshold, trend, baseline, multi-parameter) → persistence; sensor health
  M->>M: anomaly (classified, confidence) + alert, in one transaction
  M-->>A: AnomalyDetected
  A->>A: recommendation PROPOSED (outcome, path, priority, reasons)
  S->>A: approve recommendation
  A->>F: POST /jobs (tenant workflow: automatic, after a second approval, or manual)
  F-->>A: job status, crew, schedule (poll; push as a hint)
  A-->>M: WorkOrderCreated / WorkOrderStatusChanged (history only)
  T->>A: inspection on the pinned procedure version, evidence, submit
  A-->>M: InspectionCompleted (anomaly ids)
  S->>A: verify
  A-->>M: MaintenanceVerified
  M->>M: observe the condition over the approved window → APPARENTLY_RECOVERED / PERSISTS / RECURRING / INSUFFICIENT_DATA
  S->>M: resolve by maintenance (only after recovery observed AND work verified)
```

Each of these steps has its own status, and none is derived from another (database-schema.md, "Status columns kept apart").

### 3.2 Phase 5: outcome assurance and context

Phase 5 adds no service. It extends three of them ([phase-5-architecture.md](phase-5-architecture.md)):

- **assurance-service.** The inspection now captures pre, post and follow-up measurements with provenance. The record pins the approved acceptance criteria set versions when it opens. Pure `assurance-core` functions decide comparability, compare and classify the outcome (SUCCESSFUL, PARTIALLY_SUCCESSFUL, UNSUCCESSFUL, INCONCLUSIVE, PENDING_VERIFICATION). The review policy sets who approves it (AUTO, SUPERVISOR, ENGINEER, DUAL). Overrides keep the automated result, finalization seals a snapshot, and reopening is a decision that raises a follow-up. Exceptions and effectiveness analytics feed `/assurance`.
- **asset-service.** It holds the facility and area profiles, approved environmental requirements, equipment–area links, dependencies, schedules, area readings and the context priority policy. It answers "what does this equipment affect, now?" (`context-evaluation`, `area-compliance`).
- **monitoring-service.** After commit, it gives each open alert a contextual priority and operational impact with reasons. Severity is never changed, and a CRITICAL condition is never below HIGH.

```mermaid
flowchart LR
  T[Technician: pre / post / follow-up measurements] --> A[assurance-service: comparability → comparison → criteria → classification]
  A --> R[Review policy → decisions → finalize / reopen]
  A -- area-compliance --> S[asset-service: context graph]
  M[monitoring-service: alert] -- context-evaluation --> S
  M --> P[contextual priority beside severity]
  A -- context floor --> Rec[recommendation priority]
```

## 4. Cross-cutting

| Concern | Approach |
|---|---|
| Tenancy | `company_id` on every row and every event; JWT tenant enforced in every query; gateways bound to one tenant and facility. |
| Determinism | All acceptance and safety decisions in `assurance-core`, pure functions of (versioned content, approved values, data). Engine version recorded with each verification evaluation. |
| Traceability | Version ids and hashes of content, limit/setting ids and versions, input hash, sealed snapshot hash. |
| Reliability | Idempotent ingestion and commands, outbox for events, store-and-forward at the edge, NOT_EVALUABLE rather than wrong answers. |
| Observability | Existing Cloud Run logging; metrics to add: ingest lag, rejected readings by flag, stale mandatory slots, NOT_EVALUABLE rate per rule, queue depth. |

## 5. Deployment

Same pipeline as the other NestJS services: container image → Cloud Run (asia-northeast3), env vars `ASSURANCE_DATABASE_URL`, `ASSURANCE_DIRECT_DATABASE_URL`, Redis URL, storage bucket, Auth0/JWT settings; `prisma migrate deploy` on release with the direct URL. Nginx gets one `location /api/assurance/` block in `infrastructure/nginx/nginx.conf` and `nginx.cloud.conf`.
