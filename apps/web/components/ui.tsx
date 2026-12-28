import { AlertTriangle, CheckCircle2, CircleDashed, CircleHelp, Clock, Info, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ApiResult } from '@/lib/api';

type Tone = 'ok' | 'warn' | 'bad' | 'brand' | 'neutral';

const TONE: Record<Tone, string> = {
  ok: 'bg-ok/10 text-ok ring-ok/30',
  warn: 'bg-warn/10 text-warn ring-warn/30',
  bad: 'bg-bad/10 text-bad ring-bad/30',
  brand: 'bg-brand/10 text-brand ring-brand/30',
  neutral: 'bg-slate-100 text-slate-700 ring-slate-300',
};

const ICON: Record<Tone, typeof Info> = { ok: CheckCircle2, warn: AlertTriangle, bad: XCircle, brand: Clock, neutral: CircleDashed };

/**
 * Status badges always carry text and an icon, never colour alone. NOT_EVALUABLE / UNCONFIGURED /
 * NO DATA are neutral grey, never green (13-ui-ux-specification.md §1).
 */
const STATUS_TONE: Record<string, Tone> = {
  APPROVED: 'ok', ASSURED: 'ok', GOOD: 'ok', NORMAL: 'ok', NOT_TRIGGERED: 'ok', PASS: 'ok', ONLINE: 'ok', SUCCESSFUL: 'ok', ACCEPTED: 'ok', VERIFIED: 'ok', COMPLETED: 'ok',
  WARNING: 'warn', PARTIALLY_ASSURED: 'warn', UNCERTAIN: 'warn', PENDING: 'warn', IN_REVIEW: 'warn', PROPOSED: 'warn', WATCH: 'warn', ACKNOWLEDGED: 'warn', STALE: 'warn', PARTIALLY_ACCEPTED: 'warn', PARTIALLY_SUCCESSFUL: 'warn', INCOMPLETE: 'warn', INCONCLUSIVE: 'warn',
  CRITICAL: 'bad', NOT_ASSURED: 'bad', BAD: 'bad', FAIL: 'bad', TRIGGERED: 'bad', ACTIVE: 'bad', REJECTED: 'bad', OFFLINE: 'bad', UNSUCCESSFUL: 'bad', REQUIRES_ENGINEERING_REVIEW: 'bad',
  OPEN: 'brand', AWAITING_EXECUTION: 'brand', AWAITING_VERIFICATION: 'brand', AWAITING_OUTCOME: 'brand', PROVISIONED: 'brand', SIMULATION: 'brand', PENDING_REVIEW: 'brand', PENDING_MEASUREMENT: 'brand', IN_PROGRESS: 'brand',
};

export function Badge({ status, label, title }: { status: string; label?: string; title?: string }) {
  const tone = STATUS_TONE[status] ?? 'neutral';
  const Icon = status === 'NOT_EVALUABLE' || status === 'UNKNOWN' ? CircleHelp : ICON[tone];
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE[tone]}`}>
      <Icon aria-hidden className="h-3.5 w-3.5" />
      {label ?? status.replaceAll('_', ' ')}
    </span>
  );
}

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-white ${className}`}>
      {title && (
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/** Inline error with status, message and request id (for support), as the UX spec requires. */
export function ApiError({ result, what }: { result: Extract<ApiResult<unknown>, { ok: false }>; what: string }) {
  return (
    <div role="alert" className="rounded-lg border border-bad/30 bg-bad/5 p-3 text-sm text-bad">
      <p className="font-medium">Could not load {what} ({result.status})</p>
      <p className="mt-0.5">{result.message}</p>
      {result.requestId && <p className="mt-1 text-xs opacity-75">Request id: {result.requestId}</p>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-slate-500">{children}</p>;
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line text-xs uppercase tracking-wide text-slate-500">
          <tr>{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`px-3 py-2 align-top ${className}`}>{children}</td>;
}

export const inputCls = 'w-full rounded-md border border-line px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';
export const buttonCls = 'inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-brand/90 disabled:opacity-50';
export const ghostButtonCls = 'inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-side';

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const fmtDate = (v: string | null | undefined) => (v ? new Date(v).toLocaleString() : '—');
