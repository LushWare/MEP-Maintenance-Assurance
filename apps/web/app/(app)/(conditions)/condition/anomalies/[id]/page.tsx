import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Chip, Empty, Field, fmtDate, ghostButtonCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { inputCls } from '@/components/styles';
import { api } from '@/lib/api';
import { RecommendationModal } from '@/components/recommendation-modal';
import { hasRole, requireSession } from '@/lib/session';
import { anomalyTitle, isInstrumentation, type Anomaly, type AssuranceLifecycle, type MonitoringLifecycle, type Recommendation, type WorkOrderList } from '@/lib/types';
import { LifecycleTimeline, PostMaintenanceCard } from '@/components/lifecycle-ui';
import { FsmStatus, jobLabel } from '@/components/work-order-ui';
import { OutcomeChip, PathChip, PriorityChip } from '@/components/recommendation-ui';
import { acknowledge, review } from '../../actions';

export const metadata = { title: 'Anomaly' };

type Observed = Record<string, { value: unknown; parameterKey: string; sampleCount: number; newestAt: string }>;
type LimitsUsed = Record<string, { value: number; unit: string | null; limitSetId?: string; baselineId?: string; version: number; kind?: 'BASELINE'; sampleCount?: number }>;
interface Detail extends Anomaly {
  interpretation: string | null; classificationBasis: string | null; observed: unknown; latestObserved: unknown; limitsUsed: LimitsUsed;
  clearedAt: string | null; clearedBy: string | null; ruleVersionId: string | null;
  rule: { ruleKey: string; name: string; ruleType: string } | null;
  ruleVersion: { id: string; version: string; status: string; documentSha256: string; approvalId: string | null; effectiveFrom: string | null } | null;
  alerts: { id: string; status: string; severity: string; title: string; createdAt: string; resolvedAt: string | null; acknowledgements: { userId: string; comment: string | null; acknowledgedAt: string }[] }[];
  events: { seq: number; eventType: string; fromStatus: string | null; toStatus: string | null; actorId: string; payload: Record<string, unknown> | null; occurredAt: string }[];
  historyIntegrity: { valid: boolean; brokenAt: number | null };
  occurrences: { id: string; occurrence: number; status: string; severity: string; raisedAt: string; clearedAt: string | null; clearedBy: string | null; reviewOutcome: string | null }[];
}

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const num = (v: unknown) => (typeof v === 'number' ? +v.toFixed(4) : String(v));

function ObservedTable({ observed }: { observed: unknown }) {
  const o = (observed ?? {}) as Observed;
  const rows = Object.entries(o).filter(([, v]) => v && typeof v === 'object' && 'parameterKey' in v);
  if (!rows.length) return <pre className="overflow-x-auto rounded bg-inset p-2 text-xs">{JSON.stringify(observed, null, 2)}</pre>;
  return (
    <Table head={['Input', 'Parameter', 'Value', 'Samples', 'Newest sample']}>
      {rows.map(([k, v]) => <tr key={k}><Td className="font-mono text-xs">{k}</Td><Td className="text-xs">{v.parameterKey}</Td><Td>{num(v.value)}</Td><Td>{v.sampleCount}</Td><Td className="text-xs">{fmtDate(v.newestAt)}</Td></tr>)}
    </Table>
  );
}

