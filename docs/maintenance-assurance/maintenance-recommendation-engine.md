# Maintenance recommendation engine (Phase 4, Milestone 4)

An anomaly says that something is abnormal. It does not say what maintenance to do. The recommendation engine turns an anomaly, the equipment's context and the tenant's recommendation policy into a **recommendation** made of four parts:

- an **outcome**: what to do;
- a **path**: what the work is about;
- a **priority** and an execution timeframe: how soon;
- an **approver**: who decides.

Every part carries the reasons it was reached by. The engine proposes and people decide. The one exception is a critical escalation that the tenant chose to approve automatically, and only on a fully approved basis (ADR-066). No outcome ever commands equipment.

> The engine holds no engineering value. Limits, trends and baselines stay in approved rules, limit sets, settings and baselines. The recommendation policy holds organisational choices only, and anything it leaves out falls back to the defaults below (ADR-063).

Code:

- pure logic: `packages/assurance-core/src/recommendation-engine.ts`;
- service: `apps/assurance-service/src/recommendations/`;
- contracts: `RecommendationPolicyDocument` and the `RECOMMENDATION_*` constants in `packages/assurance-contracts/src/types.ts`.

## Outcomes (brief §10.3)

| Outcome | Meaning | Path |
|---|---|---|
| CONTINUE_MONITORING | No maintenance intervention; keep watching | MONITORING |
| MANUAL_INSPECTION | A person inspects to confirm the condition or decide the work | INSPECTION, or INSTRUMENTATION for a sensor fault |
| PLANNED_MAINTENANCE | Maintenance per a named requirement, planned | EQUIPMENT_MAINTENANCE |
| URGENT_MAINTENANCE | The same, urgently (priority never below HIGH) | EQUIPMENT_MAINTENANCE |
| ENGINEERING_REVIEW | An HVAC engineer interprets the condition before any work | INSPECTION |
| CRITICAL_ESCALATION | Critical condition on critical equipment: EMERGENCY priority | EQUIPMENT_MAINTENANCE |

The engine decides in this order (`recommendationOutcome`):

1. **Instrumentation first.** A SENSOR_HEALTH anomaly, or one with category SENSOR_FAULT, COMMUNICATION_FAULT or DATA_QUALITY, becomes MANUAL_INSPECTION on the **INSTRUMENTATION** path. The equipment's condition is unknown, not abnormal, so no equipment maintenance is proposed (ADR-064).
2. **Unclassified condition.** UNKNOWN_CONDITION goes to ENGINEERING_REVIEW.
3. **Schedule and event rules.** A maintenance-schedule rule makes maintenance due, so the outcome is PLANNED_MAINTENANCE. An event rule asks for an inspection after the event, so the outcome is MANUAL_INSPECTION. Severity does not change either outcome.
4. **Condition anomaly.** The outcome configured for the anomaly's severity applies. The default is INFO → CONTINUE_MONITORING, WARNING → PLANNED_MAINTENANCE and CRITICAL → URGENT_MAINTENANCE. Then:
   - a **recurring** condition (occurrence > 1) that would only be monitored is inspected instead;
   - **LOW evidence confidence** on a maintenance outcome becomes MANUAL_INSPECTION, or the policy's `lowConfidenceOutcome`. A CRITICAL condition goes to ENGINEERING_REVIEW instead, because weak evidence never *lowers* the response to a critical condition.
5. **Critical on critical.** A CRITICAL anomaly on equipment, or on a served area, assessed CRITICAL becomes CRITICAL_ESCALATION.
6. **No requirement, no maintenance.** PLANNED or URGENT maintenance without a linked requirement becomes MANUAL_INSPECTION, because nothing approved says what the work is.

A rule whose `outcome.createRecommendation` is `NONE` creates no recommendation at all. Not every anomaly becomes work.

## Engineering knowledge integration and anomaly interpretation

The engine reuses the Phase 3 repository. It does not keep a separate one.

