import {
  evaluateRule, occupancyAt, procedureOutput, recommendationPriority, requiredHistory, scheduleStateAt, triggerKindForRule, usageFromSamples,
  type AssetEventInput, type ScheduleInput,
} from '../src';
import { ctx, daysBefore, minutesBefore, NOW, procedureFor, rule, series, setting } from './helpers';

// TEST FIXTURES ONLY: every number here is arbitrary (see helpers.ts).
const SIM = { allowUnapprovedRule: true };
const pumpCtx = (settings = [setting('maintenance.bearing_inspection.start_cycles', 100, 'count')]) =>
  ctx('CHW_PUMP', { speed_control: 'VFD', bearing_lubrication: 'GREASE', suction_fitting: 'NONE', flow_measurement: 'NONE' }, [], settings);
const ahuCtx = () => ctx('AHU', { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' }, [], []);
const ev = (id: string, eventType: AssetEventInput['eventType'], occurredAt: string, componentType: string | null = null): AssetEventInput => ({ id, eventType, occurredAt, componentType });

describe('EVENT_BASED rules', () => {
  const r = rule('AHU.FAN_DRIVE_COMPONENT_REPLACED');
  const history = { 'AHU.REQ.FAN_MOTOR_INSPECT': { lastAssuredAt: daysBefore(NOW, 30) } };

  it('trigger on a matching event after the last assured completion, citing the event', () => {
    const e = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {}, maintenanceHistory: history, events: [ev('e1', 'COMPONENT_REPLACED', daysBefore(NOW, 2), 'BELT_DRIVE')] }, SIM);
    expect(e.outcome).toBe('TRIGGERED');
    expect(e.eventsUsed.map((x) => x.id)).toEqual(['e1']);
    expect(e.explanation).toContain('COMPONENT_REPLACED (BELT_DRIVE)');
  });
  it('ignore events before the last assured completion, of other types, of other components, or in the future', () => {
    const events = [
      ev('old', 'COMPONENT_REPLACED', daysBefore(NOW, 40), 'BELT_DRIVE'),
      ev('type', 'EQUIPMENT_FAULT', daysBefore(NOW, 1), 'BELT_DRIVE'),
      ev('comp', 'COMPONENT_REPLACED', daysBefore(NOW, 1), 'FILTER_BANK'),
      ev('none', 'COMPONENT_REPLACED', daysBefore(NOW, 1), null),
      ev('future', 'COMPONENT_REPLACED', new Date(Date.parse(NOW) + 3600_000).toISOString(), 'MOTOR'),
    ];
    const e = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {}, maintenanceHistory: history, events }, SIM);
    expect(e.outcome).toBe('NOT_TRIGGERED');
    expect(e.eventsUsed).toEqual([]);
  });
  it('clear once the requirement is assured after the event', () => {
    const events = [ev('e1', 'COMPONENT_REPLACED', daysBefore(NOW, 5), 'MOTOR')];
    const e = evaluateRule(r, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {}, maintenanceHistory: { 'AHU.REQ.FAN_MOTOR_INSPECT': { lastAssuredAt: daysBefore(NOW, 1) } }, events }, SIM);
    expect(e.outcome).toBe('NOT_TRIGGERED');
  });
  it('count every event when never assured and no commissioning date; NOT_EVALUABLE when events are unavailable', () => {
    const f = rule('AHU.FAN_FAULT_OR_ABNORMAL_SHUTDOWN');
    expect(evaluateRule(f, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {}, events: [ev('x', 'ABNORMAL_SHUTDOWN', daysBefore(NOW, 400))] }, SIM).outcome).toBe('TRIGGERED');
    const u = evaluateRule(f, ahuCtx(), { now: NOW, operatingMode: 'off', samples: {} }, SIM);
    expect(u.outcome).toBe('NOT_EVALUABLE');
    expect(u.reasons.join()).toContain('asset events not available');
  });
  it('commissioning baseline: COMMISSIONED after the last assured performance inspection', () => {
    const c = rule('CHWP.COMMISSIONING_BASELINE_DUE');
    expect(evaluateRule(c, pumpCtx(), { now: NOW, operatingMode: 'off', samples: {}, events: [ev('c', 'COMMISSIONED', daysBefore(NOW, 3))] }, SIM).outcome).toBe('TRIGGERED');
  });
  it('requiredHistory reports events, runtime and cycle needs', () => {
    expect(requiredHistory(r)).toEqual({ runtime: [], cycles: [], events: true });
    expect(requiredHistory(rule('CHWP.BEARING_INSPECTION_START_CYCLES_DUE'))).toEqual({ runtime: [], cycles: [{ requirementKey: 'CHWP.REQ.PUMP_BEARING_INSPECT' }], events: false });
    expect(requiredHistory(rule('CHWP.BEARING_INSPECTION_RUNTIME_DUE')).runtime).toEqual(['CHWP.REQ.PUMP_BEARING_INSPECT']);
  });
});

