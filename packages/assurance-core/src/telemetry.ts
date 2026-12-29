import type { SourceQuality, TelemetryReading } from '@tscrm/assurance-contracts';

/** Quality assigned by HVACtor on ingestion (independent of what the source claimed). */
export type QualityStatus = 'GOOD' | 'UNCERTAIN' | 'BAD';

export type QualityFlag =
  | 'SOURCE_BAD'
  | 'SOURCE_UNCERTAIN'
  | 'NULL_VALUE'
  | 'NON_NUMERIC'
  | 'OUT_OF_SENSOR_RANGE'
  | 'UNIT_MISMATCH'
  | 'FUTURE_TIMESTAMP'
  | 'CLOCK_UNSYNCHRONIZED'
  | 'LATE_ARRIVAL'
  | 'CALIBRATION_OVERDUE'
  | 'UNMAPPED';

/** Registered data point (sensor channel / BMS point / VFD register) as the ingestor sees it. */
export interface DataPointProfile {
  dataPointId: string;
  valueType: 'number' | 'boolean' | 'string';
  unit: string;
  measurementRangeMin?: number | null;
  measurementRangeMax?: number | null;
  calibrationDueAt?: string | null;
  mapped: boolean;
}

export interface QualityAssessment {
  quality: QualityStatus;
  flags: QualityFlag[];
  value: number | boolean | string | null;
}

export interface QualityOptions {
  receivedAt: string;
  /** Readings stamped further in the future than this are BAD (clock fault). */
  maxFutureSkewSeconds: number;
  /** Arrival later than this is flagged LATE_ARRIVAL (still usable). */
  lateArrivalSeconds: number;
  clockSynchronized?: boolean;
}

/**
 * Deterministic per-reading quality assessment. Rules for HVACtor-assigned quality:
 * BAD   = unusable for decisions (bad source, null, wrong type, outside the sensor's
 *         physical measurement range, wrong unit, timestamp in the future, unmapped).
 * UNCERTAIN = usable only by rules that explicitly accept it (source uncertain,
 *         calibration overdue, gateway clock not synchronised).
 * Late arrival alone does not degrade quality: buffered data is still valid data.
 */
export function assessReading(reading: TelemetryReading, profile: DataPointProfile, opts: QualityOptions): QualityAssessment {
  const flags: QualityFlag[] = [];
  let bad = false;
  let uncertain = false;

  if (!profile.mapped) { flags.push('UNMAPPED'); bad = true; }
  const src: SourceQuality = reading.sourceQuality ?? 'GOOD';
  if (src === 'BAD') { flags.push('SOURCE_BAD'); bad = true; }
  if (src === 'UNCERTAIN') { flags.push('SOURCE_UNCERTAIN'); uncertain = true; }

  const v = reading.value;
  if (v === null || v === undefined) { flags.push('NULL_VALUE'); bad = true; }
  else if (profile.valueType === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) { flags.push('NON_NUMERIC'); bad = true; }
  else if (profile.valueType === 'boolean' && typeof v !== 'boolean') { flags.push('NON_NUMERIC'); bad = true; }

  if (typeof v === 'number' && Number.isFinite(v)) {
    const lo = profile.measurementRangeMin;
    const hi = profile.measurementRangeMax;
    if ((lo !== null && lo !== undefined && v < lo) || (hi !== null && hi !== undefined && v > hi)) {
      flags.push('OUT_OF_SENSOR_RANGE');
      bad = true;
    }
  }
  if (reading.unit !== undefined && reading.unit !== profile.unit) { flags.push('UNIT_MISMATCH'); bad = true; }

  const measured = Date.parse(reading.measuredAt);
  const received = Date.parse(opts.receivedAt);
  if (measured - received > opts.maxFutureSkewSeconds * 1000) { flags.push('FUTURE_TIMESTAMP'); bad = true; }
  if (received - measured > opts.lateArrivalSeconds * 1000) flags.push('LATE_ARRIVAL');
  if (opts.clockSynchronized === false) { flags.push('CLOCK_UNSYNCHRONIZED'); uncertain = true; }
  if (profile.calibrationDueAt && Date.parse(profile.calibrationDueAt) < measured) { flags.push('CALIBRATION_OVERDUE'); uncertain = true; }

  // The raw value is always kept (BAD readings are stored for diagnosis, never used for decisions).
  return { quality: bad ? 'BAD' : uncertain ? 'UNCERTAIN' : 'GOOD', flags, value: v ?? null };
}

/** Dedup key: one stored reading per data point per instant. The DB enforces the same key. */
export function readingKey(dataPointId: string, measuredAt: string): string {
  return `${dataPointId}@${new Date(measuredAt).toISOString()}`;
}

