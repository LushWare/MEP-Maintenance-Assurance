import { advanceAnomalyState, evaluateClearCondition, evaluateRule, INITIAL_ANOMALY_STATE, requiredData } from '../src';
import { ctx, daysBefore, limit, minutesBefore, NOW, rule, series, setting } from './helpers';

// Content rules are DRAFT, so tests run them in simulation mode, which is exactly how an
// engineer would exercise a rule on the test bench before approving it.
const SIM = { allowUnapprovedRule: true };

const ahuCtx = (over: { limits?: ReturnType<typeof limit>[]; settings?: ReturnType<typeof setting>[]; configuration?: Record<string, string>; contextAttributes?: Record<string, string> } = {}) =>
  ctx(
    'AHU',
    over.configuration ?? { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' },
    over.limits ?? [
      limit('ahu.final_filter.dp', 'Pa', { warning_high: 200, critical_high: 250 }),
      limit('ahu.prefilter.dp', 'Pa', { warning_high: 120 }),
      limit('ahu.supply_fan.motor_current', 'A', { expected_min: 10, expected_max: 20 }),
      limit('ahu.supply_air.temperature_deviation', 'K', { warning_high: 2 }),
    ],
    over.settings ?? [
      setting('assessment.filter_dp.min_fan_frequency', 40, 'Hz'),
      setting('assessment.sat.valve_saturation_percent', 95, '%'),
      setting('maintenance.filter_inspection.interval_days', 90, 'd'),
      setting('maintenance.fan_motor_inspection.runtime_hours', 2000, 'h'),
    ],
    { contextAttributes: over.contextAttributes },
  );

const filterSamples = (ffdp: number, freq: number) => ({
  'ahu.final_filter.dp': series(15, () => ffdp),
  'ahu.supply_fan.output_frequency': series(15, () => freq),
});

describe('approval gating', () => {
  it('does not evaluate a DRAFT rule outside simulation', () => {
    const r = evaluateRule(rule('AHU.FILTER_FINAL_DP_HIGH'), ahuCtx(), { now: NOW, operatingMode: 'running_occupied', samples: filterSamples(230, 45) });
    expect(r.outcome).toBe('NOT_EVALUABLE');
    expect(r.reasons[0]).toMatch(/DRAFT/);
  });

  it('flags simulation results', () => {
    const r = evaluateRule(rule('AHU.FILTER_FINAL_DP_HIGH'), ahuCtx(), { now: NOW, operatingMode: 'running_occupied', samples: filterSamples(230, 45) }, SIM);
    expect(r.simulation).toBe(true);
  });
});

describe('THRESHOLD: AHU final filter DP', () => {
  const r = rule('AHU.FILTER_FINAL_DP_HIGH');
  const run = (samples: Record<string, ReturnType<typeof series>>, c = ahuCtx(), mode = 'running_occupied') => evaluateRule(r, c, { now: NOW, operatingMode: mode, samples }, SIM);

  it('triggers at/above the approved warning limit at comparable airflow', () => {
    const e = run(filterSamples(230, 45));
    expect(e.outcome).toBe('TRIGGERED');
    expect(e.limitsUsed['ahu.final_filter.dp.warning_high']).toMatchObject({ value: 200, version: 1 });
    expect(e.settingsUsed['assessment.filter_dp.min_fan_frequency']).toMatchObject({ value: 40 });
    expect(e.explanation).toMatch(/Approved limits/);
  });

  it('does not trigger below the limit', () => {
    expect(run(filterSamples(150, 45)).outcome).toBe('NOT_TRIGGERED');
  });

  it('is suppressed (FALSE, not UNKNOWN) at low fan speed even if DP data is missing: Kleene AND', () => {
    const e = run({ 'ahu.supply_fan.output_frequency': series(15, () => 25) });
    expect(e.outcome).toBe('NOT_TRIGGERED');
  });

  it('is NOT_EVALUABLE when the limit is unconfigured', () => {
    const e = run(filterSamples(230, 45), ahuCtx({ limits: [] }));
    expect(e.outcome).toBe('NOT_EVALUABLE');
    expect(e.reasons.join()).toMatch(/UNCONFIGURED/);
  });

  it('is NOT_EVALUABLE when the limit set exists but is not approved', () => {
    const e = run(filterSamples(230, 45), ahuCtx({ limits: [limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }, { status: 'IN_REVIEW' })] }));
    expect(e.outcome).toBe('NOT_EVALUABLE');
    expect(e.reasons.join()).toMatch(/NOT_APPROVED/);
  });

  it('uses the highest approved version and ignores superseded ones', () => {
    const c = ahuCtx({ limits: [limit('ahu.final_filter.dp', 'Pa', { warning_high: 300 }, { version: 1 }), limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }, { version: 2 })] });
    const e = run(filterSamples(230, 45), c);
    expect(e.outcome).toBe('TRIGGERED');
    expect(e.limitsUsed['ahu.final_filter.dp.warning_high']!.version).toBe(2);
  });

  it('is NOT_EVALUABLE on stale data', () => {
    const stale = {
      'ahu.final_filter.dp': series(15, () => 230, { end: minutesBefore(NOW, 30) }),
      'ahu.supply_fan.output_frequency': series(15, () => 45),
    };
    const e = run(stale);
    expect(e.outcome).toBe('NOT_EVALUABLE');
    expect(e.reasons.join()).toMatch(/STALE_DATA/);
  });

  it('is NOT_EVALUABLE when samples are BAD quality', () => {
    const e = run({ 'ahu.final_filter.dp': series(15, () => 230, { quality: 'BAD' }), 'ahu.supply_fan.output_frequency': series(15, () => 45) });
    expect(e.outcome).toBe('NOT_EVALUABLE');
    expect(e.reasons.join()).toMatch(/BAD_QUALITY/);
  });

  it('is NOT_EVALUABLE with too few samples in the window', () => {
    const e = run({ 'ahu.final_filter.dp': series(3, () => 230), 'ahu.supply_fan.output_frequency': series(15, () => 45) });
    expect(e.reasons.join()).toMatch(/INSUFFICIENT_SAMPLES/);
  });

  it('is NOT_APPLICABLE when the unit is off or in start-up', () => {
    expect(run(filterSamples(230, 45), ahuCtx(), 'off').outcome).toBe('NOT_APPLICABLE');
    expect(run(filterSamples(230, 45), ahuCtx(), 'start_up').outcome).toBe('NOT_APPLICABLE');
  });

  it('is NOT_APPLICABLE to fixed-speed units (configuration)', () => {
    const c = ahuCtx({ configuration: { fan_drive: 'BELT', fan_speed_control: 'FIXED', heating: 'NONE', airflow_measurement: 'NONE' } });
    expect(run(filterSamples(230, 45), c).outcome).toBe('NOT_APPLICABLE');
  });

  it('declares the data it needs', () => {
    expect(requiredData(r)).toEqual(expect.arrayContaining([{ parameterKey: 'ahu.final_filter.dp', lookbackSeconds: 900 }]));
  });
});

