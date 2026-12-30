import type { ComparabilityStatus } from '@tscrm/assurance-contracts';
import { convertSpan, convertValue } from './units';

/**
 * Measurement provenance and comparability (Phase 5, brief §6–7). Two measurements are compared only
 * after every identity, method and condition check has passed or been stated as a limitation. A
 * shared parameter name alone is never enough. Every limitation or rejection carries its reason.
 */

export type MeasurementSource = 'IOT' | 'MANUAL' | 'BMS' | 'VFD';
export type DataQuality = 'GOOD' | 'UNCERTAIN' | 'BAD';
export type CalibrationState = 'VALID' | 'EXPIRED' | 'UNKNOWN' | 'NOT_REQUIRED';

export interface MeasurementSnapshot {
  measurementId?: string | null;
  measurementKey: string;
  revision?: number;
  assetId: string;
  componentId?: string | null;
  parameterKey: string | null;
  location?: string | null;
  phase: 'PRE' | 'DURING' | 'POST' | 'FOLLOW_UP';
  value: number;
  unit: string;
  uncertainty?: number | null;
  method: string;
  instrumentId?: string | null;
  dataPointIds?: string[];
  measuredAt: string;
  operatingState?: string | null;
  /** The step's operating condition: true confirmed, false stated as not met, null not asked. */
  operatingConditionConfirmed?: boolean | null;
  dataQuality?: DataQuality | null;
  calibration?: { status: CalibrationState; dueAt?: string | null; calibratedAt?: string | null } | null;
  sampleCount?: number | null;
}

/** Where a measurement came from. Manual readings are never presented as IoT. */
export function sourceOf(method: string): MeasurementSource {
  switch (method) {
    case 'TELEMETRY_WINDOW': return 'IOT';
    case 'BMS_READING': return 'BMS';
    case 'VFD_READING': return 'VFD';
    default: return 'MANUAL';
  }
}

export type CheckResult = 'OK' | 'LIMITATION' | 'REVIEW' | 'MISSING' | 'FAIL';
export interface ComparabilityCheck { check: string; result: CheckResult; detail: string }

export interface Comparability {
  status: ComparabilityStatus;
  checks: ComparabilityCheck[];
  /** Reasons for any status other than COMPARABLE. */
  reasons: string[];
  /** Both values in the post-maintenance measurement's unit (when the units could be reconciled). */
  normalized: { pre: number; post: number; unit: string; preUncertainty: number; postUncertainty: number } | null;
}

export interface ComparabilityOptions {
  /** Maintenance start and completion, when known: pre must be before the start, post after completion. */
  maintenanceStartedAt?: string | null;
  maintenanceCompletedAt?: string | null;
  /** Approved maximum age of each reading relative to the maintenance (seconds). Absent = not checked. */
  maxPreAgeSeconds?: number | null;
  maxPostDelaySeconds?: number | null;
}

/** Problems with one measurement on its own, before it is used for anything. */
export function validateMeasurement(m: MeasurementSnapshot): ComparabilityCheck[] {
  const out: ComparabilityCheck[] = [];
  if (!Number.isFinite(m.value)) out.push({ check: 'value', result: 'FAIL', detail: `${m.measurementKey}: value is not a finite number` });
  if (m.dataQuality === 'BAD') out.push({ check: 'data quality', result: 'FAIL', detail: `${m.measurementKey}: data quality BAD` });
  else if (m.dataQuality === 'UNCERTAIN') out.push({ check: 'data quality', result: 'LIMITATION', detail: `${m.measurementKey}: data quality UNCERTAIN` });
  if (m.method === 'TELEMETRY_WINDOW' && !(m.sampleCount && m.sampleCount > 0)) out.push({ check: 'samples', result: 'FAIL', detail: `${m.measurementKey}: telemetry reading with no samples` });
  if (m.calibration?.status === 'EXPIRED') out.push({ check: 'calibration', result: 'REVIEW', detail: `${m.measurementKey}: instrument calibration expired${m.calibration.dueAt ? ` (due ${m.calibration.dueAt.slice(0, 10)})` : ''}` });
  else if (m.method === 'MANUAL_INSTRUMENT' && m.calibration?.status === 'UNKNOWN') out.push({ check: 'calibration', result: 'LIMITATION', detail: `${m.measurementKey}: instrument calibration status unknown` });
  if (m.operatingConditionConfirmed === false) out.push({ check: 'operating condition', result: 'REVIEW', detail: `${m.measurementKey}: the step's operating condition was stated as not met` });
  return out;
}

const RANK: Record<ComparabilityStatus, number> = { COMPARABLE: 0, COMPARABLE_WITH_LIMITATIONS: 1, INSUFFICIENT_DATA: 2, REQUIRES_ENGINEERING_REVIEW: 3, NOT_COMPARABLE: 4 };
const STATUS_OF: Record<CheckResult, ComparabilityStatus> = { OK: 'COMPARABLE', LIMITATION: 'COMPARABLE_WITH_LIMITATIONS', MISSING: 'INSUFFICIENT_DATA', REVIEW: 'REQUIRES_ENGINEERING_REVIEW', FAIL: 'NOT_COMPARABLE' };
const RUNNING = new Set(['RUNNING']);
const STILL = new Set(['STOPPED', 'STANDBY']);

/**
 * Whether a pre- and a post-maintenance measurement may be compared (brief §7.1). The worst check
 * decides: NOT_COMPARABLE > REQUIRES_ENGINEERING_REVIEW > INSUFFICIENT_DATA > COMPARABLE_WITH_LIMITATIONS.
 */
