import type { MaintenanceProcedure } from '@tscrm/assurance-contracts';
import { evaluateVerification, findingsFromResponses, renderInspectionForm, StepResponse, VerificationInput } from '../src';
import { ctx, limit, NOW, procedureFor, series, setting } from './helpers';

const proc = procedureFor('AHU.PROC.FILTER');
const CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };

const ahuCtx = (settingsOverride?: ReturnType<typeof setting>[]) =>
  ctx(
    'AHU',
    CONFIG,
    [
      limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }),
      limit('ahu.prefilter.dp', 'Pa', { warning_high: 120 }),
      limit('ahu.supply_fan.motor_current', 'A', { expected_min: 10, expected_max: 20 }),
    ],
    settingsOverride ?? [
      setting('verification.filter_dp.min_reduction_percent', 20, '%'),
      setting('assessment.operating_point.frequency_tolerance', 2, 'Hz'),
      setting('verification.post_telemetry_window_seconds', 86400, 's'),
    ],
  );

/** Every applicable step completed with the evidence it asks for; selections default to the first non-defect option. */
function completeResponses(p: MaintenanceProcedure, overrides: Record<string, Partial<StepResponse>> = {}): Record<string, StepResponse> {
  const out: Record<string, StepResponse> = {};
  for (const section of renderInspectionForm(p, CONFIG)) {
    for (const s of section.steps) {
      const evidence: StepResponse['evidence'] = {};
      for (const e of s.evidence ?? []) evidence[e.kind] = e.minCount;
      const value = s.options ? (s.options.find((o) => !o.defect || o.defect === 'NONE') ?? s.options[0])!.value : undefined;
      out[s.key] = { completed: true, value, evidence, ...overrides[s.key] };
    }
  }
  return out;
}

const goodMeasurements = {
  'pre.fan_freq': { value: 45, unit: 'Hz' },
  'post.fan_freq': { value: 45.5, unit: 'Hz' },
  'pre.ff_dp': { value: 240, unit: 'Pa', uncertainty: 5 },
  'post.ff_dp': { value: 110, unit: 'Pa', uncertainty: 5 },
  'pre.pf_dp': { value: 130, unit: 'Pa', uncertainty: 5 },
  'post.pf_dp': { value: 60, unit: 'Pa', uncertainty: 5 },
  'pre.fan_current': { value: 15, unit: 'A' },
  'post.fan_current': { value: 14, unit: 'A' },
};

const completeWindow = (ffdp: number) => ({ status: 'COMPLETE' as const, minSamples: 10, samples: { 'ahu.final_filter.dp': series(30, () => ffdp) } });

function input(over: Partial<VerificationInput> = {}): VerificationInput {
  return {
    ctx: ahuCtx(),
    at: NOW,
    responses: completeResponses(proc, { 'exec.decision': { value: 'BOTH' } }),
    measurements: goodMeasurements,
    findings: [],
    telemetryWindow: completeWindow(115),
    submitted: true,
    ...over,
  };
}

const crit = (ev: ReturnType<typeof evaluateVerification>, key: string) => ev.criteria.find((c) => c.criterionKey === key)!;

