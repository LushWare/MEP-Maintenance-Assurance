import Link from 'next/link';
import { ApiError, Badge, Card, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { API_GATEWAY_URL } from '@/lib/env';
import type { Anomaly, AssetRow, Facility, HealthResponse, Recommendation, RecordRow } from '@/lib/types';

async function health(): Promise<HealthResponse | null> {
  try {
    const r = await fetch(`${API_GATEWAY_URL}/api/health`, { cache: 'no-store' });
    return (await r.json()) as HealthResponse;
  } catch {
    return null;
  }
}

function Stat({ label, value, href, note }: { label: string; value: number | string; href: string; note?: string }) {
  return (
    <Link href={href} className="rounded-xl border border-line bg-white p-4 hover:border-brand/40">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </Link>
  );
}

export default async function Dashboard() {
  const [facilities, assets, anomalies, recs, records, h] = await Promise.all([
    api<Facility[]>('/api/asset/v1/facilities'),
    api<AssetRow[]>('/api/asset/v1/assets'),
    api<Anomaly[]>('/api/monitoring/v1/anomalies'),
    api<Recommendation[]>('/api/assurance/v1/recommendations'),
    api<RecordRow[]>('/api/assurance/v1/records'),
    health(),
  ]);
  const n = <T,>(r: { ok: true; data: T[] } | { ok: false }) => (r.ok ? r.data.length : '—');
  const monitored = assets.ok ? assets.data.filter((a) => a.monitoringEnabled).length : 0;

  return (
    <>
      <PageHeader title="Maintenance assurance" subtitle="Detect maintenance need from equipment data, verify the work, and show whether the condition actually improved." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Facilities" value={n(facilities)} href="/facilities" />
        <Stat label="Assets" value={n(assets)} href="/assets" note={assets.ok ? `${monitored} monitored` : undefined} />
        <Stat label="Open anomalies" value={n(anomalies)} href="/condition" />
        <Stat label="Proposed maintenance" value={n(recs)} href="/recommendations" />
        <Stat label="Assurance records" value={n(records)} href="/records" />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title="Open anomalies">
          {!anomalies.ok ? <ApiError result={anomalies} what="anomalies" /> : anomalies.data.length === 0 ? (
            <p className="text-sm text-slate-500">No open anomalies. Rules raise anomalies only once a tenant engineer has approved both the rule and the asset&apos;s limits.</p>
          ) : (
            <ul className="divide-y divide-line">
              {anomalies.data.slice(0, 6).map((a) => (
                <li key={a.id} className="py-2 text-sm">
                  <div className="flex items-center gap-2"><Badge status={a.severity} /><span className="font-medium">{a.rule.name}</span></div>
                  <p className="mt-1 text-slate-600">{a.explanation}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Services">
          {!h ? <p className="text-sm text-bad">API gateway unreachable.</p> : (
            <ul className="space-y-2 text-sm">
              {Object.entries(h.services).map(([name, s]) => (
                <li key={name} className="flex items-center justify-between">
                  <span>{name}</span>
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
