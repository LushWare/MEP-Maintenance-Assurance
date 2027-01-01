import { Activity, BellRing, ClipboardCheck, Gauge, History, Link2, MapPin, Users } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { KindChip, StageBadge } from '@/components/alert-ui';
import { TimeAgo } from '@/components/condition-ui';
import { TechnicalDetails, TimelineItem } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Chip, Empty, Field, ghostButtonCls, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { categoryWords, confidenceWords, detectionWords, occupancyWords, operatingStateWords, priorityWords, recStatusWords, reviewWords, roleWords } from '@/lib/condition-words';
import { levelWords, paramWords, unitWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
import type { AlertDetail, AlertResponder, Recommendation, RecordRow } from '@/lib/types';
import { acknowledgeAlert, assessAlertContext, assignAlert, closeAlert, commentAlert, escalateAlert, resolveAlert, takeAlert } from '../actions';

export const metadata = { title: 'Alert' };

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const fmtValue = (v: unknown) => (typeof v === 'number' ? (Math.round(v * 1000) / 1000).toString() : String(v));
const ASSIGNABLE = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'];
const NOTIFY = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER'];
const mins = (s?: number | null) => (!s ? null : s < 3600 ? `${Math.round(s / 60)} minutes` : `${+(s / 3600).toFixed(1)} hours`);
const SEVERITY: Record<string, string> = { CRITICAL: 'Urgent', WARNING: 'Warning', INFO: 'For information' };
const EVENT: Record<string, string> = {
  CREATED: 'Alert raised', SEVERITY_RAISED: 'Became more serious', ACKNOWLEDGED: 'Marked as seen', ASSIGNED: 'Assigned', ESCALATED: 'Escalated', COMMENTED: 'Note added', RESOLVED: 'Resolved', CLOSED: 'Closed',
  CONTEXT_ASSESSED: 'Urgency checked',
};
const NOTE_KIND: Record<string, string> = { INITIAL: 'First notice', REMINDER: 'Reminder', ESCALATION: 'Escalation', SEVERITY_RAISED: 'Became more serious', ASSIGNMENT: 'Assigned', RECOVERY: 'Back to normal' };
interface Latest { parameters: { parameterKey: string | null; unit: string; latest: { measuredAt: string; value: unknown; quality: string } | null; stale: boolean }[] }
interface AssetLite { id: string; name: string; assetTag: string; facility: { id: string; name: string } }

export default async function AlertPage(props: PageProps<'/alerts/[id]'>) {
  const session = await requireSession();
  const { id } = await props.params;
  const r = await api<AlertDetail>(`/api/monitoring/v1/alerts/${id}`);
  if (!r.ok && r.status === 404) notFound();
  if (!r.ok) return <ApiError result={r} what="alert" />;
  const a = r.data;
  const an = a.anomaly;
  const [responders, latest, recs, records, asset] = await Promise.all([
    api<AlertResponder[]>('/api/monitoring/v1/alert-responders'),
    api<Latest>(`/api/telemetry/v1/assets/${a.assetId}/latest`),
    api<Recommendation[]>(`/api/assurance/v1/recommendations?assetId=${a.assetId}&status=ALL`),
    api<RecordRow[]>(`/api/assurance/v1/records?assetId=${a.assetId}`),
    api<AssetLite>(`/api/asset/v1/assets/${a.assetId}`),
  ]);
  const related = recs.ok && an ? recs.data.filter((x) => x.anomalyId === an.id) : [];
  const relatedRecords = records.ok ? records.data.filter((x) => x.recommendationId && related.some((rec) => rec.id === x.recommendationId)) : [];
  const live = latest.ok && an ? latest.data.parameters.filter((p) => p.parameterKey && an.parameterKeys.includes(p.parameterKey)) : [];

  const handler = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER');
  const actor = handler || hasRole(session, 'TECHNICIAN');
  const unresolved = a.status === 'OPEN' || a.status === 'ACKNOWLEDGED';
  const anomalyOpen = an ? an.status === 'ACTIVE' || an.status === 'ACKNOWLEDGED' : false;
  const people = new Map(responders.ok ? responders.data.map((p) => [p.userId, p.email ?? 'a colleague']) : []);
  const who = (u: string | null) => (!u ? 'nobody' : u === session.userId ? 'you' : u.startsWith('system:') ? 'the system' : people.get(u) ?? 'a colleague');
  const assignee = a.assignedTo ? who(a.assignedTo) : a.assignedRole ? roleWords(a.assignedRole).toLowerCase() : null;
  const pol = a.effectivePolicy;

  return (
    <>
      <PageHeader
        title={a.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={a.severity} label={SEVERITY[a.severity] ?? a.severity} />
            <StageBadge stage={a.stage} />
            <KindChip kind={a.kind} />
            {a.contextPriority && <Chip tone={a.contextPriority === 'EMERGENCY' || a.contextPriority === 'CRITICAL' ? 'bad' : a.contextPriority === 'HIGH' ? 'warn' : 'neutral'}>{priorityWords(a.contextPriority)} priority here</Chip>}
            {asset.ok && <Link href={`/assets/${a.assetId}`} className="inline-flex items-center gap-1 text-brand hover:underline"><Gauge aria-hidden className="h-3.5 w-3.5" />{asset.data.name}</Link>}
            <span className="text-xs text-muted"><TimeAgo at={a.createdAt} prefix="raised" /></span>
          </span>
        }
        action={<Link href="/alerts" className={ghostButtonCls}>All Alerts</Link>}
      />
      {a.resolutionMeaning && <p className="mb-4 rounded-xl border border-ok/30 bg-ok/5 p-3 text-sm"><b>{cap(nice(a.resolution ?? 'resolved'))}.</b> {a.resolutionMeaning}</p>}

      <div className="space-y-6">
        <Card>
          <div className="grid gap-6 lg:grid-cols-5">
            <div className="lg:col-span-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What is going on</p>
              <p className="mt-1 text-base">{a.message}</p>
              {an?.interpretation && <p className="mt-2 text-sm text-soft">{an.interpretation}</p>}
              {an?.recommendedAction && <p className="mt-3 rounded-lg bg-inset p-3 text-sm"><span className="font-medium">Suggested next step: </span>{an.recommendedAction}</p>}
              {an && (
                <dl className="mt-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
                  <dt className="text-muted">Type</dt><dd>{categoryWords(an.category)}, {detectionWords(an.detectionMethod)}</dd>
                  <dt className="text-muted">Started</dt><dd><TimeAgo at={an.conditionSince} />{an.occurrence > 1 && <span className="text-warn"> · has happened {an.occurrence} times</span>}</dd>
                  <dt className="text-muted">How sure</dt><dd>{an.confidence ? confidenceWords(an.confidence) : '—'}{an.confidenceFactors && an.confidenceFactors.length > 0 && <details className="inline"><summary className="ml-2 inline cursor-pointer text-xs text-brand">why</summary><ul className="mt-1 space-y-0.5 text-xs text-soft">{an.confidenceFactors.map((f) => <li key={f.factor}>• {f.factor}</li>)}</ul></details>}</dd>
                  <dt className="text-muted">Equipment now</dt><dd>{a.condition ? <>{operatingStateWords(a.condition.operatingState)} <span className="text-xs text-muted">(<TimeAgo at={a.condition.evaluatedAt} />)</span></> : '—'}</dd>
                  {an.reviewOutcome && <><dt className="text-muted">Reviewed</dt><dd>{reviewWords(an.reviewOutcome)}</dd></>}
                </dl>
              )}
              {an && <Link className="mt-3 inline-flex items-center gap-1 text-sm text-brand hover:underline" href={`/condition/anomalies/${an.id}`}><Activity aria-hidden className="h-4 w-4" />See the problem behind this alert</Link>}
            </div>

            <div className="rounded-xl border border-line p-4 lg:col-span-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What you can do</p>
              {!actor ? <p className="mt-2 text-sm text-muted">You can view this alert but not act on it.</p> : !unresolved ? (
                <div className="mt-2 text-sm">
                  {a.status === 'CLOSED' ? <p className="text-soft">Closed by {who(a.closedBy)} <TimeAgo at={a.closedAt} />{a.closureNote && <>: &ldquo;{a.closureNote}&rdquo;</>}</p>
                    : <p className="text-soft">Resolved. {handler ? 'Close it once you’re happy nothing else needs doing.' : 'A supervisor, engineer or manager closes it.'}</p>}
                  {a.status === 'RESOLVED' && handler && (
                    <div className="mt-3">
                      <ModalForm triggerLabel="Close alert" plusIcon={false} triggerClassName={smallButtonCls} title="Close This Alert" action={closeAlert.bind(null, a.id)} submitLabel="Close alert">
                        <Field label="What was the conclusion?"><textarea name="note" required minLength={10} rows={3} className={inputCls} /></Field>
                      </ModalForm>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <p className="mt-2 flex items-center gap-2 text-sm"><Users aria-hidden className="h-4 w-4 text-muted" />{assignee ? <>With <b>{assignee}</b>{a.assignedAt && <span className="text-xs text-muted"> · <TimeAgo at={a.assignedAt} /></span>}</> : 'Nobody is on it yet'}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {a.status === 'OPEN' && (
                      <ModalForm triggerLabel="Mark as seen" plusIcon={false} triggerClassName={smallButtonCls} title="Mark as Seen" description="Lets others know someone has seen it. Reminders stop." action={acknowledgeAlert.bind(null, a.id)} submitLabel="Mark as seen">
                        <Field label="Note" hint="Optional"><input name="comment" className={inputCls} /></Field>
                      </ModalForm>
                    )}
                    {a.assignedTo !== session.userId && hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') && <ActionForm action={takeAlert.bind(null, a.id, session.userId)} submitLabel="I’ll take it" submitClassName={smallGhostCls} />}
                    {handler && (
                      <ModalForm triggerLabel="Assign" plusIcon={false} triggerClassName={smallGhostCls} title="Assign This Alert" action={assignAlert.bind(null, a.id)} submitLabel="Assign">
                        <Field label="To">
                          <select name="target" className={inputCls} defaultValue="">
                            <option value="" disabled>Choose a person or a team</option>
                            <optgroup label="People">{responders.ok && responders.data.map((p) => <option key={p.userId} value={`user:${p.userId}`}>{p.email ?? 'A colleague'} ({p.roles.filter((x) => ASSIGNABLE.includes(x)).map((x) => roleWords(x).replace(/s$/, '')).join(', ')})</option>)}</optgroup>
                            <optgroup label="Teams">{ASSIGNABLE.map((x) => <option key={x} value={`role:${x}`}>{roleWords(x)}</option>)}</optgroup>
                          </select>
                        </Field>
                        {responders.ok && responders.data.length === 0 && <p className="text-xs text-muted">People show up here once they have opened the alerts page.</p>}
                        <Field label="Note" hint="Optional"><input name="note" className={inputCls} /></Field>
                      </ModalForm>
                    )}
                    <ModalForm triggerLabel="Escalate" plusIcon={false} triggerClassName={smallGhostCls} title="Escalate This Alert" description="Tell more people because it needs more attention." action={escalateAlert.bind(null, a.id)} submitLabel="Escalate">
                      <fieldset><legend className="mb-1.5 text-sm font-medium">Who should be told?</legend><div className="grid grid-cols-2 gap-2 text-sm">{NOTIFY.map((x) => <label key={x} className="flex items-center gap-2"><input type="checkbox" name="notifyRoles" value={x} defaultChecked={x === 'FACILITY_MANAGER'} />{roleWords(x)}</label>)}</div></fieldset>
                      <Field label="Why does it need escalating?"><textarea name="reason" required minLength={10} rows={3} className={inputCls} /></Field>
                    </ModalForm>
                    <ModalForm triggerLabel="Add note" plusIcon={false} triggerClassName={smallGhostCls} title="Add a Note" action={commentAlert.bind(null, a.id)} submitLabel="Add note">
                      <Field label="Note"><textarea name="text" required rows={3} className={inputCls} /></Field>
                    </ModalForm>
                    {handler && !anomalyOpen && <ActionForm action={resolveAlert.bind(null, a.id)} submitLabel="Resolve" submitClassName={smallGhostCls} />}
                  </div>
                  {handler && anomalyOpen && <p className="mt-3 text-xs text-muted">It can&apos;t be resolved by hand while the problem is still showing in the readings. It resolves itself when the problem clears or the maintenance is confirmed. If it is a false alarm, <Link className="text-brand hover:underline" href={`/condition/anomalies/${an!.id}`}>mark the problem as one</Link>.</p>}
                </>
              )}
            </div>
          </div>
        </Card>

        {an && (
          <Card title="The Readings" icon={Gauge}>
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {Object.entries(an.observed).map(([k, v]) => {
                const now = live.find((p) => p.parameterKey === k);
                const limit = an.limitsUsed[k];
                return (
                  <li key={k} className="rounded-xl border border-line p-4">
                    <p className="text-xs text-muted">{cap(paramWords(k))}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{fmtValue(v.value)} <span className="text-sm font-normal text-muted">{unitWords(v.unit ?? '')}</span></p>
                    <p className="text-xs text-muted">when the problem was found</p>
                    {limit && <p className="mt-2 text-sm text-soft">Compared with {limit.kind === 'BASELINE' ? 'its normal reading' : `the approved ${limit.level ? levelWords(limit.level) : 'limit'}`}: <b>{fmtValue(limit.value)} {unitWords(limit.unit ?? '')}</b></p>}
                    <p className="mt-2 border-t border-line pt-2 text-sm">
                      {now?.latest ? <>Now: <b>{fmtValue(now.latest.value)} {unitWords(now.unit)}</b> <span className="text-xs text-muted">(<TimeAgo at={now.latest.measuredAt} />{now.stale ? ', old reading' : ''})</span></>
                        : an.latestObserved?.[k] ? <>Last seen: <b>{fmtValue(an.latestObserved[k]!.value)} {unitWords(an.latestObserved[k]!.unit ?? '')}</b></> : <span className="text-muted">No reading now</span>}
                    </p>
                  </li>
                );
              })}
            </ul>
            {Object.entries(an.limitsUsed).filter(([k]) => !an.observed[k]).length > 0 && (
              <p className="mt-3 text-xs text-muted">Also compared with: {Object.entries(an.limitsUsed).filter(([k]) => !an.observed[k]).map(([k, l]) => `${keyLabel(k)} ${fmtValue(l.value)} ${unitWords(l.unit ?? '')}`).join(' · ')}</p>
            )}
          </Card>
        )}

        <div className="grid gap-6 xl:grid-cols-2">
          <Card title="Who Is Affected" icon={MapPin} action={unresolved && <ActionForm action={assessAlertContext.bind(null, a.id)} submitLabel="Check again" submitClassName={smallGhostCls} />}>
            {!a.contextPriority ? <p className="text-sm text-muted">Not checked yet. This looks at the areas the equipment serves and whether they are in use, to judge how urgent the alert is here. The alert itself is never made to look less serious.</p> : (
              <div className="text-sm">
                <p><b>{priorityWords(a.contextPriority)} priority</b> here{a.operationalImpact ? `, ${nice(a.operationalImpact)} impact` : ''}. <span className="text-xs text-muted">Checked <TimeAgo at={a.contextEvaluatedAt ?? null} />{!a.context?.policyApplied && ' · no priority rules approved yet'}</span></p>
                {a.context && a.context.areas.length > 0 && <ul className="mt-2 flex flex-wrap gap-1.5">{a.context.areas.map((x) => <li key={x.areaId}><Link href={`/areas/${x.areaId}`}><Chip tone="brand">{x.code}{x.occupancy ? `: ${occupancyWords(x.occupancy).toLowerCase()}` : ''}</Chip></Link></li>)}</ul>}
                {a.context && a.context.reasons.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-muted">{a.context.reasons.map((x) => <li key={x}>• {x}</li>)}</ul>}
              </div>
            )}
            <Link href={`/assets/${a.assetId}/context`} className="mt-3 inline-block text-xs text-brand hover:underline">Where this equipment is used</Link>
          </Card>

          <Card title="Work on It" icon={ClipboardCheck}>
            {!recs.ok ? <ApiError result={recs} what="suggested work" /> : related.length === 0 ? <Empty>No work suggested for this problem yet.</Empty> : (
              <ul className="space-y-3 text-sm">
                {related.map((rec) => (
                  <li key={rec.id}>
                    <div className="flex flex-wrap items-center gap-2"><Link className="font-medium text-brand hover:underline" href={`/recommendations/${rec.id}`}>{rec.title}</Link><Badge status={rec.status} label={recStatusWords(rec.status)} /><Chip>{priorityWords(rec.priority)} priority</Chip></div>
                    {relatedRecords.filter((x) => x.recommendationId === rec.id).map((x) => (
                      <p key={x.id} className="mt-1 text-xs text-soft">
                        Job <Link className="text-brand hover:underline" href={`/records/${x.id}`}>{x.recordNumber}</Link>: {nice(x.assuranceStatus)}
                        {(x.workOrderLinks ?? []).map((w) => <span key={w.fsmJobId}> · work order {w.fsmJobNumber ?? ''} {w.fsmStatus ? nice(w.fsmStatus) : ''}</span>)}
                        {(x.workOrderLinks ?? []).length === 0 && ' · no work order yet'}
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {(a.repeatOf || a.correlations.length > 0) && (
          <Card title="Related Alerts" icon={Link2}>
            {a.repeatOf && <p className="mb-2 text-sm">This happened before: <Link className="text-brand hover:underline" href={`/alerts/${a.repeatOf.id}`}>an earlier alert</Link> was resolved <TimeAgo at={a.repeatOf.resolvedAt} />, so nobody was told again.</p>}
            <ul className="space-y-1.5 text-sm">
              {a.correlations.map((c) => (
                <li key={c.alertId} className="flex flex-wrap items-center gap-2">
                  <Badge status={c.alert.severity} label={SEVERITY[c.alert.severity] ?? c.alert.severity} /><Link className="hover:underline" href={`/alerts/${c.alertId}`}>{c.alert.title}</Link>
                  {c.reason === 'INSTRUMENTATION_ON_SHARED_PARAMETER' ? <Chip tone="bad">a sensor problem may affect this reading</Chip> : <Chip>{nice(c.reason)}</Chip>}
                </li>
              ))}
            </ul>
          </Card>
        )}

        <div className="grid gap-6 xl:grid-cols-2">
          <Card title="Who Gets Told" icon={BellRing} action={<Link href="/alerts/policy" className="text-xs text-brand hover:underline">Change who gets told</Link>}>
            {!pol.configured && <p className="mb-2 text-sm text-warn">Nothing is set for {(SEVERITY[a.severity] ?? a.severity).toLowerCase()} alerts, so supervisors, engineers and managers are told once and nothing repeats.</p>}
            <ul className="space-y-1.5 text-sm">
              <li><span className="text-muted">First: </span>{pol.notifyRoles.map((x) => roleWords(x)).join(', ') || 'nobody'}</li>
              <li><span className="text-muted">Reminders: </span>{mins(pol.reminderIntervalSeconds) ? `every ${mins(pol.reminderIntervalSeconds)} until someone marks it as seen` : 'none'}{a.nextReminderAt && <span className="text-xs text-muted"> · next <TimeAgo at={a.nextReminderAt} /></span>}</li>
              {pol.escalation?.map((s, i) => <li key={i}><span className="text-muted">If nobody responds in {mins(s.afterSeconds)}: </span>tell {s.notifyRoles.map((x) => roleWords(x).toLowerCase()).join(', ')}</li>)}
              {a.nextEscalationAt && <li className="text-xs text-muted">Next escalation <TimeAgo at={a.nextEscalationAt} /></li>}
            </ul>
            {a.notifications.length > 0 && (
              <>
                <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Sent so far</p>
                <ul className="mt-1 divide-y divide-line text-sm">
                  {a.notifications.map((n) => (
                    <li key={n.id} className="py-2">
                      <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{NOTE_KIND[n.kind] ?? cap(nice(n.kind))}</span><span className="text-xs text-muted">to {[...n.recipientRoles.map((x) => roleWords(x).toLowerCase()), ...n.recipientUserIds.map(who)].join(', ')} · <TimeAgo at={n.createdAt} />{n.status !== 'SENT' && ` · ${nice(n.status)}`}</span></p>
                      {n.reason && <p className="text-xs text-muted">{n.reason}</p>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>

          <Card title="History" icon={History}>
            {a.events.length === 0 ? <Empty>No history recorded.</Empty> : (
              <ol className="ml-1 border-l border-line">
                {a.events.map((e) => {
                  const p = (e.payload ?? {}) as Record<string, unknown>;
                  const note = [p.text, p.reason, p.comment, p.note].find((x) => typeof x === 'string') as string | undefined;
                  return (
                    <TimelineItem key={e.seq} tone={e.eventType.includes('ESCALAT') ? 'bad' : e.eventType.includes('RESOLV') || e.eventType === 'CLOSED' ? 'ok' : 'muted'}>
                      <p className="text-sm font-medium">{EVENT[e.eventType] ?? cap(nice(e.eventType))}</p>
                      <p className="text-xs text-muted">{who(e.actorId)} · <TimeAgo at={e.occurredAt} /></p>
                      {note && <p className="mt-0.5 text-sm text-soft">{note}</p>}
                    </TimelineItem>
                  );
                })}
              </ol>
            )}
            <p className="mt-3 text-xs text-muted">{a.historyIntegrity.valid ? 'History is complete and untouched.' : `Warning: the history may have been tampered with (entry ${a.historyIntegrity.brokenAt}).`}</p>
            {a.events.length > 0 && <TechnicalDetails value={a.events} />}
          </Card>
        </div>
      </div>
    </>
  );
}

const keyLabel = (k: string) => cap(paramWords(k));
