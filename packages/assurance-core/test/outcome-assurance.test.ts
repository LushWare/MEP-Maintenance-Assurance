import type { AcceptanceCriteriaSetDocument, MaintenanceProcedure } from '@tscrm/assurance-contracts';
import {
  approvalState, assessComparability, assessOutcome, assuranceStage, canFinalize, canReopen, checkCriteriaSet, checkOverride, checkReviewPolicy,
  compareTrends, compareValues, convertSpan, convertValue, CriteriaSetVersion, DecisionView, evaluateVerification, MeasurementSnapshot,
  percentChange, renderInspectionForm, resolveSetCriteria, reviewRequirement, selectCriteriaVersions, StepResponse, validateMeasurement, VerificationInput,
} from '../src';
import { ctx, limit, minutesBefore, NOW, procedureFor, series, setting } from './helpers';

/**
 * TEST FIXTURES ONLY. Every number here is arbitrary and exercises a logic path; none is an
 * engineering limit, OEM value or recommendation.
 */

const proc = procedureFor('AHU.PROC.FILTER');
const CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };
const START = minutesBefore(NOW, 120);
const DONE = minutesBefore(NOW, 30);

const AHU_CTX = ctx('AHU', CONFIG,
  [limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }), limit('ahu.prefilter.dp', 'Pa', { warning_high: 120 }), limit('ahu.supply_fan.motor_current', 'A', { expected_min: 10, expected_max: 20 })],
  [setting('verification.filter_dp.min_reduction_percent', 20, '%'), setting('assessment.operating_point.frequency_tolerance', 2, 'Hz'), setting('verification.post_telemetry_window_seconds', 86400, 's')],
);

function completeResponses(p: MaintenanceProcedure): Record<string, StepResponse> {
  const out: Record<string, StepResponse> = {};
  for (const section of renderInspectionForm(p, CONFIG)) for (const s of section.steps) {
    const evidence: StepResponse['evidence'] = {};
    for (const e of s.evidence ?? []) evidence[e.kind] = e.minCount;
    const value = s.options ? (s.options.find((o) => !o.defect || o.defect === 'NONE') ?? s.options[0])!.value : undefined;
    out[s.key] = { completed: true, value, evidence };
  }
  out['exec.decision'] = { ...out['exec.decision']!, value: 'BOTH' };
  return out;
}

const STEPS = new Map(proc.sections.flatMap((s) => s.steps).filter((s) => s.measurement).map((s) => [s.measurement!.measurementKey, s.measurement!]));

type Reading = { value: number; unit?: string; uncertainty?: number } & Partial<MeasurementSnapshot>;
const READINGS: Record<string, Reading> = {
  'pre.fan_freq': { value: 45 }, 'post.fan_freq': { value: 45.5 },
  'pre.ff_dp': { value: 240, uncertainty: 5 }, 'post.ff_dp': { value: 110, uncertainty: 5 },
  'pre.pf_dp': { value: 130, uncertainty: 5 }, 'post.pf_dp': { value: 60, uncertainty: 5 },
  'pre.fan_current': { value: 15 }, 'post.fan_current': { value: 14 },
};

function snapshot(key: string, r: Reading): MeasurementSnapshot {
  const s = STEPS.get(key)!;
  return {
    measurementKey: key, revision: 1, assetId: 'asset-test-1', parameterKey: s.parameterKey ?? null, phase: s.phase as MeasurementSnapshot['phase'],
    unit: s.unit, method: 'TELEMETRY_WINDOW', sampleCount: 10, dataQuality: 'GOOD', operatingState: 'RUNNING',
    measuredAt: s.phase === 'PRE' ? minutesBefore(START, 5) : minutesBefore(DONE, -5), ...r,
  };
}

