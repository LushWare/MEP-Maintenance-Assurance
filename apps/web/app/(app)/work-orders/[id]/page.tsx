import Link from 'next/link';
import { ApiError, Badge, Card, Empty, fmtDate, PageHeader } from '@/components/ui';
import { niceLabel } from '@/components/recommendation-ui';
import { FsmStatus, WorkOrderHistory, WorkOrderLine, jobLabel } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { WorkOrderDetail } from '@/lib/types';

export const metadata = { title: 'Work order' };

export default async function WorkOrderPage(props: PageProps<'/work-orders/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<WorkOrderDetail>(`/api/assurance/v1/work-orders/links/${id}`);
  if (!r.ok) return <><PageHeader title="Work order" /><ApiError result={r} what="work order" /></>;
  const l = r.data;
  const manager = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER');
  return (
    <>
      <PageHeader
        title={`FSM job ${jobLabel(l)}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <FsmStatus link={l} />
            {l.recommendation && <Link href={`/recommendations/${l.recommendation.id}`} className="text-brand hover:underline">recommendation</Link>}
            {l.anomalyId && <Link href={`/condition/anomalies/${l.anomalyId}`} className="text-brand hover:underline">anomaly</Link>}
            {l.record && <Link href={`/records/${l.record.id}`} className="text-brand hover:underline">record {l.record.recordNumber}</Link>}
            <Link href="/work-orders" className="text-brand hover:underline">all work orders</Link>
          </span>
        }
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="In the FSM">
          <ul className="text-sm"><WorkOrderLine link={l} recommendationId={l.recommendationId} manager={manager} canSync={manager || hasRole(session, 'HVAC_ENGINEER')} /></ul>
          <dl className="mt-3 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">FSM job id</dt><dd className="font-mono text-xs">{l.fsmJobId}</dd>
            <dt className="text-muted">How linked</dt><dd>{l.kind === 'CREATED' ? 'created from the recommendation' : 'existing FSM job, linked by a person'}</dd>
            <dt className="text-muted">Crew</dt><dd>{l.crewUserIds.length ? l.crewUserIds.join(', ') : '—'}</dd>
            <dt className="text-muted">Window</dt><dd>{l.scheduledStart ? `${fmtDate(l.scheduledStart)} – ${fmtDate(l.scheduledEnd)}` : 'not scheduled'}</dd>
            <dt className="text-muted">Last synced</dt><dd>{fmtDate(l.lastSyncedAt)}</dd>
            {l.closedAt && <><dt className="text-muted">Closed here</dt><dd>{fmtDate(l.closedAt)}</dd></>}
          </dl>
        </Card>
        <Card title="Assurance record (separate from the FSM status)">
          {!l.record ? <Empty>No record.</Empty> : (
            <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Record</dt><dd><Link href={`/records/${l.record.id}`} className="text-brand hover:underline">{l.record.recordNumber}</Link></dd>
              <dt className="text-muted">Execution</dt><dd><Badge status={l.record.executionStatus} /></dd>
              <dt className="text-muted">Verification</dt><dd><Badge status={l.record.verificationStatus} /></dd>
              {l.record.outcomeStatus && <><dt className="text-muted">Outcome</dt><dd><Badge status={l.record.outcomeStatus} /></dd></>}
              <dt className="text-muted">Assurance</dt><dd><Badge status={l.record.assuranceStatus} /></dd>
            </dl>
          )}
          <p className="mt-2 text-xs text-muted">The inspection on the record drives these, not the FSM. An FSM job can be completed while the record still waits for verification.</p>
        </Card>
        {l.record?.procedure && (
          <Card title="Procedure and inspection form" className="xl:col-span-2">
            <p className="text-sm">
              <span className="font-mono text-xs">{l.record.procedure.procedureKey}</span> v{l.record.procedure.version} <Badge status={l.record.procedure.status} /> {l.record.procedure.title}
              {l.record.procedure.illustrative && <span className="text-xs text-warn"> (illustrative content)</span>}
            </p>
            <p className="mt-1 text-xs text-muted">
              Pinned when the record was opened: SHA-256 <span className="font-mono">{l.record.procedure.documentSha256.slice(0, 16)}…</span>. A later procedure version does not change this work.
              {!l.record.procedure.inspectionsOnPinnedVersion && <span className="text-bad"> An inspection on this record uses another version.</span>}
            </p>
            <p className="mt-1 text-xs text-soft">Requirement {l.record.requirementVersion.requirement.requirementKey} v{l.record.requirementVersion.version}{l.record.procedure.triggeredBy ? ` · triggered by rule ${l.record.procedure.triggeredBy}` : ''}{l.record.procedure.triggerRuleKeys.length ? ` · procedure triggers: ${l.record.procedure.triggerRuleKeys.join(', ')}` : ''}</p>
            <h3 className="mt-3 text-sm font-medium">Acceptance criteria</h3>
            {l.record.procedure.acceptanceCriteria.length === 0 ? <Empty>None stated.</Empty> : (
              <ul className="ml-4 list-disc text-sm">{l.record.procedure.acceptanceCriteria.map((c) => <li key={c.criterionKey}>{c.label} <span className="text-xs text-muted">({niceLabel(c.kind)}, {c.significance.toLowerCase()})</span></li>)}</ul>
            )}
            <h3 className="mt-3 text-sm font-medium">Inspections</h3>
            {l.record.inspections.length === 0 ? <Empty>Not issued yet.</Empty> : (
              <ul className="text-sm">{l.record.inspections.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-2"><Badge status={i.status} /><Link href={`/records/${l.record!.id}`} className="text-brand hover:underline">inspection</Link><span className="text-xs text-muted">{i.submittedAt ? `submitted ${fmtDate(i.submittedAt)} by ${i.submittedBy}` : i.startedAt ? `started ${fmtDate(i.startedAt)}` : 'not started'}</span></li>)}</ul>
            )}
          </Card>
        )}
        {(l.coveredRequests ?? []).length > 0 && (
          <Card title="Also covers" className="xl:col-span-2">
            <ul className="text-sm">{l.coveredRequests!.map((c) => <li key={c.id}><Link href={`/recommendations/${c.recommendationId}`} className="text-brand hover:underline">recommendation</Link> · {c.coverReason ? niceLabel(c.coverReason) : ''} · <Link href={`/work-orders/requests/${c.id}`} className="text-brand hover:underline">request</Link></li>)}</ul>
            <p className="mt-1 text-xs text-muted">Requests for the same condition were linked to this job instead of creating a duplicate.</p>
          </Card>
        )}
        {l.request?.content && (
          <Card title="What was sent to the FSM" className="xl:col-span-2">
            <p className="text-sm font-medium">{l.request.content.title}</p>
            <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-xs text-soft">{l.request.content.description}</pre>
            <p className="mt-1 text-xs text-muted">priority {niceLabel(l.request.content.priority)} · tags {l.request.content.tags.join(', ')} · <span className="font-mono">sha256 {l.request.contentSha256}</span></p>
          </Card>
        )}
        <WorkOrderHistory events={l.events} integrity={l.integrity} userId={session.userId} />
      </div>
    </>
  );
}
