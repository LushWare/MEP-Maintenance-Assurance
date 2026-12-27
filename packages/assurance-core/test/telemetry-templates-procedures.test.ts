import {
  aggregate, assessReading, chainAuditEntry, checkProcedureReadiness, dedupeReadings, deriveSeries, determineOperatingMode, instantiateTemplate,
  parseChecklistMeasurement, readingKey, sealAssuranceRecord, sequenceGaps, slopePerHour, TemplateInstantiationError, toFsmChecklist, verifyAuditChain, verifySeal,
} from '../src';
import { ctx, limit, minutesBefore, NOW, procedureFor, series, setting, TEMPLATES } from './helpers';

describe('telemetry quality', () => {
  const profile = { dataPointId: 'dp1', valueType: 'number' as const, unit: 'Pa', measurementRangeMin: 0, measurementRangeMax: 1000, mapped: true };
  const opts = { receivedAt: NOW, maxFutureSkewSeconds: 60, lateArrivalSeconds: 600, clockSynchronized: true };
  const r = (over = {}) => ({ dataPointId: 'dp1', measuredAt: minutesBefore(NOW, 1), value: 150, unit: 'Pa', ...over });

  it('GOOD for an in-range, mapped, timely reading', () => expect(assessReading(r(), profile, opts).quality).toBe('GOOD'));
  it.each([
    [{ value: 1500 }, 'OUT_OF_SENSOR_RANGE'],
    [{ unit: 'inH2O' }, 'UNIT_MISMATCH'],
    [{ value: null }, 'NULL_VALUE'],
    [{ measuredAt: new Date(Date.parse(NOW) + 3_600_000).toISOString() }, 'FUTURE_TIMESTAMP'],
    [{ sourceQuality: 'BAD' }, 'SOURCE_BAD'],
  ])('BAD for %j', (over, flag) => {
    const a = assessReading(r(over), profile, opts);
    expect(a.quality).toBe('BAD');
    expect(a.flags).toContain(flag);
  });
  it('UNCERTAIN when calibration is overdue or clock unsynchronised', () => {
    expect(assessReading(r(), { ...profile, calibrationDueAt: minutesBefore(NOW, 60 * 24) }, opts).quality).toBe('UNCERTAIN');
    expect(assessReading(r(), profile, { ...opts, clockSynchronized: false }).quality).toBe('UNCERTAIN');
  });
  it('late (buffered) data is still GOOD but flagged', () => {
    const a = assessReading(r({ measuredAt: minutesBefore(NOW, 120) }), profile, opts);
    expect(a.quality).toBe('GOOD');
    expect(a.flags).toContain('LATE_ARRIVAL');
  });
  it('BAD when unmapped', () => expect(assessReading(r(), { ...profile, mapped: false }, opts).quality).toBe('BAD'));
});

describe('telemetry processing', () => {
  it('idempotent dedupe on (dataPointId, measuredAt)', () => {
    const a = { dataPointId: 'dp1', measuredAt: NOW, value: 1, unit: 'Pa' };
    const { fresh, duplicates } = dedupeReadings([a, { ...a }, { ...a, dataPointId: 'dp2' }], new Set([readingKey('dp2', NOW)]));
    expect(fresh).toHaveLength(1);
    expect(duplicates).toHaveLength(2);
  });
  it('sequence gaps', () => expect(sequenceGaps([1, 2, 5, 6, 9])).toEqual([{ from: 3, to: 4 }, { from: 7, to: 8 }]));
  it('AVG ignores BAD samples; UNCERTAIN only when accepted', () => {
    const s = [...series(5, () => 10), ...series(5, () => 1000, { quality: 'BAD' }), ...series(5, () => 50, { quality: 'UNCERTAIN' })];
    const strict = aggregate(s, { aggregation: 'AVG', windowSeconds: 600, maxAgeSeconds: 300 }, NOW);
    expect(strict.ok && strict.value).toBe(10);
    const lax = aggregate(s, { aggregation: 'AVG', windowSeconds: 600, maxAgeSeconds: 300, acceptUncertainQuality: true }, NOW);
    expect(lax.ok && lax.value).toBe(30);
  });
  it('slope per hour', () => expect(slopePerHour(series(10, (i) => i * 2, { stepSeconds: 3600 }).map((s) => ({ measuredAt: s.measuredAt, value: s.value as number })))).toBeCloseTo(2));
  it('derived series takes the worse quality of its operands', () => {
    const a = series(3, () => 13, { stepSeconds: 60 });
    const b = series(3, () => 12, { stepSeconds: 60, quality: 'UNCERTAIN' });
    const d = deriveSeries('difference', a, b, 30);
    expect(d.map((x) => x.value)).toEqual([1, 1, 1]);
    expect(d.every((x) => x.quality === 'UNCERTAIN')).toBe(true);
  });
});

