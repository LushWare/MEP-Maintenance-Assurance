# Assurance review workflow

## Who must approve (`reviewRequirement`)

| Requirement | Approvals needed |
|---|---|
| `AUTO` | none: the system finalizes |
| `SUPERVISOR` | one maintenance supervisor or HVAC engineer |
| `ENGINEER` | one HVAC engineer |
| `DUAL` | an HVAC engineer and a second, different person (supervisor or engineer) |

It is worked out from the tenant's **review policy** (`assurance_review_policies`, versioned, set by a facility manager or maintenance supervisor), the **criticality** and the **classification**:

- The default is SUPERVISOR. `byCriticality` and `byOutcome` can raise it, and the strictest applicable rule wins.
- Any result other than SUCCESSFUL needs at least ENGINEER, whatever the policy says.
- AUTO is possible only for SUCCESSFUL on equipment that is not HIGH or CRITICAL, with `autoFinalizeSuccessful: true`.
- Criticality is the higher of the asset's and its served areas' assessed criticality (from the context model).
- If the assessment requires engineering review, the requirement is raised to ENGINEER.

## Decisions (`assurance_decisions`, append-only, hash-chained)

`POST /api/assurance/v1/outcome-assurance/records/:id/decisions`

| Kind | Who | Rules |
|---|---|---|
| `APPROVE` | supervisor / engineer | not a performer of the work; record verified; not PENDING; INCONCLUSIVE only after an override; once per person per assessment |
| `REJECT` | supervisor / engineer | not a performer; reason of 10+ characters |
| `OVERRIDE` | HVAC engineer | not a performer; differs from the automated result; reason and explanation 20+ each; one per assessment |
| `REQUEST_MEASUREMENTS` | supervisor / engineer | lists measurement keys of this inspection (or `followup.<key>`); finalization waits until each has a newer value |
| `AMEND` | supervisor / engineer | only after finalization |
| `FINALIZE`, `REOPEN` | see [record management](assurance-record-management.md) | one each per record (DB partial unique) |

**Approvals count for the current assessment only.** New measurements mean a new result to approve. A rejection resets the approvals. A person never counts twice, and the people who did the work never count (segregation of duties). An override needs a second person's approval (four eyes).

The decision chain is verified on every read (`decisionIntegrity`). A broken link is shown as such.

## Screens

`/records/:id/outcome` shows the stage, the classification, the before/after visual and table, the criteria, the served areas, the exceptions, the review state ("still needed"), the decide/finalize/reopen/amend forms, the decision chain and the assessment history. `/assurance/review-policy` holds the policy versions.
