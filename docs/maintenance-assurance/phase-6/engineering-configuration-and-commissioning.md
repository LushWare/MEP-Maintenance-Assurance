# Engineering configuration and commissioning sign-off

For the HVAC engineers who configure a pilot. The platform never supplies an engineering value. Every limit, setting, specification, acceptance criterion and procedure value is entered by an engineer from a traceable source and approved by a second engineer. This document describes how that configuration becomes a signed-off pilot.

## 1. What must be configured, and where

| Item | Source | Entered and approved in | Four eyes |
|---|---|---|---|
| Asset specifications (rated values, configuration) | OEM data, design documents, nameplate | Asset page, engineering values | yes |
| Parameter limits (e.g. final filter DP warning high) | OEM, design, site standard; cited source document | Engineering approvals | yes |
| Rule settings (intervals, minimum fan frequency for assessment) | as above | Engineering approvals | yes |
| Tenant rules (if any beyond the catalogue) | Engineering judgement with cited source | Rules | yes |
| Maintenance requirements and procedures | Approved maintenance standard | Procedures (builder) | yes |
| Acceptance criteria sets | Approved maintenance standard | Acceptance criteria | yes |
| Post-maintenance monitoring policy | Engineering judgement | Condition monitoring | yes |
| Assurance review policy | Owner's quality rules | Maintenance assurance | yes |
| Context priority policy | Owner's risk rules | Context priority | yes |
| Area criticality, schedules, served areas | Facility management | Areas and assets | criticality assessed with rationale |
| Sensor commissioning | Site commissioning | Sensor commissioning | yes (performer ≠ verifier) |

Each value cites a document registered in the knowledge catalogue (source, section). A value without a source cannot be approved.

## 2. The pilot commissioning checklist

The checklist is computed from the services that own each fact whenever it is opened. Nobody ticks it by hand. Items per asset and for the tenant:

| Item | Blocking | PASS when |
|---|---|---|
| REGISTERED | yes | Asset in the pilot facility, active |
| SPECIFICATIONS | no | Every specification entered and verified |
| ENGINEERING_LIMITS | no | Every limit set the asset's rules need is approved; rules without them do not run |
| DETECTION | yes if none | At least one approved rule ready on approved values |
| SENSORS_COMMISSIONED | yes | Every mapped point COMMISSIONED |
| PROCEDURES | yes if none | At least one APPROVED requirement with an issuable procedure |
| MONITORING_ENABLED | yes | Monitoring on for the asset |
| AREAS_SERVED | yes | Linked to at least one live area |
| CONTEXT_PROFILE | no | Criticality and operating schedules recorded |
| Tenant: review policy, FSM, post-maintenance policy, context policy | no | Approved or enabled |

A source that cannot be read makes its item UNAVAILABLE, and that blocks.

## 3. Sign-off

1. An HVAC engineer or supervisor prepares a review. The checklist as it is now (items and SHA-256) is stored with it, and the pilot moves to COMMISSIONING.
2. A different HVAC engineer approves or rejects it with a comment. Approval is refused while any blocking item is open, when the configuration has changed since the review was prepared, or when a newer review exists. The database repeats these rules (CHECK constraints).
3. The facility manager or an engineer activates the pilot. Activation recomputes the checklist and refuses if anything changed since approval, listing what changed.
4. Once active, the pilot's asset scope is fixed. A change in scope needs a new deployment.

## 4. Result in this environment

Scenario 20 ran the whole sign-off on test data (commissioning with test reference readings, an area link, reviews). Every item that this environment can satisfy passed. **The PROCEDURES item stayed blocking**: the AHU maintenance requirements in the catalogue are DRAFT, and they will stay DRAFT until engineers approve them. So the review could not be approved and the pilot could not be activated. That is the intended behaviour, and it is reported as Blocked in the acceptance table, not as passed.

There is no in-app workflow to approve a maintenance requirement. Requirements come from the content catalogue, and their approval happens in content review. Roadmap item R-03 is an in-app requirement approval with the same four-eyes rules as procedures.

## 5. What a pilot engineer needs before day one

- OEM data and design documents for each pilot asset, registered as sources.
- Two HVAC engineers available to propose and approve values (no one approves their own).
- Approved maintenance requirements and procedures for the pilot equipment types.
- Sensor commissioning records verified on site.
- Areas served, with assessed criticality and operating schedules.
