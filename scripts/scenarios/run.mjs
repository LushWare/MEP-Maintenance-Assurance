// Runs the Phase 3 demonstration scenarios against the LOCAL stack (doc 27).
//   pnpm scenarios            all five
//   pnpm scenarios 1 4        only scenarios 1 and 4
// Needs: local Supabase and Redis, `pnpm seed:dev`, `pnpm db:migrate`, and the services
// (`pnpm dev:services`). Every run registers new assets and records: it is local test data.
import { Report, actors as loadActors, db, ensureSourceDocument } from './lib.mjs';

const SCENARIOS = {
  1: () => import('./s1-ahu-filter.mjs'),
  2: () => import('./s2-pump-bearing.mjs'),
  3: () => import('./s3-conditional.mjs'),
  4: () => import('./s4-failed-criteria.mjs'),
  5: () => import('./s5-knowledge-retrieval.mjs'),
};
const wanted = process.argv.slice(2).filter((a) => /^\d$/.test(a));
const ids = wanted.length ? wanted : Object.keys(SCENARIOS);

const actors = await loadActors();
const source = await ensureSourceDocument(actors);
const results = [];
for (const id of ids) {
  const mod = await SCENARIOS[id]();
  const report = new Report(mod.title);
  console.log(`\n=== ${mod.title}`);
  const started = Date.now();
  let error = null;
  try { await mod.run({ actors, report, source }); } catch (e) { error = e; report.fail++; console.log(`   STOP ${e.message}`); }
  results.push({ id, title: mod.title, pass: report.pass, fail: report.fail, seconds: Math.round((Date.now() - started) / 1000), error: error?.message, failures: report.failures });
}
await db.close();

console.log('\n=== Summary');
for (const r of results) console.log(`  ${r.fail ? 'FAIL' : 'PASS'}  ${r.title}: ${r.pass} passed, ${r.fail} failed (${r.seconds} s)${r.error ? ` — stopped: ${r.error}` : ''}`);
const failed = results.filter((r) => r.fail);
console.log(failed.length ? `\n${failed.length} scenario(s) failed.` : `\nAll ${results.length} scenario(s) passed.`);
process.exit(failed.length ? 1 : 0);
