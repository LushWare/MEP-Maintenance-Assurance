import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { KindChip, StageBadge } from '@/components/alert-ui';
import { ApiError, Badge, Card, Chip, Empty, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AlertDetail, AlertResponder, Recommendation, RecordRow } from '@/lib/types';
import { acknowledgeAlert, assessAlertContext, assignAlert, closeAlert, commentAlert, escalateAlert, resolveAlert, takeAlert } from '../actions';

export const metadata = { title: 'Alert' };

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const fmtValue = (v: unknown) => (typeof v === 'number' ? (Math.round(v * 1000) / 1000).toString() : String(v));
const ASSIGNABLE = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'];
const NOTIFY = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER'];
const minutes = (s?: number | null) => (s ? `${Math.round(s / 60)} min` : 'none');
interface Latest { parameters: { parameterKey: string | null; unit: string; latest: { measuredAt: string; value: unknown; quality: string } | null; stale: boolean }[] }

export default async function AlertPage(props: PageProps<'/alerts/[id]'>) {
  const session = await requireSession();
  const { id } = await props.params;
  const r = await api<AlertDetail>(`/api/monitoring/v1/alerts/${id}`);
  if (!r.ok && r.status === 404) notFound();
  if (!r.ok) return <ApiError result={r} what="alert" />;
  const a = r.data;
  const an = a.anomaly;
  const [responders, latest, recs, records] = await Promise.all([
    api<AlertResponder[]>('/api/monitoring/v1/alert-responders'),
    api<Latest>(`/api/telemetry/v1/assets/${a.assetId}/latest`),
    api<Recommendation[]>(`/api/assurance/v1/recommendations?assetId=${a.assetId}&status=ALL`),
    api<RecordRow[]>(`/api/assurance/v1/records?assetId=${a.assetId}`),
  ]);
  const related = recs.ok && an ? recs.data.filter((x) => x.anomalyId === an.id) : [];
  const relatedRecords = records.ok ? records.data.filter((x) => x.recommendationId && related.some((rec) => rec.id === x.recommendationId)) : [];
  const live = latest.ok && an ? latest.data.parameters.filter((p) => p.parameterKey && an.parameterKeys.includes(p.parameterKey)) : [];

  const handler = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER');
  const actor = handler || hasRole(session, 'TECHNICIAN');
  const unresolved = a.status === 'OPEN' || a.status === 'ACKNOWLEDGED';
  const anomalyOpen = an ? an.status === 'ACTIVE' || an.status === 'ACKNOWLEDGED' : false;
  const people = new Map(responders.ok ? responders.data.map((p) => [p.userId, p.email ?? p.userId]) : []);
  const who = (u: string | null) => (!u ? '—' : u === session.userId ? 'you' : people.get(u) ?? u);

  return (
    <>
      <PageHeader
        title={a.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge status={a.severity} />{a.contextPriority && <Chip tone={a.contextPriority === 'EMERGENCY' || a.contextPriority === 'CRITICAL' ? 'bad' : a.contextPriority === 'HIGH' ? 'warn' : 'neutral'}>context priority {a.contextPriority.toLowerCase()}</Chip>}<StageBadge stage={a.stage} /><Badge status={a.status} /><KindChip kind={a.kind} />{a.escalationLevel > 0 && <Chip tone="bad">escalation level {a.escalationLevel}</Chip>}<span className="text-xs text-muted">raised {fmtDate(a.createdAt)}</span></span>}
        action={<Link href="/alerts" className="text-sm text-brand hover:underline">All alerts</Link>}
      />
      {a.resolutionMeaning && <p className="mb-4 rounded-lg border border-line bg-inset p-3 text-sm"><Badge status={a.resolution === 'RESOLVED_BY_MAINTENANCE' ? 'VERIFIED' : 'COMPLETED'} label={nice(a.resolution ?? '')} /> {a.resolutionMeaning}</p>}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Operating Context" className="xl:col-span-2" action={unresolved && <ActionForm action={assessAlertContext.bind(null, a.id)} submitLabel="Assess now" submitClassName={smallGhostCls} />}>
          {!a.contextPriority ? <p className="text-sm text-muted">Not assessed yet: the alert keeps its technical severity. Assessment uses the areas the equipment affects, whether they are in use, and the approved context priority policy.</p> : (
            <div className="text-sm">
              <p>Contextual priority <b>{a.contextPriority}</b> · operational impact {nice(a.operationalImpact ?? 'UNKNOWN')} · technical severity {a.severity} (unchanged){a.context?.policyApplied ? ` · policy v${a.context.policyVersion}` : ' · no approved policy'} <span className="text-xs text-muted">assessed {fmtDate(a.contextEvaluatedAt ?? null)}</span></p>
              {a.context && a.context.areas.length > 0 && <p className="mt-1 text-xs text-soft">Areas: {a.context.areas.map((x) => `${x.code} (${x.relation.toLowerCase()}${x.occupancy ? `, ${x.occupancy.toLowerCase()}` : ''})`).join(', ')}</p>}
              {a.context && <ul className="mt-2 list-disc pl-5 text-xs text-muted">{a.context.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
              <Link href={`/assets/${a.assetId}/context`} className="mt-2 inline-block text-xs text-brand hover:underline">Equipment context</Link>
            </div>
          )}
        </Card>
        <Card title="What Needs Attention">
          <p className="text-sm">{a.message}</p>
          {an ? (
            <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Anomaly</dt><dd><Link className="text-brand hover:underline" href={`/condition/anomalies/${an.id}`}>open the anomaly</Link> <Badge status={an.status} />{an.occurrence > 1 && <> <Chip tone="warn">occurrence {an.occurrence}</Chip></>}</dd>
              <dt className="text-muted">Classified</dt><dd>{nice(an.category)} · {nice(an.detectionMethod)}</dd>
              {an.rule && <><dt className="text-muted">Rule</dt><dd>{an.rule.name} <span className="text-xs text-muted">({an.rule.ruleKey})</span></dd></>}
              <dt className="text-muted">Confidence</dt><dd>{an.confidence ? <Chip tone={an.confidence === 'HIGH' ? 'ok' : an.confidence === 'MEDIUM' ? 'warn' : 'bad'}>{an.confidence.toLowerCase()}</Chip> : '—'}{an.confidenceFactors?.map((f) => <span key={f.factor} className="block text-xs text-soft">{f.factor}</span>)}</dd>
              <dt className="text-muted">Condition since</dt><dd>{fmtDate(an.conditionSince)}</dd>
              <dt className="text-muted">At detection</dt><dd>{an.operatingMode ?? '—'} · state {an.operatingState?.toLowerCase() ?? '—'}</dd>
              <dt className="text-muted">Now</dt><dd>{a.condition ? `${a.condition.operatingMode} · state ${a.condition.operatingState.toLowerCase()} (evaluated ${fmtDate(a.condition.evaluatedAt)})` : '—'}</dd>
              {an.reviewOutcome && <><dt className="text-muted">Review</dt><dd><Badge status={an.reviewOutcome} label={nice(an.reviewOutcome)} /></dd></>}
              {an.interpretation && <><dt className="text-muted">Interpretation</dt><dd>{an.interpretation}</dd></>}
              {an.recommendedAction && <><dt className="text-muted">Recommended action</dt><dd>{an.recommendedAction}</dd></>}
            </dl>
          ) : <Empty>This alert has no anomaly (raised before Phase 4).</Empty>}
          <p className="mt-3 text-xs text-muted">Equipment: <Link className="text-brand hover:underline" href={`/assets/${a.assetId}`}>open the asset</Link></p>
        </Card>

        <Card title="Supporting Telemetry">
          {!an ? <Empty>No evidence recorded.</Empty> : (
            <>
              <Table head={['Value', 'At detection', 'Latest seen', 'Newest reading']}>
                {Object.entries(an.observed).map(([k, v]) => (
                  <tr key={k}><Td>{k}</Td><Td>{fmtValue(v.value)} {v.unit ?? ''}</Td><Td>{an.latestObserved?.[k] ? `${fmtValue(an.latestObserved[k]!.value)} ${an.latestObserved[k]!.unit ?? ''}` : '—'}</Td><Td className="text-xs">{fmtDate(an.latestObserved?.[k]?.newestAt ?? v.newestAt)}</Td></tr>
                ))}
              </Table>
              {Object.keys(an.limitsUsed).length > 0 && (
                <div className="mt-3"><Table head={['Compared with', 'Value', 'Source']}>
                  {Object.entries(an.limitsUsed).map(([k, l]) => <tr key={k}><Td>{k}</Td><Td>{fmtValue(l.value)} {l.unit ?? ''}</Td><Td className="text-xs">{l.kind === 'BASELINE' ? `approved baseline v${l.version ?? '?'}` : `approved limit set v${l.version ?? '?'}`}</Td></tr>)}
                </Table></div>
              )}
              <h3 className="mt-4 text-xs font-semibold uppercase text-muted">Live Data Now</h3>
              {!latest.ok ? <ApiError result={latest} what="telemetry" /> : live.length === 0 ? <Empty>No live reading for these parameters.</Empty> : (
                <ul className="text-sm">{live.map((p) => <li key={p.parameterKey}>{p.parameterKey}: {p.latest ? `${fmtValue(p.latest.value)} ${p.unit}` : 'no data'} {p.latest && <Badge status={p.latest.quality} />}{p.stale && <> <Badge status="STALE" label="stale" /></>} <span className="text-xs text-muted">{fmtDate(p.latest?.measuredAt)}</span></li>)}</ul>
              )}
            </>
          )}
        </Card>

        <Card title="Maintenance and Work Orders">
          {!recs.ok ? <ApiError result={recs} what="recommendations" /> : related.length === 0 ? <Empty>No maintenance recommendation for this anomaly.</Empty> : (
            <ul className="space-y-2 text-sm">
              {related.map((rec) => (
                <li key={rec.id}>
                  <div className="flex flex-wrap items-center gap-2"><Link className="text-brand hover:underline" href={`/recommendations/${rec.id}`}>{rec.title}</Link><Badge status={rec.status} /><Chip>{nice(rec.priority)}</Chip></div>
                  {relatedRecords.filter((x) => x.recommendationId === rec.id).map((x) => (
                    <p key={x.id} className="mt-1 text-xs text-soft">
                      Record <Link className="text-brand hover:underline" href={`/records/${x.id}`}>{x.recordNumber}</Link> · {nice(x.assuranceStatus)}
                      {(x.workOrderLinks ?? []).map((w) => <span key={w.fsmJobId}> · work order {w.fsmJobNumber ?? w.fsmJobId} ({w.fsmStatus ?? 'status not synced'})</span>)}
                      {(x.workOrderLinks ?? []).length === 0 && ' · no FSM work order yet'}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Related Alerts">
          {a.repeatOf && <p className="mb-2 text-sm">Repeats <Link className="text-brand hover:underline" href={`/alerts/${a.repeatOf.id}`}>an earlier alert</Link> resolved {fmtDate(a.repeatOf.resolvedAt)}; its notification was suppressed.</p>}
          {a.correlations.length === 0 ? <Empty>No other unresolved alert on this equipment.</Empty> : (
            <ul className="space-y-1 text-sm">
              {a.correlations.map((c) => (
                <li key={c.alertId} className="flex flex-wrap items-center gap-2">
                  <Chip tone={c.reason === 'INSTRUMENTATION_ON_SHARED_PARAMETER' ? 'bad' : 'neutral'}>{c.reason === 'INSTRUMENTATION_ON_SHARED_PARAMETER' ? 'measurement in doubt' : nice(c.reason)}</Chip>
                  <Badge status={c.alert.severity} /><Link className="hover:underline" href={`/alerts/${c.alertId}`}>{c.alert.title}</Link><KindChip kind={c.alert.kind} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Act on It" className="xl:col-span-2">
          {!actor ? <Empty>Your role can view alerts but not act on them.</Empty> : !unresolved ? (
            a.status === 'RESOLVED' && handler ? (
              <ActionForm action={closeAlert.bind(null, a.id)} submitLabel="Close alert" className="flex flex-wrap items-end gap-2">
                <input name="note" required minLength={10} placeholder="What was concluded (10 characters or more)" className={`${inputCls} min-w-72 flex-1`} />
              </ActionForm>
            ) : <p className="text-sm text-muted">{a.status === 'CLOSED' ? `Closed by ${who(a.closedBy)} ${fmtDate(a.closedAt)}: ${a.closureNote}` : 'Resolved. A supervisor, engineer or manager can close it.'}</p>
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              {a.status === 'OPEN' && (
                <ActionForm action={acknowledgeAlert.bind(null, a.id)} submitLabel="Acknowledge" className="flex flex-wrap items-end gap-2">
                  <input name="comment" placeholder="Comment (optional)" className={`${inputCls} min-w-56 flex-1`} />
                </ActionForm>
              )}
              <div className="space-y-2">
                <p className="text-sm">Assigned to: <strong>{a.assignedTo ? who(a.assignedTo) : a.assignedRole ? `${nice(a.assignedRole)} queue` : 'nobody'}</strong>{a.assignedAt && <span className="text-xs text-muted"> since {fmtDate(a.assignedAt)}</span>}</p>
                {a.assignedTo !== session.userId && hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') && (
                  <ActionForm action={takeAlert.bind(null, a.id, session.userId)} submitLabel="Take it" submitClassName={smallGhostCls} />
                )}
                {handler && (
                  <ActionForm action={assignAlert.bind(null, a.id)} submitLabel="Assign" submitClassName={ghostButtonCls} className="flex flex-wrap items-end gap-2">
                    <select name="target" className={inputCls} defaultValue="">
                      <option value="" disabled>Choose…</option>
                      <optgroup label="People">{responders.ok && responders.data.map((p) => <option key={p.userId} value={`user:${p.userId}`}>{p.email ?? p.userId} ({p.roles.filter((r) => ASSIGNABLE.includes(r)).map(nice).join(', ')})</option>)}</optgroup>
                      <optgroup label="Role queues">{ASSIGNABLE.map((r) => <option key={r} value={`role:${r}`}>{nice(r)} queue</option>)}</optgroup>
                    </select>
                    <input name="note" placeholder="Note (optional)" className={`${inputCls} min-w-40 flex-1`} />
                  </ActionForm>
                )}
                {handler && responders.ok && responders.data.length === 0 && <p className="text-xs text-muted">People appear here once they have opened the alert centre.</p>}
              </div>
              <ActionForm action={escalateAlert.bind(null, a.id)} submitLabel="Escalate" submitClassName={ghostButtonCls} className="space-y-2">
                <div className="flex flex-wrap gap-3 text-sm">{NOTIFY.map((r) => <label key={r} className="flex items-center gap-1"><input type="checkbox" name="notifyRoles" value={r} defaultChecked={r === 'FACILITY_MANAGER'} />{nice(r)}</label>)}</div>
                <input name="reason" required minLength={10} placeholder="Why it needs escalating (10 characters or more)" className={`${inputCls} w-full`} />
              </ActionForm>
              <ActionForm action={commentAlert.bind(null, a.id)} submitLabel="Add comment" submitClassName={ghostButtonCls} className="flex flex-wrap items-end gap-2">
                <input name="text" required placeholder="Comment" className={`${inputCls} min-w-56 flex-1`} />
              </ActionForm>
              {handler && (
                <div className="text-sm lg:col-span-2">
                  {anomalyOpen ? (
                    <p className="text-muted">The condition is still detected, so the alert stays unresolved. If the anomaly is wrong, <Link className="text-brand hover:underline" href={`/condition/anomalies/${an!.id}`}>review it as a false positive</Link>; otherwise the alert resolves when the condition clears or maintenance is verified.</p>
                  ) : (
                    <ActionForm action={resolveAlert.bind(null, a.id)} submitLabel="Resolve" submitClassName={ghostButtonCls} />
                  )}
                </div>
              )}
            </div>
          )}
        </Card>

        <Card title={`Notification Policy${a.effectivePolicy.version ? ` (Version ${a.effectivePolicy.version})` : ''}`}>
          {!a.effectivePolicy.configured && <p className="mb-2 text-sm text-warn">No policy is set for {a.severity.toLowerCase()} alerts: supervisors, engineers and managers were told once; nothing repeats or escalates by itself.</p>}
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Told first</dt><dd>{a.effectivePolicy.notifyRoles.map(nice).join(', ')}</dd>
            <dt className="text-muted">Reminder every</dt><dd>{minutes(a.effectivePolicy.reminderIntervalSeconds)}{a.nextReminderAt && <span className="text-xs text-muted"> · next {fmtDate(a.nextReminderAt)}</span>}</dd>
            <dt className="text-muted">Repeat window</dt><dd>{minutes(a.effectivePolicy.suppressRepeatWithinSeconds)}</dd>
            <dt className="text-muted">Escalation</dt><dd>{a.effectivePolicy.escalation?.length ? a.effectivePolicy.escalation.map((s, i) => <span key={i} className="block">after {minutes(s.afterSeconds)} unacknowledged: {s.notifyRoles.map(nice).join(', ')}</span>) : 'none'}{a.nextEscalationAt && <span className="text-xs text-muted"> · next {fmtDate(a.nextEscalationAt)}</span>}</dd>
          </dl>
          <Link href="/alerts/policy" className="mt-2 inline-block text-xs text-brand hover:underline">Policy</Link>
        </Card>

        <Card title="Notifications">
          {a.notifications.length === 0 ? <Empty>None recorded.</Empty> : (
            <ul className="space-y-2 text-sm">
              {a.notifications.map((n) => (
                <li key={n.id}>
                  <div className="flex flex-wrap items-center gap-2"><Chip>{nice(n.kind)}</Chip><Badge status={n.status === 'SENT' ? 'COMPLETED' : 'UNKNOWN'} label={nice(n.status)} /><span className="text-xs text-muted">{fmtDate(n.createdAt)} · to {[...n.recipientRoles.map(nice), ...n.recipientUserIds.map(who)].join(', ')}</span></div>
                  <p className="text-soft">{n.message}</p>
                  {n.reason && <p className="text-xs text-muted">{n.reason}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={<>History {a.historyIntegrity.valid ? <Badge status="VERIFIED" label="chain intact" /> : <Badge status="FAIL" label={`chain broken at ${a.historyIntegrity.brokenAt}`} />}</>} className="xl:col-span-2">
          {a.events.length === 0 ? <Empty>No history (raised before Phase 4).</Empty> : (
            <ol className="space-y-2 text-sm">
              {a.events.map((e) => {
                const p = (e.payload ?? {}) as Record<string, unknown>;
                return (
                  <li key={e.seq} className="border-l-2 border-line pl-3">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{nice(e.eventType)}</span>{e.toStatus && <Badge status={e.toStatus} />}<span className="text-xs text-muted">{fmtDate(e.occurredAt)} · {e.actorId.startsWith('system:') ? e.actorId : who(e.actorId)}</span></div>
                    {typeof p.text === 'string' && <p className="text-soft">{p.text}</p>}
                    {typeof p.reason === 'string' && <p className="text-soft">{p.reason}</p>}
                    {typeof p.comment === 'string' && <p className="text-soft">{p.comment}</p>}
                    <details className="text-xs text-muted"><summary className="cursor-pointer">details</summary><pre className="mt-1 overflow-x-auto rounded bg-inset p-2">{JSON.stringify(e.payload, null, 2)}</pre></details>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}
