// Phase 4 harness additions (docs/maintenance-assurance/testing-and-validation.md): live test
// telemetry through a provisioned gateway, time-compressed tenant rules written and approved by two
// engineers, the post-maintenance policy, and the FSM sandbox. LOCAL stack only, like lib.mjs.
//
// Time compression: the platform rules average over 15 minutes and persist for 30. The scenario
// rules (SCN.*) are tenant rules with windows of seconds, so a demonstration runs in minutes. They
// are labelled test rules, cite the scenario test source, and compare against the same approved
// per-asset values (the labelled fixtures) as the platform rules do: no threshold is invented.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FIXTURE_LABEL, fixtureFor } from './fixtures.mjs';
import { AS, AST, GATEWAY, MON, SOURCE_KEY, db, msg, ok, poll, root, sleep, stamp, uuid } from './lib.mjs';

const env = process.env;
const TEL = '/api/telemetry/v1';
export const PM = `${MON}/post-maintenance`;
export const LABEL = 'SCENARIO TEST RULE (time-compressed so the demonstration runs in minutes; local test data, not engineering guidance)';
const r_ = (r) => `${r.status} ${msg(r)}`;

// ------------------------------------------------------------------ assets and values

/** A facility whose customer exists in the FSM sandbox (upserted each run: the sandbox may be new). */
export async function fsmFacility({ S }) {
  const list = (await S('GET', `${AST}/facilities`)).body;
  let f = (Array.isArray(list) ? list : []).find((x) => x.code === 'SCN4');
  if (!f) {
    const r = await S('POST', `${AST}/facilities`, { code: 'SCN4', name: 'Phase 4 scenario site', timezone: 'Asia/Dubai', customerId: uuid() });
    if (!ok(r)) throw new Error(`create facility: ${r_(r)}`);
    f = r.body;
  }
  if (!f.customerId) throw new Error('facility SCN4 has no FSM customer id');
  const c = await sandbox(S.companyId, 'POST', '/__sandbox/customers', { id: f.customerId, firstName: 'Scenario', lastName: 'Facilities (test)', addresses: [{ line1: '4 Scenario Road', city: 'Dubai', postcode: '00000', isPrimary: true }] });
  if (c.status !== 200) throw new Error(`sandbox customer: ${c.status} ${JSON.stringify(c.body).slice(0, 200)}`);
  return f;
}

/** Registers an asset from the platform template in the given facility. */
export async function registerAt({ S }, facilityId, { equipmentType, tagPrefix, name, configuration, criticality }) {
  const templates = (await S('GET', `${AST}/templates`)).body;
  const t = (Array.isArray(templates) ? templates : templates.items).find((x) => x.equipmentType === equipmentType && x.scope === 'PLATFORM');
  const tag = `${tagPrefix}-${stamp()}`;
  const r = await S('POST', `${AST}/assets`, {
    facilityId, fsmEquipmentId: `SCN-${tag}`, assetTag: tag, name: `${name} (${tag})`, templateKey: t.templateKey, templateVersion: t.versions[0].version,
    configuration, criticality, commissionedAt: new Date(Date.now() - 365 * 86_400_000).toISOString(),
  });
  if (r.status !== 201) throw new Error(`register ${tag}: ${r_(r)}`);
  return { assetId: r.body.asset.id, tag, fsmEquipmentId: `SCN-${tag}` };
}

/**
 * The fixture limit levels and settings a rule compares against, approved for this asset: engineer
 * A proposes (citing the scenario source), engineer B approves. Values already approved are kept.
 */
