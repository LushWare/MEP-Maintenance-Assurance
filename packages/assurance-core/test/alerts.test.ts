import type { AlertSeverityPolicy } from '@tscrm/assurance-contracts';
import {
  alertKindFor,
  alertStage,
  alertTransitionAllowed,
  checkAlertPolicy,
  correlateAlerts,
  dueAlertActions,
  nextAlertActions,
  policyFor,
  repeatSuppression,
  resolutionFor,
  resolutionMeaning,
} from '../src';

// TEST FIXTURES ONLY: the intervals below exercise logic paths. They are not recommended
// notification or escalation times; a tenant sets its own.

const T0 = '2027-01-05T08:00:00.000Z';
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const policy: AlertSeverityPolicy = {
  notifyRoles: ['MAINTENANCE_SUPERVISOR'],
  reminderIntervalSeconds: 3600,
  suppressRepeatWithinSeconds: 1800,
  escalation: [{ afterSeconds: 900, notifyRoles: ['HVAC_ENGINEER'] }, { afterSeconds: 3600, notifyRoles: ['FACILITY_MANAGER'] }],
};
const open = (extra: Partial<Parameters<typeof dueAlertActions>[0]> = {}) => ({ createdAt: T0, status: 'OPEN' as const, escalationLevel: 0, lastNotifiedAt: T0, ...extra });

describe('alert kind and stage', () => {
  it('derives the kind from the anomaly', () => {
    expect(alertKindFor({ category: 'COMMUNICATION_FAULT', detectionMethod: 'SENSOR_HEALTH' })).toBe('COMMUNICATION');
    expect(alertKindFor({ category: 'SENSOR_FAULT', detectionMethod: 'SENSOR_HEALTH' })).toBe('SENSOR');
    expect(alertKindFor({ category: 'DATA_QUALITY', detectionMethod: 'SENSOR_HEALTH' })).toBe('SENSOR');
    expect(alertKindFor({ category: 'MAINTENANCE_DUE', detectionMethod: 'MAINTENANCE_SCHEDULE' })).toBe('MAINTENANCE_DUE');
    expect(alertKindFor({ category: 'DIFFERENTIAL_PRESSURE', detectionMethod: 'TREND' })).toBe('TREND');
    expect(alertKindFor({ category: 'DIFFERENTIAL_PRESSURE', detectionMethod: 'THRESHOLD' })).toBe('EQUIPMENT');
  });
  it('shows the furthest stage reached; assignment and escalation are attributes, not statuses', () => {
    const base = { status: 'OPEN' as const, escalationLevel: 0, assignedTo: null, assignedRole: null };
    expect(alertStage(base)).toBe('NEW');
    expect(alertStage({ ...base, status: 'ACKNOWLEDGED' })).toBe('ACKNOWLEDGED');
    expect(alertStage({ ...base, status: 'ACKNOWLEDGED', assignedTo: 'u1' })).toBe('ASSIGNED');
    expect(alertStage({ ...base, assignedRole: 'TECHNICIAN', escalationLevel: 1 })).toBe('ESCALATED');
    expect(alertStage({ ...base, status: 'RESOLVED', escalationLevel: 2 })).toBe('RESOLVED');
    expect(alertStage({ ...base, status: 'CLOSED' })).toBe('CLOSED');
  });
  it('moves status forward only', () => {
    expect(alertTransitionAllowed('OPEN', 'ACKNOWLEDGED')).toBe(true);
    expect(alertTransitionAllowed('OPEN', 'RESOLVED')).toBe(true);
    expect(alertTransitionAllowed('ACKNOWLEDGED', 'RESOLVED')).toBe(true);
    expect(alertTransitionAllowed('RESOLVED', 'CLOSED')).toBe(true);
    expect(alertTransitionAllowed('OPEN', 'CLOSED')).toBe(false);
    expect(alertTransitionAllowed('RESOLVED', 'OPEN')).toBe(false);
    expect(alertTransitionAllowed('ACKNOWLEDGED', 'OPEN')).toBe(false);
    expect(alertTransitionAllowed('CLOSED', 'RESOLVED')).toBe(false);
  });
  it('a recovered condition is never described as a maintenance success', () => {
    expect(resolutionFor('RULE')).toBe('CONDITION_CLEARED');
    expect(resolutionFor('SENSOR_HEALTH')).toBe('INSTRUMENTATION_RESTORED');
    expect(resolutionFor('USER')).toBe('DISMISSED_FALSE_POSITIVE');
    expect(resolutionFor('MAINTENANCE_VERIFIED')).toBe('RESOLVED_BY_MAINTENANCE');
    expect(resolutionMeaning('CONDITION_CLEARED')).toMatch(/not a verified maintenance outcome/);
  });
});

