import type { Sample } from './telemetry';

/**
 * Equipment usage from a boolean run-status series: running time and starts in [from, to].
 *
 * Between two consecutive GOOD samples the earlier value is assumed to hold, but only for up to
 * `maxGapSeconds` (the data point's staleness setting, a data-handling setting, not an
 * engineering limit). Longer gaps, and time before the first or after the last sample beyond
 * that allowance, are *missing*: the totals are then lower bounds and `complete` is false.
 * A start is a change from not running to running between consecutive samples.
 *
 * telemetry-service computes the same quantities in SQL (UsageService); the unit tests of both
 * use this function as the reference.
 */
export interface UsageResult {
  runtimeSeconds: number;
  starts: number;
  /** Seconds of the period not covered by usable samples. */
  missingSeconds: number;
  complete: boolean;
  firstSampleAt: string | null;
  lastSampleAt: string | null;
  sampleCount: number;
}

export function usageFromSamples(samples: Sample[], from: string, to: string, maxGapSeconds: number): UsageResult {
  const start = Date.parse(from);
  const end = Date.parse(to);
  const maxGap = maxGapSeconds * 1000;
  const pts = samples
    .filter((s) => s.quality === 'GOOD' && typeof s.value === 'boolean')
    .map((s) => ({ t: Date.parse(s.measuredAt), v: s.value as boolean }))
    .filter((s) => s.t >= start && s.t <= end)
    .sort((a, b) => a.t - b.t);
  if (!pts.length) {
    const span = Math.max(0, end - start);
    return { runtimeSeconds: 0, starts: 0, missingSeconds: span / 1000, complete: span === 0, firstSampleAt: null, lastSampleAt: null, sampleCount: 0 };
  }
  let runtime = 0;
  let missing = Math.max(0, pts[0]!.t - start - maxGap);
  let starts = 0;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    const gap = cur.t - prev.t;
    if (prev.v) runtime += Math.min(gap, maxGap);
    missing += Math.max(0, gap - maxGap);
    if (!prev.v && cur.v) starts++;
  }
  const last = pts[pts.length - 1]!;
  const tail = end - last.t;
  if (last.v) runtime += Math.min(tail, maxGap);
  missing += Math.max(0, tail - maxGap);
  return {
    runtimeSeconds: runtime / 1000,
    starts,
    missingSeconds: missing / 1000,
    complete: missing === 0,
    firstSampleAt: new Date(pts[0]!.t).toISOString(),
    lastSampleAt: new Date(last.t).toISOString(),
    sampleCount: pts.length,
  };
}
