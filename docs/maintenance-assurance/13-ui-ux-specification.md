# 13. UI / UX specification

**Status:** Schema-design completed (8 page specifications and wireframes). Not started: implementation (Phase 2, weeks 9–13).

## 1. Design system

**Light and dark theme (implemented in `apps/web`, 2026-12-28).** The web app has a light and a dark theme. Components use semantic tokens only (`canvas`, `surface`, `inset`, `raised`, `line`, `ink`, `soft`, `muted`, `subtle`, `brand`, `ok`, `warn`, `bad`, `info`, `accent`), defined per theme in `apps/web/app/globals.css`. The theme follows the system preference until the user picks one with the top-bar toggle; the choice is kept in `localStorage` and applied by an inline script before first paint. Layout: a sidebar with the active section marked, a sticky top bar (section title, date, refresh, theme toggle, user menu), cards with an optional icon in the title, stat tiles with a tinted icon, uppercase table headers. Status colours are lighter in the dark theme so they keep their contrast; badges still always carry text and an icon. The token table below is the light theme and the original reference.

Admin dashboard stack: React 19 + Vite + Tailwind 3 + TanStack Query + lucide-react icons + recharts, Poppins. Existing tokens:

| Token | Value | Assurance use |
|---|---|---|
| `--blue` | #2563EB | Primary actions, links, "awaiting" states |
| `--green` | #047857 | ASSURED, PASS, GOOD data |
| `--amber` | #B45309 | PARTIALLY_ASSURED, WARNING, UNCERTAIN data, PENDING |
| `--red` | #D12C2C | NOT_ASSURED, CRITICAL, FAIL, BAD data |
| `--t1` | #0F172A | Primary text |
| border | #E8EBF0 | Cards, tables |
| sidebar | #EFF3F9 | Sidebar |
| radii | 4–14 px | As existing components |

- Every status is a **text badge with an icon**, never colour alone. NOT_EVALUABLE, INCONCLUSIVE, UNCONFIGURED and NO DATA use a neutral grey badge with a "Why?" link, never green.
- Every number shows its unit; every judgement shows its basis (limit or setting, version, approver).
- Sidebar: new group **Assurance** between *Operations* and *Sales & marketing*, shown to users with any assurance role: Dashboard · Equipment · Condition monitoring · Assurance records · IoT devices · Knowledge · Procedures · Context.
- Data fetching via TanStack Query; lists paginate with cursors; live values refresh every 60 s (polling; no websockets in the MVP).

**Common states (all pages):** *Loading*: skeleton rows/cards matching the final layout, no spinners over content. *Error*: inline banner with the API error code and message, a Retry button, and the request id for support; partial failures (one card) stay local to that card. *Permission*: if the user lacks the assurance role, a short explanation and who can grant it (SYSTEM_ADMIN). *Stale data*: values older than their `stale_after` show "stale · 2 h" in amber, never a silently old number.

---

## 2. Page 1: Maintenance Assurance Dashboard

**Roles:** FACILITY_MANAGER, MAINTENANCE_SUPERVISOR, HVAC_ENGINEER (read). **Objective:** see at a glance whether maintenance is happening and working, and where attention is needed.

**Information architecture:** KPI row → condition table → pipeline (recommendations → work orders → verification) → outcomes → configuration gaps.

