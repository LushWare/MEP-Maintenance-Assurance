import { AlertTriangle, CheckCircle2, CircleDashed, CircleHelp, Clock, Inbox, Info, XCircle, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ApiResult } from '@/lib/api';

export { buttonCls, dangerButtonCls, ghostButtonCls, iconButtonCls, inputCls, smallButtonCls, smallGhostCls } from './styles';

export type Tone = 'ok' | 'warn' | 'bad' | 'brand' | 'info' | 'accent' | 'neutral';

const TONE: Record<Tone, string> = {
  ok: 'bg-ok/10 text-ok ring-ok/25',
  warn: 'bg-warn/10 text-warn ring-warn/25',
  bad: 'bg-bad/10 text-bad ring-bad/25',
  brand: 'bg-brand/10 text-brand ring-brand/25',
  info: 'bg-info/10 text-info ring-info/25',
  accent: 'bg-accent/10 text-accent ring-accent/25',
  neutral: 'bg-raised text-soft ring-line-strong',
};

/** Solid icon tiles for stat cards. */
const TILE: Record<Tone, string> = {
  ok: 'bg-ok/15 text-ok',
  warn: 'bg-warn/15 text-warn',
  bad: 'bg-bad/15 text-bad',
  brand: 'bg-brand/15 text-brand',
  info: 'bg-info/15 text-info',
  accent: 'bg-accent/15 text-accent',
  neutral: 'bg-raised text-muted',
};

const ICON: Record<Tone, typeof Info> = { ok: CheckCircle2, warn: AlertTriangle, bad: XCircle, brand: Clock, info: Info, accent: Info, neutral: CircleDashed };

/**
 * Status badges always carry text and an icon, never colour alone. NOT_EVALUABLE / UNCONFIGURED /
 * NO DATA are neutral grey, never green (13-ui-ux-specification.md §1).
 */
const STATUS_TONE: Record<string, Tone> = {
  APPROVED: 'ok', ASSURED: 'ok', GOOD: 'ok', NORMAL: 'ok', NOT_TRIGGERED: 'ok', PASS: 'ok', ONLINE: 'ok', SUCCESSFUL: 'ok', ACCEPTED: 'ok', VERIFIED: 'ok', COMPLETED: 'ok',
  WARNING: 'warn', PARTIALLY_ASSURED: 'warn', UNCERTAIN: 'warn', PENDING: 'warn', IN_REVIEW: 'warn', PROPOSED: 'warn', WATCH: 'warn', ACKNOWLEDGED: 'warn', STALE: 'warn', PARTIALLY_ACCEPTED: 'warn', PARTIALLY_SUCCESSFUL: 'warn', INCOMPLETE: 'warn', INCONCLUSIVE: 'warn',
  CRITICAL: 'bad', NOT_ASSURED: 'bad', BAD: 'bad', FAIL: 'bad', TRIGGERED: 'bad', ACTIVE: 'bad', REJECTED: 'bad', OFFLINE: 'bad', UNSUCCESSFUL: 'bad', REQUIRES_ENGINEERING_REVIEW: 'bad',
  // Phase 4 M5 work orders. FSM statuses are the FSM's own; WORK_COMPLETED is info, not green: completed work is not a resolved condition.
  PENDING_APPROVAL: 'warn', FAILED: 'bad', ON_HOLD: 'warn', QUEUED: 'brand', SCHEDULED: 'brand', EN_ROUTE: 'brand', ON_SITE: 'brand', UNDER_MAINTENANCE: 'brand', AWAITING_DISPATCH: 'brand',
  CREATED: 'info', LINKED: 'info', WORK_COMPLETED: 'info',
  // Phase 4 M6 monitoring after maintenance: observations, so "apparently recovered" is info, not green.
  APPARENTLY_RECOVERED: 'info', PERSISTS: 'bad', RECURRING: 'bad', INSUFFICIENT_DATA: 'warn', NOT_OBSERVABLE: 'neutral', OBSERVING: 'brand', AWAITING_POLICY: 'warn', CONCLUDED: 'neutral', RESOLVED_BY_MAINTENANCE: 'ok',
  // Phase 6 commissioning, integration health, pilots, validation runs and defects. A pilot ACTIVE is shown with its own label (ACTIVE here means an anomaly).
  PASSED: 'ok', COMMISSIONED: 'ok', OK: 'ok', MEASURED: 'info', RESOLVED: 'info', GAP: 'bad', DOWN: 'bad', ERROR: 'bad', DEGRADED: 'warn', MISSING: 'warn', RECOMMISSIONING_REQUIRED: 'warn', SUSPENDED: 'warn',
  PLANNING: 'brand', COMMISSIONING: 'brand', NOT_COMMISSIONED: 'neutral', NOT_MEASURED: 'neutral', UNAVAILABLE: 'neutral', NOT_APPLICABLE: 'neutral', CLOSED: 'neutral', WONT_FIX: 'neutral', DUPLICATE: 'neutral',
  OPEN: 'brand', AWAITING_EXECUTION: 'brand', AWAITING_VERIFICATION: 'brand', AWAITING_OUTCOME: 'brand', PROVISIONED: 'brand', SIMULATION: 'brand', PENDING_REVIEW: 'brand', PENDING_MEASUREMENT: 'brand', IN_PROGRESS: 'brand',
};

