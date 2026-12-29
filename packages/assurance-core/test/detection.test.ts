import type { EngineeringRule } from '@tscrm/assurance-contracts';
import {
  assessSensorHealth,
  classifyRule,
  detectionReadiness,
  determineOperatingMode,
  evaluateRule,
  evaluateSeverity,
  instrumentationFindings,
  type AssetParameterInfo,
  type SensorPointInput,
} from '../src';
import { ctx, limit, minutesBefore, NOW, rule, RULES, series, setting, TEMPLATES } from './helpers';

// TEST FIXTURES ONLY: every number below exercises a logic path; none is an engineering value.
const SIM = { allowUnapprovedRule: true };

const quantities = (equipmentType: string): Record<string, string> =>
  Object.fromEntries(TEMPLATES[equipmentType]!.parameters.map((p) => [p.key, p.quantity]));
const AHU_Q = quantities('AHU');
const PUMP_Q = quantities('CHW_PUMP');

const AHU_CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };
const ahu = (limits = [limit('ahu.final_filter.dp', 'Pa', { warning_high: 200, critical_high: 250 })], settings = [setting('assessment.filter_dp.min_fan_frequency', 40, 'Hz')]) =>
  ctx('AHU', AHU_CONFIG, limits, settings);

const params = (q: Record<string, string>, mapped: string[], derived: Record<string, string[]> = {}): AssetParameterInfo[] =>
  Object.entries(q).map(([parameterKey, quantity]) => ({ parameterKey, quantity, mapped: mapped.includes(parameterKey), derivedFrom: derived[parameterKey] ?? null }));

/** Final-filter rule with a CRITICAL escalation on the approved critical_high level. */
const filterWithEscalation = (): EngineeringRule => ({
  ...rule('AHU.FILTER_FINAL_DP_HIGH'),
  escalation: [{ severity: 'CRITICAL', label: 'at or above critical_high', condition: { compare: { left: { input: 'ffdp' }, op: 'gte', right: { limit: { level: 'critical_high' } } } } }],
});
const filterSamples = (ffdp: number, freq = 45) => ({
  'ahu.final_filter.dp': series(15, () => ffdp),
  'ahu.supply_fan.output_frequency': series(15, () => freq),
});

describe('classification', () => {
  it('derives category from the quantity of the parameter compared against a limit', () => {
    const c = classifyRule(rule('AHU.FILTER_FINAL_DP_HIGH'), AHU_Q);
    expect(c.category).toBe('DIFFERENTIAL_PRESSURE');
    expect(c.detectionMethod).toBe('THRESHOLD');
    expect(c.subjectParameterKeys).toEqual(['ahu.final_filter.dp']);
    expect(c.parameterKeys).toEqual(['ahu.final_filter.dp', 'ahu.supply_fan.output_frequency']);
  });

  it('classifies every content rule deterministically', () => {
    const got = Object.fromEntries(Object.values(RULES).map((r) => [r.ruleKey, classifyRule(r, { ...AHU_Q, ...PUMP_Q })]));
    expect(got['CHWP.VIBRATION_HIGH']!.category).toBe('VIBRATION');
    expect(got['CHWP.VIBRATION_RISING_TREND']).toMatchObject({ category: 'VIBRATION', detectionMethod: 'TREND' });
    expect(got['CHWP.DP_OUT_OF_APPROVED_WINDOW']).toMatchObject({ category: 'DIFFERENTIAL_PRESSURE', detectionMethod: 'THRESHOLD' });
    expect(got['CHWP.SUCTION_PRESSURE_LOW']!.category).toBe('PRESSURE');
    expect(got['AHU.SUPPLY_FAN_CURRENT_OUT_OF_RANGE']!.category).toBe('ELECTRICAL');
    expect(got['AHU.SAT_DEVIATION_CAPACITY']).toMatchObject({ category: 'TEMPERATURE', detectionMethod: 'MULTI_PARAMETER' });
    expect(got['AHU.FAN_COMMANDED_NOT_PROVEN']).toMatchObject({ category: 'OPERATING_BEHAVIOUR', detectionMethod: 'CONDITION' });
    expect(got['AHU.FILTER_INSPECTION_DUE']).toMatchObject({ category: 'MAINTENANCE_DUE', detectionMethod: 'MAINTENANCE_SCHEDULE' });
    expect(got['CHWP.FAULT_OR_ABNORMAL_SHUTDOWN']).toMatchObject({ category: 'EQUIPMENT_EVENT', detectionMethod: 'EVENT' });
  });

  it('an explicit classification on the rule wins', () => {
    const r = { ...rule('CHWP.DP_OUT_OF_APPROVED_WINDOW'), classification: { category: 'PERFORMANCE_DEGRADATION' as const } };
    expect(classifyRule(r, PUMP_Q)).toMatchObject({ category: 'PERFORMANCE_DEGRADATION', detectionMethod: 'THRESHOLD' });
  });

  it('does not guess when compared parameters disagree on quantity', () => {
    const r: EngineeringRule = {
      ...rule('CHWP.VIBRATION_HIGH'),
      inputs: [...rule('CHWP.VIBRATION_HIGH').inputs, { alias: 'bt', parameterKey: 'chwp.bearing_temperature.pump', aggregation: 'LATEST', maxAgeSeconds: 300 }],
      condition: { all: [rule('CHWP.VIBRATION_HIGH').condition, { compare: { left: { input: 'bt' }, op: 'gte', right: { limit: { level: 'warning_high' } } } }] },
    };
    const c = classifyRule(r, PUMP_Q);
    expect(c.category).toBe('UNKNOWN_CONDITION');
    expect(c.basis).toMatch(/set classification.category/);
  });
});

