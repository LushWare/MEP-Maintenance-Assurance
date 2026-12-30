import { AlertTriangle, Check, X } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cancelWorkOrderRequest, decideFollowUp, decideWorkOrderRequest, linkExistingJob, requestWorkOrder, retryWorkOrderRequest, syncWorkOrder } from '@/app/(app)/work-orders/actions';
import { ActionForm } from '@/components/action-form';
import { niceLabel } from '@/components/recommendation-ui';
import { ApiError, Badge, buttonCls, Card, dangerButtonCls, Empty, fmtDate, ghostButtonCls, inputCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, type Session } from '@/lib/session';
import type { WorkOrderEventRow, WorkOrderLinkRow, WorkOrderList, WorkOrderRequestRow } from '@/lib/types';

/** What the FSM status means for the work, in words. Never says the condition is resolved. */
export const PHASE_TEXT: Record<string, string> = {
  AWAITING_DISPATCH: 'awaiting dispatch',
  SCHEDULED: 'scheduled',
  UNDER_MAINTENANCE: 'under maintenance',
  ON_HOLD: 'on hold in the FSM',
  WORK_COMPLETED: 'work completed in the FSM (not yet verified)',
  CANCELLED: 'cancelled in the FSM',
};

/** The FSM's own status, labelled as such, next to what it means here. */
export function FsmStatus({ link }: { link: Pick<WorkOrderLinkRow, 'fsmStatus' | 'phase' | 'closedAt'> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge status={link.fsmStatus ?? 'UNKNOWN'} label={`FSM ${link.fsmStatus ?? 'unknown'}`} title="Status in the FSM, the system of record for the work" />
      <span className="text-xs text-muted">{PHASE_TEXT[link.phase] ?? niceLabel(link.phase)}{link.closedAt ? ' · closed here' : ''}</span>
    </span>
  );
}

export const jobLabel = (l: { fsmJobNumber: string | null; fsmJobId?: string }) => l.fsmJobNumber ?? l.fsmJobId ?? '?';

const IN_FLIGHT = ['PENDING_APPROVAL', 'QUEUED', 'FAILED'];

/**
 * The work-order section of a recommendation: the request (if any), the FSM job(s) and the
 * actions the reader may take. The FSM status and the assurance record statuses are shown apart.
 */
export async function RecommendationWorkOrders({ recommendation, session }: {
  recommendation: { id: string; status: string; work: { ok: boolean; reason: string } };
  session: Session;
}) {
  const r = await api<WorkOrderList>(`/api/assurance/v1/work-orders?recommendationId=${encodeURIComponent(recommendation.id)}`);
  if (!r.ok) return <Card title="FSM Work Order" className="xl:col-span-2"><ApiError result={r} what="work orders" /></Card>;
  const { requests, workOrders, connection } = r.data;
  const manager = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER');
  const liveLink = workOrders.find((l) => !l.closedAt);
  const inFlight = requests.find((q) => IN_FLIGHT.includes(q.status));
  const eligible = (recommendation.status === 'APPROVED' && recommendation.work.ok) || (recommendation.status === 'WORK_ORDER_CREATED' && !liveLink);
  const canStart = manager && eligible && !liveLink && !inFlight;

  return (
    <Card title="FSM Work Order" className="xl:col-span-2" action={<Link href="/work-orders" className="text-sm text-brand hover:underline">all work orders</Link>}>
      {!connection.ok && <div className="mb-3"><Callout tone="warn" title="The FSM connection is not configured on this server">Missing: {connection.missing.join(', ')}. Requests wait and are retried; nothing is created in the FSM until it is.</Callout></div>}
      {workOrders.length === 0 && requests.length === 0 && <Empty>No work order requested.</Empty>}
      {workOrders.length > 0 && (
        <ul className="space-y-3 text-sm">
          {workOrders.map((l) => <WorkOrderLine key={l.id} link={l} recommendationId={recommendation.id} manager={manager} canSync={manager || hasRole(session, 'HVAC_ENGINEER')} />)}
        </ul>
      )}
      {requests.filter((q) => q.status !== 'CREATED').length > 0 && (
        <ul className="mt-3 space-y-3 text-sm">
          {requests.filter((q) => q.status !== 'CREATED').map((q) => <RequestLine key={q.id} request={q} recommendationId={recommendation.id} manager={manager} userId={session.userId} />)}
        </ul>
      )}
      {canStart && (
        <div className="mt-3 flex flex-wrap gap-2">
          <ActionForm action={requestWorkOrder.bind(null, recommendation.id)} submitLabel="Create FSM work order" submitClassName={ghostButtonCls} className="flex flex-wrap gap-2">
            <input name="comment" placeholder="Note (optional)" className={inputCls} />
          </ActionForm>
          <ActionForm action={linkExistingJob.bind(null, recommendation.id)} submitLabel="Link existing FSM job" submitClassName={ghostButtonCls} className="flex flex-wrap gap-2">
            <input name="fsmJobId" required placeholder="FSM job id" className={inputCls} />
            <input name="comment" required minLength={10} placeholder="Why this job is the work (10+ characters)" className={inputCls} />
          </ActionForm>
        </div>
      )}
      {!eligible && !liveLink && !inFlight && recommendation.status !== 'WORK_ORDER_CREATED' && (
        <p className="mt-2 text-xs text-muted">{recommendation.status === 'APPROVED' ? `No work order: ${recommendation.work.reason}.` : 'A work order follows an approved recommendation.'}</p>
      )}
      <p className="mt-3 text-xs text-muted">
        The FSM assigns, schedules and does the work; its status is shown as the FSM reports it. A completed FSM job means the work was done, not that the condition is resolved:
        that follows from the assurance record&apos;s inspection, verification and outcome.
      </p>
    </Card>
  );
}

