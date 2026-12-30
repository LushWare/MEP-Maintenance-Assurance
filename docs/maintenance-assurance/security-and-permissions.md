# Security and permissions (Phase 4)

The platform-wide model (roles, segregation of duties, authentication, tenant isolation, OT security, data protection, AI governance) is in [14-security-and-governance.md](14-security-and-governance.md). This page applies it to the Phase 4 capabilities: who may do what, which decisions need a second person, how machines authenticate, and what was tested.

## Roles

Roles come from the Supabase token (`app_metadata.assurance_roles`) and are checked on every endpoint by the `@Roles` guard. They are assurance roles, layered on the FSM's own RBAC. A person can hold several.

| Role | Phase 4 responsibility |
|---|---|
| TECHNICIAN | Acknowledges, comments on and escalates alerts; raises a manual recommendation; does the inspection. Approves nothing. |
| MAINTENANCE_SUPERVISOR | Approves maintenance recommendations; requests, approves, retries and links work orders; verifies inspections; resolves an anomaly by maintenance; sets the alert and recommendation policies. |
| HVAC_ENGINEER | Writes and approves rules, baselines and the post-maintenance policy (never their own); reviews anomalies; decides engineering-review and AI-assisted recommendations; resolves an anomaly by maintenance. |
| FACILITY_MANAGER | Owns the FSM integration settings (workflow, FSM company); approves work orders; sets the alert and recommendation policies. |
| SYSTEM_ADMIN | Gateway credential rotation and MQTT accounts. No engineering or maintenance decisions. |

## Permission matrix (Phase 4 decisions)

✔ = allowed. 4-eyes = allowed, but not for the person who wrote or requested the item (enforced in the service and again in the database).

| Action | Tech | Supervisor | Engineer | Facility mgr |
|---|:-:|:-:|:-:|:-:|
| View anomalies, alerts, condition, lifecycle, sessions | ✔ | ✔ | ✔ | ✔ |
| Acknowledge, assign, comment on, escalate an alert | ✔ | ✔ | ✔ | ✔ |
| Resolve or close an alert | | ✔ | ✔ | ✔ |
| Acknowledge an anomaly | | ✔ | ✔ | ✔ |
| Review an anomaly (confirm, false positive) | | ✔ | ✔ | |
| Evaluate an asset on demand | | ✔ | ✔ | |
| Write a tenant rule version, adopt a platform rule | | | ✔ | |
| Approve or reject a rule version | | | 4-eyes | |
| Calculate a baseline | | | ✔ | |
| Approve or reject a baseline | | | 4-eyes | |
| Propose the post-maintenance policy | | | ✔ | |
| Approve or reject the post-maintenance policy | | | 4-eyes | |
| Raise a manual recommendation | ✔ | ✔ | ✔ | |
| Approve a maintenance recommendation | | ✔ | engineering review only | |
| Change priority or requirement; ask for inspection first | | ✔ | ✔ | |
| Request a work order; link an FSM job; retry; cancel | | ✔ | | ✔ |
| Approve a work-order request (APPROVAL workflow) | | 4-eyes | | 4-eyes |
| Change the FSM integration settings | | | | ✔ |
| Verify or reject an inspection | | ✔ | ✔ | |
| Resolve an anomaly by maintenance | | ✔ | ✔ | |
| Set the alert or recommendation policy | | ✔ | | ✔ |

A technician cannot verify their own work, an author cannot approve their own rule, policy or baseline, and a requester cannot approve their own work-order request. Scenarios 6, 7, 8 and 11 check each of these refusals live.

## Machine authentication

| Caller | Credential | Checks |
|---|---|---|
| A user (web) | Supabase access token (Bearer) | Signature and expiry; tenant and roles from `app_metadata` only |
| A gateway (telemetry) | `Authorization: Gateway <credential>`, or the MQTT password | 32 random bytes, shown once at provisioning. Only a hash is stored. A reading must name a data point of *this* gateway, or it is rejected (scenario 11). Rotation by a system admin. |
| The FSM (push) | HS256 service token, the FSM's `JWT_SECRET`, issuer checked, valid for 120 s | A wrong secret gives 403. A token for another FSM company changes nothing (`synced: 0`). The push only triggers a read-back (scenario 11). |
| Assurance → FSM | The same service-token scheme, minted per call for the tenant's FSM company | The secret is deployment configuration (`FSM_SERVICE_TOKEN_SECRET`), never stored in the database |
| Service → service | Internal calls carry the caller's principal or a service principal; `/v1/internal/*` endpoints are for services only | |

## Tenant isolation

