# Pilot deployment plan

For the pilot owner (facility manager), the HVAC engineers and the delivery team. It builds on [15-mvp-pilot-plan.md](../15-mvp-pilot-plan.md) and the [pilot deployment guide](../pilot-deployment-guide.md). **No pilot has been deployed.** On 2026-12-30 there is no pilot site, installed hardware, approved engineering content or customer FSM. This plan is what has to happen, in order, once they exist.

## 1. Scope

| Item | Planned |
|---|---|
| Equipment | 2–4 AHUs (filters, supply fan) and 1–2 chilled-water or condenser pumps (vibration, current, DP) |
| Data | Read-only telemetry from new sensors and existing BMS or VFD points |
| Work | Maintenance issued through the customer FSM, executed with the platform's digital inspections |
| Outcome | Outcome verification on every pilot maintenance; reviewed and finalized by the customer's supervisors and engineers |
| Duration | 12 weeks of active pilot after commissioning sign-off |
| Not in scope | Equipment control or shutdown, energy optimisation, automatic work-order closure |

## 2. Prerequisites (each is Blocked today)

| # | Prerequisite | Owner | Status |
|---|---|---|---|
| P1 | Site access, permits, a named site contact | Customer | Not available |
| P2 | Sensors and gateways bought and installed by qualified personnel | Customer / installer | Not available |
| P3 | OEM data and design documents for the pilot assets | Customer | Not available |
| P4 | Two HVAC engineers to enter and approve values | Customer / delivery | Not available |
| P5 | Approved maintenance requirements and procedures for the pilot equipment types | Engineers | Not available (content is DRAFT) |
| P6 | Customer FSM staging with a service account | Customer IT | Not available (sandbox only) |
| P7 | Technicians and supervisors trained on the inspection forms | Customer | Not available |
| P8 | Agreed KPI targets, with who agreed them | Pilot owner | Not agreed |

## 3. Steps

| Week | Step | Done when |
|---|---|---|
| −4 | Create the pilot deployment (kind PILOT, data ACTUAL) with its assets | Pilot in PLANNING |
| −4 | Register sources; enter and approve specifications, limits and settings | ENGINEERING_LIMITS and SPECIFICATIONS without gaps |
| −3 | Install sensors and gateways; provision gateways; map points | Points reporting |
| −2 | Commission and verify each point ([guide](iot-and-physical-commissioning-guide.md)) | SENSORS_COMMISSIONED passes |
| −2 | Link assets to served areas; criticality and schedules | AREAS_SERVED, CONTEXT_PROFILE pass |
| −2 | Approve requirements, procedures, acceptance criteria, policies | PROCEDURES passes; tenant items pass |
| −1 | Enable FSM integration against customer staging; test one work order end to end | FSM item OK in integration health |
| −1 | Prepare the commissioning review; a second engineer approves; activate | Pilot ACTIVE |
| 0–12 | Normal operation; weekly KPI snapshot; defects recorded in the register | Snapshots stored |
| 6 | Mid-pilot review with the owner: KPIs, defects, user feedback | Minutes recorded |
| 12 | Close the pilot; final KPI snapshot; pilot performance report from the records | Pilot CLOSED |

## 4. Validation log kept by the pilot engineers

The platform cannot count conditions it did not detect (KPI `MISSED_CONDITIONS` is NOT_MEASURED by design). The engineers keep an independent log of abnormal conditions found by other means (rounds, BMS alarms, complaints). It is compared with the platform's anomalies at the mid-pilot and final reviews.

## 5. Stop rules

- Any sign that the installation creates a hazard: stop and make safe; the platform plays no part.
- A recommendation that would need an unsafe action: the supervisor rejects it with a reason; record a defect if the recommendation was wrong.
- Integration DOWN for more than one working day: record a defect, and do not report KPIs for that period as measured.

## 6. Reporting

The [pilot performance report](pilot-performance-report.md) is written only from stored records: KPI snapshots, validation runs, the defect register and the validation log. User feedback is recorded verbatim with the person's role. No figure is estimated or extrapolated.