- **Possible causes.** The engine looks for failure modes (`failure_modes`) of the equipment type whose symptoms name this rule, or one of the anomaly's parameters. Matching is filtered to the anomaly's component when the anomaly names one. These are listed with their support (STRONGLY_SUPPORTS or SUPPORTS), the symptoms matched and their corrective actions. A matched CONTRADICTS symptom is listed separately, as "argued against". The list is **possibilities, never a diagnosis**. An unapproved failure mode is shown with its status and is also a gap (`interpretAnomaly`).
- **Approved knowledge and sources.** These are frozen into the basis exactly as in Phase 3: knowledge items about the rule, requirement and procedure keys, and every cited source with its catalogue status.
- asset-service provides the facts through `GET /v1/internal/assets/:id/recommendation-context`. Tenant content wins over platform content with the same key, and retired, rejected and superseded content is not returned.

## Procedure matching

`matchRequirements` ranks the tenant's and the platform's requirements for the equipment type. Their procedures come with them. Each match states why it matched:

| Reason | Weight |
|---|---|
| RULE_OUTCOME: the rule names the requirement | 50 |
| RULE_TRIGGER: the requirement lists the rule as a trigger | 40 |
| CORRECTIVE_ACTION: a possible cause's corrective action names it | 30 |
| COMPONENT: it covers the anomaly's component | 15 |
| PARAMETER: its procedure measures one of the anomaly's parameters | 10 |
| INSPECTION_ACTIVITY: an inspection is recommended and its activity inspects or checks | 5 |

A requirement for another equipment type, or another component, never matches. Only the requirements the rule names are attached automatically. The rest are offered to the decider, who can **link** one to an undecided recommendation that has none (ADR-065). Instrument checks are not matched to equipment procedures.

## Recommendation structure (brief §10.2)

