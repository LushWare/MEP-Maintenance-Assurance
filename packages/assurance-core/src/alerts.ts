import {
  ALERT_HANDLER_ROLES,
  type AlertKind,
  type AlertPolicyDocument,
  type AlertResolution,
  type AlertRole,
  type AlertSeverityPolicy,
  type AlertStage,
  type AlertStatus,
  type AnomalyCategory,
  type DetectionMethod,
  type Severity,
} from '@tscrm/assurance-contracts';

/**
 * Condition alerts (Phase 4, Milestone 3). An anomaly is the detected condition; an alert is the
 * request for attention it causes. These functions decide what an alert is, what stage it is in,
 * and when the tenant's notification policy asks for a reminder or an escalation. They hold no
 * interval of their own: every time comes from the tenant's policy, and an absent value means
 * the action never happens.
 */

const ROLES: readonly AlertRole[] = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER'];
const SEVERITIES: readonly Severity[] = ['INFO', 'WARNING', 'CRITICAL'];
/** The scheduler runs at most once a minute, so shorter policy times could not be honoured. */
export const ALERT_POLICY_MIN_SECONDS = 60;
export const ALERT_POLICY_MAX_ESCALATION_STEPS = 5;

export function alertKindFor(a: { category: AnomalyCategory | string | null; detectionMethod: DetectionMethod | string | null }): AlertKind {
  if (a.detectionMethod === 'SENSOR_HEALTH') return a.category === 'COMMUNICATION_FAULT' ? 'COMMUNICATION' : 'SENSOR';
  if (a.detectionMethod === 'MAINTENANCE_SCHEDULE' || a.category === 'MAINTENANCE_DUE') return 'MAINTENANCE_DUE';
  if (a.detectionMethod === 'TREND') return 'TREND';
  return 'EQUIPMENT';
}

export interface AlertLike {
  status: AlertStatus;
  escalationLevel: number;
  assignedTo: string | null;
  assignedRole: string | null;
}

/** The lifecycle stage shown to users: the furthest point the alert has reached. */
export function alertStage(a: AlertLike): AlertStage {
  if (a.status === 'CLOSED') return 'CLOSED';
  if (a.status === 'RESOLVED') return 'RESOLVED';
  if (a.escalationLevel > 0) return 'ESCALATED';
  if (a.assignedTo || a.assignedRole) return 'ASSIGNED';
  if (a.status === 'ACKNOWLEDGED') return 'ACKNOWLEDGED';
  return 'NEW';
}

/** Status moves forward only (the database trigger enforces the same table). */
export function alertTransitionAllowed(from: AlertStatus, to: AlertStatus): boolean {
  if (from === to) return true;
  if (from === 'OPEN') return to === 'ACKNOWLEDGED' || to === 'RESOLVED';
  if (from === 'ACKNOWLEDGED') return to === 'RESOLVED';
  if (from === 'RESOLVED') return to === 'CLOSED';
  return false;
}

/** How the anomaly closing resolves its alert. */
export function resolutionFor(clearedBy: string | null): AlertResolution {
  switch (clearedBy) {
    case 'SENSOR_HEALTH': return 'INSTRUMENTATION_RESTORED';
    case 'USER': return 'DISMISSED_FALSE_POSITIVE';
    case 'MAINTENANCE_VERIFIED': return 'RESOLVED_BY_MAINTENANCE';
    default: return 'CONDITION_CLEARED';
  }
}

/** What a resolution means, in words that never claim a maintenance success that was not verified. */
export function resolutionMeaning(r: AlertResolution): string {
  switch (r) {
    case 'CONDITION_CLEARED': return 'The condition is no longer detected. This is not a verified maintenance outcome.';
    case 'INSTRUMENTATION_RESTORED': return 'Usable data returned from the instrumentation. The equipment condition was not judged by this alert.';
    case 'DISMISSED_FALSE_POSITIVE': return 'Reviewed as a false positive by an engineer or supervisor.';
    case 'RESOLVED_BY_MAINTENANCE': return 'Maintenance was verified and the condition recovered.';
  }
}

