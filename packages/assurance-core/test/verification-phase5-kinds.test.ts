import type { AcceptanceCriterion, MaintenanceProcedure } from '@tscrm/assurance-contracts';
import { evaluateVerification, renderInspectionForm, StepResponse, VerificationInput } from '../src';
import { ctx, limit, NOW, procedureFor, series, setting } from './helpers';

/** TEST FIXTURES ONLY: arbitrary numbers exercising logic paths, never engineering values. */

const base = procedureFor('AHU.PROC.FILTER');
const CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };
const EXTRA: AcceptanceCriterion[] = [
  { criterionKey: 'current_in_range', label: 'Current in range', significance: 'SECONDARY', kind: 'WITHIN_RANGE', measurementKey: 'post.fan_current', range: { parameterKey: 'ahu.supply_fan.motor_current', lowLevel: 'expected_min', highLevel: 'expected_max' } },
  { criterionKey: 'freq_on_target', label: 'Frequency on target', significance: 'SECONDARY', kind: 'TARGET_TOLERANCE', measurementKey: 'post.fan_freq', target: { targetSetting: 'test.fan_freq.target', toleranceSetting: 'test.fan_freq.tolerance', toleranceMode: 'ABSOLUTE' } },
  { criterionKey: 'dp_trend', label: 'DP not rising', significance: 'SECONDARY', kind: 'TREND_STABLE', trend: { parameterKey: 'ahu.final_filter.dp', maxRateSetting: 'test.dp.max_rise_per_hour', direction: 'INCREASE' } },
  { criterionKey: 'running_current', label: 'Current while running', significance: 'SECONDARY', kind: 'WITHIN_LIMIT', measurementKey: 'post.fan_current', limit: { parameterKey: 'ahu.supply_fan.motor_current', level: 'expected_max', op: 'lte' }, requiredOperatingState: ['RUNNING'] },
] as AcceptanceCriterion[];
const proc: MaintenanceProcedure = { ...base, acceptanceCriteria: [...base.acceptanceCriteria, ...EXTRA] };

const C = ctx('AHU', CONFIG,
  [limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }), limit('ahu.prefilter.dp', 'Pa', { warning_high: 120 }), limit('ahu.supply_fan.motor_current', 'A', { expected_min: 10, expected_max: 20 })],
  [setting('verification.filter_dp.min_reduction_percent', 20, '%'), setting('assessment.operating_point.frequency_tolerance', 2, 'Hz'), setting('verification.post_telemetry_window_seconds', 86400, 's'),
   setting('test.fan_freq.target', 45, 'Hz'), setting('test.fan_freq.tolerance', 1, 'Hz'), setting('test.dp.max_rise_per_hour', 1, 'Pa/h')]);

function responses(): Record<string, StepResponse> {
  const out: Record<string, StepResponse> = {};
  for (const section of renderInspectionForm(proc, CONFIG)) for (const s of section.steps) {
    const evidence: StepResponse['evidence'] = {};
    for (const e of s.evidence ?? []) evidence[e.kind] = e.minCount;
    out[s.key] = { completed: true, value: s.options ? (s.options.find((o) => !o.defect || o.defect === 'NONE') ?? s.options[0])!.value : undefined, evidence };
  }
  out['exec.decision'] = { ...out['exec.decision']!, value: 'BOTH' };
  return out;
}
const M = {
  'pre.fan_freq': { value: 45, unit: 'Hz' }, 'post.fan_freq': { value: 45.5, unit: 'Hz' },
  'pre.ff_dp': { value: 240, unit: 'Pa' }, 'post.ff_dp': { value: 110, unit: 'Pa' },
  'pre.pf_dp': { value: 130, unit: 'Pa' }, 'post.pf_dp': { value: 60, unit: 'Pa' },
  'pre.fan_current': { value: 15, unit: 'A' }, 'post.fan_current': { value: 14, unit: 'A', operatingState: 'RUNNING' },
};
const run = (over: Partial<VerificationInput> = {}) => evaluateVerification(proc, {
  ctx: C, at: NOW, responses: responses(), measurements: M, findings: [], submitted: true,
  telemetryWindow: { status: 'COMPLETE', minSamples: 10, samples: { 'ahu.final_filter.dp': series(30, () => 115, { stepSeconds: 600 }) } }, ...over,
});
const r = (ev: ReturnType<typeof run>, k: string) => ev.criteria.find((c) => c.criterionKey === k)!;

describe('Phase 5 criterion kinds', () => {
  it('WITHIN_RANGE passes inside, fails outside the approved range', () => {
    expect(r(run(), 'current_in_range').result).toBe('PASS');
    expect(r(run({ measurements: { ...M, 'post.fan_current': { value: 8, unit: 'A', operatingState: 'RUNNING' } } }), 'current_in_range').result).toBe('FAIL');
  });
  it('TARGET_TOLERANCE uses approved target and tolerance settings', () => {
    expect(r(run(), 'freq_on_target').result).toBe('PASS');
    expect(r(run({ measurements: { ...M, 'post.fan_freq': { value: 47, unit: 'Hz' } } }), 'freq_on_target').result).toBe('FAIL');
  });
  it('TARGET_TOLERANCE without an approved target is NOT_EVALUABLE', () => {
    const c2 = { ...C, settings: C.settings.filter((s) => s.key !== 'test.fan_freq.target') };
    expect(r(run({ ctx: c2 }), 'freq_on_target').result).toBe('NOT_EVALUABLE');
  });
  it('TREND_STABLE: flat passes, rising fails, open window pending', () => {
    expect(r(run(), 'dp_trend').result).toBe('PASS');
    const rising = { status: 'COMPLETE' as const, minSamples: 10, samples: { 'ahu.final_filter.dp': series(30, (i) => 100 + i * 2, { stepSeconds: 600 }) } };
    expect(r(run({ telemetryWindow: rising }), 'dp_trend').result).toBe('FAIL');
    expect(r(run({ telemetryWindow: { status: 'PENDING', samples: {} } }), 'dp_trend').result).toBe('PENDING');
  });
  it('requiredOperatingState: a reading at another state is not evaluated', () => {
    expect(r(run(), 'running_current')).toMatchObject({ result: 'PASS' });
    expect(r(run({ measurements: { ...M, 'post.fan_current': { value: 14, unit: 'A', operatingState: 'STANDBY' } } }), 'running_current').result).toBe('NOT_EVALUABLE');
    expect(r(run({ measurements: { ...M, 'post.fan_current': { value: 14, unit: 'A' } } }), 'running_current').result).toBe('NOT_EVALUABLE');
  });
});
