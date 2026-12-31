// Scenario 17 (Phase 6 brief, Demo 5: context-aware prioritisation): the same filter condition on
// two AHUs. One serves an area assessed CRITICAL, the other an area assessed LOW. The technical
// severity is the same; the contextual priority and the work priority differ, with the reasons
// recorded. Nothing controls equipment: the result is a priority for people to act on.
// Area criticality and the context priority policy are local test data (labelled), decided by
// people through the API, as a tenant would.
import { AST, MON, db, msg, ok, stamp } from './lib.mjs';
import { alertsFor, fsmFacility, poll, proposedFor, recsOf, ruleAnomaly } from './phase4.mjs';
import { RULE, ahuFilterSetup, rising } from './s6-ahu-filter-condition.mjs';

export const title = 'Scenario 17 (Phase 6): context-aware prioritisation of the same condition';
const LABEL = 'SCENARIO TEST CONTEXT (local test data, not a facility assessment)';
const POLICY = { matrix: { WARNING: { HIGH: 'HIGH', SEVERE: 'CRITICAL' }, CRITICAL: { HIGH: 'CRITICAL', SEVERE: 'EMERGENCY' } }, raiseWhenNoBackup: false, lowerWhenInactive: false, complianceMinimum: 'HIGH', unknownScheduleIsOperational: true };

async function ensurePolicy({ M, S }) {
  const list = (await M('GET', `${AST}/context-priority-policies`)).body;
  const approved = (Array.isArray(list) ? list : []).find((p) => p.status === 'APPROVED');
  if (approved) return { policy: approved, reused: true };
  const r = await M('POST', `${AST}/context-priority-policies`, { document: POLICY, changeNote: `${LABEL}: matrix for the Phase 6 scenarios` });
  if (!ok(r)) throw new Error(`propose context policy: ${r.status} ${msg(r)}`);
  const d = await S('POST', `${AST}/context-priority-policies/${r.body.id}/decision`, { decision: 'APPROVED', comment: 'Phase 6 scenario harness (local test data)' });
  if (!ok(d)) throw new Error(`approve context policy: ${d.status} ${msg(d)}`);
  return { policy: d.body, reused: false, proposedBy: r.body.proposedBy ?? r.body.createdBy, decidedBy: d.body.decidedBy };
}

async function area({ A, S }, buildingId, code, criticality) {
  const a = await S('POST', `${AST}/buildings/${buildingId}/areas`, { code, name: `Scenario area ${code}`, areaType: 'OFFICE', description: LABEL });
  if (!ok(a)) throw new Error(`area ${code}: ${a.status} ${msg(a)}`);
  const c = await A('POST', `${AST}/areas/${a.body.id}/criticality`, { criticality, rationale: `${LABEL}: assessed ${criticality} for the scenario` });
  if (!ok(c)) throw new Error(`criticality ${code}: ${c.status} ${msg(c)}`);
  return a.body;
}