```
┌ Assurance dashboard ─────────────────────────────── Facility [All ▾]  Period [Last 90 days ▾] ┐
│ ┌Monitored┐ ┌Active     ┐ ┌Recommend-┐ ┌Active work┐ ┌Pending      ┐ ┌Successful┐ ┌Failed   ┐ │
│ │equipment│ │anomalies  │ │ations    │ │orders     │ │verification │ │outcomes  │ │outcomes │ │
│ │ 4 (2 ⚠) │ │ 3         │ │ 2 to     │ │ 1         │ │ 1           │ │ 24 ✔     │ │ 2 ✖     │ │
│ │         │ │ 1 CRIT    │ │ approve  │ │           │ │             │ │ 3 partial│ │ 1 incon.│ │
│ └─────────┘ └───────────┘ └──────────┘ └───────────┘ └─────────────┘ └──────────┘ └─────────┘ │
│ Equipment condition                                     │ Outcomes over time (stacked bars)   │
│ Asset     Type  Condition  Data        Open anomaly     │ ▇▇▇▆ ▇▇▆ ▇▇▇▇▆ ...  ✔ ◐ ✖ ?         │
│ AHU-001   AHU   WARNING    ● live      Final DP high    │                                    │
│ CHWP-001  Pump  UNKNOWN    ⚠ stale 2h  —                │                                    │
│ CHWP-002  Pump  NORMAL     ● live      —                │                                    │
│ Configuration gaps: 7 limits awaiting approval · 3 OEM values missing   [Open knowledge →]    │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** KPI cards (click-through to filtered lists), condition table, recharts stacked bar (outcomes by month: SUCCESSFUL / PARTIALLY / UNSUCCESSFUL / INCONCLUSIVE), gaps banner. **Data:** `GET /v1/dashboard/summary?facilityId&from&to` (counts), `GET /v1/assets?include=condition`. **Interactions:** facility and period filters (URL state), card → list. **Empty state:** "No equipment is monitored yet. Enable assurance on an equipment record to start." with a link to Equipment (for SYSTEM_ADMIN/ENGINEER). **Edge:** "Failed outcomes" shows UNSUCCESSFUL and INCONCLUSIVE separately; never merged.

## 3. Page 2: Equipment Intelligence

**Roles:** all assurance roles (edit actions only for HVAC_ENGINEER/SYSTEM_ADMIN). **Objective:** understand one asset: what it is, how it is configured, how it is doing, what has been done to it and whether that worked.

**IA (tabs):** Overview · Specifications · Components & sensors · Trends · Rules · Maintenance history · Assurance history.

```
┌ AHU-001 · Air handling unit · Block A L2 · Criticality HIGH ─── [Raise maintenance ▾] [⋯] ┐
│ Overview | Specifications | Components & sensors | Trends | Rules | Maintenance | Assurance  │
│ Identity: Make — · Model — · Serial — (from FSM equipment)  Template AHU.CHW… v0.1.0      │
│ Configuration: belt drive · VFD · no heating · no airflow measurement                      │
│ ┌ Live measurements ───────────────────────────────────────────────────────────────────┐ │
│ │ Final filter DP   231 Pa  warning_high 200 Pa (v1, approved 2026-11-02)   GOOD  ▲   │ │
│ │ Fan current       14.6 A  expected 10–20 A (v1)                           GOOD      │ │
│ │ Fan vibration     —       mandatory slot not mapped                       NO DATA   │ │
│ │ SAT deviation     0.4 K   limit UNCONFIGURED → rule not evaluable         ──  Why?  │ │
│ └──────────────────────────────────────────────────────────────────────────────────────┘ │
│ Operating requirements: serves L2 open office (OFFICE, criticality MEDIUM) · schedule Mon–Fri │
│ Last assured: Filter inspection · MAR-2026-00001 · ASSURED · 2026-12-04                     │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** identity card (read from crm via the assurance API), spec table (value, unit, source, verified ✔), component tree, sensor slot list (MANDATORY/OPTIONAL/FUTURE, mapped data point, quality), trends (recharts line with limit bands drawn only for approved limits, quality-coloured gaps), rule list (status, last outcome, NOT_EVALUABLE reasons), maintenance history (FSM jobs for this equipment), assurance history (records with three statuses). **Data:** `GET /v1/assets/:id`, `/telemetry`, `/rules`, `/history`. **Interactions:** time-range picker on trends; "Raise maintenance" creates a manual record (SUPERVISOR). **Empty states:** Trends: "No telemetry yet. Map a data point to a sensor slot in IoT devices." Specifications: "No specifications recorded. OEM documents required: [list from readiness]." **Error:** a failed crm lookup shows the assurance data with "FSM equipment details unavailable".

## 4. Page 3: IoT Device Management

**Roles:** SYSTEM_ADMIN (edit), HVAC_ENGINEER, SUPERVISOR (read). **Objective:** know that data is arriving, from the right device, mapped to the right parameter, at usable quality.

