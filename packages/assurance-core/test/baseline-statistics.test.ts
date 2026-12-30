import type { Condition, EngineeringRule, RuleInput } from '@tscrm/assurance-contracts';
import {
  aggregate,
  assessConfidence,
  calculateBaseline,
  classifyRule,
  compareWithBaseline,
  detectionReadiness,
  evaluateRule,
  modeInputsFromSamples,
  replayBlockers,
  replayRule,
  withDerivedSeries,
  type BaselineInfo,
  type EngineeringContext,
} from '../src';
import { ctx, minutesBefore, NOW, rule, series, setting, TEMPLATES } from './helpers';

// TEST FIXTURES ONLY: every number below exercises a logic path; none is an engineering value,
// a recommended baseline, a deviation limit or a smoothing factor for real equipment.

const AHU_CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };
const AHU_Q: Record<string, string> = Object.fromEntries(TEMPLATES.AHU!.parameters.map((p) => [p.key, p.quantity]));
const PK = 'ahu.final_filter.dp';

/** A test-only rule on the final-filter DP with a custom condition. */
const testRule = (condition: Condition, inputs: RuleInput[] = [{ alias: 'ffdp', parameterKey: PK, aggregation: 'AVG', windowSeconds: 900, maxAgeSeconds: 300 }], extra: Partial<EngineeringRule> = {}): EngineeringRule => ({
  ...rule('AHU.FILTER_FINAL_DP_HIGH'),
  ruleKey: 'TEST.BASELINE_RULE',
  ruleType: 'CONDITION_BASED',
  status: 'APPROVED',
  applicability: { equipmentTypes: ['AHU'] },
  inputs,
  condition,
  persistence: undefined,
  clearCondition: undefined,
  escalation: undefined,
  classification: undefined,
  ...extra,
});

let n = 0;
const baseline = (stats: BaselineInfo['statistics'], extra: Partial<BaselineInfo> = {}): BaselineInfo => ({
  baselineId: `bl-${++n}`, parameterKey: PK, version: 1, status: 'APPROVED', kind: 'COMMISSIONING', unit: 'Pa', operatingMode: null,
  periodFrom: '2026-11-01T00:00:00.000Z', periodTo: '2026-11-08T00:00:00.000Z', statistics: stats, ...extra,
});
const withBaselines = (baselines: BaselineInfo[], settings = [setting('assessment.test.max_deviation', 3, 'sigma')]): EngineeringContext =>
  ctx('AHU', AHU_CONFIG, [], settings, { baselines });

const run = (r: EngineeringRule, c: EngineeringContext, samples: Record<string, ReturnType<typeof series>>, mode = 'running_occupied') =>
  evaluateRule(r, c, { now: NOW, operatingMode: mode, operatingState: 'RUNNING', samples });

const sigmaRule = (direction: 'ABOVE' | 'BELOW' | 'EITHER' = 'ABOVE') =>
  testRule({ deviation: { input: 'ffdp', measure: 'SIGMA', direction, op: 'gte', right: { setting: 'assessment.test.max_deviation' } } });

describe('EWMA aggregation', () => {
  it('weights recent samples by the span the rule states', () => {
    const s = series(5, (i) => [10, 10, 10, 10, 20][i]!);
    const r = aggregate(s, { aggregation: 'EWMA', windowSeconds: 900, maxAgeSeconds: 300, ewmaSpanSamples: 3 }, NOW);
    // alpha = 2 / (3 + 1) = 0.5: 10, 10, 10, 10, then 0.5*20 + 0.5*10
    expect(r.ok && r.value).toBe(15);
  });
  it('refuses an EWMA without a span', () => {
    const r = aggregate(series(5, () => 1), { aggregation: 'EWMA', windowSeconds: 900, maxAgeSeconds: 300 }, NOW);
    expect(r.ok).toBe(false);
  });
  it('counts UNCERTAIN samples used', () => {
    const s = [...series(3, () => 1), ...series(2, () => 1, { quality: 'UNCERTAIN', end: minutesBefore(NOW, 0) })];
    const r = aggregate(s, { aggregation: 'AVG', windowSeconds: 900, maxAgeSeconds: 300, acceptUncertainQuality: true }, NOW);
    expect(r.ok && r.uncertainCount).toBe(2);
  });
});

