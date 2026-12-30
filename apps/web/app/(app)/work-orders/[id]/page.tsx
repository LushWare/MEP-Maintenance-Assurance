import { ArrowLeft, ClipboardCheck, FileText, ListChecks, Activity } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { niceLabel, PriorityChip } from '@/components/recommendation-ui';
import { ApiError, Badge, Card, Empty, fmtDate, ghostButtonCls, PageHeader } from '@/components/ui';
import { Assignee } from '@/components/work-order-board';
import { Callout, Facts, FollowUp, FsmStatus, jobLabel, jobSteps, Progress, WorkOrderHistory } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { WorkOrderDetail } from '@/lib/types';
import { syncWorkOrder } from '../actions';

export const metadata = { title: 'Work Order' };

function RelatedLink({ href, icon: Icon, label, note }: { href: string; icon: typeof FileText; label: string; note?: string }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-inset">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand"><Icon aria-hidden className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block text-sm font-medium group-hover:text-brand">{label}</span>
        {note && <span className="block truncate text-xs text-muted">{note}</span>}
      </span>
    </Link>
  );
}

export default async function WorkOrderPage(props: PageProps<'/work-orders/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<WorkOrderDetail>(`/api/assurance/v1/work-orders/links/${id}`);
  if (!r.ok) return <><PageHeader title="Work Order" /><ApiError result={r} what="work order" /></>;
  const l = r.data;
  const manager = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER');
  const canSync = manager || hasRole(session, 'HVAC_ENGINEER');
  const rec = l.recommendation;

  return (
    <>
      <Link href="/work-orders" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-brand"><ArrowLeft aria-hidden className="h-4 w-4" />All work orders</Link>
      <PageHeader
        title={rec?.title ?? `FSM job ${jobLabel(l)}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold text-soft">FSM job #{jobLabel(l)}</span>
            <FsmStatus link={l} />
            {rec && <PriorityChip priority={rec.priority} />}
          </span>
        }
        action={canSync && !l.closedAt ? <ActionForm action={syncWorkOrder.bind(null, l.id, l.recommendationId)} submitLabel="Check FSM now" submitClassName={ghostButtonCls} className="flex flex-wrap items-center gap-3" /> : undefined}
      />

      <Card className="mb-6"><Progress steps={jobSteps(l)} /></Card>

      {(l.syncFailures > 0 || (l.followUpRequired && !l.followUpDecision)) && (
        <div className="mb-6 space-y-3">
          {l.syncFailures > 0 && <Callout tone="bad" title={`The FSM was not reached ${l.syncFailures}×`}>{l.lastSyncError} The last known status is shown.</Callout>}
          <FollowUp link={l} recommendationId={l.recommendationId} manager={manager} />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          <Card title="Job in the FSM">
            <Facts items={[
              ['Assigned to', <Assignee key="a" name={l.assignedToName} />],
              ['Crew', l.crewUserIds.length ? `${l.crewUserIds.length} technician${l.crewUserIds.length === 1 ? '' : 's'}` : '—'],
              ['Scheduled', l.scheduledStart ? `${fmtDate(l.scheduledStart)} – ${fmtDate(l.scheduledEnd)}` : 'Not scheduled'],
              ['Completed in the FSM', fmtDate(l.fsmCompletedAt)],
              ['FSM priority', l.fsmPriority ? niceLabel(l.fsmPriority) : '—'],
              ['How it was linked', l.kind === 'CREATED' ? 'Created from the recommendation' : 'Existing FSM job, linked by a person'],
              ['Last synced', fmtDate(l.lastSyncedAt)],
              ['FSM job id', <span key="id" className="font-mono text-xs">{l.fsmJobId}</span>],
              ...(l.closedAt ? [['Closed here', fmtDate(l.closedAt)] as [string, string]] : []),
            ]} />
            {!l.followUpRequired && l.followUpDecision && <FollowUp link={l} recommendationId={l.recommendationId} manager={manager} />}
          </Card>

          {l.record?.procedure && (
            <Card title="Procedure and Inspection">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{l.record.procedure.title}</span>
                <Badge status={l.record.procedure.status} />
                <span className="font-mono text-xs text-muted">{l.record.procedure.procedureKey} v{l.record.procedure.version}</span>
                {l.record.procedure.illustrative && <Badge status="UNKNOWN" label="illustrative content" />}
              </div>
              <p className="mt-1 text-xs text-muted">
                Pinned when the record was opened (SHA-256 <span className="font-mono">{l.record.procedure.documentSha256.slice(0, 12)}…</span>); a later version does not change this work.
                {' '}Requirement {l.record.requirementVersion.requirement.requirementKey} v{l.record.requirementVersion.version}{l.record.procedure.triggeredBy ? ` · triggered by rule ${l.record.procedure.triggeredBy}` : ''}.
              </p>
              {!l.record.procedure.inspectionsOnPinnedVersion && <div className="mt-3"><Callout tone="bad" title="An inspection on this record uses another procedure version" /></div>}
              <div className="mt-4 grid gap-6 md:grid-cols-2">
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Acceptance Criteria</h3>
                  {l.record.procedure.acceptanceCriteria.length === 0 ? <p className="mt-2 text-sm text-muted">None stated.</p> : (
                    <ul className="mt-2 space-y-1.5 text-sm">
                      {l.record.procedure.acceptanceCriteria.map((c) => (
                        <li key={c.criterionKey} className="flex items-start gap-2"><ListChecks aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted" /><span>{c.label} <span className="text-xs text-muted">({niceLabel(c.kind)}, {c.significance.toLowerCase()})</span></span></li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Inspections</h3>
                  {l.record.inspections.length === 0 ? <p className="mt-2 text-sm text-muted">Not issued yet.</p> : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {l.record.inspections.map((i) => (
                        <li key={i.id} className="flex flex-wrap items-center gap-2">
                          <Badge status={i.status} />
                          <Link href={`/records/${l.record!.id}`} className="text-brand hover:underline">Inspection</Link>
                          <span className="text-xs text-muted">{i.submittedAt ? `submitted ${fmtDate(i.submittedAt)}` : i.startedAt ? `started ${fmtDate(i.startedAt)}` : 'not started'}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Card>
          )}

          {l.request?.content && (
            <Card title="What Was Sent to the FSM">
              <p className="text-sm font-medium">{l.request.content.title}</p>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-inset p-3 text-xs text-soft">{l.request.content.description}</pre>
              <p className="mt-2 text-xs text-muted">Priority {niceLabel(l.request.content.priority)} · tags {l.request.content.tags.join(', ') || '—'} · <span className="font-mono">sha256 {l.request.contentSha256?.slice(0, 12)}…</span></p>
            </Card>
          )}

          <WorkOrderHistory events={l.events} integrity={l.integrity} userId={session.userId} />
        </div>

        <div className="space-y-6">
          <Card title="Assurance Record" icon={ClipboardCheck}>
            {!l.record ? <Empty>No record.</Empty> : (
              <>
                <Link href={`/records/${l.record.id}`} className="font-mono text-sm font-semibold text-brand hover:underline">{l.record.recordNumber}</Link>
                <ul className="mt-3 space-y-2 text-sm">
                  {[['Execution', l.record.executionStatus], ['Verification', l.record.verificationStatus], ...(l.record.outcomeStatus ? [['Outcome', l.record.outcomeStatus]] : []), ['Assurance', l.record.assuranceStatus]].map(([k, v]) => (
                    <li key={k} className="flex items-center justify-between gap-2"><span className="text-muted">{k}</span><Badge status={v!} /></li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-3 text-xs text-muted">The inspection on the record drives these, not the FSM: a job can be completed while the record still waits for verification.</p>
          </Card>

          <Card title="Related">
            <div className="-mx-2 space-y-1">
              {rec && <RelatedLink href={`/recommendations/${rec.id}`} icon={ListChecks} label="Recommendation" note={rec.title} />}
              {l.anomalyId && <RelatedLink href={`/condition/anomalies/${l.anomalyId}`} icon={Activity} label="Anomaly" note="The condition behind this work" />}
              {l.record && <RelatedLink href={`/records/${l.record.id}`} icon={ClipboardCheck} label="Assurance record" note={l.record.recordNumber} />}
              {l.request && <RelatedLink href={`/work-orders/requests/${l.request.id}`} icon={FileText} label="Work-order request" />}
            </div>
            {(l.coveredRequests ?? []).length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Also covers</p>
                <ul className="mt-2 space-y-1 text-sm">
                  {l.coveredRequests!.map((c) => <li key={c.id}><Link href={`/recommendations/${c.recommendationId}`} className="text-brand hover:underline">Recommendation</Link>{c.coverReason ? <span className="text-xs text-muted"> · {niceLabel(c.coverReason)}</span> : null}</li>)}
                </ul>
                <p className="mt-1 text-xs text-muted">Requests for the same condition were linked to this job instead of creating a duplicate.</p>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
