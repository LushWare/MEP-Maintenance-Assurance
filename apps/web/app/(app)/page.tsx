import { AlertTriangle, ArrowRight, Bell, CheckCircle2, ClipboardCheck, Factory, Gauge, ListChecks, Network, Sparkles, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { TimeAgo } from '@/components/condition-ui';
import { ApiError, Card, Empty, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { activeOrganization, orgAssets, orgFacilities, orgScope } from '@/lib/org';
import { categoryWords } from '@/lib/condition-words';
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

const SEV_ORDER: Record<string, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };
const DOT: Record<string, string> = { CRITICAL: 'bg-bad', WARNING: 'bg-warn', INFO: 'bg-info' };

function Tile({ label, value, note, href, icon: Icon, tone }: { label: string; value: number | string; note?: string; href: string; icon: LucideIcon; tone: string }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)] transition hover:border-brand/40">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}`}><Icon aria-hidden className="h-5 w-5" /></span>
      <span className="min-w-0">
        <span className="block text-2xl font-semibold leading-tight tabular-nums">{value}</span>
        <span className="block text-sm text-soft group-hover:text-brand">{label}</span>
        {note && <span className="block text-xs text-muted">{note}</span>}
      </span>
    </Link>
  );
}

export default async function Dashboard() {
  const [org, facilities, assets, scope] = await Promise.all([activeOrganization(), orgFacilities(), orgAssets(), orgScope()]);
  // The organisation's sites (ADR-101); "none" matches no facility when it has none yet.
  const siteIds = [...scope.facilityIds].join(',') || 'none';
  const [anomaliesAll, recsAll, recordsAll, alertsAll, h, integration, validation, assurance] = await Promise.all([
    api<Anomaly[]>('/api/monitoring/v1/anomalies'),
    api<Recommendation[]>('/api/assurance/v1/recommendations'),
    api<RecordRow[]>('/api/assurance/v1/records'),
    api<AlertRow[]>('/api/monitoring/v1/alerts'),
    health(),
    api<IntegrationHealthView>('/api/assurance/v1/integration-health'),
    api<ValidationSummary>('/api/assurance/v1/validation-runs/summary'),
    api<AssuranceOverview>(`/api/assurance/v1/outcome-assurance/dashboard?${new URLSearchParams({ facilityId: siteIds })}`),
  ]);
  const anomalies = scope.byAsset(anomaliesAll, (a) => a.assetId);
  const recs = scope.byAsset(recsAll, (r) => r.assetId);
  const records = scope.byAsset(recordsAll, (r) => r.assetId);
  const alerts = scope.byAsset(alertsAll, (a) => a.assetId);
  const n = <T,>(r: { ok: true; data: T[] } | { ok: false }) => (r.ok ? r.data.length : '—');
  const assetById = new Map((assets.ok ? assets.data : []).map((a) => [a.id, a]));
  const watched = assets.ok ? assets.data.filter((a) => a.monitoringEnabled).length : 0;
  const alertList = alerts.ok ? [...alerts.data].sort((a, b) => (SEV_ORDER[a.severity] ?? 3) - (SEV_ORDER[b.severity] ?? 3) || b.createdAt.localeCompare(a.createdAt)) : [];
  const urgent = alertList.filter((a) => a.severity === 'CRITICAL').length;
  const unseen = alertList.filter((a) => a.status === 'OPEN').length;
  const sensorIssues = anomalies.ok ? anomalies.data.filter(isInstrumentation).length : 0;
  const equipmentIssues = anomalies.ok ? anomalies.data.length - sensorIssues : 0;
  const recurring = anomalies.ok ? anomalies.data.filter((a) => a.occurrence > 1).length : 0;
  const openWork = records.ok ? records.data.filter((r) => !r.sealedAt).length : 0;

  const services = h ? Object.entries(h.services) : [];
  const servicesDown = services.filter(([, s]) => s.status !== 'ok').length;
  const parts = integration.ok ? integration.data.components.filter((c) => !c.key.startsWith('service:')) : [];
  const partsWithIssues = parts.filter((c) => c.status !== 'OK').length;
  const systemOk = !!h && servicesDown === 0 && integration.ok && integration.data.status === 'OK';

  const headline = urgent > 0 ? { text: `${urgent} urgent alert${urgent === 1 ? '' : 's'} need${urgent === 1 ? 's' : ''} attention`, tone: 'border-bad/30 bg-bad/5', icon: AlertTriangle, iconCls: 'text-bad' }
    : alertList.length > 0 ? { text: `${alertList.length} alert${alertList.length === 1 ? '' : 's'} to look at, nothing urgent`, tone: 'border-warn/30 bg-warn/5', icon: Bell, iconCls: 'text-warn' }
    : { text: 'All quiet. No alerts need attention right now.', tone: 'border-ok/30 bg-ok/5', icon: CheckCircle2, iconCls: 'text-ok' };

  const o = assurance.ok ? assurance.data.overview : null;
  const flow = o ? [
    { label: 'Waiting to be done', value: o.awaitingExecution },
    { label: 'Waiting for a supervisor check', value: o.awaitingVerification },
    { label: 'Waiting for measurements', value: o.pendingMeasurements },
    { label: 'Needs an engineer’s review', value: o.pendingEngineeringReview + o.inconclusive },
    { label: 'Ready to sign off', value: o.readyToFinalize },
  ] : [];

  return (
    <>
      <PageHeader hideTitle title="Overview" subtitle={`What needs attention across ${org ? `${org.name}’s` : 'your'} sites today, and how maintenance work is going.`} />

      <div className={`mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${headline.tone}`}>
        <p className="flex items-center gap-3 text-base font-medium"><headline.icon aria-hidden className={`h-6 w-6 ${headline.iconCls}`} />{headline.text}</p>
        {alertList.length > 0 && <Link href="/alerts" className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">See all alerts<ArrowRight aria-hidden className="h-4 w-4" /></Link>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <Tile label="Sites" value={n(facilities)} href="/facilities" icon={Factory} tone="bg-brand/15 text-brand" />
        <Tile label="Equipment" value={n(assets)} note={assets.ok ? `${watched} being watched` : undefined} href="/facilities" icon={Gauge} tone="bg-info/15 text-info" />
        <Tile label="Alerts" value={n(alerts)} note={alerts.ok ? (unseen ? `${unseen} not seen yet` : 'all seen') : undefined} href="/alerts" icon={Bell} tone={urgent ? 'bg-bad/15 text-bad' : alertList.length ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok'} />
        <Tile label="Problems found" value={n(anomalies)} note={anomalies.ok && sensorIssues ? `${sensorIssues} are sensor issues` : undefined} href="/condition" icon={AlertTriangle} tone={equipmentIssues ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok'} />
        <Tile label="Suggested work" value={n(recs)} note="waiting for a decision" href="/recommendations" icon={ListChecks} tone="bg-accent/15 text-accent" />
        <Tile label="Maintenance jobs" value={records.ok ? openWork : '—'} note={records.ok ? `${records.data.length - openWork} finished` : undefined} href="/records" icon={ClipboardCheck} tone="bg-ok/15 text-ok" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <Card title="Needs Your Attention" icon={Bell} className="xl:col-span-3" action={<Link href="/alerts" className="text-xs text-brand hover:underline">All alerts</Link>}>
          {!alerts.ok ? <ApiError result={alerts} what="alerts" /> : alertList.length === 0 ? (
            !anomalies.ok || anomalies.data.length === 0 ? <Empty>Nothing needs attention. New problems show up here as soon as they are found.</Empty> : (
              <ul className="divide-y divide-line">
                {anomalies.data.slice(0, 6).map((a) => (
                  <li key={a.id} className="py-3 first:pt-0 last:pb-0">
                    <Link href={`/condition/anomalies/${a.id}`} className="group flex gap-3">
                      <span aria-hidden className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[a.severity] ?? 'bg-line-strong'}`} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium group-hover:text-brand">{anomalyTitle(a)}</span>
                        <span className="block text-xs text-muted">{assetById.get(a.assetId)?.name ?? 'Equipment'} · {categoryWords(a.category)} · <TimeAgo at={a.raisedAt} /></span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <ul className="divide-y divide-line">
              {alertList.slice(0, 7).map((a) => {
                const asset = assetById.get(a.assetId);
                return (
                  <li key={a.id} className="py-3 first:pt-0 last:pb-0">
                    <Link href={`/alerts/${a.id}`} className="group flex gap-3">
                      <span aria-hidden className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[a.severity] ?? 'bg-line-strong'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium group-hover:text-brand">{a.title}</span>
                        <span className="block text-xs text-muted">{asset ? `${asset.name} · ${asset.facility.name}` : 'Equipment'} · <TimeAgo at={a.createdAt} />{a.status === 'OPEN' && <span className="font-medium text-warn"> · not seen yet</span>}</span>
                      </span>
                      <ArrowRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-subtle group-hover:text-brand" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {recurring > 0 && <p className="mt-3 border-t border-line pt-3 text-xs text-muted">{recurring} problem{recurring === 1 ? ' has' : 's have'} come back after earlier work.</p>}
        </Card>

        <Card title="How Maintenance Is Going" icon={Sparkles} className="xl:col-span-2" action={<Link href="/assurance" className="text-xs text-brand hover:underline">Details</Link>}>
          {!assurance.ok ? <ApiError result={assurance} what="maintenance progress" /> : (
            <>
              <ul className="space-y-2">
                {flow.map((s) => (
                  <li key={s.label} className="flex items-center justify-between gap-3 rounded-lg bg-inset px-3 py-2 text-sm">
                    <span className={s.value ? '' : 'text-muted'}>{s.label}</span>
                    <span className={`font-semibold tabular-nums ${s.value ? '' : 'text-muted'}`}>{s.value}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Finished work</p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                {([['Worked', 'SUCCESSFUL', 'text-ok'], ['Partly worked', 'PARTIALLY_SUCCESSFUL', 'text-warn'], ['Didn’t work', 'UNSUCCESSFUL', 'text-bad']] as const).map(([label, k, tone]) => (
                  <div key={k} className="rounded-lg border border-line p-2"><p className={`text-xl font-semibold tabular-nums ${tone}`}>{o!.byFinalOutcome[k] ?? 0}</p><p className="text-xs text-muted">{label}</p></div>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted">Work only counts as having worked once its result has been checked and signed off.</p>
            </>
          )}
        </Card>
      </div>

      <Card title="System Status" icon={Network} className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={`flex items-center gap-2 text-sm font-medium ${systemOk ? 'text-ok' : 'text-warn'}`}>
            {systemOk ? <CheckCircle2 aria-hidden className="h-5 w-5" /> : <AlertTriangle aria-hidden className="h-5 w-5" />}
            {!h ? 'The system cannot be reached right now.' : systemOk ? 'Everything is connected and working.' : `${servicesDown + partsWithIssues} part${servicesDown + partsWithIssues === 1 ? '' : 's'} of the system need${servicesDown + partsWithIssues === 1 ? 's' : ''} a look.`}
          </p>
          {validation.ok && validation.data.scenarios.length > 0 && <Link href="/validation" className="text-xs text-muted hover:text-brand">Software checks: {validation.data.passed} of {validation.data.passed + validation.data.failed} passing</Link>}
        </div>
        <p className="mt-1 text-xs text-muted">This is about the software and its connections, not your equipment.</p>
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-brand">Show details</summary>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-medium text-muted">Connections</p>
              {!integration.ok ? <ApiError result={integration} what="connections" /> : (
                <ul className="divide-y divide-line text-sm">
                  {parts.map((c) => (
                    <li key={c.key} className="py-2">
                      <p className="flex items-center gap-2"><span aria-hidden className={`h-2 w-2 rounded-full ${c.status === 'OK' ? 'bg-ok' : c.status === 'DOWN' ? 'bg-bad' : 'bg-warn'}`} /><span className="font-medium">{c.label}</span></p>
                      <p className="text-xs text-soft">{c.detail}</p>
                      {c.issues.length > 0 && <p className="text-xs text-bad">{c.issues.slice(0, 3).join(' · ')}{c.issues.length > 3 ? ` and ${c.issues.length - 3} more` : ''}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1 text-xs font-medium text-muted">Services</p>
              {!h ? <p className="text-sm text-bad">Cannot be reached.</p> : (
                <ul className="grid grid-cols-2 gap-1 text-sm">
                  {services.map(([name, s]) => <li key={name} className="flex items-center gap-2"><span aria-hidden className={`h-2 w-2 rounded-full ${s.status === 'ok' ? 'bg-ok' : 'bg-bad'}`} />{name.replace(/-service$/, '').replace(/^./, (c) => c.toUpperCase())}<span className="text-xs text-muted">{s.status === 'ok' ? 'working' : 'down'}</span></li>)}
                </ul>
              )}
            </div>
          </div>
        </details>
      </Card>
    </>
  );
}
