import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Chip, Empty, fmtDate, ghostButtonCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { anomalyTitle, isInstrumentation, type Anomaly } from '@/lib/types';
import { acknowledge } from '../../actions';

export const metadata = { title: 'Anomaly' };

type Observed = Record<string, { value: unknown; parameterKey: string; sampleCount: number; newestAt: string }>;
type LimitsUsed = Record<string, { value: number; unit: string; limitSetId: string; version: number }>;
interface Detail extends Anomaly {
  interpretation: string | null; classificationBasis: string | null; observed: unknown; latestObserved: unknown; limitsUsed: LimitsUsed;
  clearedAt: string | null; clearedBy: string | null; ruleVersionId: string | null;
  rule: { ruleKey: string; name: string; ruleType: string } | null;
  ruleVersion: { id: string; version: string; status: string; documentSha256: string; approvalId: string | null; effectiveFrom: string | null } | null;
  alerts: { id: string; status: string; severity: string; title: string; createdAt: string; resolvedAt: string | null; acknowledgements: { userId: string; comment: string | null; acknowledgedAt: string }[] }[];
  events: { seq: number; eventType: string; fromStatus: string | null; toStatus: string | null; actorId: string; payload: Record<string, unknown> | null; occurredAt: string }[];
  historyIntegrity: { valid: boolean; brokenAt: number | null };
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
  const instrumentation = isInstrumentation(a);
  const limits = Object.entries(a.limitsUsed ?? {});
  return (
    <>
      <PageHeader
        title={anomalyTitle(a)}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge status={a.severity} /><Badge status={a.status} /><Chip tone={instrumentation ? 'info' : 'accent'}>{nice(a.category)}</Chip><Chip>{nice(a.detectionMethod)}</Chip><Link className="text-brand hover:underline" href={`/assets/${a.assetId}`}>asset</Link></span>}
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
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="What was detected">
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
        <Card title="Why it was detected">
          {a.rule && a.ruleVersion ? (
            <p className="text-sm">Rule <span className="font-mono text-xs">{a.rule.ruleKey}</span> v{a.ruleVersion.version} <Badge status={a.ruleVersion.status} /> ({nice(a.rule.ruleType)}), approved {fmtDate(a.ruleVersion.effectiveFrom)}. Document SHA-256 <span className="font-mono text-xs">{a.ruleVersion.documentSha256.slice(0, 16)}…</span></p>
          ) : <p className="text-sm">Sensor-health assessment: the data point&apos;s own configuration (stale-after time, sensor range) and the gateway&apos;s status. No engineering threshold is involved.</p>}
          <p className="mt-2 text-xs text-muted">Classification: {a.classificationBasis ?? '—'}</p>
          <h3 className="mt-4 text-sm font-medium">Approved limits used</h3>
          {limits.length === 0 ? <p className="text-sm text-muted">{instrumentation ? 'None.' : 'None recorded.'}</p> : (
            <Table head={['Limit', 'Value', 'Limit set version']}>
              {limits.map(([k, v]) => <tr key={k}><Td className="font-mono text-xs">{k}</Td><Td>{v.value} {v.unit}</Td><Td>v{v.version}</Td></tr>)}
            </Table>
          )}
        </Card>
        <Card title="Evidence at detection">
          <ObservedTable observed={a.observed} />
          <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">Latest values</summary><div className="mt-2"><ObservedTable observed={a.latestObserved} /></div></details>
        </Card>
        <Card title="Engineering significance and next action">
          <p className="text-sm">{a.interpretation ?? '—'}</p>
          <h3 className="mt-3 text-sm font-medium">Recommended next action</h3>
          <p className="text-sm">{a.recommendedAction ?? '—'}</p>
          <p className="mt-2 text-xs text-muted">Stated by the approved rule; possible causes are hypotheses until an inspection confirms them.</p>
        </Card>
        <Card title="Alerts">
          {a.alerts.length === 0 ? <Empty>No alerts.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {a.alerts.map((al) => (
                <li key={al.id} className="py-2">
                  <div className="flex flex-wrap items-center gap-2"><Badge status={al.severity} /><Badge status={al.status} /><span>{al.title}</span><span className="text-xs text-muted">{fmtDate(al.createdAt)}</span></div>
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