describe('operating state', () => {
  const base = { now: NOW, settleSeconds: 300, maintenanceOverride: false, runningSince: minutesBefore(NOW, 60) };
  it('reports UNKNOWN, not STOPPED, when run status is missing', () => {
    expect(determineOperatingMode('CHW_PUMP', { ...base, command: true, runStatus: null })).toMatchObject({ mode: 'off', state: 'UNKNOWN' });
  });
  it('separates stopped, starting, stopping, running and maintenance without changing the mode', () => {
    expect(determineOperatingMode('CHW_PUMP', { ...base, command: false, runStatus: false }).state).toBe('STOPPED');
    expect(determineOperatingMode('CHW_PUMP', { ...base, command: true, runStatus: false }).state).toBe('STARTING');
    expect(determineOperatingMode('CHW_PUMP', { ...base, command: true, runStatus: true, runningSince: minutesBefore(NOW, 1) })).toMatchObject({ mode: 'start_up', state: 'STARTING' });
    expect(determineOperatingMode('CHW_PUMP', { ...base, command: false, runStatus: true })).toMatchObject({ mode: 'running', state: 'STOPPING' });
    expect(determineOperatingMode('CHW_PUMP', { ...base, command: true, runStatus: true })).toMatchObject({ mode: 'running', state: 'RUNNING' });
    expect(determineOperatingMode('CHW_PUMP', { ...base, command: true, runStatus: true, maintenanceOverride: true }).state).toBe('MAINTENANCE');
  });
  it('makes a mode-restricted rule NOT_EVALUABLE (not NOT_APPLICABLE) when the state is UNKNOWN', () => {
    const e = evaluateRule(rule('AHU.FILTER_FINAL_DP_HIGH'), ahu(), { now: NOW, operatingMode: 'off', operatingState: 'UNKNOWN', samples: filterSamples(230) }, SIM);
    expect(e.outcome).toBe('NOT_EVALUABLE');
    expect(e.reasons[0]).toMatch(/operating state UNKNOWN/);
  });
  it('keeps NOT_APPLICABLE for a known stopped unit and for configuration mismatches', () => {
    expect(evaluateRule(rule('AHU.FILTER_FINAL_DP_HIGH'), ahu(), { now: NOW, operatingMode: 'off', operatingState: 'STOPPED', samples: filterSamples(230) }, SIM).outcome).toBe('NOT_APPLICABLE');
    const fixed = ctx('AHU', { ...AHU_CONFIG, fan_speed_control: 'FIXED' }, [], []);
    expect(evaluateRule(rule('AHU.FILTER_FINAL_DP_HIGH'), fixed, { now: NOW, operatingMode: 'off', operatingState: 'UNKNOWN', samples: {} }, SIM).outcome).toBe('NOT_APPLICABLE');
  });
  it('does not affect rules without operating-mode restrictions', () => {
    const e = evaluateRule(rule('AHU.FAN_COMMANDED_NOT_PROVEN'), ahu(), { now: NOW, operatingMode: 'off', operatingState: 'UNKNOWN', samples: { 'ahu.supply_fan.command': series(1, () => true), 'ahu.supply_fan.run_status': series(1, () => false) } }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
  });
});

describe('severity escalation within one rule', () => {
  const input = (ffdp: number) => ({ now: NOW, operatingMode: 'running_occupied', samples: filterSamples(ffdp) });
  it('keeps the base severity between warning and critical', () => {
    const r = filterWithEscalation();
    expect(evaluateRule(r, ahu(), input(220), SIM).outcome).toBe('TRIGGERED');
    expect(evaluateSeverity(r, ahu(), input(220))).toMatchObject({ severity: 'WARNING', escalatedBy: null, unknown: [] });
  });
  it('escalates to CRITICAL at the approved critical limit and records the limit used', () => {
    const s = evaluateSeverity(filterWithEscalation(), ahu(), input(260));
    expect(s.severity).toBe('CRITICAL');
    expect(s.escalatedBy).toBe('at or above critical_high');
    expect(s.limitsUsed['ahu.final_filter.dp.critical_high']?.value).toBe(250);
  });
  it('never escalates on an unapproved or missing critical limit: reported as unknown', () => {
    const noCritical = ahu([limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 })]);
    const s = evaluateSeverity(filterWithEscalation(), noCritical, input(400));
    expect(s.severity).toBe('WARNING');
    expect(s.unknown[0]).toMatch(/critical_high/);
  });
});

