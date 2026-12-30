// The five Phase 6 product demonstrations (docs/maintenance-assurance/phase-6/product-demonstration-guide.md),
// each driven by the scenario that exercises it, on the LOCAL stack with SIMULATED test data:
//   pnpm demo:run          all five
//   pnpm demo:run 3        only demonstration 3
// Every demonstration says what it is: the readings come from a scenario test gateway, not site
// equipment, and nothing it shows is pilot performance.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEMOS = {
  1: { title: 'AHU filter loading: detection to verified maintenance', scenarios: ['6'] },
  2: { title: 'Pump: multi-parameter condition and recommendation', scenarios: ['7'] },
  3: { title: 'Successful maintenance outcome, approved and sealed', scenarios: ['12'] },
  4: { title: 'Unsuccessful maintenance and the engineering override rules', scenarios: ['14'] },
  5: { title: 'Context: the same condition, different priority by the area served', scenarios: ['17'] },
};
const wanted = process.argv.slice(2).filter((a) => DEMOS[a]);
const ids = wanted.length ? wanted : Object.keys(DEMOS);
const runner = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.mjs');
let failed = 0;
for (const id of ids) {
  console.log(`\n##### Demonstration ${id}: ${DEMOS[id].title} (SIMULATED test data)`);
  const r = spawnSync(process.execPath, [runner, ...DEMOS[id].scenarios], { stdio: 'inherit', env: process.env });
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n${failed} demonstration(s) did not complete cleanly.` : `\nAll ${ids.length} demonstration(s) completed.`);
process.exit(failed ? 1 : 0);