/** Split a batch into new readings and duplicates (within the batch and against already-stored keys). */
export function dedupeReadings<T extends TelemetryReading>(readings: T[], alreadyStored: Set<string>): { fresh: T[]; duplicates: T[] } {
  const seen = new Set<string>(alreadyStored);
  const fresh: T[] = [];
  const duplicates: T[] = [];
  for (const r of readings) {
    const k = readingKey(r.dataPointId, r.measuredAt);
    if (seen.has(k)) duplicates.push(r);
    else { seen.add(k); fresh.push(r); }
  }
  return { fresh, duplicates };
}

/** Detect gaps in a per-data-point sequence (gateway restarts reset nothing: seq is persisted on the gateway). */
export function sequenceGaps(seqs: number[]): { from: number; to: number }[] {
  const sorted = [...new Set(seqs)].sort((a, b) => a - b);
  const gaps: { from: number; to: number }[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (cur - prev > 1) gaps.push({ from: prev + 1, to: cur - 1 });
  }
  return gaps;
}

export function isStale(lastMeasuredAt: string | null | undefined, now: string, staleAfterSeconds: number): boolean {
  if (!lastMeasuredAt) return true;
  return Date.parse(now) - Date.parse(lastMeasuredAt) > staleAfterSeconds * 1000;
}

// ---------------------------------------------------------------- aggregation

export interface Sample {
  measuredAt: string;
  value: number | boolean | string | null;
  quality: QualityStatus;
}

export type AggregationResult =
  | { ok: true; value: number | boolean | string; sampleCount: number; newestAt: string; oldestAt: string; /** UNCERTAIN samples among those used. */ uncertainCount: number }
  | { ok: false; reason: 'MISSING_DATA' | 'STALE_DATA' | 'INSUFFICIENT_SAMPLES' | 'BAD_QUALITY' | 'NON_NUMERIC'; detail: string };

export interface AggregationSpec {
  aggregation: 'LATEST' | 'AVG' | 'MIN' | 'MAX' | 'EWMA';
  windowSeconds?: number;
  maxAgeSeconds: number;
  minSamples?: number;
  acceptUncertainQuality?: boolean;
  /** EWMA: span in samples (smoothing factor 2 / (span + 1)). */
  ewmaSpanSamples?: number;
}

export function aggregate(samples: Sample[], spec: AggregationSpec, now: string): AggregationResult {
  if (samples.length === 0) return { ok: false, reason: 'MISSING_DATA', detail: 'No samples' };
  const nowMs = Date.parse(now);
  const usable = samples
    .filter((s) => s.quality === 'GOOD' || (spec.acceptUncertainQuality === true && s.quality === 'UNCERTAIN'))
    .filter((s) => s.value !== null && Date.parse(s.measuredAt) <= nowMs)
    .sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
  if (usable.length === 0) return { ok: false, reason: 'BAD_QUALITY', detail: `${samples.length} samples, none of usable quality` };

  const newest = usable[usable.length - 1]!;
  if (nowMs - Date.parse(newest.measuredAt) > spec.maxAgeSeconds * 1000) {
    return { ok: false, reason: 'STALE_DATA', detail: `Newest usable sample ${newest.measuredAt} older than ${spec.maxAgeSeconds}s` };
  }
  if (spec.aggregation === 'LATEST') {
    return { ok: true, value: newest.value as number | boolean | string, sampleCount: 1, newestAt: newest.measuredAt, oldestAt: newest.measuredAt, uncertainCount: newest.quality === 'UNCERTAIN' ? 1 : 0 };
  }
  const windowStart = nowMs - (spec.windowSeconds ?? 0) * 1000;
  const inWindow = usable.filter((s) => Date.parse(s.measuredAt) >= windowStart);
  const minSamples = spec.minSamples ?? 1;
  if (inWindow.length < minSamples) {
    return { ok: false, reason: 'INSUFFICIENT_SAMPLES', detail: `${inWindow.length} usable samples in window, ${minSamples} required` };
  }
  const nums = inWindow.map((s) => s.value);
  if (!nums.every((x): x is number => typeof x === 'number')) return { ok: false, reason: 'NON_NUMERIC', detail: `${spec.aggregation} requires numeric samples` };
  let value: number;
  if (spec.aggregation === 'EWMA') {
    const span = spec.ewmaSpanSamples;
    if (!span || span < 2) return { ok: false, reason: 'NON_NUMERIC', detail: 'EWMA requires ewmaSpanSamples >= 2' };
    value = ewma(nums, span);
  } else {
    value = spec.aggregation === 'AVG' ? nums.reduce((a, b) => a + b, 0) / nums.length : spec.aggregation === 'MIN' ? Math.min(...nums) : Math.max(...nums);
  }
  const uncertainCount = inWindow.filter((s) => s.quality === 'UNCERTAIN').length;
  return { ok: true, value, sampleCount: inWindow.length, newestAt: newest.measuredAt, oldestAt: inWindow[0]!.measuredAt, uncertainCount };
}

