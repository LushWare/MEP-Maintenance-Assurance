import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, fmtDate, ghostButtonCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { Anomaly } from '@/lib/types';
import { acknowledge } from './actions';

export const metadata = { title: 'Condition monitoring' };

export default async function ConditionPage() {
  const session = await requireSession();
  const anomalies = await api<Anomaly[]>('/api/monitoring/v1/anomalies');
  return (
    <>
      <PageHeader hideTitle title="Condition monitoring" subtitle="Anomalies raised by approved rules against approved limits. Missing data never clears an anomaly." />
      <Card title="Open anomalies">
        {!anomalies.ok ? <ApiError result={anomalies} what="anomalies" /> : anomalies.data.length === 0 ? <Empty>No open anomalies.</Empty> : (
          <ul className="divide-y divide-line">
            {anomalies.data.map((a) => (
              <li key={a.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge status={a.severity} />
                  <Badge status={a.status} />
                  <span className="font-medium">{a.rule.name}</span>
                  <Link href={`/assets/${a.assetId}`} className="text-xs text-brand hover:underline">asset</Link>
                  <span className="text-xs text-muted">since {fmtDate(a.conditionSince)} · raised {fmtDate(a.raisedAt)}</span>
                  {a.dataUnknownSince && <Badge status="UNKNOWN" label={`no data since ${fmtDate(a.dataUnknownSince)}`} />}
                </div>
                <p className="mt-1 text-soft">{a.explanation}</p>
                {a.status === 'ACTIVE' && hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER') && (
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