describe('change over a window (least-squares fit, not two raw samples)', () => {
  const rising = series(11, (i) => 100 + i * 2); // +20 over 10 minutes
  const changeRule = (method: 'ABSOLUTE' | 'PERCENT') =>
    testRule({ change: { input: 'ffdp', method, windowSeconds: 900, minSamples: 5, op: 'gte', right: { setting: 'assessment.test.max_change' } } });

  it('ABSOLUTE: fitted end minus fitted start, against an approved setting', () => {
    const ev = run(changeRule('ABSOLUTE'), withBaselines([], [setting('assessment.test.max_change', 15, 'Pa')]), { [PK]: rising });
    expect(ev.outcome).toBe('TRIGGERED');
    expect(ev.observed['ffdp.change']!.value).toBeCloseTo(20, 6);
  });
  it('PERCENT: relative to the fitted start', () => {
    const ev = run(changeRule('PERCENT'), withBaselines([], [setting('assessment.test.max_change', 25, '%')]), { [PK]: rising });
    expect(ev.observed['ffdp.changePercent']!.value).toBeCloseTo(20, 6);
    expect(ev.outcome).toBe('NOT_TRIGGERED');
  });
  it('one noisy sample does not dominate the change', () => {
    const flatWithSpike = series(11, (i) => (i === 10 ? 160 : 100));
    const ev = run(changeRule('ABSOLUTE'), withBaselines([], [setting('assessment.test.max_change', 30, 'Pa')]), { [PK]: flatWithSpike });
    expect(ev.observed['ffdp.change']!.value).toBeLessThan(60);
  });
  it('is NOT_EVALUABLE without the approved setting, and with too few samples', () => {
    expect(run(changeRule('ABSOLUTE'), withBaselines([], []), { [PK]: rising }).outcome).toBe('NOT_EVALUABLE');
    expect(run(changeRule('ABSOLUTE'), withBaselines([], [setting('assessment.test.max_change', 1, 'Pa')]), { [PK]: series(3, (i) => i) }).outcome).toBe('NOT_EVALUABLE');
  });
  it('PERCENT is NOT_EVALUABLE when the fitted start is zero', () => {
    const fromZero = series(11, (i) => i * 2);
    const ev = run(changeRule('PERCENT'), withBaselines([], [setting('assessment.test.max_change', 1, '%')]), { [PK]: fromZero });
    expect(ev.outcome).toBe('NOT_EVALUABLE');
    expect(ev.reasons.join(' ')).toMatch(/fitted start is zero/);
  });
});

