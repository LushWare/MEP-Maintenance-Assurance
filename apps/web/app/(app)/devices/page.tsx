import { Fragment } from 'react';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow, Facility } from '@/lib/types';
import { addDataPoint, disableMqtt, enableMqtt, mapDataPoint, provisionGateway } from './actions';

export const metadata = { title: 'IoT devices' };

type MqttAccountStatus = 'ACTIVE' | 'DISABLED' | 'FAILED';
interface GatewayRow { id: string; serialNumber: string; name: string; status: string; lastSeenAt: string | null; facilityId: string; _count: { dataPoints: number }; mqttAccount: { status: MqttAccountStatus } | null }
interface GatewayDetail {
  id: string; serialNumber: string;
  dataPoints: { id: string; externalRef: string; source: string; unit: string; staleAfterSeconds: number; lastMeasuredAt: string | null; mappings: { assetId: string; parameterId: string }[] }[];
  batches: { batchId: string; receivedAt: string; accepted: number; rejected: number; duplicates: number; status: string; transport: 'HTTPS' | 'MQTT'; buffered: boolean }[];
  mqttAccount: { status: MqttAccountStatus; lastError: string | null; brokerSyncedAt: string | null } | null;
  mqtt: { url: string; username: string; topics: Record<'telemetry' | 'status' | 'ack' | 'config', string> } | null;
  rejections: { id: string; reasonCode: string; message: string; receivedAt: string; batchId: string | null }[];
}
interface MqttStatus {
  state: string; broker: string | null; clientId: string | null; subscriptions: string[]; sessionPresent: boolean | null;
  connectedSince: string | null; lastDisconnectAt: string | null; lastError: string | null; reconnects: number; lastMessageAt: string | null;
  counters: Record<string, number>;
}

/** MQTT account state as a badge (never colour alone; ACTIVE is not shown with the anomaly colour). */
function MqttBadge({ account }: { account: { status: MqttAccountStatus } | null }) {
  if (!account) return <Badge status="UNKNOWN" label="HTTPS only" />;
  if (account.status === 'ACTIVE') return <Badge status="GOOD" label="MQTT enabled" />;
  if (account.status === 'DISABLED') return <Badge status="UNKNOWN" label="MQTT disabled" />;
  return <Badge status="FAIL" label="MQTT failed" />;
}