function run(over: Record<string, Partial<Reading>> = {}, opts: { window?: VerificationInput['telemetryWindow']; extra?: Partial<Parameters<typeof assessOutcome>[0]>; submitted?: boolean } = {}) {
  const readings = Object.fromEntries(Object.entries(READINGS).map(([k, v]) => [k, { ...v, ...over[k] }]));
  const measurements = Object.fromEntries(Object.entries(readings).map(([k, v]) => [k, { value: v.value, unit: v.unit ?? STEPS.get(k)!.unit, uncertainty: v.uncertainty }]));
  const evaluation = evaluateVerification(proc, {
    ctx: AHU_CTX, at: NOW, responses: completeResponses(proc), measurements, findings: [], submitted: opts.submitted ?? true,
    telemetryWindow: opts.window ?? { status: 'COMPLETE', minSamples: 10, samples: { 'ahu.final_filter.dp': series(30, () => 115) } },
  });
  return assessOutcome({
    evaluation, criteria: proc.acceptanceCriteria, measurements: Object.entries(readings).map(([k, v]) => snapshot(k, v)),
    submitted: opts.submitted ?? true, engineeringReview: 'ON_FAILURE_OR_INCONCLUSIVE',
    comparability: { maintenanceStartedAt: START, maintenanceCompletedAt: DONE }, ...opts.extra,
  });
}

// ------------------------------------------------------------------ units and comparison

describe('unit conversion', () => {
  it('converts absolute values and spans', () => {
    expect(convertValue(1, 'kPa', 'Pa')).toEqual({ ok: true, value: 1000, converted: true });
    const f = convertValue(212, '°F', '°C');
    expect(f.ok && Math.abs(f.value - 100) < 1e-9).toBe(true);
    const span = convertSpan(9, '°F', '°C');
    expect(span.ok && Math.abs(span.value - 5) < 1e-9).toBe(true);
  });
  it('refuses incompatible or unknown units', () => {
    expect(convertValue(1, 'Pa', 'A').ok).toBe(false);
    expect(convertValue(1, 'furlong', 'Pa').ok).toBe(false);
  });
});

describe('value comparison', () => {
  it('percentage change is refused for a zero baseline or a baseline within its uncertainty', () => {
    expect(percentChange(0, 5).value).toBeNull();
    expect(percentChange(0, 5).note).toMatch(/zero/);
    expect(percentChange(2, 5, 3).value).toBeNull();
    expect(percentChange(200, 150).value).toBe(-25);
  });
  it('a change within combined uncertainty is UNCHANGED, never an improvement', () => {
    expect(compareValues(112, 110, { unit: 'Pa', direction: 'DECREASE', preUncertainty: 5, postUncertainty: 5 }).verdict).toBe('UNCHANGED');
    expect(compareValues(240, 110, { unit: 'Pa', direction: 'DECREASE', preUncertainty: 5, postUncertainty: 5 }).verdict).toBe('IMPROVED');
    expect(compareValues(110, 240, { unit: 'Pa', direction: 'DECREASE' }).verdict).toBe('WORSENED');
  });
  it('towards a target and into a range', () => {
    expect(compareValues(30, 22, { unit: '°C', direction: 'TOWARDS_TARGET', target: 21 }).verdict).toBe('IMPROVED');
    expect(compareValues(10, 18, { unit: '°C', direction: 'INTO_RANGE', low: 20, high: 24 }).verdict).toBe('IMPROVED');
  });
  it('trend comparison needs three samples on each side', () => {
    const rising = series(10, (i) => 100 + i * 10, { end: START, stepSeconds: 3600 }).map((s) => ({ measuredAt: s.measuredAt, value: s.value as number }));
    const flat = series(10, () => 110, { stepSeconds: 3600 }).map((s) => ({ measuredAt: s.measuredAt, value: s.value as number }));
    expect(compareTrends(rising, flat, 'INCREASE').verdict).toBe('IMPROVED');
    expect(compareTrends(rising.slice(0, 2), flat, 'INCREASE').verdict).toBe('NOT_DETERMINED');
  });
});

// ------------------------------------------------------------------ comparability

