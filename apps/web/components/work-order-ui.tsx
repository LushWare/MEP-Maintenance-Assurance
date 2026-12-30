import Link from 'next/link';
import { cancelWorkOrderRequest, decideFollowUp, decideWorkOrderRequest, linkExistingJob, requestWorkOrder, retryWorkOrderRequest, syncWorkOrder } from '@/app/(app)/work-orders/actions';
import { ActionForm } from '@/components/action-form';
import { niceLabel } from '@/components/recommendation-ui';
import { ApiError, Badge, Card, Empty, fmtDate, ghostButtonCls, inputCls } from '@/components/ui';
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
  if (!r.ok) return <Card title="FSM work order" className="xl:col-span-2"><ApiError result={r} what="work orders" /></Card>;
  const { requests, workOrders, connection } = r.data;
  const manager = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER');
  const liveLink = workOrders.find((l) => !l.closedAt);
  const inFlight = requests.find((q) => IN_FLIGHT.includes(q.status));
  const eligible = (recommendation.status === 'APPROVED' && recommendation.work.ok) || (recommendation.status === 'WORK_ORDER_CREATED' && !liveLink);
  const canStart = manager && eligible && !liveLink && !inFlight;

  return (
    <Card title="FSM work order" className="xl:col-span-2" action={<Link href="/work-orders" className="text-sm text-brand hover:underline">all work orders</Link>}>
      {!connection.ok && <p className="mb-2 rounded bg-raised p-2 text-xs text-muted">The FSM connection is not configured on this server ({connection.missing.join(', ')}). Requests wait and are retried; nothing is created in the FSM until it is.</p>}
      {workOrders.length === 0 && requests.length === 0 && <Empty>No work order requested.</Empty>}
      {workOrders.length > 0 && (
        <ul className="space-y-3 text-sm">
          {workOrders.map((l) => <WorkOrderLine key={l.id} link={l} recommendationId={recommendation.id} manager={manager} canSync={manager || hasRole(session, 'HVAC_ENGINEER')} />)}
        </ul>
      )}
      {requests.filter((q) => q.status !== 'CREATED').length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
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
    <li className="border-l-2 border-line pl-3">
      <Link href={`/work-orders/requests/${q.id}`} className="text-brand hover:underline">Request</Link> <Badge status={q.status} /> <span className="text-xs text-muted">{niceLabel(q.workflow)} · {fmtDate(q.requestedAt)} by {q.requestedBy === userId ? 'you' : q.requestedBy}</span>
      {q.coveredBy && <div className="text-xs">Covered by FSM job <Link href={`/work-orders/${q.coveredBy.id}`} className="text-brand hover:underline">{jobLabel(q.coveredBy)}</Link>{q.coverReason ? ` (${niceLabel(q.coverReason)})` : ''}: no duplicate job was created.</div>}
      {q.lastError && <div className="text-xs text-bad">{q.status === 'FAILED' ? 'Failed' : `Attempt ${q.attempts} failed`}: {q.lastError}{q.nextAttemptAt && q.status === 'QUEUED' ? ` · next try ${fmtDate(q.nextAttemptAt)}` : ''}</div>}
      {manager && (
        <div className="mt-1 flex flex-wrap gap-2">
          {q.status === 'PENDING_APPROVAL' && q.requestedBy !== userId && (
            <>
              <ActionForm action={decideWorkOrderRequest.bind(null, q.id, 'APPROVED', recommendationId)} submitLabel="Approve work order" submitClassName={ghostButtonCls} />
              <ActionForm action={decideWorkOrderRequest.bind(null, q.id, 'REJECTED', recommendationId)} submitLabel="Reject" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} /></ActionForm>
            </>
          )}
          {q.status === 'PENDING_APPROVAL' && q.requestedBy === userId && <span className="text-xs text-muted">Another supervisor or facility manager approves it.</span>}
          {q.status === 'FAILED' && <ActionForm action={retryWorkOrderRequest.bind(null, q.id, recommendationId)} submitLabel="Retry creation" submitClassName={ghostButtonCls} />}
          {IN_FLIGHT.includes(q.status) && (
            <ActionForm action={cancelWorkOrderRequest.bind(null, q.id, recommendationId)} submitLabel="Cancel request" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} /></ActionForm>
          )}
        </div>
      )}
    </li>
  );
}

