import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Chip, Empty, fmtDate, ghostButtonCls, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { anomalyTitle, isInstrumentation, type Anomaly } from '@/lib/types';
import { acknowledge } from './actions';

export const metadata = { title: 'Condition monitoring' };

const CATEGORIES = ['TEMPERATURE', 'HUMIDITY', 'PRESSURE', 'DIFFERENTIAL_PRESSURE', 'VIBRATION', 'ELECTRICAL', 'FLOW', 'PERFORMANCE_DEGRADATION', 'OPERATING_BEHAVIOUR', 'MAINTENANCE_DUE', 'EQUIPMENT_EVENT', 'SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY', 'UNKNOWN_CONDITION'];
const STATUSES = ['ACTIVE', 'ACKNOWLEDGED', 'CLEARED', 'RESOLVED_BY_MAINTENANCE', 'DISMISSED'];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();

export default async function ConditionPage(props: PageProps<'/condition'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const f = { kind: one(sp.kind), category: one(sp.category), severity: one(sp.severity), status: one(sp.status), confidence: one(sp.confidence), review: one(sp.review) };
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const anomalies = await api<Anomaly[]>(`/api/monitoring/v1/anomalies${qs ? `?${qs}` : ''}`);
  const canAck = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER');
  return (
    <>
      <PageHeader hideTitle title="Condition monitoring" subtitle="Anomalies raised by approved rules against approved limits, and sensor or communication faults found in the data itself. Missing data never clears an anomaly." action={<Link href="/condition/post-maintenance" className="text-sm text-brand hover:underline">Monitoring after maintenance</Link>} />
      <Card>
        <form className="flex flex-wrap items-end gap-3 text-sm" method="get">
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">Kind</span>
            <select name="kind" defaultValue={f.kind} className={inputCls}><option value="">All</option><option value="equipment">Equipment condition</option><option value="instrumentation">Sensor / communication</option></select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">Category</span>
            <select name="category" defaultValue={f.category} className={inputCls}><option value="">All</option>{CATEGORIES.map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">Severity</span>
            <select name="severity" defaultValue={f.severity} className={inputCls}><option value="">All</option>{['CRITICAL', 'WARNING', 'INFO'].map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">Status</span>
            <select name="status" defaultValue={f.status} className={inputCls}><option value="">Open</option>{STATUSES.map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">Confidence</span>
            <select name="confidence" defaultValue={f.confidence} className={inputCls}><option value="">All</option>{['HIGH', 'MEDIUM', 'LOW'].map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">Review</span>
            <select name="review" defaultValue={f.review} className={inputCls}><option value="">All</option>{['UNREVIEWED', 'CONFIRMED', 'INCONCLUSIVE', 'FALSE_POSITIVE'].map((c) => <option key={c} value={c}>{nice(c)}</option>)}</select>
          </label>
          <button className={ghostButtonCls}>Filter</button>
          {qs && <Link href="/condition" className="text-xs text-brand hover:underline">Clear</Link>}
        </form>
      </Card>
      <Card title={f.status ? `Anomalies: ${nice(f.status)}` : 'Open anomalies'} className="mt-6">
        {!anomalies.ok ? <ApiError result={anomalies} what="anomalies" /> : anomalies.data.length === 0 ? <Empty>No anomalies match.</Empty> : (
          <ul className="divide-y divide-line">
            {anomalies.data.map((a) => (
              <li key={a.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge status={a.severity} />
                  <Badge status={a.status} />
                  <Link href={`/condition/anomalies/${a.id}`} className="font-medium hover:underline">{anomalyTitle(a)}</Link>
                  <Chip tone={isInstrumentation(a) ? 'info' : 'accent'}>{nice(a.category)}</Chip>
                  <Chip>{nice(a.detectionMethod)}</Chip>
                  {a.confidence && <Chip tone={a.confidence === 'HIGH' ? 'ok' : a.confidence === 'MEDIUM' ? 'warn' : 'bad'}>{a.confidence.toLowerCase()} confidence</Chip>}
                  {a.occurrence > 1 && <Chip tone="warn">occurrence {a.occurrence}</Chip>}
                  {a.reviewOutcome && <Badge status={a.reviewOutcome} label={nice(a.reviewOutcome)} />}
                  <Link href={`/assets/${a.assetId}`} className="text-xs text-brand hover:underline">asset</Link>
                  <span className="text-xs text-muted">since {fmtDate(a.conditionSince)} · raised {fmtDate(a.raisedAt)} · seen {a.detectionCount}×</span>
                  {a.dataUnknownSince && <Badge status="UNKNOWN" label={`no data since ${fmtDate(a.dataUnknownSince)}`} />}
                </div>
                <p className="mt-1 text-soft">{a.explanation}</p>
                {a.status === 'ACTIVE' && canAck && (
                  <ActionForm action={acknowledge.bind(null, a.id)} submitLabel="Acknowledge" submitClassName={ghostButtonCls} className="mt-2 flex gap-2">
                    <input name="comment" placeholder="Comment (optional)" className="min-w-0 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-sm text-ink placeholder:text-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