describe('measurement comparability', () => {
  const pre = snapshot('pre.ff_dp', READINGS['pre.ff_dp']!);
  const post = snapshot('post.ff_dp', READINGS['post.ff_dp']!);
  const opts = { maintenanceStartedAt: START, maintenanceCompletedAt: DONE };

  it('COMPARABLE for the same parameter, method and operating state, in the right order', () => {
    expect(assessComparability(pre, post, opts).status).toBe('COMPARABLE');
  });
  it('normalizes units before comparing', () => {
    const c = assessComparability(pre, { ...post, value: 0.11, unit: 'kPa' }, opts);
    expect(c.status).toBe('COMPARABLE');
    expect(c.normalized!.unit).toBe('kPa');
    expect(c.normalized!.pre).toBeCloseTo(0.24);
  });
  it('INSUFFICIENT_DATA without a pre-maintenance reading', () => {
    expect(assessComparability(undefined, post, opts).status).toBe('INSUFFICIENT_DATA');
  });
  it('NOT_COMPARABLE for different parameters or equipment, or incompatible units', () => {
    expect(assessComparability(pre, { ...post, parameterKey: 'ahu.prefilter.dp' }, opts).status).toBe('NOT_COMPARABLE');
    expect(assessComparability(pre, { ...post, assetId: 'other' }, opts).status).toBe('NOT_COMPARABLE');
    expect(assessComparability(pre, { ...post, unit: 'A' }, opts).status).toBe('NOT_COMPARABLE');
  });
  it('NOT_COMPARABLE when one reading was taken running and the other stopped', () => {
    expect(assessComparability(pre, { ...post, operatingState: 'STOPPED' }, opts).status).toBe('NOT_COMPARABLE');
  });
  it('COMPARABLE_WITH_LIMITATIONS for a different method (IoT vs manual)', () => {
    const c = assessComparability(pre, { ...post, method: 'MANUAL_INSTRUMENT', calibration: { status: 'VALID' } }, opts);
    expect(c.status).toBe('COMPARABLE_WITH_LIMITATIONS');
    expect(c.reasons.join(' ')).toMatch(/method/i);
  });
  it('REQUIRES_ENGINEERING_REVIEW for an expired calibration', () => {
    expect(assessComparability(pre, { ...post, method: 'MANUAL_INSTRUMENT', calibration: { status: 'EXPIRED' } }, opts).status).toBe('REQUIRES_ENGINEERING_REVIEW');
  });
  it('a "pre" reading taken after maintenance started is not a baseline', () => {
    expect(assessComparability({ ...pre, measuredAt: minutesBefore(DONE, 10) }, post, opts).status).not.toMatch(/^COMPARABLE/);
  });
  it('validates single readings: BAD quality and telemetry without samples fail', () => {
    expect(validateMeasurement({ ...post, dataQuality: 'BAD' }).some((c) => c.result === 'FAIL')).toBe(true);
    expect(validateMeasurement({ ...post, sampleCount: 0 }).some((c) => c.result === 'FAIL')).toBe(true);
    expect(validateMeasurement(post).every((c) => c.result === 'OK')).toBe(true);
  });
});

// ------------------------------------------------------------------ outcome classification