```
┌ IoT devices ─────────────────────────────────────────── [+ Gateway] [+ Device] [+ Data point] ┐
│ Gateways                                                                                     │
│ GW-PILOT-0001  Plant room B  ONLINE  last batch 12 s ago  buffer 0  clock NTP ✔  fw 1.0.0    │
│ Devices & data points                                         Filter: [Asset ▾][Quality ▾]   │
│ Device                    Protocol      Data point             → Asset / parameter   Quality │
│ DP xmtr rtu1/11           Modbus RTU    AHU-001/final_filter_dp → AHU-001 ff_dp      98% GOOD│
│ Vib xmtr rtu1/21          Modbus RTU    CHWP-001/vib            → CHWP-001 vib_pump  TIMEOUT │
│ VFD 10.20.0.31            Modbus TCP    AHU-001/vfd_current     → AHU-001 current    GOOD    │
│ Calibration due: DP xmtr rtu1/11 in 14 days                                                 │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** gateway cards (status, last batch, buffer, clock, field-bus health), device table, mapping drawer (choose asset → slot → parameter; shows unit check; ends previous mapping with `valid_to`), data-quality panel (share of GOOD/UNCERTAIN/BAD per point over 24 h with flag breakdown), calibration list. **Interactions:** provision gateway (credential shown **once**, copy button, then hidden), rotate credential, remap with confirmation. **Empty:** "No gateways yet. Provisioning creates a one-time credential for the gateway installer." **Error:** unit mismatch on mapping blocks save with the expected unit.

## 5. Page 4: Engineering Knowledge

**Roles:** HVAC_ENGINEER (author/approve), SUPERVISOR, FACILITY_MANAGER (read). **Objective:** see and govern the engineering content and per-asset values everything depends on.

```
┌ Knowledge ─── Templates | Requirements | Rules | Procedures | References | Asset values | Inbox (3) ┐
│ Rules                                                                                              │
│ Key                         Type        Version  Status      Approved by     Effective   Used by   │
│ AHU.FILTER_FINAL_DP_HIGH    THRESHOLD   1.0.0    APPROVED    J. Engineer     2026-11-02  2 assets  │
│ CHWP.VIBRATION_HIGH         THRESHOLD   0.1.0    DRAFT       —               —           —         │
│ ▸ AHU.FILTER_FINAL_DP_HIGH v1.0.0  sha256 3f9a…  Sources: [OEM filter datasheet §4] [Site SOP 12] │
│   Condition: avg(final DP, 15 min) ≥ limit warning_high AND min(fan freq) ≥ setting …          │
│   Versions: 1.0.0 APPROVED · 0.9.0 SUPERSEDED   [Diff]                                           │
│ Inbox: 3 items authored by others awaiting your approval                                         │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** tabbed catalogue tables with status badges, version history and diff, readable rendering of a rule's condition (generated from the JSON), references with controlled-copy download, "Asset values" grid (per asset: specifications, limit sets, settings with status), approval inbox (only items authored by others), approve/reject dialog requiring a source reference and comment. **Empty:** "No content approved yet. Draft content is imported from the HVACtor library and must be reviewed." **Error:** approving own item is blocked with the segregation-of-duties reason.

## 6. Page 5: Maintenance Procedure Builder

**Roles:** HVAC_ENGINEER (author), second HVAC_ENGINEER (approve). **Objective:** create and version procedures (steps, inspections, measurements, acceptance criteria, evidence, approval requirements) without editing JSON.

