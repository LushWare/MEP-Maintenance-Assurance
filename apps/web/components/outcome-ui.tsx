import { Badge } from './ui';

/** One compared criterion of an outcome assessment (before/after pair). */
export interface OutcomePair {
  criterionKey: string; label: string; mandatory: boolean; result: string; preKey: string | null; postKey: string | null;
  pre: number; post: number; unit: string; limitValue: number | null; verdict: string; percentChange: number | null; comparability: string | null; explanation: string;
}

export interface Rate { count: number; of: number; rate: number | null }
export interface EffectivenessGroup {
  key: string; label: string; records: number; lowSample: boolean;
  successful: Rate; partial: Rate; unsuccessful: Rate; overridden: Rate; reopened: Rate; repeatWork: Rate;
}

const fmt = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : String(+n.toFixed(3)));

/**
 * Before/after of each compared criterion (dumbbell, one row per criterion, each on its own
 * scale): before in orange, after in blue, the approved limit as a dashed tick. Values are always
 * written next to the marks (the light orange is below 3:1, so labels carry it) and a table
 * follows on the page; identity is also given by the legend and the label text, never colour alone.
 */
export function BeforeAfterChart({ pairs }: { pairs: OutcomePair[] }) {
  if (!pairs.length) return null;
  const W = 640, rowH = 56, padL = 8, padR = 8, top = 28;
  const H = top + pairs.length * rowH;
  return (
    <figure className="viz-ba">
      <style>{`
        .viz-ba { --ba-before: #f47230; --ba-after: #2563eb; --ba-limit: var(--muted); }
        [data-theme="dark"] .viz-ba { --ba-before: #e76624; --ba-after: #3b82f6; }
        .viz-ba .lbl { fill: var(--muted); font-size: 11px; }
        .viz-ba .val { fill: var(--ink, currentColor); font-size: 11px; font-weight: 600; }
        .viz-ba .name { fill: var(--ink, currentColor); font-size: 12px; font-weight: 600; }
        .viz-ba .row:hover .hit { fill: color-mix(in oklab, var(--brand) 6%, transparent); }
      `}</style>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-soft" aria-hidden>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: 'var(--ba-before)' }} />Before (pre-work)</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: 'var(--ba-after)' }} />After (post-work)</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 w-0 border-l-2 border-dashed" style={{ borderColor: 'var(--ba-limit)' }} />Approved limit</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Before and after values per acceptance criterion; the table below lists the same values">
        {pairs.map((p, i) => {
          const vals = [p.pre, p.post, ...(p.limitValue !== null ? [p.limitValue] : [])];
          let lo = Math.min(...vals), hi = Math.max(...vals);
          if (hi === lo) { lo -= Math.abs(lo) * 0.1 || 1; hi += Math.abs(hi) * 0.1 || 1; }
          const span = hi - lo;
          lo -= span * 0.12; hi += span * 0.12;
          const x = (v: number) => padL + 70 + ((v - lo) / (hi - lo)) * (W - padL - padR - 140);
          const y = top + i * rowH + 30;
          const [xa, xb] = [x(p.pre), x(p.post)];
          const tip = `${p.label}: before ${fmt(p.pre)} ${p.unit}, after ${fmt(p.post)} ${p.unit}${p.limitValue !== null ? `, limit ${fmt(p.limitValue)} ${p.unit}` : ''} — ${p.verdict.replaceAll('_', ' ').toLowerCase()}, criterion ${p.result}`;
          const close = Math.abs(xa - xb) < 46;
          return (
            <g key={p.criterionKey} className="row">
              <title>{tip}</title>
              <rect className="hit" x={0} y={y - 30} width={W} height={rowH} fill="transparent" />
              <text className="name" x={padL} y={y - 14}>{p.label}{p.mandatory ? '' : ' (advisory)'} · {p.result.replaceAll('_', ' ')}</text>
              <line x1={x(lo)} x2={x(hi)} y1={y} y2={y} stroke="var(--line, #e2e8f0)" strokeWidth={1} />
              <line x1={xa} x2={xb} y1={y} y2={y} stroke="var(--muted)" strokeWidth={2} strokeLinecap="round" />
              {p.limitValue !== null && <line x1={x(p.limitValue)} x2={x(p.limitValue)} y1={y - 9} y2={y + 9} stroke="var(--ba-limit)" strokeWidth={2} strokeDasharray="3 2" />}
              <circle cx={xa} cy={y} r={5} fill="var(--ba-before)" stroke="var(--surface)" strokeWidth={2} />
              <circle cx={xb} cy={y} r={5} fill="var(--ba-after)" stroke="var(--surface)" strokeWidth={2} />
              <text className="val" x={xa} y={y + (close ? 18 : 18)} textAnchor={close && xa < xb ? 'end' : close ? 'start' : 'middle'}>{fmt(p.pre)}</text>
              <text className="val" x={xb} y={y + 18} textAnchor={close && xb > xa ? 'start' : close ? 'end' : 'middle'}>{fmt(p.post)}</text>
              <text className="lbl" x={W - padR} y={y + 4} textAnchor="end">{p.unit}</text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

/** A single-series rate bar with its count; sample size is always shown. */
export function RateBar({ rate, tone = 'ok' }: { rate: Rate; tone?: 'ok' | 'warn' | 'bad' | 'brand' }) {
  const pct = rate.rate === null ? 0 : Math.round(rate.rate * 100);
  const bg = { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', brand: 'bg-brand' }[tone];
  return (
    <div className="min-w-[7rem]" title={rate.rate === null ? 'No finalized records' : `${rate.count} of ${rate.of} (${pct}%)`}>
      <div className="text-xs"><span className="font-semibold">{rate.rate === null ? '—' : `${pct}%`}</span> <span className="text-muted">{rate.count}/{rate.of}</span></div>
      <div className="mt-1 h-1.5 w-full rounded-full bg-inset"><div className={`h-1.5 rounded-full ${bg}`} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export const STAGE_LABEL: Record<string, string> = {
  NOT_STARTED: 'Not started', AWAITING_PRE_MEASUREMENTS: 'Awaiting pre-maintenance measurements', PRE_MAINTENANCE_CAPTURED: 'Pre-maintenance condition captured',
  MAINTENANCE_IN_PROGRESS: 'Maintenance in progress', AWAITING_POST_MEASUREMENTS: 'Awaiting post-maintenance measurements', AWAITING_VERIFICATION: 'Awaiting verification',
  PENDING_ENGINEERING_REVIEW: 'Pending engineering review', VERIFIED_SUCCESSFUL: 'Verified successful', VERIFIED_PARTIALLY_SUCCESSFUL: 'Verified partially successful',
  VERIFIED_UNSUCCESSFUL: 'Verified unsuccessful', INCONCLUSIVE: 'Inconclusive', REOPENED: 'Reopened', CANCELLED: 'Cancelled',
};

export function ClassificationBadge({ value }: { value: string | null }) {
  return value ? <Badge status={value === 'PENDING_VERIFICATION' ? 'PENDING' : value} label={value.replaceAll('_', ' ')} /> : <Badge status="NOT_EVALUABLE" label="Not assessed" />;
}