describe('OPERATING_RANGE: AHU supply fan current', () => {
  const r = rule('AHU.SUPPLY_FAN_CURRENT_OUT_OF_RANGE');
  const run = (amps: number) => evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'running_unoccupied', samples: { 'ahu.supply_fan.motor_current': series(10, () => amps) } }, SIM);
  it.each([[8, 'TRIGGERED'], [15, 'NOT_TRIGGERED'], [22, 'TRIGGERED']])('current %s A -> %s', (a, o) => expect(run(a).outcome).toBe(o));
  it('is NOT_EVALUABLE if only one side of the range is approved and the value is inside the known side', () => {
    const c = ahuCtx({ limits: [limit('ahu.supply_fan.motor_current', 'A', { expected_max: 20 })] });
    const e = evaluateRule(r, c, { now: NOW, operatingMode: 'running_unoccupied', samples: { 'ahu.supply_fan.motor_current': series(10, () => 15) } }, SIM);
    expect(e.outcome).toBe('NOT_EVALUABLE');
    expect(e.reasons.join()).toMatch(/LEVEL_NOT_SET/);
  });
  it('still triggers on the known side when the other side is unset', () => {
    const c = ahuCtx({ limits: [limit('ahu.supply_fan.motor_current', 'A', { expected_max: 20 })] });
    const e = evaluateRule(r, c, { now: NOW, operatingMode: 'running_unoccupied', samples: { 'ahu.supply_fan.motor_current': series(10, () => 25) } }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
  });
});

