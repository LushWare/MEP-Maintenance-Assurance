import type { AcceptanceCriterion } from '@tscrm/assurance-contracts';
import type { Sample } from './telemetry';

/**
 * Before-and-after comparison (Phase 5, brief §8). Pure arithmetic on values that the
 * comparability layer has already accepted. The direction of improvement is never assumed: it
 * comes from the approved criterion (a "below the limit" criterion means lower is better, a
 * "within the range" criterion means closer to the range is better, and so on).
 */

export type ImprovementDirection = 'DECREASE' | 'INCREASE' | 'TOWARDS_TARGET' | 'INTO_RANGE';
export type ChangeVerdict = 'IMPROVED' | 'UNCHANGED' | 'WORSENED' | 'NOT_DETERMINED';

export interface ValueComparison {
  pre: number;
  post: number;
  unit: string;
  absoluteChange: number;
  /** null when the pre value is zero or within its uncertainty of zero (see percentNote). */
  percentChange: number | null;
  percentNote: string | null;
  direction: ImprovementDirection | null;
  /** Improvement in the configured direction (positive = better), when a direction is known. */
  improvement: number | null;
  /** Combined measurement uncertainty: changes within it are UNCHANGED. */
  uncertainty: number;
  verdict: ChangeVerdict;
  explanation: string;
}

const fmt = (n: number): string => String(+n.toFixed(4));

/**
 * Percentage change, refused where it is not meaningful: a zero baseline, or a baseline within its
 * own measurement uncertainty of zero (where a percentage would be dominated by noise).
 */
export function percentChange(pre: number, post: number, preUncertainty = 0): { value: number | null; note: string | null } {
  if (pre === 0) return { value: null, note: 'Percentage change undefined: the pre-maintenance value is zero; use the absolute change' };
  if (Math.abs(pre) <= preUncertainty) return { value: null, note: `Percentage change not meaningful: the pre-maintenance value is within its uncertainty (${fmt(preUncertainty)}) of zero; use the absolute change` };
  return { value: ((post - pre) / Math.abs(pre)) * 100, note: null };
}

/** Distance from a target or from a range (0 inside the range). */
const distance = (v: number, d: { target?: number | null; low?: number | null; high?: number | null }): number | null => {
  if (d.target !== undefined && d.target !== null) return Math.abs(v - d.target);
  if (d.low !== undefined || d.high !== undefined) {
    if (d.low !== null && d.low !== undefined && v < d.low) return d.low - v;
    if (d.high !== null && d.high !== undefined && v > d.high) return v - d.high;
    return 0;
  }
  return null;
};

export function compareValues(
  pre: number,
  post: number,
  opts: { unit: string; direction?: ImprovementDirection | null; preUncertainty?: number; postUncertainty?: number; target?: number | null; low?: number | null; high?: number | null },
): ValueComparison {
  const uncertainty = Math.sqrt((opts.preUncertainty ?? 0) ** 2 + (opts.postUncertainty ?? 0) ** 2);
  const absoluteChange = post - pre;
  const pc = percentChange(pre, post, opts.preUncertainty ?? 0);
  const direction = opts.direction ?? null;
  let improvement: number | null = null;
  if (direction === 'DECREASE') improvement = pre - post;
  else if (direction === 'INCREASE') improvement = post - pre;
  else if (direction === 'TOWARDS_TARGET' || direction === 'INTO_RANGE') {
    const d0 = distance(pre, opts);
    const d1 = distance(post, opts);
    improvement = d0 === null || d1 === null ? null : d0 - d1;
  }
  let verdict: ChangeVerdict;
  if (improvement === null) verdict = 'NOT_DETERMINED';
  else if (improvement > uncertainty) verdict = 'IMPROVED';
  else if (-improvement > uncertainty) verdict = 'WORSENED';
  else verdict = 'UNCHANGED';
  const what = direction === 'DECREASE' ? 'lower is better' : direction === 'INCREASE' ? 'higher is better' : direction === 'TOWARDS_TARGET' ? 'closer to the approved target is better' : direction === 'INTO_RANGE' ? 'closer to the approved range is better' : 'no approved direction';
  const explanation = `${fmt(pre)} → ${fmt(post)} ${opts.unit}: change ${absoluteChange >= 0 ? '+' : ''}${fmt(absoluteChange)}${pc.value !== null ? ` (${pc.value >= 0 ? '+' : ''}${fmt(pc.value)}%)` : ''}; ${what}${uncertainty > 0 ? `, uncertainty ${fmt(uncertainty)}` : ''}: ${verdict.toLowerCase().replace('_', ' ')}`;
  return { pre, post, unit: opts.unit, absoluteChange, percentChange: pc.value, percentNote: pc.note, direction, improvement, uncertainty, verdict, explanation };
}