describe('operating mode', () => {
  const base = { now: NOW, command: true, runStatus: true, runningSince: minutesBefore(NOW, 60), settleSeconds: 600, maintenanceOverride: false };
  it('running_occupied after settle time', () => expect(determineOperatingMode('AHU', { ...base, occupancy: 'OCCUPIED' }).mode).toBe('running_occupied'));
  it('start_up inside settle time', () => expect(determineOperatingMode('AHU', { ...base, runningSince: minutesBefore(NOW, 2) }).mode).toBe('start_up'));
  it('unconfigured settle time keeps the unit in start_up (suppresses condition rules)', () =>
    expect(determineOperatingMode('CHW_PUMP', { ...base, settleSeconds: null }).mode).toBe('start_up'));
  it('maintenance override wins', () => expect(determineOperatingMode('CHW_PUMP', { ...base, maintenanceOverride: true }).mode).toBe('maintenance'));
  it('unknown run status is off', () => expect(determineOperatingMode('CHW_PUMP', { ...base, runStatus: null }).mode).toBe('off'));
});

describe('template instantiation', () => {
  const ahu = TEMPLATES['AHU']!;
  it('instantiates with every limit and setting UNCONFIGURED', () => {
    const r = instantiateTemplate(ahu, { fan_drive: 'DIRECT', fan_speed_control: 'EC', heating: 'NONE' });
    expect(r.parameters.filter((p) => p.limitsPolicy === 'REQUIRES_APPROVAL').every((p) => p.limitStatus === 'UNCONFIGURED')).toBe(true);
    expect(r.settings.every((s) => s.status === 'UNCONFIGURED')).toBe(true);
    expect(r.mandatorySlotKeys.length).toBeGreaterThan(0);
  });
  it('configuration selects components and sensor slots', () => {
    const belt = instantiateTemplate(ahu, { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE' });
    const direct = instantiateTemplate(ahu, { fan_drive: 'DIRECT', fan_speed_control: 'VFD', heating: 'NONE' });
    expect(belt.components.map((c) => c.componentType)).not.toEqual(direct.components.map((c) => c.componentType));
    expect(belt.mandatorySlotKeys).not.toEqual(direct.mandatorySlotKeys);
  });
  it('rejects invalid configuration values', () => {
    expect(() => instantiateTemplate(ahu, { fan_drive: 'HYDRAULIC' })).toThrow(TemplateInstantiationError);
  });
  it('pump template instantiates', () => {
    const r = instantiateTemplate(TEMPLATES['CHW_PUMP']!, { speed_control: 'VFD', bearing_lubrication: 'GREASE' });
    expect(r.parameters.map((p) => p.key)).toContain('chwp.differential_pressure');
  });
});

describe('procedure readiness and FSM checklist', () => {
  const proc = procedureFor('AHU.PROC.FILTER');
  const cfg = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };

  it('a procedure cannot be issued while OEM values, limits or settings are missing', () => {
    const r = checkProcedureReadiness(proc, ctx('AHU', cfg, [], []), NOW);
    expect(r.issuable).toBe(false);
    const kinds = new Set(r.gaps.map((g) => g.kind));
    expect(kinds).toEqual(new Set(['PROCEDURE_NOT_APPROVED', 'OEM_VALUE', 'LIMIT', 'SETTING']));
  });

  it('becomes issuable (in simulation) once everything is recorded, verified and approved', () => {
    const specs = (proc.oemValuesRequired ?? []).map((o) => ({ key: o.key, value: 'recorded', verified: true }));
    const c = ctx(
      'AHU', cfg,
      [limit('ahu.final_filter.dp', 'Pa', { warning_high: 1 }), limit('ahu.prefilter.dp', 'Pa', { warning_high: 1 }), limit('ahu.supply_fan.motor_current', 'A', { expected_max: 1 })],
      ['verification.filter_dp.min_reduction_percent', 'assessment.operating_point.frequency_tolerance', 'verification.post_telemetry_window_seconds'].map((k) => setting(k, 1, 'x')),
      { specifications: specs },
    );
    const r = checkProcedureReadiness(proc, c, NOW, { allowUnapprovedProcedure: true });
    expect(r.gaps.filter((g) => g.blocking)).toEqual([]);
    expect(r.issuable).toBe(true);
  });

  it('an unverified OEM value is still a gap', () => {
    const specs = (proc.oemValuesRequired ?? []).map((o) => ({ key: o.key, value: 'x', verified: false }));
    const r = checkProcedureReadiness(proc, ctx('AHU', cfg, [], [], { specifications: specs }), NOW);
    expect(r.gaps.filter((g) => g.kind === 'OEM_VALUE').every((g) => /not verified/.test(g.detail))).toBe(true);
  });

  it('maps to FSM JobTemplateTask shape with safety notes and photo flags', () => {
    const tasks = toFsmChecklist(proc, cfg);
    expect(tasks[0]!.taskOrder).toBe(1);
    expect(tasks.find((t) => t.assuranceStepKey === 'iso.loto')!.safetyNote).toBeTruthy();
    expect(tasks.find((t) => t.assuranceStepKey === 'exec.after_photo')!.photoRequired).toBe(true);
    expect(tasks.find((t) => t.assuranceStepKey === 'pre.ff_dp')!.description).toMatch(/pre\.ff_dp=<number> Pa/);
  });

  it('parses measurements from FSM task notes strictly', () => {
    expect(parseChecklistMeasurement('pre.ff_dp=212 Pa', 'pre.ff_dp', 'Pa')).toEqual({ value: 212, unit: 'Pa' });
    expect(parseChecklistMeasurement('pre.ff_dp=0.85 inH2O', 'pre.ff_dp', 'Pa')).toBeNull();
    expect(parseChecklistMeasurement('pre.ff_dp=1 Pa pre.ff_dp=2 Pa', 'pre.ff_dp', 'Pa')).toBeNull();
    expect(parseChecklistMeasurement('about 200', 'pre.ff_dp', 'Pa')).toBeNull();
  });
});

describe('record sealing and audit chain', () => {
  it('rejects a snapshot that does not conform to the record schema', () => {
    expect(() => sealAssuranceRecord({ recordNumber: 'nope' })).toThrow(/does not conform/);
  });
  it('audit chain detects tampering', () => {
    const e1 = { action: 'LIMIT_APPROVED', by: 'eng-1' };
    const e2 = { action: 'RULE_APPROVED', by: 'eng-1' };
    const h1 = chainAuditEntry(null, e1);
    const h2 = chainAuditEntry(h1, e2);
    expect(verifyAuditChain([{ entry: e1, entryHash: h1 }, { entry: e2, entryHash: h2 }]).valid).toBe(true);
    expect(verifyAuditChain([{ entry: { ...e1, by: 'tech-1' }, entryHash: h1 }, { entry: e2, entryHash: h2 }])).toEqual({ valid: false, brokenAt: 0 });
  });
  it('verifySeal is key-order independent', () => {
    // canonical JSON sorts keys, so semantically equal snapshots hash equally
    const { canonicalJson } = jest.requireActual('@tscrm/assurance-contracts');
    const crypto = jest.requireActual('crypto');
    const h = crypto.createHash('sha256').update(canonicalJson({ a: 1, b: 2 })).digest('hex');
    expect(verifySeal({ b: 2, a: 1 }, h)).toBe(true);
  });
});