describe('outcome classification (deterministic, explainable)', () => {
  it('SUCCESSFUL: all mandatory criteria met on valid, comparable measurements', () => {
    const a = run();
    expect(a.classification).toBe('SUCCESSFUL');
    expect(a.outcome).toBe('SUCCESSFUL');
    expect(a.exceptions).toEqual([]);
    expect(a.measurements.used.map((m) => m.measurementKey)).toEqual(expect.arrayContaining(['pre.ff_dp', 'post.ff_dp']));
    const ff = a.criteria.find((c) => c.criterionKey === 'ff_dp_below_warning')!;
    expect(ff.preKey).toBe('pre.ff_dp');
    expect(ff.comparison!.verdict).toBe('IMPROVED');
  });

  it('PARTIALLY_SUCCESSFUL: a mandatory limit missed but the approved improvement achieved', () => {
    const a = run({ 'pre.ff_dp': { value: 330 }, 'post.ff_dp': { value: 215 } });
    expect(a.classification).toBe('PARTIALLY_SUCCESSFUL');
    expect(a.criteria.find((c) => c.criterionKey === 'ff_dp_below_warning')!.improvement).toBe('IMPROVED');
    expect(a.exceptions.some((x) => x.category === 'FAILED_ACCEPTANCE_CRITERION')).toBe(true);
    expect(a.engineeringReviewRequired).toBe(true);
  });

  it('UNSUCCESSFUL: the limit missed and the improvement below the approved minimum', () => {
    const a = run({ 'pre.ff_dp': { value: 240 }, 'post.ff_dp': { value: 215 } });
    expect(a.classification).toBe('UNSUCCESSFUL');
    expect(a.explanation).toMatch(/did not measurably improve/);
  });

  it('PARTIALLY_SUCCESSFUL: mandatory met, an optional criterion failed', () => {
    expect(run({ 'post.fan_current': { value: 22 } }).classification).toBe('PARTIALLY_SUCCESSFUL');
  });

  it('INCONCLUSIVE: a mandatory reading of BAD quality is rejected, not used', () => {
    const a = run({ 'post.ff_dp': { dataQuality: 'BAD' } });
    expect(a.classification).toBe('INCONCLUSIVE');
    expect(a.measurements.rejected.map((r) => r.measurementKey)).toContain('post.ff_dp');
    expect(a.exceptions.some((x) => x.category === 'INVALID_MEASUREMENT' && x.blocking)).toBe(true);
  });

  it('INCONCLUSIVE: pre and post at incompatible operating states', () => {
    const a = run({ 'post.ff_dp': { operatingState: 'STOPPED' } });
    expect(a.classification).toBe('INCONCLUSIVE');
    expect(a.criteria.find((c) => c.criterionKey === 'ff_dp_reduced')!.result).toBe('NOT_EVALUABLE');
  });

  it('INCONCLUSIVE: an open sensor fault on a parameter the result rests on', () => {
    const a = run({}, { extra: { sensorFaults: [{ parameterKeys: ['ahu.final_filter.dp'], detail: 'final filter DP sensor disconnected' }] } });
    expect(a.classification).toBe('INCONCLUSIVE');
    expect(a.exceptions.find((x) => x.category === 'SENSOR_FAULT')!.blocking).toBe(true);
  });

  it('a sensor fault on an unrelated parameter does not block', () => {
    expect(run({}, { extra: { sensorFaults: [{ parameterKeys: ['ahu.supply_air.temperature'], detail: 'unrelated' }] } }).classification).toBe('SUCCESSFUL');
  });

  it('PENDING_VERIFICATION until submitted and while the observation window is open', () => {
    expect(run({}, { submitted: false }).classification).toBe('PENDING_VERIFICATION');
    const a = run({}, { window: { status: 'PENDING', samples: {} } });
    expect(a.classification).toBe('PENDING_VERIFICATION');
    expect(a.outcome).toBe('PENDING_MEASUREMENT');
  });

  it('superseded revisions are kept and listed as not used', () => {
    const a = run({}, { extra: { superseded: [snapshot('post.ff_dp', { value: 300, revision: 0 } as Reading)] } });
    expect(a.measurements.rejected.some((r) => /superseded/.test(r.reason))).toBe(true);
  });

  it('is deterministic: the same input gives the same assessment', () => {
    expect(JSON.stringify(run({ 'post.ff_dp': { value: 215 } }))).toBe(JSON.stringify(run({ 'post.ff_dp': { value: 215 } })));
  });
});

// ------------------------------------------------------------------ acceptance criteria sets

const SET: AcceptanceCriteriaSetDocument = {
  schema: 'hvactor.assurance.acceptance-criteria/v1',
  setKey: 'AHU.ACC.FILTER_DP',
  title: 'Filter DP after replacement',
  applicability: { equipmentTypes: ['AHU'], procedureKeys: [proc.procedureKey] },
  criteria: [
    { criterionKey: 'ff_dp_limit', label: 'Final filter DP within warning', mandatory: true, kind: 'WITHIN_LIMIT', measurement: { parameterKey: 'ahu.final_filter.dp', phase: 'POST' }, limit: { parameterKey: 'ahu.final_filter.dp', level: 'warning_high', op: 'lte' } },
    { criterionKey: 'ff_dp_followup', label: 'Final filter DP at follow-up', mandatory: false, kind: 'WITHIN_LIMIT', measurement: { parameterKey: 'ahu.final_filter.dp', phase: 'FOLLOW_UP' }, limit: { parameterKey: 'ahu.final_filter.dp', level: 'warning_high', op: 'lte' } },
    { criterionKey: 'no_step', label: 'Airflow', mandatory: true, kind: 'WITHIN_LIMIT', measurement: { parameterKey: 'ahu.supply.airflow', phase: 'POST' }, limit: { parameterKey: 'ahu.supply.airflow', level: 'expected_min', op: 'gte' } },
  ],
  sourceReferenceKeys: ['TEST.FIXTURE'],
} as unknown as AcceptanceCriteriaSetDocument;