export async function run({ actors, report: t, source }) {
  const { A, M, S } = actors;
  const rigs = [];
  try {
    t.step('Setup: an approved context policy, two areas (CRITICAL and LOW), two AHUs serving them');
    const pol = await ensurePolicy(actors);
    t.check(pol.policy.status === 'APPROVED', 'the context priority policy is approved by a second person (four eyes)', pol.reused ? 'approved earlier' : `${pol.proposedBy} → ${pol.decidedBy}`);
    // Both units and the building on one facility (an area link stays inside a facility).
    const facility = await fsmFacility(actors, { room: 2 });
    const s = stamp();
    const b = await S('POST', `${AST}/facilities/${facility.id}/buildings`, { code: `B${s}`.slice(0, 40), name: `Scenario 17 building ${s}` });
    t.must(ok(b), 'a building is added to the facility', ok(b) ? '' : msg(b));
    const critical = await area(actors, b.body.id, `CR-${s}`, 'CRITICAL');
    const low = await area(actors, b.body.id, `LO-${s}`, 'LOW');
    t.check(!!critical.id && !!low.id, 'two areas with their assessed criticality (rationale recorded)', `${critical.code}, ${low.code}`);

    const one = await ahuFilterSetup(actors, source, { tagPrefix: 'SCN17-AHU-C', name: 'Scenario 17 AHU serving a critical area', criticality: 'MEDIUM', facility });
    const two = await ahuFilterSetup(actors, source, { tagPrefix: 'SCN17-AHU-L', name: 'Scenario 17 AHU serving a low area', criticality: 'MEDIUM', facility });
    rigs.push(one.rig, two.rig);
    for (const [x, ar] of [[one, critical], [two, low]]) {
      const l = await S('POST', `${AST}/assets/${x.assetId}/areas`, { areaId: ar.id, serviceType: 'COOLING', role: 'PRIMARY', coverage: 'FULL', notes: LABEL });
      t.must(ok(l), `the AHU ${x.tag} is linked to the area it serves`, ok(l) ? ar.code : msg(l));
    }
    const ctx = (await S('GET', `${AST}/assets/${one.assetId}/context-evaluation?severity=WARNING`)).body;
    t.check(JSON.stringify(ctx).includes(critical.code), 'the asset context names the served area', JSON.stringify(ctx).slice(0, 160));

    t.step('1. The same condition on both units (same test readings)');
    const dpA = rising(255, 2, 300);
    const dpB = rising(255, 2, 300);
    one.rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': dpA() }));
    two.rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': dpB() }));
    const [a1, a2] = await Promise.all([one, two].map((x) => poll(async () => { const a = await ruleAnomaly(x.assetId, RULE); return a?.status === 'ACTIVE' ? a : null; }, { seconds: 120, every: 2000 })));
    t.must(!!a1 && !!a2, 'the anomaly is raised on both units');
    t.check(a1.severity === a2.severity, 'the technical severity is the same on both', `${a1.severity} / ${a2.severity}`);

    t.step('2. Contextual priority of the alerts');
    const [al1] = await poll(async () => { const x = await alertsFor(a1.id); return x.length ? x : null; }, { seconds: 20 });
    const [al2] = await poll(async () => { const x = await alertsFor(a2.id); return x.length ? x : null; }, { seconds: 20 });
    const c1 = await M('POST', `${MON}/alerts/${al1.id}/context`, {});
    const c2 = await M('POST', `${MON}/alerts/${al2.id}/context`, {});
    t.check(ok(c1) && ok(c2), 'the facility manager has the context assessed for both alerts', `${c1.status} ${c2.status}`);
    const rows = await db.rows(`SELECT id, severity::text sev, context_priority::text cp, operational_impact::text imp, context FROM alerts WHERE id IN ($1, $2)`, al1.id, al2.id);
    const r1 = rows.find((x) => x.id === al1.id);
    const r2 = rows.find((x) => x.id === al2.id);
    t.check(r1.imp === 'SEVERE' && r2.imp === 'LOW', 'operational impact follows the served area: SEVERE for the critical area, LOW for the other', `${r1.imp} / ${r2.imp}`);
    const rank = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'EMERGENCY'];
    t.check(rank.indexOf(r1.cp) > rank.indexOf(r2.cp), 'the alert on the unit serving the critical area has the higher contextual priority', `${r1.cp} vs ${r2.cp}`);
    t.check(r1.sev === r2.sev && r1.sev === a1.severity, 'the alert severity itself is not changed by context (kept separate)', `${r1.sev} / ${r2.sev}`);
    t.check(JSON.stringify(r1.context ?? {}).includes(critical.code) && /matrix|policy/i.test(JSON.stringify(r1.context ?? {})), 'the reasons name the area and the policy rule applied', JSON.stringify(r1.context?.reasons ?? r1.context).slice(0, 220));

    t.step('3. Work priority of the recommendations');
    const [p1, p2] = await Promise.all([proposedFor(S, one.assetId, a1.id), proposedFor(S, two.assetId, a2.id)]);
    t.must(!!p1 && !!p2, 'a recommendation is proposed for each');
    const wr = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];
    t.check(wr.indexOf(p1.priority) >= wr.indexOf(p2.priority), 'the work priority for the critical area is not lower than for the low area', `${p1.priority} vs ${p2.priority}`);
    const d1 = (await S('GET', `/api/assurance/v1/recommendations/${p1.id}`)).body;
    t.note(`priority reasons (critical area): ${JSON.stringify(d1.basis?.engine?.priority?.reasons ?? d1.priorityReasons ?? []).slice(0, 300)}`);
    t.check(p1.status === 'PROPOSED' && p2.status === 'PROPOSED', 'both stay proposals for a person to approve: no automatic work or control action');
    const recs = [...(await recsOf(S, one.assetId)), ...(await recsOf(S, two.assetId))];
    t.check(recs.every((x) => x.status !== 'APPROVED'), 'nothing was approved or dispatched by the system');
    t.note(`alerts ${al1.id} (${r1.cp}) and ${al2.id} (${r2.cp}); assets ${one.tag}, ${two.tag}`);
  } finally {
    for (const r of rigs) r.stop();
  }
}