describe('alert policy', () => {
  it('accepts a complete policy and an empty one', () => {
    expect(checkAlertPolicy({ severities: { WARNING: policy } })).toEqual([]);
    expect(checkAlertPolicy({ severities: {} })).toEqual([]);
  });
  it('refuses unknown severities and roles, short or unordered times, and unknown fields', () => {
    const issues = checkAlertPolicy({
      severities: {
        URGENT: policy,
        WARNING: { notifyRoles: [], reminderIntervalSeconds: 10 },
        CRITICAL: { notifyRoles: ['ADMIN'], escalation: [{ afterSeconds: 600, notifyRoles: ['HVAC_ENGINEER'] }, { afterSeconds: 600, notifyRoles: ['HVAC_ENGINEER'] }], snooze: 1 },
      },
    }).join(' | ');
    expect(issues).toMatch(/unknown severity URGENT/);
    expect(issues).toMatch(/WARNING.notifyRoles: list at least one role/);
    expect(issues).toMatch(/WARNING.reminderIntervalSeconds/);
    expect(issues).toMatch(/unknown role ADMIN/);
    expect(issues).toMatch(/must be later than the step before/);
    expect(issues).toMatch(/unknown field snooze/);
  });
  it('without a policy, alert handlers are told once and nothing repeats or escalates', () => {
    const p = policyFor(null, 'CRITICAL');
    expect(p.configured).toBe(false);
    expect(p.policy.notifyRoles).toEqual(['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER']);
    expect(nextAlertActions(open(), p.policy)).toEqual({ nextReminderAt: null, nextEscalationAt: null });
    expect(dueAlertActions(open(), p.policy, at(100000))).toEqual([]);
  });
});

describe('reminders and escalation', () => {
  it('escalates an unacknowledged alert at the policy step, and schedules the next one', () => {
    expect(dueAlertActions(open(), policy, at(14))).toEqual([]);
    const due = dueAlertActions(open(), policy, at(15));
    expect(due).toEqual([expect.objectContaining({ kind: 'ESCALATION', toLevel: 1, notifyRoles: ['HVAC_ENGINEER'] })]);
    expect(nextAlertActions(open({ escalationLevel: 1 }), policy).nextEscalationAt).toBe(at(60));
  });
  it('applies only the highest overdue step after downtime', () => {
    const due = dueAlertActions(open(), policy, at(120));
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ kind: 'ESCALATION', toLevel: 2, notifyRoles: ['FACILITY_MANAGER'] });
  });
  it('does not escalate automatically once acknowledged, or past a manual escalation', () => {
    expect(dueAlertActions(open({ status: 'ACKNOWLEDGED' }), policy, at(30))).toEqual([]);
    expect(nextAlertActions(open({ status: 'ACKNOWLEDGED' }), policy).nextEscalationAt).toBeNull();
    expect(dueAlertActions(open({ escalationLevel: 2 }), policy, at(30))).toEqual([]);
  });
  it('reminds while unresolved, from the last notification sent', () => {
    const ack = open({ status: 'ACKNOWLEDGED', lastNotifiedAt: at(30) });
    expect(dueAlertActions(ack, policy, at(89))).toEqual([]);
    expect(dueAlertActions(ack, policy, at(90))).toEqual([expect.objectContaining({ kind: 'REMINDER' })]);
    expect(dueAlertActions(open({ status: 'RESOLVED' }), policy, at(1000))).toEqual([]);
  });
});

describe('duplicate suppression and correlation', () => {
  it('suppresses the notification of a repeat that follows a recent resolution only', () => {
    expect(repeatSuppression({ alertId: 'a1', resolvedAt: at(0) }, policy, at(10))).toMatchObject({ suppressed: true });
    expect(repeatSuppression({ alertId: 'a1', resolvedAt: at(0) }, policy, at(30))).toMatchObject({ suppressed: false });
    expect(repeatSuppression(null, policy, at(10)).suppressed).toBe(false);
    expect(repeatSuppression({ alertId: 'a1', resolvedAt: at(0) }, { notifyRoles: ['HVAC_ENGINEER'] }, at(1)).suppressed).toBe(false);
  });
  it('ranks an instrumentation alert on a shared parameter first', () => {
    const target = { id: 't', assetId: 'x', componentId: 'filter', parameterKeys: ['dp'], kind: 'EQUIPMENT' as const };
    const out = correlateAlerts(target, [
      { id: 'other-asset', assetId: 'y', componentId: 'filter', parameterKeys: ['dp'], kind: 'EQUIPMENT' },
      { id: 'asset', assetId: 'x', componentId: null, parameterKeys: ['temp'], kind: 'EQUIPMENT' },
      { id: 'comp', assetId: 'x', componentId: 'filter', parameterKeys: ['other'], kind: 'TREND' },
      { id: 'sensor', assetId: 'x', componentId: null, parameterKeys: ['dp'], kind: 'SENSOR' },
      { id: 't', assetId: 'x', componentId: 'filter', parameterKeys: ['dp'], kind: 'EQUIPMENT' },
    ]);
    expect(out).toEqual([
      { alertId: 'sensor', reason: 'INSTRUMENTATION_ON_SHARED_PARAMETER' },
      { alertId: 'comp', reason: 'SAME_COMPONENT' },
      { alertId: 'asset', reason: 'SAME_ASSET' },
    ]);
  });
});