export default async function DevicesPage() {
  const session = await requireSession();
  const admin = hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const sysAdmin = hasRole(session, 'SYSTEM_ADMIN');
  const mqttStatus = sysAdmin ? await api<MqttStatus>('/api/telemetry/v1/telemetry/mqtt/status') : null;
  const [gateways, facilities, assets] = await Promise.all([
    api<GatewayRow[]>('/api/telemetry/v1/gateways'),
    api<Facility[]>('/api/asset/v1/facilities'),
    api<AssetRow[]>('/api/asset/v1/assets'),
  ]);
  const details = gateways.ok ? await Promise.all(gateways.data.map((g) => api<GatewayDetail>(`/api/telemetry/v1/gateways/${g.id}`))) : [];

  return (
    <>
      <PageHeader
        title="IoT devices"
        subtitle="Gateways upload telemetry over HTTPS or MQTT (TLS, one credential per gateway). Field devices are read-only and must be installed by qualified personnel with appropriate isolation and protection."
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {!gateways.ok ? <ApiError result={gateways} what="gateways" /> : gateways.data.length === 0 ? <Card><Empty>No gateways provisioned.</Empty></Card> : gateways.data.map((g, i) => {
            const d = details[i];
            return (
              <Card key={g.id} title={<>{g.serialNumber} · {g.name} <Badge status={g.status} /> <MqttBadge account={g.mqttAccount} /></>} action={<span className="text-xs text-slate-500">last seen {fmtDate(g.lastSeenAt)}</span>}>
                {!d?.ok ? d && <ApiError result={d} what="gateway" /> : (
                  <>
                    <Table head={['Data point', 'Source', 'Unit', 'Last reading', 'Mapped']}>
                      {d.data.dataPoints.map((p) => (
                        <tr key={p.id}>
                          <Td className="font-mono text-xs">{p.externalRef}<div className="text-slate-400">{p.id}</div></Td>
                          <Td>{p.source}</Td>
                          <Td>{p.unit}</Td>
                          <Td className="text-xs">{fmtDate(p.lastMeasuredAt)}</Td>
                          <Td>{p.mappings.length ? <Badge status="APPROVED" label="mapped" /> : <Badge status="UNKNOWN" label="unmapped" />}</Td>
                        </tr>
                      ))}
                    </Table>
                    {d.data.mqtt && (
                      <p className="mt-3 text-xs text-slate-500">
                        MQTT {d.data.mqtt.url} · username {d.data.mqtt.username} · publishes <span className="font-mono">{d.data.mqtt.topics.telemetry}</span> · acks on <span className="font-mono">{d.data.mqtt.topics.ack}</span>
                      </p>
                    )}
                    {d.data.mqttAccount?.lastError && <p className="mt-1 text-xs text-bad">MQTT: {d.data.mqttAccount.lastError}</p>}
                    {d.data.batches.length > 0 && (
                      <details className="mt-3 text-sm" open>
                        <summary className="cursor-pointer font-medium">Recent batches</summary>
                        <Table head={['Received', 'Transport', 'Status', 'Accepted', 'Rejected', 'Duplicates', 'Batch']}>
                          {d.data.batches.slice(0, 8).map((b) => (
                            <tr key={b.batchId}>
                              <Td className="text-xs">{fmtDate(b.receivedAt)}</Td>
                              <Td>{b.transport}{b.buffered ? ' · buffered' : ''}</Td>
                              <Td><Badge status={b.status} /></Td>
                              <Td>{b.accepted}</Td>
                              <Td>{b.rejected}</Td>
                              <Td>{b.duplicates}</Td>
                              <Td className="font-mono text-xs">{b.batchId.slice(0, 8)}</Td>
                            </tr>
                          ))}
                        </Table>
                      </details>
                    )}
                    {d.data.rejections.length > 0 && (
                      <details className="mt-3 text-sm">
                        <summary className="cursor-pointer font-medium">Refused MQTT messages ({d.data.rejections.length})</summary>
                        <Table head={['Received', 'Reason', 'Detail', 'Batch']}>
                          {d.data.rejections.slice(0, 10).map((r) => (
                            <tr key={r.id}>
                              <Td className="text-xs">{fmtDate(r.receivedAt)}</Td>
                              <Td><Badge status="REJECTED" label={r.reasonCode} /></Td>
                              <Td className="text-xs">{r.message}</Td>
                              <Td className="font-mono text-xs">{r.batchId?.slice(0, 8) ?? '—'}</Td>
                            </tr>
                          ))}
                        </Table>
                      </details>
                    )}
                    {sysAdmin && (
                      <div className="mt-3 flex flex-wrap items-start gap-3">
                        <ActionForm action={enableMqtt.bind(null, g.id)} submitLabel={d.data.mqttAccount?.status === 'ACTIVE' ? 'Reset MQTT account (new credential)' : 'Enable MQTT (new credential)'} submitClassName={ghostButtonCls} />
                        {d.data.mqttAccount?.status === 'ACTIVE' && <ActionForm action={disableMqtt.bind(null, g.id)} submitLabel="Disable MQTT" submitClassName={ghostButtonCls} />}
                      </div>
                    )}
                    {admin && (
                      <details className="mt-3 text-sm">
                        <summary className="cursor-pointer font-medium">Add data point</summary>
                        <ActionForm action={addDataPoint.bind(null, g.id)} submitLabel="Add" className="mt-2 grid gap-2 md:grid-cols-3">
                          <Field label="Channel id (externalRef)"><input name="externalRef" required className={inputCls} placeholder="AHU-01/final_filter_dp" /></Field>
                          <Field label="Source"><select name="source" className={inputCls}>{['SENSOR', 'BMS', 'VFD', 'METER'].map((x) => <option key={x}>{x}</option>)}</select></Field>
                          <Field label="Value type"><select name="valueType" className={inputCls}>{['NUMBER', 'BOOLEAN', 'STRING'].map((x) => <option key={x}>{x}</option>)}</select></Field>
                          <Field label="Unit"><input name="unit" required className={inputCls} placeholder="Pa" /></Field>
                          <Field label="Stale after (s)" hint="Chosen per point from its sampling interval"><input name="staleAfterSeconds" type="number" min={1} required className={inputCls} /></Field>
                          <Field label="Sensor range min / max" hint="From the sensor datasheet"><div className="flex gap-1"><input name="measurementRangeMin" type="number" step="any" className={inputCls} /><input name="measurementRangeMax" type="number" step="any" className={inputCls} /></div></Field>
                        </ActionForm>
                      </details>
                    )}
                  </>
                )}
              </Card>
            );
          })}
        </div>
        {(admin || mqttStatus) && (
          <div className="space-y-6">
            {mqttStatus && (
              <Card title="MQTT ingestion (technical)">
                {!mqttStatus.ok ? <ApiError result={mqttStatus} what="MQTT ingestion status" /> : (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                    <dt className="text-slate-500">Connection</dt>
                    <dd><Badge status={mqttStatus.data.state === 'connected' ? 'ONLINE' : mqttStatus.data.state === 'disabled' ? 'UNKNOWN' : 'OFFLINE'} label={mqttStatus.data.state} /></dd>
                    <dt className="text-slate-500">Broker</dt><dd className="font-mono">{mqttStatus.data.broker ?? 'not configured (HTTPS only)'}</dd>
                    <dt className="text-slate-500">Client</dt><dd className="font-mono">{mqttStatus.data.clientId ?? '—'}{mqttStatus.data.sessionPresent ? ' (session resumed)' : ''}</dd>
                    <dt className="text-slate-500">Subscribed</dt><dd className="font-mono">{mqttStatus.data.subscriptions.join(', ') || '—'}</dd>
                    <dt className="text-slate-500">Connected since</dt><dd>{fmtDate(mqttStatus.data.connectedSince)}</dd>
                    <dt className="text-slate-500">Last disconnect</dt><dd>{fmtDate(mqttStatus.data.lastDisconnectAt)} · {mqttStatus.data.reconnects} reconnects</dd>
                    <dt className="text-slate-500">Last message</dt><dd>{fmtDate(mqttStatus.data.lastMessageAt)}</dd>
                    {Object.entries(mqttStatus.data.counters).map(([k, v]) => (<Fragment key={k}><dt className="text-slate-500">{k}</dt><dd>{v}</dd></Fragment>))}
                    {mqttStatus.data.lastError && <><dt className="text-slate-500">Last error</dt><dd className="text-bad">{mqttStatus.data.lastError}</dd></>}
                  </dl>
                )}
                <p className="mt-2 text-xs text-slate-500">Counters are for this service replica since it started, across all tenants.</p>
              </Card>
            )}
            {admin && <>
            <Card title="Provision gateway">
              {!facilities.ok ? <ApiError result={facilities} what="facilities" /> : (
                <ActionForm action={provisionGateway} submitLabel="Provision" className="space-y-3">
                  <Field label="Facility"><select name="facilityId" className={inputCls}>{facilities.data.map((f) => <option key={f.id} value={f.id}>{f.code}</option>)}</select></Field>
                  <Field label="Serial number"><input name="serialNumber" required className={inputCls} placeholder="GW-0001" /></Field>
                  <Field label="Name"><input name="name" required className={inputCls} /></Field>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="mqtt" /> Also enable the MQTT uplink</label>
                </ActionForm>
              )}
            </Card>
            <Card title="Map data point to asset parameter">
              <ActionForm action={mapDataPoint} submitLabel="Map" className="space-y-3">
                <Field label="Data point id"><input name="dataPointId" required className={inputCls} /></Field>
                <Field label="Asset">{assets.ok ? <select name="assetId" className={inputCls}>{assets.data.map((a) => <option key={a.id} value={a.id}>{a.assetTag}</option>)}</select> : <input name="assetId" className={inputCls} />}</Field>
                <Field label="Parameter key" hint="e.g. ahu.final_filter.dp (see the asset page)"><input name="parameterKey" required className={inputCls} /></Field>
              </ActionForm>
            </Card>
            </>}
          </div>
        )}
      </div>
    </>
  );
}
