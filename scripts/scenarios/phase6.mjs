// Phase 6 harness additions (docs/maintenance-assurance/phase-6/test-scenarios-and-test-results.md):
// outcome verification on issued records (Phase 5 engine A), commissioning, pilots, validation runs
// and defects. LOCAL stack only, like lib.mjs and phase4.mjs. Everything these helpers create is
// local test data: engineering values come from the labelled fixtures, and pilot records are
// classified SIMULATED.
import { AS, completeForm, inspection, msg, ok, poll, prepareRecord } from './lib.mjs';

export const OA = `${AS}/outcome-assurance`;
export const TEL = '/api/telemetry/v1';
export const PROC = 'AHU.PROC.FILTER_INSPECT_REPLACE';
export const REQ = 'AHU.REQ.FILTER_INSPECT_REPLACE';
const r_ = (r) => `${r.status} ${msg(r)}`;

/** Inspection answers for the AHU filter procedure; scenarios override the readings they test. */
export const BASE_ANSWERS = {
  'pre.ff_dp': 280, 'pre.pf_dp': 170, 'pre.sensor_crosscheck': 'AGREES',
  'insp.prefilter': 'LOADED', 'insp.final_filter': 'LOADED', 'insp.seals': 'INTACT',
  'exec.decision': 'BOTH', 'exec.batch': 'Phase 6 scenario filter batch (test)',
  'post.ff_dp': 120, 'post.pf_dp': 80,
};

/**
 * An AHU filter record taken to "work done and verified": a new AHU (time-based trigger, as in
 * scenario 1), the procedure values approved by two engineers, the record issued from the
 * approved recommendation, the form completed by the technician with `answers`, submitted, and
 * the work itself verified by the supervisor. What the maintenance ACHIEVED is decided later by
 * the outcome engine; nothing here sets it.
 */
export async function verifiedFilterRecord(actors, source, { tagPrefix, name, answers = {}, criticality = 'MEDIUM', verify = true }) {
  const { S, T } = actors;
  const prep = await prepareRecord(actors, source, {
    equipmentType: 'AHU', tagPrefix, name, configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' }, criticality,
    procedureKey: PROC, requirementKey: REQ, ruleKey: 'AHU.FILTER_INSPECTION_DUE', trigger: 'EVALUATE',
    settings: ['maintenance.filter_inspection.interval_days', 'assessment.filter_dp.min_fan_frequency'],
  });
  const recordId = prep.record.id;
  const insp = inspection(T, recordId);
  let r = await insp.start();
  if (r.status !== 201) throw new Error(`start inspection: ${r_(r)}`);
  const log = await completeForm(insp, { ...BASE_ANSWERS, ...answers }, { skip: ['prep.asset_label'], tag: prep.tag });
  const failed = log.filter(([, s]) => typeof s === 'number' && s >= 300);
  r = await insp.submit();
  if (!ok(r)) throw new Error(`submit: ${r_(r)} ${failed.map((x) => x.join(' ')).join(' | ').slice(0, 300)}`);
  let verification = null;
  if (verify) {
    verification = await S('POST', `${AS}/records/${recordId}/verification/review`, { decision: 'VERIFY', note: 'Phase 6 scenario: the work was done as the procedure says' });
    if (!ok(verification)) throw new Error(`verify: ${r_(verification)}`);
  }
  return { ...prep, recordId, insp, log, verification };
}

/** The outcome view of a record (stage, assessment, review state, decisions, exceptions). */
export const outcomeView = async (client, recordId) => (await client('GET', `${OA}/records/${recordId}`)).body;

/**
 * Waits until the outcome engine has concluded (the post-maintenance observation window of the
 * procedure has closed and the verification scheduler has re-assessed): the classification is no
 * longer PENDING_VERIFICATION. Needs VERIFICATION_WINDOW_CHECK_SECONDS short on the stack.
 */
export async function concludedOutcome(client, recordId, { seconds = 150 } = {}) {
  return poll(async () => {
    const v = await outcomeView(client, recordId);
    return v?.assessment?.classification && v.assessment.classification !== 'PENDING_VERIFICATION' ? v : null;
  }, { seconds, every: 3000 });
}