/** Checks a policy document; an empty list means it is valid. */
export function checkAlertPolicy(doc: unknown): string[] {
  const issues: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['the policy must be an object with "severities"'];
  const sev = (doc as { severities?: unknown }).severities;
  if (!sev || typeof sev !== 'object' || Array.isArray(sev)) return ['"severities" must be an object keyed by severity'];
  const whole = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= ALERT_POLICY_MIN_SECONDS;
  const roles = (v: unknown, at: string) => {
    if (!Array.isArray(v) || v.length === 0) { issues.push(`${at}: list at least one role`); return; }
    for (const r of v) if (!ROLES.includes(r as AlertRole)) issues.push(`${at}: unknown role ${String(r)}`);
    if (new Set(v).size !== v.length) issues.push(`${at}: a role is listed twice`);
  };
  for (const [k, p] of Object.entries(sev as Record<string, unknown>)) {
    if (!SEVERITIES.includes(k as Severity)) { issues.push(`unknown severity ${k}`); continue; }
    if (!p || typeof p !== 'object' || Array.isArray(p)) { issues.push(`${k}: must be an object`); continue; }
    const sp = p as Record<string, unknown>;
    for (const key of Object.keys(sp)) if (!['notifyRoles', 'reminderIntervalSeconds', 'suppressRepeatWithinSeconds', 'escalation'].includes(key)) issues.push(`${k}: unknown field ${key}`);
    roles(sp.notifyRoles, `${k}.notifyRoles`);
    for (const f of ['reminderIntervalSeconds', 'suppressRepeatWithinSeconds'] as const) {
      if (sp[f] != null && !whole(sp[f])) issues.push(`${k}.${f}: whole seconds, at least ${ALERT_POLICY_MIN_SECONDS}, or absent`);
    }
    if (sp.escalation != null) {
      if (!Array.isArray(sp.escalation)) { issues.push(`${k}.escalation: must be a list`); continue; }
      if (sp.escalation.length > ALERT_POLICY_MAX_ESCALATION_STEPS) issues.push(`${k}.escalation: at most ${ALERT_POLICY_MAX_ESCALATION_STEPS} steps`);
      let prev = 0;
      sp.escalation.forEach((step: unknown, i: number) => {
        const s = (step ?? {}) as Record<string, unknown>;
        if (!whole(s.afterSeconds)) issues.push(`${k}.escalation[${i}].afterSeconds: whole seconds, at least ${ALERT_POLICY_MIN_SECONDS}`);
        else if ((s.afterSeconds as number) <= prev) issues.push(`${k}.escalation[${i}].afterSeconds: must be later than the step before`);
        else prev = s.afterSeconds as number;
        roles(s.notifyRoles, `${k}.escalation[${i}].notifyRoles`);
        for (const key of Object.keys(s)) if (!['afterSeconds', 'notifyRoles'].includes(key)) issues.push(`${k}.escalation[${i}]: unknown field ${key}`);
      });
    }
  }
  return issues;
}

export interface EffectivePolicy {
  policy: AlertSeverityPolicy;
  /** False when the tenant has no policy for this severity: everyone who handles alerts is told once, and nothing repeats or escalates by itself. */
  configured: boolean;
}

export function policyFor(doc: AlertPolicyDocument | null | undefined, severity: Severity): EffectivePolicy {
  const p = doc?.severities?.[severity];
  return p ? { policy: p, configured: true } : { policy: { notifyRoles: [...ALERT_HANDLER_ROLES] }, configured: false };
}

export interface ScheduledAlert {
  createdAt: string;
  status: AlertStatus;
  escalationLevel: number;
  /** Last notification actually sent (not suppressed). */
  lastNotifiedAt: string | null;
}

const plus = (iso: string, seconds: number) => new Date(Date.parse(iso) + seconds * 1000).toISOString();

/**
 * When the policy next asks for something. Reminders repeat while the alert is unresolved;
 * automatic escalation applies only while nobody has acknowledged it. A step applies only to an
 * alert below its level, so a manual escalation is not repeated automatically.
 */
export function nextAlertActions(a: ScheduledAlert, p: AlertSeverityPolicy): { nextReminderAt: string | null; nextEscalationAt: string | null } {
  if (a.status === 'RESOLVED' || a.status === 'CLOSED') return { nextReminderAt: null, nextEscalationAt: null };
  const nextReminderAt = p.reminderIntervalSeconds ? plus(a.lastNotifiedAt ?? a.createdAt, p.reminderIntervalSeconds) : null;
  const step = a.status === 'OPEN' ? (p.escalation ?? [])[a.escalationLevel] : undefined;
  return { nextReminderAt, nextEscalationAt: step ? plus(a.createdAt, step.afterSeconds) : null };
}

