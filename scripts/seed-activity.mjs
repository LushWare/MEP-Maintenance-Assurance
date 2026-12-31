// Sample activity for the LOCAL demo tenant: for every unit seeded by pnpm seed:orgs, a condition
// found by an approved rule (an alert, a problem and suggested work), then taken to one of six
// stages in turn, so the Conditions, Work Orders and Assurance pages all have something to show:
//
//   0 found          alert not seen yet, suggested work waiting for a decision
//   1 seen           alert acknowledged, suggested work waiting for a decision
//   2 ordered        suggestion approved; FSM job created (SCHEDULED) with its assurance record
//   3 on site        FSM job ON_SITE; the technician has filled in the inspection, not submitted
//   4 done           inspection submitted, FSM job COMPLETED; waiting for the supervisor's check
//   5 assured        work verified, outcome assessed, approved and finalized (ASSURED)
//
// Everything goes through the API, as people would, with the scenario harness's helpers
// (scripts/scenarios): the rules and procedures are adopted and published by two engineers, and
// the per-unit values a procedure needs are the labelled scenario TEST FIXTURES, proposed by one
// engineer and approved by another, exactly as in the scenarios. They are NOT engineering values.
// Triggers: AHUs by the time-based filter rule (days since commissioning), pumps by a recorded
// abnormal shutdown. The FSM integration is switched on (AUTOMATIC) against the local FSM sandbox.
//
// Needs the stack running (pnpm dev, including the FSM sandbox), pnpm seed:dev and pnpm seed:orgs.
// Refuses anything but localhost. A unit that already has suggested work is left as it is.
process.env.SCENARIO_USER_DOMAIN ??= process.env.DEV_ACTIVITY_USER_DOMAIN ?? 'mep.local';

const lib = await import('./scenarios/lib.mjs');
const { AS, AST, MON, actors: getActors, completeForm, ensureRule, ensureSourceDocument, inspection, msg, ok, poll, publishProcedure, satisfyReadiness, sleep } = lib;
const { jobStatus, sandbox, workOrderFor } = await import('./scenarios/phase4.mjs');
const { BASE_ANSWERS, decide, finalize, outcomeView } = await import('./scenarios/phase6.mjs');

const PLANS = {
  AHU: {
    rule: 'AHU.FILTER_INSPECTION_DUE', procedure: 'AHU.PROC.FILTER_INSPECT_REPLACE', requirement: 'AHU.REQ.FILTER_INSPECT_REPLACE',
    settings: ['maintenance.filter_inspection.interval_days'],
    /** Settings that apply only to some configurations. */
    settingsFor: (cfg) => (cfg.fan_speed_control === 'VFD' ? ['assessment.filter_dp.min_fan_frequency'] : []),
    answers: { ...BASE_ANSWERS, 'exec.batch': 'Sample filter batch (local sample data)' }, skip: ['prep.asset_label'],
  },
  CHW_PUMP: {
    rule: 'CHWP.FAULT_OR_ABNORMAL_SHUTDOWN', procedure: 'CHWP.PROC.PUMP_BEARING_INSPECT', requirement: 'CHWP.REQ.PUMP_BEARING_INSPECT',
    settings: [],
    answers: {
      'pre.vib_pump': 3.1, 'pre.vib_motor': 1.9, 'pre.brg_temp': 52, 'pre.current': 21, 'pre.freq': 48,
      'pre.noise': 'NORMAL', 'pre.seal': 'NONE', 'pre.mounting': 'OK',
      'insp.coupling': 'OK', 'insp.rotation': 'OK', 'insp.alignment': 'WITHIN_TOLERANCE', 'insp.alignment_values': 'Within the tolerance of the test source (sample data)',
      'insp.lubrication': 'RELUBRICATED',
      'post.vib_pump': 2.2, 'post.vib_motor': 1.8, 'post.brg_temp': 47, 'post.current': 20, 'post.freq': 48, 'post.seal': 'NONE',
      'close.notes': 'Bearing relubricated; noise not reproduced after restart (sample data).',
    },
    skip: [],
  },
};
const STAGES = ['found', 'seen', 'ordered', 'on site', 'done', 'assured'];
const NOTE = 'Sample data (local development seed)';

const actors = await getActors();
const { A, S, T, M } = actors;
const company = S.companyId;
const fail = (what, r) => { throw new Error(`${what}: ${r.status} ${msg(r)}`); };

// ------------------------------------------------------------------ tenant setup (once)