export async function approveValues({ A, B }, assetId, sourceId, { limits = {}, settings = [] } = {}) {
  const asset = (await A('GET', `${AST}/assets/${assetId}`)).body;
  const proposals = [];
  for (const [parameterKey, levels] of Object.entries(limits)) {
    const have = asset.parameters.find((p) => p.key === parameterKey)?.approvedLimitSet?.values ?? {};
    if (levels.every((l) => typeof have[l] === 'number')) continue;
    const f = fixtureFor('limit', parameterKey);
    const values = { ...have, ...Object.fromEntries(Object.entries(f.values).filter(([l]) => levels.includes(l))) };
    const r = await A('POST', `${AST}/assets/${assetId}/limit-sets`, { parameterKey, unit: f.unit, values, rationale: `${FIXTURE_LABEL} Phase 4 scenario.`, sourceReferenceIds: [sourceId] });
    if (!ok(r)) throw new Error(`propose limits ${parameterKey}: ${r_(r)}`);
    proposals.push(['LIMIT_SET', r.body.id]);
  }
  for (const settingKey of settings) {
    if (asset.settings.find((s) => s.key === settingKey)?.status === 'APPROVED') continue;
    const f = fixtureFor('setting', settingKey);
    const r = await A('POST', `${AST}/assets/${assetId}/settings`, { settingKey, value: f.value, unit: f.unit, rationale: `${FIXTURE_LABEL} Phase 4 scenario.`, sourceReferenceIds: [sourceId] });
    if (!ok(r)) throw new Error(`propose setting ${settingKey}: ${r_(r)}`);
    proposals.push(['SETTING', r.body.id]);
  }
  for (const [subjectType, subjectId] of proposals) {
    const r = await B('POST', `${AST}/approvals`, { subjectType, subjectId, decision: 'APPROVED', comment: 'Phase 4 scenario harness (local test data)' });
    if (!ok(r)) throw new Error(`approve ${subjectType}: ${r_(r)}`);
  }
  return proposals.length;
}

// ------------------------------------------------------------------ rules

/**
 * A tenant rule written by engineer A (POST /rules/:key/versions) and approved by engineer B.
 * Reused when the tenant already has this version approved. Bump `version` to change a document.
 */
export async function ensureTenantRule({ A, B }, doc) {
  const full = { schema: 'hvactor.assurance.engineering-rule/v1', status: 'DRAFT', illustrative: false, sourceReferences: [{ referenceKey: SOURCE_KEY, note: 'Scenario test source (local test data)' }], ...doc, description: `${LABEL}. ${doc.description}` };
  const cat = (await A('GET', `${MON}/rules`)).body;
  const tenant = (Array.isArray(cat) ? cat : []).find((r) => r.ruleKey === doc.ruleKey && r.scope === 'TENANT');
  const same = tenant?.versions.find((v) => v.version === doc.version);
  if (same?.status === 'APPROVED') return { id: same.id, reused: true };
  let id = same?.status === 'IN_REVIEW' ? same.id : null;
  if (!id) {
    const r = await A('POST', `${MON}/rules/${doc.ruleKey}/versions`, { document: full, changeNote: `${LABEL}: written for the Phase 4 scenarios.` });
    if (!ok(r)) throw new Error(`write rule ${doc.ruleKey}: ${r_(r)} ${JSON.stringify(r.body?.issues ?? []).slice(0, 400)}`);
    id = r.body.id;
  }
  const d = await B('POST', `${MON}/rule-versions/${id}/decision`, { decision: 'APPROVED', comment: 'Phase 4 scenario harness review (local test data)' });
  if (!ok(d)) throw new Error(`approve rule ${doc.ruleKey}: ${r_(d)}`);
  return { id, reused: false };
}

// ------------------------------------------------------------------ post-maintenance policy

/**
 * The tenant's monitoring policy: an approved one is used as it is (its window decides how long
 * the scenarios wait); without one, engineers A and B approve a short test window.
 */
export async function ensurePostMaintenancePolicy({ A, B }) {
  const cur = (await A('GET', `${PM}/policy`)).body;
  if (cur?.active) return { policy: cur.active, reused: true };
  const r = await A('POST', `${PM}/policy`, {
    document: { observationWindowSeconds: 60, minEvaluations: 2, minEvaluableShare: 0.5, recurrenceWindowSeconds: 0 },
    changeNote: `${FIXTURE_LABEL} Short window so the Phase 4 scenarios conclude while they run.`,
  });
  if (!ok(r)) throw new Error(`propose post-maintenance policy: ${r_(r)}`);
  const d = await B('POST', `${PM}/policy/${r.body.id}/decision`, { decision: 'APPROVED', comment: 'Phase 4 scenario harness (local test data)' });
  if (!ok(d)) throw new Error(`approve post-maintenance policy: ${r_(d)}`);
  return { policy: d.body, reused: false };
}

// ------------------------------------------------------------------ telemetry

/**
 * A gateway in the asset's facility, one data point per parameter, mapped to the asset.
 * `send(values)` posts one batch measured now (mappings start now: readings are never back-dated).
 * `run(fn, everyMs)` streams `fn()` in the background until `stop()`, as a gateway would.
 */