export function WorkOrderLine({ link: l, recommendationId, manager, canSync }: { link: WorkOrderLinkRow; recommendationId: string | null; manager: boolean; canSync: boolean }) {
  return (
    <li className="border-l-2 border-line pl-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/work-orders/${l.id}`} className="font-medium text-brand hover:underline">FSM job {jobLabel(l)}</Link>
        <FsmStatus link={l} />
        {l.kind === 'LINKED_EXISTING' && <span className="text-xs text-muted">linked existing job</span>}
        {l.recommendationId && l.recommendationId !== recommendationId && <span className="text-xs text-muted">covers this recommendation</span>}
      </div>
      <div className="text-xs text-muted">
        {l.fsmPriority ? `priority ${niceLabel(l.fsmPriority)} · ` : ''}{l.assignedToName ? `assigned ${l.assignedToName} · ` : 'unassigned · '}
        {l.scheduledStart ? `scheduled ${fmtDate(l.scheduledStart)} · ` : ''}{l.fsmCompletedAt ? `completed ${fmtDate(l.fsmCompletedAt)} · ` : ''}synced {fmtDate(l.lastSyncedAt)}
      </div>
      {l.record && (
        <div className="text-xs">
          Assurance record <Link href={`/records/${l.record.id}`} className="text-brand hover:underline">{l.record.recordNumber}</Link>: execution <Badge status={l.record.executionStatus} /> verification <Badge status={l.record.verificationStatus} /> assurance <Badge status={l.record.assuranceStatus} />
        </div>
      )}
      {l.syncFailures > 0 && <div className="text-xs text-bad">FSM not reached {l.syncFailures}× : {l.lastSyncError}. The last known status is shown.</div>}
      {l.followUpRequired && !l.followUpDecision && (
        <div className="mt-1 rounded bg-raised p-2 text-xs">
          {l.fsmStatus === 'CANCELLED' ? 'The FSM cancelled this job.' : 'This job is no longer in the FSM.'} The anomaly stays as it is; a follow-up decision is needed.
          {manager && (
            <ActionForm action={decideFollowUp.bind(null, l.id, recommendationId)} submitLabel="Record follow-up" submitClassName={ghostButtonCls} className="mt-2 flex flex-wrap gap-2">
              <select name="decision" className={inputCls} defaultValue="NEW_WORK_ORDER"><option value="NEW_WORK_ORDER">New work order</option><option value="NO_FURTHER_WORK">No further work</option></select>
              <input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} />
            </ActionForm>
          )}
        </div>
      )}
      {l.followUpDecision && <div className="text-xs text-muted">Follow-up: {niceLabel(l.followUpDecision)} · {fmtDate(l.followUpAt)}{l.followUpComment ? `: ${l.followUpComment}` : ''}</div>}
      {canSync && !l.closedAt && <div className="mt-1"><ActionForm action={syncWorkOrder.bind(null, l.id, recommendationId)} submitLabel="Check FSM now" submitClassName={ghostButtonCls} /></div>}
    </li>
  );
}

export function WorkOrderHistory({ events, integrity, userId }: { events: WorkOrderEventRow[]; integrity: { valid: boolean; brokenAt: number | null }; userId: string }) {
  return (
    <Card title={<>History {integrity.valid ? <Badge status="VERIFIED" label="chain intact" /> : <Badge status="FAIL" label={`chain broken at ${integrity.brokenAt}`} />}</>} className="xl:col-span-2">
      {events.length === 0 ? <Empty>No history.</Empty> : (
        <ol className="space-y-2 text-sm">
          {events.map((e) => (
            <li key={e.seq} className="border-l-2 border-line pl-3">
              <span className="font-medium">{niceLabel(e.eventType)}</span>{e.toStatus ? <> → <Badge status={e.toStatus} /></> : null}{' '}
              <span className="text-xs text-muted">{fmtDate(e.occurredAt)} · {e.actorId === userId ? 'you' : e.actorId} · {niceLabel(e.source)}</span>
              {e.payload != null && <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-xs text-muted">{JSON.stringify(e.payload)}</pre>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
