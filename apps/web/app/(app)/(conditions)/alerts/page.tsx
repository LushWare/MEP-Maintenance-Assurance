import { Boxes, List } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { KindChip, StageBadge } from '@/components/alert-ui';
import { commentInputCls, ConditionRow, FilterBar, ListPanel, Meta, nice, RowList, titleCase, ScopeBanner, SeveritySummary, TimeAgo } from '@/components/condition-ui';
import { ApiError, Badge, Chip, Empty, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { orgAssets } from '@/lib/org';
import { resolveScope, scopedList } from '@/lib/condition-scope';
import { hasRole, requireSession } from '@/lib/session';
import { alertKindWords, alertStatusWords, confidenceWords, priorityWords, roleWords, stageWords } from '@/lib/condition-words';
import type { AlertGroup, AlertNotification, AlertRow, AssetRow } from '@/lib/types';
import { acknowledgeAlert } from './actions';

export const metadata = { title: 'Alerts' };

const STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CLOSED', 'all'];
const STAGES = ['NEW', 'ACKNOWLEDGED', 'ASSIGNED', 'ESCALATED', 'RESOLVED', 'CLOSED'];
const KINDS = ['EQUIPMENT', 'TREND', 'SENSOR', 'COMMUNICATION', 'MAINTENANCE_DUE'];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const opts = (all: string, values: string[], w: (v: string) => string) => [{ value: '', label: all }, ...values.map((v) => ({ value: v, label: w(v) }))];
const priorityTone = (p: string) => (p === 'EMERGENCY' || p === 'CRITICAL' ? 'bad' : p === 'HIGH' ? 'warn' : 'neutral') as 'bad' | 'warn' | 'neutral';

function ViewToggle({ view, scope }: { view: 'list' | 'groups'; scope: Record<string, string> }) {
  const item = (v: 'list' | 'groups', label: string, Icon: typeof List) => (
    <Link
      href={`/alerts?${new URLSearchParams({ ...scope, ...(v === 'groups' ? { view: 'groups' } : {}) })}`.replace(/\?$/, '')}
      aria-current={view === v ? 'page' : undefined}
      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${view === v ? 'bg-surface text-brand shadow-sm' : 'text-muted hover:text-ink'}`}
    >
      <Icon aria-hidden className="h-3.5 w-3.5" />{label}
    </Link>
  );
  return (
    <div role="group" aria-label="Layout" className="inline-flex gap-0.5 rounded-lg border border-line bg-inset p-0.5">
      {item('list', 'All Alerts', List)}
      {item('groups', 'By Equipment', Boxes)}
    </div>
  );
}

export default async function AlertsPage(props: PageProps<'/alerts'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const view = one(sp.view) === 'groups' ? 'groups' : 'list';
  const f = { status: one(sp.status), stage: one(sp.stage), severity: one(sp.severity), kind: one(sp.kind), assigned: one(sp.assigned), groupKey: one(sp.groupKey) };
  const assets = await orgAssets();
  const scope = await resolveScope(sp, assets);
  const sc = scope?.params ?? {};
  const link = (over: Partial<typeof f> = {}) => {
    const q = new URLSearchParams(Object.entries({ ...sc, ...f, ...over }).filter(([, v]) => v)).toString();
    return q ? `/alerts?${q}` : '/alerts';
  };
  const current = Object.values(f).some(Boolean);
  const [alerts, totals, groupsAll, mine] = await Promise.all([
    view === 'list' ? scopedList<AlertRow>('/api/monitoring/v1/alerts', f, scope) : Promise.resolve(null),
    // Severity tiles count everything else filtered (and all unresolved alerts in the grouped view).
    view === 'groups' || f.severity ? scopedList<AlertRow>('/api/monitoring/v1/alerts', view === 'list' ? { ...f, severity: '' } : {}, scope) : Promise.resolve(null),
    view === 'groups' ? api<AlertGroup[]>('/api/monitoring/v1/alerts/groups') : Promise.resolve(null),
    api<AlertNotification[]>('/api/monitoring/v1/alert-notifications/mine'),
  ]);
  // Groups are few (one per equipment or component); a scope narrows them here.
  const inScope = scope ? new Set(scope.assetIds) : null;
  const groups = groupsAll?.ok && inScope ? { ...groupsAll, data: groupsAll.data.filter((g) => inScope.has(g.assetId)) } : groupsAll;
  const base = totals ?? alerts;
  const counts = base?.ok ? base.data.reduce<Record<string, number>>((m, a) => ({ ...m, [a.severity]: (m[a.severity] ?? 0) + 1 }), {}) : {};
  const assetName = new Map(assets.ok ? assets.data.map((a) => [a.id, a.name]) : []);
  const canAck = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER');

  return (
    <>
      <PageHeader
        hideTitle
        title="Alerts"
        subtitle="Things that need someone to look at them. Open an alert to see the problem behind it, who is on it, and what has been done."
        action={<ViewToggle view={view} scope={sc} />}
      />
      <ScopeBanner scope={scope} clearHref={view === 'groups' ? '/alerts?view=groups' : '/alerts'} />
      {base?.ok && (
        <SeveritySummary
          counts={counts}
          current={view === 'list' ? f.severity : ''}
          hrefFor={(s) => link({ severity: s })}
          extra={[
            { label: 'Not Seen Yet', value: base.data.filter((a) => a.status === 'OPEN').length, tone: 'warn' },
            { label: 'Escalated', value: base.data.filter((a) => a.escalationLevel > 0).length, tone: 'bad' },
          ]}
        />
      )}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          {view === 'list' ? (
            <ListPanel
              title={f.groupKey ? 'Alerts for One Piece of Equipment' : f.status ? `Alerts: ${titleCase(alertStatusWords(f.status))}` : 'Alerts Needing Attention'}
              count={alerts?.ok ? alerts.data.length : undefined}
              toolbar={
                <FilterBar
                  clearHref={link({ status: '', stage: '', severity: '', kind: '', assigned: '', groupKey: '' })}
                  active={current}
                  hidden={{ ...sc, severity: f.severity, groupKey: f.groupKey }}
                  fields={[
                    { name: 'status', label: 'Show', value: f.status, options: opts('Needing attention', STATUSES, alertStatusWords) },
                    { name: 'stage', label: 'Stage', value: f.stage, options: opts('Any stage', STAGES, stageWords) },
                    { name: 'kind', label: 'About', value: f.kind, options: opts('Anything', KINDS, alertKindWords) },
                    { name: 'assigned', label: 'Who', value: f.assigned, options: [{ value: '', label: 'Anyone' }, { value: 'me', label: 'Me or my team' }, { value: 'unassigned', label: 'Nobody yet' }] },
                  ]}
                />
              }
            >
              {!alerts?.ok ? (alerts && <div className="p-5"><ApiError result={alerts} what="alerts" /></div>) : alerts.data.length === 0 ? <Empty>Nothing here. No alerts match.</Empty> : (
                <RowList>
                  {alerts.data.map((a) => (
                    <ConditionRow
                      key={a.id}
                      severity={a.severity}
                      href={`/alerts/${a.id}`}
                      title={a.title}
                      when={<TimeAgo at={a.createdAt} prefix="raised" />}
                      meta={<Meta parts={[
                        <Link key="asset" href={`/assets/${a.assetId}`} className="text-brand hover:underline">{assetName.get(a.assetId) ?? 'equipment'}</Link>,
                        a.assignedTo ? (a.assignedTo === session.userId ? 'with you' : 'with someone') : a.assignedRole ? `with ${roleWords(a.assignedRole).toLowerCase()}` : 'nobody on it yet',
                        a.resolution && nice(a.resolution),
                      ]} />}
                      status={<>
                        <StageBadge stage={a.stage} />
                        {a.contextPriority && <Chip tone={priorityTone(a.contextPriority)}>{priorityWords(a.contextPriority)} priority</Chip>}
                      </>}
                      tags={<>
                        <KindChip kind={a.kind} />
                        {a.escalationLevel > 0 && <Chip tone="bad">escalated{a.escalationLevel > 1 ? ` ${a.escalationLevel} times` : ''}</Chip>}
                        {a.repeatOfAlertId && <Chip tone="warn">repeat (no new notification)</Chip>}
                        {a.anomaly?.confidence && a.anomaly.confidence !== 'HIGH' && <Chip tone={a.anomaly.confidence === 'LOW' ? 'bad' : 'warn'}>{confidenceWords(a.anomaly.confidence).toLowerCase()}</Chip>}
                        {a.anomaly && a.anomaly.occurrence > 1 && <Chip tone="warn">happened {a.anomaly.occurrence} times</Chip>}
                      </>}
                      action={a.status === 'OPEN' && canAck && (
                        <ActionForm action={acknowledgeAlert.bind(null, a.id)} submitLabel="Mark as seen" submitClassName={smallGhostCls} className="flex flex-wrap items-center gap-2">
                          <input name="comment" placeholder="Note (optional)" aria-label="Note" className={commentInputCls} />
                        </ActionForm>
                      )}
                    />
                  ))}
                </RowList>
              )}
            </ListPanel>
          ) : (
            <ListPanel title="Alerts by Equipment" count={groups?.ok ? groups.data.length : undefined}>
              {!groups?.ok ? (groups && <div className="p-5"><ApiError result={groups} what="alert groups" /></div>) : groups.data.length === 0 ? <Empty>No alerts need attention.</Empty> : (
                <RowList>
                  {groups.data.map((g) => (
                    <ConditionRow
                      key={g.groupKey}
                      severity={g.highest}
                      href={link({ groupKey: g.groupKey })}
                      title={`${assetName.get(g.assetId) ?? 'Equipment'}${g.componentId ? ' (one part)' : ''}`}
                      when={<TimeAgo at={g.oldestAt} prefix="oldest" />}
                      meta={<Meta parts={[
                        `${g.count} alert${g.count === 1 ? '' : 's'}`,
                        Object.entries(g.bySeverity).map(([s, n]) => `${n} ${s === 'CRITICAL' ? 'urgent' : s === 'WARNING' ? 'warning' : 'for information'}`).join(', '),
                      ]} />}
                      status={<>
                        {g.unacknowledged > 0 && <Chip tone="warn">{g.unacknowledged} not seen yet</Chip>}
                        {g.escalated > 0 && <Chip tone="bad">{g.escalated} escalated</Chip>}
                      </>}
                      tags={g.kinds.map((k) => <KindChip key={k} kind={k} />)}
                    />
                  ))}
                </RowList>
              )}
            </ListPanel>
          )}
        </div>
        <ListPanel title="Notifications for You" count={mine.ok ? mine.data.length : undefined}>
          {!mine.ok ? <div className="p-5"><ApiError result={mine} what="notifications" /></div> : mine.data.length === 0 ? <Empty>Nothing for you right now.</Empty> : (
            <ul className="divide-y divide-line">
              {mine.data.slice(0, 20).map((n) => (
                <li key={n.id} className="px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">{n.alert && <Badge status={n.alert.severity} />}<Chip>{nice(n.kind)}</Chip></span>
                    <span className="text-xs text-muted"><TimeAgo at={n.createdAt} /></span>
                  </div>
                  <p className="mt-1.5 text-soft">{n.alert ? <Link href={`/alerts/${n.alert.id}`} className="hover:text-brand hover:underline">{n.message}</Link> : n.message}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-line px-5 py-3 text-xs text-muted">Notifications show up here in the app. Email and text messages aren’t connected yet.</p>
        </ListPanel>
      </div>
    </>
  );
}
