/** The schemas must REJECT unsafe or malformed documents, not only accept good ones. */
import * as fs from 'fs';
import * as path from 'path';
import { canonicalJson, validate } from '../src';

const CONTENT = path.resolve(__dirname, '..', '..', '..', 'content');
const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(CONTENT, rel), 'utf8'));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const rule0 = read('engineering-rules/ahu.rules.json')[0];
const proc0 = read('maintenance-procedures/ahu-filter-inspect-replace.procedure.json');
const batch0 = read('examples/telemetry-batch.illustrative.json');
const events0 = read('examples/domain-events.illustrative.json');

describe('engineering rule schema rejects', () => {
  it('APPROVED without approval, effectiveFrom and source references', () => {
    const r = clone(rule0); r.status = 'APPROVED'; r.approval = null; r.sourceReferences = [];
    expect(validate('engineeringRule', r).valid).toBe(false);
  });
  it('AVG aggregation without a window', () => {
    const r = clone(rule0); delete r.inputs[0].windowSeconds;
    expect(validate('engineeringRule', r).valid).toBe(false);
  });
  it('a constant operand without a rationale', () => {
    const r = clone(rule0); r.condition = { compare: { left: { input: r.inputs[0].alias }, op: 'gt', right: { constant: { value: 1, unit: 'Pa' } } } };
    expect(validate('engineeringRule', r).valid).toBe(false);
  });
  it('an EWMA input without a span, and a span on another aggregation', () => {
    const r = clone(rule0); r.inputs[0].aggregation = 'EWMA'; delete r.inputs[0].ewmaSpanSamples;
    expect(validate('engineeringRule', r).valid).toBe(false);
    r.inputs[0].ewmaSpanSamples = 5;
    expect(validate('engineeringRule', r).valid).toBe(true);
    const q = clone(rule0); q.inputs[0].ewmaSpanSamples = 5;
    expect(validate('engineeringRule', q).valid).toBe(false);
  });
  it('baseline deviation and change conditions without an operand, or with unknown measures', () => {
    const alias = rule0.inputs[0].alias;
    const ok = clone(rule0); ok.condition = { deviation: { input: alias, measure: 'SIGMA', direction: 'ABOVE', op: 'gte', right: { setting: 'assessment.test.max_deviation' } } };
    expect(validate('engineeringRule', ok).valid).toBe(true);
    const noRight = clone(ok); delete noRight.condition.deviation.right;
    expect(validate('engineeringRule', noRight).valid).toBe(false);
    const badMeasure = clone(ok); badMeasure.condition.deviation.measure = 'ZSCORE';
    expect(validate('engineeringRule', badMeasure).valid).toBe(false);
    const ch = clone(rule0); ch.condition = { change: { input: alias, method: 'PERCENT', windowSeconds: 900, minSamples: 2, op: 'gte', right: { setting: 'x.y' } } };
    expect(validate('engineeringRule', ch).valid).toBe(false);
    ch.condition.change.minSamples = 3;
    expect(validate('engineeringRule', ch).valid).toBe(true);
    const bl = clone(rule0); bl.condition = { compare: { left: { input: alias }, op: 'gt', right: { baseline: { statistic: 'p99' } } } };
    expect(validate('engineeringRule', bl).valid).toBe(false);
  });
  it('unknown rule types and severities', () => {
    expect(validate('engineeringRule', { ...clone(rule0), ruleType: 'ML_MAGIC' }).valid).toBe(false);
    expect(validate('engineeringRule', { ...clone(rule0), severity: 'PANIC' }).valid).toBe(false);
  });
});

describe('procedure schema rejects', () => {
  it('APPROVED without references', () => {
    const p = clone(proc0); p.status = 'APPROVED'; p.references = [];
    expect(validate('maintenanceProcedure', p).valid).toBe(false);
  });
  it('unknown step types and criterion kinds', () => {
    const p = clone(proc0); p.sections[0].steps[0].stepType = 'VIBES';
    expect(validate('maintenanceProcedure', p).valid).toBe(false);
    const q = clone(proc0); q.acceptanceCriteria[0].kind = 'LOOKS_OK';
    expect(validate('maintenanceProcedure', q).valid).toBe(false);
  });
});

describe('telemetry batch schema rejects', () => {
  it('empty batches, oversize batches, non-uuid batch ids, unknown fields', () => {
    expect(validate('telemetryBatch', { ...clone(batch0), readings: [] }).valid).toBe(false);
    const big = clone(batch0); big.readings = Array.from({ length: 5001 }, () => batch0.readings[0]);
    expect(validate('telemetryBatch', big).valid).toBe(false);
    expect(validate('telemetryBatch', { ...clone(batch0), batchId: '42' }).valid).toBe(false);
    expect(validate('telemetryBatch', { ...clone(batch0), apiKey: 'x' }).valid).toBe(false);
  });
});