describe('deviation from an approved baseline', () => {
  const at = (v: number) => ({ [PK]: series(15, () => v) });
  const stats = { mean: 100, stdDev: 10, min: 80, max: 120, p05: 85, p50: 100, p95: 115, sampleCount: 500 };

  it('SIGMA: (value - mean) / stdDev against an approved setting, citing the baseline version', () => {
    const ev = run(sigmaRule(), withBaselines([baseline(stats)]), at(135));
    expect(ev.outcome).toBe('TRIGGERED');
    expect(ev.observed['ffdp.deviation']!.value).toBeCloseTo(3.5);
    expect(Object.keys(ev.baselinesUsed).sort()).toEqual([`${PK}.mean`, `${PK}.stdDev`]);
    expect(ev.explanation).toMatch(/baseline v1, 500 samples/);
    expect(run(sigmaRule(), withBaselines([baseline(stats)]), at(125)).outcome).toBe('NOT_TRIGGERED');
  });
  it('direction: BELOW uses the negated deviation, EITHER the magnitude', () => {
    expect(run(sigmaRule('BELOW'), withBaselines([baseline(stats)]), at(60)).outcome).toBe('TRIGGERED');
    expect(run(sigmaRule('ABOVE'), withBaselines([baseline(stats)]), at(60)).outcome).toBe('NOT_TRIGGERED');
    expect(run(sigmaRule('EITHER'), withBaselines([baseline(stats)]), at(60)).outcome).toBe('TRIGGERED');
  });
  it('is NOT_EVALUABLE without an APPROVED baseline: a draft is never used', () => {
    const ev = run(sigmaRule(), withBaselines([baseline(stats, { status: 'DRAFT' })]), at(200));
    expect(ev.outcome).toBe('NOT_EVALUABLE');
    expect(ev.reasons.join(' ')).toMatch(/NOT_APPROVED/);
    expect(run(sigmaRule(), withBaselines([]), at(200)).outcome).toBe('NOT_EVALUABLE');
  });
  it('PERCENT and ABSOLUTE: relative to the mean, or in input units; a zero mean is NOT_EVALUABLE', () => {
    const r = (measure: 'PERCENT' | 'ABSOLUTE') => testRule({ deviation: { input: 'ffdp', measure, direction: 'ABOVE', op: 'gte', right: { setting: 'assessment.test.max_deviation' } } });
    const pct = run(r('PERCENT'), withBaselines([baseline(stats)], [setting('assessment.test.max_deviation', 30, '%')]), at(140));
    expect(pct.observed['ffdp.deviation']!.value).toBeCloseTo(40);
    expect(pct.outcome).toBe('TRIGGERED');
    const abs = run(r('ABSOLUTE'), withBaselines([baseline(stats)], [setting('assessment.test.max_deviation', 50, 'Pa')]), at(140));
    expect(abs.observed['ffdp.deviation']!.value).toBeCloseTo(40);
    expect(abs.outcome).toBe('NOT_TRIGGERED');
    const zero = run(r('PERCENT'), withBaselines([baseline({ ...stats, mean: 0 })], [setting('assessment.test.max_deviation', 30, '%')]), at(140));
    expect(zero.outcome).toBe('NOT_EVALUABLE');
    expect(zero.reasons.join(' ')).toMatch(/mean is zero/);
  });
  it('is NOT_EVALUABLE when the baseline standard deviation is zero', () => {
    const ev = run(sigmaRule(), withBaselines([baseline({ ...stats, stdDev: 0 })]), at(200));
    expect(ev.outcome).toBe('NOT_EVALUABLE');
  });
  it('prefers the baseline for the current operating mode, then the newest version', () => {
    const general = baseline({ ...stats, mean: 50 }, { version: 3 });
    const occupied = baseline(stats, { operatingMode: 'running_occupied', version: 1 });
    expect(run(sigmaRule(), withBaselines([general, occupied]), at(135), 'running_occupied').outcome).toBe('TRIGGERED');
    expect(run(sigmaRule(), withBaselines([general, occupied]), at(135), 'running_unoccupied').observed['ffdp.deviation']!.value).toBeCloseTo(8.5);
  });
  it('a baseline statistic can be an operand: value above the baseline p95', () => {
    const r = testRule({ compare: { left: { input: 'ffdp' }, op: 'gt', right: { baseline: { statistic: 'p95' } } } });
    expect(run(r, withBaselines([baseline(stats)]), at(116)).outcome).toBe('TRIGGERED');
    expect(run(r, withBaselines([baseline(stats)]), at(114)).outcome).toBe('NOT_TRIGGERED');
  });
});

