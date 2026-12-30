import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, fmtDate, ghostButtonCls, inputCls, PageHeader } from '@/components/ui';
import { niceLabel, OutcomeChip, PriorityChip } from '@/components/recommendation-ui';
import { FsmStatus, WorkOrderHistory, jobLabel } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { WorkOrderRequestDetail } from '@/lib/types';
import { cancelWorkOrderRequest, decideWorkOrderRequest, retryWorkOrderRequest } from '../../actions';

export const metadata = { title: 'Work-order request' };

export default async function WorkOrderRequestPage(props: PageProps<'/work-orders/requests/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<WorkOrderRequestDetail>(`/api/assurance/v1/work-orders/requests/${id}`);
  if (!r.ok) return <><PageHeader title="Work-order request" /><ApiError result={r} what="request" /></>;
  const q = r.data;
  const manager = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER');
  const recId = q.recommendation?.id ?? null;
  const you = (u: string | null) => (u === session.userId ? 'you' : u ?? '—');
  return (
    <>
      <PageHeader
        title={q.recommendation?.title ?? 'Work-order request'}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={q.status} /> <span className="text-xs text-muted">{niceLabel(q.workflow)} workflow{q.settings ? ` · settings v${q.settings.version}` : ''}</span>
            {q.recommendation && <><OutcomeChip outcome={q.recommendation.outcome} /><PriorityChip priority={q.recommendation.priority} /><Link href={`/recommendations/${q.recommendation.id}`} className="text-brand hover:underline">recommendation</Link></>}
            <Link href="/work-orders" className="text-brand hover:underline">all work orders</Link>
          </span>
        }
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Request">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Requested</dt><dd>{fmtDate(q.requestedAt)} by {you(q.requestedBy)}</dd>
            {q.decidedAt && <><dt className="text-muted">Decided</dt><dd>{fmtDate(q.decidedAt)} by {you(q.decidedBy)}{q.decisionComment ? `: ${q.decisionComment}` : ''}</dd></>}
            <dt className="text-muted">Attempts</dt><dd>{q.attempts}{q.nextAttemptAt && q.status === 'QUEUED' ? ` · next ${fmtDate(q.nextAttemptAt)}` : ''}</dd>
            {q.lastError && <><dt className="text-muted">Last error</dt><dd className="text-bad">{q.lastError}</dd></>}
            {q.record && <><dt className="text-muted">Record</dt><dd><Link href={`/records/${q.record.id}`} className="text-brand hover:underline">{q.record.recordNumber}</Link></dd></>}
            {q.link && <><dt className="text-muted">FSM job</dt><dd><Link href={`/work-orders/${q.link.id}`} className="text-brand hover:underline">{jobLabel(q.link)}</Link> <FsmStatus link={q.link} /></dd></>}
            {q.coveredBy && <><dt className="text-muted">Covered by</dt><dd><Link href={`/work-orders/${q.coveredBy.id}`} className="text-brand hover:underline">FSM job {jobLabel(q.coveredBy)}</Link>{q.coverReason ? ` · ${niceLabel(q.coverReason)}` : ''}</dd></>}
          </dl>
          {manager && (
            <div className="mt-3 flex flex-wrap gap-2">
              {q.canDecide && (
                <>
                  <ActionForm action={decideWorkOrderRequest.bind(null, q.id, 'APPROVED', recId)} submitLabel="Approve work order" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" placeholder="Comment (optional)" className={inputCls} /></ActionForm>
                  <ActionForm action={decideWorkOrderRequest.bind(null, q.id, 'REJECTED', recId)} submitLabel="Reject" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} /></ActionForm>
                </>
              )}
              {q.status === 'FAILED' && <ActionForm action={retryWorkOrderRequest.bind(null, q.id, recId)} submitLabel="Retry creation" submitClassName={ghostButtonCls} />}
              {['PENDING_APPROVAL', 'QUEUED', 'FAILED'].includes(q.status) && (
                <ActionForm action={cancelWorkOrderRequest.bind(null, q.id, recId)} submitLabel="Cancel request" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} /></ActionForm>
              )}
            </div>
          )}
          {q.status === 'PENDING_APPROVAL' && q.requestedBy === session.userId && <p className="mt-2 text-xs text-muted">Another supervisor or facility manager approves it.</p>}
          <p className="mt-3 text-xs text-muted">A retry reuses the same idempotency key, record and frozen content: if an earlier attempt did reach the FSM, that job is found and linked rather than created twice.</p>
        </Card>
        <Card title="Work-order content (frozen at first attempt)">
          {!q.content ? <Empty>Not prepared yet: the content is fixed on the first creation attempt.</Empty> : (
            <>
              <p className="text-sm font-medium">{q.content.title}</p>
              <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-xs text-soft">{q.content.description}</pre>
              <p className="mt-1 text-xs text-muted">priority {niceLabel(q.content.priority)} · tags {q.content.tags.join(', ')} · <span className="font-mono">sha256 {q.contentSha256}</span></p>
            </>
          )}
        </Card>
        <WorkOrderHistory events={q.events} integrity={q.integrity} userId={session.userId} />
      </div>
    </>
  );
}