export async function telemetryRig({ S }, { facilityId, assetId, tag, points }) {
  const asset = (await S('GET', `${AST}/assets/${assetId}`)).body;
  const g = await S('POST', `${TEL}/gateways`, { facilityId, serialNumber: `GW-${tag}`, name: `Scenario gateway ${tag}` });
  if (!ok(g)) throw new Error(`provision gateway: ${r_(g)}`);
  const serial = g.body.gateway.serialNumber;
  const credential = g.body.credential;
  const refs = {};
  const dataPoints = {};
  for (const p of points) {
    const prm = asset.parameters.find((x) => x.key === p.parameterKey);
    if (!prm) throw new Error(`asset has no parameter ${p.parameterKey}`);
    const bool = prm.unit === 'bool';
    const dp = await S('POST', `${TEL}/gateways/${g.body.gateway.id}/data-points`, {
      externalRef: `${tag}/${p.parameterKey}`, source: p.source ?? 'BMS', valueType: bool ? 'BOOLEAN' : 'NUMBER', unit: prm.unit,
      ...(p.range ? { measurementRangeMin: p.range[0], measurementRangeMax: p.range[1] } : {}), samplingIntervalSeconds: 3, staleAfterSeconds: p.staleAfterSeconds ?? 60,
    });
    if (!ok(dp)) throw new Error(`data point ${p.parameterKey}: ${r_(dp)}`);
    const m = await S('POST', `${TEL}/data-points/${dp.body.id}/mappings`, { assetId, parameterKey: p.parameterKey });
    if (!ok(m)) throw new Error(`map ${p.parameterKey}: ${r_(m)}`);
    refs[p.parameterKey] = `${tag}/${p.parameterKey}`;
    dataPoints[p.parameterKey] = dp.body.id;
  }
  const stats = { batches: 0, readings: 0, ms: [] };
  const send = async (values) => {
    const at = new Date().toISOString();
    const readings = Object.entries(values).filter(([, v]) => v !== undefined).map(([k, v]) => ({ dataPointId: refs[k], measuredAt: at, value: v, sourceQuality: 'GOOD' }));
    const t0 = Date.now();
    const r = await fetch(`${GATEWAY}${TEL}/telemetry/batches`, {
      method: 'POST', headers: { authorization: `Gateway ${credential}`, 'content-type': 'application/json' },
      body: JSON.stringify({ schema: 'hvactor.telemetry.batch/v1', gatewayId: serial, batchId: uuid(), sentAt: at, readings }),
    });
    const body = await r.json().catch(() => null);
    if (r.status !== 200) throw new Error(`telemetry batch: ${r.status} ${JSON.stringify(body).slice(0, 200)}`);
    stats.batches++; stats.readings += readings.length; stats.ms.push(Date.now() - t0);
    return body;
  };
  let timer = null;
  let errors = 0;
  let lastError = null;
  const run = (fn, everyMs = 3000) => {
    stop();
    let busy = false;
    const tick = async () => { if (busy) return; busy = true; try { const v = fn(); if (v) await send(v); } catch (e) { errors++; lastError = e.message; } finally { busy = false; } };
    tick();
    timer = setInterval(tick, everyMs);
  };
  function stop() { if (timer) clearInterval(timer); timer = null; }
  return { send, run, stop, refs, dataPoints, serial, gatewayId: g.body.gateway.id, credential, stats, errors: () => ({ count: errors, last: lastError }) };
}

// ------------------------------------------------------------------ FSM sandbox