describe('classification and readiness of baseline and change rules', () => {
  it('classifies SIGMA deviation as STATISTICAL, other baseline use as BASELINE, change as TREND', () => {
    expect(classifyRule(sigmaRule(), AHU_Q).detectionMethod).toBe('STATISTICAL');
    expect(classifyRule(testRule({ compare: { left: { input: 'ffdp' }, op: 'gt', right: { baseline: { statistic: 'p95' } } } }), AHU_Q).detectionMethod).toBe('BASELINE');
    const ch = classifyRule(testRule({ change: { input: 'ffdp', method: 'PERCENT', windowSeconds: 900, minSamples: 5, op: 'gte', right: { setting: 'x.y' } } }), AHU_Q);
    expect(ch.detectionMethod).toBe('TREND');
    expect(ch.category).toBe('DIFFERENTIAL_PRESSURE');
  });
  it('reports a missing approved baseline as requiring engineering configuration', () => {
    const params = [{ parameterKey: PK, quantity: 'differential_pressure', mapped: true }];
    const r = detectionReadiness(sigmaRule(), withBaselines([baseline({ mean: 1, stdDev: 1, sampleCount: 2 }, { status: 'IN_REVIEW' })]), params, { now: NOW, approved: true });
    expect(r.status).toBe('REQUIRES_ENGINEERING_CONFIGURATION');
    expect(r.gaps.map((g) => `${g.kind}:${g.key}`).sort()).toEqual([`BASELINE:${PK}.mean`, `BASELINE:${PK}.stdDev`]);
    const ok = detectionReadiness(sigmaRule(), withBaselines([baseline({ mean: 1, stdDev: 1, sampleCount: 2 })]), params, { now: NOW, approved: true });
    expect(ok.status).toBe('READY');
  });
});