const version = (v: number, status: string, extra: Partial<CriteriaSetVersion> = {}): CriteriaSetVersion => ({ id: `v${v}`, setKey: SET.setKey, version: v, status, effectiveFrom: null, effectiveTo: null, document: SET, ...extra });

describe('acceptance criteria sets', () => {
  it('semantic checks catch mismatched selectors and pre-phase absolute criteria', () => {
    expect(checkCriteriaSet(SET)).toEqual([]);
    const bad = { ...SET, criteria: [{ ...SET.criteria[0]!, measurement: { parameterKey: 'ahu.prefilter.dp', phase: 'PRE' } }, SET.criteria[0]!] } as AcceptanceCriteriaSetDocument;
    const errors = checkCriteriaSet(bad);
    expect(errors.some((e) => /duplicate/.test(e))).toBe(true);
    expect(errors.some((e) => /limit is for/.test(e))).toBe(true);
    expect(errors.some((e) => /POST or FOLLOW_UP/.test(e))).toBe(true);
  });

  it('pins the newest APPROVED version effective at issue; drafts and future versions never', () => {
    const t = { equipmentType: 'AHU', procedureKey: proc.procedureKey };
    expect(selectCriteriaVersions([version(1, 'APPROVED'), version(2, 'APPROVED'), version(3, 'DRAFT')], t, NOW).pinned.map((v) => v.version)).toEqual([2]);
    expect(selectCriteriaVersions([version(1, 'APPROVED'), version(2, 'APPROVED', { effectiveFrom: '2099-01-01T00:00:00Z' })], t, NOW).pinned.map((v) => v.version)).toEqual([1]);
    expect(selectCriteriaVersions([version(1, 'DRAFT')], t, NOW).pinned).toEqual([]);
    expect(selectCriteriaVersions([version(1, 'APPROVED')], { equipmentType: 'CHW_PUMP', procedureKey: 'X' }, NOW).pinned).toEqual([]);
  });

  it('resolves selectors to step measurement keys and reports, never guesses, the rest', () => {
    const r = resolveSetCriteria(version(1, 'APPROVED'), proc, CONFIG);
    expect(r.criteria.find((c) => c.criterionKey === 'AHU.ACC.FILTER_DP/ff_dp_limit')!.measurementKey).toBe('post.ff_dp');
    expect(r.criteria.find((c) => c.criterionKey === 'AHU.ACC.FILTER_DP/ff_dp_followup')!.measurementKey).toBe('followup.post.ff_dp');
    expect(r.unresolved).toEqual([expect.objectContaining({ criterionKey: 'AHU.ACC.FILTER_DP/no_step', result: 'NOT_EVALUABLE', mandatory: true })]);
  });

  it('a follow-up criterion waits for its observation (PENDING_VERIFICATION, then judged)', () => {
    const v = version(1, 'APPROVED', { document: { ...SET, criteria: [SET.criteria[1]!] } as AcceptanceCriteriaSetDocument });
    const r = resolveSetCriteria(v, proc, CONFIG);
    const merged = { ...proc, acceptanceCriteria: [...proc.acceptanceCriteria, ...r.criteria.map((c) => ({ ...c, significance: 'PRIMARY' as const }))] };
    const evalWith = (extra: Record<string, { value: number; unit: string }>) => evaluateVerification(merged, {
      ctx: AHU_CTX, at: NOW, responses: completeResponses(proc), findings: [], submitted: true,
      measurements: { ...Object.fromEntries(Object.entries(READINGS).map(([k, v2]) => [k, { value: v2.value, unit: STEPS.get(k)!.unit, uncertainty: v2.uncertainty }])), ...extra },
      telemetryWindow: { status: 'COMPLETE', minSamples: 10, samples: { 'ahu.final_filter.dp': series(30, () => 115) } },
    });
    const snaps = Object.entries(READINGS).map(([k, v2]) => snapshot(k, v2));
    const before = assessOutcome({ evaluation: evalWith({}), criteria: merged.acceptanceCriteria, measurements: snaps, submitted: true, engineeringReview: 'NEVER' });
    expect(before.classification).toBe('PENDING_VERIFICATION');
    const fu = { ...snapshot('post.ff_dp', { value: 150 } as Reading), measurementKey: 'followup.post.ff_dp', phase: 'FOLLOW_UP' as const };
    const after = assessOutcome({ evaluation: evalWith({ 'followup.post.ff_dp': { value: 150, unit: 'Pa' } }), criteria: merged.acceptanceCriteria, measurements: [...snaps, fu], submitted: true, engineeringReview: 'NEVER' });
    expect(after.classification).toBe('SUCCESSFUL');
  });

  it('an unresolved mandatory set criterion makes the outcome INCONCLUSIVE', () => {
    const r = resolveSetCriteria(version(1, 'APPROVED'), proc, CONFIG);
    const a = run({}, { extra: { unresolved: r.unresolved } });
    expect(a.classification).toBe('INCONCLUSIVE');
    expect(a.notEvaluated).toContain('AHU.ACC.FILTER_DP/no_step');
  });
});