describe('MULTI_PARAMETER + context: AHU supply-air temperature', () => {
  const r = rule('AHU.SAT_DEVIATION_CAPACITY');
  const samples = { 'ahu.supply_air.temperature_deviation': series(10, () => 3), 'ahu.cooling_coil.valve_position': series(10, () => 100) };
  it('triggers when SAT deviates with the valve saturated during occupancy', () => {
    const e = evaluateRule(r, ahuCtx({ contextAttributes: { 'schedule.occupancyState': 'OCCUPIED' } }), { now: NOW, operatingMode: 'running_occupied', samples }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
  });
  it('does not trigger while the valve still has capacity (control issue, not coil capacity)', () => {
    const e = evaluateRule(r, ahuCtx({ contextAttributes: { 'schedule.occupancyState': 'OCCUPIED' } }), { now: NOW, operatingMode: 'running_occupied', samples: { ...samples, 'ahu.cooling_coil.valve_position': series(10, () => 60) } }, SIM);
    expect(e.outcome).toBe('NOT_TRIGGERED');
  });
  it('is NOT_APPLICABLE when occupancy context is unknown', () => {
    const e = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'running_occupied', samples }, SIM);
    expect(e.outcome).toBe('NOT_APPLICABLE');
  });
});

describe('CONDITION_BASED: fan commanded but not proven', () => {
  const r = rule('AHU.FAN_COMMANDED_NOT_PROVEN');
  it('triggers on command=true, status=false', () => {
    const e = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: { 'ahu.supply_fan.command': series(1, () => true), 'ahu.supply_fan.run_status': series(1, () => false) } }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
  });
  it('does not trigger when both agree', () => {
    const e = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'running_occupied', samples: { 'ahu.supply_fan.command': series(1, () => true), 'ahu.supply_fan.run_status': series(1, () => true) } }, SIM);
    expect(e.outcome).toBe('NOT_TRIGGERED');
  });
});

describe('TIME_BASED and RUNTIME_BASED', () => {
  it('filter inspection due after the approved interval since the last ASSURED completion', () => {
    const r = rule('AHU.FILTER_INSPECTION_DUE');
    const due = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {}, maintenanceHistory: { 'AHU.REQ.FILTER_INSPECT_REPLACE': { lastAssuredAt: daysBefore(NOW, 100) } } }, SIM);
    const notDue = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {}, maintenanceHistory: { 'AHU.REQ.FILTER_INSPECT_REPLACE': { lastAssuredAt: daysBefore(NOW, 10) } } }, SIM);
    expect(due.outcome).toBe('TRIGGERED');
    expect(notDue.outcome).toBe('NOT_TRIGGERED');
  });
  it('falls back to commissioning date, and is NOT_EVALUABLE with neither', () => {
    const r = rule('AHU.FILTER_INSPECTION_DUE');
    expect(evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {}, commissionedAt: daysBefore(NOW, 200) }, SIM).outcome).toBe('TRIGGERED');
    expect(evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {} }, SIM).outcome).toBe('NOT_EVALUABLE');
  });
  it('runtime-based fan inspection', () => {
    const r = rule('AHU.FAN_MOTOR_INSPECTION_RUNTIME_DUE');
    const e = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'running_occupied', samples: {}, maintenanceHistory: { 'AHU.REQ.FAN_MOTOR_INSPECT': { runtimeHoursSince: 2100 } } }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
    const unknown = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'running_occupied', samples: {} }, SIM);
    expect(unknown.outcome).toBe('NOT_EVALUABLE');
  });
});