```
┌ Procedure builder · AHU.PROC.FILTER_INSPECT_REPLACE · v1.1.0 DRAFT ────── [Validate] [Submit] ┐
│ Sections                │ Step: pre.ff_dp  (MEASUREMENT)                                        │
│ ▾ Preparation           │ Title  [Final filter DP (pre)                ]                        │
│   ⚠ prep.notify         │ Parameter [ahu.final_filter.dp ▾]  Unit Pa (from template)             │
│ ▾ Pre-measurement       │ Phase (•) PRE ( ) POST  Methods [x] Manometer [x] Telemetry window     │
│   ▣ pre.fan_freq        │ Instrument tool [manometer ▾] (calibration required)                   │
│   ▣ pre.ff_dp      ◀    │ Operating condition [Fan at normal operating speed, stable 10 min]     │
│ ▾ Isolation             │ Evidence [none ▾]   Required [x]   Condition [— any configuration ▾]   │
│   ⚠ iso.loto            │──────────────────────────────────────────────────────────────────────│
│ ...                     │ Acceptance criteria                                                    │
│ [+ Section] [+ Step]    │ ff_dp_reduced  IMPROVEMENT  PRIMARY  pre.ff_dp → post.ff_dp  ≥ setting │
│                         │   verification.filter_dp.min_reduction_percent  op-point: fan freq     │
│ Validation: ✔ schema ✔ references ✖ safety gate missing before exec.install                     │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** section/step tree with drag-reorder, typed step editor, criteria editor (pick kind → only valid fields; thresholds can only be chosen as limit levels or settings, **never typed numbers**), evidence editor, verification policy (supervisor review, engineering review mode, post-telemetry window setting), live validation using the same JSON Schema and integrity checks as the content tests, preview as the technician will see it per configuration. **Interactions:** editing an APPROVED version always forks a new DRAFT version. **Empty:** "Start from a library procedure or a blank procedure." **Error:** submit blocked while validation fails, with each failing check listed.

## 7. Page 6: Condition Monitoring

**Roles:** SUPERVISOR, HVAC_ENGINEER, FACILITY_MANAGER. **Objective:** watch live parameters, understand alerts, act on recommendations.

```
┌ Condition monitoring ───────────── Facility [Plant B ▾]  Severity [All ▾]  Status [Open ▾] ┐
│ Anomalies                                                                                 │
│ ● WARNING  AHU-001  Final filter DP high   since 10:05 (2 h)  data live   [Ack] [Explain] │
│ ● CRITICAL CHWP-001 Vibration high         since 08:40 (3 h)  data stale  [Ack] [Explain] │
│ ▸ Explanation (AHU.FILTER_FINAL_DP_HIGH v1.0.0)                                           │
│   Observed: final DP avg 230.8 Pa over 15 min (15 samples, GOOD); fan freq min 45.0 Hz    │
│   Approved: warning_high 200 Pa (limit set v1, J. Engineer, ref OEM datasheet §4);        │
│             min fan frequency 40 Hz (setting v1)   Persistence: 30 min met at 10:35       │
│   [Trend chart with limit band]                                                           │
│ Recommendations to approve (2)                                                            │
│ AHU-001 · Filter inspection · proposed NORMAL · readiness ✔        [Reject] [Approve → WO]│
│ CHWP-001 · Bearing inspection · proposed HIGH · readiness ✖ 2 gaps   [Approve] disabled   │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** anomaly list, explanation panel (structured; any AI-drafted text is labelled), trend chart, recommendation cards with readiness, approve dialog (priority, due date) that creates the FSM job. **Data:** `/v1/anomalies`, `/v1/recommendations`, `/v1/assets/:id/telemetry`. **Empty:** "No open anomalies. 2 rules are not evaluable: see reasons." (never just "all good" when rules cannot run). **Error:** FSM job creation failure keeps the recommendation APPROVED with "work order not created · retry" (idempotent retry).

## 8. Page 7: Maintenance Assurance (record)

**Roles:** all; actions by role (technician submit, supervisor verify, engineer review). **Objective:** follow one cycle from requirement to final assurance status, with evidence.

