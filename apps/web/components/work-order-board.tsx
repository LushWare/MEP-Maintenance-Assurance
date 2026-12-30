import { AlertTriangle, CalendarClock, CheckCircle2, CircleDashed, Hourglass, PauseCircle, Send, Wrench, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { niceLabel } from './recommendation-ui';
import { Badge, Chip, type Tone } from './ui';
import { TimeAgo } from './condition-ui';
import { jobLabel } from './work-order-ui';
import type { WorkOrderLinkRow, WorkOrderRequestRow } from '@/lib/types';

/** Board, list rows and cards for the work-orders page. Server-safe. */

export const PRIORITY_RAIL: Record<string, string> = { EMERGENCY: 'bg-bad', HIGH: 'bg-warn', MEDIUM: 'bg-info', LOW: 'bg-line-strong', ROUTINE: 'bg-line-strong' };

/** Board columns. Requests come first; FSM jobs are placed by the phase of their FSM status. */
export const COLUMNS: { key: string; label: string; hint: string; icon: LucideIcon; tone: Tone; phases?: string[] }[] = [
  { key: 'REQUESTED', label: 'Requested', hint: 'Awaiting approval or on the way to the FSM', icon: Send, tone: 'neutral' },
  { key: 'AWAITING_DISPATCH', label: 'Awaiting Dispatch', hint: 'In the FSM, not yet scheduled', icon: Hourglass, tone: 'brand', phases: ['AWAITING_DISPATCH'] },
  { key: 'SCHEDULED', label: 'Scheduled', hint: 'Booked in the FSM', icon: CalendarClock, tone: 'info', phases: ['SCHEDULED'] },
  { key: 'UNDER_MAINTENANCE', label: 'In Progress', hint: 'Technicians on the job', icon: Wrench, tone: 'accent', phases: ['UNDER_MAINTENANCE'] },
  { key: 'ON_HOLD', label: 'On Hold / Cancelled', hint: 'Stopped in the FSM', icon: PauseCircle, tone: 'warn', phases: ['ON_HOLD', 'CANCELLED'] },
  { key: 'WORK_COMPLETED', label: 'Work Completed', hint: 'Done in the FSM, verification follows', icon: CheckCircle2, tone: 'ok', phases: ['WORK_COMPLETED'] },
];

const DOT: Record<Tone, string> = { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', brand: 'bg-brand', info: 'bg-info', accent: 'bg-accent', neutral: 'bg-line-strong' };
const TILE: Record<Tone, string> = { ok: 'bg-ok/15 text-ok', warn: 'bg-warn/15 text-warn', bad: 'bg-bad/15 text-bad', brand: 'bg-brand/15 text-brand', info: 'bg-info/15 text-info', accent: 'bg-accent/15 text-accent', neutral: 'bg-raised text-muted' };

const IN_FLIGHT = ['PENDING_APPROVAL', 'QUEUED', 'FAILED'];

/** Something a person must do or look at, in a few words; null when the job runs on its own. */
export function jobAttention(l: WorkOrderLinkRow): string | null {
  if (l.followUpRequired && !l.followUpDecision) return 'Follow-up decision needed';
  if (l.syncFailures > 0) return `FSM not reached ${l.syncFailures}×`;
  if (l.phase === 'WORK_COMPLETED' && l.record && l.record.verificationStatus !== 'VERIFIED') return 'Awaiting verification';
  return null;
}
export function requestAttention(q: WorkOrderRequestRow): string | null {
  if (q.status === 'PENDING_APPROVAL') return 'Approval needed';
  if (q.status === 'FAILED') return 'Creation failed';
  if (q.status === 'QUEUED' && q.attempts > 0) return `Retrying (${q.attempts} attempt${q.attempts === 1 ? '' : 's'})`;
  return null;
}

function initials(name: string) {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1]![0] : p[0]?.[1] ?? '')).toUpperCase() || '?';
}

export function Assignee({ name }: { name: string | null }) {
  if (!name) return <span className="inline-flex items-center gap-1.5 text-xs text-muted"><CircleDashed aria-hidden className="h-4 w-4" />Unassigned</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-soft">
      <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[9px] font-bold text-brand">{initials(name)}</span>
      <span className="truncate">{name}</span>
    </span>
  );
}

function AttentionFlag({ text }: { text: string }) {
  return <span className="inline-flex items-center gap-1 rounded-md bg-warn/10 px-1.5 py-0.5 text-[11px] font-medium text-warn"><AlertTriangle aria-hidden className="h-3 w-3" />{text}</span>;
}