describe('CHW pump vibration: threshold, hysteresis, trend', () => {
  const pumpCtx = ctx(
    'CHW_PUMP',
    { speed_control: 'VFD', bearing_lubrication: 'GREASE', suction_fitting: 'NONE', flow_measurement: 'NONE' },
    [limit('chwp.vibration.pump_bearing', 'mm/s', { expected_max: 3, warning_high: 4.5 }), limit('chwp.suction.pressure', 'kPa', { warning_low: 50 })],
    [setting('assessment.vibration.max_trend_per_hour', 0.005, 'mm/s/h')],
  );
  const vib = (v: number, end = NOW) => ({ 'chwp.vibration.pump_bearing': series(10, () => v, { end }) });
  const r = rule('CHWP.VIBRATION_HIGH');

  it('raises only after persistence, holds through missing data, clears only below the clear limit', () => {
    const t0 = NOW;
    const t1 = new Date(Date.parse(t0) + 10 * 60_000).toISOString();
    const t2 = new Date(Date.parse(t0) + 16 * 60_000).toISOString();
    const t3 = new Date(Date.parse(t0) + 30 * 60_000).toISOString();
    const t4 = new Date(Date.parse(t0) + 40 * 60_000).toISOString();
    const t5 = new Date(Date.parse(t0) + 50 * 60_000).toISOString();

    let s = INITIAL_ANOMALY_STATE;
    const step = (now: string, samples: Record<string, ReturnType<typeof series>>) => {
      const input = { now, operatingMode: 'running', samples };
      const e = evaluateRule(r, pumpCtx, input, SIM);
      const res = advanceAnomalyState(s, e, r, evaluateClearCondition(r, pumpCtx, input));
      s = res.state;
      return res.transition;
    };
    expect(step(t0, vib(5, t0))).toBe('PENDING_STARTED');
    expect(step(t1, vib(5, t1))).toBe('NONE'); // 10 min < 15 min persistence
    expect(step(t2, vib(5, t2))).toBe('RAISED');
    expect(step(t3, {})).toBe('NONE'); // data lost: anomaly NOT cleared
    expect(s.phase).toBe('ACTIVE');
    expect(s.unknownSince).toBe(t3);
    expect(step(t4, vib(3.5, t4))).toBe('NONE'); // below warning but above clear level: hysteresis
    expect(s.phase).toBe('ACTIVE');
    expect(step(t5, vib(2.5, t5))).toBe('CLEARED');
  });

  it('abandons a pending episode that does not persist', () => {
    const e1 = evaluateRule(r, pumpCtx, { now: NOW, operatingMode: 'running', samples: vib(5) }, SIM);
    const a = advanceAnomalyState(INITIAL_ANOMALY_STATE, e1, r);
    const later = new Date(Date.parse(NOW) + 5 * 60_000).toISOString();
    const e2 = evaluateRule(r, pumpCtx, { now: later, operatingMode: 'running', samples: vib(2, later) }, SIM);
    expect(advanceAnomalyState(a.state, e2, r).transition).toBe('PENDING_ABANDONED');
  });

  it('TREND: triggers on a sustained rising slope above the approved rate', () => {
    const tr = rule('CHWP.VIBRATION_RISING_TREND');
    const rising = { 'chwp.vibration.pump_bearing': series(7 * 24, (i) => 2 + i * 0.01, { stepSeconds: 3600 }) };
    const flat = { 'chwp.vibration.pump_bearing': series(7 * 24, () => 2, { stepSeconds: 3600 }) };
    const e = evaluateRule(tr, pumpCtx, { now: NOW, operatingMode: 'running', samples: rising }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
    expect(e.observed['vib.slopePerHour']!.value).toBeCloseTo(0.01, 6);
    expect(evaluateRule(tr, pumpCtx, { now: NOW, operatingMode: 'running', samples: flat }, SIM).outcome).toBe('NOT_TRIGGERED');
    const sparse = { 'chwp.vibration.pump_bearing': series(20, (i) => 2 + i, { stepSeconds: 3600 }) };
    expect(evaluateRule(tr, pumpCtx, { now: NOW, operatingMode: 'running', samples: sparse }, SIM).outcome).toBe('NOT_EVALUABLE');
  });

  it('suction pressure low uses warning_low', () => {
    const sr = rule('CHWP.SUCTION_PRESSURE_LOW');
    const e = evaluateRule(sr, pumpCtx, { now: NOW, operatingMode: 'running', samples: { 'chwp.suction.pressure': series(5, () => 40) } }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
  });
});