```
┌ MAR-2026-00001 · AHU-001 · Filter inspection & replacement ────────────── ASSURED ✔ sealed ┐
│ Execution COMPLETED · Verification VERIFIED · Outcome SUCCESSFUL                             │
│ Timeline: Anomaly 12-01 10:35 → Approved 11:02 (Supervisor) → Job J-DEMO-0001 → On site 12-03 │
│           → Submitted 09:47 → Verified 14:09 → Window complete 12-04 09:50 → Sealed 09:50     │
│ Requirement AHU.REQ.FILTER_INSPECT_REPLACE v0.1.0 · Procedure v1.0.0 · Trigger rule v1.0.0     │
│ Before / after                          Pre      Post     Required              Result         │
│ Final filter DP (primary)               231 Pa   104 Pa   ≥ 20 % reduction (v1) PASS           │
│ Final filter DP < warning (primary)              104 Pa   < 200 Pa (v1)         PASS           │
│ Pre-filter reduced (primary)                              replaced? no          N/A            │
│ Fan current ≤ max (secondary)                    13.9 A   ≤ 20 A (v1)           PASS           │
│ Final DP stable 24 h (secondary)                          48 samples, max 106   PASS           │
│ Evidence (4, sha256 ✔): [as-found pre] [as-found final] [as-left] [signature]                 │
│ Integrity: sha256 7c1e…  [Verify integrity]   [Export]                                        │
│ (while PENDING_REVIEW, for supervisor not in crew:)  Comment [...] [Return] [Reject] [Verify]  │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** status triple + derived badge, timeline (from `assurance_record_events`), criteria table, evidence gallery, approvals block, integrity panel, action bar by role (Verify hidden for performers with the reason shown). **Empty/partial:** before submission, criteria show "awaiting measurement"; during the telemetry window, a countdown. **Error:** integrity check failure shows a red banner and alerts SYSTEM_ADMIN (should never happen; DB blocks edits).

The **technician view** of the same record is the digital inspection in the technician app:

```
┌ Filter inspection · AHU-001 ───── 3/8 ┐
│ ⚠ SAFETY  Isolation and lockout       │
│ [ ] I have isolated and locked out    │
│ PRE  Final filter DP                  │
│ Value [ 231 ] Pa   (•) Manometer      │
│ Instrument [MAN-0042 cal. to 2027-06▾]│
│ Fan now 45.0 Hz (VFD) ✔ comparable    │
│ Final filter condition                │
│ ( ) Clean ( ) Loaded (•) Damaged ⚑    │
│ 📷 As-found photo [1/1] ✔             │
│                    [Save · offline ✓] │
└───────────────────────────────────────┘
```

Work steps unlock only after the preceding safety gate; out-of-sensor-range entries are blocked, out-of-limit entries are allowed (the engine judges, not the form); saves are local first and replay with `clientMutationId`.

## 9. Page 8: Context Management

**Roles:** FACILITY_MANAGER, SYSTEM_ADMIN (edit); HVAC_ENGINEER (approve environmental requirements). **Objective:** describe facilities, areas, what they need, how they operate, how critical they are and which equipment serves them.

```
┌ Context ─── Facilities | Areas | Requirements | Schedules | Relationships | Criticality ─────────┐
│ ▾ Demo Facility (OFFICE)                                                                         │
│   ▾ Block A (OFFICE)                                                                             │
│     L2 open office   profile OFFICE   criticality MEDIUM   served by AHU-001   schedule Office  │
│     Server room 2.1  profile DATA_CENTRE criticality HIGH  served by AHU-003   schedule 24/7    │
│ Area requirements (Server room 2.1)                                                            │
│   area.temperature  min — max — °C   status DRAFT   source —        [Submit for approval]      │
│ Schedule "Office": Mon–Fri 07:00–19:00 OCCUPIED · exceptions: 2026-12-25 HOLIDAY                │
│ Relationships: CHWP-001 → AHU-001 (CHW supply)   [+ dependency]                                │
│ Criticality history: L2 open office MEDIUM (2026-11-20, F. Manager: "standard office")         │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Components:** facility/building/area tree, area detail (profile, purpose, typed context attributes form generated from the profile schema), environmental requirements table (values entered as DRAFT, approved by an engineer with a source), schedule editor (weekly rules + exceptions, timezone shown), dependency and served-area editor, criticality assessment dialog (level + rationale + factors; append-only history). **Empty:** "No areas yet. Areas let rules use occupancy and let priorities reflect what equipment serves." **Error:** overlapping schedule rules are flagged before save.

## 10. Accessibility

- WCAG 2.1 AA: check each status colour on white and on its tinted badge background with a contrast tool during implementation (not yet measured).
- Keyboard navigation for all tables and dialogs; charts have a table alternative.
- Technician app: large touch targets usable with gloves, high-contrast mode for outdoor use, offline indicator always visible.
