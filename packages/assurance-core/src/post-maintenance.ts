import type {
  AnomalyCategory,
  PostMaintenanceOutcome,
  PostMaintenancePolicyDocument,
  PostMaintenanceWindow,
} from '@tscrm/assurance-contracts';

/**
 * Post-maintenance monitoring (Phase 4 M6, brief §15). After a work order is completed, the original
 * condition is observed for a window an engineer approved. The result says what monitoring saw:
 * recovered, still present, recurring, not enough data, or not observable. It never declares the
 * maintenance successful and never closes an anomaly: people do that, with the verified record.
 */

const WINDOW_KEYS: (keyof PostMaintenanceWindow)[] = ['observationWindowSeconds', 'minEvaluations', 'minEvaluableShare', 'recurrenceWindowSeconds'];

function checkWindow(w: Record<string, unknown>, where: string, partial: boolean): string[] {
  const issues: string[] = [];
  for (const k of Object.keys(w)) if (!(WINDOW_KEYS as string[]).includes(k)) issues.push(`Unknown field ${where}${k}`);
  const int = (k: string, min: number) => {
    const v = w[k];
    if (v === undefined) { if (!partial) issues.push(`${where}${k} is required`); return; }
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min) issues.push(`${where}${k} must be a whole number of at least ${min}`);
  };
  int('observationWindowSeconds', 60);
  int('minEvaluations', 1);
  int('recurrenceWindowSeconds', 0);
  const s = w.minEvaluableShare;
  if (s === undefined) { if (!partial) issues.push(`${where}minEvaluableShare is required`); }
  else if (typeof s !== 'number' || !(s >= 0 && s <= 1)) issues.push(`${where}minEvaluableShare must be between 0 and 1`);
  return issues;
}

export function checkPostMaintenancePolicy(doc: unknown): string[] {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['The policy must be an object'];
  const { byEquipmentType, ...base } = doc as Record<string, unknown>;
  const issues = checkWindow(base, '', false);
  if (byEquipmentType !== undefined) {
    if (!byEquipmentType || typeof byEquipmentType !== 'object' || Array.isArray(byEquipmentType)) issues.push('byEquipmentType must be an object');
    else for (const [t, w] of Object.entries(byEquipmentType)) {
      if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(t)) issues.push(`byEquipmentType: ${t} is not an equipment type code`);
      if (!w || typeof w !== 'object' || Array.isArray(w)) issues.push(`byEquipmentType.${t} must be an object`);
      else issues.push(...checkWindow(w as Record<string, unknown>, `byEquipmentType.${t}.`, true));
    }
  }
  return issues;
}

/** The window for one equipment type: the type's overrides on top of the policy. */
export function effectivePostMaintenanceWindow(doc: PostMaintenancePolicyDocument, equipmentType: string | null): PostMaintenanceWindow {
  const o = (equipmentType && doc.byEquipmentType?.[equipmentType]) || {};
  return {
    observationWindowSeconds: o.observationWindowSeconds ?? doc.observationWindowSeconds,
    minEvaluations: o.minEvaluations ?? doc.minEvaluations,
    minEvaluableShare: o.minEvaluableShare ?? doc.minEvaluableShare,
    recurrenceWindowSeconds: o.recurrenceWindowSeconds ?? doc.recurrenceWindowSeconds,
  };
}

/** Conditions that telemetry does not measure: their recovery is the inspection's to judge. */
export const NOT_OBSERVABLE_CATEGORIES: readonly AnomalyCategory[] = ['MAINTENANCE_DUE', 'EQUIPMENT_EVENT'];

export type EvaluationOutcome = 'TRIGGERED' | 'NOT_TRIGGERED' | 'NOT_EVALUABLE' | 'NOT_APPLICABLE';

export interface RecoveryInput {
  now: Date;
  completedAt: Date;
  windowEndsAt: Date;
  window: PostMaintenanceWindow;
  category: AnomalyCategory;
  /** Sensor-health anomaly: observed by its own status, the asset's evaluations show data flow. */
  instrumentation: boolean;
  anomaly: { status: string; clearedAt: Date | null };
  /** Later occurrences of the same condition (same dedupe key), raised after the maintenance. */
  laterOccurrences: { id: string; raisedAt: Date }[];
  /**
   * Evaluations after the maintenance (the anomaly's rule; for instrumentation, the asset's), or
   * `tally`, the counts kept as each evaluation ran. Stored rule evaluations are change points and
   * heartbeats, not every evaluation, so the service counts as it goes (tallyEvaluation).
   */
  evaluations?: { at: Date; outcome: EvaluationOutcome }[];
  tally?: RecoveryCounts | null;
}

export interface RecoveryCounts { total: number; evaluable: number; triggered: number; lastEvaluableAt: string | null; lastTriggeredAt: string | null }

export interface RecoveryObservation {
  concluded: boolean;
  outcome: PostMaintenanceOutcome | null;
  counts: RecoveryCounts;
  recurrenceAnomalyId: string | null;
  reasons: string[];
}

const OPEN = ['ACTIVE', 'ACKNOWLEDGED'];

export const EMPTY_RECOVERY_COUNTS: RecoveryCounts = { total: 0, evaluable: 0, triggered: 0, lastEvaluableAt: null, lastTriggeredAt: null };

/**
 * Adds one evaluation to the counts, if it falls in the observation window (after the maintenance
 * completed, up to the window's end). NOT_EVALUABLE and NOT_APPLICABLE count as missing data.
 */
