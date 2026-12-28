/**
 * Synthetic signals for simulated data points. These are TEST DATA to exercise the pipeline:
 * they are not equipment values, limits or expected operating ranges, and must never be used as
 * such. Deterministic for a given time and seed, so runs are reproducible.
 */
export type Signal =
  | { kind: 'sine'; mean: number; amplitude: number; periodSeconds: number; noise?: number; decimals?: number }
  | { kind: 'ramp'; start: number; perHour: number; decimals?: number }
  | { kind: 'constant'; value: number | boolean | string }
  | { kind: 'toggle'; periodSeconds: number };

export interface PointSpec {
  /** Gateway-local channel id = assurance.data_points.external_ref. */
  ref: string;
  valueType: 'NUMBER' | 'BOOLEAN' | 'STRING';
  unit?: string;
  signal: Signal;
}

/** Small deterministic hash -> [-1, 1), so "noise" is reproducible. */
function jitter(seed: string, t: number): number {
  let h = 2166136261;
  const s = `${seed}:${t}`;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) / 2 ** 32) * 2 - 1;
}

const round = (v: number, decimals = 2) => Math.round(v * 10 ** decimals) / 10 ** decimals;

export function sample(point: PointSpec, at: Date, startedAt: Date): number | boolean | string {
  const s = point.signal;
  const t = at.getTime() / 1000;
  switch (s.kind) {
    case 'sine':
      return round(s.mean + s.amplitude * Math.sin((2 * Math.PI * t) / s.periodSeconds) + (s.noise ?? 0) * jitter(point.ref, Math.floor(t)), s.decimals);
    case 'ramp':
      return round(s.start + (s.perHour * (at.getTime() - startedAt.getTime())) / 3_600_000, s.decimals);
    case 'constant':
      return s.value;
    case 'toggle':
      return Math.floor(t / s.periodSeconds) % 2 === 0;
  }
}