// ------------------------------------------------------------------ review, override, finalization

const dec = (kind: DecisionView['kind'], by: string, roles: string[], at: number, extra: Partial<DecisionView> = {}): DecisionView => ({ kind, decidedBy: by, roles, assessmentId: 'as-1', createdAt: new Date(Date.parse(NOW) + at * 1000).toISOString(), ...extra });

describe('review requirement and approvals', () => {
  it('policy documents are checked', () => {
    expect(checkReviewPolicy({ default: 'SUPERVISOR', byCriticality: { CRITICAL: 'DUAL' } })).toEqual([]);
    expect(checkReviewPolicy({ default: 'AUTO' })).not.toEqual([]);
    expect(checkReviewPolicy({ byCriticality: { EXTREME: 'DUAL' } })).not.toEqual([]);
  });

  it('defaults to a supervisor, and an engineer for anything but SUCCESSFUL', () => {
    expect(reviewRequirement(null, { criticality: null, classification: 'SUCCESSFUL' }).requirement).toBe('SUPERVISOR');
    expect(reviewRequirement(null, { criticality: null, classification: 'PARTIALLY_SUCCESSFUL' }).requirement).toBe('ENGINEER');
  });

  it('dual review for critical equipment; never automatic for HIGH or CRITICAL', () => {
    const p = { default: 'SUPERVISOR' as const, byCriticality: { CRITICAL: 'DUAL' as const }, autoFinalizeSuccessful: true };
    expect(reviewRequirement(p, { criticality: 'CRITICAL', classification: 'SUCCESSFUL' }).requirement).toBe('DUAL');
    expect(reviewRequirement(p, { criticality: 'HIGH', classification: 'SUCCESSFUL' }).requirement).toBe('SUPERVISOR');
    expect(reviewRequirement(p, { criticality: 'LOW', classification: 'SUCCESSFUL' }).requirement).toBe('AUTO');
    expect(reviewRequirement(p, { criticality: 'LOW', classification: 'UNSUCCESSFUL' }).requirement).toBe('ENGINEER');
  });

  it('performers never count; dual needs an engineer and a second person', () => {
    const ctx2 = { assessmentId: 'as-1', performers: ['tech'] };
    expect(approvalState('SUPERVISOR', [dec('APPROVE', 'tech', ['MAINTENANCE_SUPERVISOR'], 1)], ctx2).satisfied).toBe(false);
    expect(approvalState('SUPERVISOR', [dec('APPROVE', 'sup', ['MAINTENANCE_SUPERVISOR'], 1)], ctx2).satisfied).toBe(true);
    expect(approvalState('ENGINEER', [dec('APPROVE', 'sup', ['MAINTENANCE_SUPERVISOR'], 1)], ctx2).satisfied).toBe(false);
    const one = approvalState('DUAL', [dec('APPROVE', 'eng', ['HVAC_ENGINEER'], 1)], ctx2);
    expect(one.satisfied).toBe(false);
    expect(approvalState('DUAL', [dec('APPROVE', 'eng', ['HVAC_ENGINEER'], 1), dec('APPROVE', 'sup', ['MAINTENANCE_SUPERVISOR'], 2)], ctx2).satisfied).toBe(true);
    expect(approvalState('DUAL', [dec('APPROVE', 'eng', ['HVAC_ENGINEER'], 1), dec('APPROVE', 'eng', ['HVAC_ENGINEER'], 2)], ctx2).satisfied).toBe(false);
  });

  it('approvals of an earlier assessment do not carry over; a rejection resets', () => {
    const ctx2 = { assessmentId: 'as-2', performers: [] };
    expect(approvalState('SUPERVISOR', [dec('APPROVE', 'sup', ['MAINTENANCE_SUPERVISOR'], 1)], ctx2).satisfied).toBe(false);
    const rej = approvalState('SUPERVISOR', [dec('APPROVE', 'sup', ['MAINTENANCE_SUPERVISOR'], 1), dec('REJECT', 'eng', ['HVAC_ENGINEER'], 2)], { assessmentId: 'as-1', performers: [] });
    expect(rej.satisfied).toBe(false);
    expect(rej.rejectedBy).toBe('eng');
  });

  it('an override needs a second person (four eyes)', () => {
    const c = { assessmentId: 'as-1', performers: [] };
    const ov = dec('OVERRIDE', 'eng', ['HVAC_ENGINEER'], 1, { finalOutcome: 'SUCCESSFUL' });
    expect(approvalState('ENGINEER', [ov], c).satisfied).toBe(false);
    const both = approvalState('ENGINEER', [ov, dec('APPROVE', 'sup', ['MAINTENANCE_SUPERVISOR'], 2)], c);
    expect(both.satisfied).toBe(true);
    expect(both.override).toEqual({ by: 'eng', to: 'SUCCESSFUL' });
  });

  it('override rules: engineer only, not a performer, differs, justified', () => {
    const base = { performers: ['tech'], automated: 'INCONCLUSIVE' as const, to: 'SUCCESSFUL', reason: 'Sensor replaced and confirmed by manual reading', explanation: 'Manual manometer reading on site confirms the reduction', sealed: false };
    expect(checkOverride({ userId: 'eng', roles: ['HVAC_ENGINEER'] }, base).allowed).toBe(true);
    expect(checkOverride({ userId: 'sup', roles: ['MAINTENANCE_SUPERVISOR'] }, base).allowed).toBe(false);
    expect(checkOverride({ userId: 'tech', roles: ['HVAC_ENGINEER'] }, base).allowed).toBe(false);
    expect(checkOverride({ userId: 'eng', roles: ['HVAC_ENGINEER'] }, { ...base, to: 'INCONCLUSIVE' }).allowed).toBe(false);
    expect(checkOverride({ userId: 'eng', roles: ['HVAC_ENGINEER'] }, { ...base, reason: 'short' }).allowed).toBe(false);
    expect(checkOverride({ userId: 'eng', roles: ['HVAC_ENGINEER'] }, { ...base, sealed: true }).allowed).toBe(false);
  });
});

