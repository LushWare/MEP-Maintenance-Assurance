import { Bell, ClipboardCheck, Gauge, History, Radio, Route, ShieldQuestion, Wrench } from 'lucide-react';
import Link from 'next/link';
import { TimeAgo } from '@/components/condition-ui';
import { TechnicalDetails, TimelineItem } from '@/components/explainer';
import { LifecycleTimeline, PostMaintenanceCard } from '@/components/lifecycle-ui';
import { ModalForm } from '@/components/modal';
import { RecommendationModal } from '@/components/recommendation-modal';
import { OutcomeChip, PathChip, PriorityChip } from '@/components/recommendation-ui';
import { ApiError, Badge, Card, Chip, Empty, Field, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { FsmStatus, jobLabel } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { anomalyStatusWords, categoryWords, confidenceWords, detectionWords, operatingStateWords, recStatusWords, reviewWords } from '@/lib/condition-words';
import { paramWords, unitWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
import { anomalyTitle, isInstrumentation, type Anomaly, type AssuranceLifecycle, type MonitoringLifecycle, type Recommendation, type WorkOrderList } from '@/lib/types';
import { acknowledge, review } from '../../actions';

export const metadata = { title: 'Problem' };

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
interface AssetLite { id: string; name: string; assetTag: string }

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const num = (v: unknown) => (typeof v === 'number' ? String(+v.toFixed(3)) : String(v));
const SEVERITY: Record<string, string> = { CRITICAL: 'Urgent', WARNING: 'Warning', INFO: 'For information' };
const EVENT: Record<string, string> = {
  CREATED: 'Problem found', DETECTED: 'Seen again', ACKNOWLEDGED: 'Marked as seen', REVIEWED: 'Reviewed', CLEARED: 'Cleared by itself', DISMISSED: 'Dismissed as a false alarm',
  RESOLVED_BY_MAINTENANCE: 'Fixed by maintenance', SEVERITY_RAISED: 'Became more serious', SEVERITY_ESCALATED: 'Became more serious', CONFIDENCE_CHANGED: 'Evidence changed',
  DATA_UNAVAILABLE: 'Readings stopped', DATA_RESTORED: 'Readings came back', WORK_ORDER_LINKED: 'Work order linked', INSPECTION_SUBMITTED: 'Inspection done',
  MAINTENANCE_MONITORING_STARTED: 'Watching after maintenance', RECOVERY_OBSERVED: 'Looked better after maintenance', RECURRED_AFTER_MAINTENANCE: 'Came back after maintenance',
};
const who = (actor: string, me: string) => (actor === me ? 'you' : actor.startsWith('system') ? 'the system' : 'a colleague');

function Readings({ observed, latest, limits }: { observed: unknown; latest: unknown; limits: LimitsUsed }) {
  const o = Object.entries((observed ?? {}) as Observed).filter(([, v]) => v && typeof v === 'object' && 'parameterKey' in v);
  const l = (latest ?? {}) as Observed;
  if (!o.length) return <TechnicalDetails value={observed} label="Raw evidence" />;
  return (
    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {o.map(([k, v]) => {
        const lim = limits[k] ?? limits[v.parameterKey] ?? limits[`baseline:${v.parameterKey}`];
        const now = l[k];
        return (
          <li key={k} className="rounded-xl border border-line p-4">
            <p className="text-xs text-muted">{cap(paramWords(v.parameterKey))}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{num(v.value)} <span className="text-sm font-normal text-muted">{unitWords(lim?.unit ?? '')}</span></p>
            <p className="text-xs text-muted">when found, from {v.sampleCount} reading{v.sampleCount === 1 ? '' : 's'}</p>
            {lim && <p className="mt-2 text-sm text-soft">Compared with {lim.kind === 'BASELINE' ? `its normal reading (${lim.sampleCount ?? '?'} readings)` : 'its approved limit'}: <b>{num(lim.value)} {unitWords(lim.unit ?? '')}</b></p>}
            {now && <p className="mt-2 border-t border-line pt-2 text-sm">Latest: <b>{num(now.value)}</b> <span className="text-xs text-muted">(<TimeAgo at={now.newestAt} />)</span></p>}
          </li>
        );
      })}
    </ul>
  );
}

export default async function AnomalyPage(props: PageProps<'/condition/anomalies/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<Detail>(`/api/monitoring/v1/anomalies/${id}`);
  if (!r.ok) return <><PageHeader title="Problem" /><ApiError result={r} what="problem" /></>;
  const a = r.data;
  const [recs, wos, life, assuranceLife, asset] = await Promise.all([
    api<Recommendation[]>(`/api/assurance/v1/recommendations?anomalyId=${encodeURIComponent(a.id)}&status=ALL`),
    api<WorkOrderList>(`/api/assurance/v1/work-orders?anomalyId=${encodeURIComponent(a.id)}`),
    api<MonitoringLifecycle>(`/api/monitoring/v1/anomalies/${encodeURIComponent(a.id)}/lifecycle`),
    api<AssuranceLifecycle>(`/api/assurance/v1/lifecycle?anomalyId=${encodeURIComponent(a.id)}`),
    api<AssetLite>(`/api/asset/v1/assets/${a.assetId}`),
  ]);
  const liveWork = wos.ok ? wos.data.workOrders.filter((l) => !l.closedAt) : [];
  const instrumentation = isInstrumentation(a);
  const canAck = a.status === 'ACTIVE' && hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER');
  const canReview = a.status !== 'DISMISSED' && hasRole(session, 'HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR');
  const canSuggest = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');

  return (
    <>
      <PageHeader
        title={anomalyTitle(a)}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={a.severity} label={SEVERITY[a.severity] ?? a.severity} />
            <Badge status={a.status} label={anomalyStatusWords(a.status)} />
            <Chip tone={instrumentation ? 'info' : 'accent'}>{categoryWords(a.category)}</Chip>
            {a.occurrence > 1 && <Chip tone="warn">happened {a.occurrence} times</Chip>}
            {liveWork.some((l) => l.phase === 'UNDER_MAINTENANCE') && <Chip tone="brand">being worked on</Chip>}
            {asset.ok && <Link className="inline-flex items-center gap-1 text-brand hover:underline" href={`/assets/${a.assetId}`}><Gauge aria-hidden className="h-3.5 w-3.5" />{asset.data.name}</Link>}
            <span className="text-xs text-muted"><TimeAgo at={a.conditionSince} prefix="started" /></span>
          </span>
        }
        action={(canAck || canReview || canSuggest) ? (
          <div className="flex flex-wrap gap-2">
            {canAck && (
              <ModalForm triggerLabel="Mark as seen" plusIcon={false} triggerClassName={smallButtonCls} title="Mark as Seen" action={acknowledge.bind(null, a.id)} submitLabel="Mark as seen">
                <Field label="Note" hint="Optional"><input name="comment" className={inputCls} /></Field>
              </ModalForm>
            )}
            {canReview && (
              <ModalForm triggerLabel="Is it real?" plusIcon={false} triggerClassName={smallGhostCls} title="Is This a Real Problem?" description="Your judgement after looking at the equipment or the readings. A false alarm is dismissed." action={review.bind(null, a.id)} submitLabel="Save">
                <fieldset className="space-y-2 text-sm">
                  {(['CONFIRMED', 'INCONCLUSIVE', 'FALSE_POSITIVE'] as const).map((o, i) => (
                    <label key={o} className="flex items-start gap-2 rounded-lg border border-line p-2.5 hover:bg-inset">
                      <input type="radio" name="outcome" value={o} defaultChecked={i === 0} className="mt-0.5" />
                      <span><b>{reviewWords(o)}</b><span className="block text-xs text-muted">{o === 'CONFIRMED' ? 'Yes, the problem is real.' : o === 'INCONCLUSIVE' ? 'Can’t tell yet.' : 'No, the readings were misleading. It will be dismissed.'}</span></span>
                    </label>
                  ))}
                </fieldset>
                <Field label="Notes" hint="Needed unless you confirm it"><textarea name="notes" rows={3} className={inputCls} /></Field>
              </ModalForm>
            )}
            {canSuggest && <RecommendationModal asset={{ id: a.assetId, label: asset.ok ? asset.data.name : 'This equipment' }} anomalyId={a.id} triggerLabel="Suggest Work" triggerClassName={smallGhostCls} />}
          </div>
        ) : undefined}
      />
      {instrumentation && (
        <div role="note" className="mb-6 flex gap-3 rounded-xl border border-info/30 bg-info/5 p-4 text-sm">
          <Radio aria-hidden className="h-5 w-5 shrink-0 text-info" />
          <p>This is a problem with a <b>sensor or its connection</b>, not with the equipment. Until it is fixed, we can&apos;t tell how the equipment is doing for {a.parameterKeys.map((k) => paramWords(k)).join(', ')}. No equipment maintenance is suggested from it.</p>
        </div>
      )}

      <div className="space-y-6">
        <Card>
          <div className="grid gap-6 lg:grid-cols-5">
            <div className="lg:col-span-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What was found</p>
              <p className="mt-1 text-base">{a.explanation}</p>
              {a.interpretation && <p className="mt-2 text-sm text-soft">{a.interpretation}</p>}
              {a.recommendedAction && <p className="mt-3 rounded-lg bg-inset p-3 text-sm"><span className="font-medium">Suggested next step: </span>{a.recommendedAction}<span className="mt-1 block text-xs text-muted">Possible causes are only guesses until someone inspects it.</span></p>}
            </div>
            <dl className="grid h-fit grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 rounded-xl border border-line p-4 text-sm lg:col-span-2">
              <dt className="text-muted">Started</dt><dd><TimeAgo at={a.conditionSince} /></dd>
              <dt className="text-muted">Last seen</dt><dd><TimeAgo at={a.lastDetectedAt} />{a.detectionCount > 1 && <span className="text-xs text-muted"> ({a.detectionCount} checks)</span>}</dd>
              <dt className="text-muted">Found by</dt><dd>{detectionWords(a.detectionMethod)}</dd>
              <dt className="text-muted">Equipment was</dt><dd>{a.operatingState ? operatingStateWords(a.operatingState) : '—'}</dd>
              <dt className="text-muted">How sure</dt><dd>{a.confidence ? confidenceWords(a.confidence) : '—'}</dd>
              {a.dataUnknownSince && <><dt className="text-muted">Readings</dt><dd className="text-warn">none since <TimeAgo at={a.dataUnknownSince} /></dd></>}
              {a.clearedAt && <><dt className="text-muted">Cleared</dt><dd><TimeAgo at={a.clearedAt} /></dd></>}
            </dl>
          </div>
        </Card>

        <Card title="The Readings" icon={Gauge}>
          <Readings observed={a.observed} latest={a.latestObserved} limits={a.limitsUsed ?? {}} />
        </Card>

        <Card title="Progress" icon={Route}>
          {!life.ok ? <ApiError result={life} what="progress" /> : <>
            {!assuranceLife.ok && <p className="mb-2 text-xs text-warn">Some steps (suggested work, jobs and inspections) can&apos;t be shown right now.</p>}
            <LifecycleTimeline monitoring={life.data} assurance={assuranceLife.ok ? assuranceLife.data : null} />
          </>}
        </Card>

        <div className="grid gap-6 xl:grid-cols-2">
          <Card title="Suggested Work" icon={Wrench}>
            {!recs.ok ? <ApiError result={recs} what="suggested work" /> : recs.data.length === 0 ? <Empty>No work suggested yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {recs.data.map((rec) => (
                  <li key={rec.id} className="py-2.5">
                    <Link href={`/recommendations/${rec.id}`} className="font-medium text-brand hover:underline">{rec.title}</Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5"><Badge status={rec.status} label={recStatusWords(rec.status)} /><OutcomeChip outcome={rec.outcome} /><PriorityChip priority={rec.priority} />{rec.path === 'INSTRUMENTATION' && <PathChip path={rec.path} />}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Work Orders" icon={ClipboardCheck}>
            {!wos.ok ? <ApiError result={wos} what="work orders" /> : wos.data.workOrders.length === 0 ? <Empty>No work order yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {wos.data.workOrders.map((l) => (
                  <li key={l.id} className="py-2.5">
                    <div className="flex flex-wrap items-center gap-2"><Link href={`/work-orders/${l.id}`} className="font-medium text-brand hover:underline">Work order {jobLabel(l)}</Link><FsmStatus link={l} /></div>
                    {l.record && <p className="mt-1 text-xs text-soft">Job {l.record.recordNumber}: work {nice(l.record.executionStatus)}, check {nice(l.record.verificationStatus)}</p>}
                    {l.followUpRequired && !l.followUpDecision && <p className="mt-1 text-xs text-bad">The work order was cancelled. Someone needs to decide what happens next.</p>}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted">Finishing a work order doesn&apos;t close the problem by itself: the work is inspected and checked first.</p>
          </Card>
        </div>

        {life.ok && <PostMaintenanceCard anomalyId={a.id} anomalyStatus={a.status} sessions={life.data.sessions} recurrences={life.data.recurrences} session={session} />}

        <div className="grid gap-6 xl:grid-cols-2">
          <Card title="How Sure Are We?" icon={ShieldQuestion}>
            {a.confidence ? (
              <>
                <p className="text-sm"><b>{confidenceWords(a.confidence)}</b>, because:</p>
                <ul className="mt-1 space-y-0.5 text-sm text-soft">{(a.confidenceFactors ?? []).map((f) => <li key={f.factor}>• {f.factor}</li>)}</ul>
              </>
            ) : <p className="text-sm text-muted">{instrumentation ? 'Not rated for sensor problems.' : 'Not rated.'}</p>}
            {a.reviewOutcome && <p className="mt-3 rounded-lg bg-inset p-3 text-sm">Reviewed: <b>{reviewWords(a.reviewOutcome)}</b> <span className="text-xs text-muted"><TimeAgo at={a.reviewedAt} /></span>{a.reviewNotes && <span className="block text-soft">{a.reviewNotes}</span>}</p>}
            {a.occurrences.length > 0 && (
              <>
                <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Earlier times</p>
                <ul className="mt-1 divide-y divide-line text-sm">
                  {a.occurrences.map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <Link className="text-brand hover:underline" href={`/condition/anomalies/${o.id}`}>Time {o.occurrence}</Link>
                      <span className="text-xs text-muted"><TimeAgo at={o.raisedAt} /> · {anomalyStatusWords(o.status).toLowerCase()}{o.reviewOutcome ? ` · ${reviewWords(o.reviewOutcome).toLowerCase()}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
          <Card title="Alerts" icon={Bell}>
            {a.alerts.length === 0 ? <Empty>No alerts.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {a.alerts.map((al) => (
                  <li key={al.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-2"><Link href={`/alerts/${al.id}`} className="font-medium hover:text-brand">{al.title}</Link><span className="text-xs text-muted"><TimeAgo at={al.createdAt} /></span></div>
                    {al.acknowledgements.map((k) => <p key={k.acknowledgedAt} className="mt-0.5 text-xs text-soft">Seen <TimeAgo at={k.acknowledgedAt} />{k.comment ? `: ${k.comment}` : ''}</p>)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card title="History" icon={History}>
          {a.events.length === 0 ? <Empty>No history recorded.</Empty> : (
            <ol className="ml-1 border-l border-line">
              {a.events.map((e) => (
                <TimelineItem key={e.seq} tone={e.toStatus === 'ACTIVE' ? 'bad' : e.toStatus === 'CLEARED' || e.toStatus === 'RESOLVED_BY_MAINTENANCE' ? 'ok' : 'muted'}>
                  <p className="text-sm font-medium">{EVENT[e.eventType] ?? cap(nice(e.eventType))}{e.toStatus && e.toStatus !== e.fromStatus && <span className="font-normal text-muted">: now {anomalyStatusWords(e.toStatus).toLowerCase()}</span>}</p>
                  <p className="text-xs text-muted">{who(e.actorId, session.userId)} · <TimeAgo at={e.occurredAt} /></p>
                </TimelineItem>
              ))}
            </ol>
          )}
          <details className="mt-4">
            <summary className="cursor-pointer text-xs text-brand">How this was worked out</summary>
            <div className="mt-2 space-y-1 text-xs text-muted">
              {a.rule && a.ruleVersion ? <p>Check “{a.rule.name}”, version {a.ruleVersion.version}, approved <TimeAgo at={a.ruleVersion.effectiveFrom} />.</p> : <p>Sensor check: based on the sensor&apos;s own settings (how often it should report, its range) and its device&apos;s connection.</p>}
              {a.classificationBasis && <p>{a.classificationBasis}</p>}
              <p>{a.historyIntegrity.valid ? 'History is complete and untouched.' : `Warning: the history may have been tampered with (entry ${a.historyIntegrity.brokenAt}).`}</p>
              <TechnicalDetails value={{ rule: a.rule, ruleVersion: a.ruleVersion, limitsUsed: a.limitsUsed, observed: a.observed, events: a.events }} />
            </div>
          </details>
        </Card>
      </div>
    </>
  );
}