describe('domain event schema rejects', () => {
  it('events without tenant, and data that does not match the event type', () => {
    const e = clone(events0[2]); delete e.companyid;
    expect(validate('domainEvent', e).valid).toBe(false);
    const f = clone(events0[2]); f.data = events0[0].data;
    expect(validate('domainEvent', f).valid).toBe(false);
  });
  it('a rule anomaly without classification, or classified as an instrumentation fault', () => {
    const e = clone(events0[2]); delete e.data.category;
    expect(validate('domainEvent', e).valid).toBe(false);
    const f = clone(events0[2]); f.data.category = 'SENSOR_FAULT';
    expect(validate('domainEvent', f).valid).toBe(false);
    const g = clone(events0[2]); delete g.data.ruleVersionId;
    expect(validate('domainEvent', g).valid).toBe(false);
  });
  it('a sensor-health anomaly that names a rule or an equipment category; accepts a well-formed one', () => {
    const base = clone(events0[2]);
    base.data = {
      anomalyId: 'anom-0002', assetId: 'asset-ahu-001', componentId: null, ruleKey: null, severity: 'WARNING',
      anomalyType: 'INSTRUMENTATION_COMMUNICATION_LOST', category: 'COMMUNICATION_FAULT', detectionMethod: 'SENSOR_HEALTH',
      parameterKeys: ['ahu.final_filter.dp'], observed: {}, explanation: 'Illustrative: gateway offline, no readings in the stale window.',
      context: { operatingMode: null, operatingState: 'UNKNOWN' },
    };
    expect(validate('domainEvent', base).valid).toBe(true);
    const r = clone(base); r.data.ruleKey = 'AHU.FILTER_FINAL_DP_HIGH';
    expect(validate('domainEvent', r).valid).toBe(false);
    const c = clone(base); c.data.category = 'DIFFERENTIAL_PRESSURE';
    expect(validate('domainEvent', c).valid).toBe(false);
  });
  const alertEvent = (type: string, data: Record<string, unknown>) => ({ ...clone(events0[2]), type: `hvactor.assurance.${type}.v1`, subject: 'alert-0001', data });
  it('condition alert events: a created alert must say whether people were told', () => {
    const data = {
      alertId: 'alert-0001', anomalyId: 'anom-0001', assetId: 'asset-ahu-001', componentId: null, severity: 'WARNING', kind: 'EQUIPMENT',
      title: 'Illustrative alert', repeatOfAlertId: null, policyVersion: null, notification: { status: 'SENT', recipientRoles: ['MAINTENANCE_SUPERVISOR'], reason: null },
    };
    expect(validate('domainEvent', alertEvent('ConditionAlertCreated', data)).valid).toBe(true);
    const { notification: _n, ...noNotification } = data;
    expect(validate('domainEvent', alertEvent('ConditionAlertCreated', noNotification)).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('ConditionAlertCreated', { ...data, kind: 'MECHANICAL' })).valid).toBe(false);
  });
  it('an assignment names a user or a role queue, not both and not neither', () => {
    const base = { alertId: 'alert-0001', assetId: 'asset-ahu-001', assignedBy: 'user-s' };
    expect(validate('domainEvent', alertEvent('ConditionAlertAssigned', { ...base, assignedTo: 'user-t', assignedRole: null })).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('ConditionAlertAssigned', { ...base, assignedTo: null, assignedRole: 'TECHNICIAN' })).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('ConditionAlertAssigned', { ...base, assignedTo: 'user-t', assignedRole: 'TECHNICIAN' })).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('ConditionAlertAssigned', { ...base, assignedTo: null, assignedRole: null })).valid).toBe(false);
  });
  it('a resolution is one of the stated kinds; escalation has a level of at least one', () => {
    const r = { alertId: 'alert-0001', anomalyId: 'anom-0001', assetId: 'asset-ahu-001', resolvedAt: '2027-01-05T08:00:00.000Z' };
    expect(validate('domainEvent', alertEvent('ConditionAlertResolved', { ...r, resolution: 'CONDITION_CLEARED' })).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('ConditionAlertResolved', { ...r, resolution: 'FIXED' })).valid).toBe(false);
    const e = { alertId: 'alert-0001', assetId: 'asset-ahu-001', escalatedBy: 'POLICY', notifyRoles: ['HVAC_ENGINEER'], reason: 'Illustrative' };
    expect(validate('domainEvent', alertEvent('ConditionAlertEscalated', { ...e, level: 1 })).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('ConditionAlertEscalated', { ...e, level: 0 })).valid).toBe(false);
  });
});

describe('canonical JSON', () => {
  it('is key-order independent and stable', () => {
    expect(canonicalJson({ b: [2, { d: 1, c: 2 }], a: 1 })).toBe(canonicalJson({ a: 1, b: [2, { c: 2, d: 1 }] }));
  });
});