console.log(`Tenant ${company}: rules, procedures and the FSM connection`);
const source = await ensureSourceDocument(actors);
for (const p of Object.values(PLANS)) {
  await ensureRule(actors, p.rule);
  await publishProcedure(actors, p.procedure);
}
const fsm = (await M('GET', `${AS}/fsm/settings`)).body;
if (!fsm?.connection?.ok) throw new Error(`The FSM connection is not configured (${(fsm?.connection?.missing ?? []).join(', ')}): is pnpm dev running with the fsm-sandbox?`);
const doc = fsm.active?.document;
if (!doc?.enabled || doc.fsmCompanyId !== company || doc.creation?.default !== 'AUTOMATIC') {
  const r = await M('POST', `${AS}/fsm/settings`, { document: { enabled: true, fsmCompanyId: company, creation: { default: 'AUTOMATIC' } }, changeNote: `${NOTE}: work orders are created as soon as suggested work is approved` });
  if (!ok(r)) fail('FSM settings', r);
}

const facilities = (await S('GET', `${AST}/facilities`)).body;
for (const f of facilities) {
  if (!f.customerId) { console.log(`  ${f.code} has no FSM customer id (reseed with pnpm dev:reset --yes and pnpm seed:orgs): its units get no work orders`); continue; }
  const city = f.name.split(' ')[0];
  const c = await sandbox(company, 'POST', '/__sandbox/customers', { id: f.customerId, firstName: f.name, lastName: `(${f.code})`, addresses: [{ line1: `${f.name}, main entrance`, city, postcode: '00000', isPrimary: true }] });
  if (c.status !== 200) throw new Error(`FSM sandbox customer for ${f.code}: ${c.status} ${JSON.stringify(c.body).slice(0, 200)}`);
}

// ------------------------------------------------------------------ one unit

const assets = (await S('GET', `${AST}/assets`)).body.filter((a) => PLANS[a.equipmentType]).sort((a, b) => a.assetTag.localeCompare(b.assetTag));
const bySite = new Map();
for (const a of assets) bySite.set(a.facility.code, [...(bySite.get(a.facility.code) ?? []), a]);
const sites = [...bySite.keys()].sort();
const stageOf = (a) => (bySite.get(a.facility.code).indexOf(a) + sites.indexOf(a.facility.code)) % STAGES.length;

const recsOf = async (assetId, status = 'ALL') => { const l = (await S('GET', `${AS}/recommendations?assetId=${assetId}&status=${status}`)).body; return Array.isArray(l) ? l : []; };
const toFinish = [];