describe('finalization and reopening', () => {
  const ok = approvalState('SUPERVISOR', [dec('APPROVE', 'sup', ['MAINTENANCE_SUPERVISOR'], 1)], { assessmentId: 'as-1', performers: [] });
  const none = approvalState('SUPERVISOR', [], { assessmentId: 'as-1', performers: [] });
  const s = { sealed: false, verificationStatus: 'VERIFIED', executionStatus: 'COMPLETED', classification: 'SUCCESSFUL' as const, finalOutcome: null, requirement: 'SUPERVISOR' as const, approval: ok, openRequests: 0 };

  it('needs a verified inspection, a settled outcome and the required approvals', () => {
    expect(canFinalize(s).allowed).toBe(true);
    expect(canFinalize({ ...s, approval: none }).allowed).toBe(false);
    expect(canFinalize({ ...s, verificationStatus: 'PENDING_REVIEW' }).allowed).toBe(false);
    expect(canFinalize({ ...s, classification: 'PENDING_VERIFICATION' as never }).allowed).toBe(false);
    expect(canFinalize({ ...s, openRequests: 1 }).allowed).toBe(false);
    expect(canFinalize({ ...s, requirement: 'AUTO', approval: none }).allowed).toBe(true);
  });
  it('INCONCLUSIVE is never final unless an engineer overrides it', () => {
    expect(canFinalize({ ...s, classification: 'INCONCLUSIVE' as never }).allowed).toBe(false);
    expect(canFinalize({ ...s, classification: 'INCONCLUSIVE' as never, finalOutcome: 'SUCCESSFUL' }).allowed).toBe(true);
  });
  it('reopening applies to final records, once, with a reason', () => {
    const reason = 'Filter DP rose again within a week of replacement';
    expect(canReopen({ roles: ['HVAC_ENGINEER'] }, { sealed: true, reopened: false, reason }).allowed).toBe(true);
    expect(canReopen({ roles: ['HVAC_ENGINEER'] }, { sealed: false, reopened: false, reason }).allowed).toBe(false);
    expect(canReopen({ roles: ['HVAC_ENGINEER'] }, { sealed: true, reopened: true, reason }).allowed).toBe(false);
    expect(canReopen({ roles: ['TECHNICIAN'] }, { sealed: true, reopened: false, reason }).allowed).toBe(false);
  });
});