| Brief item | Where |
|---|---|
| ID, status | `maintenance_recommendations.id`, `status` |
| Related anomaly, equipment, component | `anomaly_id`, `asset_id`, `component_id` |
| Identified condition | `title`; basis `trigger` |
| Supporting evidence | basis `trigger` (observed values, limits, settings, events, context) |
| Possible causes / interpretation | basis `condition.possibleCauses` |
| Recommended action and procedure | `outcome`, `path`; the rule's recommended action; basis `requirement`, `procedure`, `engine.matches` |
| Urgency and timeframe | `priority`, `due_by`; basis `priority.reasons`, `engine.timeframe` |
| Required measurements, evidence, verification criteria | basis `procedure.output` (rendered for the asset's configuration), `requirement.verificationMethod` |
| Knowledge and rule references | basis `knowledge`, `sources`, `trigger.ruleKey`/`ruleVersion` |
| Confidence | `confidence`: the anomaly's evidence confidence, one level lower when the basis has gaps (`recommendationConfidence`) |
| Approval requirements | `approver`; `approvalRequirement` reasons |

The basis is written once, together with its SHA-256 (schema `recommendation-basis/v2`). It is re-checked on every read.

## Priority (brief §11)

The scale is **ROUTINE, LOW, MEDIUM, HIGH, EMERGENCY**. Phase 4 renamed NORMAL to MEDIUM in place and added ROUTINE (ADR-062). Priority is not severity: a CRITICAL condition can be HIGH, and a WARNING on critical equipment can be HIGH too. `assessPriority` works through these steps:

1. CONTINUE_MONITORING is ROUTINE, and CRITICAL_ESCALATION is EMERGENCY.
2. Severity gives the base: INFO → LOW, WARNING → MEDIUM, CRITICAL → HIGH. The asset's or served area's assessed **criticality** can only raise the base: HIGH raises it up to HIGH, and CRITICAL raises it one level. Facility dependency is the served-area criticality.
3. **Deterioration**: a trend rule fired against its approved rate limit, or a slope was observed. It raises the priority one level, up to HIGH. The engine never judges a rate as fast or slow on its own.
4. **Recurrence** raises the priority one level, up to HIGH.
5. **Redundancy**: a standby is *available* only when all of these are shown:
   - the asset and a partner are DUTY or STANDBY members of the same system, and of the same equipment type;
   - the partner is ACTIVE and has been evaluated;
   - it is not in maintenance or an unknown state;
   - it has no open condition and no open instrumentation anomaly.

   An available standby lowers the priority one level only if the tenant enabled `priority.redundancyLowersPriority`. Even then it never lowers a CRITICAL condition, equipment of HIGH or CRITICAL criticality, an EMERGENCY, or a priority already at LOW (ADR-067).
6. URGENT_MAINTENANCE and ENGINEERING_REVIEW are never below HIGH.
7. **History**: earlier recommendations and assurance records for the same asset and requirement are stated in the reasons, not weighed.

Safety and compliance implications come in through the criticality assessment and through the procedure's safety output. The engine does not add a safety judgement of its own. The **timeframe** is `timeframes[priority]` from the policy. Without it, no due date is set and none is invented.

A supervisor or engineer can set the priority with a reason while the recommendation is undecided. The change is recorded in the history (PRIORITY_CHANGED).

## Sources and approval

| Source | Written by | Decided by |
|---|---|---|
| RULE | the engine, from an approved rule's outcome | a maintenance supervisor (an engineer for ENGINEERING_REVIEW) |
| MANUAL | a technician, supervisor or engineer (`POST /v1/recommendations`) | as above, never the author |
| AI_ASSISTED | a person, from a stored knowledge answer (`knowledgeAnswerId`) | **an HVAC engineer**, never the author |

An AI-assisted recommendation keeps the answer's question, statements and passages in its basis, and it is always reported as a gap. No AI output is acted on without an engineer's approval (ADR-068). A manual recommendation cannot be CONTINUE_MONITORING or CRITICAL_ESCALATION. Maintenance outcomes need a requirement.

## Decisions and lifecycle

```
PROPOSED ──approve──▶ APPROVED ──work order (M5)──▶ WORK_ORDER_CREATED
   │  └──reject──▶ REJECTED
   ├──request further inspection──▶ INSPECTION_REQUESTED ──approve / reject / expire──▶ …
   ├──recurrence──▶ SUPERSEDED (successor named)
   └──false positive / instrument restored──▶ EXPIRED
```

- **Approve / reject.** The `approver` role decides. A rejection needs a comment.
- **Request further inspection.** The recommendation waits in INSPECTION_REQUESTED. A linked inspection recommendation is created (`parent_recommendation_id`, MANUAL_INSPECTION), and the request approves it. The default requirement is the parent's own requirement, because its procedure inspects before any work; an instrument check never takes one. The parent is decided once the inspection is done.
- **Open the work.** An assurance record can be opened only from an APPROVED recommendation that is not CONTINUE_MONITORING and has a requirement (`workAllowed`). FSM work-order creation follows in Milestone 5, which subscribes to `MaintenanceRecommendationDecided`.
- **Supersession.** When a condition recurs, the new occurrence's recommendation supersedes the previous occurrence's still-undecided one for the same requirement. This avoids duplicate work.
- **Expiry.** A false-positive dismissal (AnomalyCleared, `clearedBy` USER) expires the anomaly's open recommendations. Usable data returning (SENSOR_HEALTH) expires an open instrument check. A condition clearing on its own expires nothing, because whether the maintenance is still wanted is the decider's call.
- **Automatic approval.** This applies only to CRITICAL_ESCALATION, only when listed in `autoApprove`, only for a RULE recommendation, and only with no basis gaps. Rule, requirement, procedure and sources must all be approved. The actor is `system:recommendation-policy`. While content is DRAFT, nothing is ever approved automatically.

Every step is written to the hash-chained `recommendation_events` history: PROPOSED, PRIORITY_CHANGED, REQUIREMENT_LINKED, INSPECTION_REQUESTED, DECIDED, SUPERSEDED and EXPIRED.

## Policy

`GET` and `POST /v1/recommendation-policy`. A facility manager or maintenance supervisor saves new versions (append-only, with a change note). A new version applies to recommendations proposed from then on. Each recommendation records the version it was proposed under (`policy_id`).

| Field | Default when absent |
|---|---|
| `outcomeBySeverity` | INFO → CONTINUE_MONITORING, WARNING → PLANNED_MAINTENANCE, CRITICAL → URGENT_MAINTENANCE |
| `lowConfidenceOutcome` | MANUAL_INSPECTION |
| `escalateCriticalOnCriticalEquipment` | true |
| `inspectRecurringConditions` | true |
| `instrumentation` | PROPOSE |
| `priority.raiseOnDeterioration`, `priority.raiseOnRecurrence` | true |
| `priority.redundancyLowersPriority` | false |
| `timeframes` | none (no due date) |
| `autoApprove` | none |

`checkRecommendationPolicy` refuses each of these:

- unknown fields;
- unknown outcomes and priorities;
- CRITICAL_ESCALATION configured per severity;
- a more severe condition with a lesser outcome;
- timeframes under 60 s or not whole seconds;
- a more urgent priority with a longer timeframe;
- any automatic approval except CRITICAL_ESCALATION.

## Integrity in the database

Migration `20270106000000_recommendation_engine` adds these rules:

- `recommendations_requirement`: planned and urgent maintenance name a requirement;
- `recommendations_path`: path agrees with the outcome;
- `recommendations_approver`: engineering review and AI-assisted content are decided by an engineer;
- `recommendations_ai_answer`: AI_ASSISTED ⇔ a knowledge answer;
- `recommendations_closed`: superseded and expired say when and why;
- one rule recommendation per anomaly and requirement (partial unique index);
- a tenant trigger: asset, anomaly on the same asset, component, parent, successor, policy, knowledge answer and requirement are all in the tenant;
- a guard trigger:
  - what a recommendation is cannot change;
  - status only moves forward;
  - the decision is final, except that a requested inspection is decided once, later;
  - closure only by superseding or expiring;
  - a requirement is linked once, before the decision;
  - priority is set before the decision;
- no delete;
- history and policies are append-only.

All of these are checked in `db/scripts/verify-migrations.mjs` section 15.

## Events

| Event | When |
|---|---|
| `MaintenanceRecommended.v1` | proposed. Now carries outcome, source, path, approver, parent, superseded ids and due date; the requirement may be null; priority uses the five-level scale. No subscriber existed before M4. |
| `MaintenanceRecommendationDecided.v1` | approved, rejected or inspection requested (`automatic` for policy approval). M5 creates work orders from APPROVED. |
| `MaintenanceRecommendationWithdrawn.v1` | superseded (successor named) or expired, with the reason |

assurance-service now also consumes `AnomalyCleared` (expiry).

## API

| Method | Path | Roles |
|---|---|---|
| GET | `/v1/recommendations?status=OPEN\|ALL\|<status>&outcome&path&source&assetId&anomalyId` | any |
| POST | `/v1/recommendations` (manual / AI-assisted raise) | TECHNICIAN, MAINTENANCE_SUPERVISOR, HVAC_ENGINEER |
| GET | `/v1/recommendations/:id`, `/:id/history` | any |
| POST | `/:id/decision`, `/:id/inspection-request`, `/:id/priority`, `/:id/requirement` | MAINTENANCE_SUPERVISOR, HVAC_ENGINEER (the approver role decides) |
| GET/POST | `/v1/recommendation-policy` | any / FACILITY_MANAGER, MAINTENANCE_SUPERVISOR |

Internal reads:

- asset-service `assets/:id/recommendation-context` and `knowledge-answers/:id`;
- monitoring-service `asset-availability` and `anomalies/:id`.

## Recommendation centre (brief §20.5)

`/recommendations` lists recommendations by status and outcome. Each row shows the condition, outcome, priority, path (an instrument check is labelled "instrument, not equipment"), source, approver, confidence, due date, equipment, anomaly and work status.

`/recommendations/:id` shows the brief's §20.5 items and the actions to approve, reject, request further inspection, set the priority, link a requirement and open the assurance record. It also shows the possible causes, matched procedures, required measurements, evidence and acceptance criteria, gaps and the hash-chained history.

`/recommendations/new` raises a recommendation. `/recommendations/policy` holds the policy. The anomaly page lists the anomaly's recommendations and links to raising one.

## Not in this milestone

- FSM work orders (M5).
- Inspection results feeding the parent decision automatically, and post-maintenance monitoring (M6).
- Notification channels beyond the application (ADR-061).
