import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { niceLabel, OutcomeChip, PriorityChip } from '@/components/recommendation-ui';
import { ApiError, Badge, Card, Empty, fmtDate, PageHeader } from '@/components/ui';
import { Callout, Facts, FsmStatus, jobLabel, Progress, RequestActions, requestSteps, WorkOrderHistory } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { WorkOrderRequestDetail } from '@/lib/types';

export const metadata = { title: 'Work-Order Request' };

export default async function WorkOrderRequestPage(props: PageProps<'/work-orders/requests/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<WorkOrderRequestDetail>(`/api/assurance/v1/work-orders/requests/${id}`);
  if (!r.ok) return <><PageHeader title="Work-Order Request" /><ApiError result={r} what="request" /></>;
  const q = r.data;
  const manager = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER');
  const recId = q.recommendation?.id ?? null;
  const you = (u: string | null) => (u === session.userId ? 'you' : u ?? '—');
  const hasActions = manager && (q.canDecide || ['PENDING_APPROVAL', 'QUEUED', 'FAILED'].includes(q.status));

  return (
    <>
      <Link href="/work-orders" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-brand"><ArrowLeft aria-hidden className="h-4 w-4" />All work orders</Link>
      <PageHeader
        title={q.recommendation?.title ?? 'Work-order request'}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={q.status} />
            {q.recommendation && <><OutcomeChip outcome={q.recommendation.outcome} /><PriorityChip priority={q.recommendation.priority} /></>}
            <span className="text-xs text-muted">{niceLabel(q.workflow)} workflow{q.settings ? ` · FSM settings v${q.settings.version}` : ''}</span>
          </span>
        }
      />

      <Card className="mb-6"><Progress steps={requestSteps(q)} /></Card>

      {q.lastError && (
        <div className="mb-6">
          <Callout tone="bad" title={q.status === 'FAILED' ? 'Creation in the FSM failed' : `Attempt ${q.attempts} failed`}>
            {q.lastError}{q.nextAttemptAt && q.status === 'QUEUED' ? ` Next try ${fmtDate(q.nextAttemptAt)}.` : ''}
          </Callout>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          {hasActions && (
            <Card title={q.canDecide ? 'Your Decision' : 'Actions'}>
              <RequestActions request={q} recommendationId={recId} canDecide={q.canDecide} userId={session.userId} />
              <p className="mt-4 text-xs text-muted">A retry reuses the same idempotency key, record and frozen content: if an earlier attempt did reach the FSM, that job is found and linked rather than created twice.</p>
            </Card>
          )}
          {!hasActions && q.status === 'PENDING_APPROVAL' && (
            <Callout tone="info" title="Waiting for approval">{q.requestedBy === session.userId ? 'You requested this; another' : 'A'} maintenance supervisor or facility manager approves it.</Callout>
          )}
          <Card title="Work-Order Content" action={<span className="text-xs text-muted">frozen at the first attempt</span>}>
            {!q.content ? <Empty>Not prepared yet: the content is fixed on the first creation attempt.</Empty> : (
              <>
                <p className="text-sm font-medium">{q.content.title}</p>
                <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-inset p-3 text-xs text-soft">{q.content.description}</pre>
                <p className="mt-2 text-xs text-muted">Priority {niceLabel(q.content.priority)} · tags {q.content.tags.join(', ') || '—'} · <span className="font-mono">sha256 {q.contentSha256?.slice(0, 12)}…</span></p>
              </>
            )}
          </Card>
          <WorkOrderHistory events={q.events} integrity={q.integrity} userId={session.userId} />
        </div>

        <Card title="Request">
          <Facts single items={[
            ['Requested', `${fmtDate(q.requestedAt)} by ${you(q.requestedBy)}`],
            ...(q.decidedAt ? [['Decided', `${fmtDate(q.decidedAt)} by ${you(q.decidedBy)}${q.decisionComment ? `: ${q.decisionComment}` : ''}`] as [string, string]] : []),
            ['Attempts', String(q.attempts)],
            ...(q.record ? [['Assurance record', <Link key="r" href={`/records/${q.record.id}`} className="font-mono text-brand hover:underline">{q.record.recordNumber}</Link>] as [string, ReactNode]] : []),
            ...(q.link ? [['FSM job', <span key="j" className="flex flex-wrap items-center gap-2"><Link href={`/work-orders/${q.link.id}`} className="font-mono text-brand hover:underline">#{jobLabel(q.link)}</Link><FsmStatus link={q.link} /></span>] as [string, ReactNode]] : []),
            ...(q.coveredBy ? [['Covered by', <span key="c"><Link href={`/work-orders/${q.coveredBy.id}`} className="font-mono text-brand hover:underline">FSM job #{jobLabel(q.coveredBy)}</Link>{q.coverReason ? ` · ${niceLabel(q.coverReason)}` : ''}</span>] as [string, ReactNode]] : []),
            ...(q.recommendation ? [['Recommendation', <Link key="rec" href={`/recommendations/${q.recommendation.id}`} className="text-brand hover:underline">Open recommendation</Link>] as [string, ReactNode]] : []),
          ]} />
        </Card>
      </div>
    </>
  );
}