export const criteriaOf = (view) => Object.fromEntries((view?.assessment?.detail?.criteria ?? []).map((c) => [c.criterionKey, c.result]));
export const decide = (client, recordId, body) => client('POST', `${OA}/records/${recordId}/decisions`, body);
export const finalize = (client, recordId) => client('POST', `${OA}/records/${recordId}/finalize`);

/** Outbox events of a type about a subject (database read). */
export async function eventsAbout(db, type, field, value) {
  return db.rows(`SELECT payload FROM outbox_events WHERE event_type = $1 AND payload->'data'->>'${field}' = $2 ORDER BY created_at`, type, value);
}

// ------------------------------------------------------------------ commissioning (Phase 6 M1)

/**
 * A field device with the accuracy its datasheet states and a calibration, attached to a data
 * point, then the point commissioned against a reference reading taken now. The accuracy and the
 * instrument uncertainty are test fixtures (labelled), not values for any real instrument.
 */
export async function commissionPoint({ S, T }, { dataPointId, gatewayId, label, unit, reference, accuracy = { value: 2, basis: 'PERCENT_OF_SPAN' }, location = 'Scenario test location (local test data)', measurementType = 'scenario test measurement', range = null, kind = 'TRANSMITTER' }) {
  const dev = await S('POST', `${TEL}/devices`, {
    gatewayId, kind, protocol: 'MODBUS_TCP', address: `scn/${label}`, manufacturer: 'Scenario test (not a real product)', model: 'TEST', serialNumber: `SCN-${label}`,
    accuracy: { ...accuracy, source: 'SCENARIO TEST VALUE: local test data, not a datasheet' }, datasheetRef: 'SCENARIO.TEST.SOURCE',
  });
  if (!ok(dev)) throw new Error(`device ${label}: ${r_(dev)}`);
  const det = await S('POST', `${TEL}/data-points/${dataPointId}/details`, { deviceId: dev.body.id, installationLocation: location, measurementType, ...(range ? { measurementRangeMin: range[0], measurementRangeMax: range[1] } : {}) });
  if (!ok(det)) throw new Error(`data point details ${label}: ${r_(det)}`);
  const now = Date.now();
  const cal = await T('POST', `${TEL}/calibrations`, {
    dataPointId, calibratedAt: new Date(now - 86_400_000).toISOString(), dueAt: new Date(now + 180 * 86_400_000).toISOString(),
    method: 'Scenario test calibration (local test data)', result: 'PASS', certificateEvidenceId: 'SCENARIO-TEST-CERT',
  });
  if (!ok(cal)) throw new Error(`calibration ${label}: ${r_(cal)}`);
  const body = {
    windowSeconds: 30,
    evidence: [{ kind: 'PHOTO', ref: `scenario://commissioning/${label}` }],
    notes: 'Phase 6 scenario commissioning (local test data)',
    ...(reference ? { reference: { value: reference.value, unit: reference.unit ?? unit, measuredAt: new Date().toISOString(), instrument: { kind: 'Scenario reference instrument (test)', serialNumber: 'SCN-REF-1', calibrationValidUntil: new Date(now + 90 * 86_400_000).toISOString(), uncertainty: reference.uncertainty ?? 1 } } } : {}),
  };
  const rec = await T('POST', `${TEL}/data-points/${dataPointId}/commissioning`, body);
  return { device: dev.body, calibration: cal.body, record: rec };
}

// ------------------------------------------------------------------ validation runs (Phase 6 M5)

/**
 * Records a scenario run through the API (POST /validation-runs), classified SIMULATED: the
 * harness drives test telemetry and test users, never site equipment.
 */
export async function recordRun(client, { scenarioKey, title, report, startedAt, finishedAt, error, pilotId, gitCommit }) {
  return client('POST', `${AS}/validation-runs`, {
    suite: 'scenarios', scenarioKey, title, dataClassification: 'SIMULATED', passed: report.pass, failed: report.fail,
    ...(error ? { error: String(error).slice(0, 2000) } : {}), checks: report.checks.slice(0, 2000),
    environment: { harness: 'scripts/scenarios', gateway: process.env.API_GATEWAY_URL ?? 'http://127.0.0.1:4000', node: process.version },
    ...(gitCommit ? { gitCommit } : {}), ...(pilotId ? { pilotId } : {}), startedAt, finishedAt,
  });
}
