import {
  checkPostMaintenancePolicy,
  effectivePostMaintenanceWindow,
  observeRecovery,
  recurrenceAfterMaintenance,
  resolutionByMaintenanceAllowed,
  tallyEvaluation,
  type RecoveryInput,
} from '../src';
import type { PostMaintenancePolicyDocument } from '@tscrm/assurance-contracts';

const T0 = new Date('2027-01-01T10:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const window = { observationWindowSeconds: 3600, minEvaluations: 3, minEvaluableShare: 0.5, recurrenceWindowSeconds: 86_400 };
const input = (over: Partial<RecoveryInput> = {}): RecoveryInput => ({
  now: at(120), completedAt: T0, windowEndsAt: at(60), window, category: 'DIFFERENTIAL_PRESSURE', instrumentation: false,
  anomaly: { status: 'CLEARED', clearedAt: at(10) }, laterOccurrences: [], evaluations: [], ...over,
});
const evals = (...o: ('T' | 'N' | 'U' | 'A')[]) => o.map((x, k) => ({ at: at(5 + k * 5), outcome: ({ T: 'TRIGGERED', N: 'NOT_TRIGGERED', U: 'NOT_EVALUABLE', A: 'NOT_APPLICABLE' } as const)[x] }));

describe('post-maintenance policy', () => {
  it('needs every value, stated by an engineer', () => {
    expect(checkPostMaintenancePolicy({})).toEqual(expect.arrayContaining(['observationWindowSeconds is required', 'minEvaluations is required', 'minEvaluableShare is required', 'recurrenceWindowSeconds is required']));
    expect(checkPostMaintenancePolicy(window)).toEqual([]);
  });
  it('refuses nonsense and unknown fields', () => {
    expect(checkPostMaintenancePolicy({ ...window, observationWindowSeconds: 10, minEvaluableShare: 2, extra: 1 })).toHaveLength(3);
    expect(checkPostMaintenancePolicy({ ...window, byEquipmentType: { ahu: {}, AHU: { minEvaluations: 0 } } })).toHaveLength(2);
  });
  it('applies equipment-type overrides on top', () => {
    const doc: PostMaintenancePolicyDocument = { ...window, byEquipmentType: { CHW_PUMP: { observationWindowSeconds: 7200 } } };
    expect(effectivePostMaintenanceWindow(doc, 'CHW_PUMP').observationWindowSeconds).toBe(7200);
    expect(effectivePostMaintenanceWindow(doc, 'CHW_PUMP').minEvaluations).toBe(3);
    expect(effectivePostMaintenanceWindow(doc, 'AHU')).toEqual(window);
  });
});

describe('observing recovery', () => {
  it('keeps observing until the window ends', () => {
    const r = observeRecovery(input({ now: at(30), evaluations: evals('N', 'N') }));
    expect(r.concluded).toBe(false);
    expect(r.outcome).toBeNull();
  });
  it('reads normal evaluations as apparently recovered, never as success', () => {
    const r = observeRecovery(input({ evaluations: evals('N', 'N', 'N', 'U') }));
    expect(r.outcome).toBe('APPARENTLY_RECOVERED');
    expect(r.counts).toMatchObject({ total: 4, evaluable: 3, triggered: 0 });
    expect(r.reasons.join(' ')).toMatch(/not a verified maintenance outcome/);
  });
  it('a condition still found after maintenance persists', () => {
    expect(observeRecovery(input({ anomaly: { status: 'ACTIVE', clearedAt: null }, evaluations: evals('T', 'N', 'N') })).outcome).toBe('PERSISTS');
  });
  it('missing data is insufficient, never recovery', () => {
    expect(observeRecovery(input({ evaluations: evals('N', 'U', 'U', 'U', 'A') })).outcome).toBe('INSUFFICIENT_DATA');
    expect(observeRecovery(input({ evaluations: [] })).outcome).toBe('INSUFFICIENT_DATA');
    expect(observeRecovery(input({ evaluations: evals('N', 'N', 'U', 'U', 'U', 'U', 'U') })).outcome).toBe('INSUFFICIENT_DATA');
  });
  it('ignores evaluations outside the window', () => {
    const before = [{ at: at(-5), outcome: 'TRIGGERED' as const }, { at: at(90), outcome: 'TRIGGERED' as const }];
    expect(observeRecovery(input({ evaluations: [...before, ...evals('N', 'N', 'N')] })).outcome).toBe('APPARENTLY_RECOVERED');
  });
  it('a new occurrence in the window is a recurrence, concluded at once', () => {
    const r = observeRecovery(input({ now: at(20), laterOccurrences: [{ id: 'a2', raisedAt: at(15) }], evaluations: evals('N') }));
    expect(r).toMatchObject({ concluded: true, outcome: 'RECURRING', recurrenceAnomalyId: 'a2' });
  });
  it('maintenance-due and event conditions are not observable by telemetry', () => {
    expect(observeRecovery(input({ category: 'MAINTENANCE_DUE' })).outcome).toBe('NOT_OBSERVABLE');
    expect(observeRecovery(input({ category: 'EQUIPMENT_EVENT' })).outcome).toBe('NOT_OBSERVABLE');
  });
  it('instrumentation is judged by its own status, with data flowing', () => {
    expect(observeRecovery(input({ instrumentation: true, category: 'SENSOR_FAULT', anomaly: { status: 'ACTIVE', clearedAt: null }, evaluations: evals('N', 'N', 'N') })).outcome).toBe('PERSISTS');
    expect(observeRecovery(input({ instrumentation: true, category: 'SENSOR_FAULT', evaluations: evals('N', 'N', 'N') })).outcome).toBe('APPARENTLY_RECOVERED');
  });
});

describe('recurrence and resolution', () => {
  it('measures a recurrence against the policy window', () => {
    expect(recurrenceAfterMaintenance(T0, at(60), 7200)).toEqual({ after: true, withinWindow: true, intervalSeconds: 3600 });
    expect(recurrenceAfterMaintenance(T0, at(180), 7200).withinWindow).toBe(false);
    expect(recurrenceAfterMaintenance(T0, at(180), null).withinWindow).toBeNull();
    expect(recurrenceAfterMaintenance(T0, at(-1), 7200).after).toBe(false);
  });
  it('resolution by maintenance needs observed recovery and a verified record', () => {
    expect(resolutionByMaintenanceAllowed({ outcome: 'APPARENTLY_RECOVERED', verificationStatus: 'VERIFIED', anomalyStatus: 'ACTIVE' }).ok).toBe(true);
    expect(resolutionByMaintenanceAllowed({ outcome: 'APPARENTLY_RECOVERED', verificationStatus: 'PENDING_REVIEW', anomalyStatus: 'ACTIVE' }).ok).toBe(false);
    expect(resolutionByMaintenanceAllowed({ outcome: 'PERSISTS', verificationStatus: 'VERIFIED', anomalyStatus: 'ACTIVE' }).ok).toBe(false);
    expect(resolutionByMaintenanceAllowed({ outcome: 'APPARENTLY_RECOVERED', verificationStatus: 'VERIFIED', anomalyStatus: 'CLEARED' }).ok).toBe(false);
  });
});

describe('tallyEvaluation (counting as evaluations run)', () => {
  const w = { completedAt: at(0), windowEndsAt: at(60) };
  it('counts only evaluations inside the window, with missing data apart', () => {
    let c = tallyEvaluation(null, w, at(0), 'TRIGGERED');
    expect(c.total).toBe(0);
    c = tallyEvaluation(c, w, at(5), 'NOT_TRIGGERED');
    c = tallyEvaluation(c, w, at(10), 'NOT_EVALUABLE');
    c = tallyEvaluation(c, w, at(20), 'TRIGGERED');
    c = tallyEvaluation(c, w, at(61), 'TRIGGERED');
    expect(c).toEqual({ total: 3, evaluable: 2, triggered: 1, lastEvaluableAt: at(20).toISOString(), lastTriggeredAt: at(20).toISOString() });
  });
  it('the observation uses the tally when given (stored evaluations are change points, not every run)', () => {
    let c = null as ReturnType<typeof tallyEvaluation> | null;
    for (let k = 1; k <= 4; k++) c = tallyEvaluation(c, w, at(k * 10), 'NOT_TRIGGERED');
    const r = observeRecovery(input({ evaluations: undefined, tally: c }));
    expect(r.outcome).toBe('APPARENTLY_RECOVERED');
    expect(r.counts.evaluable).toBe(4);
    expect(observeRecovery(input({ evaluations: undefined, tally: null })).outcome).toBe('INSUFFICIENT_DATA');
  });
});