export function Badge({ status, label, title }: { status: string; label?: string; title?: string }) {
  const tone = STATUS_TONE[status] ?? 'neutral';
  const Icon = status === 'NOT_EVALUABLE' || status === 'UNKNOWN' ? CircleHelp : ICON[tone];
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ring-inset ${TONE[tone]}`}>
      <Icon aria-hidden className="h-3 w-3" />
      {label ?? status.replaceAll('_', ' ')}
    </span>
  );
}

/** A small tinted label without status meaning (category, type, priority). */
export function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: Tone }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${TONE[tone]}`}>{children}</span>;
}

export function Card({ title, action, icon: Icon, children, className = '' }: { title?: ReactNode; action?: ReactNode; icon?: LucideIcon; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)] ${className}`}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 pb-1 pt-4">
          <h2 className="flex min-w-0 flex-wrap items-center gap-2 text-[15px] font-semibold">
            {Icon && <Icon aria-hidden className="h-4 w-4 text-brand" />}
            {title}
          </h2>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

/**
 * Page heading. On section pages the top bar already shows the section name, so `hideTitle`
 * keeps the h1 for screen readers only and shows the description.
 */
export function PageHeader({ title, subtitle, action, hideTitle = false }: { title: string; subtitle?: ReactNode; action?: ReactNode; hideTitle?: boolean }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-3xl">
        <h1 className={hideTitle ? 'sr-only' : 'text-2xl font-bold tracking-tight'}>{title}</h1>
        {subtitle && <div className={`text-sm text-muted ${hideTitle ? '' : 'mt-1.5'}`}>{subtitle}</div>}
      </div>
      {action}
    </div>
  );
}

/** Metric tile: label, large value, icon tile top-right, optional note; a link when `href` is set. */
export function StatCard({ label, value, icon: Icon, tone = 'brand', note, href }: { label: string; value: ReactNode; icon: LucideIcon; tone?: Tone; note?: ReactNode; href?: string }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-muted">{label}</p>
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${TILE[tone]}`}><Icon aria-hidden className="h-4 w-4" /></span>
      </div>
      <p className="mt-auto pt-3 text-3xl font-bold tracking-tight">{value}</p>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </>
  );
  const cls = 'flex h-full flex-col rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] transition-colors';
  return href ? <Link href={href} className={`${cls} hover:border-brand/50`}>{body}</Link> : <div className={cls}>{body}</div>;
}

/** Inline error with status, message and request id (for support), as the UX spec requires. */
export function ApiError({ result, what }: { result: Extract<ApiResult<unknown>, { ok: false }>; what: string }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-xl border border-bad/30 bg-bad/10 p-4 text-sm text-bad">
      <XCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">Could not load {what} ({result.status})</p>
        <p className="mt-0.5">{result.message}</p>
        {result.requestId && <p className="mt-1 text-xs opacity-75">Request id: {result.requestId}</p>}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-raised text-muted"><Inbox aria-hidden className="h-5 w-5" /></span>
      <p className="max-w-md text-sm text-muted">{children}</p>
    </div>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line text-[11px] font-semibold uppercase tracking-wider text-muted">
          <tr>{head.map((h) => <th key={h} className="whitespace-nowrap px-5 py-3 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line [&>tr]:transition-colors [&>tr:hover]:bg-inset">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`px-5 py-3 align-top ${className}`}>{children}</td>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-soft">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const fmtDate = (v: string | null | undefined) => (v ? new Date(v).toLocaleString() : '—');