describe('baseline calculation', () => {
  const from = minutesBefore(NOW, 60);
  it('uses GOOD numeric samples only and records what was excluded', () => {
    const s = [
      ...series(10, (i) => 100 + i, { end: minutesBefore(NOW, 20) }),
      ...series(3, () => 999, { end: minutesBefore(NOW, 5), quality: 'BAD' }),
      ...series(2, () => 50, { end: minutesBefore(NOW, 2), quality: 'UNCERTAIN' }),
    ];
    const r = calculateBaseline(s, { from, to: NOW, runningOnly: false, runStatusMaxAgeSeconds: 600 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.statistics.sampleCount).toBe(10);
    expect(r.statistics.mean).toBeCloseTo(104.5);
    expect(r.statistics.min).toBe(100);
    expect(r.statistics.max).toBe(109);
    expect(r.statistics.p50).toBeCloseTo(104.5);
    expect(r.statistics.stdDev).toBeCloseTo(Math.sqrt(82.5 / 9));
    expect(r.quality).toMatchObject({ total: 15, good: 10, bad: 3, uncertain: 2 });
  });
  it('runningOnly excludes samples taken while stopped or with unknown run status', () => {
    const values = series(30, (i) => i, { end: NOW });
    const run = [
      { measuredAt: minutesBefore(NOW, 29), value: true, quality: 'GOOD' as const },
      { measuredAt: minutesBefore(NOW, 19), value: false, quality: 'GOOD' as const },
      { measuredAt: minutesBefore(NOW, 9), value: true, quality: 'GOOD' as const },
    ];
    const r = calculateBaseline(values, { from, to: NOW, runningOnly: true, runStatus: run, runStatusMaxAgeSeconds: 60 * 60 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.statistics.sampleCount).toBe(20);
    expect(r.quality.excludedNotRunning).toBe(10);
    const stale = calculateBaseline(values, { from, to: NOW, runningOnly: true, runStatus: run, runStatusMaxAgeSeconds: 60 });
    expect(stale.ok && stale.quality.excludedRunUnknown).toBeGreaterThan(0);
  });
  it('refuses an empty or reversed period and a single sample', () => {
    expect(calculateBaseline(series(5, () => 1), { from: NOW, to: from, runningOnly: false, runStatusMaxAgeSeconds: 600 }).ok).toBe(false);
    expect(calculateBaseline([], { from, to: NOW, runningOnly: false, runStatusMaxAgeSeconds: 600 })).toMatchObject({ ok: false, reason: 'NO_USABLE_SAMPLES' });
    expect(calculateBaseline(series(1, () => 1), { from, to: NOW, runningOnly: false, runStatusMaxAgeSeconds: 600 })).toMatchObject({ ok: false, reason: 'TOO_FEW_SAMPLES' });
  });
  it('compares a recent period with a baseline descriptively, including the mean shift in sigma', () => {
    const c = compareWithBaseline({ mean: 100, stdDev: 10, p95: 0 }, { mean: 120, stdDev: 12, min: 0, max: 0, p05: 0, p50: 0, p95: 5, sampleCount: 9 });
    expect(c.meanShiftSigma).toBe(2);
    expect(c.rows.find((r) => r.statistic === 'mean')).toMatchObject({ difference: 20, percent: 20 });
    expect(c.rows.find((r) => r.statistic === 'p95')!.percent).toBeNull();
  });
});

describe('confidence', () => {
  const base = { detectionMethod: 'THRESHOLD' as const, operatingState: 'RUNNING' as const, uncertainSamplesUsed: 0, parameterKeys: [PK], instrumentation: [] };
  it('is HIGH for GOOD data in steady operation', () => {
    expect(assessConfidence(base).level).toBe('HIGH');
  });
  it('is MEDIUM with UNCERTAIN samples, statistical judgement or transient operation', () => {
    expect(assessConfidence({ ...base, uncertainSamplesUsed: 2 }).level).toBe('MEDIUM');
    expect(assessConfidence({ ...base, detectionMethod: 'STATISTICAL' }).level).toBe('MEDIUM');
    expect(assessConfidence({ ...base, operatingState: 'STARTING' }).level).toBe('MEDIUM');
  });
  it('is MEDIUM when any rule type compares against an approved baseline (e.g. a trend rule with a deviation)', () => {
    const c = assessConfidence({ ...base, detectionMethod: 'TREND', baselinesUsed: 1 });
    expect(c.level).toBe('MEDIUM');
    expect(c.factors.map((f) => f.factor).join(' ')).toMatch(/approved baseline/);
    expect(assessConfidence({ ...base, detectionMethod: 'TREND', baselinesUsed: 0 }).level).toBe('HIGH');
  });
  it('is LOW when a parameter the rule reads has an open instrumentation issue; other parameters do not matter', () => {
    expect(assessConfidence({ ...base, instrumentation: [{ parameterKey: PK, status: 'CALIBRATION_OVERDUE' }] }).level).toBe('LOW');
    expect(assessConfidence({ ...base, instrumentation: [{ parameterKey: 'other.parameter', status: 'STALE' }] }).level).toBe('HIGH');
  });
  it('lists unevaluated escalation steps without lowering the level', () => {
    const c = assessConfidence({ ...base, severityUnknown: ['critical step: no approved limit'] });
    expect(c.level).toBe('HIGH');
    expect(c.factors[0]!.factor).toMatch(/understated/);
  });
});

describe('operating mode inputs from samples', () => {
  it('ignores samples after the evaluation time (replay never sees the future)', () => {
    const runKey = 'ahu.supply_fan.run_status';
    const s = { [runKey]: [{ measuredAt: minutesBefore(NOW, 5), value: false, quality: 'GOOD' }, { measuredAt: minutesBefore(NOW, -5), value: true, quality: 'GOOD' }] };
    expect(modeInputsFromSamples(s, { runKey, now: NOW, maxAgeSeconds: 600, lookbackSeconds: 3600 }).runStatus).toBe(false);
  });
  it('finds when the current run started, and UNKNOWN (null) when run status is stale', () => {
    const runKey = 'ahu.supply_fan.run_status';
    const s = { [runKey]: [false, true, true].map((v, i) => ({ measuredAt: minutesBefore(NOW, 3 - i), value: v, quality: 'GOOD' })) };
    expect(modeInputsFromSamples(s, { runKey, now: NOW, maxAgeSeconds: 600, lookbackSeconds: 3600 })).toMatchObject({ runStatus: true, runningSince: minutesBefore(NOW, 2) });
    expect(modeInputsFromSamples(s, { runKey, now: NOW, maxAgeSeconds: 30, lookbackSeconds: 3600 }).runStatus).toBeNull();
  });
});

describe('derived parameters', () => {
  it('computes a derived series from its operands when it is not measured directly', () => {
    const out = withDerivedSeries(
      { 'p.discharge': series(3, (i) => 300 + i), 'p.suction': series(3, () => 100, { quality: 'UNCERTAIN' }) },
      [{ parameterKey: 'p.dp', operator: 'difference', operands: ['p.discharge', 'p.suction'] }],
      30,
    );
    expect(out['p.dp']!.map((s) => s.value)).toEqual([200, 201, 202]);
    expect(out['p.dp']!.every((s) => s.quality === 'UNCERTAIN')).toBe(true);
  });
  it('produces nothing where the operands are not aligned within the tolerance', () => {
    const out = withDerivedSeries(
      { a: series(2, () => 1), b: series(2, () => 1, { end: minutesBefore(NOW, 30) }) },
      [{ parameterKey: 'd', operator: 'sum', operands: ['a', 'b'] }],
      30,
    );
    expect(out.d).toEqual([]);
  });
  it('produces no reading for a ratio with a zero denominator, and keeps a directly measured series', () => {
    const out = withDerivedSeries(
      { a: series(2, () => 4), b: series(2, (i) => [0, 2][i]!), d: series(1, () => 99) },
      [{ parameterKey: 'r', operator: 'ratio', operands: ['a', 'b'] }, { parameterKey: 'd', operator: 'sum', operands: ['a', 'b'] }],
      30,
    );
    expect(out.r!.map((s) => s.value)).toEqual([2]);
    expect(out.d!.map((s) => s.value)).toEqual([99]);
  });
});

describe('rule test against history (replay)', () => {
  const runKey = 'ahu.supply_fan.run_status';
  const from = minutesBefore(NOW, 120);
  const thresholdRule = testRule(
    { compare: { left: { input: 'ffdp' }, op: 'gte', right: { setting: 'assessment.test.max_dp' } } },
    [{ alias: 'ffdp', parameterKey: PK, aggregation: 'LATEST', maxAgeSeconds: 300 }],
    { persistence: { forSeconds: 600 }, status: 'DRAFT' },
  );
  const c = ctx('AHU', AHU_CONFIG, [], [setting('assessment.test.max_dp', 200, 'Pa')]);
  // Two hours of one-minute samples: high from minute 30 to 59 (30 min), and from 90 to 95 (5 min, shorter than persistence).
  const dp = series(121, (i) => ((i >= 30 && i < 60) || (i >= 90 && i < 95) ? 250 : 100), { end: NOW });
  const running = series(121, () => true, { end: NOW });

  it('reports the episodes the rule would have raised, with persistence applied, without approving it', () => {
    const r = replayRule(thresholdRule, c, { [PK]: dp, [runKey]: running }, { from, to: NOW, stepSeconds: 60, runKey, runStatusMaxAgeSeconds: 600, settleSeconds: null });
    expect(r.steps).toBe(121);
    expect(r.episodes).toHaveLength(1);
    expect(r.episodes[0]).toMatchObject({ pendingSince: minutesBefore(NOW, 90), raisedAt: minutesBefore(NOW, 80), clearedAt: minutesBefore(NOW, 60), maxSeverity: 'WARNING' });
    expect(r.abandonedPending).toBe(1);
    expect(r.notes.join(' ')).toMatch(/DRAFT/);
  });
  it('reports NOT_EVALUABLE steps and their reasons instead of guessing', () => {
    const gap = dp.filter((_, i) => i < 50 || i > 70);
    const r = replayRule(thresholdRule, c, { [PK]: gap, [runKey]: running }, { from, to: NOW, stepSeconds: 60, runKey, runStatusMaxAgeSeconds: 600, settleSeconds: null });
    expect(r.outcomes.NOT_EVALUABLE).toBeGreaterThan(0);
    expect(r.notEvaluable[0]!.reason).toMatch(/STALE_DATA/);
  });
  it('refuses rules that depend on maintenance or event history, and too many steps', () => {
    expect(replayBlockers(rule('AHU.FILTER_INSPECTION_DUE'))).toContain('elapsedSince');
    expect(() => replayRule(rule('AHU.FILTER_INSPECTION_DUE'), c, {}, { from, to: NOW, stepSeconds: 60, runStatusMaxAgeSeconds: 600, settleSeconds: null })).toThrow(/cannot be replayed/);
    expect(() => replayRule(thresholdRule, c, {}, { from: minutesBefore(NOW, 60 * 24 * 30), to: NOW, stepSeconds: 60, runStatusMaxAgeSeconds: 600, settleSeconds: null })).toThrow(/at most/);
  });
});