describe('CYCLE_BASED and RUNTIME_BASED with incomplete telemetry', () => {
  const r = rule('CHWP.BEARING_INSPECTION_START_CYCLES_DUE');
  const key = 'CHWP.REQ.PUMP_BEARING_INSPECT|chwp.run_status';
  const run = (count: number, complete: boolean, settings?: ReturnType<typeof setting>[]) =>
    evaluateRule(r, pumpCtx(settings), { now: NOW, operatingMode: 'off', samples: {}, runStatusKey: 'chwp.run_status', cycles: { [key]: { count, complete } } }, SIM);

  it('complete counts compare normally', () => {
    expect(run(120, true).outcome).toBe('TRIGGERED');
    expect(run(80, true).outcome).toBe('NOT_TRIGGERED');
  });
  it('a lower bound that already reaches the interval triggers; one that does not is NOT_EVALUABLE', () => {
    expect(run(120, false).outcome).toBe('TRIGGERED');
    const u = run(80, false);
    expect(u.outcome).toBe('NOT_EVALUABLE');
    expect(u.reasons.join()).toContain('lower bound');
  });
  it('NOT_EVALUABLE without an approved interval or without a count', () => {
    expect(run(120, true, []).outcome).toBe('NOT_EVALUABLE');
    expect(evaluateRule(r, pumpCtx(), { now: NOW, operatingMode: 'off', samples: {}, runStatusKey: 'chwp.run_status' }, SIM).outcome).toBe('NOT_EVALUABLE');
  });
  it('runtime: a lower bound below the interval is NOT_EVALUABLE, above it TRIGGERED', () => {
    const rt = rule('CHWP.BEARING_INSPECTION_RUNTIME_DUE');
    const c = pumpCtx([setting('maintenance.bearing_inspection.runtime_hours', 1000, 'h')]);
    const at = (h: number, complete: boolean) => evaluateRule(rt, c, { now: NOW, operatingMode: 'off', samples: {}, maintenanceHistory: { 'CHWP.REQ.PUMP_BEARING_INSPECT': { runtimeHoursSince: h, runtimeComplete: complete } } }, SIM).outcome;
    expect(at(1200, false)).toBe('TRIGGERED');
    expect(at(800, false)).toBe('NOT_EVALUABLE');
    expect(at(800, true)).toBe('NOT_TRIGGERED');
  });
});

describe('usageFromSamples', () => {
  const from = minutesBefore(NOW, 60);
  it('runtime and starts from a complete run-status series', () => {
    // 60 one-minute samples: off for 10, on for 20, off for 10, on for 20.
    const s = series(61, (i) => (i >= 10 && i < 30) || i >= 40, { stepSeconds: 60 });
    const u = usageFromSamples(s, from, NOW, 120);
    expect(u.starts).toBe(2);
    expect(u.runtimeSeconds).toBe(40 * 60);
    expect(u.complete).toBe(true);
  });
  it('gaps longer than the allowance are missing, making the result a lower bound', () => {
    const s = [...series(5, () => true, { end: minutesBefore(NOW, 50) }), ...series(5, () => true)];
    const u = usageFromSamples(s, from, NOW, 120);
    expect(u.complete).toBe(false);
    expect(u.missingSeconds).toBeGreaterThan(0);
    expect(u.runtimeSeconds).toBeLessThan(60 * 60);
  });
  it('no samples: nothing counted and incomplete; BAD samples are ignored', () => {
    expect(usageFromSamples([], from, NOW, 120)).toMatchObject({ starts: 0, runtimeSeconds: 0, complete: false });
    const bad = series(61, (i) => i % 2 === 0, { quality: 'BAD' });
    expect(usageFromSamples(bad, from, NOW, 120).starts).toBe(0);
  });
});

