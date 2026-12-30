/**
 * Maintenance effectiveness analytics (Phase 5, brief §13). Descriptive only: counts and rates
 * over FINAL assurance records, always with the number of records behind them. No rate is shown
 * without its sample count, and nothing here predicts or scores.
 */

export interface RecordOutcomeRow {
  recordId: string;
  assetId: string;
  assetTag?: string | null;
  equipmentType: string;
  procedureKey: string | null;
  facilityId: string | null;
  /** Final outcome (override if any, else automated). Only final records are counted. */
  outcome: 'SUCCESSFUL' | 'PARTIALLY_SUCCESSFUL' | 'UNSUCCESSFUL' | 'INCONCLUSIVE' | 'CANCELLED' | string;
  automated: string | null;
  overridden: boolean;
  finalizedAt: string;
  reopened: boolean;
  /** Record this one is the follow-up of (repeat work), if any. */
  followUpOfRecordId?: string | null;
  /** Relative improvement per parameter, from comparable pairs only (percent, positive = better). */
  improvements?: { parameterKey: string; percent: number | null; absolute: number; unit: string }[];
}

export interface Rate {
  count: number;
  of: number;
  /** null when there is nothing to divide by. */
  rate: number | null;
}

const rate = (count: number, of: number): Rate => ({ count, of, rate: of ? count / of : null });

export interface EffectivenessGroup {
  key: string;
  label: string;
  records: number;
  successful: Rate;
  partial: Rate;
  unsuccessful: Rate;
  overridden: Rate;
  reopened: Rate;
  repeatWork: Rate;
  /** Under the caller's minimum sample for display, if one was given. */
  lowSample: boolean;
}

export interface ImprovementSummary {
  parameterKey: string;
  unit: string;
  samples: number;
  medianPercent: number | null;
  medianAbsolute: number;
  percentSamples: number;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function effectivenessGroups(rows: RecordOutcomeRow[], by: (r: RecordOutcomeRow) => { key: string; label: string } | null, minSample?: number | null): EffectivenessGroup[] {
  const counted = rows.filter((r) => r.outcome !== 'CANCELLED');
  const groups = new Map<string, { label: string; rows: RecordOutcomeRow[] }>();
  for (const r of counted) {
    const k = by(r);
    if (!k) continue;
    const g = groups.get(k.key) ?? { label: k.label, rows: [] };
    g.rows.push(r);
    groups.set(k.key, g);
  }
  return [...groups].map(([key, g]) => {
    const n = g.rows.length;
    const c = (f: (r: RecordOutcomeRow) => boolean) => rate(g.rows.filter(f).length, n);
    return {
      key, label: g.label, records: n,
      successful: c((r) => r.outcome === 'SUCCESSFUL'),
      partial: c((r) => r.outcome === 'PARTIALLY_SUCCESSFUL'),
      unsuccessful: c((r) => r.outcome === 'UNSUCCESSFUL'),
      overridden: c((r) => r.overridden),
      reopened: c((r) => r.reopened),
      repeatWork: c((r) => !!r.followUpOfRecordId),
      lowSample: !!minSample && n < minSample,
    };
  }).sort((a, b) => b.records - a.records || a.label.localeCompare(b.label));
}

export function improvementSummary(rows: RecordOutcomeRow[]): ImprovementSummary[] {
  const by = new Map<string, { unit: string; pct: number[]; abs: number[] }>();
  for (const r of rows) for (const i of r.improvements ?? []) {
    const k = `${i.parameterKey}|${i.unit}`;
    const g = by.get(k) ?? { unit: i.unit, pct: [], abs: [] };
    if (i.percent !== null) g.pct.push(i.percent);
    g.abs.push(i.absolute);
    by.set(k, g);
  }
  return [...by].map(([k, g]) => ({ parameterKey: k.split('|')[0]!, unit: g.unit, samples: g.abs.length, medianPercent: median(g.pct), medianAbsolute: median(g.abs)!, percentSamples: g.pct.length }))
    .sort((a, b) => b.samples - a.samples);
}

/** Outcome counts per calendar month (UTC) of finalization, for the trend view. */
export function outcomeTrend(rows: RecordOutcomeRow[]): { month: string; SUCCESSFUL: number; PARTIALLY_SUCCESSFUL: number; UNSUCCESSFUL: number; total: number }[] {
  const m = new Map<string, { SUCCESSFUL: number; PARTIALLY_SUCCESSFUL: number; UNSUCCESSFUL: number; total: number }>();
  for (const r of rows) {
    if (r.outcome === 'CANCELLED') continue;
    const k = r.finalizedAt.slice(0, 7);
    const g = m.get(k) ?? { SUCCESSFUL: 0, PARTIALLY_SUCCESSFUL: 0, UNSUCCESSFUL: 0, total: 0 };
    if (r.outcome === 'SUCCESSFUL' || r.outcome === 'PARTIALLY_SUCCESSFUL' || r.outcome === 'UNSUCCESSFUL') g[r.outcome]++;
    g.total++;
    m.set(k, g);
  }
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([month, g]) => ({ month, ...g }));
}
