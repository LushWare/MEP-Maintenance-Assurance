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
  it('a recommendation states outcome, source and path; maintenance priority uses the five-level scale', () => {
    const data = {
      recommendationId: 'rec-0002', assetId: 'asset-ahu-001', requirementKey: null, requirementVersionId: null, anomalyId: 'anom-0002', priority: 'ROUTINE',
      triggerKind: 'RULE', outcome: 'MANUAL_INSPECTION', source: 'RULE', path: 'INSTRUMENTATION', explanation: 'Illustrative: check the sensor',
    };
    expect(validate('domainEvent', alertEvent('MaintenanceRecommended', data)).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('MaintenanceRecommended', { ...data, priority: 'NORMAL' })).valid).toBe(false);
    const { outcome: _o, ...noOutcome } = data;
    expect(validate('domainEvent', alertEvent('MaintenanceRecommended', noOutcome)).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('MaintenanceRecommended', { ...data, path: 'MECHANICAL' })).valid).toBe(false);
  });
  it('a requested inspection names the inspection; a supersession names the successor', () => {
    const d = { recommendationId: 'rec-0001', assetId: 'asset-ahu-001', decidedBy: 'user-s', decidedAt: '2027-01-06T08:00:00.000Z', outcome: 'PLANNED_MAINTENANCE', priority: 'MEDIUM', automatic: false };
    expect(validate('domainEvent', alertEvent('MaintenanceRecommendationDecided', { ...d, decision: 'APPROVED' })).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('MaintenanceRecommendationDecided', { ...d, decision: 'INSPECTION_REQUESTED' })).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('MaintenanceRecommendationDecided', { ...d, decision: 'INSPECTION_REQUESTED', inspectionRecommendationId: 'rec-0003' })).valid).toBe(true);
    const w = { recommendationId: 'rec-0001', assetId: 'asset-ahu-001', reason: 'Illustrative', closedAt: '2027-01-06T08:00:00.000Z' };
    expect(validate('domainEvent', alertEvent('MaintenanceRecommendationWithdrawn', { ...w, status: 'EXPIRED' })).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('MaintenanceRecommendationWithdrawn', { ...w, status: 'SUPERSEDED' })).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('MaintenanceRecommendationWithdrawn', { ...w, status: 'SUPERSEDED', supersededById: 'rec-0002' })).valid).toBe(true);
  });
  it('a work order states how it came to cover the recommendation; a synchronised change uses the FSM statuses', () => {
    const c = { recommendationId: 'rec-0001', assuranceRecordId: 'mar-0001', fsm: 'HVACTOR', fsmJobId: 'job-1', requestId: 'wor-1', linkId: 'wol-1', assetId: 'asset-ahu-001', anomalyId: null, fsmStatus: 'PENDING' };
    expect(validate('domainEvent', alertEvent('WorkOrderCreated', { ...c, kind: 'COVERED', coverReason: 'SAME_CONDITION' })).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('WorkOrderCreated', { ...c, kind: 'DUPLICATED' })).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('WorkOrderCreated', { ...c, fsmStatus: 'DONE' })).valid).toBe(false);
    const s = {
      linkId: 'wol-1', assetId: 'asset-ahu-001', assuranceRecordId: 'mar-0001', fsm: 'HVACTOR', fsmJobId: 'job-1', fsmStatus: 'ON_SITE', phase: 'UNDER_MAINTENANCE',
      changes: [{ kind: 'STATUS', from: 'SCHEDULED', to: 'ON_SITE' }], source: 'POLL', observedAt: '2027-01-07T08:00:00.000Z', followUpRequired: false,
    };
    expect(validate('domainEvent', alertEvent('WorkOrderStatusChanged', s)).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('WorkOrderStatusChanged', { ...s, changes: [] })).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('WorkOrderStatusChanged', { ...s, fsmStatus: 'IN_PROGRESS' })).valid).toBe(false);
    expect(validate('domainEvent', alertEvent('WorkOrderStatusChanged', { ...s, phase: 'RECOVERED' })).valid).toBe(false);
  });
  it('monitoring after maintenance reports observations, never a maintenance outcome', () => {
    const st = { sessionId: 'pms-1', anomalyId: 'anom-0001', assetId: 'asset-ahu-001', assuranceRecordId: 'mar-0001', recommendationId: 'rec-0001', workOrderLinkId: 'wol-1', trigger: 'FSM_COMPLETED', maintenanceCompletedAt: '2027-01-08T08:00:00.000Z', status: 'AWAITING_POLICY', windowEndsAt: null, policyVersion: null };
    expect(validate('domainEvent', alertEvent('PostMaintenanceMonitoringStarted', st)).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('PostMaintenanceMonitoringStarted', { ...st, trigger: 'TECHNICIAN_SAID_SO' })).valid).toBe(false);
    const c = { sessionId: 'pms-1', anomalyId: 'anom-0001', assetId: 'asset-ahu-001', assuranceRecordId: 'mar-0001', outcome: 'APPARENTLY_RECOVERED', concludedAt: '2027-01-09T08:00:00.000Z', reasons: ['Illustrative'], counts: null, recurrenceAnomalyId: null, policyVersion: 1 };
    expect(validate('domainEvent', alertEvent('PostMaintenanceObservationCompleted', c)).valid).toBe(true);
    for (const outcome of ['MAINTENANCE_SUCCESSFUL', 'RESOLVED', 'VERIFIED']) {
      expect(validate('domainEvent', alertEvent('PostMaintenanceObservationCompleted', { ...c, outcome })).valid).toBe(false);
    }
    const r = { recurrenceId: 'mrc-1', anomalyId: 'anom-0002', maintainedAnomalyId: 'anom-0001', assetId: 'asset-ahu-001', assuranceRecordId: 'mar-0001', sessionId: 'pms-1', maintenanceCompletedAt: '2027-01-08T08:00:00.000Z', detectedAt: '2027-01-08T10:00:00.000Z', intervalSeconds: 7200, withinWindow: null, occurrence: 2 };
    expect(validate('domainEvent', alertEvent('AnomalyRecurrenceDetected', r)).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('AnomalyRecurrenceDetected', { ...r, intervalSeconds: -1 })).valid).toBe(false);
    const { maintainedAnomalyId: _m, ...noMaintained } = r;
    expect(validate('domainEvent', alertEvent('AnomalyRecurrenceDetected', noMaintained)).valid).toBe(false);
  });
  it('inspection and verification events carry the lifecycle context', () => {
    const i = { inspectionId: 'ins-1', assuranceRecordId: 'mar-0001', procedureVersionId: 'pv-1', submittedBy: 'user-t', submittedAt: '2027-01-08T08:00:00.000Z', missingRequiredSteps: [], recordNumber: 'MAR-0001', recommendationId: 'rec-0001', anomalyIds: ['anom-0001'], workOrderLinkId: 'wol-1', fsmJobNumber: 'J-1' };
    expect(validate('domainEvent', alertEvent('InspectionCompleted', i)).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('InspectionCompleted', { ...i, anomalyIds: 'anom-0001' })).valid).toBe(false);
    const v = { assuranceRecordId: 'mar-0001', verificationStatus: 'VERIFIED', reviewedBy: 'user-s', reviewedAt: '2027-01-08T09:00:00.000Z', comment: null, anomalyIds: ['anom-0001'] };
    expect(validate('domainEvent', alertEvent('MaintenanceVerified', v)).valid).toBe(true);
    expect(validate('domainEvent', alertEvent('MaintenanceVerified', { ...v, verificationStatus: 'RECOVERED' })).valid).toBe(false);
  });
});

describe('canonical JSON', () => {
  it('is key-order independent and stable', () => {
    expect(canonicalJson({ b: [2, { d: 1, c: 2 }], a: 1 })).toBe(canonicalJson({ a: 1, b: [2, { c: 2, d: 1 }] }));
  });
});
