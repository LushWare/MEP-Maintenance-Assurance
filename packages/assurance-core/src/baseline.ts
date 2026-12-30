import type { BaselineStatistic } from '@tscrm/assurance-contracts';
import type { Sample } from './telemetry';

/**
 * Baselines (Phase 4, Milestone 2): statistics of one parameter calculated from the asset's own
 * telemetry over a period an engineer chose (commissioning, after maintenance, or a representative
 * historical period). The calculation is deterministic and records everything that went into it, so
 * the approving engineer can judge whether the period and the sample count are representative.
 * Nothing here decides whether a baseline is good enough: that is the engineer's approval.
 *
 * Only GOOD numeric samples are used. With runningOnly, a sample counts only when the asset's run
 * status (the newest GOOD run-status sample at or before it, no older than runStatusMaxAgeSeconds)
 * was true; samples taken while stopped, or with unknown run status, are excluded and counted.
 */

export interface BaselineStatistics {
  mean: number;
  stdDev: number;
  min: number;
  max: number;
  p05: number;
  p50: number;
  p95: number;
  sampleCount: number;
}

export interface BaselineDataQuality {
  /** Samples of any quality in the period. */
  total: number;
  good: number;
  uncertain: number;
  bad: number;
  nonNumeric: number;
  /** GOOD samples excluded because the asset was not running. */
  excludedNotRunning: number;
  /** GOOD samples excluded because run status was missing or stale at the time. */
  excludedRunUnknown: number;
  firstAt: string | null;
  lastAt: string | null;
}

export type BaselineCalculation =
  | { ok: true; statistics: BaselineStatistics; quality: BaselineDataQuality }
  | { ok: false; reason: 'NO_USABLE_SAMPLES' | 'TOO_FEW_SAMPLES' | 'INVALID_PERIOD'; detail: string; quality: BaselineDataQuality };

export interface BaselineOptions {
  from: string;
  to: string;
  runningOnly: boolean;
  /** Run-status samples covering the period (required when runningOnly). */
  runStatus?: Sample[] | null;
  /** How old the newest run-status sample may be and still describe a reading (platform data-handling setting). */
  runStatusMaxAgeSeconds: number;
}

/** Linear-interpolation percentile of sorted values (as SQL percentile_cont). */
export function percentile(sorted: number[], q: number): number {
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export function calculateBaseline(samples: Sample[], opts: BaselineOptions): BaselineCalculation {
  const from = Date.parse(opts.from);
  const to = Date.parse(opts.to);
  const quality: BaselineDataQuality = { total: 0, good: 0, uncertain: 0, bad: 0, nonNumeric: 0, excludedNotRunning: 0, excludedRunUnknown: 0, firstAt: null, lastAt: null };
  if (!(from < to)) return { ok: false, reason: 'INVALID_PERIOD', detail: 'the period must end after it starts', quality };

  const inPeriod = samples.filter((s) => { const t = Date.parse(s.measuredAt); return t >= from && t <= to; }).sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
  const run = (opts.runStatus ?? []).filter((s) => s.quality === 'GOOD' && typeof s.value === 'boolean').sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
  let ri = -1;
  const values: number[] = [];
  for (const s of inPeriod) {
    quality.total++;
    if (s.quality === 'UNCERTAIN') { quality.uncertain++; continue; }
    if (s.quality === 'BAD') { quality.bad++; continue; }
    quality.good++;
    if (typeof s.value !== 'number' || !Number.isFinite(s.value)) { quality.nonNumeric++; continue; }
    if (opts.runningOnly) {
      const t = Date.parse(s.measuredAt);
      while (ri + 1 < run.length && Date.parse(run[ri + 1]!.measuredAt) <= t) ri++;
      const r = ri >= 0 ? run[ri]! : null;
      if (!r || t - Date.parse(r.measuredAt) > opts.runStatusMaxAgeSeconds * 1000) { quality.excludedRunUnknown++; continue; }
      if (r.value !== true) { quality.excludedNotRunning++; continue; }
    }
    values.push(s.value);
    quality.firstAt ??= s.measuredAt;
    quality.lastAt = s.measuredAt;
  }
  if (values.length === 0) return { ok: false, reason: 'NO_USABLE_SAMPLES', detail: `no usable GOOD${opts.runningOnly ? ', running' : ''} samples in the period`, quality };
  if (values.length < 2) return { ok: false, reason: 'TOO_FEW_SAMPLES', detail: 'a standard deviation needs at least two samples', quality };

  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1);
  const sorted = [...values].sort((a, b) => a - b);
  return {
    ok: true,
    quality,
    statistics: {
      mean,
      stdDev: Math.sqrt(variance),
      min: sorted[0]!,
      max: sorted[n - 1]!,
      p05: percentile(sorted, 0.05),
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      sampleCount: n,
    },
  };
}

export interface BaselineComparison {
  statistic: BaselineStatistic;
  baseline: number;
  current: number;
  difference: number;
  /** null when the baseline value is zero. */
  percent: number | null;
}

/**
 * Compare a recent period's statistics with an approved baseline. Purely descriptive: it states the
 * differences, including the shift of the mean in baseline standard deviations, and judges nothing.
 */
export function compareWithBaseline(baseline: Partial<BaselineStatistics>, current: BaselineStatistics): { rows: BaselineComparison[]; meanShiftSigma: number | null } {
  const rows: BaselineComparison[] = [];
  for (const k of ['mean', 'stdDev', 'min', 'max', 'p05', 'p50', 'p95'] as const) {
    const b = baseline[k];
    if (typeof b !== 'number' || !Number.isFinite(b)) continue;
    const c = current[k];
    rows.push({ statistic: k, baseline: b, current: c, difference: c - b, percent: b === 0 ? null : ((c - b) / Math.abs(b)) * 100 });
  }
  const sd = baseline.stdDev;
  const meanShiftSigma = typeof baseline.mean === 'number' && typeof sd === 'number' && sd > 0 ? (current.mean - baseline.mean) / sd : null;
  return { rows, meanShiftSigma };
}