const SBX = env.FSM_SANDBOX_URL ?? env.FSM_JOB_SERVICE_URL ?? 'http://127.0.0.1:4090';
let mint;
/** The FSM service-token secret: the file named by FSM_SECRET_FILE, or FSM_SERVICE_TOKEN_SECRET. */
export function fsmSecret() {
  return env.FSM_SECRET_FILE ? readFileSync(env.FSM_SECRET_FILE, 'utf8').trim() : env.FSM_SERVICE_TOKEN_SECRET ?? null;
}
export async function fsmToken(companyId, secret = fsmSecret()) {
  if (!mint) mint = (await import(pathToFileURL(path.join(root, 'apps/fsm-sandbox/src/sandbox.mjs')).href)).mintToken;
  if (!secret) throw new Error('The FSM sandbox needs FSM_SERVICE_TOKEN_SECRET (or FSM_SECRET_FILE): see testing-and-validation.md');
  return mint(secret, { companyId, role: 'super_admin', actor: 'scenario', issuer: env.FSM_TOKEN_ISSUER ?? 'tscrm-local' });
}
export async function sandbox(companyId, method, p, body) {
  const r = await fetch(`${SBX}${p}`, { method, headers: { authorization: `Bearer ${await fsmToken(companyId)}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = text; }
  return { status: r.status, body: j };
}

/** Sets the FSM workflow for one scenario; returns a function that restores the previous settings. */
export async function fsmWorkflow({ M }, companyId, creation) {
  const before = (await M('GET', `${AS}/fsm/settings`)).body;
  if (!before?.connection?.ok) throw new Error(`the FSM connection is not configured on this stack (${(before?.connection?.missing ?? []).join(', ')}): run the fsm-sandbox and set FSM_* (testing-and-validation.md)`);
  const set = async (document, note) => { const r = await M('POST', `${AS}/fsm/settings`, { document, changeNote: note }); if (!ok(r)) throw new Error(`fsm settings: ${r_(r)}`); };
  await set({ enabled: true, fsmCompanyId: companyId, creation }, 'Phase 4 scenario workflow (local test data)');
  return () => set(before.active?.document ?? { enabled: false, fsmCompanyId: companyId, creation: { default: 'MANUAL' } }, 'Phase 4 scenario finished: previous FSM settings restored');
}

/** FSM job status changes, one at a time, as a dispatcher and technician would make them. */
export async function jobStatus(companyId, jobId, ...statuses) {
  for (const status of statuses) {
    const r = await sandbox(companyId, 'POST', `/__sandbox/jobs/${jobId}/status`, { status });
    if (r.status !== 200) throw new Error(`job ${jobId} → ${status}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  }
}

// ------------------------------------------------------------------ reads

/** Anomalies of an asset, any status (database read: the API lists one status at a time). */
export const anomaliesOf = (assetId) => db.rows(`SELECT a.id, a.status::text status, a.category::text category, a.detection_method::text method, a.severity::text severity, a.anomaly_type type, r.rule_key "ruleKey", a.occurrence FROM anomalies a LEFT JOIN engineering_rules r ON r.id = a.rule_id WHERE a.asset_id = $1 ORDER BY a.created_at`, assetId);
export const ruleAnomaly = async (assetId, ruleKey) => (await anomaliesOf(assetId)).filter((a) => a.ruleKey === ruleKey).pop() ?? null;
export const sessionsOf = async (S, anomalyId) => (await S('GET', `${PM}/sessions?anomalyId=${anomalyId}`)).body ?? [];
export const alertsFor = (anomalyId) => db.rows(`SELECT id, status::text status, severity::text severity, kind::text kind FROM alerts WHERE anomaly_id = $1 ORDER BY created_at`, anomalyId);
export const recsOf = async (S, assetId) => { const l = (await S('GET', `${AS}/recommendations?assetId=${assetId}`)).body; return Array.isArray(l) ? l : []; };
export { poll, sleep };

/** The lifecycle entries of an anomaly from both reads (monitoring and assurance), as `source:eventType`. */
export async function lifecycleKinds(S, anomalyId) {
  const m = (await S('GET', `${MON}/anomalies/${anomalyId}/lifecycle`)).body;
  const a = (await S('GET', `${AS}/lifecycle?anomalyId=${anomalyId}`)).body;
  const entries = [...(m.entries ?? []), ...(a.entries ?? [])];
  return { kinds: new Set(entries.map((e) => `${e.source}:${e.eventType}`)), entries, monitoring: m, assurance: a };
}

/** The work order the FSM integration made for a recommendation, once it is there. */
export async function workOrderFor(S, recommendationId, seconds = 30) {
  return poll(async () => (await S('GET', `${AS}/work-orders?view=ALL&recommendationId=${recommendationId}`)).body?.workOrders?.[0], { seconds, every: 1000 });
}
export async function requestFor(S, recommendationId, seconds = 20) {
  return poll(async () => (await S('GET', `${AS}/work-orders?view=ALL&recommendationId=${recommendationId}`)).body?.requests?.[0], { seconds, every: 1000 });
}

/** Waits for the recommendation proposed for an anomaly (AUTO_PROPOSE, after the anomaly is raised). */
export async function proposedFor(S, assetId, anomalyId, seconds = 40) {
  return poll(async () => (await recsOf(S, assetId)).find((x) => x.anomalyId === anomalyId && x.status === 'PROPOSED'), { seconds, every: 1000 });
}

/** Percentile of a list of numbers. */
export const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null; };
