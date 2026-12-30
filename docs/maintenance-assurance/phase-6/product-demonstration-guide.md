# Product demonstration guide

For whoever presents the product. Every demonstration runs on the local stack with **simulated test data**: readings come from scenario test gateways, engineering values are labelled scenario fixtures, and no result is pilot performance. Say so at the start of every demonstration.

## 1. Setting up

1. Local Supabase and Redis running; `pnpm db:migrate`; `pnpm seed:dev` (creates the local users, including the second tenant used by scenario 21).
2. `pnpm dev:services` (or an isolated stack), the FSM sandbox and `pnpm --filter web dev`.
3. Sign in as the role that fits each step (`*@mep.local`; password `DEV_USER_PASSWORD` in `.env`).
4. Run a demonstration: `pnpm demo:run 1` (or no number for all five). Each one drives the scenario that creates its data; then walk through the pages.

Optional: create a deployment of kind DEMONSTRATION on the Pilots page (it can only be SIMULATED) so that KPIs for the demonstration assets are labelled as such.

## 2. The five demonstrations

| # | Story | Scenario | Pages to show | Talking points |
|---|---|---|---|---|
| 1 | AHU filter loading: from a rising DP to verified maintenance | 6 | Condition → anomaly; Alert centre; Recommendation; Work orders; Record; Assurance | Detection only runs on values two engineers approved; the work order goes to the FSM; the outcome is shown as "apparently recovered", never "fixed" |
| 2 | Pump: several parameters agreeing | 7 | Anomaly with its evidence; Recommendation basis | Multi-parameter rules; confidence; the basis cites each rule and value |
| 3 | A successful maintenance, approved and sealed | 12 | Record → outcome; decisions; finalization | Pre/post comparison and telemetry window; supervisor approval; sealed snapshot with SHA-256; status stays "awaiting outcome" until finalization |
| 4 | A maintenance that did not work | 14 | Outcome UNSUCCESSFUL; override refused; follow-up | Only an engineer can override, with a reason and a second approval; the automated result is kept |
| 5 | Same condition, different priority | 17 | Alert centre (two AHUs); Context priority policy; Areas | Severity is not changed by context; contextual priority is shown beside it with its reasons; work priority is only raised |

Also worth showing if time allows: Sensor commissioning (scenario 20), Pilots checklist (the PROCEDURES block on DRAFT content), Validation and defects (latest runs, the register), integration health on the dashboard (scenario 18 makes a gateway silent and recover).

## 3. What not to say

- Not "the platform fixed the filter". It verified that the readings after maintenance met the approved criteria.
- Not "x % fewer failures" or any saving. Nothing has been measured on site.
- Not "commissioned on site". Commissioning has only been exercised in software.
- Not "integrated with your FSM". Only the sandbox has been used.

## 4. Resetting

Every run creates new assets and records with a new tag, so demonstrations can be repeated without cleaning up. To start from empty, reset the local Supabase database (`supabase db reset`), then `pnpm db:migrate` and `pnpm seed:dev`.
