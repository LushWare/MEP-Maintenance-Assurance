// Runs the demonstration scenarios against the LOCAL stack: 1-5 are Phase 3 (doc 27), 6-10 are
// Phase 4 (brief §24, testing-and-validation.md).
//   pnpm scenarios            all eleven (11: security and performance checks)
//   pnpm scenarios 1 4        only scenarios 1 and 4
//   pnpm scenarios 6 7 8 9 10 the Phase 4 scenarios (they need the FSM sandbox: see testing-and-validation.md)
// Needs: local Supabase and Redis, `pnpm seed:dev`, `pnpm db:migrate`, and the services
// (`pnpm dev:services`). Every run registers new assets and records: it is local test data.
import { execSync } from 'node:child_process';
import { Report, actors as loadActors, db, ensureSourceDocument } from './lib.mjs';
import { recordRun } from './phase6.mjs';

const SCENARIOS = {
  1: () => import('./s1-ahu-filter.mjs'),
  2: () => import('./s2-pump-bearing.mjs'),
  3: () => import('./s3-conditional.mjs'),
  4: () => import('./s4-failed-criteria.mjs'),
  5: () => import('./s5-knowledge-retrieval.mjs'),
  // Phase 4 (brief §24): live telemetry, detection, alerts, the FSM and monitoring after maintenance.
  6: () => import('./s6-ahu-filter-condition.mjs'),
  7: () => import('./s7-pump-multi-parameter.mjs'),
  8: () => import('./s8-gradual-deterioration.mjs'),
  9: () => import('./s9-sensor-fault.mjs'),
  10: () => import('./s10-condition-persists.mjs'),
  11: () => import('./s11-security-performance.mjs'),
  // Phase 6 (docs/maintenance-assurance/phase-6/test-scenarios-and-test-results.md): outcome
  // verification, recurrence, context, data quality, offline sync, commissioning and the pilot.
  12: () => import('./s12-successful-outcome.mjs'),
  13: () => import('./s13-partial-outcome.mjs'),
  14: () => import('./s14-unsuccessful-outcome.mjs'),
  15: () => import('./s15-inconclusive-outcome.mjs'),
  16: () => import('./s16-recurrence.mjs'),
  17: () => import('./s17-context-priority.mjs'),
  18: () => import('./s18-data-quality.mjs'),
  19: () => import('./s19-offline-sync.mjs'),
  20: () => import('./s20-commissioning-pilot.mjs'),
  21: () => import('./s21-tenant-isolation.mjs'),
};
const wanted = process.argv.slice(2).filter((a) => /^\d+$/.test(a));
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
  try { await mod.run({ actors, report, source }); } catch (e) { error = e; report.fail++; report.checks.push({ name: 'scenario stopped', ok: false, detail: String(e.message).slice(0, 900) }); console.log(`   STOP ${e.message}`); }
  // RECORD_RUNS=1 records each run through the API (POST /validation-runs, SIMULATED; Phase 6).
  if (process.env.RECORD_RUNS === '1') {
    let gitCommit; try { gitCommit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() + (execSync('git status --porcelain', { encoding: 'utf8' }).trim() ? '+dirty' : ''); } catch { /* no git */ }
    const rec = await recordRun(actors.A, { scenarioKey: `s${id}`, title: mod.title, report, startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), error: error?.message, gitCommit });
    console.log(`   recorded validation run: ${rec.status === 201 ? `${rec.body.id} ${rec.body.status}` : `${rec.status} ${JSON.stringify(rec.body).slice(0, 200)}`}`);
  }
  results.push({ id, title: mod.title, pass: report.pass, fail: report.fail, seconds: Math.round((Date.now() - started) / 1000), error: error?.message, failures: report.failures });
}
await db.close();

console.log('\n=== Summary');
for (const r of results) console.log(`  ${r.fail ? 'FAIL' : 'PASS'}  ${r.title}: ${r.pass} passed, ${r.fail} failed (${r.seconds} s)${r.error ? ` — stopped: ${r.error}` : ''}`);
const failed = results.filter((r) => r.fail);
console.log(failed.length ? `\n${failed.length} scenario(s) failed.` : `\nAll ${results.length} scenario(s) passed.`);
process.exit(failed.length ? 1 : 0);