function BoardCard({ href, priority, top, title, children, attention }: { href: string; priority: string | undefined; top: ReactNode; title: string; children?: ReactNode; attention: string | null }) {
  return (
    <li>
      <Link href={href} className="group relative block overflow-hidden rounded-xl border border-line bg-surface p-3.5 pl-4 shadow-[var(--shadow-card)] transition-colors hover:border-brand/50">
        <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${PRIORITY_RAIL[priority ?? ''] ?? 'bg-line-strong'}`} />
        <div className="flex items-center justify-between gap-2 text-xs text-muted">{top}</div>
        <p className="mt-1.5 line-clamp-2 text-sm font-medium text-ink group-hover:text-brand">{title}</p>
        {children && <div className="mt-2.5 space-y-1.5">{children}</div>}
        {attention && <div className="mt-2.5"><AttentionFlag text={attention} /></div>}
      </Link>
    </li>
  );
}

export function JobCard({ link: l, assetName }: { link: WorkOrderLinkRow; assetName?: string }) {
  return (
    <BoardCard
      href={`/work-orders/${l.id}`}
      priority={l.recommendation?.priority}
      title={l.recommendation?.title ?? `FSM job ${jobLabel(l)}`}
      attention={jobAttention(l)}
      top={<><span className="font-mono font-semibold text-soft">#{jobLabel(l)}</span>{l.recommendation && <span>{niceLabel(l.recommendation.priority)}</span>}</>}
    >
      {assetName && <p className="truncate text-xs text-muted">{assetName}</p>}
      <div className="flex items-center justify-between gap-2">
        <Assignee name={l.assignedToName} />
        {l.scheduledStart ? <span className="flex shrink-0 items-center gap-1 text-xs text-muted"><CalendarClock aria-hidden className="h-3.5 w-3.5" />{new Date(l.scheduledStart).toLocaleDateString()}</span>
          : l.fsmCompletedAt ? <span className="flex shrink-0 items-center gap-1 text-xs text-muted"><CheckCircle2 aria-hidden className="h-3.5 w-3.5" />{new Date(l.fsmCompletedAt).toLocaleDateString()}</span> : null}
      </div>
      {(l.fsmStatus === 'CANCELLED' || l.closedAt || l.kind === 'LINKED_EXISTING') && (
        <div className="flex flex-wrap gap-1">
          {l.fsmStatus === 'CANCELLED' && <Chip tone="bad">cancelled</Chip>}
          {l.closedAt && <Chip>closed</Chip>}
          {l.kind === 'LINKED_EXISTING' && <Chip>linked job</Chip>}
        </div>
      )}
    </BoardCard>
  );
}

export function RequestCard({ request: q, assetName }: { request: WorkOrderRequestRow; assetName?: string }) {
  return (
    <BoardCard
      href={`/work-orders/requests/${q.id}`}
      priority={q.recommendation?.priority}
      title={q.recommendation?.title ?? 'Work-order request'}
      attention={requestAttention(q)}
      top={<><Badge status={q.status} /><TimeAgo at={q.requestedAt} /></>}
    >
      {assetName && <p className="truncate text-xs text-muted">{assetName}</p>}
      <p className="text-xs text-muted">{niceLabel(q.workflow)} workflow</p>
    </BoardCard>
  );
}

/** Kanban board: requests, then FSM jobs by phase. Scrolls sideways on narrow screens. */
export function WorkBoard({ requests, workOrders, assetName }: { requests: WorkOrderRequestRow[]; workOrders: WorkOrderLinkRow[]; assetName: (id: string | undefined) => string | undefined }) {
  const pending = requests.filter((q) => IN_FLIGHT.includes(q.status));
  return (
    <div className="-mx-1 overflow-x-auto pb-2">
      <div className="flex min-w-max gap-4 px-1">
        {COLUMNS.map((c) => {
          const jobs = c.phases ? workOrders.filter((l) => c.phases!.includes(l.phase)) : [];
          const count = c.phases ? jobs.length : pending.length;
          const Icon = c.icon;
          return (
            <section key={c.key} aria-label={c.label} className="flex w-[17rem] shrink-0 flex-col rounded-2xl border border-line bg-inset/60">
              <header className="flex items-start gap-2.5 px-3.5 pb-2 pt-3">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${TILE[c.tone]}`}><Icon aria-hidden className="h-3.5 w-3.5" /></span>
                <div className="min-w-0 flex-1">
                  <h3 className="flex items-center justify-between gap-2 text-sm font-semibold">{c.label}<span className="rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-muted ring-1 ring-line">{count}</span></h3>
                  <p className="text-[11px] text-muted">{c.hint}</p>
                </div>
              </header>
              <span aria-hidden className={`mx-3.5 h-0.5 rounded-full ${DOT[c.tone]} opacity-60`} />
              <ul className="flex-1 space-y-2.5 p-3">
                {count === 0 && <li className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-subtle">Nothing here</li>}
                {c.phases
                  ? jobs.map((l) => <JobCard key={l.id} link={l} assetName={assetName(l.record?.assetId)} />)
                  : pending.map((q) => <RequestCard key={q.id} request={q} assetName={assetName(q.assetId)} />)}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** One row of the list view (request or job). */
export function WorkRow({ href, priority, title, top, meta, status, attention }: { href: string; priority: string | undefined; title: string; top: ReactNode; meta: ReactNode; status: ReactNode; attention: string | null }) {
  return (
    <li className="relative flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-inset">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${PRIORITY_RAIL[priority ?? ''] ?? 'bg-line-strong'}`} />
      <div className="min-w-0 flex-1 basis-72">
        <div className="flex items-center gap-2 text-xs text-muted">{top}</div>
        <Link href={href} className="mt-0.5 block truncate font-medium text-ink hover:text-brand hover:underline">{title}</Link>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">{meta}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {attention && <AttentionFlag text={attention} />}
        {status}
      </div>
    </li>
  );
}