describe('detection readiness', () => {
  const mapped = ['ahu.final_filter.dp', 'ahu.supply_fan.output_frequency'];
  it('is READY with approved limit, setting and sensors', () => {
    const r = detectionReadiness(rule('AHU.FILTER_FINAL_DP_HIGH'), ahu(), params(AHU_Q, mapped), { now: NOW, approved: true });
    expect(r.status).toBe('READY');
  });
  it('marks a missing approved limit as requiring engineering configuration, never filled in', () => {
    const r = detectionReadiness(rule('AHU.FILTER_FINAL_DP_HIGH'), ahu([]), params(AHU_Q, mapped), { now: NOW, approved: true });
    expect(r.status).toBe('REQUIRES_ENGINEERING_CONFIGURATION');
    expect(r.gaps).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'LIMIT', key: 'ahu.final_filter.dp.warning_high', blocking: true })]));
  });
  it('reports a missing setting and an unapproved limit set', () => {
    const r = detectionReadiness(rule('AHU.FILTER_FINAL_DP_HIGH'), ahu([limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }, { status: 'IN_REVIEW' })], []), params(AHU_Q, mapped), { now: NOW, approved: true });
    expect(r.gaps.map((g) => g.kind).sort()).toEqual(['LIMIT', 'SETTING']);
    expect(r.gaps.find((g) => g.kind === 'LIMIT')!.detail).toMatch(/NOT_APPROVED/);
  });
  it('reports sensors that are not mapped as requiring instrumentation', () => {
    const r = detectionReadiness(rule('AHU.FILTER_FINAL_DP_HIGH'), ahu(), params(AHU_Q, ['ahu.supply_fan.output_frequency']), { now: NOW, approved: true });
    expect(r.status).toBe('REQUIRES_INSTRUMENTATION');
    expect(r.gaps[0]).toMatchObject({ kind: 'NO_SENSOR', key: 'ahu.final_filter.dp' });
  });
  it('checks the operands of a derived parameter instead of a sensor', () => {
    const pumpCtx = ctx('CHW_PUMP', { speed_control: 'VFD' }, [limit('chwp.differential_pressure', 'kPa', { expected_min: 1, expected_max: 2 })], [setting('assessment.performance.min_frequency', 1, 'Hz')]);
    const r = detectionReadiness(rule('CHWP.DP_OUT_OF_APPROVED_WINDOW'), pumpCtx, params(PUMP_Q, ['chwp.output_frequency', 'chwp.suction.pressure'], { 'chwp.differential_pressure': ['chwp.discharge.pressure', 'chwp.suction.pressure'] }), { now: NOW, approved: true });
    expect(r.gaps.filter((g) => g.kind === 'NO_SENSOR').map((g) => g.key)).toEqual(['chwp.discharge.pressure']);
  });
  it('treats an escalation-only gap as non-blocking', () => {
    const r = detectionReadiness(filterWithEscalation(), ahu([limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 })]), params(AHU_Q, mapped), { now: NOW, approved: true });
    expect(r.status).toBe('READY');
    expect(r.gaps).toEqual([expect.objectContaining({ kind: 'LIMIT', key: 'ahu.final_filter.dp.critical_high', blocking: false })]);
  });
  it('is NOT_APPROVED without a tenant-approved version, and NOT_APPLICABLE on configuration mismatch', () => {
    expect(detectionReadiness(rule('AHU.FILTER_FINAL_DP_HIGH'), ahu(), params(AHU_Q, mapped), { now: NOW, approved: false }).status).toBe('NOT_APPROVED');
    const fixed = ctx('AHU', { ...AHU_CONFIG, fan_speed_control: 'FIXED' }, [], []);
    expect(detectionReadiness(rule('AHU.FILTER_FINAL_DP_HIGH'), fixed, params(AHU_Q, mapped), { now: NOW, approved: true }).status).toBe('NOT_APPLICABLE');
  });
});

