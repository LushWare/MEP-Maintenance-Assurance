// Applies every migration, in order, to an in-process Postgres (PGlite) inside an
// `assurance` schema, then exercises the integrity rules. Also proves that schema.prisma
// and the migrations build the same schema, and that no migration touches
// anything outside the assurance schema (backward compatibility with the FSM).
//
// PGlite is Postgres 16 compiled to WASM: good for DDL and constraint behaviour, not a
// substitute for a staging run on the real Supabase Postgres 17 project.
import { PGlite } from '@electric-sql/pglite';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const migDir = join(root, 'prisma', 'migrations');
const migrations = readdirSync(migDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

let passed = 0;
let failed = 0;
const ok = (name) => { passed++; console.log(`  ok   ${name}`); };
const bad = (name, err) => { failed++; console.log(`  FAIL ${name}: ${err}`); };
async function expectOk(name, fn) { try { await fn(); ok(name); } catch (e) { bad(name, e.message); } }
async function expectReject(name, fn, pattern) {
  try { await fn(); bad(name, 'statement succeeded but should have been rejected'); }
  catch (e) { if (pattern && !pattern.test(e.message)) bad(name, `rejected for the wrong reason: ${e.message}`); else ok(name); }
}

console.log('1. static checks');
for (const m of migrations) {
  const sql = readFileSync(join(migDir, m, 'migration.sql'), 'utf8');
  const code = sql.replace(/--.*$/gm, '');
  if (/\bDROP\s+(TABLE|COLUMN|SCHEMA|TYPE|INDEX)\b/i.test(code.replace(/EXECUTE format\('DROP TABLE[^;]*;/g, ''))) bad(`${m}: no destructive DROP`, 'found DROP');
  else ok(`${m}: additive only (no DROP outside the governed retention function)`);
  if (/"?(crm|jobs|scheduling|finance|analytics|inventory|comms|marketing|partner|public)"?\s*\.\s*"?[a-z_]+/i.test(code)) bad(`${m}: stays inside assurance schema`, 'references another schema');
  else ok(`${m}: references no other service schema`);
}
// The whole Prisma schema, generated from empty. Compared below with what the committed
// migrations actually build (section 2), so a schema change without a migration fails.
let fromEmpty = null;
try {
  const prismaJs = createRequire(import.meta.url).resolve('prisma/build/index.js');
  fromEmpty = execFileSync(process.execPath, [prismaJs, ...['migrate', 'diff', '--from-empty', '--to-schema-datamodel', join(root, 'prisma', 'schema.prisma'), '--script']], { encoding: 'utf8', env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' } });
  ok('prisma migrate diff --from-empty generated the expected schema');
} catch (e) { bad('prisma migrate diff', e.message.split('\n')[0]); }

console.log('2. apply migrations');
const db = new PGlite();
await db.exec('CREATE SCHEMA assurance; SET search_path TO assurance;');
// A stand-in for another service's schema, to prove nothing here touches it.
await db.exec('CREATE SCHEMA jobs; CREATE TABLE jobs.jobs (id text primary key, status text); INSERT INTO jobs.jobs VALUES (\'job-1\', \'SCHEDULED\');');
for (const m of migrations) {
  try { await db.exec(readFileSync(join(migDir, m, 'migration.sql'), 'utf8')); ok(`applied ${m}`); }
  catch (e) { bad(`applied ${m}`, e.message); }
}
await expectOk('re-running partition maintenance is idempotent', async () => {
  const r = await db.query(`SELECT assurance_ensure_telemetry_partitions((date_trunc('month', now()) - interval '1 month')::date, 5) AS n`);
  if (r.rows[0].n !== 0) throw new Error(`created ${r.rows[0].n} partitions on re-run`);
});
const tables = await db.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'assurance' AND table_name NOT LIKE 'telemetry_p%'`);
console.log(`  info ${tables.rows[0].n} tables in assurance schema (excluding telemetry partitions)`);
const other = await db.query(`SELECT count(*)::int AS n FROM jobs.jobs`);
if (other.rows[0].n === 1) ok('other service schema untouched'); else bad('other service schema untouched', 'row count changed');

// schema.prisma <-> migrations. Every column, enum, index and key Prisma defines must be built
// identically by replaying the migrations; the replay may add only SQL-managed objects (ADR-017:
// telemetry tables, partial indexes, CHECKs, triggers). Comparing catalogs rather than SQL text
// lets later Prisma migrations ALTER earlier tables.
async function catalog(pg) {
  const rows = async (sql) => (await pg.query(sql)).rows;
  return {
    columns: new Map((await rows(`SELECT table_name AS t, column_name AS c, data_type, udt_name, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'assurance'`))
      .map((r) => [`${r.t}.${r.c}`, JSON.stringify([r.data_type, r.udt_name, r.is_nullable, r.column_default])])),
    tables: new Set((await rows(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'assurance'`)).map((r) => r.t)),
    enums: new Map((await rows(`SELECT t.typname AS n, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS l FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typnamespace = 'assurance'::regnamespace GROUP BY 1`)).map((r) => [r.n, r.l])),
    indexes: new Map((await rows(`SELECT indexname AS n, indexdef AS d FROM pg_indexes WHERE schemaname = 'assurance'`)).map((r) => [r.n, r.d])),
    keys: new Map((await rows(`SELECT conname AS n, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE connamespace = 'assurance'::regnamespace AND contype IN ('p', 'u', 'f')`)).map((r) => [r.n, r.d])),
  };
}
if (fromEmpty) {
  const expected = new PGlite();
  try {
    await expected.exec('CREATE SCHEMA assurance; SET search_path TO assurance;');
    await expected.exec(fromEmpty);
    const want = await catalog(expected);
    const have = await catalog(db);
    const diffs = [];
    // Deferring a foreign key to commit is SQL-managed (Prisma cannot express it): compare without it.
    const undeferred = (v) => v?.replace(/ DEFERRABLE( INITIALLY (DEFERRED|IMMEDIATE))?$/, '');
    for (const kind of ['columns', 'enums', 'indexes', 'keys']) {
      for (const [k, v] of want[kind]) if ((kind === 'keys' ? undeferred(have[kind].get(k)) : have[kind].get(k)) !== v) diffs.push(`${kind} ${k}: schema.prisma ${v}, migrations ${have[kind].get(k) ?? 'missing'}`);
    }
    for (const [k] of have.columns) if (want.tables.has(k.split('.')[0]) && !want.columns.has(k)) diffs.push(`column ${k} is in the migrations but not in schema.prisma`);
    for (const [k, v] of have.enums) if (!want.enums.has(k)) diffs.push(`enum ${k} (${v}) is in the migrations but not in schema.prisma`);
    const sqlManaged = /^telemetry(_rollups|_p\d{6})?$/;
    for (const t of have.tables) if (!want.tables.has(t) && !sqlManaged.test(t)) diffs.push(`table ${t} is in the migrations but not in schema.prisma`);
    if (diffs.length) bad('schema.prisma and the migrations build the same schema', `${diffs.length} difference(s); write a migration (see db/README.md):\n       ${diffs.slice(0, 15).join('\n       ')}`);
    else ok(`schema.prisma and the migrations build the same schema (${want.columns.size} columns, ${want.enums.size} enums, ${want.indexes.size} indexes, ${want.keys.size} keys)`);
  } catch (e) { bad('schema.prisma and the migrations build the same schema', e.message); }
  await expected.close();
}

console.log('3. integrity rules');
const q = (sql, params) => db.query(sql, params);
const C = 'company-test';
await q(`INSERT INTO organizations (id, company_id, code, name, updated_at) VALUES ('o1', $1, 'O1', 'Test organization', now())`, [C]);
await q(`INSERT INTO facilities (id, company_id, organization_id, code, name, timezone, updated_at) VALUES ('f1', $1, 'o1', 'F1', 'Test facility', 'Asia/Seoul', now())`, [C]);
await q(`INSERT INTO buildings (id, company_id, facility_id, code, name, updated_at) VALUES ('b1', $1, 'f1', 'B1', 'Block A', now())`, [C]);
await q(`INSERT INTO equipment_types (id, key, name) VALUES ('et1', 'AHU', 'Air handling unit')`);
await q(`INSERT INTO equipment_templates (id, company_id, equipment_type_id, template_key, name) VALUES ('t1', NULL, 'et1', 'AHU.CHW.DRAW_THROUGH.SINGLE_FAN', 'AHU')`);
await q(`INSERT INTO equipment_template_versions (id, template_id, version, status, document, document_sha256) VALUES ('tv1', 't1', '0.1.0', 'DRAFT', '{}', 'x')`);
await q(`INSERT INTO assets (id, company_id, fsm_equipment_id, facility_id, building_id, equipment_type_id, template_version_id, asset_tag, name, configuration, updated_at)
         VALUES ('a1', $1, 'crm-eq-1', 'f1', 'b1', 'et1', 'tv1', 'AHU-001', 'AHU-001', '{}', now())`, [C]);
await q(`INSERT INTO parameters (id, company_id, asset_id, parameter_key, quantity, unit, limits_policy) VALUES ('p1', $1, 'a1', 'ahu.final_filter.dp', 'pressure_difference', 'Pa', 'REQUIRES_APPROVAL')`, [C]);

await expectReject('platform template keys are unique even with company_id NULL', () =>
  q(`INSERT INTO equipment_templates (id, company_id, equipment_type_id, template_key, name) VALUES ('t2', NULL, 'et1', 'AHU.CHW.DRAW_THROUGH.SINGLE_FAN', 'dup')`), /unique|duplicate/i);
await expectReject('one FSM equipment row maps to one asset per tenant', () =>
  q(`INSERT INTO assets (id, company_id, fsm_equipment_id, facility_id, equipment_type_id, template_version_id, asset_tag, name, configuration, updated_at)
     VALUES ('a2', $1, 'crm-eq-1', 'f1', 'et1', 'tv1', 'AHU-002', 'AHU-002', '{}', now())`, [C]), /unique|duplicate/i);

const limitSql = (id, status, extra = '') => `INSERT INTO parameter_limit_sets (id, company_id, parameter_id, version, status, unit, warning_high, critical_high, rationale, source_reference_ids, created_by${extra ? ', approval_id' : ''})
  VALUES ('${id}', '${C}', 'p1', ${id === 'l1' ? 1 : 2}, '${status}', 'Pa', 200, 250, 'test fixture', ARRAY['REF.TEST'], 'eng-author'${extra})`;
await expectReject('APPROVED limit set without an approval record is rejected', () => q(limitSql('l0', 'APPROVED')), /limit_sets_approved_traceable/);
await expectReject('warning above critical is rejected', () =>
  q(`INSERT INTO parameter_limit_sets (id, company_id, parameter_id, version, status, unit, warning_high, critical_high, rationale, source_reference_ids, created_by)
     VALUES ('lx', $1, 'p1', 9, 'DRAFT', 'Pa', 300, 250, 'r', ARRAY['x'], 'u')`, [C]), /limit_sets_high_band/);
await expectOk('DRAFT limit set can be created', () => q(limitSql('l1', 'DRAFT')));
await expectReject('self-approval is rejected (segregation of duties)', () =>
  q(`INSERT INTO approvals (id, company_id, subject_type, subject_id, decision, decided_by, decided_role, authored_by, source_reference_ids) VALUES ('ap0', $1, 'LIMIT_SET', 'l1', 'APPROVED', 'eng-author', 'HVAC_ENGINEER', 'eng-author', ARRAY['REF.TEST'])`, [C]), /approvals_not_self/);
await expectOk('approval by a different engineer, then limit set APPROVED', async () => {
  await q(`INSERT INTO approvals (id, company_id, subject_type, subject_id, decision, decided_by, decided_role, authored_by, source_reference_ids) VALUES ('ap1', $1, 'LIMIT_SET', 'l1', 'APPROVED', 'eng-reviewer', 'HVAC_ENGINEER', 'eng-author', ARRAY['REF.TEST'])`, [C]);
  await q(`UPDATE parameter_limit_sets SET status = 'APPROVED', approval_id = 'ap1' WHERE id = 'l1'`);
});
await expectReject('approved limit values are immutable', () => q(`UPDATE parameter_limit_sets SET warning_high = 300 WHERE id = 'l1'`), /immutable/);
await expectReject('approved limit set cannot be deleted', () => q(`DELETE FROM parameter_limit_sets WHERE id = 'l1'`), /cannot be deleted/);
await expectReject('approved limit set cannot go back to DRAFT', () => q(`UPDATE parameter_limit_sets SET status = 'DRAFT' WHERE id = 'l1'`), /not allowed/);
await expectOk('approved limit set can be superseded and end-dated', () => q(`UPDATE parameter_limit_sets SET status = 'SUPERSEDED', valid_to = now() WHERE id = 'l1'`));
await expectReject('approvals are append-only', () => q(`UPDATE approvals SET decision = 'REJECTED' WHERE id = 'ap1'`), /append-only/);

await q(`INSERT INTO engineering_rules (id, company_id, rule_key, name, rule_type) VALUES ('r1', NULL, 'AHU.FILTER_FINAL_DP_HIGH', 'Final filter DP high', 'THRESHOLD')`);
await expectReject('APPROVED rule version needs approval and effective date', () =>
  q(`INSERT INTO engineering_rule_versions (id, rule_id, version, status, document, document_sha256) VALUES ('rv0', 'r1', '1.0.0', 'APPROVED', '{}', 'h')`), /rule_versions_approved/);
await q(`INSERT INTO engineering_rule_versions (id, rule_id, version, status, document, document_sha256, approval_id, effective_from) VALUES ('rv1', 'r1', '1.0.0', 'APPROVED', '{"a":1}', 'h', 'ap1', now())`);
await expectReject('approved rule document is immutable', () => q(`UPDATE engineering_rule_versions SET document = '{"a":2}' WHERE id = 'rv1'`), /immutable/);

const anomaly = (id, status = 'ACTIVE') => q(`INSERT INTO anomalies (id, company_id, asset_id, rule_id, rule_version_id, dedupe_key, status, severity, anomaly_type, category, detection_method, condition_since, raised_at, last_evaluated_at, observed, limits_used, explanation, updated_at)
  VALUES ('${id}', '${C}', 'a1', 'r1', 'rv1', 'a1:AHU.FILTER_FINAL_DP_HIGH', '${status}', 'WARNING', 'FILTER_LOADING', 'DIFFERENTIAL_PRESSURE', 'THRESHOLD', now(), now(), now(), '{}', '{}', 'x', now())`);
await expectOk('open anomaly', () => anomaly('an1'));
await expectReject('second open anomaly for the same asset+rule is rejected', () => anomaly('an2'), /anomalies_open_dedupe_key|unique|duplicate/i);
await expectOk('a new anomaly is allowed once the previous one is cleared', async () => {
  await q(`UPDATE anomalies SET status = 'CLEARED', cleared_at = now() WHERE id = 'an1'`);
  await anomaly('an3');
});

await q(`INSERT INTO maintenance_requirements (id, company_id, requirement_key, title, equipment_type_key) VALUES ('mr1', NULL, 'AHU.REQ.FILTER_INSPECT_REPLACE', 'Filter', 'AHU')`);
await q(`INSERT INTO maintenance_requirement_versions (id, requirement_id, version, status, document, document_sha256) VALUES ('mrv1', 'mr1', '0.1.0', 'DRAFT', '{}', 'h')`);
await q(`INSERT INTO maintenance_procedures (id, company_id, procedure_key, title, equipment_type_keys) VALUES ('mp1', NULL, 'AHU.PROC.FILTER_INSPECT_REPLACE', 'Filter', ARRAY['AHU'])`);
await q(`INSERT INTO maintenance_procedure_versions (id, procedure_id, version, status, document, document_sha256) VALUES ('mpv1', 'mp1', '0.1.0', 'DRAFT', '{}', 'h')`);
const rec = (id, num) => q(`INSERT INTO assurance_records (id, company_id, record_number, asset_id, requirement_version_id, procedure_version_id, trigger_kind, performed_by, updated_at)
  VALUES ('${id}', '${C}', '${num}', 'a1', 'mrv1', 'mpv1', 'RULE', ARRAY['tech-1'], now())`);
await expectReject('record number format is enforced', () => rec('mar-x', 'R-1'), /assurance_records_number_format/);
await expectOk('assurance record created', () => rec('mar1', 'MAR-2026-00001'));
await expectReject('cannot seal while not in a final status', () =>
  q(`UPDATE assurance_records SET sealed_at = now(), sealed_by = 'system', final_snapshot = '{}', snapshot_sha256 = repeat('a', 64), final_outcome = 'SUCCESSFUL' WHERE id = 'mar1'`), /assurance_records_sealable_status/);
await expectOk('seal in a final status', () =>
  q(`UPDATE assurance_records SET execution_status = 'COMPLETED', verification_status = 'VERIFIED', outcome_status = 'SUCCESSFUL', assurance_status = 'ASSURED',
     final_outcome = 'SUCCESSFUL', sealed_at = now(), sealed_by = 'system', final_snapshot = '{}', snapshot_sha256 = repeat('a', 64) WHERE id = 'mar1'`));
await expectReject('sealed record cannot be modified', () => q(`UPDATE assurance_records SET outcome_status = 'UNSUCCESSFUL' WHERE id = 'mar1'`), /sealed/);
await expectReject('assurance records are never deleted', () => q(`DELETE FROM assurance_records WHERE id = 'mar1'`), /sealed|never deleted/);
await q(`INSERT INTO assurance_record_events (id, company_id, assurance_record_id, seq, event_type, actor_id, actor_roles, entry_hash) VALUES ('e1', $1, 'mar1', 1, 'CREATED', 'system', ARRAY['SYSTEM'], 'h1')`, [C]);
await expectReject('record events are append-only', () => q(`DELETE FROM assurance_record_events WHERE id = 'e1'`), /append-only/);
await expectReject('evidence hash must be a sha256', () =>
  q(`INSERT INTO evidence_items (id, company_id, assurance_record_id, kind, storage_key, sha256, mime_type, size_bytes, captured_at, captured_by) VALUES ('ev1', $1, 'mar1', 'PHOTO', 'k', 'nothex', 'image/jpeg', 1, now(), 'tech-1')`, [C]), /evidence_items_sha256/);
await q(`INSERT INTO fsm_work_order_links (id, company_id, assurance_record_id, fsm, fsm_job_id, idempotency_key) VALUES ('w1', $1, 'mar1', 'HVACTOR', 'job-1', 'idem-1')`, [C]);
await expectReject('a retried work-order creation cannot create a second link', () =>
  q(`INSERT INTO fsm_work_order_links (id, company_id, assurance_record_id, fsm, fsm_job_id, idempotency_key) VALUES ('w2', $1, 'mar1', 'HVACTOR', 'job-2', 'idem-1')`, [C]), /unique|duplicate/i);

console.log('4. telemetry');
await q(`INSERT INTO gateways (id, company_id, facility_id, serial_number, name, credential_hash, updated_at) VALUES ('g1', $1, 'f1', 'GW-TEST-1', 'gw', 'hash', now())`, [C]);
await q(`INSERT INTO data_points (id, company_id, gateway_id, external_ref, source, value_type, unit, stale_after_seconds, updated_at) VALUES ('dp1', $1, 'g1', 'AHU-001/final_filter_dp', 'SENSOR', 'NUMBER', 'Pa', 300, now())`, [C]);
await expectReject('a data point maps to one parameter at a time', async () => {
  await q(`INSERT INTO sensor_mappings (id, company_id, data_point_id, asset_id, parameter_id, valid_from, mapped_by) VALUES ('m1', $1, 'dp1', 'a1', 'p1', now() - interval '1 day', 'u')`, [C]);
  await q(`INSERT INTO sensor_mappings (id, company_id, data_point_id, asset_id, parameter_id, valid_from, mapped_by) VALUES ('m2', $1, 'dp1', 'a1', 'p1', now(), 'u')`, [C]);
}, /unique|duplicate/i);
const ins = `INSERT INTO telemetry (company_id, data_point_id, measured_at, value_num, unit, quality) VALUES ($1, 'dp1', $2, $3, 'Pa', 'GOOD') ON CONFLICT DO NOTHING`;
await expectOk('telemetry insert lands in the current month partition', async () => {
  const at = new Date(Date.now() - 60_000).toISOString();
  await q(ins, [C, at, 210.5]);
  const r = await q(`SELECT tableoid::regclass::text AS part FROM telemetry WHERE data_point_id = 'dp1'`);
  if (!/telemetry_p\d{6}/.test(r.rows[0].part)) throw new Error(`landed in ${r.rows[0].part}`);
});
await expectOk('duplicate reading (gateway retry) is ignored, not duplicated', async () => {
  const r0 = await q(`SELECT measured_at FROM telemetry LIMIT 1`);
  await q(ins, [C, r0.rows[0].measured_at, 999]);
  const r = await q(`SELECT count(*)::int AS n, max(value_num) AS v FROM telemetry`);
  if (r.rows[0].n !== 1 || r.rows[0].v !== 210.5) throw new Error(JSON.stringify(r.rows[0]));
});
await expectReject('reading for a month with no partition is rejected', () => q(ins, [C, '2001-01-01T00:00:00Z', 1]), /no partition/i);
await expectReject('invalid quality code is rejected', () =>
  q(`INSERT INTO telemetry (company_id, data_point_id, measured_at, value_num, quality) VALUES ($1, 'dp1', now(), 1, 'OK')`, [C]), /telemetry_quality/);
await expectReject('telemetry for an unregistered data point is rejected', () =>
  q(`INSERT INTO telemetry (company_id, data_point_id, measured_at, value_num, quality) VALUES ($1, 'dp-unknown', now(), 1, 'GOOD')`, [C]), /foreign key/i);
await expectOk('partition pruning: a one-day query scans one partition', async () => {
  const r = await q(`EXPLAIN SELECT * FROM telemetry WHERE data_point_id = 'dp1' AND measured_at >= now() - interval '1 day' AND measured_at < now()`);
  const plan = r.rows.map((x) => Object.values(x)[0]).join('\n');
  const scanned = new Set(plan.match(/telemetry_p\d{6}/g) ?? []);
  if (scanned.size > 2) throw new Error(`scanned ${scanned.size} partitions:\n${plan}`);
});
await expectOk('retention drops only whole partitions older than the cutoff', async () => {
  const before = await q(`SELECT count(*)::int AS n FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent WHERE p.relname = 'telemetry'`);
  const dropped = await q(`SELECT assurance_drop_telemetry_partitions_before(date_trunc('month', now())::date) AS n`);
  const after = await q(`SELECT count(*)::int AS n FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent WHERE p.relname = 'telemetry'`);
  const rows = await q(`SELECT count(*)::int AS n FROM telemetry`);
  if (dropped.rows[0].n !== 1 || after.rows[0].n !== before.rows[0].n - 1 || rows.rows[0].n !== 1) throw new Error(`dropped ${dropped.rows[0].n}, rows left ${rows.rows[0].n}`);
});

console.log('5. MQTT uplink');
await expectOk('existing ingest batches default to the HTTPS transport', async () => {
  await q(`INSERT INTO telemetry_ingest_batches (id, company_id, gateway_id, batch_id, sent_at, reading_count, accepted, rejected, duplicates, status) VALUES ('ib1', $1, 'g1', 'b-1', now(), 1, 1, 0, 0, 'ACCEPTED')`, [C]);
  const r = await q(`SELECT transport FROM telemetry_ingest_batches WHERE id = 'ib1'`);
  if (r.rows[0].transport !== 'HTTPS') throw new Error(r.rows[0].transport);
});
const account = (topicRoot, status = 'ACTIVE', error = null) => q(`INSERT INTO gateway_mqtt_accounts (gateway_id, company_id, username, client_id, topic_root, broker_role, status, last_error, created_by, updated_at)
  VALUES ('g1', $1, 'GW-TEST-1', 'GW-TEST-1', $2, 'hvactor-gw-GW-TEST-1', $3, $4, 'u', now())`, [C, topicRoot, status, error]);
await expectReject('a broker account must use the gateway topic root', () => account(`hvactor/v1/other-company/GW-TEST-1`), /gateway_mqtt_accounts_identity/);
await expectReject('a FAILED broker account must say why', () => account(`hvactor/v1/${C}/GW-TEST-1`, 'FAILED'), /gateway_mqtt_accounts_failed_has_error/);
await expectOk('broker account created', () => account(`hvactor/v1/${C}/GW-TEST-1`));
const rejection = (sha) => q(`INSERT INTO telemetry_message_rejections (id, company_id, gateway_id, transport, topic, reason_code, message, payload_sha256, payload_bytes)
  VALUES (gen_random_uuid()::text, $1, 'g1', 'MQTT', 'hvactor/v1/${C}/GW-TEST-1/telemetry', 'INVALID_JSON', 'Unexpected token', $2, 3)`, [C, sha]);
await expectReject('a rejection stores a real SHA-256 of the payload', () => rejection('nothex'), /telemetry_message_rejections_payload/);
await expectOk('rejection recorded', () => rejection('a'.repeat(64)));
await expectReject('rejections are append-only', () => q(`DELETE FROM telemetry_message_rejections`), /append-only/);
await expectReject('unknown rejection codes are refused', () =>
  q(`INSERT INTO telemetry_message_rejections (id, transport, topic, reason_code, message, payload_sha256, payload_bytes) VALUES ('x', 'MQTT', 't', 'WHATEVER', 'm', $1, 0)`, ['b'.repeat(64)]), /invalid input value for enum/i);

console.log('6. engineering knowledge');
const item = (id, key, version, status = 'DRAFT', company = C) => q(`INSERT INTO knowledge_items (id, company_id, knowledge_key, title, equipment_type_keys, component_types, category, version, status, created_by)
  VALUES ($1, $2, $3, 'Filter loading', ARRAY['AHU'], ARRAY['FILTER_BANK'], 'FAILURE', $4, $5, 'eng-author')`, [id, company, key, version, status]);
await expectOk('platform knowledge item created', () => item('kp1', 'AHU.FM.FILTER_LOADING', 1, 'DRAFT', null));
await expectReject('platform knowledge keys are unique per version even with company_id NULL', () => item('kp2', 'AHU.FM.FILTER_LOADING', 1, 'DRAFT', null), /unique|duplicate/i);
await expectReject('a knowledge item needs a category', () =>
  q(`INSERT INTO knowledge_items (id, company_id, knowledge_key, title, equipment_type_keys, component_types) VALUES ('kx', $1, 'K', 'T', ARRAY['AHU'], ARRAY[]::text[])`, [C]), /category|null value/i);
await expectReject('APPROVED knowledge item without an approval is rejected', () => item('k0', 'AHU.FM.X', 1, 'APPROVED'), /knowledge_items_approved_traceable/);
await expectOk('tenant DRAFT knowledge item created', () => item('k1', 'AHU.FM.FILTER_LOADING', 1));
await q(`INSERT INTO engineering_references (id, company_id, reference_key, kind, title, created_by) VALUES ('ref1', $1, 'OEM.TEST.IOM', 'OEM_MANUAL', 'Test IOM', 'eng-author')`, [C]);
const docVersion = (id, no, sha) => q(`INSERT INTO engineering_document_versions (id, company_id, reference_id, version_no, file_name, mime_type, size_bytes, sha256, storage_key, extraction_status, uploaded_by)
  VALUES ($1, $2, 'ref1', $3, 'iom.pdf', 'application/pdf', 10, $4, 'sha256/aa/x', 'NOT_SUPPORTED', 'eng-author')`, [id, C, no, sha]);
await expectReject('document version hash must be a sha256', () => docVersion('dv0', 1, 'nothex'), /engineering_document_versions_sha256/);
await expectOk('document version uploaded', () => docVersion('dv1', 1, 'a'.repeat(64)));
await expectReject('document file metadata is immutable', () => q(`UPDATE engineering_document_versions SET sha256 = $1 WHERE id = 'dv1'`, ['b'.repeat(64)]), /immutable/);
await expectOk('source and link added while the item is DRAFT', async () => {
  await q(`INSERT INTO knowledge_item_sources (id, item_id, reference_id, document_version_id, locator, created_by) VALUES ('ks1', 'k1', 'ref1', 'dv1', '§7.3', 'eng-author')`);
  await q(`INSERT INTO knowledge_links (id, item_id, from_type, from_key, relation, to_type, to_key) VALUES ('kl1', 'k1', 'COMPONENT', 'FILTER_BANK', 'HAS_FAILURE_MODE', 'FAILURE_MODE', 'AHU.FM.FILTER_LOADING')`);
});
await expectReject('a link cannot point at itself', () =>
  q(`INSERT INTO knowledge_links (id, item_id, from_type, from_key, relation, to_type, to_key) VALUES ('kl0', 'k1', 'COMPONENT', 'FILTER_BANK', 'RELATED_TO', 'COMPONENT', 'FILTER_BANK')`), /knowledge_links_no_self_loop/);
await expectReject('knowledge item cannot be approved by its author', () =>
  q(`UPDATE knowledge_items SET status = 'APPROVED', approval_id = 'apk0', approved_by = 'eng-author', approved_at = now() WHERE id = 'k1'`), /knowledge_items_not_self_approved/);
await expectOk('knowledge item approved by a second engineer', async () => {
  await q(`INSERT INTO approvals (id, company_id, subject_type, subject_id, decision, decided_by, decided_role, authored_by, source_reference_ids) VALUES ('apk1', $1, 'KNOWLEDGE_ITEM', 'k1', 'APPROVED', 'eng-reviewer', 'HVAC_ENGINEER', 'eng-author', ARRAY['ref1'])`, [C]);
  await q(`UPDATE knowledge_items SET status = 'IN_REVIEW' WHERE id = 'k1'`);
  await q(`UPDATE knowledge_items SET status = 'APPROVED', approval_id = 'apk1', approved_by = 'eng-reviewer', approved_at = now() WHERE id = 'k1'`);
});
await expectReject('approved knowledge text is immutable', () => q(`UPDATE knowledge_items SET body = 'changed' WHERE id = 'k1'`), /immutable/);
await expectReject('approved knowledge item cannot be deleted', () => q(`DELETE FROM knowledge_items WHERE id = 'k1'`), /cannot be deleted/);
await expectReject('sources of an approved item are frozen', () =>
  q(`INSERT INTO knowledge_item_sources (id, item_id, reference_id, created_by) VALUES ('ks2', 'k1', 'ref1', 'eng-author')`), /cannot change/);
await expectReject('links of an approved item are frozen', () => q(`DELETE FROM knowledge_links WHERE id = 'kl1'`), /cannot change/);
await expectOk('approved knowledge item can be reviewed and archived', async () => {
  await q(`UPDATE knowledge_items SET last_reviewed_at = now(), updated_at = now() WHERE id = 'k1'`);
  await q(`UPDATE knowledge_items SET status = 'RETIRED', effective_to = now() + interval '1 day' WHERE id = 'k1'`);
});
await expectReject('archived knowledge item cannot return to DRAFT', () => q(`UPDATE knowledge_items SET status = 'DRAFT' WHERE id = 'k1'`), /not allowed/);
await expectReject('APPROVED reference without an approval is rejected', () => q(`UPDATE engineering_references SET status = 'APPROVED' WHERE id = 'ref1'`), /engineering_references_approved_traceable/);
await expectOk('reference and its file version approved', async () => {
  await q(`UPDATE engineering_references SET status = 'APPROVED', approval_id = 'apd1', approved_by = 'eng-reviewer', approved_at = now(), verified = true WHERE id = 'ref1'`);
  await q(`UPDATE engineering_document_versions SET status = 'APPROVED', approval_id = 'apd1' WHERE id = 'dv1'`);
});
await expectReject('approved reference metadata is immutable', () => q(`UPDATE engineering_references SET title = 'Other' WHERE id = 'ref1'`), /immutable/);
await expectReject('approved document version cannot be deleted', () => q(`DELETE FROM engineering_document_versions WHERE id = 'dv1'`), /cannot be deleted/);
await expectReject('approval of a document version cannot change', () => q(`UPDATE engineering_document_versions SET approval_id = 'other' WHERE id = 'dv1'`), /cannot change/);
await expectOk('a new document version supersedes the old one', async () => {
  await docVersion('dv2', 2, 'c'.repeat(64));
  await q(`UPDATE engineering_document_versions SET status = 'SUPERSEDED' WHERE id = 'dv1'`);
});
await expectReject('document version numbers are unique per document', () => docVersion('dv3', 2, 'd'.repeat(64)), /unique|duplicate/i);
await expectOk('full-text index answers a knowledge query', async () => {
  const r = await q(`SELECT id FROM knowledge_items WHERE to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(body, '')) @@ websearch_to_tsquery('english', 'filter loading')`);
  if (r.rows.length < 2) throw new Error(`found ${r.rows.length}`);
});

console.log('7. rule triggers, asset events, recommendation basis');
const assetEvent = (id, type, extra = {}) => q(`INSERT INTO asset_events (id, company_id, asset_id, component_type, event_type, occurred_at, recorded_by, voided_at, voided_by, void_reason)
  VALUES ($1, $2, 'a1', 'BELT_DRIVE', $3, $4, 'tech-1', $5, $6, $7)`, [id, C, type, extra.occurredAt ?? new Date(Date.now() - 3600_000).toISOString(), extra.voidedAt ?? null, extra.voidedBy ?? null, extra.voidReason ?? null]);
await expectOk('asset event recorded', () => assetEvent('ae1', 'COMPONENT_REPLACED'));
await expectReject('unknown asset event types are refused', () => assetEvent('ae0', 'EXPLODED'), /invalid input value for enum/i);
await expectReject('an event cannot be dated in the future', () => assetEvent('ae2', 'EQUIPMENT_FAULT', { occurredAt: new Date(Date.now() + 2 * 86400_000).toISOString() }), /asset_events_not_future/);
await expectReject('a voided event needs who and why', () => assetEvent('ae3', 'EQUIPMENT_FAULT', { voidedAt: new Date().toISOString() }), /asset_events_void_complete/);
await expectReject('asset events are immutable', () => q(`UPDATE asset_events SET event_type = 'EQUIPMENT_FAULT' WHERE id = 'ae1'`), /immutable/);
await expectReject('asset events cannot be deleted', () => q(`DELETE FROM asset_events WHERE id = 'ae1'`), /cannot be deleted/);
await expectReject('voiding needs a reason', () => q(`UPDATE asset_events SET voided_at = now(), voided_by = 'sup-1', void_reason = ' ' WHERE id = 'ae1'`), /asset_events_void_complete/);
await expectOk('an event is voided once, with a reason', () => q(`UPDATE asset_events SET voided_at = now(), voided_by = 'sup-1', void_reason = 'Recorded on the wrong asset' WHERE id = 'ae1'`));
await expectReject('a voided event cannot be changed again', () => q(`UPDATE asset_events SET void_reason = 'other' WHERE id = 'ae1'`), /already voided/);
const recommendation = (id, basis, sha, kind = 'EVENT_BASED') => q(`INSERT INTO maintenance_recommendations (id, company_id, asset_id, requirement_version_id, trigger_kind, priority, explanation, proposed_by, basis, basis_sha256, outcome, path, title)
  VALUES ($1, $2, 'a1', 'mrv1', $5, 'MEDIUM', 'Inspect after replacement', 'system', $3, $4, 'MANUAL_INSPECTION', 'INSPECTION', 'Inspection after component replacement')`, [id, C, basis, sha, kind]);
await expectReject('a basis needs its SHA-256', () => recommendation('rb0', '{"a":1}', null), /recommendations_basis_hash/);
await expectOk('event-based recommendation with its basis', () => recommendation('rb1', '{"a":1}', 'e'.repeat(64)));
await expectReject('the basis of a recommendation cannot change', () => q(`UPDATE maintenance_recommendations SET basis = '{"a":2}' WHERE id = 'rb1'`), /cannot change/);
await expectOk('the recommendation can still be decided', () => q(`UPDATE maintenance_recommendations SET status = 'APPROVED', decided_by = 'sup-1', decided_at = now() WHERE id = 'rb1'`));
await expectOk('cycle-based trigger kind exists', () => recommendation('rb2', null, null, 'CYCLE_BASED'));

console.log('8. procedure builder');
await q(`INSERT INTO maintenance_procedures (id, company_id, procedure_key, title, equipment_type_keys) VALUES ('tp1', $1, 'AHU.PROC.FILTER_INSPECT_REPLACE', 'Filter (tenant)', ARRAY['AHU'])`, [C]);
const procVersion = (id, version, extra = '') => q(`INSERT INTO maintenance_procedure_versions (id, procedure_id, version, status, document, document_sha256, created_by, contributors, based_on_version_id)
  VALUES ($1, 'tp1', $2, 'DRAFT', '{"v":1}', 'h1', 'eng-author', ARRAY['eng-author', 'eng-editor'], ${extra || 'NULL'})`, [id, version]);
await expectOk('tenant procedure draft with lineage', () => procVersion('tpv1', '0.1.0', `'mpv1'`));
await expectOk('a draft can be edited', () => q(`UPDATE maintenance_procedure_versions SET document = '{"v":2}', document_sha256 = 'h2', updated_by = 'eng-editor', updated_at = now() WHERE id = 'tpv1'`));
await expectReject('a draft cannot jump to APPROVED', () => q(`UPDATE maintenance_procedure_versions SET status = 'APPROVED', approval_id = 'ap1', approved_by = 'eng-reviewer', approved_at = now() WHERE id = 'tpv1'`), /only from IN_REVIEW/);
await expectOk('submitted for review', () => q(`UPDATE maintenance_procedure_versions SET status = 'IN_REVIEW', submitted_by = 'eng-author', submitted_at = now() WHERE id = 'tpv1'`));
await expectReject('a version under review is frozen', () => q(`UPDATE maintenance_procedure_versions SET document = '{"v":3}', document_sha256 = 'h3' WHERE id = 'tpv1'`), /under review/);
await expectReject('approval needs who and when', () => q(`UPDATE maintenance_procedure_versions SET status = 'APPROVED', approval_id = 'ap1' WHERE id = 'tpv1'`), /procedure_versions_approval_complete/);
await expectReject('an editor cannot approve', () => q(`UPDATE maintenance_procedure_versions SET status = 'APPROVED', approval_id = 'ap1', approved_by = 'eng-editor', approved_at = now() WHERE id = 'tpv1'`), /procedure_versions_approver_independent/);
await expectReject('the submitter cannot approve', () => q(`UPDATE maintenance_procedure_versions SET status = 'APPROVED', approval_id = 'ap1', approved_by = 'eng-author', approved_at = now() WHERE id = 'tpv1'`), /procedure_versions_approver_independent/);
await expectOk('another engineer approves (publishes) it', () => q(`UPDATE maintenance_procedure_versions SET status = 'APPROVED', approval_id = 'ap1', approved_by = 'eng-reviewer', approved_at = now() WHERE id = 'tpv1'`));
await expectReject('the published version is immutable', () => q(`UPDATE maintenance_procedure_versions SET change_note = 'x' WHERE id = 'tpv1'`), /immutable/);
await expectOk('next version drafted from it', () => procVersion('tpv2', '0.2.0', `'tpv1'`));
await expectOk('next version submitted', () => q(`UPDATE maintenance_procedure_versions SET status = 'IN_REVIEW', submitted_by = 'eng-author', submitted_at = now() WHERE id = 'tpv2'`));
await expectReject('only one published version per procedure', () => q(`UPDATE maintenance_procedure_versions SET status = 'APPROVED', approval_id = 'ap1', approved_by = 'eng-reviewer', approved_at = now() WHERE id = 'tpv2'`), /one_approved|unique|duplicate/i);
await expectOk('superseding the old one first lets the new one be published', async () => {
  await q(`UPDATE maintenance_procedure_versions SET status = 'SUPERSEDED' WHERE id = 'tpv1'`);
  await q(`UPDATE maintenance_procedure_versions SET status = 'APPROVED', approval_id = 'ap1', approved_by = 'eng-reviewer', approved_at = now() WHERE id = 'tpv2'`);
});
await expectOk('platform versions under review still sync from content', () => q(`UPDATE maintenance_procedure_versions SET status = 'IN_REVIEW' WHERE id = 'mpv1'`).then(() => q(`UPDATE maintenance_procedure_versions SET document = '{"p":2}', document_sha256 = 'hp2' WHERE id = 'mpv1'`)));

console.log('9. inspection field types and offline sync');
const inspection = (id) => q(`INSERT INTO inspection_instances (id, company_id, assurance_record_id, procedure_version_id, status, configuration, rendered_form, started_at, started_by, updated_at)
  VALUES ($1, $2, 'mar1', 'mpv1', 'IN_PROGRESS', '{}', '[]', now() - interval '1 hour', 'tech-1', now())`, [id, C]);
await inspection('ins1');
await inspection('ins2');
const response = (id, ins, extra = {}) => `INSERT INTO inspection_responses (id, company_id, inspection_id, step_key, revision, completed, value, responded_by, responded_at, client_mutation_id, sync_batch_id)
  VALUES ('${id}', '${C}', '${ins}', 'exec.which', ${extra.revision ?? 1}, true, '["A","C"]', 'tech-1', ${extra.at ?? "now() - interval '30 minutes'"}, 'cm-${id}', ${extra.batch ? `'${extra.batch}'` : 'NULL'})`;
const batch = (id, ins, extra = {}) => `INSERT INTO inspection_sync_batches (id, company_id, inspection_id, client_batch_id, submitted_by, item_count, applied, replayed, rejected, results)
  VALUES ('${id}', '${C}', '${ins}', 'cb-${id}', 'tech-1', ${extra.count ?? 1}, ${extra.applied ?? 1}, 0, ${extra.rejected ?? 0}, '${extra.results ?? '[{"status":"APPLIED"}]'}')`;
const tx = (...stmts) => db.exec(`BEGIN; ${stmts.join('; ')}; COMMIT;`).catch(async (e) => { await db.exec('ROLLBACK').catch(() => {}); throw e; });
await expectOk('an online multi-select answer (a list) is stored', () => q(response('r-online', 'ins1')));
await expectOk('offline items are written before their batch and checked at commit', () => tx(response('r-off1', 'ins1', { batch: 'b1', revision: 2 }), batch('b1', 'ins1')));
await expectReject('an offline item needs its batch', () => tx(response('r-off2', 'ins1', { batch: 'b-missing', revision: 3 })), /foreign key|violates/i);
await expectReject("an offline item belongs to the batch's inspection", () => tx(response('r-off3', 'ins2', { batch: 'b2' }), batch('b2', 'ins1')), /sync batch/);
await expectReject('batch counts add up', () => q(batch('b3', 'ins1', { count: 2, applied: 1 })), /inspection_sync_batches_counts/);
await expectReject('every item has a result', () => q(batch('b4', 'ins1', { count: 2, applied: 1, rejected: 1 })), /inspection_sync_batches_results/);
await expectReject('a sync batch is append-only', () => q(`UPDATE inspection_sync_batches SET rejected = 0 WHERE id = 'b1'`), /append-only/);
await expectReject('a batch is applied once', () => q(`INSERT INTO inspection_sync_batches (id, company_id, inspection_id, client_batch_id, submitted_by, item_count, applied, replayed, rejected, results) VALUES ('b5', $1, 'ins1', 'cb-b1', 'tech-1', 0, 0, 0, 0, '[]')`, [C]), /unique|duplicate/i);
await expectReject('an answer cannot be dated after it was received', () => q(response('r-future', 'ins1', { revision: 4, at: "now() + interval '1 hour'" })), /inspection_responses_not_future/);
await expectReject('a measurement cannot be dated after it was received', () =>
  q(`INSERT INTO inspection_measurements (id, company_id, inspection_id, measurement_key, phase, value, unit, method, measured_at, recorded_by, client_mutation_id) VALUES ('m-future', $1, 'ins1', 'pre.ff_dp', 'PRE', 1, 'Pa', 'MANUAL_INSTRUMENT', now() + interval '1 hour', 'tech-1', 'cm-m-future')`, [C]), /inspection_measurements_not_future/);
const evidence = (id, cm, at = 'now()') => q(`INSERT INTO evidence_items (id, company_id, assurance_record_id, inspection_id, step_key, kind, storage_key, sha256, mime_type, size_bytes, captured_at, captured_by, client_mutation_id)
  VALUES ($1, $2, 'mar1', 'ins1', 'exec.file', 'DOCUMENT', 'k', repeat('b', 64), 'application/pdf', 1, ${at}, 'tech-1', $3)`, [id, C, cm]);
await expectOk('evidence with a client mutation id', () => evidence('ev-c1', 'cm-ev1'));
await expectReject('a retried upload is stored once', () => evidence('ev-c2', 'cm-ev1'), /unique|duplicate/i);
await expectReject('evidence cannot be dated after it was received', () => evidence('ev-c3', 'cm-ev3', "now() + interval '1 hour'"), /evidence_items_not_future/);

console.log('10. clarifications, issued reports, knowledge answers');
await rec('mar2', 'MAR-2026-00002');
const clarify = (id, ins, rec = 'mar1', question = 'Which filter grade was fitted on the second bank?') => q(`INSERT INTO clarification_requests (id, company_id, assurance_record_id, inspection_id, step_key, question, requested_by)
  VALUES ($1, $2, $3, $4, 'exec.install', $5, 'sup-1')`, [id, C, rec, ins, question]);
await expectOk('a reviewer asks a question about a step', () => clarify('cl1', 'ins1'));
await expectReject('a question needs some substance', () => clarify('cl0', 'ins1', 'mar1', 'why?'), /clarification_requests_question/);
await expectReject("the inspection belongs to the question's record", () => clarify('cl2', 'ins1', 'mar2'), /does not belong/);
await expectReject('an answer needs who and when', () => q(`UPDATE clarification_requests SET answer = 'F7 on both banks' WHERE id = 'cl1'`), /clarification_requests_answer/);
await expectReject('the question cannot be changed', () => q(`UPDATE clarification_requests SET question = 'Something else entirely, asked later' WHERE id = 'cl1'`), /cannot be changed/);
await expectOk('the technician answers once', () => q(`UPDATE clarification_requests SET answer = 'F7 on both banks, see the label photo', answered_by = 'tech-1', answered_at = now() WHERE id = 'cl1'`));
await expectReject('an answer cannot be changed', () => q(`UPDATE clarification_requests SET answer = 'G4' WHERE id = 'cl1'`), /already answered/);
await expectReject('clarifications are never deleted', () => q(`DELETE FROM clarification_requests WHERE id = 'cl1'`), /not allowed/);
const report = (id, sha) => q(`INSERT INTO assurance_reports (id, company_id, scope, scope_id, period_start, period_end, parameters, storage_key, sha256, generated_by)
  VALUES ($1, $2, 'RECORD', 'mar1', now() - interval '1 day', now(), '{"kind":"VERIFICATION_REPORT"}', 'sha256/aa/' || $3, $3, 'sup-1')`, [id, C, sha]);
await expectOk('a verification report is issued for a record', () => report('rp1', 'a'.repeat(64)));
await expectReject('a report hash is a SHA-256', () => report('rp2', 'not-a-hash'), /assurance_reports_sha256/);
await expectReject('an issued report is append-only', () => q(`UPDATE assurance_reports SET sha256 = repeat('c', 64) WHERE id = 'rp1'`), /append-only/);
const answer = (id, mode, model, statements, answered, fallback = null) => q(`INSERT INTO knowledge_answers (id, company_id, asked_by, question, filters, mode, model, passages, statements, answered, fallback_reason)
  VALUES ($1, $2, 'tech-1', 'How is filter loading detected?', '{}', $3, $4, '[]', $5, $6, $7)`, [id, C, mode, model, statements, answered, fallback]);
await expectOk('an extractive answer is logged', () => answer('ka1', 'EXTRACTIVE', null, '[{"text":"x","citations":["P1"]}]', true));
await expectOk('a model answer that fell back is logged as extractive', () => answer('ka2', 'EXTRACTIVE', null, '[]', false, 'statement 1 cites no passage'));
await expectReject('a model answer names its model', () => answer('ka3', 'MODEL', null, '[]', false), /knowledge_answers_mode/);
await expectReject('answered means there are statements', () => answer('ka4', 'EXTRACTIVE', null, '[]', true), /knowledge_answers_answered/);
await expectReject('knowledge answers are append-only', () => q(`UPDATE knowledge_answers SET answered = false WHERE id = 'ka1'`), /append-only/);

console.log('11. evidence integrity: nothing submitted is overwritten or deleted');
const measurement = (id, rev, value) => q(`INSERT INTO inspection_measurements (id, company_id, inspection_id, measurement_key, phase, value, unit, method, measured_at, recorded_by, client_mutation_id, revision)
  VALUES ($1, $2, 'ins1', 'post.ff_dp', 'POST', $3, 'Pa', 'MANUAL_INSTRUMENT', now() - interval '10 minutes', 'tech-1', 'cm-' || $1, $4)`, [id, C, value, rev]);
await expectOk('a measurement is recorded (revision 1)', () => measurement('m1', 1, 310));
await expectOk('a correction is a new revision; the original row stays', () => measurement('m2', 2, 130));
await expectReject('a revision number is used once', () => measurement('m3', 2, 125), /unique|duplicate/i);
await expectReject('a measured value cannot be changed', () => q(`UPDATE inspection_measurements SET value = 130 WHERE id = 'm1'`), /append-only/);
await expectReject('a measurement cannot be deleted', () => q(`DELETE FROM inspection_measurements WHERE id = 'm1'`), /append-only/);
await expectReject('a step answer cannot be changed', () => q(`UPDATE inspection_responses SET value = '["B"]' WHERE id = 'r-online'`), /append-only/);
await expectReject('a step answer cannot be deleted', () => q(`DELETE FROM inspection_responses WHERE id = 'r-online'`), /append-only/);
await expectReject('evidence cannot be pointed at other bytes', () => q(`UPDATE evidence_items SET sha256 = repeat('c', 64) WHERE id = 'ev-c1'`), /append-only/);
await expectReject('evidence cannot be moved to another step', () => q(`UPDATE evidence_items SET step_key = 'other.step' WHERE id = 'ev-c1'`), /append-only/);
await expectReject('evidence cannot be deleted', () => q(`DELETE FROM evidence_items WHERE id = 'ev-c1'`), /append-only/);
const evaluation = (id) => q(`INSERT INTO verification_evaluations (id, company_id, assurance_record_id, procedure_version_id, trigger, evaluated_at, criteria, outcome, outcome_explanation, suggested_verification_status, engineering_review_required, caveats, inputs_sha256, engine_version)
  VALUES ($1, $2, 'mar1', 'mpv1', 'SUBMISSION', now(), '[{"criterionKey":"ff_dp_below_warning","result":"FAIL"}]', 'UNSUCCESSFUL', 'Final filter DP above the approved warning limit', 'PENDING_REVIEW', true, '{}', repeat('d', 64), 'test')`, [id, C]);
await expectOk('an evaluation with a failed criterion is stored', () => evaluation('ve1'));
await expectReject('a stored evaluation cannot be rewritten as a pass', () => q(`UPDATE verification_evaluations SET outcome = 'SUCCESSFUL', criteria = '[]' WHERE id = 've1'`), /append-only/);
await expectReject('a stored evaluation cannot be deleted', () => q(`DELETE FROM verification_evaluations WHERE id = 've1'`), /append-only/);
await expectReject('a record event cannot be rewritten', () => q(`UPDATE assurance_record_events SET justification = 'edited' WHERE id = 'e1'`), /append-only/);
const kept = await db.query(`SELECT count(*)::int AS n FROM inspection_measurements WHERE inspection_id = 'ins1' AND measurement_key = 'post.ff_dp'`);
if (kept.rows[0].n === 2) ok('both revisions of the corrected measurement are kept'); else { failed++; console.log(`  FAIL both revisions of the corrected measurement are kept (${kept.rows[0].n})`); }

console.log('12. detection infrastructure (Phase 4): classification, instrumentation anomalies, history');
const anom = (id, cols) => {
  const base = { id, company_id: C, asset_id: 'a1', dedupe_key: `a1:${id}`, status: 'ACTIVE', severity: 'WARNING', anomaly_type: 'X', condition_since: 'now()', raised_at: 'now()', last_evaluated_at: 'now()', observed: '{}', limits_used: '{}', explanation: 'x', updated_at: 'now()', ...cols };
  const keys = Object.keys(base);
  const vals = keys.map((k) => (base[k] === 'now()' ? 'now()' : base[k] === null ? 'NULL' : `'${String(base[k]).replace(/'/g, "''")}'`));
  return q(`INSERT INTO anomalies (${keys.join(', ')}) VALUES (${vals.join(', ')})`);
};
await expectOk('a rule anomaly carries category and detection method', () => anom('an10', { rule_id: 'r1', rule_version_id: 'rv1', category: 'VIBRATION', detection_method: 'THRESHOLD', dedupe_key: 'a1:CHWP.VIB' }));
await expectOk('a sensor-health anomaly has no rule and an instrumentation category', () => anom('an11', { category: 'SENSOR_FAULT', detection_method: 'SENSOR_HEALTH', subject_key: 'point:dp1:SENSOR_FAULT' }));
await expectReject('an equipment category cannot come from sensor health', () => anom('an12', { category: 'VIBRATION', detection_method: 'SENSOR_HEALTH', subject_key: 'point:dp1:X' }), /anomalies_instrumentation_category/);
await expectReject('an instrumentation category cannot come from a rule', () => anom('an13', { rule_id: 'r1', rule_version_id: 'rv1', category: 'SENSOR_FAULT', detection_method: 'THRESHOLD', dedupe_key: 'a1:other' }), /anomalies_instrumentation_category/);
await expectReject('a rule anomaly needs its rule and version', () => anom('an14', { category: 'VIBRATION', detection_method: 'THRESHOLD' }), /anomalies_rule_iff_not_sensor_health/);
await expectReject('a sensor-health anomaly names its subject', () => anom('an15', { category: 'SENSOR_FAULT', detection_method: 'SENSOR_HEALTH' }), /anomalies_rule_iff_not_sensor_health/);
await expectOk('lifecycle fields move: severity rises, counts grow, latest values update', () => q(`UPDATE anomalies SET severity = 'CRITICAL', detection_count = 5, last_detected_at = now(), latest_observed = '{"v":1}' WHERE id = 'an10'`));
await expectReject('severity is never lowered automatically', () => q(`UPDATE anomalies SET severity = 'WARNING' WHERE id = 'an10'`), /cannot be lowered/);
await expectReject('detection evidence is immutable (observed values)', () => q(`UPDATE anomalies SET observed = '{"v":2}' WHERE id = 'an10'`), /immutable/);
await expectReject('detection evidence is immutable (classification)', () => q(`UPDATE anomalies SET category = 'TEMPERATURE' WHERE id = 'an10'`), /immutable/);
await expectReject('detection count cannot decrease', () => q(`UPDATE anomalies SET detection_count = 1 WHERE id = 'an10'`), /cannot decrease/);
await expectReject('an anomaly cannot be deleted', () => q(`DELETE FROM anomalies WHERE id = 'an10'`), /cannot be deleted/);
const aev = (id, seq, prev) => q(`INSERT INTO anomaly_events (id, company_id, anomaly_id, seq, event_type, actor_id, occurred_at, prev_hash, entry_hash) VALUES ($1, $2, 'an10', $3, 'DETECTED', 'system', now(), $4, repeat('e', 64))`, [id, C, seq, prev]);
await expectOk('the first history entry starts the chain', () => aev('ae1', 1, null));
await expectReject('a later entry must link to the previous hash', () => aev('ae2', 2, null), /anomaly_events_genesis/);
await expectReject('a sequence number is used once per anomaly', () => aev('ae3', 1, null), /unique|duplicate/i);
await expectReject('anomaly history is append-only', () => q(`UPDATE anomaly_events SET event_type = 'X' WHERE id = 'ae1'`), /append-only/);
await expectOk('condition state is kept per asset', () => q(`INSERT INTO asset_condition_states (id, company_id, asset_id, operating_mode, operating_state, mode_reason, evaluated_at, rules_evaluated, sensor_health, updated_at) VALUES ('cs1', $1, 'a1', 'off', 'UNKNOWN', 'run status unknown', now(), 0, '[]', now())`, [C]));
await expectReject('condition state is in the asset\'s tenant', () => q(`INSERT INTO asset_condition_states (id, company_id, asset_id, operating_mode, operating_state, mode_reason, evaluated_at, rules_evaluated, sensor_health, updated_at) VALUES ('cs2', 'other-co', 'a1', 'off', 'UNKNOWN', 'x', now(), 0, '[]', now())`), /unique|wrong tenant/i);

console.log('13. baselines, anomaly review and recurrence (Phase 4)');
const stats = (n) => `{"mean":100,"stdDev":10,"min":80,"max":120,"p05":85,"p50":100,"p95":115,"sampleCount":${n}}`;
const bl = (id, cols = {}) => {
  const base = { id, company_id: C, asset_id: 'a1', parameter_key: 'ahu.final_filter.dp', kind: 'COMMISSIONING', version: 1, status: 'IN_REVIEW', period_from: '2026-11-01', period_to: '2026-11-08', running_only: 'true', unit: 'Pa', statistics: stats(500), data_quality: '{}', rationale: 'TEST FIXTURE: representative week after commissioning', calculated_by: 'eng-a', content_sha256: 'a'.repeat(64), ...cols };
  const keys = Object.keys(base);
  const vals = keys.map((k) => (base[k] === null ? 'NULL' : `'${String(base[k]).replace(/'/g, "''")}'`));
  return q(`INSERT INTO equipment_baselines (${keys.join(', ')}) VALUES (${vals.join(', ')})`);
};
await expectOk('a calculated baseline is stored for review', () => bl('bl1'));
await expectReject('a baseline needs at least two samples', () => bl('bl2', { version: 2, statistics: stats(1) }), /equipment_baselines_samples/);
await expectReject('a baseline period must end after it starts', () => bl('bl3', { version: 3, period_to: '2026-10-01' }), /equipment_baselines_period/);
await expectReject('a baseline states why the period is representative', () => bl('bl4', { version: 4, rationale: 'ok' }), /equipment_baselines_rationale/);
await expectReject('a post-maintenance baseline names its assurance record', () => bl('bl5', { version: 5, kind: 'POST_MAINTENANCE' }), /equipment_baselines_post_maintenance/);
await expectReject('a version number is used once per parameter and mode', () => bl('bl6'), /unique|duplicate/i);
await expectReject('a baseline is in the asset\'s tenant', () => bl('bl7', { version: 7, company_id: 'other-co' }), /wrong tenant/);
await expectReject('the calculating engineer cannot approve it', () => q(`UPDATE equipment_baselines SET status = 'APPROVED', decided_by = 'eng-a', decided_at = now(), approval_id = 'ap1' WHERE id = 'bl1'`), /equipment_baselines_decision/);
await expectReject('an approval carries the decision', () => q(`UPDATE equipment_baselines SET status = 'APPROVED' WHERE id = 'bl1'`), /equipment_baselines_decision/);
await expectOk('a second engineer approves it', () => q(`UPDATE equipment_baselines SET status = 'APPROVED', decided_by = 'eng-b', decided_at = now(), approval_id = 'ap1' WHERE id = 'bl1'`));
await expectReject('approved statistics are immutable', () => q(`UPDATE equipment_baselines SET statistics = '${stats(600)}' WHERE id = 'bl1'`), /immutable/);
await expectReject('the decision is final', () => q(`UPDATE equipment_baselines SET decided_by = 'eng-c' WHERE id = 'bl1'`), /final/);
await expectReject('an approved baseline cannot go back to review', () => q(`UPDATE equipment_baselines SET status = 'IN_REVIEW', decided_by = NULL, decided_at = NULL, approval_id = NULL WHERE id = 'bl1'`), /cannot go from|final/);
await expectOk('a second version can be calculated for review', () => bl('bl8', { version: 2 }));
await expectReject('only one approved baseline per parameter and mode', () => q(`UPDATE equipment_baselines SET status = 'APPROVED', decided_by = 'eng-b', decided_at = now(), approval_id = 'ap2' WHERE id = 'bl8'`), /unique|duplicate/i);
await expectOk('a mode-specific baseline is separate from the general one', () => bl('bl9', { operating_mode: 'running_occupied', status: 'APPROVED', decided_by: 'eng-b', decided_at: '2026-11-09', approval_id: 'ap3' }));
await expectOk('the earlier version is superseded', () => q(`UPDATE equipment_baselines SET status = 'SUPERSEDED', superseded_at = now() WHERE id = 'bl1'`));
await expectReject('a baseline cannot be deleted', () => q(`DELETE FROM equipment_baselines WHERE id = 'bl1'`), /cannot be deleted/);
await expectOk('an anomaly records its confidence and its previous occurrence', () => anom('an20', { rule_id: 'r1', rule_version_id: 'rv1', category: 'VIBRATION', detection_method: 'THRESHOLD', dedupe_key: 'a1:CHWP.VIB2', confidence: 'MEDIUM', confidence_factors: '[]', occurrence: 2, previous_occurrence_id: 'an10' }));
await expectReject('a recurrence names the previous occurrence', () => anom('an21', { rule_id: 'r1', rule_version_id: 'rv1', category: 'VIBRATION', detection_method: 'THRESHOLD', dedupe_key: 'a1:CHWP.VIB3', occurrence: 2 }), /anomalies_occurrence/);
await expectReject('a false positive needs notes', () => q(`UPDATE anomalies SET review_outcome = 'FALSE_POSITIVE', reviewed_by = 'eng-a', reviewed_at = now() WHERE id = 'an20'`), /anomalies_review/);
await expectReject('an anomaly is dismissed only as a reviewed false positive', () => q(`UPDATE anomalies SET status = 'DISMISSED' WHERE id = 'an20'`), /anomalies_dismissed/);
await expectOk('an inconclusive review with notes keeps it open', () => q(`UPDATE anomalies SET review_outcome = 'INCONCLUSIVE', reviewed_by = 'eng-a', reviewed_at = now(), review_notes = 'TEST: needs another week of data' WHERE id = 'an20'`));
await expectReject('a review cannot be removed', () => q(`UPDATE anomalies SET review_outcome = NULL, reviewed_by = NULL, reviewed_at = NULL, review_notes = NULL WHERE id = 'an20'`), /cannot be removed/);
await expectOk('a false positive with notes dismisses it', () => q(`UPDATE anomalies SET status = 'DISMISSED', review_outcome = 'FALSE_POSITIVE', reviewed_at = now() + interval '1 minute', review_notes = 'TEST: sensor was being serviced' WHERE id = 'an20'`));
await expectReject('a dismissed anomaly stays closed', () => q(`UPDATE anomalies SET status = 'ACTIVE' WHERE id = 'an20'`), /is closed/);
await expectReject('recurrence links are fixed at detection', () => q(`UPDATE anomalies SET occurrence = 1, previous_occurrence_id = NULL WHERE id = 'an20'`), /immutable/);

console.log('14. condition alerts: lifecycle, history, notifications, assignment, policy (Phase 4)');
await anom('an30', { rule_id: 'r1', rule_version_id: 'rv1', category: 'DIFFERENTIAL_PRESSURE', detection_method: 'THRESHOLD', dedupe_key: 'a1:ALERT.T1' });
await anom('an31', { rule_id: 'r1', rule_version_id: 'rv1', category: 'DIFFERENTIAL_PRESSURE', detection_method: 'THRESHOLD', dedupe_key: 'a1:ALERT.T2' });
const alertRow = (id, cols = {}) => {
  const base = { id, company_id: C, anomaly_id: null, asset_id: 'a1', severity: 'WARNING', status: 'OPEN', kind: 'EQUIPMENT', title: 'TEST alert', message: 'x', group_key: 'a1:asset', ...cols };
  const keys = Object.keys(base);
  const vals = keys.map((k) => (base[k] === null ? 'NULL' : `'${String(base[k]).replace(/'/g, "''")}'`));
  return q(`INSERT INTO alerts (${keys.join(', ')}) VALUES (${vals.join(', ')})`);
};
await expectOk('an alert is raised for an anomaly', () => alertRow('al1', { anomaly_id: 'an30' }));
await expectReject('one alert per anomaly: repeats are notifications', () => alertRow('al2', { anomaly_id: 'an30' }), /unique|duplicate/i);
await expectReject('an alert is in its asset\'s tenant', () => alertRow('al3', { anomaly_id: 'an31', company_id: 'other-co' }), /wrong tenant/);
await expectReject('a user or a role queue, not both', () => q(`UPDATE alerts SET assigned_to = 'tech-1', assigned_role = 'TECHNICIAN', assigned_at = now() WHERE id = 'al1'`), /alerts_assignee/);
await expectReject('an assignment carries its time', () => q(`UPDATE alerts SET assigned_to = 'tech-1' WHERE id = 'al1'`), /alerts_assignee/);
await expectOk('an alert is assigned to a person', () => q(`UPDATE alerts SET assigned_to = 'tech-1', assigned_at = now() WHERE id = 'al1'`));
await expectReject('acknowledged needs who and when', () => q(`UPDATE alerts SET status = 'ACKNOWLEDGED' WHERE id = 'al1'`), /alerts_acknowledged/);
await expectReject('an open alert cannot be closed directly', () => q(`UPDATE alerts SET status = 'CLOSED', closed_at = now(), closed_by = 'sup', closure_note = 'TEST: closing note here' WHERE id = 'al1'`), /cannot go from|alerts_resolution/);
await expectOk('an alert is acknowledged', () => q(`UPDATE alerts SET status = 'ACKNOWLEDGED', acknowledged_at = now(), acknowledged_by = 'tech-1' WHERE id = 'al1'`));
await expectReject('an acknowledgement is final', () => q(`UPDATE alerts SET acknowledged_by = 'someone-else' WHERE id = 'al1'`), /final/);
await expectReject('an acknowledged alert does not go back to open', () => q(`UPDATE alerts SET status = 'OPEN' WHERE id = 'al1'`), /cannot go from/);
await expectReject('an escalation carries its time', () => q(`UPDATE alerts SET escalation_level = 1 WHERE id = 'al1'`), /alerts_escalation/);
await expectOk('an alert is escalated', () => q(`UPDATE alerts SET escalation_level = 1, escalated_at = now(), severity = 'CRITICAL' WHERE id = 'al1'`));
await expectReject('escalation is never lowered', () => q(`UPDATE alerts SET escalation_level = 0, escalated_at = NULL WHERE id = 'al1'`), /cannot be lowered|alerts_escalation/);
await expectReject('severity is never lowered', () => q(`UPDATE alerts SET severity = 'WARNING' WHERE id = 'al1'`), /cannot be lowered/);
await expectReject('what an alert is about is fixed', () => q(`UPDATE alerts SET title = 'changed' WHERE id = 'al1'`), /cannot change/);
await expectReject('a resolved alert states its resolution', () => q(`UPDATE alerts SET status = 'RESOLVED', resolved_at = now() WHERE id = 'al1'`), /alerts_resolution/);
await expectOk('the alert resolves when the condition clears', () => q(`UPDATE alerts SET status = 'RESOLVED', resolution = 'CONDITION_CLEARED', resolved_at = now() WHERE id = 'al1'`));
await expectReject('a resolution is final', () => q(`UPDATE alerts SET resolution = 'RESOLVED_BY_MAINTENANCE' WHERE id = 'al1'`), /final/);
await expectReject('closing needs a note', () => q(`UPDATE alerts SET status = 'CLOSED', closed_at = now(), closed_by = 'sup', closure_note = 'ok' WHERE id = 'al1'`), /alerts_closed/);
await expectOk('a resolved alert is closed with a note', () => q(`UPDATE alerts SET status = 'CLOSED', closed_at = now(), closed_by = 'sup', closure_note = 'TEST: filter checked, no action needed' WHERE id = 'al1'`));
await expectReject('a closed alert is final', () => q(`UPDATE alerts SET assigned_to = 'tech-2' WHERE id = 'al1'`), /is closed/);
await expectReject('an alert cannot be deleted', () => q(`DELETE FROM alerts WHERE id = 'al1'`), /cannot be deleted/);
await expectOk('a repeat names the earlier alert', () => alertRow('al4', { anomaly_id: 'an31', repeat_of_alert_id: 'al1' }));
await expectReject('an alert cannot repeat itself', () => alertRow('al5', { repeat_of_alert_id: 'al5' }), /alerts_repeat|foreign key/);
const ae = (seq, prev, hash, alert = 'al1', company = C) => q(`INSERT INTO alert_events (id, company_id, alert_id, seq, event_type, actor_id, occurred_at, prev_hash, entry_hash) VALUES ('ae-${alert}-${seq}-${company}', '${company}', '${alert}', ${seq}, 'CREATED', 'system', now(), ${prev ? `'${prev}'` : 'NULL'}, '${hash}')`);
await expectOk('alert history starts at a genesis entry', () => ae(1, null, 'a'.repeat(64)));
await expectReject('alert history links each entry to the one before', () => ae(2, null, 'b'.repeat(64)), /alert_events_genesis/);
await expectOk('a second entry carries the previous hash', () => ae(2, 'a'.repeat(64), 'b'.repeat(64)));
await expectReject('alert history is append-only', () => q(`UPDATE alert_events SET event_type = 'CLOSED' WHERE alert_id = 'al1' AND seq = 1`), /append-only|immutable|not allowed|cannot/i);
await expectReject('alert history is in the alert\'s tenant', () => ae(3, 'b'.repeat(64), 'c'.repeat(64), 'al1', 'other-co'), /wrong tenant/);
const an = (id, cols = {}) => {
  const base = { id, company_id: C, alert_id: 'al4', kind: 'INITIAL', status: 'SENT', recipient_roles: '{MAINTENANCE_SUPERVISOR}', recipient_user_ids: '{}', message: 'TEST', ...cols };
  const keys = Object.keys(base);
  const vals = keys.map((k) => (base[k] === null ? 'NULL' : `'${String(base[k]).replace(/'/g, "''")}'`));
  return q(`INSERT INTO alert_notifications (${keys.join(', ')}) VALUES (${vals.join(', ')})`);
};
await expectOk('a notification is recorded', () => an('nt1'));
await expectReject('a notification has recipients', () => an('nt2', { recipient_roles: '{}' }), /alert_notifications_recipients/);
await expectReject('a suppressed notification says why', () => an('nt3', { status: 'SUPPRESSED' }), /alert_notifications_suppressed/);
await expectOk('a suppressed notification is recorded with its reason', () => an('nt4', { status: 'SUPPRESSED', reason: 'TEST: repeat within window' }));
await expectReject('notifications are append-only', () => q(`DELETE FROM alert_notifications WHERE id = 'nt4'`), /append-only|immutable|not allowed|cannot/i);
await expectReject('an assignment names one target', () => q(`INSERT INTO alert_assignments (id, company_id, alert_id, assigned_by) VALUES ('as1', '${C}', 'al4', 'sup')`), /alert_assignments_target/);
await expectOk('an assignment is recorded', () => q(`INSERT INTO alert_assignments (id, company_id, alert_id, assigned_role, assigned_by) VALUES ('as2', '${C}', 'al4', 'TECHNICIAN', 'sup')`));
await expectReject('assignments are append-only', () => q(`UPDATE alert_assignments SET assigned_role = 'HVAC_ENGINEER' WHERE id = 'as2'`), /append-only|immutable|not allowed|cannot/i);
await expectReject('a policy change needs a note', () => q(`INSERT INTO alert_policies (id, company_id, version, document, change_note, created_by) VALUES ('ap-1', '${C}', 1, '{"severities":{}}', 'ok', 'mgr')`), /alert_policies_change_note/);
await expectReject('a policy document has severities', () => q(`INSERT INTO alert_policies (id, company_id, version, document, change_note, created_by) VALUES ('ap-2', '${C}', 1, '{}', 'TEST: first policy version', 'mgr')`), /alert_policies_document/);
await expectOk('a policy version is recorded', () => q(`INSERT INTO alert_policies (id, company_id, version, document, change_note, created_by) VALUES ('ap-3', '${C}', 1, '{"severities":{}}', 'TEST: first policy version', 'mgr')`));
await expectReject('a policy version number is used once', () => q(`INSERT INTO alert_policies (id, company_id, version, document, change_note, created_by) VALUES ('ap-4', '${C}', 1, '{"severities":{}}', 'TEST: second policy version', 'mgr')`), /unique|duplicate/i);
await expectReject('policy versions are append-only', () => q(`UPDATE alert_policies SET document = '{"severities":{"INFO":{}}}' WHERE id = 'ap-3'`), /append-only|immutable|not allowed|cannot/i);

console.log('15. maintenance recommendations: outcome, path, decisions, history, policy (Phase 4)');
await anom('an40', { rule_id: 'r1', rule_version_id: 'rv1', category: 'DIFFERENTIAL_PRESSURE', detection_method: 'THRESHOLD', dedupe_key: 'a1:REC.T1' });
await anom('an41', { category: 'SENSOR_FAULT', detection_method: 'SENSOR_HEALTH', subject_key: 'point:dp9:SENSOR_FAULT', dedupe_key: 'a1:REC.T2' });
const mrec = (id, cols = {}) => {
  const base = { id, company_id: C, asset_id: 'a1', requirement_version_id: 'mrv1', anomaly_id: 'an40', trigger_kind: 'RULE', priority: 'MEDIUM', explanation: 'TEST', proposed_by: 'system:condition-monitoring', outcome: 'PLANNED_MAINTENANCE', path: 'EQUIPMENT_MAINTENANCE', title: 'TEST final filter DP high', ...cols };
  const keys = Object.keys(base);
  const vals = keys.map((k) => (base[k] === null ? 'NULL' : `'${String(base[k]).replace(/'/g, "''")}'`));
  return q(`INSERT INTO maintenance_recommendations (${keys.join(', ')}) VALUES (${vals.join(', ')})`);
};
await expectOk('existing NORMAL priorities read as MEDIUM; ROUTINE exists', async () => {
  const r = await q(`SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS l FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typname = 'Priority'`);
  if (r.rows[0].l !== 'ROUTINE,LOW,MEDIUM,HIGH,EMERGENCY') throw new Error(r.rows[0].l);
  const old = await q(`SELECT priority::text AS p FROM maintenance_recommendations WHERE id = 'rb1'`);
  if (old.rows[0].p !== 'MEDIUM') throw new Error(old.rows[0].p);
});
await expectOk('a rule recommendation for planned maintenance', () => mrec('mr40'));
await expectReject('one rule recommendation per anomaly and requirement', () => mrec('mr41'), /maintenance_recommendations_rule_dedupe|unique|duplicate/i);
await expectReject('maintenance work names its requirement', () => mrec('mr42', { requirement_version_id: null, anomaly_id: null }), /recommendations_requirement/);
await expectReject('monitoring has the monitoring path', () => mrec('mr43', { outcome: 'CONTINUE_MONITORING', anomaly_id: null }), /recommendations_path/);
await expectReject('an inspection is not equipment maintenance', () => mrec('mr44', { outcome: 'MANUAL_INSPECTION', anomaly_id: null }), /recommendations_path/);
await expectOk('an instrumentation check needs no requirement', () => mrec('mr45', { anomaly_id: 'an41', requirement_version_id: null, outcome: 'MANUAL_INSPECTION', path: 'INSTRUMENTATION', title: 'TEST sensor fault' }));
await expectReject('engineering review is decided by an engineer', () => mrec('mr46', { anomaly_id: null, outcome: 'ENGINEERING_REVIEW', path: 'INSPECTION' }), /recommendations_approver/);
await expectReject('AI-assisted content is decided by an engineer', () => mrec('mr47', { anomaly_id: null, source: 'AI_ASSISTED', knowledge_answer_id: 'ka1' }), /recommendations_approver|wrong tenant/);
await expectReject('an AI-assisted recommendation names its knowledge answer', () => mrec('mr48', { anomaly_id: null, source: 'AI_ASSISTED', approver: 'HVAC_ENGINEER' }), /recommendations_ai_answer/);
await expectReject('a recommendation is in its asset\'s tenant', () => mrec('mr49', { anomaly_id: null, company_id: 'other-co', source: 'MANUAL' }), /wrong tenant/);
await expectReject('a recommendation states the condition', () => mrec('mr50', { anomaly_id: null, source: 'MANUAL', title: '  ' }), /recommendations_title/);
await expectReject('decided needs who and when', () => q(`UPDATE maintenance_recommendations SET status = 'APPROVED' WHERE id = 'mr40'`), /recommendations_decision/);
await expectReject('what a recommendation is cannot change', () => q(`UPDATE maintenance_recommendations SET outcome = 'URGENT_MAINTENANCE' WHERE id = 'mr40'`), /cannot change/);
await expectOk('a person sets the priority before deciding', () => q(`UPDATE maintenance_recommendations SET priority = 'HIGH' WHERE id = 'mr40'`));
await expectOk('a further inspection is requested', () => q(`UPDATE maintenance_recommendations SET status = 'INSPECTION_REQUESTED', decided_by = 'sup-1', decided_at = now(), decision_comment = 'TEST: inspect first' WHERE id = 'mr40'`));
await expectOk('the requested inspection is a linked recommendation', () => mrec('mr51', { anomaly_id: 'an40', source: 'MANUAL', parent_recommendation_id: 'mr40', outcome: 'MANUAL_INSPECTION', path: 'INSPECTION', requirement_version_id: null, proposed_by: 'sup-1' }));
await expectReject('a closed status needs when and why', () => q(`UPDATE maintenance_recommendations SET status = 'EXPIRED' WHERE id = 'mr51'`), /recommendations_closed/);
await expectOk('after the inspection, the decision is taken', () => q(`UPDATE maintenance_recommendations SET status = 'APPROVED', decided_by = 'sup-2', decided_at = now(), decision_comment = 'TEST: inspection confirmed' WHERE id = 'mr40'`));
await expectReject('an approval is final', () => q(`UPDATE maintenance_recommendations SET decided_by = 'sup-3' WHERE id = 'mr40'`), /final/);
await expectReject('an approved recommendation does not go back', () => q(`UPDATE maintenance_recommendations SET status = 'PROPOSED' WHERE id = 'mr40'`), /cannot go from/);
await expectReject('the priority is fixed once decided', () => q(`UPDATE maintenance_recommendations SET priority = 'LOW' WHERE id = 'mr40'`), /before the decision/);
await expectOk('a requirement is linked to an undecided inspection', () => q(`UPDATE maintenance_recommendations SET requirement_version_id = 'mrv1' WHERE id = 'mr51'`));
await expectReject('a linked requirement is not replaced', () => q(`UPDATE maintenance_recommendations SET requirement_version_id = NULL WHERE id = 'mr51'`), /linked once/);
await expectOk('a recurrence supersedes the open recommendation', () => q(`UPDATE maintenance_recommendations SET status = 'SUPERSEDED', superseded_by_id = 'mr40', closed_at = now(), closed_reason = 'TEST: superseded' WHERE id = 'mr45'`));
await expectReject('a closed recommendation stays closed', () => q(`UPDATE maintenance_recommendations SET closed_reason = 'changed' WHERE id = 'mr45'`), /closed only by/);
await expectReject('a recommendation cannot be deleted', () => q(`DELETE FROM maintenance_recommendations WHERE id = 'mr51'`), /cannot be deleted/);
const rev = (id, seq, prev, rid = 'mr40', co = C) => q(`INSERT INTO recommendation_events (id, company_id, recommendation_id, seq, event_type, actor_id, occurred_at, prev_hash, entry_hash) VALUES ($1, $2, $3, $4, 'PROPOSED', 'system', now(), $5, $6)`, [id, co, rid, seq, prev, 'c'.repeat(64)]);
await expectOk('a history entry is recorded', () => rev('re1', 1, null));
await expectReject('only the first entry has no previous hash', () => rev('re2', 2, null), /recommendation_events_genesis/);
await expectReject('history is in the recommendation\'s tenant', () => rev('re3', 1, null, 'mr51', 'other-co'), /wrong tenant/);
await expectReject('history is append-only', () => q(`UPDATE recommendation_events SET actor_id = 'x' WHERE id = 're1'`), /append-only|not allowed/i);
await expectReject('a policy change needs a note', () => q(`INSERT INTO recommendation_policies (id, company_id, version, document, change_note, created_by) VALUES ('rp1', '${C}', 1, '{}', 'ok', 'mgr')`), /recommendation_policies_change_note/);
await expectReject('a policy document is an object', () => q(`INSERT INTO recommendation_policies (id, company_id, version, document, change_note, created_by) VALUES ('rp2', '${C}', 1, '[]', 'TEST: first policy version', 'mgr')`), /recommendation_policies_document/);
await expectOk('a policy version is recorded', () => q(`INSERT INTO recommendation_policies (id, company_id, version, document, change_note, created_by) VALUES ('rp3', '${C}', 1, '{}', 'TEST: first policy version', 'mgr')`));
await expectReject('policy versions are append-only', () => q(`UPDATE recommendation_policies SET document = '{"instrumentation":"NONE"}' WHERE id = 'rp3'`), /append-only|not allowed/i);

console.log('16. FSM integration: work-order requests, links, follow-up, history, settings (Phase 4)');
const row = (table, base) => {
  const keys = Object.keys(base);
  const vals = keys.map((k) => (base[k] === null ? 'NULL' : `'${String(base[k]).replace(/'/g, "''")}'`));
  return q(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${vals.join(', ')})`);
};
const fset = (id, version, cols = {}) => row('fsm_integration_settings', { id, company_id: C, version, document: '{"enabled":true,"fsmCompanyId":"fsm-1","creation":{"default":"APPROVAL"}}', change_note: 'TEST: connect the FSM', created_by: 'mgr', ...cols });
await expectReject('a settings change needs a note', () => fset('fs0', 1, { change_note: 'short' }), /fsm_integration_settings_change_note/);
await expectReject('settings are an object', () => fset('fs0', 1, { document: '[]' }), /fsm_integration_settings_document/);
await expectOk('a settings version is recorded', () => fset('fs1', 1));
await expectReject('settings versions are append-only', () => q(`UPDATE fsm_integration_settings SET document = '{}' WHERE id = 'fs1'`), /append-only|not allowed/i);
await q(`INSERT INTO assurance_records (id, company_id, record_number, asset_id, recommendation_id, requirement_version_id, procedure_version_id, trigger_kind, performed_by, updated_at)
  VALUES ('mar40', '${C}', 'MAR-2027-00040', 'a1', 'mr40', 'mrv1', 'mpv1', 'RULE', ARRAY[]::text[], now())`);
const wreq = (id, cols = {}) => row('work_order_requests', {
  id, company_id: C, recommendation_id: 'mr40', asset_id: 'a1', anomaly_id: 'an40', workflow: 'APPROVAL', status: 'PENDING_APPROVAL', settings_id: 'fs1',
  requested_by: 'system:fsm-workflow', requested_at: '2027-01-07T00:00:00Z', idempotency_key: `key-${id}`, updated_at: '2027-01-07T00:00:00Z', ...cols,
});
await expectOk('an approval-based creation request', () => wreq('wr1'));
await expectReject('a request matches its recommendation\'s anomaly', () => wreq('wr2', { anomaly_id: 'an41', status: 'CANCELLED' }), /does not match its recommendation/);
await expectReject('a request is in its recommendation\'s tenant', () => wreq('wr3', { company_id: 'other-co', status: 'CANCELLED' }), /does not match its recommendation/);
await expectReject('one creation on its way per recommendation', () => wreq('wr4', { workflow: 'MANUAL', status: 'QUEUED', requested_by: 'sup-1' }), /work_order_requests_one_in_flight|unique|duplicate/i);
await expectReject('only an approval-based creation is decided', () => wreq('wr5', { workflow: 'MANUAL', status: 'CANCELLED', decided_by: 'sup-1', decided_at: '2027-01-07T00:00:00Z' }), /work_order_requests_approval/);
await expectReject('a rejection says why', () => q(`UPDATE work_order_requests SET status = 'REJECTED', decided_by = 'sup-1', decided_at = now() WHERE id = 'wr1'`), /work_order_requests_rejected/);
await expectReject('the requester cannot approve (four eyes)', () => q(`UPDATE work_order_requests SET status = 'QUEUED', decided_by = 'system:fsm-workflow', decided_at = now() WHERE id = 'wr1'`), /work_order_requests_four_eyes/);
await expectReject('an undecided request is not created', () => q(`UPDATE work_order_requests SET status = 'CREATED' WHERE id = 'wr1'`), /cannot go from/);
await expectOk('a supervisor approves the creation', () => q(`UPDATE work_order_requests SET status = 'QUEUED', decided_by = 'sup-1', decided_at = now(), decision_comment = 'TEST: go ahead' WHERE id = 'wr1'`));
await expectReject('the creation decision is final', () => q(`UPDATE work_order_requests SET decided_by = 'sup-2' WHERE id = 'wr1'`), /decision is final/);
await expectReject('what a request is for is fixed', () => q(`UPDATE work_order_requests SET workflow = 'AUTOMATIC' WHERE id = 'wr1'`), /identity is fixed/);
await expectReject('the record is one of the recommendation\'s', () => q(`UPDATE work_order_requests SET assurance_record_id = 'mar1' WHERE id = 'wr1'`), /not one of its recommendation/);
await expectReject('content and its hash go together', () => q(`UPDATE work_order_requests SET content = '{"title":"t"}' WHERE id = 'wr1'`), /work_order_requests_content/);
await expectOk('the first attempt issues the record and freezes the content', () => q(`UPDATE work_order_requests SET assurance_record_id = 'mar40', content = '{"title":"t"}', content_sha256 = repeat('a', 64), attempts = 1 WHERE id = 'wr1'`));
await expectReject('frozen content cannot change', () => q(`UPDATE work_order_requests SET content = '{"title":"u"}' WHERE id = 'wr1'`), /frozen/);
await expectReject('attempts only count up', () => q(`UPDATE work_order_requests SET attempts = 0 WHERE id = 'wr1'`), /cannot decrease/);
await expectOk('a failed attempt waits for a retry', () => q(`UPDATE work_order_requests SET status = 'FAILED', last_error = 'TEST: FSM unavailable', attempts = 2 WHERE id = 'wr1'`));
await expectReject('a failed request is retried, not created', () => q(`UPDATE work_order_requests SET status = 'CREATED' WHERE id = 'wr1'`), /cannot go from/);
await expectOk('a retry queues it again', () => q(`UPDATE work_order_requests SET status = 'QUEUED' WHERE id = 'wr1'`));
const wlink = (id, cols = {}) => row('fsm_work_order_links', { id, company_id: C, assurance_record_id: 'mar40', fsm: 'HVACTOR', fsm_job_id: `job-${id}`, idempotency_key: `key-${id}`, recommendation_id: 'mr40', anomaly_id: 'an40', request_id: 'wr1', fsm_status: 'PENDING', ...cols });
await expectReject('a link matches its recommendation\'s anomaly', () => wlink('wl0', { anomaly_id: 'an41' }), /of another anomaly/);
await expectReject('a link holds an FSM status as the FSM names it', () => wlink('wl0', { fsm_status: 'DONE' }), /fsm_work_order_links_status/);
await expectOk('the created job is linked', () => wlink('wl1', { idempotency_key: 'key-wr1' }));
await expectOk('the request is created', () => q(`UPDATE work_order_requests SET status = 'CREATED' WHERE id = 'wr1'`));
await expectReject('a created request is final', () => q(`UPDATE work_order_requests SET status = 'CANCELLED' WHERE id = 'wr1'`), /cannot go from/);
await expectOk('FSM status, assignment and schedule are synchronised', () => q(`UPDATE fsm_work_order_links SET fsm_status = 'SCHEDULED', assigned_to_id = 'tech-1', crew_user_ids = ARRAY['tech-1'], scheduled_start = now(), last_synced_at = now() WHERE id = 'wl1'`));
await expectReject('which job a link is for is fixed', () => q(`UPDATE fsm_work_order_links SET fsm_job_id = 'job-x' WHERE id = 'wl1'`), /identity is fixed/);
await expectReject('a follow-up waits for a cancellation', () => q(`UPDATE fsm_work_order_links SET follow_up_decision = 'NO_FURTHER_WORK', follow_up_by = 'sup-1', follow_up_at = now(), follow_up_comment = 'TEST: nothing more', closed_at = now() WHERE id = 'wl1'`), /decided once, after the FSM cancelled/);
await expectOk('the FSM cancels the job: a follow-up is required', () => q(`UPDATE fsm_work_order_links SET fsm_status = 'CANCELLED', follow_up_required = true WHERE id = 'wl1'`));
await expectReject('a follow-up says why', () => q(`UPDATE fsm_work_order_links SET follow_up_decision = 'NO_FURTHER_WORK', follow_up_by = 'sup-1', follow_up_at = now(), closed_at = now() WHERE id = 'wl1'`), /fsm_work_order_links_follow_up/);
await expectReject('a follow-up closes the link', () => q(`UPDATE fsm_work_order_links SET follow_up_decision = 'NO_FURTHER_WORK', follow_up_by = 'sup-1', follow_up_at = now(), follow_up_comment = 'TEST: nothing more needed' WHERE id = 'wl1'`), /fsm_work_order_links_follow_up_closes/);
await expectOk('a supervisor decides the follow-up', () => q(`UPDATE fsm_work_order_links SET follow_up_decision = 'NEW_WORK_ORDER', follow_up_by = 'sup-1', follow_up_at = now(), follow_up_comment = 'TEST: raise a new job', closed_at = now() WHERE id = 'wl1'`));
await expectReject('the follow-up is decided once', () => q(`UPDATE fsm_work_order_links SET follow_up_decision = 'NO_FURTHER_WORK' WHERE id = 'wl1'`), /decided once/);
await expectReject('a closed link stays closed', () => q(`UPDATE fsm_work_order_links SET closed_at = NULL WHERE id = 'wl1'`), /is closed/);
await expectReject('a link is never deleted', () => q(`DELETE FROM fsm_work_order_links WHERE id = 'wl1'`), /cannot be deleted/);
await expectOk('a new request after the follow-up', () => wreq('wr6', { workflow: 'MANUAL', status: 'QUEUED', requested_by: 'sup-1' }));
await expectReject('linked names the covering work order', () => q(`UPDATE work_order_requests SET status = 'LINKED' WHERE id = 'wr6'`), /work_order_requests_linked/);
await expectOk('linked to the work order that covers the condition', () => q(`UPDATE work_order_requests SET status = 'LINKED', covered_by_link_id = 'wl1', cover_reason = 'SAME_ANOMALY' WHERE id = 'wr6'`));
await expectReject('the covering work order is set once', () => q(`UPDATE work_order_requests SET covered_by_link_id = NULL WHERE id = 'wr6'`), /set once, when linked|work_order_requests_linked/);
await expectReject('a request is never deleted', () => q(`DELETE FROM work_order_requests WHERE id = 'wr6'`), /cannot be deleted/);
const wev = (id, seq, prev, cols = {}) => row('work_order_events', { id, company_id: C, request_id: 'wr1', link_id: 'wl1', seq, event_type: 'REQUESTED', actor_id: 'system', source: 'SYSTEM', occurred_at: '2027-01-07T00:00:00Z', prev_hash: prev, entry_hash: 'd'.repeat(64), ...cols });
await expectOk('a work-order history entry is recorded', () => wev('we1', 1, null));
await expectReject('only the first entry has no previous hash', () => wev('we2', 2, null), /work_order_events_genesis/);
await expectReject('a change names where it came from', () => wev('we3', 2, 'd'.repeat(64), { source: 'GUESS' }), /work_order_events_source/);
await expectReject('history is in the request\'s tenant', () => wev('we4', 2, 'd'.repeat(64), { company_id: 'other-co' }), /wrong tenant/);
await expectReject('work-order history is append-only', () => q(`UPDATE work_order_events SET actor_id = 'x' WHERE id = 'we1'`), /append-only|not allowed/i);

console.log('17. Post-maintenance monitoring: policy, sessions, recurrences (Phase 4)');
const POL = '{"observationWindowSeconds":3600,"minEvaluations":3,"minEvaluableShare":0.5,"recurrenceWindowSeconds":86400}';
const pmp = (id, version, cols = {}) => row('post_maintenance_policies', { id, company_id: C, version, document: POL, change_note: 'TEST: engineer-chosen window', proposed_by: 'eng-a', ...cols });
await expectReject('a policy change needs a note', () => pmp('pp0', 1, { change_note: 'short' }), /post_maintenance_policies_change_note/);
await expectOk('an engineer proposes a policy', () => pmp('pp1', 1));
await expectReject('the proposer cannot approve it (four eyes)', () => q(`UPDATE post_maintenance_policies SET status = 'APPROVED', decided_by = 'eng-a', decided_at = now() WHERE id = 'pp1'`), /post_maintenance_policies_four_eyes/);
await expectReject('a decision names who and when', () => q(`UPDATE post_maintenance_policies SET status = 'APPROVED' WHERE id = 'pp1'`), /post_maintenance_policies_decision/);
await expectOk('a second engineer approves it', () => q(`UPDATE post_maintenance_policies SET status = 'APPROVED', decided_by = 'eng-b', decided_at = now() WHERE id = 'pp1'`));
await expectReject('the decision is final', () => q(`UPDATE post_maintenance_policies SET status = 'REJECTED', decision_comment = 'TEST: changed my mind' WHERE id = 'pp1'`), /decision is final/);
await expectReject('a policy is immutable', () => q(`UPDATE post_maintenance_policies SET document = '{}' WHERE id = 'pp1'`), /immutable/);
await expectOk('another version is proposed', () => pmp('pp2', 2));
await expectReject('a rejection says why', () => q(`UPDATE post_maintenance_policies SET status = 'REJECTED', decided_by = 'eng-b', decided_at = now() WHERE id = 'pp2'`), /post_maintenance_policies_rejection/);
await expectReject('a policy is never deleted', () => q(`DELETE FROM post_maintenance_policies WHERE id = 'pp2'`), /cannot be deleted/);
const pms = (id, cols = {}) => row('post_maintenance_sessions', { id, company_id: C, asset_id: 'a1', anomaly_id: 'an40', assurance_record_id: 'mar40', trigger: 'FSM_COMPLETED', maintenance_completed_at: '2027-01-08T10:00:00Z', updated_at: '2027-01-08T10:00:00Z', ...cols });
await expectReject('a session matches its anomaly\'s asset', () => pms('ps0', { asset_id: 'a2' }), /does not match its anomaly/);
await expectReject('only an approved policy is applied', () => pms('ps0', { status: 'OBSERVING', policy_id: 'pp2', window_seconds: 3600, window_ends_at: '2027-01-08T11:00:00Z', min_evaluations: 3, min_evaluable_share: 0.5 }), /not an approved policy/);
await expectOk('a session waits for a policy', () => pms('ps1'));
await expectReject('one session per anomaly and maintenance', () => pms('ps1b'), /unique|duplicate/i);
await expectReject('observing needs a window', () => q(`UPDATE post_maintenance_sessions SET status = 'OBSERVING' WHERE id = 'ps1'`), /post_maintenance_sessions_observing/);
await expectReject('a window is stated in full', () => q(`UPDATE post_maintenance_sessions SET policy_id = 'pp1', window_ends_at = '2027-01-08T11:00:00Z', window_seconds = 30 WHERE id = 'ps1'`), /post_maintenance_sessions_window/);
await expectOk('the approved policy is applied', () => q(`UPDATE post_maintenance_sessions SET status = 'OBSERVING', policy_id = 'pp1', window_seconds = 3600, window_ends_at = '2027-01-08T11:00:00Z', min_evaluations = 3, min_evaluable_share = 0.5 WHERE id = 'ps1'`));
await expectReject('the window is fixed once applied', () => q(`UPDATE post_maintenance_sessions SET window_ends_at = '2027-01-09T11:00:00Z' WHERE id = 'ps1'`), /fixed once applied/);
await expectReject('what was maintained is fixed', () => q(`UPDATE post_maintenance_sessions SET maintenance_completed_at = now() WHERE id = 'ps1'`), /identity is fixed/);
await expectReject('a conclusion has an outcome', () => q(`UPDATE post_maintenance_sessions SET status = 'CONCLUDED' WHERE id = 'ps1'`), /post_maintenance_sessions_concluded/);
await expectReject('a recurrence names the new occurrence', () => q(`UPDATE post_maintenance_sessions SET status = 'CONCLUDED', outcome = 'RECURRING', concluded_at = now() WHERE id = 'ps1'`), /post_maintenance_sessions_recurring/);
await expectOk('monitoring concludes', () => q(`UPDATE post_maintenance_sessions SET status = 'CONCLUDED', outcome = 'APPARENTLY_RECOVERED', concluded_at = now(), reasons = ARRAY['TEST'], counts = '{"evaluable":3}' WHERE id = 'ps1'`));
await expectReject('a conclusion is final', () => q(`UPDATE post_maintenance_sessions SET outcome = 'PERSISTS' WHERE id = 'ps1'`), /conclusion is final/);
await expectReject('status never goes back', () => q(`UPDATE post_maintenance_sessions SET status = 'OBSERVING', outcome = NULL, concluded_at = NULL WHERE id = 'ps1'`), /cannot go from|conclusion is final/);
await expectOk('the record verification is still reported', () => q(`UPDATE post_maintenance_sessions SET verification_status = 'VERIFIED', verification_at = now() WHERE id = 'ps1'`));
await expectReject('a telemetry conclusion needs an approved window', () => pms('ps2', { anomaly_id: 'an41', status: 'CONCLUDED', outcome: 'INSUFFICIENT_DATA', concluded_at: '2027-01-08T12:00:00Z' }), /post_maintenance_sessions_outcome_policy/);
await expectOk('a condition telemetry does not measure is concluded without a window', () => pms('ps3', { anomaly_id: 'an41', status: 'CONCLUDED', outcome: 'NOT_OBSERVABLE', concluded_at: '2027-01-08T12:00:00Z' }));
await expectReject('a session is never deleted', () => q(`DELETE FROM post_maintenance_sessions WHERE id = 'ps1'`), /cannot be deleted/);
const mrcur = (id, cols = {}) => row('maintenance_recurrences', { id, company_id: C, asset_id: 'a1', session_id: 'ps1', maintained_anomaly_id: 'an40', anomaly_id: 'an41', assurance_record_id: 'mar40', maintenance_completed_at: '2027-01-08T10:00:00Z', detected_at: '2027-01-08T15:00:00Z', interval_seconds: 18000, within_window: true, policy_id: 'pp1', ...cols });
await expectReject('a recurrence matches its session', () => mrcur('mrc0', { maintained_anomaly_id: 'an41', anomaly_id: 'an40' }), /does not match its post-maintenance session/);
await expectReject('a recurrence comes after the maintenance', () => mrcur('mrc0', { detected_at: '2027-01-08T09:00:00Z', interval_seconds: 0 }), /maintenance_recurrences_interval/);
await expectOk('a recurrence after maintenance is recorded', () => mrcur('mrc1'));
await expectReject('recurrences are append-only', () => q(`UPDATE maintenance_recurrences SET within_window = false WHERE id = 'mrc1'`), /append-only|not allowed/i);

console.log('18. Tenant rule authoring (Phase 4 M7)');
await expectReject('a written rule version says why', () => q(`INSERT INTO engineering_rule_versions (id, rule_id, version, status, document, document_sha256, created_by, change_note) VALUES ('rv18a', 'r1', '9.0.0', 'IN_REVIEW', '{"a":1}', 'h', 'eng-a', 'short')`), /engineering_rule_versions_change_note/);
await expectOk('a written rule version waits for review', () => q(`INSERT INTO engineering_rule_versions (id, rule_id, version, status, document, document_sha256, created_by, change_note) VALUES ('rv18b', 'r1', '9.0.0', 'IN_REVIEW', '{"a":1}', 'h', 'eng-a', 'Persistence adjusted for this site')`));
await expectOk('it is approved like any version', () => q(`UPDATE engineering_rule_versions SET status = 'APPROVED', approval_id = 'ap1', effective_from = now() WHERE id = 'rv18b'`));
await expectReject('its note is fixed once approved', () => q(`UPDATE engineering_rule_versions SET change_note = 'Changed after approval, not allowed' WHERE id = 'rv18b'`), /immutable/);

console.log('19. Outcome verification: criteria sets, assessments, exceptions, decisions (Phase 5)');
await expectOk('record for outcome assurance', () => rec('mar50', 'MAR-2027-00050'));
await expectReject('a follow-up measurement is keyed as one', () => row('inspection_measurements', { id: 'im50', company_id: C, inspection_id: 'ins1', measurement_key: 'post.ff_dp', revision: 99, phase: 'FOLLOW_UP', value: 1, unit: 'Pa', method: 'MANUAL_INSTRUMENT', measured_at: '2026-01-10T00:00:00Z', recorded_by: 'tech-1', client_mutation_id: 'cm-im50' }), /inspection_measurements_follow_up_key/);
await expectReject('operating state is from the known list', () => row('inspection_measurements', { id: 'im51', company_id: C, inspection_id: 'ins1', measurement_key: 'post.x', revision: 99, phase: 'POST', value: 1, unit: 'Pa', method: 'MANUAL_INSTRUMENT', measured_at: '2026-01-10T00:00:00Z', recorded_by: 'tech-1', client_mutation_id: 'cm-im51', operating_state: 'HALF_ON' }), /inspection_measurements_operating_state/);
await expectReject('work ends after it starts', () => q(`UPDATE inspection_instances SET work_started_at = now(), work_completed_at = now() - interval '1 hour' WHERE id = (SELECT id FROM inspection_instances LIMIT 1)`), /inspection_instances_work_window/);
const acs = (id, key, cols = {}) => row('acceptance_criteria_sets', { id, company_id: C, set_key: key, title: 'TEST criteria set', created_by: 'eng-a', ...cols });
await expectReject('a set key is upper-case', () => acs('acs0', 'ahu filter'), /acceptance_criteria_sets_key/);
await expectOk('an engineer creates a criteria set', () => acs('acs1', 'AHU.ACC.FILTER_DP'));
const acv = (id, version, cols = {}) => row('acceptance_criteria_set_versions', { id, company_id: C, set_id: 'acs1', version, document: '{"criteria":[]}', document_sha256: 'e'.repeat(64), change_note: 'TEST: first draft of the set', equipment_types: '{AHU}', created_by: 'eng-a', ...cols });
await expectReject('a version is in its set\'s tenant', () => acv('acv0', 1, { company_id: 'other-co' }), /wrong tenant/);
await expectOk('a draft version', () => acv('acv1', 1));
await expectReject('submitted before review', () => q(`UPDATE acceptance_criteria_set_versions SET status = 'IN_REVIEW' WHERE id = 'acv1'`), /acceptance_criteria_set_versions_submitted/);
await expectOk('submitted for review', () => q(`UPDATE acceptance_criteria_set_versions SET status = 'IN_REVIEW', submitted_by = 'eng-a', submitted_at = now() WHERE id = 'acv1'`));
await expectReject('the author cannot approve it (four eyes)', () => q(`UPDATE acceptance_criteria_set_versions SET status = 'APPROVED', approval_id = 'ap-x', approved_by = 'eng-a', approved_at = now() WHERE id = 'acv1'`), /acceptance_criteria_set_versions_approved/);
await expectOk('a second engineer approves it', () => q(`UPDATE acceptance_criteria_set_versions SET status = 'APPROVED', approval_id = 'ap-x', approved_by = 'eng-b', approved_at = now() WHERE id = 'acv1'`));
await expectReject('an approved version is immutable', () => q(`UPDATE acceptance_criteria_set_versions SET document = '{}' WHERE id = 'acv1'`), /immutable/);
await expectReject('an approved version is never deleted', () => q(`DELETE FROM acceptance_criteria_set_versions WHERE id = 'acv1'`), /cannot be deleted/);
await expectOk('a second version is drafted', () => acv('acv2', 2, { status: 'IN_REVIEW', submitted_by: 'eng-a', submitted_at: 'now()' }));
await expectReject('only one approved version per set', () => q(`UPDATE acceptance_criteria_set_versions SET status = 'APPROVED', approval_id = 'ap-y', approved_by = 'eng-b', approved_at = now() WHERE id = 'acv2'`), /one_approved|duplicate|unique/i);

await expectOk('a verification run', () => row('verification_evaluations', { id: 've50', company_id: C, assurance_record_id: 'mar50', procedure_version_id: 'mpv1', trigger: 'SUBMISSION', evaluated_at: 'now()', criteria: '{}', outcome: 'UNSUCCESSFUL', outcome_explanation: 'TEST', suggested_verification_status: 'PENDING_REVIEW', engineering_review_required: true, caveats: '{}', inputs_sha256: 'f'.repeat(64), engine_version: 'test' }));
const oa = (id, cols = {}) => row('outcome_assessments', { id, company_id: C, assurance_record_id: 'mar50', evaluation_id: 've50', classification: 'UNSUCCESSFUL', explanation: 'TEST: limit not met', assessment: '{"criteria":[]}', criteria_version_ids: '{acv1}', engineering_review_required: true, inputs_sha256: 'f'.repeat(64), engine_version: 'test', ...cols });
await expectReject('an assessment is in its record\'s tenant', () => oa('oa0', { company_id: 'other-co' }), /wrong tenant/);
await expectReject('an assessment rests on a stored run', () => oa('oa0', { evaluation_id: 've-missing' }), /foreign key|outcome_assessments_evaluation_fkey/);
await expectOk('an outcome assessment is stored', () => oa('oa1'));
await expectReject('one assessment per run', () => oa('oa2'), /unique|duplicate/i);
await expectReject('assessments are append-only', () => q(`UPDATE outcome_assessments SET classification = 'SUCCESSFUL' WHERE id = 'oa1'`), /append-only|not allowed/i);

const ex = (id, cols = {}) => row('assurance_exceptions', { id, company_id: C, assurance_record_id: 'mar50', category: 'MISSING_MEASUREMENT', subject_key: 'post.ff_dp', detail: 'TEST', blocking: true, follow_up: 'REQUEST_MEASUREMENT', assigned_role: 'TECHNICIAN', raised_by_assessment_id: 'oa1', ...cols });
await expectReject('exception categories are known', () => ex('ex0', { category: 'GUESS' }), /assurance_exceptions_category/);
await expectOk('an exception is raised', () => ex('ex1'));
await expectReject('one open exception per subject', () => ex('ex2'), /unique|duplicate/i);
await expectReject('a resolution says what was done', () => q(`UPDATE assurance_exceptions SET status = 'RESOLVED', closed_by = 'sup-1', closed_at = now(), resolution = 'ok' WHERE id = 'ex1'`), /assurance_exceptions_closed/);
await expectReject('the facts of an exception are fixed', () => q(`UPDATE assurance_exceptions SET detail = 'changed' WHERE id = 'ex1'`), /immutable/);
await expectOk('a person resolves it', () => q(`UPDATE assurance_exceptions SET status = 'RESOLVED', closed_by = 'sup-1', closed_at = now(), resolution = 'TEST: measured again with a calibrated manometer' WHERE id = 'ex1'`));
await expectReject('an exception is closed once', () => q(`UPDATE assurance_exceptions SET status = 'OPEN', closed_by = NULL, closed_at = NULL, resolution = NULL WHERE id = 'ex1'`), /is closed/);
await expectReject('exceptions are never deleted', () => q(`DELETE FROM assurance_exceptions WHERE id = 'ex1'`), /never deleted/);

const dec = (id, seq, prev, cols = {}) => row('assurance_decisions', { id, company_id: C, assurance_record_id: 'mar50', seq, kind: 'APPROVE', assessment_id: 'oa1', decided_by: 'sup-1', decided_roles: '{MAINTENANCE_SUPERVISOR}', prev_hash: prev, entry_hash: 'c'.repeat(64), ...cols });
await expectOk('an approval decision', () => dec('ad1', 1, null));
await expectReject('only the first decision has no previous hash', () => dec('ad2', 2, null), /assurance_decisions_genesis/);
await expectReject('an override keeps the automated result and differs from it', () => dec('ad2', 2, 'c'.repeat(64), { kind: 'OVERRIDE', decided_by: 'eng-a', automated_outcome: 'UNSUCCESSFUL', final_outcome: 'UNSUCCESSFUL', reason: 'TEST: reading taken at the wrong point', explanation: 'TEST: manual reading at the correct point confirms' }), /assurance_decisions_override/);
await expectReject('an override is justified', () => dec('ad2', 2, 'c'.repeat(64), { kind: 'OVERRIDE', decided_by: 'eng-a', automated_outcome: 'UNSUCCESSFUL', final_outcome: 'PARTIALLY_SUCCESSFUL', reason: 'short' }), /assurance_decisions_override/);
await expectOk('an engineering override', () => dec('ad2', 2, 'c'.repeat(64), { kind: 'OVERRIDE', decided_by: 'eng-a', decided_roles: '{HVAC_ENGINEER}', automated_outcome: 'UNSUCCESSFUL', final_outcome: 'PARTIALLY_SUCCESSFUL', reason: 'TEST: reading taken at the wrong point', explanation: 'TEST: manual reading at the correct point confirms' }));
await expectReject('a measurement request lists what to measure', () => dec('ad3', 3, 'c'.repeat(64), { kind: 'REQUEST_MEASUREMENTS', reason: 'TEST: sensor was disconnected', details: '[]' }), /assurance_decisions_request/);
await expectReject('finalization states the outcome', () => dec('ad3', 3, 'c'.repeat(64), { kind: 'FINALIZE' }), /assurance_decisions_finalize/);
await expectOk('finalized', () => dec('ad3', 3, 'c'.repeat(64), { kind: 'FINALIZE', final_outcome: 'PARTIALLY_SUCCESSFUL' }));
await expectReject('finalized once', () => dec('ad4', 4, 'c'.repeat(64), { kind: 'FINALIZE', final_outcome: 'PARTIALLY_SUCCESSFUL' }), /unique|duplicate/i);
await expectReject('reopening says why', () => dec('ad4', 4, 'c'.repeat(64), { kind: 'REOPEN' }), /assurance_decisions_reasoned/);
await expectReject('decisions are append-only', () => q(`UPDATE assurance_decisions SET final_outcome = 'SUCCESSFUL' WHERE id = 'ad3'`), /append-only|not allowed/i);
await expectReject('a sealed record states its final outcome', () => q(`UPDATE assurance_records SET execution_status = 'COMPLETED', verification_status = 'VERIFIED', outcome_status = 'UNSUCCESSFUL', assurance_status = 'NOT_ASSURED', sealed_at = now(), sealed_by = 'system', final_snapshot = '{}', snapshot_sha256 = repeat('a', 64) WHERE id = 'mar50'`), /assurance_records_final_outcome/);
await expectReject('INCONCLUSIVE is never final', () => q(`UPDATE assurance_records SET execution_status = 'COMPLETED', verification_status = 'VERIFIED', outcome_status = 'UNSUCCESSFUL', assurance_status = 'NOT_ASSURED', final_outcome = 'INCONCLUSIVE', sealed_at = now(), sealed_by = 'system', final_snapshot = '{}', snapshot_sha256 = repeat('a', 64) WHERE id = 'mar50'`), /assurance_records_final_outcome/);
await expectOk('sealed with the approved override as final outcome; the automated result stays', () => q(`UPDATE assurance_records SET execution_status = 'COMPLETED', verification_status = 'VERIFIED', outcome_status = 'UNSUCCESSFUL', assurance_status = 'PARTIALLY_ASSURED', final_outcome = 'PARTIALLY_SUCCESSFUL', review_requirement = 'ENGINEER', sealed_at = now(), sealed_by = 'system', final_snapshot = '{}', snapshot_sha256 = repeat('a', 64) WHERE id = 'mar50'`));
await expectOk('reopening a final record is a decision, not an edit', () => dec('ad4', 4, 'c'.repeat(64), { kind: 'REOPEN', reason: 'TEST: DP rose again within a week' }));
await expectReject('reopened once', () => dec('ad5', 5, 'c'.repeat(64), { kind: 'REOPEN', reason: 'TEST: and again' }), /unique|duplicate/i);
await expectReject('a record does not follow itself up', () => q(`UPDATE assurance_records SET follow_up_of_record_id = id WHERE id = 'mar1'`), /follow_up_self|sealed/);
const arp = (id, version, cols = {}) => row('assurance_review_policies', { id, company_id: C, version, document: '{"default":"SUPERVISOR"}', change_note: 'TEST: supervisor by default', created_by: 'mgr-1', ...cols });
await expectReject('a review policy change says why', () => arp('arp0', 1, { change_note: 'short' }), /assurance_review_policies_change_note/);
await expectOk('a review policy version', () => arp('arp1', 1));
await expectReject('review policies are append-only', () => q(`UPDATE assurance_review_policies SET document = '{}' WHERE id = 'arp1'`), /append-only|not allowed/i);

console.log('20. Context awareness: areas, links, dependencies, requirements, schedules, priority (Phase 5)');
const asset5 = (id, tag) => q(`INSERT INTO assets (id, company_id, fsm_equipment_id, facility_id, equipment_type_id, template_version_id, asset_tag, name, configuration, updated_at)
  VALUES ('${id}', '${C}', 'crm-${id}', 'f1', 'et1', 'tv1', '${tag}', '${tag}', '{}', now())`);
await asset5('a51', 'CHWP-51'); await asset5('a52', 'AHU-52'); await asset5('a53', 'AHU-53');
await expectOk('facility profile', () => q(`UPDATE facilities SET industry = 'Pharmaceutical distribution', operating_model = '24/7', criticality = 'HIGH', profile = '{"gmp":true}' WHERE id = 'f1'`));
await expectReject('a facility profile is an object', () => q(`UPDATE facilities SET profile = '[]' WHERE id = 'f1'`), /facilities_profile/);
const area5 = (id, cols = {}) => row('operational_areas', { id, company_id: C, building_id: 'b1', code: id.toUpperCase(), name: id, area_type: 'STORE', updated_at: '2027-01-11T00:00:00Z', ...cols });
await expectReject('typical occupancy within the maximum', () => area5('oa50', { typical_occupancy: 30, max_occupancy: 10 }), /operational_areas_occupancy/);
await expectReject('area status is known', () => area5('oa50', { status: 'MAYBE' }), /operational_areas_status/);
await expectOk('an area profile', () => area5('ar51', { criticality: 'CRITICAL', compliance_critical: true, activities: '{storage}', products: '{vaccines}', typical_occupancy: 2, max_occupancy: 6 }));
await expectOk('a second area', () => area5('ar52', { criticality: 'MEDIUM', area_type: 'OFFICE' }));
const svc = (id, asset, area, cols = {}) => row('asset_area_services', { id, company_id: C, asset_id: asset, area_id: area, service_type: 'COOLING', ...cols });
await expectReject('an equipment-area role is known', () => svc('s50', 'a52', 'ar51', { role: 'MAIN' }), /asset_area_services_role/);
await expectReject('an equipment-area link stays in the tenant', () => svc('s50', 'a52', 'ar51', { company_id: 'other-co' }), /wrong tenant/);
await expectOk('an AHU serves the store (primary, full)', () => svc('s51', 'a52', 'ar51', { role: 'PRIMARY', coverage: 'FULL' }));
await expectOk('another AHU backs it up', () => svc('s52', 'a53', 'ar51', { role: 'BACKUP', coverage: 'FULL' }));
await expectOk('one AHU serves several areas', () => svc('s53', 'a52', 'ar52', { role: 'SHARED', coverage: 'PARTIAL' }));
const dep = (id, up, down, cols = {}) => row('asset_dependencies', { id, company_id: C, upstream_asset_id: up, downstream_asset_id: down, dependency_type: 'CHILLED_WATER', ...cols });
await expectReject('no self-dependency', () => dep('d50', 'a51', 'a51'), /asset_dependencies_not_self|cycle/);
await expectOk('the pump feeds an AHU', () => dep('d51', 'a51', 'a52'));
await expectOk('and the second AHU (shared chilled water)', () => dep('d52', 'a51', 'a53'));
await expectReject('a dependency never closes a loop', () => dep('d53', 'a52', 'a51'), /cycle/);
await expectOk('an inactive link does not count for loops', () => q(`UPDATE asset_dependencies SET status = 'INACTIVE' WHERE id = 'd51'`));
await expectOk('re-activated', () => q(`UPDATE asset_dependencies SET status = 'ACTIVE' WHERE id = 'd51'`));
const env = (id, version, cols = {}) => row('environmental_requirements', { id, company_id: C, area_id: 'ar51', parameter_key: 'area.temperature', unit: '°C', min_value: 2, max_value: 8, version, source_reference_ids: '{REF.TEST}', created_by: 'eng-a', ...cols });
await expectReject('a requirement states some value', () => env('er50', 1, { min_value: null, max_value: null }), /env_req_some_value/);
await expectReject('a tolerance needs a target', () => env('er50', 1, { tolerance: 0.5 }), /env_req_tolerance/);
await expectReject('a monitoring point names asset and parameter', () => env('er50', 1, { monitored_asset_id: 'a52' }), /env_req_monitoring/);
await expectOk('a draft requirement', () => env('er51', 1));
await expectReject('the author cannot approve it (four eyes)', () => q(`UPDATE environmental_requirements SET status = 'APPROVED', approval_id = 'ap-e', approved_by = 'eng-a', approved_at = now() WHERE id = 'er51'`), /env_req_four_eyes/);
await expectOk('a second engineer approves it', () => q(`UPDATE environmental_requirements SET status = 'APPROVED', approval_id = 'ap-e', approved_by = 'eng-b', approved_at = now() WHERE id = 'er51'`));
await expectReject('an approved requirement is immutable', () => q(`UPDATE environmental_requirements SET max_value = 25 WHERE id = 'er51'`), /immutable/);
const sch = (id, cols = {}) => row('operating_schedules', { id, company_id: C, name: 'TEST schedule', timezone: 'Asia/Colombo', updated_at: '2027-01-11T00:00:00Z', ...cols });
await expectReject('a schedule has exactly one owner', () => sch('sc50', { area_id: 'ar51', asset_id: 'a52' }), /operating_schedules_one_owner/);
await expectReject('a schedule has an owner', () => sch('sc50'), /operating_schedules_one_owner/);
await expectReject('a seasonal schedule has dates', () => sch('sc50', { facility_id: 'f1', schedule_kind: 'SEASONAL' }), /operating_schedules_seasonal/);
await expectOk('a facility schedule', () => sch('sc51', { facility_id: 'f1' }));
await expectOk('an equipment schedule', () => sch('sc52', { asset_id: 'a52', schedule_kind: 'SHIFT' }));
await expectReject('an exception range ends after it starts', () => row('operating_schedule_exceptions', { id: 'sx50', schedule_id: 'sc51', date: '2027-04-14', end_date: '2027-04-13', occupancy_state: 'HOLIDAY' }), /operating_schedule_exceptions_range/);
await expectOk('a multi-day shutdown', () => row('operating_schedule_exceptions', { id: 'sx51', schedule_id: 'sc51', date: '2027-04-13', end_date: '2027-04-15', kind: 'SHUTDOWN', occupancy_state: 'UNOCCUPIED' }));
const am = (id, cols = {}) => row('area_measurements', { id, company_id: C, area_id: 'ar51', parameter_key: 'area.temperature', value: 5, unit: '°C', source: 'MANUAL', measured_at: '2026-12-01T00:00:00Z', recorded_by: 'tech-1', client_mutation_id: `cm-${id}`, ...cols });
await expectReject('an area reading has a known source', () => am('am50', { source: 'GUESS' }), /area_measurements_source/);
await expectReject('an area reading is not from the future', () => am('am50', { measured_at: '2099-01-01T00:00:00Z' }), /area_measurements_not_future/);
await expectOk('an area reading', () => am('am51'));
await expectReject('area readings are append-only', () => q(`UPDATE area_measurements SET value = 9 WHERE id = 'am51'`), /append-only|not allowed/i);
const cpp = (id, version, cols = {}) => row('context_priority_policies', { id, company_id: C, version, document: '{"matrix":{}}', change_note: 'TEST: context matrix v1', proposed_by: 'mgr-1', ...cols });
await expectOk('a context priority policy is proposed', () => cpp('cp1', 1));
await expectReject('the proposer cannot approve it (four eyes)', () => q(`UPDATE context_priority_policies SET status = 'APPROVED', decided_by = 'mgr-1', decided_at = now() WHERE id = 'cp1'`), /context_priority_policies_four_eyes/);
await expectOk('a second person approves it', () => q(`UPDATE context_priority_policies SET status = 'APPROVED', decided_by = 'eng-b', decided_at = now() WHERE id = 'cp1'`));
await expectReject('the decision is final', () => q(`UPDATE context_priority_policies SET status = 'REJECTED', decision_comment = 'TEST: changed my mind' WHERE id = 'cp1'`), /decision is final/);
await expectReject('a context policy is never deleted', () => q(`DELETE FROM context_priority_policies WHERE id = 'cp1'`), /cannot be deleted/);
await expectOk('a critical alert', () => alertRow('al50', { severity: 'CRITICAL', asset_id: 'a52', group_key: 'a52:asset' }));
await expectReject('contextual priority comes with its explanation', () => q(`UPDATE alerts SET context_priority = 'HIGH' WHERE id = 'al50'`), /alerts_context/);
await expectReject('a CRITICAL condition is never below HIGH', () => q(`UPDATE alerts SET context_priority = 'LOW', context_evaluated_at = now(), context = '{"reasons":[]}' WHERE id = 'al50'`), /alerts_critical_not_lowered/);
await expectOk('contextual priority with impact and reasons', () => q(`UPDATE alerts SET context_priority = 'EMERGENCY', operational_impact = 'SEVERE', context_evaluated_at = now(), context = '{"reasons":["TEST"]}' WHERE id = 'al50'`));

console.log('21. Sensor commissioning: device accuracy, records, four-eyes verification (Phase 6)');
const SHA = 'a'.repeat(64);
await expectReject('a stated accuracy has a known basis', () => (row('devices', { id: 'dv60', company_id: C, kind: 'TRANSMITTER', protocol: 'MODBUS_RTU', accuracy: '{"value":1,"basis":"GUESS"}', updated_at: '2027-01-12T00:00:00Z' })), /devices_accuracy/);
await expectReject('a stated accuracy is not negative', () => row('devices', { id: 'dv60', company_id: C, kind: 'TRANSMITTER', protocol: 'MODBUS_RTU', accuracy: '{"value":-1,"basis":"ABSOLUTE"}', updated_at: '2027-01-12T00:00:00Z' }), /devices_accuracy/);
await expectOk('a device with a stated accuracy', () => row('devices', { id: 'dv61', company_id: C, kind: 'TRANSMITTER', protocol: 'MODBUS_RTU', accuracy: '{"value":1,"basis":"PERCENT_OF_SPAN","source":"TEST datasheet"}', updated_at: '2027-01-12T00:00:00Z' }));
const scr = (id, cols = {}) => row('sensor_commissioning_records', { id, company_id: C, data_point_id: 'dp1', result: 'PASSED', checks: '[{"key":"REFERENCE_CHECK","status":"PASS"}]', reading_window: '{}', snapshot: '{}', snapshot_sha256: SHA, evidence: '[]', performed_by: 'tech-1', performed_roles: '{TECHNICIAN}', ...cols });
await expectReject('a record has checks', () => scr('sc60', { checks: '[]' }), /commissioning_checks/);
await expectReject('a record has a known result', () => scr('sc60', { result: 'MAYBE' }), /commissioning_result/);
await expectReject('a record stays in its data point tenant', () => scr('sc60', { company_id: 'other-co' }), /wrong tenant/);
await expectOk('a passed commissioning record', () => scr('sc61'));
await expectOk('a failed commissioning record', () => scr('sc62', { result: 'FAILED' }));
await expectReject('the performer cannot verify it (four eyes)', () => q(`UPDATE sensor_commissioning_records SET verification_decision = 'ACCEPTED', verified_by = 'tech-1', verified_at = now() WHERE id = 'sc61'`), /commissioning_four_eyes/);
await expectReject('a failed check is never accepted', () => q(`UPDATE sensor_commissioning_records SET verification_decision = 'ACCEPTED', verified_by = 'eng-b', verified_at = now() WHERE id = 'sc62'`), /commissioning_no_accept_failed/);
await expectReject('a rejection says why', () => q(`UPDATE sensor_commissioning_records SET verification_decision = 'REJECTED', verified_by = 'eng-b', verified_at = now() WHERE id = 'sc62'`), /commissioning_rejection_reason/);
await expectReject('the checks cannot be changed', () => q(`UPDATE sensor_commissioning_records SET result = 'FAILED' WHERE id = 'sc61'`), /immutable/);
await expectOk('a second person verifies it', () => q(`UPDATE sensor_commissioning_records SET verification_decision = 'ACCEPTED', verified_by = 'eng-b', verified_role = 'HVAC_ENGINEER', verified_at = now() WHERE id = 'sc61'`));
await expectReject('verification is final', () => q(`UPDATE sensor_commissioning_records SET verification_comment = 'TEST: second thoughts' WHERE id = 'sc61'`), /already verified/);
await expectReject('a commissioning record is never deleted', () => q(`DELETE FROM sensor_commissioning_records WHERE id = 'sc62'`), /cannot be deleted/);

console.log('22. Pilot deployments and engineering commissioning reviews (Phase 6)');
const pil = (id, cols = {}) => row('pilot_deployments', { id, company_id: C, code: `P-${id.toUpperCase()}`, name: 'TEST pilot', kind: 'PILOT', data_classification: 'ACTUAL', facility_id: 'f1', asset_ids: '{a52}', created_by: 'mgr-1', updated_at: '2027-01-12T00:00:00Z', ...cols });
await expectReject('a demonstration never claims actual data', () => pil('pl60', { kind: 'DEMONSTRATION' }), /pilot_demo_not_actual/);
await expectReject('a pilot code is an identifier', () => pil('pl60', { code: 'not a code' }), /pilot_code/);
await expectOk('a pilot deployment', () => pil('pl61'));
await expectOk('a demonstration deployment with simulated data', () => pil('pl62', { kind: 'DEMONSTRATION', data_classification: 'SIMULATED' }));
await expectReject('the data classification is fixed', () => q(`UPDATE pilot_deployments SET data_classification = 'SIMULATED' WHERE id = 'pl61'`), /fixed/);
await expectOk('scope changes while planning', () => q(`UPDATE pilot_deployments SET asset_ids = '{a52,a53}' WHERE id = 'pl61'`));
await expectOk('the pilot is activated', () => q(`UPDATE pilot_deployments SET status = 'ACTIVE' WHERE id = 'pl61'`));
await expectReject('scope is fixed once active', () => q(`UPDATE pilot_deployments SET asset_ids = '{a52}' WHERE id = 'pl61'`), /scope is fixed/);
await expectOk('the pilot is closed', () => q(`UPDATE pilot_deployments SET status = 'CLOSED' WHERE id = 'pl61'`));
await expectReject('a closed pilot does not change', () => q(`UPDATE pilot_deployments SET name = 'TEST renamed' WHERE id = 'pl61'`), /is closed/);
await expectReject('a pilot is never deleted', () => q(`DELETE FROM pilot_deployments WHERE id = 'pl62'`), /cannot be deleted/);
await expectOk('a pilot event', () => row('pilot_events', { id: 'pe60', company_id: C, pilot_id: 'pl62', kind: 'CREATED', actor_id: 'mgr-1', actor_roles: '{FACILITY_MANAGER}' }));
await expectReject('pilot events are append-only', () => q(`UPDATE pilot_events SET reason = 'x' WHERE id = 'pe60'`), /append-only|not allowed/i);
const pcr = (id, cols = {}) => row('pilot_commissioning_reviews', { id, company_id: C, pilot_id: 'pl62', checklist: '{"items":[]}', checklist_sha256: SHA, blocking_gaps: 0, warnings: 1, prepared_by: 'eng-a', ...cols });
await expectOk('a checklist without blocking gaps', () => pcr('pr60'));
await expectOk('a checklist with a blocking gap', () => pcr('pr61', { blocking_gaps: 2 }));
await expectReject('the preparer cannot approve it (four eyes)', () => q(`UPDATE pilot_commissioning_reviews SET decision = 'APPROVED', decided_by = 'eng-a', decided_role = 'HVAC_ENGINEER', decided_at = now(), decision_comment = 'TEST: configuration reviewed' WHERE id = 'pr60'`), /pilot_review_four_eyes/);
await expectReject('only an HVAC engineer approves it', () => q(`UPDATE pilot_commissioning_reviews SET decision = 'APPROVED', decided_by = 'mgr-1', decided_role = 'FACILITY_MANAGER', decided_at = now(), decision_comment = 'TEST: configuration reviewed' WHERE id = 'pr60'`), /pilot_review_approver_engineer/);
await expectReject('a blocking gap is never approved', () => q(`UPDATE pilot_commissioning_reviews SET decision = 'APPROVED', decided_by = 'eng-b', decided_role = 'HVAC_ENGINEER', decided_at = now(), decision_comment = 'TEST: configuration reviewed' WHERE id = 'pr61'`), /pilot_review_no_blocking/);
await expectReject('a decision gives its reason', () => q(`UPDATE pilot_commissioning_reviews SET decision = 'APPROVED', decided_by = 'eng-b', decided_role = 'HVAC_ENGINEER', decided_at = now() WHERE id = 'pr60'`), /pilot_review_reason/);
await expectReject('the checklist cannot be edited', () => q(`UPDATE pilot_commissioning_reviews SET blocking_gaps = 0 WHERE id = 'pr61'`), /immutable/);
await expectOk('a second engineer approves it', () => q(`UPDATE pilot_commissioning_reviews SET decision = 'APPROVED', decided_by = 'eng-b', decided_role = 'HVAC_ENGINEER', decided_at = now(), decision_comment = 'TEST: configuration reviewed' WHERE id = 'pr60'`));
await expectReject('the decision is final', () => q(`UPDATE pilot_commissioning_reviews SET decision_comment = 'TEST: changed later' WHERE id = 'pr60'`), /decision is final/);

console.log('23. KPI snapshots, validation runs and defects (Phase 6)');
await expectReject('a KPI window ends after it starts', () => row('pilot_kpi_snapshots', { id: 'ks60', company_id: C, pilot_id: 'pl62', window_from: '2027-01-02T00:00:00Z', window_to: '2027-01-01T00:00:00Z', data_classification: 'SIMULATED', kpis: '[]', sha256: SHA, computed_by: 'eng-a' }), /kpi_snapshot_window/);
await expectOk('a KPI snapshot', () => row('pilot_kpi_snapshots', { id: 'ks61', company_id: C, pilot_id: 'pl62', window_from: '2027-01-01T00:00:00Z', window_to: '2027-01-02T00:00:00Z', data_classification: 'SIMULATED', kpis: '[]', sha256: SHA, computed_by: 'eng-a' }));
await expectReject('KPI snapshots are append-only', () => q(`UPDATE pilot_kpi_snapshots SET kpis = '[{}]' WHERE id = 'ks61'`), /append-only|not allowed/i);
const vr = (id, cols = {}) => row('validation_runs', { id, company_id: C, suite: 'scenarios', scenario_key: 's12', title: 'TEST', data_classification: 'SIMULATED', status: 'PASSED', passed: 3, failed: 0, checks: '[]', started_at: '2027-01-12T00:00:00Z', finished_at: '2027-01-12T00:01:00Z', recorded_by: 'eng-a', ...cols });
await expectReject('PASSED means no failed check', () => vr('vr60', { failed: 1 }), /validation_passed_means_passed/);
await expectReject('PASSED means at least one check', () => vr('vr60', { passed: 0 }), /validation_passed_means_passed/);
await expectOk('a passed validation run', () => vr('vr61'));
await expectOk('a failed validation run', () => vr('vr62', { status: 'FAILED', failed: 2 }));
await expectReject('validation runs are append-only', () => q(`UPDATE validation_runs SET status = 'PASSED', failed = 0 WHERE id = 'vr62'`), /append-only|not allowed/i);
const dfx = (id, number, cols = {}) => row('defects', { id, company_id: C, number, title: 'TEST defect title', description: 'TEST', severity: 'HIGH', category: 'OUTCOME_CLASSIFICATION', reported_by: 'eng-a', updated_at: '2027-01-12T00:00:00Z', ...cols });
await expectReject('a defect has a known severity', () => dfx('df60', 1, { severity: 'URGENT' }), /defect_severity/);
await expectOk('a defect', () => dfx('df61', 1));
await expectReject('defect numbers are unique per tenant', () => dfx('df62', 1), /unique|duplicate/i);
await expectReject('resolved needs a resolution', () => q(`UPDATE defects SET status = 'RESOLVED' WHERE id = 'df61'`), /defect_resolution/);
await expectOk('resolved with a resolution', () => q(`UPDATE defects SET status = 'RESOLVED', resolution = 'TEST: fixed the comparison' WHERE id = 'df61'`));
await expectReject('verified needs a retest run', () => q(`UPDATE defects SET status = 'VERIFIED' WHERE id = 'df61'`), /defect_verified_retest/);
await expectReject('verified needs a PASSED retest run', () => q(`UPDATE defects SET status = 'VERIFIED', retest_run_id = 'vr62' WHERE id = 'df61'`), /passed validation run/);
await expectOk('verified by a passed retest run', () => q(`UPDATE defects SET status = 'VERIFIED', retest_run_id = 'vr61' WHERE id = 'df61'`));
await expectReject('a defect number is fixed', () => q(`UPDATE defects SET number = 9 WHERE id = 'df61'`), /identity is fixed/);
await expectReject('a defect is never deleted', () => q(`DELETE FROM defects WHERE id = 'df61'`), /cannot be deleted/);
await expectOk('a defect event', () => row('defect_events', { id: 'de60', company_id: C, defect_id: 'df61', to_status: 'OPEN', actor_id: 'eng-a' }));
await expectReject('defect events are append-only', () => q(`DELETE FROM defect_events WHERE id = 'de60'`), /append-only|not allowed/i);

console.log('24. Organizations: 3 facilities per organization, 6 equipment per facility (ADR-101)');
const fac24 = (id, org, company = C) => q(`INSERT INTO facilities (id, company_id, organization_id, code, name, timezone, updated_at) VALUES ('${id}', '${company}', '${org}', '${id.toUpperCase()}', '${id}', 'UTC', now())`);
await expectOk('an organization', () => q(`INSERT INTO organizations (id, company_id, code, name, sector, updated_at) VALUES ('o24', '${C}', 'O24', 'Test hospital group', 'Healthcare', now())`));
await expectReject('organization codes are unique per tenant', () => q(`INSERT INTO organizations (id, company_id, code, name, updated_at) VALUES ('o24b', '${C}', 'O24', 'dup', now())`), /unique|duplicate/i);
await expectReject('a facility needs an organization', () => q(`INSERT INTO facilities (id, company_id, code, name, timezone, updated_at) VALUES ('f240', '${C}', 'F240', 'x', 'UTC', now())`), /null value|not-null/i);
await expectOk('three facilities in one organization', async () => { await fac24('f241', 'o24'); await fac24('f242', 'o24'); await fac24('f243', 'o24'); });
await expectReject('a fourth facility is refused', () => fac24('f244', 'o24'), /maximum of 3 facilities/);
await expectReject('a facility cannot be moved into a full organization', () => q(`UPDATE facilities SET organization_id = 'o24' WHERE id = 'f1'`), /maximum of 3 facilities/);
await expectOk('another organization of the same tenant', () => q(`INSERT INTO organizations (id, company_id, code, name, updated_at) VALUES ('o25', '${C}', 'O25', 'Test retailer', now())`));
await expectOk('a facility moves to an organization with room', () => q(`UPDATE facilities SET organization_id = 'o25' WHERE id = 'f243'`));
await expectOk('which frees a place in the first one', () => fac24('f244', 'o24'));
await expectOk('an organization of another tenant', () => q(`INSERT INTO organizations (id, company_id, code, name, updated_at) VALUES ('o26', 'company-other', 'O26', 'Other tenant', now())`));
await expectReject('a facility cannot join another tenant\'s organization', () => fac24('f260', 'o26'), /different tenants/);
const asset24 = (id, facility, status = 'ACTIVE') => q(`INSERT INTO assets (id, company_id, fsm_equipment_id, facility_id, equipment_type_id, template_version_id, asset_tag, name, configuration, status, updated_at)
  VALUES ('${id}', '${C}', 'crm-${id}', '${facility}', 'et1', 'tv1', '${id.toUpperCase()}', '${id}', '{}', '${status}', now())`);
await expectOk('six equipment units in one facility', async () => { for (let i = 1; i <= 6; i++) await asset24(`a24${i}`, 'f241'); });
await expectReject('a seventh unit is refused', () => asset24('a247', 'f241'), /maximum of 6 equipment/);
await expectReject('a unit cannot be moved into a full facility', () => q(`UPDATE assets SET facility_id = 'f241' WHERE id = 'a1'`), /maximum of 6 equipment/);
await expectOk('a decommissioned unit may still be recorded', () => asset24('a247', 'f241', 'DECOMMISSIONED'));
await expectReject('but cannot come back while the facility is full', () => q(`UPDATE assets SET status = 'ACTIVE' WHERE id = 'a247'`), /maximum of 6 equipment/);
await expectOk('decommissioning a unit frees a place', () => q(`UPDATE assets SET status = 'DECOMMISSIONED' WHERE id = 'a241'`));
await expectOk('for another unit', () => q(`UPDATE assets SET status = 'ACTIVE' WHERE id = 'a247'`));

await db.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