describe('AHU filter procedure verification', () => {
  it('SUCCESSFUL + PENDING_REVIEW when every criterion passes (supervisor review is still required)', () => {
    const ev = evaluateVerification(proc, input());
    expect(ev.outcome).toBe('SUCCESSFUL');
    expect(ev.suggestedVerificationStatus).toBe('PENDING_REVIEW');
    expect(ev.procedural.complete).toBe(true);
    expect(ev.engineeringReviewRequired).toBe(false);
    expect(crit(ev, 'ff_dp_reduced').limitSource).toMatchObject({ kind: 'SETTING', key: 'verification.filter_dp.min_reduction_percent' });
  });

  it('keeps execution, verification and outcome separate: completed work can still be UNSUCCESSFUL', () => {
    const ev = evaluateVerification(proc, input({ measurements: { ...goodMeasurements, 'post.ff_dp': { value: 215, unit: 'Pa', uncertainty: 5 } } }));
    expect(ev.procedural.complete).toBe(true);
    expect(ev.suggestedVerificationStatus).toBe('PENDING_REVIEW');
    expect(ev.outcome).toBe('UNSUCCESSFUL');
    expect(ev.engineeringReviewRequired).toBe(true);
  });

  it('PARTIALLY_SUCCESSFUL when all primaries pass but a secondary fails', () => {
    const ev = evaluateVerification(proc, input({ measurements: { ...goodMeasurements, 'post.fan_current': { value: 22, unit: 'A' } } }));
    expect(ev.outcome).toBe('PARTIALLY_SUCCESSFUL');
  });

  it('PENDING_MEASUREMENT while the post-maintenance telemetry window is open', () => {
    const ev = evaluateVerification(proc, input({ telemetryWindow: { status: 'PENDING', samples: {} } }));
    expect(ev.outcome).toBe('PENDING_MEASUREMENT');
    expect(crit(ev, 'ff_dp_stable').result).toBe('PENDING');
  });

  it('secondary telemetry FAIL after window gives PARTIALLY_SUCCESSFUL', () => {
    expect(evaluateVerification(proc, input({ telemetryWindow: completeWindow(205) })).outcome).toBe('PARTIALLY_SUCCESSFUL');
  });

  it('INCONCLUSIVE when operating points are not comparable (different fan speed)', () => {
    const ev = evaluateVerification(proc, input({ measurements: { ...goodMeasurements, 'post.fan_freq': { value: 35, unit: 'Hz' } } }));
    expect(crit(ev, 'ff_dp_reduced').result).toBe('NOT_EVALUABLE');
    expect(crit(ev, 'ff_dp_reduced').explanation).toMatch(/not comparable/);
    expect(ev.outcome).toBe('INCONCLUSIVE');
    expect(ev.engineeringReviewRequired).toBe(true);
  });

  it('INCONCLUSIVE when the minimum-reduction setting is not approved: never a silent default', () => {
    const ev = evaluateVerification(proc, input({ ctx: ahuCtx([setting('assessment.operating_point.frequency_tolerance', 2, 'Hz'), setting('verification.filter_dp.min_reduction_percent', 20, '%', { status: 'DRAFT' })]) }));
    expect(crit(ev, 'ff_dp_reduced').result).toBe('NOT_EVALUABLE');
    expect(ev.outcome).toBe('INCONCLUSIVE');
  });

  it('a change within measurement uncertainty is not an improvement', () => {
    const ev = evaluateVerification(proc, input({ measurements: { ...goodMeasurements, 'pre.ff_dp': { value: 112, unit: 'Pa', uncertainty: 5 }, 'post.ff_dp': { value: 110, unit: 'Pa', uncertainty: 5 } } }));
    expect(crit(ev, 'ff_dp_reduced').result).toBe('FAIL');
    expect(crit(ev, 'ff_dp_reduced').explanation).toMatch(/uncertainty/);
  });

  it('improvement criteria only apply to the filters that were replaced', () => {
    const ev = evaluateVerification(proc, input({ responses: completeResponses(proc, { 'exec.decision': { value: 'FINAL_ONLY' } }), measurements: { ...goodMeasurements, 'post.pf_dp': { value: 128, unit: 'Pa' } } }));
    expect(crit(ev, 'pf_dp_reduced').result).toBe('NOT_APPLICABLE');
    expect(crit(ev, 'ff_dp_reduced').result).toBe('PASS');
  });

  it('missing LOTO step -> INCOMPLETE verification regardless of measurements', () => {
    const ev = evaluateVerification(proc, input({ responses: completeResponses(proc, { 'exec.decision': { value: 'BOTH' }, 'iso.loto': { completed: false } }) }));
    expect(ev.suggestedVerificationStatus).toBe('INCOMPLETE');
    expect(ev.procedural.missingSteps).toContain('iso.loto');
    expect(ev.outcome).toBe('SUCCESSFUL'); // outcome is about the equipment; the record still cannot be ASSURED (see status tests)
  });

  it('missing evidence photo -> INCOMPLETE', () => {
    const ev = evaluateVerification(proc, input({ responses: completeResponses(proc, { 'exec.decision': { value: 'BOTH' }, 'exec.after_photo': { completed: true, evidence: {} } }) }));
    expect(crit(ev, 'required_evidence').result).toBe('FAIL');
    expect(ev.suggestedVerificationStatus).toBe('INCOMPLETE');
  });

  it('a MAJOR finding from a selection blocks verification until resolved', () => {
    const responses = completeResponses(proc, { 'exec.decision': { value: 'BOTH' }, 'insp.seals': { value: 'BYPASS_NOT_CORRECTED' } });
    const findings = findingsFromResponses(proc, CONFIG, responses);
    expect(findings).toEqual([expect.objectContaining({ stepKey: 'insp.seals', defect: 'MAJOR', resolved: false })]);
    const ev = evaluateVerification(proc, input({ responses, findings }));
    expect(crit(ev, 'no_open_major_defect').result).toBe('FAIL');
    expect(ev.suggestedVerificationStatus).toBe('INCOMPLETE');
  });

  it('NOT_SUBMITTED before the technician submits', () => {
    expect(evaluateVerification(proc, input({ submitted: false })).suggestedVerificationStatus).toBe('NOT_SUBMITTED');
  });
});

describe('every MVP procedure evaluates without throwing on empty input', () => {
  it.each(['AHU.PROC.FILTER', 'AHU.PROC.FAN', 'CHWP.PROC.PUMP_BEARING', 'CHWP.PROC.PERFORMANCE'])('%s', (prefix) => {
    const p = procedureFor(prefix);
    const c = ctx(p.equipmentTypes[0]!, {}, [], []);
    const ev = evaluateVerification(p, { ctx: c, at: NOW, responses: {}, measurements: {}, findings: [], submitted: true });
    expect(ev.suggestedVerificationStatus).toBe('INCOMPLETE');
    expect(['INCONCLUSIVE', 'PENDING_MEASUREMENT']).toContain(ev.outcome);
  });
});
