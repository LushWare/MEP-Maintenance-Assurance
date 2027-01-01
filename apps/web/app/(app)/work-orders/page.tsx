import { AlertTriangle, CheckCircle2, Columns3, List, PlugZap, Send, Settings2, Wrench } from 'lucide-react';
import Link from 'next/link';
import { ListPanel, TimeAgo } from '@/components/condition-ui';
import { niceLabel } from '@/components/recommendation-ui';
import { ApiError, Badge, Empty, ghostButtonCls, PageHeader, StatCard } from '@/components/ui';
import { Assignee, jobAttention, requestAttention, WorkBoard, WorkRow } from '@/components/work-order-board';
import { FsmStatus, jobLabel } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { orgAssets } from '@/lib/org';
import { requireSession } from '@/lib/session';
import type { AssetRow, WorkOrderList } from '@/lib/types';

export const metadata = { title: 'Work Orders' };

const VIEWS = [
  ['OPEN', 'Open'],
  ['ATTENTION', 'Needs Attention'],
  ['ALL', 'All'],
] as const;
const IN_FLIGHT = ['PENDING_APPROVAL', 'QUEUED', 'FAILED'];
const ACTIVE_PHASES = ['AWAITING_DISPATCH', 'SCHEDULED', 'UNDER_MAINTENANCE'];