- The tenant is only ever the token's `company_id` (or the gateway's or FSM company's mapping). No request body or query names a tenant.
- Every query filters on `company_id`. Another tenant's id returns 404, not 403, so it does not reveal that the row exists.
- The database refuses cross-tenant references with tenant triggers on every Phase 4 table (see [database-schema.md](database-schema.md)).
- Events carry `companyid`, and handlers use it.
- The FSM company is a tenant setting (`fsmCompanyId`). A push is applied only to links whose tenant setting names the token's company.

## Engineering-value governance in Phase 4

- **No threshold in code.** Rules compare against approved per-asset limits and settings, approved baselines, or a constant that states why it is not an engineering limit (the schema refuses a bare number; scenario 11). The post-maintenance policy has no defaults.
- **Rule documents are checked on the way in.** A tenant rule version must pass the strict schema, be written as DRAFT, keep the key's rule type and carry a change note. It is stored IN_REVIEW and is used only after a second engineer approves it. One version is in review at a time.
- **Platform content stays DRAFT and illustrative.** The scenario rules (SCN.\*) are tenant rules labelled as test data and approved in the local tenant only.

## AI governance in Phase 4

Detection, classification and recommendation in Phase 4 are rule-based and explainable: no model makes a Phase 4 decision. A recommendation is proposed (AUTO_PROPOSE) and never acts by itself. A person approves it before any work order, and AUTOMATIC creation follows only an approved recommendation. AI-assisted recommendations (from a cited knowledge answer, Phase 3) are decided by an HVAC engineer, and the database enforces that.

## Audit

Anomaly, alert, recommendation, work-order and assurance-record histories are append-only and hash-chained. The anomaly page checks its chain (`historyIntegrity`). Every decision records who, when and why. Policies and settings are versioned and append-only, with change notes.

## Results (M7)

| Check | Result |
|---|---|
| No token, forged token | 401 |
| Unknown gateway credential | refused |
| Reading for another gateway's data point | rejected per reading, with the reason |
| FSM push with wrong secret | 403 |
| FSM push for another company | accepted, `synced: 0` |
| Technician or supervisor writes a rule | 403 |
| Self-approved rule document, bare constant, rule-type change, missing change note | refused (400 or 422) |
| Author approves own rule version | refused |
| Technician changes FSM settings or the policy; supervisor changes FSM settings | 403 |
| Technician approves a recommendation or verifies their own work | 403 |
| Engineer approves their own baseline | 409 |
| `pnpm check:ownership` (writes only to owned tables) | passed |

The figures come from scenarios 6 to 11 on the isolated stack (see [testing-and-validation.md](testing-and-validation.md)).

## Open items before production (not blocking a controlled pilot)

- External penetration test of the gateway and the web app.
- Rate limiting at the gateway: none in the MVP, which relies on the hosting edge.
- Rotation procedure for `FSM_SERVICE_TOKEN_SECRET`, coordinated with the FSM's `JWT_SECRET`.
- A dead-letter view for FAILED outbox rows.


---

# Phase 5: permissions and safeguards

| Action | Roles | Second person? |
|---|---|---|
| Write acceptance criteria set versions | HVAC engineer | yes: another engineer approves (DB) |
| Approve / reject an outcome | supervisor, engineer (ENGINEER/DUAL as required) | DUAL needs two different people |
| Override an automated outcome | HVAC engineer | yes: a second approval; the automated result is kept |
| Request measurements, amend | supervisor, engineer | — |
| Finalize | supervisor, engineer; system only for AUTO | — |
| Reopen | supervisor, engineer, facility manager | — (a decision; follow-up raised) |
| Close an exception | the assigned role, supervisor, engineer; waive a blocking one: engineer | — |
| Review policy | facility manager, maintenance supervisor | — (versioned, audited) |
| Facility / area profile | system admin, facility manager, supervisor, engineer | — (configuration audit) |
| Area criticality | HVAC engineer, facility manager | — (append-only assessment with rationale) |
| Environmental requirement | HVAC engineer | yes: another engineer approves (DB) |
| Links, dependencies | facility manager, supervisor, engineer | — |
| Schedules | system admin, facility manager, supervisor | — |
| Context priority policy | facility manager, supervisor, engineer | yes: another person decides (DB) |

**Segregation of duties:** people who performed the work cannot approve, reject or override its outcome.

**Immutability:** sealed records, decisions, assessments, area readings and approved versions are protected by DB triggers, not only by the service.

**Explainability:** every automated classification, review requirement and contextual priority carries its reasons.

**No AI in decisions:** classification and priority are deterministic code (ADR-085).