export type DueAlertAction =
  | { kind: 'ESCALATION'; toLevel: number; notifyRoles: AlertRole[]; reason: string }
  | { kind: 'REMINDER'; reason: string };

/**
 * What is due now. When several escalation steps are overdue (the scheduler was down), only the
 * highest is applied, so people are told once, at the level the alert has reached.
 */
export function dueAlertActions(a: ScheduledAlert, p: AlertSeverityPolicy, now: string): DueAlertAction[] {
  if (a.status === 'RESOLVED' || a.status === 'CLOSED') return [];
  const out: DueAlertAction[] = [];
  const t = Date.parse(now);
  if (a.status === 'OPEN') {
    const steps = p.escalation ?? [];
    let reached = -1;
    for (let i = a.escalationLevel; i < steps.length; i++) if (Date.parse(plus(a.createdAt, steps[i]!.afterSeconds)) <= t) reached = i;
    if (reached >= 0) {
      const s = steps[reached]!;
      out.push({ kind: 'ESCALATION', toLevel: reached + 1, notifyRoles: s.notifyRoles, reason: `not acknowledged ${Math.round(s.afterSeconds / 60)} min after it was raised (policy step ${reached + 1})` });
    }
  }
  const { nextReminderAt } = nextAlertActions(a, p);
  if (nextReminderAt && Date.parse(nextReminderAt) <= t && !out.length) {
    out.push({ kind: 'REMINDER', reason: `still unresolved ${Math.round((t - Date.parse(a.createdAt)) / 60000)} min after it was raised` });
  }
  return out;
}

/**
 * Duplicate suppression for a new occurrence: when the previous occurrence's alert resolved less
 * than the policy's window ago, the condition is flapping. The new alert is still recorded; only
 * its initial notification is suppressed.
 */
export function repeatSuppression(previous: { alertId: string; resolvedAt: string | null } | null, p: AlertSeverityPolicy, now: string): { suppressed: boolean; reason: string | null } {
  if (!previous?.resolvedAt || !p.suppressRepeatWithinSeconds) return { suppressed: false, reason: null };
  const ago = (Date.parse(now) - Date.parse(previous.resolvedAt)) / 1000;
  if (ago < 0 || ago >= p.suppressRepeatWithinSeconds) return { suppressed: false, reason: null };
  return { suppressed: true, reason: `repeat of alert ${previous.alertId}, resolved ${Math.round(ago / 60)} min ago (within the policy's repeat window)` };
}

export interface CorrelationSubject {
  id: string;
  assetId: string;
  componentId: string | null;
  parameterKeys: string[];
  kind: AlertKind;
}

export type CorrelationReason = 'INSTRUMENTATION_ON_SHARED_PARAMETER' | 'SAME_COMPONENT' | 'SHARED_PARAMETER' | 'SAME_ASSET';

/**
 * Open alerts on the same asset that are probably related, strongest reason first. An equipment
 * alert that reads a parameter with an open sensor or communication alert may reflect the
 * measurement, not the equipment: that is reported first.
 */
export function correlateAlerts(target: CorrelationSubject, others: CorrelationSubject[]): { alertId: string; reason: CorrelationReason }[] {
  const instr = (k: AlertKind) => k === 'SENSOR' || k === 'COMMUNICATION';
  const rank: Record<CorrelationReason, number> = { INSTRUMENTATION_ON_SHARED_PARAMETER: 0, SAME_COMPONENT: 1, SHARED_PARAMETER: 2, SAME_ASSET: 3 };
  const out: { alertId: string; reason: CorrelationReason }[] = [];
  const mine = new Set(target.parameterKeys);
  for (const o of others) {
    if (o.id === target.id || o.assetId !== target.assetId) continue;
    const shared = o.parameterKeys.some((k) => mine.has(k));
    let reason: CorrelationReason;
    if (shared && instr(o.kind) !== instr(target.kind)) reason = 'INSTRUMENTATION_ON_SHARED_PARAMETER';
    else if (target.componentId && o.componentId === target.componentId) reason = 'SAME_COMPONENT';
    else if (shared) reason = 'SHARED_PARAMETER';
    else reason = 'SAME_ASSET';
    out.push({ alertId: o.id, reason });
  }
  return out.sort((a, b) => rank[a.reason] - rank[b.reason]);
}

/** Alerts are grouped per asset and component in the alert centre. */
export const alertGroupKey = (assetId: string, componentId: string | null): string => `${assetId}:${componentId ?? 'asset'}`;
