import { Building2, ChevronRight, Radio, Router, Search } from 'lucide-react';
import Link from 'next/link';
import { Fragment } from 'react';
import { TimeAgo } from '@/components/condition-ui';
import { type GatewayRow, MqttBadge } from '@/components/device-ui';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Empty, Field, fmtDate, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { orgFacilities, orgScope } from '@/lib/org';
import { hasRole, requireSession } from '@/lib/session';
import type { Facility } from '@/lib/types';
import { provisionGateway } from './actions';

export const metadata = { title: 'IoT Devices' };

interface MqttStatus {
  state: string; broker: string | null; clientId: string | null; subscriptions: string[]; sessionPresent: boolean | null;
  connectedSince: string | null; lastDisconnectAt: string | null; lastError: string | null; reconnects: number; lastMessageAt: string | null;
  counters: Record<string, number>;
}

export default async function DevicesPage({ searchParams }: PageProps<'/devices'>) {
  const sp = await searchParams;
  const q = (typeof sp.q === 'string' ? sp.q : '').trim().toLowerCase();
  const facility = typeof sp.facility === 'string' ? sp.facility : '';
  const status = typeof sp.status === 'string' ? sp.status : '';
  const session = await requireSession();
  const admin = hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const sysAdmin = hasRole(session, 'SYSTEM_ADMIN');
  const [gatewaysAll, facilities, mqttStatus, scope] = await Promise.all([
    api<GatewayRow[]>('/api/telemetry/v1/gateways'),
    orgFacilities(),
    sysAdmin ? api<MqttStatus>('/api/telemetry/v1/telemetry/mqtt/status') : null,
    orgScope(),
  ]);
  const gateways = scope.byFacility(gatewaysAll, (g) => g.facilityId);
  const facilityName = new Map((facilities.ok ? facilities.data : []).map((f) => [f.id, f.name]));
  const all = gateways.ok ? gateways.data : [];
  const statusOf = (g: GatewayRow) => (!g.lastSeenAt ? 'NEVER' : g.status === 'ONLINE' ? 'ONLINE' : 'OFFLINE');
  const shown = all.filter((g) => (!facility || g.facilityId === facility) && (!status || statusOf(g) === status) && (!q || `${g.name} ${g.serialNumber}`.toLowerCase().includes(q)));
  const tally = (k: string) => all.filter((g) => statusOf(g) === k).length;
  const link = (st: string) => `/devices?${new URLSearchParams({ ...(q && { q }), ...(facility && { facility }), ...(st && { status: st }) })}`;

  return (
    <>
      <PageHeader
        hideTitle
        title="IoT Devices"
        subtitle="Gateways send equipment readings to the system. Open a device to see its data points and recent uploads."
        action={admin && facilities.ok ? (
          <ModalForm
            triggerLabel="Add New Device"
            title="Add New Device"
            description="Registers a gateway. Its credential is shown once, here: store it on the gateway straight away."
            action={provisionGateway}
            submitLabel="Add device"
            keepOpen
          >
            <Field label="Facility"><select name="facilityId" className={inputCls}>{facilities.data.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
            <Field label="Serial number"><input name="serialNumber" required className={inputCls} placeholder="GW-0001" /></Field>
            <Field label="Name"><input name="name" required className={inputCls} placeholder="Plant room 1 gateway" /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="mqtt" /> Also allow uploads over MQTT</label>
          </ModalForm>
        ) : undefined}
      />
      {!gateways.ok ? <ApiError result={gateways} what="devices" /> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {([['', 'All devices', all.length, ''], ['ONLINE', 'Online', tally('ONLINE'), 'text-ok'], ['OFFLINE', 'Offline', tally('OFFLINE'), 'text-bad'], ['NEVER', 'Never seen', tally('NEVER'), 'text-muted']] as const).map(([k, l, v, tone]) => (
              <Link key={l} href={link(k)} aria-current={status === k ? 'page' : undefined} className={`rounded-xl border bg-surface p-3 transition hover:border-brand/40 ${status === k ? 'border-brand/50 ring-2 ring-brand/15' : 'border-line'}`}>
                <p className="text-xs text-muted">{l}</p>
                <p className={`mt-0.5 text-2xl font-semibold tabular-nums ${tone}`}>{v}</p>
              </Link>
            ))}
          </div>
          <form method="get" className="flex flex-wrap items-end gap-2">
            <label className="relative min-w-[14rem] flex-1">
              <span className="sr-only">Search devices</span>
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input name="q" defaultValue={q} placeholder="Search by name or serial number" className={`${inputCls} pl-9`} />
            </label>
            <select name="facility" defaultValue={facility} aria-label="Facility" className={`${inputCls} w-auto`}>
              <option value="">All facilities</option>
              {(facilities.ok ? facilities.data : []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <button type="submit" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-raised">Filter</button>
            {status && <input type="hidden" name="status" value={status} />}
            {(q || facility || status) && <Link href="/devices" className="px-2 py-2 text-sm text-brand hover:underline">Clear</Link>}
            <span className="ml-auto text-sm text-muted">Showing {shown.length} of {all.length}</span>
          </form>

          {shown.length === 0 ? <Card><Empty>{all.length ? 'No device matches.' : 'No devices yet. Add one with the button above.'}</Empty></Card> : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((g) => (
                <li key={g.id}>
                  <Link href={`/devices/${g.id}`} className="group flex h-full flex-col rounded-2xl border border-line bg-surface p-4 shadow-sm transition hover:border-brand/40 hover:shadow-md">
                    <div className="flex items-start gap-3">
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${g.status === 'ONLINE' ? 'bg-ok/10 text-ok' : 'bg-raised text-muted'}`}><Router aria-hidden className="h-5 w-5" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold group-hover:text-brand">{g.name}</p>
                        <p className="truncate font-mono text-xs text-muted">{g.serialNumber}</p>
                      </div>
                      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted group-hover:text-brand" />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5"><Badge status={g.status} /><MqttBadge account={g.mqttAccount} /></div>
                    <dl className="mt-auto grid grid-cols-2 gap-2 pt-4 text-xs">
                      <div><dt className="text-muted">Data points</dt><dd className="text-sm font-semibold">{g._count.dataPoints}</dd></div>
                      <div><dt className="text-muted">Last seen</dt><dd className="text-sm font-semibold"><TimeAgo at={g.lastSeenAt} /></dd></div>
                      <div className="col-span-2 flex items-center gap-1.5 text-muted"><Building2 aria-hidden className="h-3.5 w-3.5" /><span className="truncate">{facilityName.get(g.facilityId) ?? 'Unknown facility'}</span></div>
                    </dl>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {mqttStatus && (
            <details className="rounded-2xl border border-line bg-surface p-4">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium"><Radio aria-hidden className="h-4 w-4 text-muted" />MQTT ingestion (technical, system administrators)</summary>
              {!mqttStatus.ok ? <div className="mt-3"><ApiError result={mqttStatus} what="MQTT ingestion status" /></div> : (
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted">Connection</dt>
                  <dd><Badge status={mqttStatus.data.state === 'connected' ? 'ONLINE' : mqttStatus.data.state === 'disabled' ? 'UNKNOWN' : 'OFFLINE'} label={mqttStatus.data.state} /></dd>
                  <dt className="text-muted">Broker</dt><dd className="font-mono">{mqttStatus.data.broker ?? 'not configured (HTTPS only)'}</dd>
                  <dt className="text-muted">Client</dt><dd className="font-mono">{mqttStatus.data.clientId ?? '—'}{mqttStatus.data.sessionPresent ? ' (session resumed)' : ''}</dd>
                  <dt className="text-muted">Subscribed</dt><dd className="font-mono">{mqttStatus.data.subscriptions.join(', ') || '—'}</dd>
                  <dt className="text-muted">Connected since</dt><dd>{fmtDate(mqttStatus.data.connectedSince)}</dd>
                  <dt className="text-muted">Last disconnect</dt><dd>{fmtDate(mqttStatus.data.lastDisconnectAt)} · {mqttStatus.data.reconnects} reconnects</dd>
                  <dt className="text-muted">Last message</dt><dd>{fmtDate(mqttStatus.data.lastMessageAt)}</dd>
                  {Object.entries(mqttStatus.data.counters).map(([k, v]) => (<Fragment key={k}><dt className="text-muted">{k}</dt><dd>{v}</dd></Fragment>))}
                  {mqttStatus.data.lastError && <><dt className="text-muted">Last error</dt><dd className="text-bad">{mqttStatus.data.lastError}</dd></>}
                </dl>
              )}
              <p className="mt-2 text-xs text-muted">Counters are for this service replica since it started, across all tenants.</p>
            </details>
          )}
        </div>
      )}
    </>
  );
}
