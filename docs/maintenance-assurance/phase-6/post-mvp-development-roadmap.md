# Post-MVP development roadmap

For product and engineering leads. Items come from Phase 6 findings (defect register, scenario observations, acceptance gaps) and from what the MVP deliberately left out. The order is a proposal. Physical-pilot evidence should re-rank it, and no item has been estimated against real pilot data.

## 1. Before or during the first physical pilot

| # | Item | Why (evidence) |
|---|---|---|
| R-01 | Physical commissioning on site with the existing workflow; capture lessons as defects | No physical validation yet (acceptance: Blocked) |
| R-02 | Customer FSM staging integration and contract test against the real FSM | Sandbox only |
| R-03 | In-app approval of maintenance requirements (four eyes, cited source), as for procedures | Scenario 20: a pilot cannot be activated while requirement content is DRAFT, and there is no in-app path to approve it |
| R-04 | A comparable follow-up measurement resolves an INCONCLUSIVE comparison without an override | DEF-005 (scenario 15) |
| R-05 | Assurance reacts to `AnomalyRecurrenceDetected`: flag the finalized record "recurred" and propose reopening (still decided by a person) | Scenario 16: recurrence is recorded in monitoring only; reopening is manual |
| R-06 | Re-hash or mark the pre-fix hash chains in existing tenants (data migration with an audit note) | DEF-002: rows written before `storableJson` keep a mismatching hash |
| R-07 | Retire or archive silent test gateways so integration health reflects live equipment only | Scenario 18: old test gateways keep the local tenant DOWN |
| R-08 | A second-tenant user in every automated security run (now scenario 21); add it to CI | Phase 6 added the first live cross-tenant API check |

## 2. Hardening

| # | Item |
|---|---|
| R-10 | Service-level tests for `OutcomeAssuranceService`, `ContextService`, `AlertContextService`, `PilotsService` (today: core unit tests, DB checks and live scenarios only) |
| R-11 | Run the scenario suite in CI against a containerised stack, recording validation runs |
| R-12 | Load test of ingestion and evaluation at pilot scale (points × sampling rate), with targets agreed with the pilot owner |
| R-13 | Backup and restore drill for the database and evidence store |
| R-14 | Device-clock monitoring per gateway (offset trend), beyond per-reading FUTURE_TIMESTAMP |
| R-15 | Alert routing to people (email or messaging) with acknowledgement tracking |

## 3. Product extensions (after pilot evidence)

| # | Item | Condition |
|---|---|---|
| R-20 | More equipment types (chillers, cooling towers, fan coil units) | Only with approved engineering content for them |
| R-21 | Energy and performance indicators beside condition | Needs metered data and agreed baselines |
| R-22 | Maintenance effectiveness analytics across sites | Needs finalized records from more than one pilot |
| R-23 | BMS integration (BACnet/Modbus gateways) for read-only points | Pilot site BMS access |
| R-24 | Mobile app packaging of the offline inspection forms | Pilot technicians' feedback |

## 4. Deliberately not planned

- Equipment control, setpoint writing or automatic shutdown. The platform stays read-only unless a separate safety case is made and approved.
- Engineering values supplied by AI or by default. Values come from engineers and sources.
- Automatic closure of work orders or records without a person's decision.
