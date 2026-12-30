import { Activity, AlertTriangle, Bell, ClipboardCheck, Factory, Gauge, ListChecks, Network, Server } from 'lucide-react';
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

interface IntegrationHealthView { at: string; status: 'OK' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'; components: { key: string; label: string; status: string; detail: string; issues: string[] }[] }
interface AssuranceOverview { overview: { awaitingExecution: number; awaitingVerification: number; pendingMeasurements: number; inconclusive: number; pendingEngineeringReview: number; readyToFinalize: number; finalized: number; byFinalOutcome: Record<string, number> } }
interface ValidationSummary { passed: number; failed: number; checks: number; scenarios: unknown[] }

export default async function Dashboard() {
  const [facilities, assets, anomalies, recs, records, alerts, h, integration, validation, assurance] = await Promise.all([
    api<Facility[]>('/api/asset/v1/facilities'),
    api<AssetRow[]>('/api/asset/v1/assets'),
    api<Anomaly[]>('/api/monitoring/v1/anomalies'),
    api<Recommendation[]>('/api/assurance/v1/recommendations'),
    api<RecordRow[]>('/api/assurance/v1/records'),
    api<AlertRow[]>('/api/monitoring/v1/alerts'),
    health(),
    api<IntegrationHealthView>('/api/assurance/v1/integration-health'),
    api<ValidationSummary>('/api/assurance/v1/validation-runs/summary'),
    api<AssuranceOverview>('/api/assurance/v1/outcome-assurance/dashboard'),
  ]);
  const n = <T,>(r: { ok: true; data: T[] } | { ok: false }) => (r.ok ? r.data.length : '—');
  const monitored = assets.ok ? assets.data.filter((a) => a.monitoringEnabled).length : 0;
  const instrumentation = anomalies.ok ? anomalies.data.filter(isInstrumentation).length : 0;
  const dataQualityAssets = anomalies.ok ? new Set(anomalies.data.filter(isInstrumentation).map((a) => a.assetId)).size : null;
  const recurring = anomalies.ok ? anomalies.data.filter((a) => a.occurrence > 1).length : null;

  return (
    <>
      <PageHeader hideTitle title="Maintenance assurance" subtitle="Detect maintenance need from equipment data, verify the work, and show whether the condition actually improved." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <StatCard label="Facilities" value={n(facilities)} href="/facilities" icon={Factory} tone="brand" />
        <StatCard label="Assets" value={n(assets)} href="/facilities" icon={Gauge} tone="info" note={assets.ok ? `${monitored} monitored` : undefined} />
        <StatCard label="Open anomalies" value={n(anomalies)} href="/condition" icon={AlertTriangle} tone={anomalies.ok && anomalies.data.length > 0 ? 'warn' : 'ok'} note={anomalies.ok && instrumentation ? `${instrumentation} sensor or communication` : undefined} />
        <StatCard label="Unresolved alerts" value={n(alerts)} href="/alerts" icon={Bell} tone={alerts.ok && alerts.data.some((a) => a.severity === 'CRITICAL') ? 'bad' : alerts.ok && alerts.data.length > 0 ? 'warn' : 'ok'} note={alerts.ok ? `${alerts.data.filter((a) => a.status === 'OPEN').length} not acknowledged` : undefined} />
        <StatCard label="Proposed maintenance" value={n(recs)} href="/recommendations" icon={ListChecks} tone="accent" />
        <StatCard label="Assurance records" value={n(records)} href="/records" icon={ClipboardCheck} tone="ok" />
      </div>

      <Card title="Maintenance assurance" icon={ClipboardCheck} className="mt-6" action={<Link href="/assurance" className="text-xs hover:underline">details</Link>}>
        {!assurance.ok ? <ApiError result={assurance} what="assurance overview" /> : (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4 lg:grid-cols-8">
            {([
              ['Awaiting work', assurance.data.overview.awaitingExecution],
              ['Pending supervisor verification', assurance.data.overview.awaitingVerification],
              ['Pending measurement', assurance.data.overview.pendingMeasurements],
              ['Inconclusive', assurance.data.overview.inconclusive],
              ['Outstanding engineering reviews', assurance.data.overview.pendingEngineeringReview],
              ['Successful (final)', assurance.data.overview.byFinalOutcome.SUCCESSFUL ?? 0],
              ['Partially successful (final)', assurance.data.overview.byFinalOutcome.PARTIALLY_SUCCESSFUL ?? 0],
              ['Unsuccessful (final)', assurance.data.overview.byFinalOutcome.UNSUCCESSFUL ?? 0],
            ] as const).map(([label, v]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="text-lg font-semibold">{v}</dd></div>)}
          </dl>
        )}
        <p className="mt-3 text-xs text-muted">Open recurring conditions (seen again after an earlier occurrence): {recurring ?? '—'} · equipment with sensor or communication problems: {dataQualityAssets ?? '—'}. Completed work is not counted as successful until its outcome is finalized.</p>
      </Card>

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
        <Card title="Integration health" icon={Network} action={integration.ok ? <Badge status={integration.data.status} /> : undefined}>
          {!integration.ok ? <ApiError result={integration} what="integration health" /> : (
            <>
              <p className="mb-2 text-xs text-muted">Whether the parts of the platform are talking to each other (not equipment condition).{validation.ok && validation.data.scenarios.length > 0 ? ` Validation: ${validation.data.passed} of ${validation.data.passed + validation.data.failed} scenario(s) passed on their latest SIMULATED run.` : ''}</p>
              <ul className="divide-y divide-line text-sm">
                {integration.data.components.filter((c) => !c.key.startsWith('service:')).map((c) => (
                  <li key={c.key} className="py-2 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2"><span className="font-medium">{c.label}</span><Badge status={c.status} /></div>
                    <p className="text-xs text-soft">{c.detail}</p>
                    {c.issues.length > 0 && <p className="text-xs text-bad">{c.issues.slice(0, 3).join(' · ')}{c.issues.length > 3 ? ` · +${c.issues.length - 3} more` : ''}</p>}
                  </li>
                ))}
              </ul>
            </>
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
