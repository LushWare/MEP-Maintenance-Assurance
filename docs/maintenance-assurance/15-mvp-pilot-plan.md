# 15. MVP pilot plan

**Status:** Schema-design completed (plan). Not started: site selection, procurement, installation. No prices are stated: every cost line is "quote required" or "internal effort".

## 1. Objective

Demonstrate, on real equipment, that HVACtor can (1) detect maintenance need from data with explainable deterministic rules, (2) issue structured work through the existing FSM, (3) verify that the work was done properly, and (4) show whether the equipment condition actually improved, producing sealed assurance records a facility manager accepts as evidence.

## 2. Pilot scope

| Item | Pilot |
|---|---|
| Sites | 1 facility (preferably an existing HVACtor customer with a BMS and VFD-driven AHUs/pumps) |
| Assets | 2 AHUs (ideally one belt-drive, one direct-drive) + 2 CHW pumps (ideally duty/standby pair) |
| Procedures | The 4 MVP procedures, approved by the pilot's HVAC engineer |
| Rules | The 12 MVP rules, approved per asset with approved limits/settings |
| Users | 1–2 technicians, 1 supervisor, 1 HVAC engineer, 1 facility manager |
| Duration | 8 weeks of operation after commissioning (inside weeks 14–16 of the roadmap plus extension) |

## 3. Site selection criteria

- Willing customer, named facility manager and access to an HVAC engineer (customer's or contracted).
- BMS with BACnet/IP access possible through the BMS integrator; VFDs with communication ports.
- Units with OEM documentation available (manuals, filter datasheets, pump curves).
- Site IT allows an outbound-only gateway on the OT/BMS network.
- Planned filter changes or bearing inspections expected in the pilot window (so cycles actually happen).

## 4. Preconditions (go / no-go before data collection)

1. Pilot agreement covering data, access, safety and responsibilities.
2. Engineering review of templates, rules and procedures completed; all values for the four assets entered, verified and approved; readiness shows no blocking gaps.
3. Hardware installed by a qualified contractor under the site's permit-to-work, with isolation and electrical protection as required; installation and commissioning records stored as evidence.
4. Mandatory sensor slots mapped and passing a commissioning check (values plausible against handheld instruments, quality GOOD).
5. Assurance roles granted; technicians trained on the digital inspection (or fallback checklist).

## 5. Cost categories (no figures)

| Category | Content | Basis |
|---|---|---|
| Hardware | Gateway(s), transmitters, I/O modules, VFD comm cards if missing | Quote required (see 03 §6) |
| Installation | Qualified contractor labour, materials, commissioning | Quote required after survey |
| BMS integration | Integrator time to expose objects | Quote required |
| Connectivity | Cellular plan only if LAN uplink is not allowed | Quote required |
| Engineering | HVAC engineer review and approval of templates, procedures, limits; criticality assessment | Quote required (or customer-provided) |
| Cloud | Incremental Cloud Run, Postgres storage, object storage, Redis | Estimate from GCP/Supabase pricing pages at the time, using the volume estimate in 07 §3 |
| Software development | Phase 2 build (16-week roadmap) | Internal effort |
| Field time | Technician and supervisor time for pilot cycles | Customer / contractor rates |
| Calibration | Handheld instrument calibration certificates | Quote required |

## 6. Success measures (to be agreed with the customer before start)

| Measure | How it is measured |
|---|---|
| Data availability | % of time each MANDATORY slot is GOOD and not stale |
| Rule evaluability | % of evaluations NOT_EVALUABLE per rule, with reasons; target trend downward as configuration completes |
| Detection usefulness | Supervisor rating of each recommendation (useful / not useful / duplicate); false-positive review by the engineer |
| Cycle completeness | % of cycles reaching a final, sealed status; median time trigger → sealed |
| Assurance outcomes | Count by ASSURED / PARTIALLY / NOT ASSURED; each NOT ASSURED explained |
| Evidence quality | % of records with complete evidence on first submission |
| User acceptance | Structured interview with facility manager, supervisor, engineer, technicians |

Numeric targets for these are a pilot-agreement decision, not set here.

## 7. Pilot timeline (inside roadmap weeks 12–16)

| Week | Activity |
|---|---|
| Before W12 | Site survey, quotes, agreement, engineering review starts |
| W12–13 | Installation and commissioning (contractor), mappings, approvals of values |
| W14 | Go/no-go; shadow mode (rules run, recommendations visible but not acted on) |
| W15–16 | Live: recommendations approved into FSM jobs; first cycles; weekly review |
| W17–22 (extension) | Continue operation, collect measures, final report |

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Configuration incomplete → many NOT_EVALUABLE | Readiness dashboard; configuration sprint with the engineer before go-live |
| No maintenance events in window | Pick assets with planned work; include time-based triggers |
| Sensor installation delays | Start with BMS/VFD-only points (no new hardware) for SAT, current, frequency, status |
| Network policy blocks gateway | Cellular fallback (quote) |
| Technician adoption | Fallback checklist mode; short training; supervisor support |
| Disagreement on acceptance thresholds | Settled by engineer approval before go-live; documented in approvals |