function Segmented({ items, current, label }: { items: { key: string; label: string; href: string; icon?: typeof List }[]; current: string; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-lg border border-line bg-inset p-0.5">
      {items.map(({ key, label: text, href, icon: Icon }) => (
        <Link
          key={key}
          href={href}
          aria-current={current === key ? 'page' : undefined}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${current === key ? 'bg-surface text-brand shadow-sm' : 'text-muted hover:text-ink'}`}
        >
          {Icon && <Icon aria-hidden className="h-3.5 w-3.5" />}{text}
        </Link>
      ))}
    </div>
  );
}

export default async function WorkOrdersPage(props: PageProps<'/work-orders'>) {
  await requireSession();
  const sp = await props.searchParams;
  const view = typeof sp.view === 'string' && VIEWS.some(([v]) => v === sp.view) ? sp.view : 'OPEN';
  const layout = sp.layout === 'list' ? 'list' : 'board';
  const href = (o: { view?: string; layout?: string }) => {
    const q = new URLSearchParams(Object.entries({ view, layout, ...o }).filter(([k, v]) => !(k === 'view' && v === 'OPEN') && !(k === 'layout' && v === 'board'))).toString();
    return q ? `/work-orders?${q}` : '/work-orders';
  };
  const [r, assets] = await Promise.all([api<WorkOrderList>(`/api/assurance/v1/work-orders?view=${view}`), orgAssets()]);
  const names = new Map(assets.ok ? assets.data.map((a) => [a.id, `${a.assetTag} · ${a.name}`]) : []);
  const assetName = (id: string | undefined) => (id ? names.get(id) : undefined);

  return (
    <>
      <PageHeader
        hideTitle
        title="Work Orders"
        subtitle="FSM jobs for approved recommendations, and requests on their way to the FSM. The FSM assigns, schedules and completes the work, and its status is shown as the FSM reports it. A completed job is not a resolved condition."
        action={<Link href="/work-orders/settings" className={ghostButtonCls}><Settings2 aria-hidden className="h-4 w-4" />FSM settings</Link>}
      />
      {!r.ok ? <ApiError result={r} what="work orders" /> : (() => {
        // The organisation's equipment only (the header chooses the organisation).
        const requests = r.data.requests.filter((q) => names.has(q.assetId));
        const workOrders = r.data.workOrders.filter((l) => !!l.record?.assetId && names.has(l.record.assetId));
        const { connection } = r.data;
        const pending = requests.filter((q) => IN_FLIGHT.includes(q.status));
        const attention = requests.filter((q) => requestAttention(q) && q.status !== 'QUEUED').length + workOrders.filter((l) => jobAttention(l) && jobAttention(l) !== 'Awaiting verification').length;
        return (
          <>
            {!connection.ok && (
              <div role="note" className="mb-6 flex items-start gap-3 rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm">
                <PlugZap aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                <div>
                  <p className="font-medium text-warn">The FSM connection is not configured on this server</p>
                  <p className="mt-0.5 text-soft">Missing: {connection.missing.join(', ')}. Requests wait and are retried, and statuses are not refreshed until it is.</p>
                </div>
              </div>
            )}
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Requests in Progress" value={pending.length} icon={Send} tone="brand" note={`${requests.filter((q) => q.status === 'PENDING_APPROVAL').length} awaiting approval`} />
              <StatCard label="Jobs in the FSM" value={workOrders.filter((l) => ACTIVE_PHASES.includes(l.phase)).length} icon={Wrench} tone="info" note={`${workOrders.filter((l) => l.phase === 'UNDER_MAINTENANCE').length} under maintenance`} />
              <StatCard label="Completed, Not Verified" value={workOrders.filter((l) => l.phase === 'WORK_COMPLETED' && l.record?.verificationStatus !== 'VERIFIED').length} icon={CheckCircle2} tone="ok" note="verification follows on the record" />
              <StatCard label="Needs Attention" value={attention} icon={AlertTriangle} tone={attention ? 'warn' : 'ok'} note="approvals, failures, follow-ups" href={href({ view: 'ATTENTION' })} />
            </div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <Segmented label="Which work orders" current={view} items={VIEWS.map(([key, label]) => ({ key, label, href: href({ view: key }) }))} />
              <Segmented label="Layout" current={layout} items={[{ key: 'board', label: 'Board', href: href({ layout: 'board' }), icon: Columns3 }, { key: 'list', label: 'List', href: href({ layout: 'list' }), icon: List }]} />
            </div>
            {layout === 'board' ? (
              requests.length + workOrders.length === 0
                ? <div className="rounded-2xl border border-line bg-surface"><Empty>{view === 'ATTENTION' ? 'Nothing needs attention: every job is in sync and no request waits for a decision.' : 'No work orders here.'}</Empty></div>
                : <WorkBoard requests={requests} workOrders={workOrders} assetName={assetName} />
            ) : (
              <div className="grid gap-6">
                <ListPanel title="FSM Jobs" count={workOrders.length}>
                  {workOrders.length === 0 ? <Empty>{view === 'ATTENTION' ? 'No job needs a follow-up and every job is in sync.' : 'No FSM jobs.'}</Empty> : (
                    <ul className="divide-y divide-line">
                      {workOrders.map((l) => (
                        <WorkRow
                          key={l.id}
                          href={`/work-orders/${l.id}`}
                          priority={l.recommendation?.priority}
                          title={l.recommendation?.title ?? `FSM job ${jobLabel(l)}`}
                          top={<><span className="font-mono font-semibold text-soft">#{jobLabel(l)}</span>{l.recommendation && <span>{niceLabel(l.recommendation.priority)} priority</span>}</>}
                          meta={<>
                            {assetName(l.record?.assetId) && <span>{assetName(l.record?.assetId)}</span>}
                            <Assignee name={l.assignedToName} />
                            {l.scheduledStart && <span>scheduled {new Date(l.scheduledStart).toLocaleString()}</span>}
                            <span>synced <TimeAgo at={l.lastSyncedAt} /></span>
                          </>}
                          status={<FsmStatus link={l} />}
                          attention={jobAttention(l)}
                        />
                      ))}
                    </ul>
                  )}
                </ListPanel>
                <ListPanel title="Requests" count={requests.length}>
                  {requests.length === 0 ? <Empty>{view === 'ALL' ? 'No work-order requests.' : 'No request is waiting.'}</Empty> : (
                    <ul className="divide-y divide-line">
                      {requests.map((q) => (
                        <WorkRow
                          key={q.id}
                          href={`/work-orders/requests/${q.id}`}
                          priority={q.recommendation?.priority}
                          title={q.recommendation?.title ?? 'Work-order request'}
                          top={<><span>{niceLabel(q.workflow)} workflow</span>{q.recommendation && <span>· {niceLabel(q.recommendation.priority)} priority</span>}</>}
                          meta={<>
                            {assetName(q.assetId) && <span>{assetName(q.assetId)}</span>}
                            <span>requested <TimeAgo at={q.requestedAt} /></span>
                            {q.link && <Link href={`/work-orders/${q.link.id}`} className="text-brand hover:underline">FSM job #{jobLabel(q.link)}</Link>}
                            {q.coveredBy && <Link href={`/work-orders/${q.coveredBy.id}`} className="text-brand hover:underline">covered by #{jobLabel(q.coveredBy)}</Link>}
                            {q.lastError && <span className="text-bad">{q.lastError}</span>}
                          </>}
                          status={<Badge status={q.status} />}
                          attention={requestAttention(q)}
                        />
                      ))}
                    </ul>
                  )}
                </ListPanel>
              </div>
            )}
          </>
        );
      })()}
    </>
  );
}