/** Exponentially weighted moving average of values (oldest first), seeded with the first value. */
export function ewma(values: number[], spanSamples: number): number {
  const alpha = 2 / (spanSamples + 1);
  let m = values[0]!;
  for (let i = 1; i < values.length; i++) m = alpha * values[i]! + (1 - alpha) * m;
  return m;
}

/**
 * Least-squares line through the samples. Returns the slope per hour and the fitted values at the
 * first and last sample times (a change estimate that one noisy sample cannot dominate).
 */
export function linearFit(samples: { measuredAt: string; value: number }[]): { slopePerHour: number; fittedStart: number; fittedEnd: number; hours: number } | null {
  if (samples.length < 2) return null;
  const t0 = Date.parse(samples[0]!.measuredAt);
  const xs = samples.map((s) => (Date.parse(s.measuredAt) - t0) / 3_600_000);
  const ys = samples.map((s) => s.value);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  if (den === 0) return null;
  const slope = num / den;
  const intercept = my - slope * mx;
  const hours = xs[n - 1]!;
  return { slopePerHour: slope, fittedStart: intercept, fittedEnd: intercept + slope * hours, hours };
}

/** Ordinary least-squares slope, in value units per hour. */
export function slopePerHour(samples: { measuredAt: string; value: number }[]): number | null {
  if (samples.length < 2) return null;
  const t0 = Date.parse(samples[0]!.measuredAt);
  const xs = samples.map((s) => (Date.parse(s.measuredAt) - t0) / 3_600_000);
  const ys = samples.map((s) => s.value);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  return den === 0 ? null : num / den;
}

/** Derived parameters (template `derivation`), computed from time-aligned inputs. */
export function derive(operator: 'difference' | 'sum' | 'ratio', a: number, b: number): number | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (operator === 'difference') return a - b;
  if (operator === 'sum') return a + b;
  return b === 0 ? null : a / b;
}

/**
 * Time-align two sample series for a derived parameter: pairs each sample of A
 * with the nearest sample of B no further than toleranceSeconds away. The derived
 * sample takes the worse of the two qualities.
 */
export function deriveSeries(
  operator: 'difference' | 'sum' | 'ratio',
  a: Sample[],
  b: Sample[],
  toleranceSeconds: number,
): Sample[] {
  const rank: Record<QualityStatus, number> = { GOOD: 0, UNCERTAIN: 1, BAD: 2 };
  const out: Sample[] = [];
  const bs = [...b].sort((x, y) => Date.parse(x.measuredAt) - Date.parse(y.measuredAt));
  for (const sa of a) {
    const ta = Date.parse(sa.measuredAt);
    let best: Sample | undefined;
    let bestDt = Infinity;
    for (const sb of bs) {
      const dt = Math.abs(Date.parse(sb.measuredAt) - ta);
      if (dt < bestDt) { bestDt = dt; best = sb; }
    }
    if (!best || bestDt > toleranceSeconds * 1000) continue;
    if (typeof sa.value !== 'number' || typeof best.value !== 'number') continue;
    const v = derive(operator, sa.value, best.value);
    if (v === null) continue;
    out.push({ measuredAt: sa.measuredAt, value: v, quality: rank[sa.quality] >= rank[best.quality] ? sa.quality : best.quality });
  }
  return out;
}

export interface DerivedParameterSpec {
  parameterKey: string;
  operator: 'difference' | 'sum' | 'ratio';
  operands: [string, string];
}

/**
 * Add the series of derived parameters (template derivations, e.g. pump differential pressure =
 * discharge - suction) to a samples map, from their operands' samples. A derived sample exists only
 * where both operands have a reading within toleranceSeconds, and takes the worse quality. Series
 * already present (measured directly) are kept as they are.
 */
export function withDerivedSeries(samples: Record<string, Sample[]>, derived: DerivedParameterSpec[], toleranceSeconds: number): Record<string, Sample[]> {
  const out = { ...samples };
  for (const d of derived) {
    if (out[d.parameterKey]?.length) continue;
    const a = out[d.operands[0]] ?? [];
    const b = out[d.operands[1]] ?? [];
    out[d.parameterKey] = a.length && b.length ? deriveSeries(d.operator, a, b, toleranceSeconds) : [];
  }
  return out;
}