async function seedUnit(a) {
  const plan = PLANS[a.equipmentType];
  const stage = stageOf(a);
  if ((await recsOf(a.id)).length) return `${a.assetTag}: already has suggested work, left as it is`;

  const detail = (await A('GET', `${AST}/assets/${a.id}`)).body;
  await satisfyReadiness(actors, a.id, plan.procedure, source.id, { settings: [...plan.settings, ...(plan.settingsFor?.(detail.configuration ?? {}) ?? [])] });
  let r = await S('PATCH', `${AST}/assets/${a.id}/monitoring`, { enabled: true });
  if (!ok(r)) fail('monitoring on', r);
  if (a.equipmentType === 'AHU') {
    r = await S('POST', `${MON}/assets/${a.id}/evaluate`, {});
    if (!ok(r)) fail('evaluate', r);
  } else {
    const bearing = detail.components.find((c) => c.type === 'BEARING' && /inboard/i.test(c.label)) ?? detail.components.find((c) => c.type === 'BEARING');
    r = await T('POST', `${AST}/assets/${a.id}/events`, { eventType: 'ABNORMAL_SHUTDOWN', occurredAt: new Date(Date.now() - 3_600_000).toISOString(), componentId: bearing?.id, description: 'Pump tripped; the operator reports bearing noise (sample data)', externalRef: `SAMPLE-${a.assetTag}` });
    if (r.status !== 201) fail('record shutdown', r);
  }
  const rec = await poll(async () => (await recsOf(a.id)).find((x) => x.status === 'PROPOSED' && x.requirementVersion?.requirement?.requirementKey === plan.requirement), { seconds: 40 });
  if (!rec) throw new Error('no suggested work was proposed');
  const alert = await poll(async () => { const l = (await S('GET', `${MON}/alerts?assetId=${a.id}`)).body; return Array.isArray(l) && l[0]; }, { seconds: 20 });
  if (stage === 0) return `${a.assetTag}: ${STAGES[stage]}`;

  if (alert) {
    r = await S('POST', `${MON}/alerts/${alert.id}/acknowledge`, { comment: `Seen; planning the work (${NOTE.toLowerCase()})` });
    if (!ok(r)) fail('acknowledge alert', r);
  }
  if (stage === 1) return `${a.assetTag}: ${STAGES[stage]}`;

  r = await S('POST', `${AS}/recommendations/${rec.id}/decision`, { decision: 'APPROVED', comment: `Approved for the next visit (${NOTE.toLowerCase()})` });
  if (!ok(r)) fail('approve suggested work', r);
  const link = await workOrderFor(S, rec.id, 40);
  if (!link?.record?.id) throw new Error('no FSM work order was created (see the Work Orders page for the request)');
  const recordId = link.record.id;
  await jobStatus(company, link.fsmJobId, 'SCHEDULED');
  if (stage === 2) return `${a.assetTag}: ${STAGES[stage]} (${link.fsmJobNumber}, ${link.record.recordNumber})`;

  await jobStatus(company, link.fsmJobId, 'EN_ROUTE', 'ON_SITE');
  const insp = inspection(T, recordId);
  r = await insp.start();
  if (r.status !== 201) fail('start inspection', r);
  const log = await completeForm(insp, plan.answers, { skip: plan.skip, tag: a.assetTag });
  const bad = log.filter(([, s]) => typeof s === 'number' && s >= 300);
  if (bad.length) throw new Error(`inspection answers refused: ${bad.map((x) => x.join(' ')).join(' | ').slice(0, 300)}`);
  if (stage === 3) return `${a.assetTag}: ${STAGES[stage]} (${link.fsmJobNumber}, ${link.record.recordNumber})`;

  r = await insp.submit();
  if (!ok(r)) fail('submit inspection', r);
  await jobStatus(company, link.fsmJobId, 'COMPLETED');
  if (stage === 4) return `${a.assetTag}: ${STAGES[stage]} (${link.fsmJobNumber}, ${link.record.recordNumber})`;

  r = await S('POST', `${AS}/records/${recordId}/verification/review`, { decision: 'VERIFY', note: `Readings and photos checked (${NOTE.toLowerCase()})` });
  if (!ok(r)) fail('verify', r);
  toFinish.push({ tag: a.assetTag, recordId, recordNumber: link.record.recordNumber, at: Date.now() });
  return `${a.assetTag}: verified, outcome to follow (${link.fsmJobNumber}, ${link.record.recordNumber})`;
}

// ------------------------------------------------------------------ run

console.log(`\n${assets.length} units on ${sites.length} sites`);
const failures = [];
const queue = [...assets];
const worker = async () => {
  for (let a = queue.shift(); a; a = queue.shift()) {
    try { console.log(`  ${await seedUnit(a)}`); } catch (e) { failures.push(a.assetTag); console.log(`  FAILED ${a.assetTag}: ${e.message}`); }
  }
};
await Promise.all(Array.from({ length: Number(process.env.DEV_ACTIVITY_PARALLEL ?? 4) }, worker));

// The post-maintenance observation window (the test setting, 60 s) has to close before the outcome
// can be assessed; then the supervisor re-evaluates, approves the outcome and finalizes the record.
if (toFinish.length) {
  const wait = Math.max(0, 75_000 - (Date.now() - Math.min(...toFinish.map((x) => x.at))));
  console.log(`\nWaiting ${Math.ceil(wait / 1000)} s for the observation window of ${toFinish.length} verified records`);
  await sleep(wait);
  for (const x of toFinish) {
    try {
      const v = await poll(async () => {
        await S('POST', `${AS}/records/${x.recordId}/verification/evaluate`);
        const o = await outcomeView(S, x.recordId);
        return o?.assessment?.classification && o.assessment.classification !== 'PENDING_VERIFICATION' ? o : null;
      }, { seconds: 90, every: 5000 });
      if (!v) throw new Error('the outcome is still pending verification');
      if (v.review?.requirement !== 'AUTO') {
        const d = await decide(S, x.recordId, { kind: 'APPROVE', reason: `Readings and photos reviewed (${NOTE.toLowerCase()})` });
        if (!ok(d)) fail(`approve ${v.assessment.classification} outcome`, d);
      }
      const f = await finalize(S, x.recordId);
      if (!ok(f)) fail('finalize', f);
      console.log(`  ${x.tag}: ${STAGES[5]}, ${f.body.finalOutcome} (${x.recordNumber})`);
    } catch (e) { failures.push(x.tag); console.log(`  FAILED ${x.tag} outcome: ${e.message}`); }
  }
}

await lib.db.close();
console.log(failures.length ? `\nDone with ${failures.length} failure(s): ${failures.join(', ')}` : '\nDone. Sample data only: the values used are labelled scenario test fixtures.');
process.exit(failures.length ? 1 : 0);
