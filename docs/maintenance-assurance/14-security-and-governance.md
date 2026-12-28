# 14. Security and governance

**Status:** Schema-design completed; database-level controls Fully implemented and verified (approval CHECKs, immutability, append-only, segregation of duties, sealing). Service-level controls (guards, gateway auth, storage policies): Not started.

## 1. Roles (assurance-scoped, layered on FSM RBAC)

The FSM role enum (`super_admin … customer`) is unchanged. Assurance roles are granted in `assurance.user_assurance_roles` per tenant, optionally per facility, with grant/revoke history (ADR-009).

| Role | Can | Cannot |
|---|---|---|
| TECHNICIAN | Perform assigned inspections; record responses, measurements, evidence; submit | Verify; approve anything; change configuration |
| MAINTENANCE_SUPERVISOR | Approve/reject recommendations; verify/reject/return work **performed by others**; set maintenance intervals where tenant policy allows | Approve limits or acceptance thresholds; resolve INCONCLUSIVE outcomes |
| HVAC_ENGINEER | Author and approve (others') limits, settings, rules, procedures, specifications; engineering review; resolve INCONCLUSIVE with justification | Approve own authored content; verify or resolve own work |
| FACILITY_MANAGER | View all; acknowledge anomalies; manage structure, schedules, criticality (with rationale); receive reports | Change engineering values |
| SYSTEM_ADMIN | Provision gateways, devices, data points, mappings; grant roles | Approve engineering content (unless also HVAC_ENGINEER) |
| SYSTEM (service identity) | Compute outcomes; seal records | Anything requiring human judgement |

A `HVAC_ENGINEER` grant records competency evidence (`competency_note`, e.g. registration). The grant itself is a governed configuration change.

## 2. Segregation of duties (enforced twice)

| Rule | Service (`status.ts`) | Database |
|---|---|---|
| Author ≠ approver | Approval API | CHECK `approvals_not_self` |
| Performer ≠ verifier / resolver | `checkVerificationTransition`, `checkOutcomeTransition` | `performed_by` stored on the record for audit |
| Outcome set only by engine (or engineer for INCONCLUSIVE with ≥ 20-char justification) | `checkOutcomeTransition` | History in append-only `assurance_record_events` |

## 3. Integrity and auditability

- **Immutable approved content** (rule/procedure/requirement/template versions, limit sets, settings, sensor configurations, environmental requirements): trigger allows only APPROVED → SUPERSEDED → RETIRED and end dates; no deletes.
- **Append-only history**: approvals, record events, configuration changes, verification evaluations, inspection responses/measurements (corrections are new revisions), calibrations, criticality assessments, evidence.
- **Hash chains**: `configuration_changes` (per tenant, `seq`) and `assurance_record_events` (per record) store `prev_hash` and `entry_hash = sha256(prev | canonical(entry))`; `verifyAuditChain` detects edits and deletions (tested).
- **Sealed records**: canonical-JSON SHA-256 of the snapshot; database blocks any update or delete afterwards; "verify integrity" recomputes it.
- **Evidence**: SHA-256 computed **server-side** on upload/import (client-supplied hashes are checked, not trusted); stored in GCS under a tenant prefix with object versioning / retention lock (bucket policy to be set in Phase 2).
- Canonical JSON: sorted keys, `JSON.stringify` numbers. Not full RFC 8785 (documented in `canonicalJson`); acceptable because the same implementation produces and verifies. Switch to RFC 8785 before exposing hashes to third parties for independent verification.

## 4. Authentication

| Client | Mechanism |
|---|---|
| Users | Existing Auth0 RS256 / HS256 JWT via `packages/auth-client` `JwtAuthGuard`; tenant from token |
| Services | `mintServiceToken` (2-min JWT, `company_id`) |
| Gateways | Per-gateway credential, shown once at provisioning, stored as SHA-256 (`gateways.credential_hash`); rotation and revocation via SYSTEM_ADMIN; rate-limited per gateway; bound to one tenant and facility. mTLS with per-device certificates is the target once the issuing process exists (ADR-005). |

### Secure MQTT (implemented in Phase 2 Milestone 1, ADR-025 to ADR-027)

MQTT now runs next to HTTPS; the implementation and its verification are in [20-iot-foundation-mqtt.md](20-iot-foundation-mqtt.md) §2 and §9. It meets the requirements below with one deviation: topics carry a version segment (`hvactor/v1/<companyId>/<gatewaySerial>/<channel>`), and a gateway also publishes its own `status` and subscribes to its own `ack`. Gateways use per-gateway credentials over TLS; client certificates remain the target.

The requirements set in Phase 1 were: if MQTT is added later (for example for sites that already run a broker), the requirements are: TLS 1.2+ only (port 8883), per-gateway client certificates or per-gateway credentials (hashed at rest), broker ACLs restricting each gateway to publish only on `hvactor/<companyId>/<gatewayId>/telemetry` and subscribe to nothing except its own config topic, no anonymous access, QoS 1 with the same `batchId` idempotency, and a bridge that validates the same `hvactor.telemetry.batch/v1` schema before writing. The Mosquitto configuration on the unmerged `failure-prediction-alert-system` branch must not be reused without this hardening.

## 5. Tenant isolation

Every table has `company_id` (catalogue rows may be NULL = platform). Every query is scoped by the JWT tenant in a repository layer. Gateways can only write data points registered to their own gateway. Postgres RLS is **not** used by the FSM services today (they connect as a service role through Prisma); assurance follows the same pattern for consistency, with RLS as a hardening option recorded in ADR-012.

## 6. OT / site security

- Gateway is outbound-only (HTTPS 443); no inbound ports; remote management through the vendor's outbound channel only.
- Field-bus access is **read-only**: Modbus write function codes and BACnet WriteProperty disabled in the agent; the agent is configured with an explicit allow-list of registers/objects.
- The gateway sits on the OT/BMS segment agreed with site IT; it never bridges OT to the corporate LAN.
- Physical installation by qualified personnel under permit-to-work, with isolation and appropriate electrical protection (see 03).

## 7. Data protection

- Telemetry and equipment data are operational, not personal. Personal data: user ids, names on records, technician signatures, photos (which may show people). Retention of photos and signatures follows the tenant's contract; faces in photos are the technician's responsibility to avoid (UI hint).
- Retention: telemetry by approved per-tenant period (partition drop); rollups longer; assurance records and their evidence for the contractual/regulatory evidence period (default: indefinite until a policy is approved, no automatic deletion).
- Secrets: only in Cloud Run env / Secret Manager, never in content or the repo.

## 8. Engineering values: who may change what

Technicians cannot create, edit or approve limits, settings, rules, procedures or acceptance criteria: no endpoint accepts these from the TECHNICIAN role, the procedure builder is ENG-only, and approved rows are immutable in the database. A technician who disagrees with a limit raises a finding or comment; changing it requires a new DRAFT version authored by an engineer and approved by another engineer. The inspection form accepts out-of-limit measurements (the engine judges them) but rejects out-of-sensor-range entries.

## 9. Data validation and data quality monitoring

- Input validation at every boundary: JSON Schema for documents and batches, DTO validation for API bodies, unit equality checks, database CHECKs as the last line.
- Per-reading quality (07 §2) is stored with flags. Monitored continuously: share of BAD/UNCERTAIN per data point (24 h), staleness of MANDATORY slots, sequence gaps per data point, clock-sync state per gateway, ingest lag, NOT_EVALUABLE rate per rule with reasons. Thresholds for these operational alerts are tenant settings (not engineering limits) and start as informational.

## 10. Sensor calibration records

`sensor_calibrations` (append-only): device/data point, date, due date, method, PASS / ADJUSTED / FAIL, as-found and as-left values, certificate as an evidence item, performer. A reading from a data point past its calibration due date is UNCERTAIN; a FAIL calibration sets the data point's readings BAD from the as-found date until a passing calibration, and any assurance record that used those readings in that period gets a caveat (Phase 2 logic). Portable instruments (`measurement_instruments`) carry `calibration_valid_until`; measurements taken with an out-of-calibration instrument are accepted but the criterion records a caveat.

## 11. Secure document access

OEM manuals, datasheets, certificates and evidence live in GCS (MinIO in dev) under `<companyId>/assurance/...`. Access only through short-lived signed URLs issued by the assurance service after an authorization check; no public buckets; objects are never served by guessable paths. Controlled copies of references have a SHA-256 recorded so a decision can cite the exact document version. Licensing: OEM and standards documents are stored only where the tenant has the right to store them; HVACtor platform content cites standards by number and clause and does not reproduce their text.

## 12. Backup and recovery

- The assurance schema lives in the same Supabase project, so it is covered by the project's existing backups / point-in-time recovery. Retention of those backups must be checked against the evidence-retention requirement before go-live (open item).
- Object storage: bucket versioning and a retention policy on the evidence prefix, so a deleted or overwritten evidence object can be recovered and the stored SHA-256 still verifies.
- Recovery test before the pilot: restore to a scratch project, run `verifyAuditChain` over record events and configuration changes, and verify a sample of sealed snapshot hashes and evidence hashes.
- Gateway buffers cover cloud or network outages; buffer size per site sets the maximum tolerated outage (to be agreed per site).
- RPO/RTO targets: Awaiting decision (business owner).

## 13. AI governance

AI never sets, defaults or approves engineering values or statuses (ADR-006). AI-assisted text is labelled, never the explanation of record. Uses go through `packages/ai` (existing guard and usage accounting). Only APPROVED knowledge is retrievable.

## 14. Change governance

Every governed change (content version, limit, setting, mapping, role grant, sensor configuration) writes `configuration_changes` with before/after, actor, roles and reason. Content releases are reviewed as code (JSON in git, schema + integrity tests in CI) **and** approved in the product by an engineer before use.