export default async function AnomalyPage(props: PageProps<'/condition/anomalies/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<Detail>(`/api/monitoring/v1/anomalies/${id}`);
  if (!r.ok) return <><PageHeader title="Anomaly" /><ApiError result={r} what="anomaly" /></>;
  const a = r.data;
  const [recs, wos, life, assuranceLife] = await Promise.all([
    api<Recommendation[]>(`/api/assurance/v1/recommendations?anomalyId=${encodeURIComponent(a.id)}&status=ALL`),
    api<WorkOrderList>(`/api/assurance/v1/work-orders?anomalyId=${encodeURIComponent(a.id)}`),
    api<MonitoringLifecycle>(`/api/monitoring/v1/anomalies/${encodeURIComponent(a.id)}/lifecycle`),
    api<AssuranceLifecycle>(`/api/assurance/v1/lifecycle?anomalyId=${encodeURIComponent(a.id)}`),
  ]);
  const liveWork = wos.ok ? wos.data.workOrders.filter((l) => !l.closedAt) : [];
  const instrumentation = isInstrumentation(a);
  const limits = Object.entries(a.limitsUsed ?? {});
  return (
    <>
      <PageHeader
        title={anomalyTitle(a)}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge status={a.severity} /><Badge status={a.status} /><Chip tone={instrumentation ? 'info' : 'accent'}>{nice(a.category)}</Chip><Chip>{nice(a.detectionMethod)}</Chip>{a.confidence && <Chip tone={a.confidence === 'HIGH' ? 'ok' : a.confidence === 'MEDIUM' ? 'warn' : 'bad'}>{a.confidence.toLowerCase()} confidence</Chip>}{a.occurrence > 1 && <Chip tone="warn">occurrence {a.occurrence}</Chip>}{a.reviewOutcome && <Badge status={a.reviewOutcome} label={`reviewed: ${nice(a.reviewOutcome)}`} />}{liveWork.some((l) => l.phase === 'UNDER_MAINTENANCE') && <Chip tone="brand">under maintenance</Chip>}<Link className="text-brand hover:underline" href={`/assets/${a.assetId}`}>asset</Link></span>}
        action={a.status === 'ACTIVE' && hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER') ? (
          <ActionForm action={acknowledge.bind(null, a.id)} submitLabel="Acknowledge" submitClassName={ghostButtonCls} className="flex gap-2">
            <input name="comment" placeholder="Comment (optional)" className="min-w-0 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-sm text-ink placeholder:text-subtle focus:border-brand focus:outline-none" />
          </ActionForm>
        ) : undefined}
      />
      {instrumentation && (
        <div role="note" className="mb-6 rounded-lg border border-info/30 bg-info/5 p-3 text-sm">
          This is a <strong>sensor or communication condition</strong>, not an equipment condition. The equipment&apos;s condition for {a.parameterKeys.join(', ')} is unknown while it lasts. No equipment maintenance is proposed from it.
        </div>
      )}
      <div className="mb-6">
        <Card title="Maintenance Lifecycle">
          {!life.ok ? <ApiError result={life} what="lifecycle" /> : <>
            {!assuranceLife.ok && <p className="mb-2 text-xs text-warn">Recommendation, work-order and inspection stages are unavailable right now ({assuranceLife.message}).</p>}
            <LifecycleTimeline monitoring={life.data} assurance={assuranceLife.ok ? assuranceLife.data : null} />
          </>}
        </Card>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="What Was Detected">
          <p className="text-sm">{a.explanation}</p>
          <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Condition since</dt><dd>{fmtDate(a.conditionSince)}</dd>
            <dt className="text-muted">Raised</dt><dd>{fmtDate(a.raisedAt)}</dd>
            <dt className="text-muted">Last detected</dt><dd>{fmtDate(a.lastDetectedAt)} ({a.detectionCount} evaluation{a.detectionCount === 1 ? '' : 's'})</dd>
            <dt className="text-muted">Last evaluated</dt><dd>{fmtDate(a.lastEvaluatedAt)}{a.dataUnknownSince && <> · <Badge status="UNKNOWN" label={`no usable data since ${fmtDate(a.dataUnknownSince)}`} /></>}</dd>
            <dt className="text-muted">Operating state</dt><dd>{a.operatingState ? nice(a.operatingState) : '—'} {a.operatingMode && <span className="text-xs text-muted">(mode {a.operatingMode})</span>}</dd>
            <dt className="text-muted">Parameters</dt><dd className="font-mono text-xs">{a.parameterKeys.join(', ') || '—'}</dd>
            {a.clearedAt && <><dt className="text-muted">Cleared</dt><dd>{fmtDate(a.clearedAt)} by {a.clearedBy}</dd></>}
          </dl>
        </Card>
        <Card title="Why It Was Detected">
          {a.rule && a.ruleVersion ? (
            <p className="text-sm">Rule <span className="font-mono text-xs">{a.rule.ruleKey}</span> v{a.ruleVersion.version} <Badge status={a.ruleVersion.status} /> ({nice(a.rule.ruleType)}), approved {fmtDate(a.ruleVersion.effectiveFrom)}. Document SHA-256 <span className="font-mono text-xs">{a.ruleVersion.documentSha256.slice(0, 16)}…</span></p>
          ) : <p className="text-sm">Sensor-health assessment: the data point&apos;s own configuration (stale-after time, sensor range) and the gateway&apos;s status. No engineering threshold is involved.</p>}
          <p className="mt-2 text-xs text-muted">Classification: {a.classificationBasis ?? '—'}</p>
          <h3 className="mt-4 text-sm font-medium">Approved Limits and Baselines Used</h3>
          {limits.length === 0 ? <p className="text-sm text-muted">{instrumentation ? 'None.' : 'None recorded.'}</p> : (
            <Table head={['Value used', 'Value', 'Source']}>
              {limits.map(([k, v]) => <tr key={k}><Td className="font-mono text-xs">{k.replace(/^baseline:/, '')}</Td><Td>{num(v.value)} {v.unit ?? ''}</Td><Td>{v.kind === 'BASELINE' ? <>baseline v{v.version} ({v.sampleCount} samples)</> : <>limit set v{v.version}</>}</Td></tr>)}
            </Table>
          )}
        </Card>
        <Card title="Evidence at Detection">
          <ObservedTable observed={a.observed} />
          <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">Latest values</summary><div className="mt-2"><ObservedTable observed={a.latestObserved} /></div></details>
        </Card>
        <Card title="Engineering Significance and Next Action">
          <p className="text-sm">{a.interpretation ?? '—'}</p>
          <h3 className="mt-3 text-sm font-medium">Recommended Next Action</h3>
          <p className="text-sm">{a.recommendedAction ?? '—'}</p>
          <p className="mt-2 text-xs text-muted">Stated by the approved rule; possible causes are hypotheses until an inspection confirms them.</p>
        </Card>
        <Card title="Confidence and Review">
          {a.confidence ? (
            <>
              <p className="text-sm">Confidence <strong>{a.confidence.toLowerCase()}</strong>, from the evidence of the newest detection:</p>
              <ul className="ml-4 mt-1 list-disc text-sm">{(a.confidenceFactors ?? []).map((f) => <li key={f.factor}>{f.factor}</li>)}</ul>
              <p className="mt-1 text-xs text-muted">Not a probability: each factor is a fact about the data, the method or the operating state.</p>
            </>
          ) : <p className="text-sm text-muted">{instrumentation ? 'Not assessed for sensor or communication conditions.' : 'Not assessed (raised before Milestone 2).'}</p>}
          {a.reviewOutcome && (
            <p className="mt-3 text-sm">Reviewed <Badge status={a.reviewOutcome} /> {fmtDate(a.reviewedAt)}{a.reviewNotes ? `: ${a.reviewNotes}` : ''}</p>
          )}
          {a.status !== 'DISMISSED' && hasRole(session, 'HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR') && (
            <ActionForm action={review.bind(null, a.id)} submitLabel="Record review" submitClassName={ghostButtonCls} className="mt-4 space-y-2">
              <Field label="Outcome" hint="A false positive on an open anomaly dismisses it; notes are required except for confirmed">
                <select name="outcome" className={inputCls}><option value="CONFIRMED">Confirmed</option><option value="INCONCLUSIVE">Inconclusive</option><option value="FALSE_POSITIVE">False positive</option></select>
              </Field>
              <Field label="Notes"><textarea name="notes" rows={2} className={inputCls} /></Field>
            </ActionForm>
          )}
          <h3 className="mt-4 text-sm font-medium">Occurrences</h3>
          {a.occurrences.length === 0 ? <p className="text-sm text-muted">First occurrence of this condition on this asset.</p> : (
            <ul className="divide-y divide-line text-sm">
              {a.occurrences.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  <Link className="text-brand hover:underline" href={`/condition/anomalies/${o.id}`}>#{o.occurrence}</Link><Badge status={o.status} /><Badge status={o.severity} />
                  <span className="text-xs text-muted">raised {fmtDate(o.raisedAt)}{o.clearedAt ? `, closed ${fmtDate(o.clearedAt)} (${o.clearedBy ?? '—'})` : ''}{o.reviewOutcome ? ` · ${nice(o.reviewOutcome)}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recommendations" action={hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') ? <RecommendationModal asset={{ id: a.assetId, label: 'The equipment of this anomaly' }} anomalyId={a.id} triggerClassName={smallGhostCls} /> : undefined}>
          {!recs.ok ? <ApiError result={recs} what="recommendations" /> : recs.data.length === 0 ? <Empty>No maintenance recommendation for this anomaly.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {recs.data.map((rec) => (
                <li key={rec.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Badge status={rec.status} /><OutcomeChip outcome={rec.outcome} /><PriorityChip priority={rec.priority} /><PathChip path={rec.path} />
                  <Link href={`/recommendations/${rec.id}`} className="text-brand hover:underline">{rec.title}</Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="FSM Work Orders">
          {!wos.ok ? <ApiError result={wos} what="work orders" /> : wos.data.workOrders.length === 0 ? <Empty>No FSM work order for this anomaly.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {wos.data.workOrders.map((l) => (
                <li key={l.id} className="py-2">
                  <div className="flex flex-wrap items-center gap-2"><Link href={`/work-orders/${l.id}`} className="text-brand hover:underline">FSM job {jobLabel(l)}</Link><FsmStatus link={l} /></div>
                  {l.record && <p className="mt-1 text-xs text-soft">Record {l.record.recordNumber}: execution {nice(l.record.executionStatus)} · verification {nice(l.record.verificationStatus)}</p>}
                  {l.followUpRequired && !l.followUpDecision && <p className="mt-1 text-xs text-bad">Cancelled in the FSM: a follow-up decision is needed.</p>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">The anomaly&apos;s status does not change with the work order: completed work is checked by inspection and verification, and a cancelled job leaves the anomaly as it was.</p>
        </Card>
        {life.ok && <PostMaintenanceCard anomalyId={a.id} anomalyStatus={a.status} sessions={life.data.sessions} recurrences={life.data.recurrences} session={session} />}
        <Card title="Alerts">
          {a.alerts.length === 0 ? <Empty>No alerts.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {a.alerts.map((al) => (
                <li key={al.id} className="py-2">
                  <div className="flex flex-wrap items-center gap-2"><Badge status={al.severity} /><Badge status={al.status} /><Link href={`/alerts/${al.id}`} className="hover:underline">{al.title}</Link><span className="text-xs text-muted">{fmtDate(al.createdAt)}</span></div>
                  {al.acknowledgements.map((k) => <p key={k.acknowledgedAt} className="mt-1 text-xs text-soft">Acknowledged {fmtDate(k.acknowledgedAt)}{k.comment ? `: ${k.comment}` : ''}</p>)}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={<>History {a.historyIntegrity.valid ? <Badge status="VERIFIED" label="chain intact" /> : <Badge status="FAIL" label={`chain broken at ${a.historyIntegrity.brokenAt}`} />}</>}>
          {a.events.length === 0 ? <Empty>No history (raised before Phase 4).</Empty> : (
            <ol className="space-y-2 text-sm">
              {a.events.map((e) => (
                <li key={e.seq} className="border-l-2 border-line pl-3">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{nice(e.eventType)}</span>{e.toStatus && <Badge status={e.toStatus} />}<span className="text-xs text-muted">{fmtDate(e.occurredAt)} · {e.actorId}</span></div>
                  {e.payload && <details className="text-xs text-muted"><summary className="cursor-pointer">details</summary><pre className="mt-1 overflow-x-auto rounded bg-inset p-2">{JSON.stringify(e.payload, null, 2)}</pre></details>}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}