export function tallyEvaluation(counts: RecoveryCounts | null | undefined, w: { completedAt: Date; windowEndsAt: Date }, at: Date, outcome: EvaluationOutcome): RecoveryCounts {
  const c = { ...EMPTY_RECOVERY_COUNTS, ...(counts ?? {}) };
  if (!(at > w.completedAt && at <= w.windowEndsAt)) return c;
  const iso = at.toISOString();
  const later = (prev: string | null) => (prev && prev > iso ? prev : iso);
  c.total += 1;
  if (outcome === 'TRIGGERED' || outcome === 'NOT_TRIGGERED') { c.evaluable += 1; c.lastEvaluableAt = later(c.lastEvaluableAt); }
  if (outcome === 'TRIGGERED') { c.triggered += 1; c.lastTriggeredAt = later(c.lastTriggeredAt); }
  return c;
}

export function observeRecovery(i: RecoveryInput): RecoveryObservation {
  const counts: RecoveryCounts = i.tally
    ? { ...EMPTY_RECOVERY_COUNTS, ...i.tally }
    : (i.evaluations ?? []).reduce<RecoveryCounts>((c, e) => tallyEvaluation(c, i, e.at, e.outcome), { ...EMPTY_RECOVERY_COUNTS });
  const out = (concluded: boolean, outcome: PostMaintenanceOutcome | null, reasons: string[], recurrenceAnomalyId: string | null = null): RecoveryObservation => ({ concluded, outcome, counts, recurrenceAnomalyId, reasons });
  const windowText = `${Math.round(i.window.observationWindowSeconds / 60)} min window after the maintenance completed ${i.completedAt.toISOString()}`;

  if (NOT_OBSERVABLE_CATEGORIES.includes(i.category)) {
    return out(true, 'NOT_OBSERVABLE', [`A ${i.category.toLowerCase().replaceAll('_', ' ')} condition is not measured by telemetry: the inspection and its verification judge it.`]);
  }
  const recurrence = i.laterOccurrences
    .filter((o) => o.raisedAt > i.completedAt && o.raisedAt <= i.windowEndsAt)
    .sort((a, b) => a.raisedAt.getTime() - b.raisedAt.getTime())[0];
  if (recurrence) {
    return out(true, 'RECURRING', [`The condition was raised again at ${recurrence.raisedAt.toISOString()}, within the ${windowText}.`], recurrence.id);
  }
  if (i.now < i.windowEndsAt) {
    return out(false, null, [`Observing until ${i.windowEndsAt.toISOString()}: ${counts.evaluable} evaluable evaluation(s) so far, ${counts.triggered} with the condition present.`]);
  }
  const share = counts.total ? counts.evaluable / counts.total : 0;
  if (counts.evaluable < i.window.minEvaluations || share < i.window.minEvaluableShare) {
    return out(true, 'INSUFFICIENT_DATA', [
      `${counts.evaluable} evaluable of ${counts.total} evaluation(s) in the ${windowText}; the policy needs at least ${i.window.minEvaluations} and a share of ${i.window.minEvaluableShare}.`,
      'Missing data is never read as recovery.',
    ]);
  }
  const open = OPEN.includes(i.anomaly.status);
  if (i.instrumentation) {
    return open
      ? out(true, 'PERSISTS', [`The instrumentation condition was still open at the end of the ${windowText}.`])
      : out(true, 'APPARENTLY_RECOVERED', [`Usable data returned and the instrumentation condition stayed clear for the ${windowText}.`]);
  }
  if (counts.triggered > 0) {
    return out(true, 'PERSISTS', [`The original condition was still found in ${counts.triggered} of ${counts.evaluable} evaluable evaluation(s) in the ${windowText} (last at ${counts.lastTriggeredAt}).`]);
  }
  return out(true, 'APPARENTLY_RECOVERED', [
    `The condition was not found in any of ${counts.evaluable} evaluable evaluation(s) in the ${windowText}.`,
    'This is an observation of the condition, not a verified maintenance outcome.',
  ]);
}

/** Whether a new occurrence counts as a recurrence after maintenance, by the policy's window. */
export function recurrenceAfterMaintenance(completedAt: Date, raisedAt: Date, recurrenceWindowSeconds: number | null): { after: boolean; withinWindow: boolean | null; intervalSeconds: number } {
  const intervalSeconds = Math.round((raisedAt.getTime() - completedAt.getTime()) / 1000);
  const after = intervalSeconds > 0;
  const withinWindow = recurrenceWindowSeconds == null || recurrenceWindowSeconds === 0 ? null : after && intervalSeconds <= recurrenceWindowSeconds;
  return { after, withinWindow, intervalSeconds };
}

/**
 * Whether a person may close the anomaly as resolved by maintenance: the condition was observed
 * apparently recovered and the maintenance record was verified by a supervisor.
 */
export function resolutionByMaintenanceAllowed(s: { outcome: PostMaintenanceOutcome | null; verificationStatus: string | null; anomalyStatus: string }): { ok: boolean; reason: string } {
  if (!OPEN.includes(s.anomalyStatus)) return { ok: false, reason: `the anomaly is already ${s.anomalyStatus}` };
  if (s.outcome !== 'APPARENTLY_RECOVERED') return { ok: false, reason: s.outcome ? `post-maintenance monitoring observed ${s.outcome}` : 'post-maintenance monitoring has not concluded' };
  if (s.verificationStatus !== 'VERIFIED') return { ok: false, reason: `the maintenance record is ${s.verificationStatus ?? 'not verified'}` };
  return { ok: true, reason: 'observed apparently recovered and the maintenance record is verified' };
}