export function assessComparability(pre: MeasurementSnapshot | null | undefined, post: MeasurementSnapshot | null | undefined, opts: ComparabilityOptions = {}): Comparability {
  const checks: ComparabilityCheck[] = [];
  const add = (check: string, result: CheckResult, detail: string) => checks.push({ check, result, detail });
  if (!pre || !post) {
    add('presence', 'MISSING', !pre && !post ? 'No pre- or post-maintenance measurement' : !pre ? 'No pre-maintenance measurement' : 'No post-maintenance measurement');
    return finish(checks, null);
  }

  // 1-3. identity
  if (pre.assetId !== post.assetId) add('equipment', 'FAIL', 'Measured on different equipment');
  if (pre.parameterKey && post.parameterKey && pre.parameterKey !== post.parameterKey) add('parameter', 'FAIL', `Different parameters: ${pre.parameterKey} vs ${post.parameterKey}`);
  else if (!pre.parameterKey || !post.parameterKey) add('parameter', 'LIMITATION', 'Paired by the procedure, not by a parameter key');
  else add('parameter', 'OK', pre.parameterKey);
  if (pre.componentId && post.componentId && pre.componentId !== post.componentId) add('component', 'FAIL', 'Measured on different components');

  // 4. unit
  const v = convertValue(pre.value, pre.unit, post.unit);
  const u = convertSpan(pre.uncertainty ?? 0, pre.unit, post.unit);
  let normalized: Comparability['normalized'] = null;
  if (!v.ok) add('unit', 'FAIL', v.reason);
  else {
    if (v.converted) add('unit', 'OK', `pre converted from ${pre.unit} to ${post.unit}`);
    normalized = { pre: v.value, post: post.value, unit: post.unit, preUncertainty: u.ok ? u.value : 0, postUncertainty: post.uncertainty ?? 0 };
  }

  // 5-7. method, location, instrument
  if (pre.method !== post.method) add('method', 'LIMITATION', `Different methods: ${pre.method} before, ${post.method} after`);
  if (pre.location && post.location && pre.location.trim().toLowerCase() !== post.location.trim().toLowerCase()) add('location', 'FAIL', `Different measurement locations: "${pre.location}" vs "${post.location}"`);
  else if (!pre.location !== !post.location) add('location', 'LIMITATION', 'Measurement location recorded for only one of the two readings');
  if (pre.instrumentId && post.instrumentId && pre.instrumentId !== post.instrumentId) add('instrument', 'LIMITATION', 'Different instruments before and after');
  const preIot = new Set(pre.dataPointIds ?? []);
  if (preIot.size && post.dataPointIds?.length && !post.dataPointIds.some((d) => preIot.has(d))) add('sensor', 'LIMITATION', 'Different data points before and after');

  // 8. timing
  const tPre = Date.parse(pre.measuredAt);
  const tPost = Date.parse(post.measuredAt);
  if (!(tPost > tPre)) add('timestamp', 'FAIL', 'The post-maintenance reading is not later than the pre-maintenance reading');
  if (opts.maintenanceStartedAt && tPre > Date.parse(opts.maintenanceStartedAt)) add('timestamp', 'REVIEW', 'The pre-maintenance reading was taken after maintenance started');
  if (opts.maintenanceCompletedAt && tPost < Date.parse(opts.maintenanceCompletedAt)) add('timestamp', 'REVIEW', 'The post-maintenance reading was taken before maintenance was completed');
  if (opts.maxPreAgeSeconds && opts.maintenanceStartedAt && Date.parse(opts.maintenanceStartedAt) - tPre > opts.maxPreAgeSeconds * 1000) add('staleness', 'MISSING', `The pre-maintenance reading is older than the approved ${opts.maxPreAgeSeconds} s capture window`);
  if (opts.maxPostDelaySeconds && opts.maintenanceCompletedAt && tPost - Date.parse(opts.maintenanceCompletedAt) > opts.maxPostDelaySeconds * 1000) add('staleness', 'MISSING', `The post-maintenance reading is later than the approved ${opts.maxPostDelaySeconds} s capture window`);

  // 9-10. operating state and conditions
  const a = pre.operatingState ?? null;
  const b = post.operatingState ?? null;
  if (a && b) {
    if ((RUNNING.has(a) && STILL.has(b)) || (STILL.has(a) && RUNNING.has(b))) add('operating state', 'FAIL', `Operating states differ: ${a} before, ${b} after`);
    else if (a !== b) add('operating state', 'LIMITATION', `Operating states differ: ${a} before, ${b} after`);
  } else add('operating state', 'LIMITATION', `Operating state not recorded ${!a && !b ? 'for either reading' : !a ? 'before maintenance' : 'after maintenance'}`);

  // 11-12. data quality, calibration, condition statements of each reading
  for (const c of [...validateMeasurement(pre), ...validateMeasurement(post)]) checks.push(c);
  return finish(checks, normalized);
}

function finish(checks: ComparabilityCheck[], normalized: Comparability['normalized']): Comparability {
  let status: ComparabilityStatus = 'COMPARABLE';
  for (const c of checks) if (RANK[STATUS_OF[c.result]] > RANK[status]) status = STATUS_OF[c.result];
  return { status, checks, reasons: checks.filter((c) => c.result !== 'OK').map((c) => `${c.check}: ${c.detail}`), normalized: status === 'NOT_COMPARABLE' ? null : normalized };
}

/** The statuses under which a comparison result may be used for a decision. */
export const usableComparability = (s: ComparabilityStatus): boolean => s === 'COMPARABLE' || s === 'COMPARABLE_WITH_LIMITATIONS';