/** The direction of improvement an approved criterion implies (null: the criterion implies none). */
export function directionOf(c: Pick<AcceptanceCriterion, 'kind' | 'limit' | 'improvement'>): ImprovementDirection | null {
  switch (c.kind) {
    case 'IMPROVEMENT': {
      const d = c.improvement?.direction;
      return d === 'DECREASE' || d === 'NOT_INCREASE' ? 'DECREASE' : d === 'INCREASE' || d === 'NOT_DECREASE' ? 'INCREASE' : null;
    }
    case 'WITHIN_LIMIT': return c.limit?.op === 'lt' || c.limit?.op === 'lte' ? 'DECREASE' : c.limit ? 'INCREASE' : null;
    case 'WITHIN_RANGE': return 'INTO_RANGE';
    case 'BASELINE_TOLERANCE':
    case 'TARGET_TOLERANCE': return 'TOWARDS_TARGET';
    default: return null;
  }
}

// ---------------------------------------------------------------- trends

export type Slope = { ok: true; perHour: number; samples: number; spanHours: number } | { ok: false; reason: string };

/** Least-squares slope of numeric samples, per hour. At least three samples over a non-zero span. */
export function trendSlope(samples: Pick<Sample, 'measuredAt' | 'value'>[]): Slope {
  const pts = samples.filter((s) => typeof s.value === 'number' && Number.isFinite(s.value)).map((s) => ({ t: Date.parse(s.measuredAt) / 3_600_000, v: s.value as number }));
  if (pts.length < 3) return { ok: false, reason: `${pts.length} usable sample(s); at least 3 are needed for a trend` };
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.t, 0) / n;
  const mv = pts.reduce((a, p) => a + p.v, 0) / n;
  const sxx = pts.reduce((a, p) => a + (p.t - mt) ** 2, 0);
  if (sxx === 0) return { ok: false, reason: 'All samples have the same timestamp' };
  const sxy = pts.reduce((a, p) => a + (p.t - mt) * (p.v - mv), 0);
  const span = Math.max(...pts.map((p) => p.t)) - Math.min(...pts.map((p) => p.t));
  return { ok: true, perHour: sxy / sxx, samples: n, spanHours: span };
}

export interface TrendComparison {
  pre: Slope;
  post: Slope;
  verdict: ChangeVerdict;
  explanation: string;
}

/**
 * Compares the rate of change before and after maintenance (e.g. the previously detected rise of a
 * filter differential pressure). `direction` is the change that counts as deterioration.
 */
export function compareTrends(preSamples: Pick<Sample, 'measuredAt' | 'value'>[], postSamples: Pick<Sample, 'measuredAt' | 'value'>[], direction: 'INCREASE' | 'DECREASE' | 'ANY' = 'ANY'): TrendComparison {
  const pre = trendSlope(preSamples);
  const post = trendSlope(postSamples);
  if (!pre.ok || !post.ok) return { pre, post, verdict: 'NOT_DETERMINED', explanation: `Trend not determined: ${!pre.ok ? `before: ${pre.reason}` : ''}${!pre.ok && !post.ok ? '; ' : ''}${!post.ok ? `after: ${post.reason}` : ''}` };
  const bad = (s: number) => (direction === 'INCREASE' ? Math.max(0, s) : direction === 'DECREASE' ? Math.max(0, -s) : Math.abs(s));
  const b0 = bad(pre.perHour);
  const b1 = bad(post.perHour);
  const verdict: ChangeVerdict = b1 < b0 ? 'IMPROVED' : b1 > b0 ? 'WORSENED' : 'UNCHANGED';
  return { pre, post, verdict, explanation: `rate ${fmt(pre.perHour)}/h before, ${fmt(post.perHour)}/h after (${direction === 'ANY' ? 'any change' : direction.toLowerCase()} counted): ${verdict.toLowerCase()}` };
}
