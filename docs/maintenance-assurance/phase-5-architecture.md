# Phase 5 architecture: assurance and context awareness

**Status:** implemented on branch `phase5-assurance-context`. Read with the [assessment](phase-5-assessment.md).

Phase 5 answers two questions that Phases 1 to 4 left open:

1. **Did the maintenance work?** (Engine A, maintenance outcome verification.) Completed work is not the same as effective work. A record is final only when measured evidence shows whether the equipment reached its intended condition, and a person with the right role has accepted that result.
2. **What does a condition mean here?** (Engine B, context awareness.) The same fault matters differently in an empty store at night and in a cleanroom during production. Phase 5 records the operating context people state: facilities, areas, requirements, schedules, which equipment serves which area, and dependencies. Priority is then explained from that context, never invented.

No new service, database or app is added. Both engines are pure functions in `@tscrm/assurance-core`. The existing services own the data:

| Concern | Pure logic (`packages/assurance-core/src`) | Service and data owner |
|---|---|---|
| Units, comparability, comparison | `units.ts`, `measurement-comparability.ts`, `outcome-comparison.ts` | assurance-service (`inspection_measurements`) |
| Acceptance criteria sets | `acceptance-criteria.ts` | assurance-service (`acceptance_criteria_sets`, `_versions`) |
| Outcome classification | `outcome-classification.ts` | assurance-service (`outcome_assessments`, `assurance_exceptions`) |
| Review, approval, finalize, reopen | `assurance-review.ts` | assurance-service (`assurance_decisions`, `assurance_review_policies`, `assurance_records`) |
| Effectiveness analytics | `assurance-analytics.ts` | assurance-service (read-only) |
| Context graph, impact, priority, area compliance | `context-awareness.ts`, `schedule.ts` | asset-service (areas, links, dependencies, schedules, requirements, `area_measurements`, `context_priority_policies`) |
| Contextual alert priority | `contextPriority()` | monitoring-service (`alerts.context_*`) |

## Flow (Engine A)

```
pre-work measurements ──► work started/completed ──► post-work measurements ──► submit
       (IoT or manual, with provenance)                                          │
                                                                                  ▼
             VerificationService.run: verification engine + pinned criteria sets + measurement health
                                                                                  │
                                       assessOutcome(): comparability ► comparison ► classification
                                                                                  │
                     outcome_assessments (append-only) + assurance_exceptions (raised / cleared)
                                                                                  │
          review requirement (policy × criticality × classification) ► decisions (hash chain)
                    APPROVE · REJECT · OVERRIDE · REQUEST_MEASUREMENTS ► FINALIZE (seal + SHA-256)
                                                                                  │
               AssuranceOutcomeGenerated event · follow-up recommendation on a shortfall · REOPEN / AMEND
```

## Flow (Engine B)

```
facility profile ─ buildings ─ areas (profile, criticality, compliance-critical, requirements, schedules)
                                   ▲  served by (role, coverage, effective dates)
assets ── dependencies (directed, no cycles) ──► affectedAreas(asset) ► operationalImpact(now)
                                                   ► contextPriority(severity, impact, approved policy)
alert committed ─► AlertContextService (after commit, periodic) ─► alerts.context_priority + reasons
recommendation ─► priority floor from the contextual priority (raise only)
record finalize ─► served-area compliance (AREA_RESTORED / AREA_NOT_RESTORED), separate from the equipment outcome
```

## Four priorities stay separate (ADR-090)

| Priority | Set by | Can context lower it? |
|---|---|---|
| Technical severity (anomaly, alert) | detection engine | never |
| Contextual priority (alert) | `contextPriority()` with the approved policy | only by policy, never for CRITICAL, compliance-critical or unknown impact |
| Work priority (recommendation) | `assessPriority()` and then the context floor | never (the floor only raises) |
| Work-order priority (FSM) | from the recommendation | not by context |

## Decisions

ADR-085 to ADR-093 in [17-technical-decisions.md](17-technical-decisions.md).