describe('assurance lifecycle stage', () => {
  const insp = (status: string, preCaptured: string[], postCaptured: string[], workStarted = true) => ({ status, preRequired: ['pre.ff_dp'], preCaptured, postRequired: ['post.ff_dp'], postCaptured, workStarted });
  const base = { execution: 'IN_PROGRESS', verification: 'NOT_STARTED', classification: null, finalOutcome: null, sealed: false, reopened: false, requirement: null, approval: null };
  it('walks pre, maintenance, post, verification and final', () => {
    expect(assuranceStage({ ...base, inspection: null }).stage).toBe('NOT_STARTED');
    expect(assuranceStage({ ...base, inspection: insp('IN_PROGRESS', [], []) }).stage).toBe('AWAITING_PRE_MEASUREMENTS');
    expect(assuranceStage({ ...base, inspection: insp('IN_PROGRESS', ['pre.ff_dp'], [], false) }).stage).toBe('PRE_MAINTENANCE_CAPTURED');
    expect(assuranceStage({ ...base, inspection: insp('IN_PROGRESS', ['pre.ff_dp'], []) }).stage).toBe('MAINTENANCE_IN_PROGRESS');
    expect(assuranceStage({ ...base, verification: 'PENDING_REVIEW', inspection: insp('SUBMITTED', ['pre.ff_dp'], ['post.ff_dp']) }).stage).toBe('AWAITING_VERIFICATION');
    const eng = approvalState('ENGINEER', [], { assessmentId: 'a', performers: [] });
    expect(assuranceStage({ ...base, verification: 'VERIFIED', classification: 'UNSUCCESSFUL', requirement: 'ENGINEER', approval: eng, inspection: insp('SUBMITTED', ['pre.ff_dp'], ['post.ff_dp']) }).stage).toBe('PENDING_ENGINEERING_REVIEW');
    expect(assuranceStage({ ...base, verification: 'VERIFIED', classification: 'INCONCLUSIVE', inspection: insp('SUBMITTED', ['pre.ff_dp'], ['post.ff_dp']) }).stage).toBe('INCONCLUSIVE');
    expect(assuranceStage({ ...base, sealed: true, classification: 'PARTIALLY_SUCCESSFUL', inspection: null }).stage).toBe('VERIFIED_PARTIALLY_SUCCESSFUL');
    expect(assuranceStage({ ...base, sealed: true, reopened: true, classification: 'SUCCESSFUL', inspection: null }).stage).toBe('REOPENED');
    expect(assuranceStage({ ...base, execution: 'CANCELLED', inspection: null }).stage).toBe('CANCELLED');
  });
});