describe('occupancy from schedules', () => {
  // 2026-12-01 is a Tuesday; 12:00Z is 12:00 in UTC and 13:00 in Europe/Paris.
  const office: ScheduleInput = { timezone: 'Europe/Paris', rules: [{ daysOfWeek: [1, 2, 3, 4, 5], startTime: '07:00', endTime: '19:00', occupancyState: 'OCCUPIED' }], exceptions: [] };
  it('weekday rule in the schedule time zone', () => {
    expect(scheduleStateAt(office, NOW)).toBe('OCCUPIED');
    expect(scheduleStateAt(office, '2026-12-01T19:30:00.000Z')).toBe('UNOCCUPIED');
    expect(scheduleStateAt(office, '2026-12-05T12:00:00.000Z')).toBe('UNOCCUPIED');
  });
  it('exceptions win, all day or for their hours', () => {
    expect(scheduleStateAt({ ...office, exceptions: [{ date: '2026-12-01', occupancyState: 'HOLIDAY' }] }, NOW)).toBe('HOLIDAY');
    expect(scheduleStateAt({ ...office, exceptions: [{ date: '2026-12-01', startTime: '15:00', endTime: '18:00', occupancyState: 'SETBACK' }] }, NOW)).toBe('OCCUPIED');
  });
  it('overnight rules belong to the starting day', () => {
    const night: ScheduleInput = { timezone: 'UTC', rules: [{ daysOfWeek: [1], startTime: '22:00', endTime: '06:00', occupancyState: 'OCCUPIED' }], exceptions: [] };
    expect(scheduleStateAt(night, '2026-12-01T03:00:00.000Z')).toBe('OCCUPIED'); // Tuesday 03:00, Monday's shift
    expect(scheduleStateAt(night, '2026-12-02T03:00:00.000Z')).toBe('UNOCCUPIED');
  });
  it('several schedules: the most demanding state; none: unknown', () => {
    const closed: ScheduleInput = { timezone: 'UTC', rules: [], exceptions: [] };
    expect(occupancyAt([closed, office], NOW)).toBe('OCCUPIED');
    expect(occupancyAt([], NOW)).toBeNull();
  });
});

describe('context-aware priority', () => {
  it('severity gives the base; criticality only raises it, with reasons', () => {
    expect(recommendationPriority({ severity: 'WARNING' }).priority).toBe('NORMAL');
    expect(recommendationPriority({ severity: 'WARNING' }).reasons.join()).toContain('not assessed');
    expect(recommendationPriority({ severity: 'WARNING', assetCriticality: 'HIGH' }).priority).toBe('HIGH');
    expect(recommendationPriority({ severity: 'CRITICAL', assetCriticality: 'HIGH' }).priority).toBe('HIGH');
    expect(recommendationPriority({ severity: 'CRITICAL', areaCriticality: 'CRITICAL' }).priority).toBe('EMERGENCY');
    expect(recommendationPriority({ severity: 'INFO', assetCriticality: 'LOW', areaCriticality: 'MEDIUM' }).priority).toBe('LOW');
    expect(recommendationPriority({ severity: 'CRITICAL', assetCriticality: 'LOW' }).priority).toBe('HIGH');
    const r = recommendationPriority({ severity: 'INFO', assetCriticality: 'MEDIUM', areaCriticality: 'CRITICAL' });
    expect(r).toEqual({ priority: 'NORMAL', reasons: ['INFO severity: LOW', 'served area criticality CRITICAL: raised LOW → NORMAL'] });
  });
  it('trigger kind follows the rule type', () => {
    expect(triggerKindForRule('EVENT_BASED')).toBe('EVENT_BASED');
    expect(triggerKindForRule('CYCLE_BASED')).toBe('CYCLE_BASED');
    expect(triggerKindForRule('THRESHOLD')).toBe('RULE');
  });
});

describe('requirement output from a procedure', () => {
  it('measurements, evidence and safety for the asset configuration', () => {
    const p = procedureFor('AHU.PROC.FAN_MOTOR');
    const belt = procedureOutput(p, { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' });
    const direct = procedureOutput(p, { fan_drive: 'DIRECT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' });
    expect(belt.measurements.length).toBeGreaterThan(0);
    expect(belt.measurements.every((m) => m.unit && m.phase)).toBe(true);
    expect(belt.safety.safetyGateSteps.length).toBeGreaterThan(0);
    expect(belt.evidence.length).toBeGreaterThan(0);
    // Belt-drive steps only appear for belt-driven fans.
    expect(belt.measurements.length + belt.evidence.length).toBeGreaterThanOrEqual(direct.measurements.length + direct.evidence.length);
  });
});
