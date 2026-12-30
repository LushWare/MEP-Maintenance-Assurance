import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { KindChip, StageBadge } from '@/components/alert-ui';
import { ApiError, Badge, Card, Chip, Empty, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AlertGroup, AlertNotification, AlertRow, AssetRow } from '@/lib/types';
import { acknowledgeAlert } from './actions';

export const metadata = { title: 'Alert centre' };

const STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CLOSED', 'all'];
const STAGES = ['NEW', 'ACKNOWLEDGED', 'ASSIGNED', 'ESCALATED', 'RESOLVED', 'CLOSED'];
const KINDS = ['EQUIPMENT', 'TREND', 'SENSOR', 'COMMUNICATION', 'MAINTENANCE_DUE'];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();

export default async function AlertsPage(props: PageProps<'/alerts'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const view = one(sp.view) === 'groups' ? 'groups' : 'list';
  const f = { status: one(sp.status), stage: one(sp.stage), severity: one(sp.severity), kind: one(sp.kind), assigned: one(sp.assigned), groupKey: one(sp.groupKey), assetId: one(sp.assetId) };
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const [alerts, groups, mine, assets] = await Promise.all([
    view === 'list' ? api<AlertRow[]>(`/api/monitoring/v1/alerts${qs ? `?${qs}` : ''}`) : Promise.resolve(null),
    view === 'groups' ? api<AlertGroup[]>('/api/monitoring/v1/alerts/groups') : Promise.resolve(null),
    api<AlertNotification[]>('/api/monitoring/v1/alert-notifications/mine'),
    api<AssetRow[]>('/api/asset/v1/assets'),
  ]);
  const assetName = new Map(assets.ok ? assets.data.map((a) => [a.id, `${a.assetTag} · ${a.name}`]) : []);
  const canAck = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER');
  return (
    <>
      <PageHeader
        hideTitle
        title="Alert centre"
        subtitle="Condition alerts ask for attention; the anomaly behind each is the evidence. An alert resolves when its condition clears or is reviewed, and a cleared condition is not a maintenance success unless maintenance was verified."
        action={<div className="flex gap-3 text-sm"><Link href={view === 'list' ? '/alerts?view=groups' : '/alerts'} className="text-brand hover:underline">{view === 'list' ? 'Group by equipment' : 'List all'}</Link><Link href="/alerts/policy" className="text-brand hover:underline">Notification policy</Link></div>}
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          {view === 'list' ? (
            <>
              <Card>
                <form className="flex flex-wrap items-end gap-3 text-sm" method="get">
                  <label className="flex flex-col gap-1"><span className="text-xs text-muted">Status</span>
                    <select name="status" defaultValue={f.status} className={inputCls}><option value="">Unresolved</option>{STATUSES.map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
                  </label>
                  <label className="flex flex-col gap-1"><span className="text-xs text-muted">Stage</span>
                    <select name="stage" defaultValue={f.stage} className={inputCls}><option value="">All</option>{STAGES.map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
                  </label>
                  <label className="flex flex-col gap-1"><span className="text-xs text-muted">Severity</span>
                    <select name="severity" defaultValue={f.severity} className={inputCls}><option value="">All</option>{['CRITICAL', 'WARNING', 'INFO'].map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
                  </label>
                  <label className="flex flex-col gap-1"><span className="text-xs text-muted">Kind</span>
                    <select name="kind" defaultValue={f.kind} className={inputCls}><option value="">All</option>{KINDS.map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
                  </label>
                  <label className="flex flex-col gap-1"><span className="text-xs text-muted">Assigned</span>
                    <select name="assigned" defaultValue={f.assigned} className={inputCls}><option value="">Anyone</option><option value="me">To me or my role</option><option value="unassigned">Unassigned</option></select>
                  </label>
                  {f.groupKey && <input type="hidden" name="groupKey" value={f.groupKey} />}
                  <button className={ghostButtonCls}>Filter</button>
                  {qs && <Link href="/alerts" className="text-xs text-brand hover:underline">Clear</Link>}
                </form>
              </Card>
              <Card title={f.status ? `Alerts: ${nice(f.status)}` : 'Unresolved alerts'} className="mt-6">
                {!alerts?.ok ? (alerts && <ApiError result={alerts} what="alerts" />) : alerts.data.length === 0 ? <Empty>No alerts match.</Empty> : (
                  <ul className="divide-y divide-line">
                    {alerts.data.map((a) => (
                      <li key={a.id} className="py-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge status={a.severity} />
                          {a.contextPriority && <Chip tone={a.contextPriority === 'EMERGENCY' || a.contextPriority === 'CRITICAL' ? 'bad' : a.contextPriority === 'HIGH' ? 'warn' : 'neutral'}>context {a.contextPriority.toLowerCase()}</Chip>}
                          <StageBadge stage={a.stage} />
                          <Link href={`/alerts/${a.id}`} className="font-medium hover:underline">{a.title}</Link>
                          <KindChip kind={a.kind} />
                          {a.escalationLevel > 0 && <Chip tone="bad">escalation level {a.escalationLevel}</Chip>}
                          {a.repeatOfAlertId && <Chip tone="warn">repeat: notification suppressed</Chip>}
                          {a.anomaly?.confidence && a.anomaly.confidence !== 'HIGH' && <Chip tone={a.anomaly.confidence === 'LOW' ? 'bad' : 'warn'}>{a.anomaly.confidence.toLowerCase()} confidence</Chip>}
                          {a.anomaly && a.anomaly.occurrence > 1 && <Chip tone="warn">occurrence {a.anomaly.occurrence}</Chip>}
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          <Link href={`/assets/${a.assetId}`} className="text-brand hover:underline">{assetName.get(a.assetId) ?? a.assetId}</Link>
                          {' · '}raised {fmtDate(a.createdAt)}
                          {a.assignedTo ? ` · assigned to ${a.assignedTo === session.userId ? 'you' : 'a person'}` : a.assignedRole ? ` · assigned to ${nice(a.assignedRole)} queue` : ' · unassigned'}
                          {a.resolution && ` · ${nice(a.resolution)}`}
                        </p>
                        {a.status === 'OPEN' && canAck && (
                          <ActionForm action={acknowledgeAlert.bind(null, a.id)} submitLabel="Acknowledge" submitClassName={smallGhostCls} className="mt-2 flex gap-2">
                            <input name="comment" placeholder="Comment (optional)" className="min-w-0 rounded-lg border border-line bg-inset px-2.5 py-1 text-sm text-ink placeholder:text-subtle focus:border-brand focus:outline-none" />
                          </ActionForm>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          ) : (
            <Card title="Unresolved alerts by equipment">
              {!groups?.ok ? (groups && <ApiError result={groups} what="alert groups" />) : groups.data.length === 0 ? <Empty>No unresolved alerts.</Empty> : (
                <ul className="divide-y divide-line">
                  {groups.data.map((g) => (
                    <li key={g.groupKey} className="py-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge status={g.highest} />
                        <Link href={`/alerts?groupKey=${encodeURIComponent(g.groupKey)}`} className="font-medium hover:underline">{assetName.get(g.assetId) ?? g.assetId}{g.componentId ? ' · component' : ''}</Link>
                        <span className="text-xs text-muted">{g.count} alert(s): {Object.entries(g.bySeverity).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(', ')}</span>
                        {g.kinds.map((k) => <KindChip key={k} kind={k} />)}
                        {g.unacknowledged > 0 && <Chip tone="warn">{g.unacknowledged} not acknowledged</Chip>}
                        {g.escalated > 0 && <Chip tone="bad">{g.escalated} escalated</Chip>}
                      </div>
                      <p className="mt-1 text-xs text-muted">oldest {fmtDate(g.oldestAt)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
        <Card title="Notifications for you">
          {!mine.ok ? <ApiError result={mine} what="notifications" /> : mine.data.length === 0 ? <Empty>Nothing addressed to you or your roles.</Empty> : (
            <ul className="space-y-2 text-sm">
              {mine.data.slice(0, 20).map((n) => (
                <li key={n.id} className="border-l-2 border-line pl-3">
                  <div className="flex flex-wrap items-center gap-2"><Chip>{nice(n.kind)}</Chip>{n.alert && <Badge status={n.alert.severity} />}<span className="text-xs text-muted">{fmtDate(n.createdAt)}</span></div>
                  {n.alert ? <Link href={`/alerts/${n.alert.id}`} className="hover:underline">{n.message}</Link> : <span>{n.message}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">Notifications are delivered in this application. No email or SMS channel is connected yet.</p>
        </Card>
      </div>
    </>
  );
}