describe('sensor and communication health', () => {
  const gw = { id: 'gw-1', serialNumber: 'GW-TEST-1', status: 'ONLINE', lastSeenAt: minutesBefore(NOW, 1) };
  const point = (over: Partial<SensorPointInput> = {}): SensorPointInput => ({
    parameterKey: 'chwp.vibration.pump_bearing',
    dataPointId: 'dp-1',
    externalRef: 'P1/vib',
    dataPointStatus: 'ACTIVE',
    staleAfterSeconds: 600,
    lastMeasuredAt: minutesBefore(NOW, 1),
    window: { good: 10, uncertain: 0, bad: 0, flags: {} },
    gateway: gw,
    calibrationDueAt: null,
    ...over,
  });

  it('OK when fresh usable readings arrive', () => {
    expect(assessSensorHealth(point(), NOW)).toMatchObject({ status: 'OK', category: null });
  });
  it('NO_DATA for a mapped point that never reported', () => {
    expect(assessSensorHealth(point({ lastMeasuredAt: null, window: { good: 0, uncertain: 0, bad: 0, flags: {} } }), NOW)).toMatchObject({ status: 'NO_DATA', category: 'COMMUNICATION_FAULT' });
  });
  it('STALE when the point stopped while the gateway still reports', () => {
    expect(assessSensorHealth(point({ lastMeasuredAt: minutesBefore(NOW, 30) }), NOW)).toMatchObject({ status: 'STALE', category: 'COMMUNICATION_FAULT' });
  });
  it('COMMUNICATION_LOST when the gateway is offline or silent too', () => {
    expect(assessSensorHealth(point({ lastMeasuredAt: minutesBefore(NOW, 30), gateway: { ...gw, status: 'OFFLINE' } }), NOW).status).toBe('COMMUNICATION_LOST');
    expect(assessSensorHealth(point({ lastMeasuredAt: minutesBefore(NOW, 30), gateway: { ...gw, lastSeenAt: minutesBefore(NOW, 30) } }), NOW).status).toBe('COMMUNICATION_LOST');
  });
  it('SENSOR_FAULT when every recent reading is unusable for sensor reasons (impossible value)', () => {
    const f = assessSensorHealth(point({ window: { good: 0, uncertain: 0, bad: 8, flags: { OUT_OF_SENSOR_RANGE: 8 } } }), NOW);
    expect(f).toMatchObject({ status: 'SENSOR_FAULT', category: 'SENSOR_FAULT' });
    expect(f.explanation).toMatch(/OUT_OF_SENSOR_RANGE/);
  });
  it('DATA_QUALITY when readings are unusable for non-sensor reasons (clock)', () => {
    expect(assessSensorHealth(point({ window: { good: 0, uncertain: 0, bad: 3, flags: { FUTURE_TIMESTAMP: 3 } } }), NOW)).toMatchObject({ status: 'DATA_QUALITY', category: 'DATA_QUALITY' });
  });
  it('raises nothing for a mix of good and bad readings (no invented share)', () => {
    expect(assessSensorHealth(point({ window: { good: 5, uncertain: 0, bad: 5, flags: { OUT_OF_SENSOR_RANGE: 5 } } }), NOW).status).toBe('OK');
  });
  it('CALIBRATION_OVERDUE, and nothing for inactive points', () => {
    expect(assessSensorHealth(point({ calibrationDueAt: minutesBefore(NOW, 60 * 24) }), NOW).status).toBe('CALIBRATION_OVERDUE');
    expect(assessSensorHealth(point({ dataPointStatus: 'DISABLED', lastMeasuredAt: null }), NOW).status).toBe('INACTIVE');
  });
  it('groups points silenced by one gateway into one communication finding', () => {
    const silent = { lastMeasuredAt: minutesBefore(NOW, 30), gateway: { ...gw, status: 'OFFLINE' } };
    const findings = [
      assessSensorHealth(point({ ...silent }), NOW),
      assessSensorHealth(point({ ...silent, dataPointId: 'dp-2', parameterKey: 'chwp.bearing_temperature.pump', externalRef: 'P1/bt' }), NOW),
      assessSensorHealth(point({ dataPointId: 'dp-3', parameterKey: 'chwp.suction.pressure', externalRef: 'P1/ps', window: { good: 0, uncertain: 0, bad: 4, flags: { SOURCE_BAD: 4 } } }), NOW),
      assessSensorHealth(point({ dataPointId: 'dp-4' }), NOW),
    ];
    const out = instrumentationFindings(findings);
    expect(out.map((f) => f.subjectKey)).toEqual(['gateway:gw-1:COMMUNICATION_LOST', 'point:dp-3:SENSOR_FAULT']);
    expect(out[0]).toMatchObject({ category: 'COMMUNICATION_FAULT', severity: 'WARNING', parameterKeys: ['chwp.bearing_temperature.pump', 'chwp.vibration.pump_bearing'] });
    expect(out[1]!.recommendedAction).toMatch(/sensor/);
  });
});
