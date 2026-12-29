import { Activity, AlertTriangle, Bell, ClipboardCheck, Factory, Gauge, ListChecks, Server } from 'lucide-react';
import Link from 'next/link';
import { ApiError, Badge, Card, Empty, PageHeader, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { API_GATEWAY_URL } from '@/lib/env';
import { anomalyTitle, isInstrumentation, type AlertRow, type Anomaly, type AssetRow, type Facility, type HealthResponse, type Recommendation, type RecordRow } from '@/lib/types';

async function health(): Promise<HealthResponse | null> {
  try {
    const r = await fetch(`${API_GATEWAY_URL}/api/health`, { cache: 'no-store' });
    return (await r.json()) as HealthResponse;
  } catch {
    return null;
  }
}

export default async function Dashboard() {
  const [facilities, assets, anomalies, recs, records, alerts, h] = await Promise.all([
    api<Facility[]>('/api/asset/v1/facilities'),
    api<AssetRow[]>('/api/asset/v1/assets'),
    api<Anomaly[]>('/api/monitoring/v1/anomalies'),
    api<Recommendation[]>('/api/assurance/v1/recommendations'),
    api<RecordRow[]>('/api/assurance/v1/records'),
    api<AlertRow[]>('/api/monitoring/v1/alerts'),
    health(),
  ]);
  const n = <T,>(r: { ok: true; data: T[] } | { ok: false }) => (r.ok ? r.data.length : '—');
  const monitored = assets.ok ? assets.data.filter((a) => a.monitoringEnabled).length : 0;
  const instrumentation = anomalies.ok ? anomalies.data.filter(isInstrumentation).length : 0;

  return (
    <>
      <PageHeader hideTitle title="Maintenance assurance" subtitle="Detect maintenance need from equipment data, verify the work, and show whether the condition actually improved." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <StatCard label="Facilities" value={n(facilities)} href="/facilities" icon={Factory} tone="brand" />
        <StatCard label="Assets" value={n(assets)} href="/assets" icon={Gauge} tone="info" note={assets.ok ? `${monitored} monitored` : undefined} />
        <StatCard label="Open anomalies" value={n(anomalies)} href="/condition" icon={AlertTriangle} tone={anomalies.ok && anomalies.data.length > 0 ? 'warn' : 'ok'} note={anomalies.ok && instrumentation ? `${instrumentation} sensor or communication` : undefined} />
        <StatCard label="Unresolved alerts" value={n(alerts)} href="/alerts" icon={Bell} tone={alerts.ok && alerts.data.some((a) => a.severity === 'CRITICAL') ? 'bad' : alerts.ok && alerts.data.length > 0 ? 'warn' : 'ok'} note={alerts.ok ? `${alerts.data.filter((a) => a.status === 'OPEN').length} not acknowledged` : undefined} />
        <StatCard label="Proposed maintenance" value={n(recs)} href="/recommendations" icon={ListChecks} tone="accent" />
        <StatCard label="Assurance records" value={n(records)} href="/records" icon={ClipboardCheck} tone="ok" />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title="Open anomalies" icon={Activity}>
          {!anomalies.ok ? <ApiError result={anomalies} what="anomalies" /> : anomalies.data.length === 0 ? (
            <Empty>No open anomalies. Rules raise anomalies only once a tenant engineer has approved both the rule and the asset&apos;s limits.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {anomalies.data.slice(0, 6).map((a) => (
                <li key={a.id} className="py-3 text-sm first:pt-0 last:pb-0">
                  <div className="flex items-center gap-2"><Badge status={a.severity} /><Link href={`/condition/anomalies/${a.id}`} className="font-medium hover:underline">{anomalyTitle(a)}</Link></div>
                  <p className="mt-1 text-soft">{a.explanation}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Services" icon={Server}>
          {!h ? <p className="text-sm text-bad">API gateway unreachable.</p> : (
            <ul className="divide-y divide-line text-sm">
              {Object.entries(h.services).map(([name, s]) => (
                <li key={name} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                  <span className="flex items-center gap-2 font-medium"><span aria-hidden className={`h-2 w-2 rounded-full ${s.status === 'ok' ? 'bg-ok' : 'bg-bad'}`} />{name}</span>
                  <Badge status={s.status === 'ok' ? 'ONLINE' : 'OFFLINE'} label={s.status === 'ok' ? 'up' : 'down'} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
