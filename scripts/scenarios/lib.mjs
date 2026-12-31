// Shared harness for the Phase 3 scenario scripts (doc 27). Runs against the LOCAL stack only:
// local Supabase (users from `pnpm seed:dev`), the services behind the gateway, and the local
// database (for the integrity checks that must bypass the API). Refuses to run anywhere else.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURE_LABEL, fixtureFor } from './fixtures.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const env = process.env;

const SUPA = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_PUBLISHABLE_KEY;
export const GATEWAY = env.API_GATEWAY_URL ?? 'http://127.0.0.1:4000';
const DB_URL = env.ASSURANCE_DIRECT_DATABASE_URL ?? env.ASSURANCE_DATABASE_URL;
const isLocal = (u) => { try { return ['127.0.0.1', 'localhost'].includes(new URL(u).hostname); } catch { return false; } };
for (const [name, u] of [['SUPABASE_URL', SUPA], ['API_GATEWAY_URL', GATEWAY], ['ASSURANCE_DATABASE_URL', DB_URL]]) {
  if (!isLocal(u)) { console.error(`Refusing to run: ${name} is not local (${u ?? 'unset'}). The scenarios write test data.`); process.exit(2); }
}
if (!ANON || !env.DEV_USER_PASSWORD) { console.error('Local Supabase keys and DEV_USER_PASSWORD are required (pnpm env:local, pnpm seed:dev).'); process.exit(2); }

export const AS = '/api/assurance/v1';
export const AST = '/api/asset/v1';
export const MON = '/api/monitoring/v1';
export const K = `${AST}/knowledge`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');
export const uuid = () => randomUUID();
export const stamp = () => Date.now().toString(36).toUpperCase();

// ------------------------------------------------------------------ reporting

export class Report {
  constructor(name) { this.name = name; this.pass = 0; this.fail = 0; this.failures = []; this.notes = []; this.checks = []; }
  step(title) { console.log(`\n  ${title}`); }
  check(ok, what, extra = '') {
    if (ok) this.pass++; else { this.fail++; this.failures.push(what); }
    this.checks.push({ name: what, ok: !!ok, ...(extra ? { detail: String(extra).slice(0, 1000) } : {}) });
    console.log(`  ${ok ? '  ok ' : ' FAIL'} ${what}${extra ? ` — ${extra}` : ''}`);
    return !!ok;
  }
  /** A check whose failure makes the rest of the scenario meaningless. */
  must(ok, what, extra = '') { if (!this.check(ok, what, extra)) throw new Error(`stopped: ${what}`); }
  note(text) { this.notes.push(text); console.log(`        ${text}`); }
}

// ------------------------------------------------------------------ database (integrity checks only)

let prisma;
function client() {
  if (!prisma) {
    const { PrismaClient } = createRequire(import.meta.url)(path.join(root, 'db', 'generated', 'client'));
    prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  }
  return prisma;
}
export const db = {
  /** Rows of a read-only query (tables are in the assurance schema). */
  rows: (sql, ...params) => client().$queryRawUnsafe(sql, ...params),
  /** True when the database refuses the statement with a message matching `pattern`. */
  async refused(sql, pattern) {
    try { await client().$executeRawUnsafe(sql); return false; } catch (e) { return pattern.test(String(e?.meta?.message ?? e?.message ?? e)); }
  },
  close: () => prisma?.$disconnect(),
};

// ------------------------------------------------------------------ API clients

async function login(email) {
  const r = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: env.DEV_USER_PASSWORD }) });
  const j = await r.json();
  if (!j.access_token) throw new Error(`login ${email}: ${r.status} (run pnpm seed:dev)`);
  return j.access_token;
}

