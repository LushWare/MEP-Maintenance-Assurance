import Link from 'next/link';
import { ApiError, Badge, Card, Empty, fmtDate, PageHeader } from '@/components/ui';
import { niceLabel, OutcomeChip, PriorityChip } from '@/components/recommendation-ui';
import { WorkOrderLine, jobLabel } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { WorkOrderList } from '@/lib/types';

export const metadata = { title: 'Work orders' };

const VIEWS = [
  ['OPEN', 'Open'],
  ['ATTENTION', 'Needs attention'],
  ['ALL', 'All'],
] as const;

export default async function WorkOrdersPage(props: PageProps<'/work-orders'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const view = typeof sp.view === 'string' && VIEWS.some(([v]) => v === sp.view) ? sp.view : 'OPEN';
  const r = await api<WorkOrderList>(`/api/assurance/v1/work-orders?view=${view}`);
  const manager = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER');
  const canSync = manager || hasRole(session, 'HVAC_ENGINEER');

  return (
    <>
      <PageHeader
        title="Work orders"
        subtitle="FSM jobs for approved recommendations, and requests on their way to the FSM. The FSM is the system of record for the work: assignment, scheduling and completion happen there, and the status shown is the FSM's own. A completed job is not a resolved condition."
        action={<Link href="/work-orders/settings" className="text-sm text-brand hover:underline">FSM settings</Link>}
      />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {VIEWS.map(([v, label]) => (
          <Link key={v} href={`/work-orders?view=${v}`} className={`rounded-full px-3 py-1 ${v === view ? 'bg-brand text-white' : 'bg-raised text-soft hover:text-ink'}`}>{label}</Link>
        ))}
      </div>
      {!r.ok ? <ApiError result={r} what="work orders" /> : (
        <div className="grid gap-6">
          {!r.data.connection.ok && <p className="rounded bg-raised p-2 text-sm text-muted">The FSM connection is not configured on this server ({r.data.connection.missing.join(', ')}): requests wait, and statuses are not refreshed.</p>}
          <Card title={`Requests (${r.data.requests.length})`}>
            {r.data.requests.length === 0 ? <Empty>{view === 'ALL' ? 'No work-order requests.' : 'No request is waiting.'}</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.requests.map((q) => (
                  <li key={q.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge status={q.status} />
                      <Link href={`/work-orders/requests/${q.id}`} className="font-medium text-brand hover:underline">{q.recommendation?.title ?? q.id}</Link>
                      {q.recommendation && <><OutcomeChip outcome={q.recommendation.outcome} /><PriorityChip priority={q.recommendation.priority} /></>}
                    </div>
                    <div className="text-xs text-muted">
                      {niceLabel(q.workflow)} · requested {fmtDate(q.requestedAt)}{q.attempts ? ` · ${q.attempts} attempt${q.attempts === 1 ? '' : 's'}` : ''}
                      {q.link ? ` · FSM job ${jobLabel(q.link)}` : ''}{q.coveredBy ? ` · covered by FSM job ${jobLabel(q.coveredBy)}` : ''}
                    </div>
                    {q.lastError && <div className="text-xs text-bad">{q.lastError}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={`FSM jobs (${r.data.workOrders.length})`}>
            {r.data.workOrders.length === 0 ? <Empty>{view === 'ATTENTION' ? 'No job needs a follow-up and every job is in sync.' : 'No FSM jobs.'}</Empty> : (
              <ul className="space-y-4 text-sm">
                {r.data.workOrders.map((l) => (
                  <div key={l.id}>
                    {l.recommendation && <div className="mb-1 text-xs"><Link href={`/recommendations/${l.recommendation.id}`} className="text-brand hover:underline">{l.recommendation.title}</Link> <Badge status={l.recommendation.status} /></div>}
                    <WorkOrderLine link={l} recommendationId={l.recommendationId} manager={manager} canSync={canSync} />
                  </div>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
