# 12. Overall system architecture

**Status:** Schema-design completed. Components marked (built) exist in this repo and are tested; everything else is specified.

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
