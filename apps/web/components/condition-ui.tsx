import { Activity, AlertOctagon, AlertTriangle, ChevronRight, Factory, Gauge, Info, ListChecks, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ghostButtonCls, inputCls } from './styles';

/** Building blocks shared by the alert and anomaly lists (Conditions section). Server-safe. */

const SEVERITY: Record<string, { rail: string; tile: string; icon: LucideIcon; label: string }> = {
  CRITICAL: { rail: 'bg-bad', tile: 'bg-bad/15 text-bad', icon: AlertOctagon, label: 'Urgent' },
  WARNING: { rail: 'bg-warn', tile: 'bg-warn/15 text-warn', icon: AlertTriangle, label: 'Warning' },
  INFO: { rail: 'bg-info', tile: 'bg-info/15 text-info', icon: Info, label: 'For information' },
  // Recommendation priorities use the same visual scale.
  EMERGENCY: { rail: 'bg-bad', tile: 'bg-bad/15 text-bad', icon: AlertOctagon, label: 'Emergency' },
  HIGH: { rail: 'bg-warn', tile: 'bg-warn/15 text-warn', icon: AlertTriangle, label: 'High' },
  MEDIUM: { rail: 'bg-info', tile: 'bg-info/15 text-info', icon: Info, label: 'Medium' },
  LOW: { rail: 'bg-line-strong', tile: 'bg-raised text-muted', icon: Info, label: 'Low' },
  ROUTINE: { rail: 'bg-line-strong', tile: 'bg-raised text-muted', icon: Info, label: 'Routine' },
};
const sev = (s: string) => SEVERITY[s] ?? { rail: 'bg-line-strong', tile: 'bg-raised text-muted', icon: Info, label: s.toLowerCase() };

export const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();