function api(token) {
  const call = async (method, p, body, raw = false) => {
    const r = await fetch(`${GATEWAY}${p}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (raw) return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  return Object.assign(call, { id: claims.sub, companyId: claims.app_metadata?.company_id });
}

/** One local dev user as an API client (e.g. the second tenant of scripts/dev-seed.mjs). */
export async function clientFor(email) { return api(await login(email)); }

/**
 * The scenario users (scripts/dev-seed.mjs), each as an API client with its user id. They belong to
 * their own local tenant (@scenario.local), so test runs never add data to the demo tenant.
 */
export const SCENARIO_DOMAIN = env.SCENARIO_USER_DOMAIN ?? 'scenario.local';
export async function actors() {
  const [A, B, S, T, M] = await Promise.all(['engineer.a', 'engineer.b', 'supervisor', 'technician', 'manager'].map((u) => login(`${u}@${SCENARIO_DOMAIN}`)));
  return { A: api(A), B: api(B), S: api(S), T: api(T), M: api(M) };
}

export const msg = (r) => (typeof r.body === 'object' && r.body !== null ? JSON.stringify(r.body.message ?? r.body).slice(0, 240) : String(r.body).slice(0, 240));
export const ok = (r) => r.status >= 200 && r.status < 300;
export async function poll(fn, { seconds = 30, every = 1000 } = {}) {
  for (let t = 0; t < seconds * 1000; t += every) { const v = await fn(); if (v) return v; await sleep(every); }
  return null;
}

/** A small, valid JPEG that is different every time (evidence is content-addressed). */
export function jpeg(label = '') {
  const tail = Buffer.from(`${label}|${randomUUID()}`);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), Buffer.from([0xff, 0xfe, 0, tail.length + 2]), tail, Buffer.from([0xff, 0xd9])]).toString('base64');
}

// ------------------------------------------------------------------ engineering content (local tenant)

export const SOURCE_KEY = 'SCENARIO.TEST.SOURCE';
const SOURCE_TEXT = [
  `${FIXTURE_LABEL}`,
  '[page 1]',
  'Scenario test source for the Phase 3 demonstration scenarios.',
  'Filter loading raises the differential pressure across a filter bank. Inspect the filter frames and seals for bypass, and photograph each bank as found and as left.',
  '[page 2]',
  'Pump bearing condition is detected by vibration, bearing temperature and noise. Record vibration on the pump bearing housing and inspect the coupling and guard.',
  '[page 3]',
  'Belt-driven fans have their own bearings, belts and pulleys to inspect. Direct-drive fans do not.',
].join('\n');

/** An APPROVED tenant document that the scenario values, procedures and knowledge cite. */
export async function ensureSourceDocument({ A, B }) {
  const list = await A('GET', `${AST}/documents`);
  let doc = (Array.isArray(list.body) ? list.body : list.body?.items ?? []).find((d) => d.referenceKey === SOURCE_KEY);
  if (!doc) {
    const r = await A('POST', `${AST}/documents`, {
      referenceKey: SOURCE_KEY, kind: 'ENGINEERING_NOTE', title: 'Scenario test source (local test data, not engineering guidance)',
      metadata: { publisher: 'Scenario harness', equipmentTypes: ['AHU', 'CHW_PUMP'], description: FIXTURE_LABEL },
      file: { fileName: 'scenario-source.txt', mimeType: 'text/plain', contentBase64: Buffer.from(SOURCE_TEXT).toString('base64'), changeNote: 'Scenario harness' },
    });
    if (!ok(r)) throw new Error(`register source document: ${r.status} ${msg(r)}`);
    doc = r.body;
  }
  let d = (await A('GET', `${AST}/documents/${doc.id}`)).body;
  if (d.status !== 'APPROVED') {
    if (d.status !== 'IN_REVIEW') await A('POST', `${AST}/documents/${doc.id}/submit`, {});
    const r = await B('POST', `${AST}/documents/${doc.id}/decision`, { decision: 'APPROVED', comment: 'Scenario harness (local test data)' });
    if (!ok(r)) throw new Error(`approve source document: ${r.status} ${msg(r)}`);
    d = (await A('GET', `${AST}/documents/${doc.id}`)).body;
  }
  return { id: d.id, versionId: d.versions.find((v) => v.status === 'APPROVED')?.id, sha256: d.versions.find((v) => v.status === 'APPROVED')?.sha256 };
}

/**
 * A scenario facility with room for `room` more equipment units (ADR-101: at most 6 per facility,
 * 3 facilities per organisation). Full facilities are left as they are and a new one is added, in
 * a new scenario organisation when the current one is full. Every scenario facility has an FSM
 * customer id, so the Phase 4 scenarios can use any of them.
 */
export async function facilityWithRoom({ S }, room = 1) {
  const orgs = (await S('GET', `${AST}/organizations`)).body;
  if (!orgs?.limits) throw new Error(`list organizations: ${msg({ body: orgs })}`);
  const { facilitiesPerOrganization: maxSites, equipmentPerFacility: maxUnits } = orgs.limits;
  const mine = orgs.organizations.filter((o) => o.code.startsWith('SCN-ORG-'));
  const sites = (await S('GET', `${AST}/facilities`)).body.filter((f) => f.code.startsWith('SCN-') && mine.some((o) => o.id === f.organizationId));
  const free = sites.find((f) => f.customerId && maxUnits - (f._count?.assets ?? 0) >= room);
  if (free) return free;
  let org = mine.find((o) => o.facilityCount < maxSites);
  if (!org) {
    const s = stamp();
    const r = await S('POST', `${AST}/organizations`, { code: `SCN-ORG-${s}`, name: `Scenario test organization ${s}`, sector: 'Scenario test data', description: 'Created by the scenario harness (local test data).' });
    if (!ok(r)) throw new Error(`create organization: ${r.status} ${msg(r)}`);
    org = r.body;
  }
  const s = stamp();
  const r = await S('POST', `${AST}/facilities`, { organizationId: org.id, code: `SCN-${s}`, name: `Scenario test site ${s}`, timezone: 'Asia/Dubai', customerId: uuid() });
  if (!ok(r)) throw new Error(`create facility: ${r.status} ${msg(r)}`);
  return r.body;
}

/** A facility for the scenario assets (its id). */
export async function ensureFacility({ S }) {
  return (await facilityWithRoom({ S })).id;
}

/** Registers an asset from an equipment template (scenario step "register"). */
export async function registerAsset({ S }, { equipmentType, tagPrefix, name, configuration, commissionedAt, criticality }) {
  const templates = (await S('GET', `${AST}/templates`)).body;
  const t = (Array.isArray(templates) ? templates : templates.items).find((x) => x.equipmentType === equipmentType && x.scope === 'PLATFORM');
  if (!t) throw new Error(`no template for ${equipmentType}`);
  const facilityId = await ensureFacility({ S });
  const tag = `${tagPrefix}-${stamp()}`;
  const r = await S('POST', `${AST}/assets`, {
    facilityId, fsmEquipmentId: `SCN-${tag}`, assetTag: tag, name: `${name} (${tag})`,
    templateKey: t.templateKey, templateVersion: t.versions[0].version,
    configuration, criticality, commissionedAt,
  });
  return { r, template: t, tag, assetId: r.body?.asset?.id };
}

/** Makes a tenant rule APPROVED: adopt (engineer A) and approve (engineer B), or reuse an earlier one. */
export async function ensureRule({ A, B }, ruleKey) {
  // GET rules/:key answers with the version in effect for the tenant (tenant over platform).
  const cur = (await A('GET', `${MON}/rules/${ruleKey}`)).body;
  if (cur.scope === 'TENANT' && cur.status === 'APPROVED') return { id: cur.versionId, reused: true };
  let id;
  if (cur.scope === 'TENANT' && cur.status === 'IN_REVIEW') id = cur.versionId;
  else {
    const r = await A('POST', `${MON}/rules/${ruleKey}/adopt`);
    if (!ok(r)) throw new Error(`adopt ${ruleKey}: ${r.status} ${msg(r)}`);
    id = r.body.id;
  }
  let r;
  r = await B('POST', `${MON}/rule-versions/${id}/decision`, { decision: 'APPROVED', comment: 'Scenario harness (local test data)' });
  if (!ok(r)) throw new Error(`approve ${ruleKey}: ${r.status} ${msg(r)}`);
  return { id, reused: false };
}

/**
 * Publishes a tenant version of a platform procedure for the scenarios: illustrative=false and
 * citing the approved scenario source (the platform drafts cite sources that are still pending).
 * Engineer A edits and submits, engineer B approves. A version already published by the harness
 * with the same marker is reused; `edit` changes the document only when a new version is made.
 */
export async function publishProcedure({ A, B }, procedureKey, { marker = 'scenario harness', edit, changeNote } = {}) {
  const list = (await A('GET', `${AS}/procedure-builder`)).body;
  const tenant = list.find((x) => x.scope === 'TENANT' && x.procedureKey === procedureKey);
  if (tenant?.published) {
    const pub = (await A('GET', `${AS}/procedure-versions/${tenant.published.id}`)).body;
    if (String(pub.changeNote ?? '').includes(marker)) return { id: pub.id, version: pub.version, reused: true };
  }

  if (tenant?.open) {
    if (tenant.open.status === 'IN_REVIEW') await A('POST', `${AS}/procedure-versions/${tenant.open.id}/withdraw`);
    const del = await A('DELETE', `${AS}/procedure-versions/${tenant.open.id}`);
    if (!ok(del)) throw new Error(`an unfinished version v${tenant.open.version} of ${procedureKey} cannot be cleared: ${msg(del)}`);
  }
  let r = tenant ? await A('POST', `${AS}/procedures/${procedureKey}/versions`) : await A('POST', `${AS}/procedures/${procedureKey}/adopt`);
  if (!ok(r)) throw new Error(`start a version of ${procedureKey}: ${r.status} ${msg(r)}`);
  const id = r.body.id;
  const doc = structuredClone((await A('GET', `${AS}/procedure-versions/${id}`)).body.document);
  doc.illustrative = false;
  doc.references = [{ referenceKey: SOURCE_KEY, section: 'Scenario test source' }];
  if (edit) edit(doc);
  const note = `${changeNote ?? 'Published for the Phase 3 scenarios'} (${marker}; local test data)`;
  r = await A('PUT', `${AS}/procedure-versions/${id}`, { document: doc, changeNote: note });
  const errors = (r.body?.issues ?? []).filter((i) => i.level === 'ERROR');
  if (!ok(r) || errors.length) throw new Error(`save ${procedureKey}: ${r.status} ${errors.map((i) => i.message).join(' | ') || msg(r)}`);
  r = await A('POST', `${AS}/procedure-versions/${id}/submit`, {});
  if (!ok(r)) throw new Error(`submit ${procedureKey}: ${r.status} ${msg(r)}`);
  r = await B('POST', `${AS}/procedure-versions/${id}/decision`, { decision: 'APPROVED', comment: 'Scenario harness review (local test data)' });
  if (!ok(r)) throw new Error(`approve ${procedureKey}: ${r.status} ${msg(r)}`);
  return { id, version: r.body.version, reused: false, issues: (await A('GET', `${AS}/procedure-versions/${id}`)).body.issues };
}

/**
 * Engineering values the procedure needs on this asset, from the readiness gaps: engineer A
 * proposes each one from the test fixtures (citing the scenario source), engineer B approves.
 * Extra settings (for the trigger rule) can be named in `settings`.
 */
export async function satisfyReadiness({ A, B }, assetId, procedureKey, sourceId, { settings = [] } = {}) {
  const before = (await A('GET', `${AS}/assets/${assetId}/procedures/${procedureKey}/readiness`)).body;
  const gaps = (before.gaps ?? []).filter((g) => g.kind !== 'PROCEDURE_NOT_APPROVED');
  const proposals = [];
  const limits = new Map();
  for (const g of gaps.filter((x) => x.kind === 'LIMIT')) {
    const i = g.key.lastIndexOf('.');
    const pk = g.key.slice(0, i);
    limits.set(pk, [...(limits.get(pk) ?? []), g.key.slice(i + 1)]);
  }
  for (const [parameterKey, levels] of limits) {
    const f = fixtureFor('limit', parameterKey);
    const values = Object.fromEntries(Object.entries(f.values).filter(([l]) => levels.includes(l) || f.always?.includes(l)));
    const r = await A('POST', `${AST}/assets/${assetId}/limit-sets`, { parameterKey, unit: f.unit, values, rationale: `${FIXTURE_LABEL} Levels needed by ${procedureKey}.`, sourceReferenceIds: [sourceId] });
    if (!ok(r)) throw new Error(`propose limits ${parameterKey}: ${r.status} ${msg(r)}`);
    proposals.push(['LIMIT_SET', r.body.id, parameterKey]);
  }
  const settingKeys = new Set([...gaps.filter((x) => x.kind === 'SETTING').map((x) => x.key), ...settings]);
  for (const settingKey of settingKeys) {
    const f = fixtureFor('setting', settingKey);
    const r = await A('POST', `${AST}/assets/${assetId}/settings`, { settingKey, value: f.value, unit: f.unit, rationale: `${FIXTURE_LABEL} Setting used by ${procedureKey}.`, sourceReferenceIds: [sourceId] });
    if (!ok(r)) throw new Error(`propose setting ${settingKey}: ${r.status} ${msg(r)}`);
    proposals.push(['SETTING', r.body.id, settingKey]);
  }
  for (const g of gaps.filter((x) => x.kind === 'OEM_VALUE')) {
    const f = fixtureFor('spec', g.key);
    const r = await A('POST', `${AST}/assets/${assetId}/specifications`, { fieldKey: g.key, value: f.value, unit: f.unit, sourceReferenceId: sourceId });
    if (!ok(r)) throw new Error(`record ${g.key}: ${r.status} ${msg(r)}`);
    proposals.push(['SPECIFICATION', r.body.id, g.key]);
  }
  for (const [subjectType, subjectId, key] of proposals) {
    const r = await B('POST', `${AST}/approvals`, { subjectType, subjectId, decision: 'APPROVED', comment: 'Scenario harness (local test data)' });
    if (!ok(r)) throw new Error(`approve ${subjectType} ${key}: ${r.status} ${msg(r)}`);
  }
  const after = (await A('GET', `${AS}/assets/${assetId}/procedures/${procedureKey}/readiness`)).body;
  return { before, after, proposals };
}

/** A tenant knowledge item, APPROVED, citing the scenario source; reused when it already exists. */
export async function ensureKnowledge({ A, B }, { locator, ...item }, source, links = []) {
  const all = (await A('GET', `${K}?scope=TENANT&allVersions=true`)).body;
  const existing = (Array.isArray(all) ? all : []).filter((i) => i.knowledgeKey === item.knowledgeKey);
  const approved = existing.find((i) => i.status === 'APPROVED');
  if (approved) return { id: approved.id, reused: true };
  let id = existing.find((i) => ['DRAFT', 'REJECTED', 'IN_REVIEW'].includes(i.status))?.id;
  if (!id) {
    const r = await A('POST', K, item);
    if (!ok(r)) throw new Error(`create ${item.knowledgeKey}: ${r.status} ${msg(r)}`);
    id = r.body.id;
    for (const l of links) await A('POST', `${K}/${id}/links`, l);
    const s = await A('POST', `${K}/${id}/sources`, { referenceId: source.id, locator: locator ?? 'page 1' });
    if (!ok(s)) throw new Error(`cite source for ${item.knowledgeKey}: ${s.status} ${msg(s)}`);
  }
  const cur = (await A('GET', `${K}/${id}`)).body;
  if (cur.status !== 'IN_REVIEW') { const s = await A('POST', `${K}/${id}/submit`, {}); if (!ok(s)) throw new Error(`submit ${item.knowledgeKey}: ${s.status} ${msg(s)}`); }
  const d = await B('POST', `${K}/${id}/decision`, { decision: 'APPROVED', comment: 'Scenario harness (local test data)' });
  if (!ok(d)) throw new Error(`approve ${item.knowledgeKey}: ${d.status} ${msg(d)}`);
  return { id, reused: false };
}

/** Waits for the recommendation the trigger raised, has the supervisor approve it and issue the record. */
export async function recommendationToRecord({ S }, assetId, requirementKey, { seconds = 40 } = {}) {
  const rec = await poll(async () => {
    const l = (await S('GET', `${AS}/recommendations?assetId=${assetId}`)).body;
    return (Array.isArray(l) ? l : []).find((x) => x.status === 'PROPOSED' && x.requirementVersion?.requirement?.requirementKey === requirementKey);
  }, { seconds });
  if (!rec) return { rec: null };
  const detail = (await S('GET', `${AS}/recommendations/${rec.id}`)).body;
  const decision = await S('POST', `${AS}/recommendations/${rec.id}/decision`, { decision: 'APPROVED', comment: 'Scenario: approved for work' });
  const issued = await S('POST', `${AS}/records`, { recommendationId: rec.id });
  return { rec, detail, decision, issued };
}

// ------------------------------------------------------------------ inspection

/** The technician's side of one record's inspection. */
export function inspection(T, recordId) {
  const base = `${AS}/records/${recordId}/inspection`;
  return {
    view: async () => (await T('GET', base)).body,
    start: () => T('POST', `${base}/start`),
    respond: (stepKey, body = {}) => T('POST', `${base}/responses`, { stepKey, completed: true, clientMutationId: uuid(), ...body }),
    measure: (stepKey, value, unit, method = 'MANUAL_INSTRUMENT', extra = {}) => T('POST', `${base}/measurements`, { stepKey, value, unit, method, operatingConditionConfirmed: true, clientMutationId: uuid(), ...extra }),
    photo: (stepKey, label) => T('POST', `${base}/evidence`, { stepKey, kind: 'PHOTO', mimeType: 'image/jpeg', contentBase64: jpeg(label ?? stepKey), clientMutationId: uuid() }),
    signOff: (stepKey) => T('POST', `${base}/sign-off`, { stepKey, confirm: true }),
    finding: (stepKey, defect, description) => T('POST', `${base}/findings`, { stepKey, defect, description }),
    submit: () => T('POST', `${base}/submit`),
  };
}

export const stepsOf = (view) => (view.inspection?.sections ?? []).flatMap((s) => s.steps ?? []);

/**
 * Completes every step that applies, in form order, the way a technician would. `answers` gives
 * the value per step key (SELECTION/TEXT/SCAN), or {value, unit, method} for a measurement;
 * other steps get a neutral answer. Steps listed in `skip` are left untouched. Returns the log.
 */
export async function completeForm(insp, answers = {}, { skip = [], tag } = {}) {
  const log = [];
  let view = await insp.view();
  for (const step of stepsOf(view)) {
    if (skip.includes(step.key)) continue;
    view = await insp.view();
    const a = view.activity?.steps?.[step.key];
    if (a && a.active === false) { log.push([step.key, 'not applicable', a.reason ?? '']); continue; }
    if (!step.required && !(step.key in answers)) continue;
    const want = answers[step.key];
    let r;
    for (const ev of step.evidence ?? []) {
      if (ev.kind === 'PHOTO') for (let i = 0; i < (ev.minCount ?? 1); i++) { const p = await insp.photo(step.key, ev.label); if (!ok(p)) log.push([step.key, `photo ${p.status}`, msg(p)]); }
    }
    switch (step.stepType) {
      case 'MEASUREMENT': {
        const m = step.measurement;
        const v = typeof want === 'object' && want !== null ? want : { value: want ?? fixtureFor('reading', m.parameterKey).value };
        const method = v.method ?? (m.methods.includes('MANUAL_INSTRUMENT') ? 'MANUAL_INSTRUMENT' : m.methods.find((x) => x !== 'TELEMETRY_WINDOW'));
        // `extra`: Phase 5 provenance (measurementLocation, operatingState, ...), as the technician states it.
        r = await insp.measure(step.key, v.value, v.unit ?? m.unit, method, v.extra ?? {});
        break;
      }
      case 'SIGNOFF': r = await insp.signOff(step.key); break;
      case 'PHOTO': r = await insp.respond(step.key); break;
      case 'SELECTION': r = await insp.respond(step.key, { value: want ?? step.options.find((o) => !o.defect || o.defect === 'NONE')?.value ?? step.options[0].value }); break;
      case 'MULTI_SELECT': r = await insp.respond(step.key, { values: want ?? [step.options[0].value] }); break;
      case 'TEXT': r = await insp.respond(step.key, { value: want ?? 'Recorded during the scenario' }); break;
      case 'SCAN': r = await insp.respond(step.key, { value: want ?? tag }); break;
      case 'DATE': r = await insp.respond(step.key, { value: want ?? new Date().toISOString() }); break;
      default: r = await insp.respond(step.key, want !== undefined ? { value: want } : {});
    }
    log.push([step.key, r.status, ok(r) ? '' : msg(r)]);
  }
  return log;
}

export async function recordDetail(client, recordId) { return (await client('GET', `${AS}/records/${recordId}`)).body; }
export const eventTypes = (detail) => (detail.events ?? []).map((e) => e.eventType);

/**
 * The setup steps of scenario 1 in one call: a new asset, the procedure published, its values
 * approved, the rule approved, the trigger, and the record issued from the recommendation.
 * `trigger` is 'EVALUATE' (time-based) or an asset event { eventType, componentType }.
 */
export async function prepareRecord(actors, source, o) {
  const { A, S, T } = actors;
  const { assetId, tag, r } = await registerAsset(actors, { equipmentType: o.equipmentType, tagPrefix: o.tagPrefix, name: o.name, configuration: o.configuration, commissionedAt: o.commissionedAt ?? new Date(Date.now() - 365 * 86_400_000).toISOString(), criticality: o.criticality });
  if (r.status !== 201) throw new Error(`register ${o.tagPrefix}: ${r.status} ${msg(r)}`);
  const proc = o.procedure ?? await publishProcedure(actors, o.procedureKey);
  const ready = await satisfyReadiness(actors, assetId, o.procedureKey, source.id, { settings: o.settings ?? [] });
  if (!ready.after.issuable) throw new Error(`${o.procedureKey} still not issuable for ${tag}: ${ready.after.gaps.filter((g) => g.blocking).map((g) => g.key).join(', ')}`);
  await ensureRule(actors, o.ruleKey);
  await S('PATCH', `${AST}/assets/${assetId}/monitoring`, { enabled: true });
  if (o.trigger === 'EVALUATE') {
    const ev = await S('POST', `${MON}/assets/${assetId}/evaluate`, {});
    if (!ok(ev)) throw new Error(`evaluate ${tag}: ${ev.status} ${msg(ev)}`);
  } else {
    const asset = (await A('GET', `${AST}/assets/${assetId}`)).body;
    const component = asset.components.find((c) => c.type === o.trigger.componentType);
    const ev = await T('POST', `${AST}/assets/${assetId}/events`, { eventType: o.trigger.eventType, occurredAt: new Date(Date.now() - 60_000).toISOString(), componentId: component?.id, description: o.trigger.description ?? 'Scenario: recorded fault', externalRef: `SCN-${tag}` });
    if (ev.status !== 201) throw new Error(`record event on ${tag}: ${ev.status} ${msg(ev)}`);
  }
  const flow = await recommendationToRecord(actors, assetId, o.requirementKey);
  if (!flow.rec) throw new Error(`no recommendation for ${o.requirementKey} on ${tag}`);
  if (flow.issued?.status !== 201) throw new Error(`issue record on ${tag}: ${flow.issued?.status} ${msg(flow.issued)}`);
  return { assetId, tag, proc, ready, rec: flow.rec, record: flow.issued.body.record };
}