function RequestLine({ request: q, recommendationId, manager, userId }: { request: WorkOrderRequestRow; recommendationId: string; manager: boolean; userId: string }) {
  return (
    <li className="rounded-xl border border-line bg-inset/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/work-orders/requests/${q.id}`} className="text-sm font-semibold text-brand hover:underline">Work-order request</Link>
        <Badge status={q.status} />
      </div>
      <p className="mt-1 text-xs text-muted">{niceLabel(q.workflow)} workflow · requested {fmtDate(q.requestedAt)} by {q.requestedBy === userId ? 'you' : q.requestedBy}</p>
      {q.coveredBy && <p className="mt-2 text-xs">Covered by FSM job <Link href={`/work-orders/${q.coveredBy.id}`} className="text-brand hover:underline">#{jobLabel(q.coveredBy)}</Link>{q.coverReason ? ` (${niceLabel(q.coverReason)})` : ''}: no duplicate job was created.</p>}
      {q.lastError && <div className="mt-3"><Callout tone="bad" title={q.status === 'FAILED' ? 'Creation failed' : `Attempt ${q.attempts} failed`}>{q.lastError}{q.nextAttemptAt && q.status === 'QUEUED' ? ` Next try ${fmtDate(q.nextAttemptAt)}.` : ''}</Callout></div>}
      {manager && <div className="mt-3"><RequestActions request={q} recommendationId={recommendationId} canDecide={q.status === 'PENDING_APPROVAL' && q.requestedBy !== userId} userId={userId} /></div>}
    </li>
  );
}

/** Label / value grid used on the work-order pages. */
export function Facts({ items, single = false }: { items: [string, ReactNode][]; single?: boolean }) {
  return (
    <dl className={`grid gap-x-6 gap-y-3 text-sm ${single ? '' : 'sm:grid-cols-2'}`}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">{k}</dt>
          <dd className="mt-0.5 break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A coloured notice with an optional action under it. */
export function Callout({ tone, title, children }: { tone: 'warn' | 'bad' | 'info'; title: string; children?: ReactNode }) {
  const cls = tone === 'bad' ? 'border-bad/30 bg-bad/10 text-bad' : tone === 'warn' ? 'border-warn/30 bg-warn/10 text-warn' : 'border-info/30 bg-info/10 text-info';
  return (
    <div role="note" className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${cls}`}>
      <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {children && <div className="mt-1 text-soft">{children}</div>}
      </div>
    </div>
  );
}

type StepState = 'done' | 'current' | 'todo' | 'stopped';
export interface Step { label: string; note?: string; state: StepState }

/** Horizontal progress tracker (wraps to a vertical list on small screens). */
export function Progress({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid gap-3 sm:grid-flow-col sm:auto-cols-fr sm:gap-0">
      {steps.map((st, i) => {
        const dot = st.state === 'done' ? 'bg-ok text-on-brand' : st.state === 'current' ? 'bg-brand text-on-brand ring-4 ring-brand/20' : st.state === 'stopped' ? 'bg-bad text-on-brand' : 'bg-raised text-muted ring-1 ring-line-strong';
        const bar = st.state === 'done' ? 'bg-ok' : 'bg-line';
        return (
          <li key={st.label} className="relative flex items-start gap-3 sm:flex-col sm:items-center sm:gap-2 sm:text-center">
            {i < steps.length - 1 && <span aria-hidden className={`absolute left-[calc(50%+1rem)] right-[calc(-50%+1rem)] top-3.5 hidden h-0.5 sm:block ${bar}`} />}
            <span className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${dot}`}>
              {st.state === 'done' ? <Check aria-hidden className="h-3.5 w-3.5" /> : st.state === 'stopped' ? <X aria-hidden className="h-3.5 w-3.5" /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className={`block text-xs font-medium ${st.state === 'todo' ? 'text-muted' : 'text-ink'}`}>{st.label}</span>
              {st.note && <span className="block text-[11px] text-muted">{st.note}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const PHASE_ORDER = ['AWAITING_DISPATCH', 'SCHEDULED', 'UNDER_MAINTENANCE', 'WORK_COMPLETED'];

/**
 * The journey of an FSM job: in the FSM, scheduled, under maintenance, work completed (all from the
 * FSM status), then verified on the assurance record. A completed job is never shown as verified.
 */
export function jobSteps(l: Pick<WorkOrderLinkRow, 'phase' | 'scheduledStart' | 'fsmCompletedAt' | 'createdAt'> & { record?: { verificationStatus: string } | null }): Step[] {
  const stopped = l.phase === 'CANCELLED' || l.phase === 'ON_HOLD';
  const verified = l.record?.verificationStatus === 'VERIFIED';
  // The last step reached; the one after it is in progress (or stopped).
  const reached = stopped ? (l.scheduledStart ? 1 : 0) : Math.max(0, PHASE_ORDER.indexOf(l.phase)) + (verified ? 1 : 0);
  const steps: Omit<Step, 'state'>[] = [
    { label: 'In the FSM', note: new Date(l.createdAt).toLocaleDateString() },
    { label: 'Scheduled', note: l.scheduledStart ? new Date(l.scheduledStart).toLocaleDateString() : undefined },
    { label: 'Under maintenance' },
    { label: 'Work completed', note: l.fsmCompletedAt ? new Date(l.fsmCompletedAt).toLocaleDateString() : undefined },
    { label: 'Verified', note: l.phase === 'WORK_COMPLETED' && !verified ? 'on the assurance record' : undefined },
  ];
  return steps.map((st, i) => {
    if (i <= reached) return { ...st, state: 'done' };
    if (i === reached + 1) return stopped ? { ...st, note: PHASE_TEXT[l.phase], state: 'stopped' } : { ...st, state: 'current' };
    return { ...st, state: 'todo' };
  });
}

/** A request's journey: requested, approved (when the workflow asks for it), created in the FSM. */
export function requestSteps(q: Pick<WorkOrderRequestRow, 'status' | 'workflow' | 'requestedAt' | 'decidedAt'>): Step[] {
  const approval = q.status === 'PENDING_APPROVAL' || q.decidedAt !== null || q.workflow === 'APPROVAL';
  const created = q.status === 'CREATED' || q.status === 'LINKED';
  const stopped = q.status === 'REJECTED' || q.status === 'CANCELLED';
  const steps: Step[] = [{ label: 'Requested', note: new Date(q.requestedAt).toLocaleDateString(), state: 'done' }];
  if (approval) {
    steps.push({
      label: q.status === 'REJECTED' ? 'Rejected' : 'Approved',
      note: q.decidedAt ? new Date(q.decidedAt).toLocaleDateString() : undefined,
      state: q.status === 'REJECTED' ? 'stopped' : q.status === 'PENDING_APPROVAL' ? 'current' : q.status === 'CANCELLED' && !q.decidedAt ? 'stopped' : 'done',
    });
  }
  const sending = !stopped && !created && q.status !== 'PENDING_APPROVAL';
  steps.push({ label: q.status === 'LINKED' ? 'Linked in the FSM' : 'Created in the FSM', note: q.status === 'FAILED' ? 'failed, retry needed' : sending ? 'on the way' : q.status === 'CANCELLED' ? 'cancelled' : undefined, state: created ? 'done' : q.status === 'FAILED' || (q.status === 'CANCELLED' && !!q.decidedAt) ? 'stopped' : sending ? 'current' : 'todo' });
  return steps;
}

/** An FSM job as a panel: status, who and when, record statuses, problems and the actions allowed. */
export function WorkOrderLine({ link: l, recommendationId, manager, canSync }: { link: WorkOrderLinkRow; recommendationId: string | null; manager: boolean; canSync: boolean }) {
  return (
    <li className="rounded-xl border border-line bg-inset/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/work-orders/${l.id}`} className="font-mono text-sm font-semibold text-brand hover:underline">FSM job #{jobLabel(l)}</Link>
          {l.kind === 'LINKED_EXISTING' && <span className="text-xs text-muted">linked existing job</span>}
          {l.recommendationId && l.recommendationId !== recommendationId && <span className="text-xs text-muted">covers this recommendation</span>}
        </div>
        <FsmStatus link={l} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span>{l.assignedToName ? `Assigned to ${l.assignedToName}` : 'Unassigned'}</span>
        {l.fsmPriority && <span>FSM priority {niceLabel(l.fsmPriority)}</span>}
        {l.scheduledStart && <span>Scheduled {fmtDate(l.scheduledStart)}</span>}
        {l.fsmCompletedAt && <span>Completed {fmtDate(l.fsmCompletedAt)}</span>}
        <span>Synced {fmtDate(l.lastSyncedAt)}</span>
      </div>
      {l.record && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">Record <Link href={`/records/${l.record.id}`} className="font-medium text-brand hover:underline">{l.record.recordNumber}</Link></span>
          <Badge status={l.record.executionStatus} label={`execution ${niceLabel(l.record.executionStatus)}`} />
          <Badge status={l.record.verificationStatus} label={`verification ${niceLabel(l.record.verificationStatus)}`} />
          <Badge status={l.record.assuranceStatus} label={niceLabel(l.record.assuranceStatus)} />
        </div>
      )}
      {l.syncFailures > 0 && <div className="mt-3"><Callout tone="bad" title={`The FSM was not reached ${l.syncFailures}×`}>{l.lastSyncError} The last known status is shown.</Callout></div>}
      <FollowUp link={l} recommendationId={recommendationId} manager={manager} />
      {canSync && !l.closedAt && (
        <div className="mt-3"><ActionForm action={syncWorkOrder.bind(null, l.id, recommendationId)} submitLabel="Check FSM now" submitClassName={smallGhostCls} /></div>
      )}
    </li>
  );
}

/** The follow-up decision when the FSM cancelled or lost a job (form for managers). */
export function FollowUp({ link: l, recommendationId, manager }: { link: WorkOrderLinkRow; recommendationId: string | null; manager: boolean }) {
  if (l.followUpDecision) return <p className="mt-3 text-xs text-muted">Follow-up: <b className="text-soft">{niceLabel(l.followUpDecision)}</b> · {fmtDate(l.followUpAt)}{l.followUpComment ? `: ${l.followUpComment}` : ''}</p>;
  if (!l.followUpRequired) return null;
  return (
    <div className="mt-3">
      <Callout tone="warn" title={l.fsmStatus === 'CANCELLED' ? 'The FSM cancelled this job' : 'This job is no longer in the FSM'}>
        The anomaly stays as it is; decide what happens next.
        {manager && (
          <ActionForm action={decideFollowUp.bind(null, l.id, recommendationId)} submitLabel="Record follow-up" submitClassName={ghostButtonCls} className="mt-2 flex flex-wrap items-center gap-2">
            <select name="decision" className={`${inputCls} w-auto`} defaultValue="NEW_WORK_ORDER"><option value="NEW_WORK_ORDER">New work order</option><option value="NO_FURTHER_WORK">No further work</option></select>
            <input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={`${inputCls} min-w-0 flex-1`} />
          </ActionForm>
        )}
      </Callout>
    </div>
  );
}

/** Approve / reject / retry / cancel for a work-order request, as clear primary and danger actions. */
export function RequestActions({ request: q, recommendationId, canDecide, userId }: { request: Pick<WorkOrderRequestRow, 'id' | 'status' | 'requestedBy'>; recommendationId: string | null; canDecide: boolean; userId: string }) {
  const open = IN_FLIGHT.includes(q.status);
  if (!canDecide && q.status !== 'FAILED' && !open) return null;
  return (
    <div className="space-y-4">
      {canDecide && (
        <div className="grid gap-3 sm:grid-cols-2">
          <ActionForm action={decideWorkOrderRequest.bind(null, q.id, 'APPROVED', recommendationId)} submitLabel="Approve work order" submitClassName={buttonCls} className="flex flex-col gap-2 rounded-xl border border-ok/30 bg-ok/5 p-3">
            <input name="comment" placeholder="Comment (optional)" className={inputCls} />
          </ActionForm>
          <ActionForm action={decideWorkOrderRequest.bind(null, q.id, 'REJECTED', recommendationId)} submitLabel="Reject" submitClassName={dangerButtonCls} className="flex flex-col gap-2 rounded-xl border border-bad/30 bg-bad/5 p-3">
            <input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} />
          </ActionForm>
        </div>
      )}
      {q.status === 'PENDING_APPROVAL' && q.requestedBy === userId && <p className="text-xs text-muted">You requested this; another supervisor or facility manager approves it.</p>}
      <div className="flex flex-wrap items-start gap-3">
        {q.status === 'FAILED' && <ActionForm action={retryWorkOrderRequest.bind(null, q.id, recommendationId)} submitLabel="Retry creation" submitClassName={ghostButtonCls} />}
        {open && (
          <details className="group">
            <summary className={`${ghostButtonCls} cursor-pointer list-none`}>Cancel request…</summary>
            <ActionForm action={cancelWorkOrderRequest.bind(null, q.id, recommendationId)} submitLabel="Cancel request" submitClassName={dangerButtonCls} className="mt-2 flex flex-wrap items-center gap-2">
              <input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={`${inputCls} min-w-0 flex-1`} />
            </ActionForm>
          </details>
        )}
      </div>
    </div>
  );
}

export function WorkOrderHistory({ events, integrity, userId }: { events: WorkOrderEventRow[]; integrity: { valid: boolean; brokenAt: number | null }; userId: string }) {
  return (
    <Card title="History" action={integrity.valid ? <Badge status="VERIFIED" label="chain intact" title="Every event is hash-chained to the one before" /> : <Badge status="FAIL" label={`chain broken at ${integrity.brokenAt}`} />} className="xl:col-span-2">
      {events.length === 0 ? <Empty>No history.</Empty> : (
        <ol className="relative ml-2 border-l border-line">
          {[...events].reverse().map((e) => (
            <li key={e.seq} className="relative pb-5 pl-6 last:pb-0">
              <span aria-hidden className={`absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-surface ${e.source === 'FSM' ? 'bg-info' : 'bg-brand'}`} />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{niceLabel(e.eventType)}</span>
                {e.toStatus && <Badge status={e.toStatus} />}
              </div>
              <p className="mt-0.5 text-xs text-muted">{fmtDate(e.occurredAt)} · {e.actorId === userId ? 'you' : e.actorId} · {niceLabel(e.source)}</p>
              {e.payload != null && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-brand">Details</summary>
                  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-lg bg-inset p-2 text-xs text-muted">{JSON.stringify(e.payload, null, 2)}</pre>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