const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'with', 'from', 'as']);
/** Title Case for headings built from status values ("resolved by maintenance" → "Resolved by Maintenance"). */
export const titleCase = (v: string) => v.split(' ').map((w, i, all) => (i > 0 && i < all.length - 1 && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

/** "5 min ago", "3 h ago", "in 2 d" (future, e.g. a due date); the exact time goes in the title attribute. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diff = (Date.now() - Date.parse(iso)) / 1000;
  const s = Math.abs(diff);
  const span = s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`;
  if (s < 60) return diff >= 0 ? 'just now' : 'in under a minute';
  if (s >= 86400 * 30) return new Date(iso).toLocaleDateString();
  return diff >= 0 ? `${span} ago` : `in ${span}`;
}

export function TimeAgo({ at, prefix }: { at: string | null | undefined; prefix?: string }) {
  return <time dateTime={at ?? undefined} title={at ? new Date(at).toLocaleString() : undefined}>{prefix ? `${prefix} ` : ''}{ago(at)}</time>;
}

/** Severity (or priority) totals as tiles; each links to the list filtered on that level (click again to clear). */
export function SeveritySummary({ counts, current, hrefFor, extra = [], levels = ['CRITICAL', 'WARNING', 'INFO'] }: {
  levels?: string[];
  counts: Record<string, number>;
  current: string;
  hrefFor: (severity: string) => string;
  extra?: { label: string; value: number; tone: 'bad' | 'warn' | 'neutral' }[];
}) {
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {levels.map((s) => {
        const { tile, icon: Icon, label } = sev(s);
        const active = current === s;
        return (
          <Link
            key={s}
            href={hrefFor(active ? '' : s)}
            aria-pressed={active}
            className={`flex items-center gap-3 rounded-xl border bg-surface px-4 py-3 shadow-[var(--shadow-card)] transition-colors ${active ? 'border-brand ring-2 ring-brand/20' : 'border-line hover:border-brand/50'}`}
          >
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tile}`}><Icon aria-hidden className="h-4 w-4" /></span>
            <span className="min-w-0">
              <span className="block text-xl font-bold leading-tight">{counts[s] ?? 0}</span>
              <span className="block text-xs text-muted">{label}</span>
            </span>
          </Link>
        );
      })}
      {extra.map((e) => (
        <div key={e.label} className="flex flex-col justify-center rounded-xl border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)]">
          <span className={`text-xl font-bold leading-tight ${e.value > 0 && e.tone === 'bad' ? 'text-bad' : e.value > 0 && e.tone === 'warn' ? 'text-warn' : ''}`}>{e.value}</span>
          <span className="text-xs text-muted">{e.label}</span>
        </div>
      ))}
    </div>
  );
}

export interface FilterField { name: string; label: string; value: string; options: { value: string; label: string }[] }

/** GET filter toolbar: compact selects, Apply, and Clear when anything is set. */
export function FilterBar({ fields, hidden = {}, clearHref, active }: { fields: FilterField[]; hidden?: Record<string, string>; clearHref: string; active: boolean }) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-2 border-b border-line px-5 py-3 text-sm">
      {Object.entries(hidden).filter(([, v]) => v).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {fields.map((f) => (
        <label key={f.name} className="flex min-w-[8.5rem] flex-1 flex-col gap-1 sm:flex-none">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{f.label}</span>
          <select name={f.name} defaultValue={f.value} className={`${inputCls} py-1.5`}>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      ))}
      <div className="flex items-center gap-3">
        <button className={ghostButtonCls}>Apply</button>
        {active && <Link href={clearHref} className="text-xs text-brand hover:underline">Clear filters</Link>}
      </div>
    </form>
  );
}

/** A list panel: title with count, optional right-side control, optional toolbar, then rows. */
export function ListPanel({ title, count, action, toolbar, children }: { title: ReactNode; count?: number; action?: ReactNode; toolbar?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          {title}
          {count !== undefined && <span className="rounded-full bg-raised px-2 py-0.5 text-xs font-medium text-muted">{count}</span>}
        </h2>
        {action}
      </header>
      {toolbar}
      {children}
    </section>
  );
}

export function RowList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-line">{children}</ul>;
}

/**
 * One condition (alert or anomaly): a severity rail and icon, the title and when, a meta line,
 * the explanation, tags, status on the right, and an optional action under it.
 */
export function ConditionRow({ severity, href, title, when, meta, description, tags, status, action }: {
  severity: string;
  href: string;
  title: string;
  when: ReactNode;
  meta?: ReactNode;
  description?: ReactNode;
  tags?: ReactNode;
  status?: ReactNode;
  action?: ReactNode;
}) {
  const { rail, tile, icon: Icon, label } = sev(severity);
  return (
    <li className="relative flex gap-4 px-5 py-4 transition-colors hover:bg-inset">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${rail}`} />
      <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tile}`} title={label}>
        <Icon aria-hidden className="h-4 w-4" />
        <span className="sr-only">{label}</span>
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <Link href={href} className="min-w-0 font-medium text-ink hover:text-brand hover:underline">{title}</Link>
          <span className="shrink-0 text-xs text-muted">{when}</span>
        </div>
        {meta && <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">{meta}</div>}
        {description && <p className="mt-1.5 line-clamp-2 text-sm text-soft">{description}</p>}
        {(tags || status) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {status}
            {tags}
          </div>
        )}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </li>
  );
}

/** A dot-separated meta line that skips empty parts. */
export function Meta({ parts }: { parts: ReactNode[] }) {
  const shown = parts.filter((p) => p !== null && p !== undefined && p !== false && p !== '');
  return <>{shown.map((p, i) => <span key={i} className="flex items-center gap-2">{i > 0 && <span aria-hidden className="text-subtle">·</span>}{p}</span>)}</>;
}

export const commentInputCls = 'min-w-0 flex-1 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-sm text-ink placeholder:text-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 sm:max-w-xs';

const withParams = (path: string, params: Record<string, string>) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return q ? `${path}?${q}` : path;
};

/** Count from a list call: "—" when it failed, "200+" at the API's page size. */
const countOf = (r: { ok: true; data: unknown[] } | { ok: false }) => (!r.ok ? '—' : r.data.length >= 200 ? '200+' : String(r.data.length));

/**
 * Buttons from a facility or equipment profile to its alerts, anomalies and recommendations in the
 * Conditions section, each with the open count. `params` is the scope (assetId or facilityId).
 */
export function RelatedConditionLinks({ params, alerts, anomalies, recommendations, className = '' }: {
  params: Record<string, string>;
  alerts: { ok: true; data: { severity: string; status: string }[] } | { ok: false };
  anomalies: { ok: true; data: { severity: string }[] } | { ok: false };
  recommendations: { ok: true; data: { priority: string }[] } | { ok: false };
  className?: string;
}) {
  const worst = (r: typeof alerts | typeof anomalies) => (!r.ok ? '' : r.data.some((x) => x.severity === 'CRITICAL') ? 'CRITICAL' : r.data.some((x) => x.severity === 'WARNING') ? 'WARNING' : r.data.length ? 'INFO' : '');
  const recWorst = !recommendations.ok ? '' : recommendations.data.some((x) => x.priority === 'EMERGENCY') ? 'CRITICAL' : recommendations.data.some((x) => x.priority === 'HIGH') ? 'WARNING' : recommendations.data.length ? 'INFO' : '';
  const items = [
    { label: 'Alerts', note: 'need attention', href: withParams('/alerts', params), count: countOf(alerts), level: worst(alerts), icon: AlertTriangle },
    { label: 'Problems Found', note: 'open', href: withParams('/condition', params), count: countOf(anomalies), level: worst(anomalies), icon: Activity },
    { label: 'Suggested Work', note: 'waiting for a decision', href: withParams('/recommendations', params), count: countOf(recommendations), level: recWorst, icon: ListChecks },
  ];
  return (
    <nav aria-label="Related conditions" className={`grid gap-3 sm:grid-cols-3 ${className}`}>
      {items.map(({ label, note, href, count, level, icon: Icon }) => {
        const tone = level ? sev(level).tile : 'bg-raised text-muted';
        return (
          <Link key={label} href={href} className="group flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)] transition-colors hover:border-brand/50">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon aria-hidden className="h-4 w-4" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium group-hover:text-brand">{label}</span>
              <span className="block text-xs text-muted">{count} {note}</span>
            </span>
            <ChevronRight aria-hidden className="h-4 w-4 text-subtle group-hover:text-brand" />
          </Link>
        );
      })}
    </nav>
  );
}

/** Shown above a Conditions list that is limited to one asset or one facility. */
export function ScopeBanner({ scope, clearHref }: { scope: { kind: 'asset' | 'facility' | 'organization'; label: string; href: string; assetIds: string[] } | null; clearHref: string }) {
  // The organisation is chosen in the header; only a narrower scope gets a banner.
  if (!scope || scope.kind === 'organization') return null;
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand/5 px-4 py-3 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        {scope.kind === 'facility' ? <Factory aria-hidden className="h-4 w-4 text-brand" /> : <Gauge aria-hidden className="h-4 w-4 text-brand" />}
        <span className="text-muted">Showing {scope.kind === 'facility' ? 'facility' : 'equipment'}</span>
        <Link href={scope.href} className="font-medium text-brand hover:underline">{scope.label}</Link>
        {scope.kind === 'facility' && <span className="text-xs text-muted">({scope.assetIds.length} equipment)</span>}
      </span>
      <Link href={clearHref} className="inline-flex items-center gap-1 text-xs font-medium text-soft hover:text-ink"><X aria-hidden className="h-3.5 w-3.5" />Show all</Link>
    </div>
  );
}
