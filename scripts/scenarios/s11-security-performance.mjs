// Scenario 11 (Phase 4 milestone 7): security and performance checks on the live stack.
// Security: authentication of users, gateways and FSM pushes; role separation and four-eyes on
// Phase 4 decisions; rule documents checked on the way in; another tenant's FSM token changes
// nothing. Performance: telemetry ingestion latency and throughput, and how far evaluation lags
// behind ingestion. The figures are measurements of this local stack, reported, not targets.
import { randomBytes } from 'node:crypto';
import { AS, AST, GATEWAY, MON, msg, ok, uuid } from './lib.mjs';
import { PM, approveValues, fsmFacility, fsmToken, pct, registerAt, sleep, telemetryRig } from './phase4.mjs';
import { AHU_SETTINGS, RULE, RULE_DOC } from './s6-ahu-filter-condition.mjs';

export const title = 'Scenario 11 (Phase 4): security and performance checks';

export async function run({ actors, report: t, source }) {
  const { A, S, T, M } = actors;
  const company = S.companyId;
  let rig = null;
  try {
    t.step('1. Authentication');
    let r = await fetch(`${GATEWAY}${MON}/anomalies`);
    t.check(r.status === 401, 'an API call without a user token is refused', String(r.status));
    r = await fetch(`${GATEWAY}${MON}/anomalies`, { headers: { authorization: `Bearer ${randomBytes(24).toString('base64url')}` } });
    t.check(r.status === 401, 'a forged user token is refused', String(r.status));
    r = await fetch(`${GATEWAY}/api/telemetry/v1/telemetry/batches`, {
      method: 'POST', headers: { authorization: `Gateway ${randomBytes(32).toString('base64url')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ schema: 'hvactor.telemetry.batch/v1', gatewayId: 'GW-UNKNOWN', batchId: uuid(), sentAt: new Date().toISOString(), readings: [{ dataPointId: 'x', measuredAt: new Date().toISOString(), value: 1 }] }),
    });
    t.check(r.status === 401 || r.status === 403, 'telemetry with an unknown gateway credential is refused', String(r.status));
    const forged = await fsmToken(company, randomBytes(32).toString('base64url'));
    r = await fetch(`${GATEWAY}${AS}/fsm/events`, { method: 'POST', headers: { authorization: `Bearer ${forged}`, 'content-type': 'application/json' }, body: JSON.stringify({ jobId: uuid() }) });
    t.check(r.status === 403, 'an FSM push signed with the wrong secret is refused', String(r.status));
    const otherTenant = await fsmToken('another-company-0002');
    const anyJob = (await S('GET', `${AS}/work-orders?view=ALL`)).body?.workOrders?.find((w) => w.fsmJobId);
    if (anyJob) {
      r = await fetch(`${GATEWAY}${AS}/fsm/events`, { method: 'POST', headers: { authorization: `Bearer ${otherTenant}`, 'content-type': 'application/json' }, body: JSON.stringify({ jobId: anyJob.fsmJobId }) });
      const body = await r.json().catch(() => ({}));
      t.check(r.status === 202 && body.synced === 0, "a valid FSM token for another company cannot touch this tenant's work orders", JSON.stringify(body));
    } else t.note('no FSM work order yet (run scenario 6 first) for the cross-tenant push check');

    t.step('2. Roles and four-eyes on Phase 4 decisions');
    const n = Date.now() % 1e9;
    const doc = { ...RULE_DOC, version: `0.0.${n}`, description: `SCENARIO TEST RULE. ${RULE_DOC.description}`, schema: 'hvactor.assurance.engineering-rule/v1', status: 'DRAFT', illustrative: false, sourceReferences: [{ referenceKey: 'SCENARIO.TEST.SOURCE' }] };
    t.check((await T('POST', `${MON}/rules/${RULE}/versions`, { document: doc, changeNote: 'Scenario 11: technician tries' })).status === 403, 'a technician cannot write an engineering rule');
    t.check((await S('POST', `${MON}/rules/${RULE}/versions`, { document: doc, changeNote: 'Scenario 11: supervisor tries' })).status === 403, 'nor can a supervisor');
    r = await A('POST', `${MON}/rules/${RULE}/versions`, { document: { ...doc, status: 'APPROVED' }, changeNote: 'Scenario 11: self-approved document' });
    t.check(r.status === 400 || r.status === 422, 'a document that claims to be APPROVED is refused (approval is recorded on the version, by a second engineer)', msg(r));
    r = await A('POST', `${MON}/rules/${RULE}/versions`, { document: { ...doc, condition: { compare: { left: { input: 'ffdp' }, op: 'gte', right: { constant: { value: 250 } } } } }, changeNote: 'Scenario 11: a bare number' });
    t.check(r.status === 422, 'a constant without a stated reason is not a valid rule (no unexplained thresholds)', msg(r));
    r = await A('POST', `${MON}/rules/${RULE}/versions`, { document: { ...doc, ruleType: 'TREND' }, changeNote: 'Scenario 11: change the rule type' });
    t.check(r.status >= 400 && r.status < 500, 'a new version cannot change the rule type of the key', msg(r));
    r = await A('POST', `${MON}/rules/${RULE}/versions`, { document: doc, changeNote: 'short' });
    t.check(r.status === 400, 'a version needs a change note with its engineering basis');
    r = await A('POST', `${MON}/rules/${RULE}/versions`, { document: doc, changeNote: 'Scenario 11: four-eyes check on a new version (local test data)' });
    t.must(r.status === 201 && r.body.status === 'IN_REVIEW', 'engineer A writes a new version: it is IN_REVIEW, not in use', ok(r) ? r.body.status : msg(r));
    const v = r.body;
    r = await A('POST', `${MON}/rule-versions/${v.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 11: own approval' });
    t.check(r.status === 403 || r.status === 409, 'the author cannot approve their own rule version', `${r.status} ${msg(r)}`);
    r = await A('POST', `${MON}/rules/${RULE}/versions`, { document: { ...doc, version: `0.0.${n + 1}` }, changeNote: 'Scenario 11: a second open version' });
    t.check(r.status === 409, 'only one version of a rule is in review at a time', msg(r));
    r = await B_reject(actors, v.id);
    t.check(ok(r), 'engineer B rejects it (with a reason); the approved version stays in use', ok(r) ? r.body.status : msg(r));
    const cat = (await S('GET', `${MON}/rules`)).body.find((x) => x.ruleKey === RULE && x.scope === 'TENANT');
    const inEffect = cat.versions.filter((x) => x.status === 'APPROVED' && !x.effectiveTo);
    t.check(inEffect.length === 1 && inEffect[0].version === RULE_DOC.version && cat.versions.find((x) => x.version === doc.version)?.status === 'REJECTED', 'the approved version stays in effect; the rejected one is kept, unused', `${inEffect.map((x) => x.version).join(',')} in effect`);
    t.check((await T('POST', `${PM}/policy`, { document: {}, changeNote: 'Scenario 11: technician tries' })).status === 403, 'a technician cannot propose the post-maintenance policy');
    t.check((await T('POST', `${AS}/fsm/settings`, { document: { enabled: true }, changeNote: 'Scenario 11: technician tries' })).status === 403, 'a technician cannot change the FSM integration settings');
    t.check((await S('POST', `${AS}/fsm/settings`, { document: { enabled: true }, changeNote: 'Scenario 11: supervisor tries' })).status === 403, 'nor can a supervisor (facility manager only)');
    r = await M('POST', `${AS}/fsm/settings`, { document: { enabled: true, fsmCompanyId: company, creation: { default: 'SOMETIMES' } }, changeNote: 'Scenario 11: invalid workflow' });
    t.check(r.status === 400 || r.status === 422, 'invalid FSM settings are refused with the reason', msg(r));

    t.step('3. Ingestion performance (this local stack)');
    const facility = await fsmFacility(actors);
    const { assetId, tag } = await registerAt(actors, facility.id, { equipmentType: 'AHU', tagPrefix: 'SCN11-AHU', name: 'Scenario 11 air handling unit', configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' }, criticality: 'LOW' });
    await approveValues(actors, assetId, source.id, { limits: { 'ahu.final_filter.dp': ['warning_high'] }, settings: AHU_SETTINGS });
    await S('PATCH', `${AST}/assets/${assetId}/monitoring`, { enabled: true });
    rig = await telemetryRig(actors, { facilityId: facility.id, assetId, tag, points: [{ parameterKey: 'ahu.supply_fan.run_status' }, { parameterKey: 'ahu.supply_fan.output_frequency' }, { parameterKey: 'ahu.final_filter.dp', range: [0, 1000] }] });
    const N = 60;
    const t0 = Date.now();
    let accepted = 0;
    for (let i = 0; i < N; i++) {
      const ack = await rig.send({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': 140 + (i % 5) });
      accepted += ack.accepted ?? 0;
      await sleep(5); // distinct measuredAt per batch
    }
    const seconds = (Date.now() - t0) / 1000;
    t.check(accepted === N * 3, 'every reading of a sequential burst is accepted', `${accepted}/${N * 3}`);
    t.note(`ingestion: ${N} batches of 3 readings in ${seconds.toFixed(1)} s (${(N / seconds).toFixed(1)} batches/s); latency p50 ${pct(rig.stats.ms, 50)} ms, p95 ${pct(rig.stats.ms, 95)} ms, max ${Math.max(...rig.stats.ms)} ms`);
    t.check(pct(rig.stats.ms, 95) < 2000, 'p95 ingestion latency is under 2 s on this stack (sanity bound, not a service level)', `${pct(rig.stats.ms, 95)} ms`);
    const lastSent = Date.now();
    const caught = await (async () => {
      for (let i = 0; i < 60; i++) {
        const c = (await S('GET', `${MON}/assets/${assetId}/condition`)).body;
        const at = Date.parse(c?.operatingState?.evaluatedAt ?? 0);
        if (at >= lastSent - 1000) return Date.now() - lastSent;
        await sleep(500);
      }
      return null;
    })();
    t.check(caught !== null, 'evaluation keeps up: the asset is evaluated on the newest readings shortly after the burst', caught === null ? 'not caught up in 30 s' : `${caught} ms after the last batch`);
    const dup = await fetch(`${GATEWAY}/api/telemetry/v1/telemetry/batches`, { method: 'POST', headers: { authorization: `Gateway ${rig.credential}`, 'content-type': 'application/json' }, body: JSON.stringify({ schema: 'hvactor.telemetry.batch/v1', gatewayId: rig.serial, batchId: uuid(), sentAt: new Date().toISOString(), readings: [{ dataPointId: 'not-a-point-of-this-gateway', measuredAt: new Date().toISOString(), value: 1 }] }) });
    const dj = await dup.json().catch(() => ({}));
    t.check((dj.rejected ?? 0) === 1 && (dj.accepted ?? 0) === 0, 'a reading for a data point this gateway does not own is rejected, with the reason', JSON.stringify(dj.rejections ?? dj).slice(0, 160));
  } finally {
    rig?.stop();
  }
}

async function B_reject({ B }, id) {
  return B('POST', `${MON}/rule-versions/${id}/decision`, { decision: 'REJECTED', comment: 'Scenario 11: four-eyes check only, not for use' });
}
