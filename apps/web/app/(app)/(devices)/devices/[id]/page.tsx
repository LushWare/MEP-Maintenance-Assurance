import { ArrowLeft, Building2, CircleAlert, Link2, ListTree, Network, PackageCheck, Router } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { TimeAgo } from '@/components/condition-ui';
import { type GatewayDetail, isStale, MqttBadge } from '@/components/device-ui';
import { ModalForm } from '@/components/modal';
import { CommissionModal } from '@/components/commission-modal';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { type CommissioningRecord, STAGE, stageOf } from '@/lib/commissioning-words';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow, Facility } from '@/lib/types';
import { addDataPoint, disableMqtt, enableMqtt, mapDataPoint } from '../actions';

export const metadata = { title: 'Device' };

const SOURCES: [string, string][] = [['SENSOR', 'Sensor'], ['BMS', 'Building management system'], ['VFD', 'Variable-speed drive'], ['METER', 'Meter']];
const VALUE_TYPES: [string, string][] = [['NUMBER', 'Number'], ['BOOLEAN', 'On / off'], ['STRING', 'Text']];

function Stat({ label, value, tone = '' }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-0.5 text-lg font-semibold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}

export default async function DevicePage({ params }: PageProps<'/devices/[id]'>) {
  const { id } = await params;
  const session = await requireSession();
  const admin = hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const sysAdmin = hasRole(session, 'SYSTEM_ADMIN');
  const canCommission = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const [r, facilities, assets, commissioning] = await Promise.all([
    api<GatewayDetail>(`/api/telemetry/v1/gateways/${encodeURIComponent(id)}`),
    api<Facility[]>('/api/asset/v1/facilities'),
    api<AssetRow[]>('/api/asset/v1/assets'),
    api<CommissioningRecord[]>('/api/telemetry/v1/commissioning'),
  ]);
  const back = <Link href="/devices" className="mb-4 inline-flex items-center gap-1.5 text-sm text-brand hover:underline"><ArrowLeft aria-hidden className="h-4 w-4" />All devices</Link>;
  if (!r.ok) return <>{back}<ApiError result={r} what="device" /></>;

  const g = r.data;
  const facility = facilities.ok ? facilities.data.find((f) => f.id === g.facilityId) : undefined;
  const assetList = assets.ok ? assets.data : [];
  const assetById = new Map(assetList.map((a) => [a.id, a]));
  // Equipment at the device's own facility first: that is almost always what a point maps to.
  const local = assetList.filter((a) => facility && a.facility.code === facility.code);
  const choices = local.length ? local : assetList;
  const stale = g.dataPoints.filter(isStale).length;
  const mapped = g.dataPoints.filter((p) => p.mappings.length).length;
  const lastBatch = g.batches[0];
  // The newest commissioning record of each point decides its state.
  const latestCommissioning = new Map<string, CommissioningRecord>();
  for (const c of [...(commissioning.ok ? commissioning.data : [])].sort((a, b) => Date.parse(b.performedAt) - Date.parse(a.performedAt))) if (!latestCommissioning.has(c.dataPointId)) latestCommissioning.set(c.dataPointId, c);
  const commissioned = g.dataPoints.filter((p) => latestCommissioning.get(p.id)?.verificationDecision === 'ACCEPTED').length;

  return (
    <>
      {back}
      <div className="mb-6 flex flex-wrap items-start gap-4">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${g.status === 'ONLINE' ? 'bg-ok/10 text-ok' : 'bg-raised text-muted'}`}><Router aria-hidden className="h-6 w-6" /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold tracking-tight">{g.name}</h1>
          <p className="font-mono text-xs text-muted">{g.serialNumber}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <Badge status={g.status} /><MqttBadge account={g.mqttAccount} />
            <span className="inline-flex items-center gap-1 text-muted"><Building2 aria-hidden className="h-3.5 w-3.5" />{facility ? <Link href={`/facilities/${facility.id}`} className="hover:underline">{facility.name}</Link> : 'Unknown facility'}</span>
            <span className="text-muted">· last seen <TimeAgo at={g.lastSeenAt} /></span>
          </div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Data points" value={g.dataPoints.length} />
        <Stat label="Linked to equipment" value={`${mapped} of ${g.dataPoints.length}`} tone={mapped < g.dataPoints.length ? 'text-warn' : ''} />
        <Stat label="Commissioned" value={`${commissioned} of ${g.dataPoints.length}`} tone={commissioned < g.dataPoints.length ? 'text-warn' : 'text-ok'} />
        <Stat label="No recent reading" value={stale} tone={stale ? 'text-warn' : 'text-ok'} />
        <Stat label="Last upload" value={lastBatch ? <TimeAgo at={lastBatch.receivedAt} /> : '—'} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card
            title={`Data Points (${g.dataPoints.length})`}
            icon={ListTree}
            action={admin ? (
              <ModalForm triggerLabel="Add Data Point" title="Add Data Point" description={`A channel that ${g.name} reports. Take the range from the sensor's datasheet.`} action={addDataPoint.bind(null, g.id)} submitLabel="Add data point">
                <Field label="Channel id" hint="As the gateway names it, e.g. AHU-01/final_filter_dp"><input name="externalRef" required className={inputCls} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Comes from"><select name="source" className={inputCls}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                  <Field label="Value"><select name="valueType" className={inputCls}>{VALUE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Unit"><input name="unit" required className={inputCls} placeholder="Pa" /></Field>
                  <Field label="No reading after (seconds)" hint="Chosen from how often it reports"><input name="staleAfterSeconds" type="number" min={1} required className={inputCls} /></Field>
                </div>
                <Field label="Sensor range (optional)" hint="Lowest and highest value the sensor can measure">
                  <div className="flex gap-2"><input name="measurementRangeMin" type="number" step="any" placeholder="Min" className={inputCls} /><input name="measurementRangeMax" type="number" step="any" placeholder="Max" className={inputCls} /></div>
                </Field>
              </ModalForm>
            ) : undefined}
          >
            {g.dataPoints.length === 0 ? <Empty>No data points yet{admin ? ': add the channels this device reports.' : '.'}</Empty> : (
              <Table head={['Channel', 'Comes from', 'Unit', 'Last reading', 'Equipment', 'Commissioning']}>
                {g.dataPoints.map((p) => {
                  const asset = p.mappings[0] ? assetById.get(p.mappings[0].assetId) : undefined;
                  return (
                    <tr key={p.id}>
                      <Td><span className="font-mono text-xs">{p.externalRef}</span>{p.measurementRangeMin != null && p.measurementRangeMax != null && <div className="text-xs text-muted">range {p.measurementRangeMin} to {p.measurementRangeMax} {p.unit}</div>}</Td>
                      <Td className="text-sm">{SOURCES.find(([v]) => v === p.source)?.[1] ?? p.source}</Td>
                      <Td>{p.unit}</Td>
                      <Td className="text-sm">{p.lastMeasuredAt ? <TimeAgo at={p.lastMeasuredAt} /> : 'never'}{isStale(p) && <div><Badge status="STALE" label="no recent reading" /></div>}</Td>
                      <Td>
                        {p.mappings.length ? (
                          <Link href={`/assets/${p.mappings[0]!.assetId}`} className="inline-flex items-center gap-1 text-sm text-brand hover:underline"><Link2 aria-hidden className="h-3.5 w-3.5" />{asset?.name ?? 'Asset'}</Link>
                        ) : admin ? (
                          <ModalForm triggerLabel="Link to equipment" triggerClassName={smallGhostCls} plusIcon={false} title="Link to Equipment" description={<>Readings from <span className="font-mono">{p.externalRef}</span> will count as this asset&apos;s parameter.</>} action={mapDataPoint} submitLabel="Link">
                            <input type="hidden" name="dataPointId" value={p.id} />
                            <Field label="Equipment"><select name="assetId" className={inputCls}>{choices.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.assetTag})</option>)}</select></Field>
                            <Field label="Parameter" hint="As listed on the asset page, e.g. ahu.final_filter.dp"><input name="parameterKey" required className={inputCls} /></Field>
                          </ModalForm>
                        ) : <span className="text-xs text-muted">not linked</span>}
                      </Td>
                      <Td>
                        {(() => {
                          const c = latestCommissioning.get(p.id);
                          const stage = c ? stageOf(c) : null;
                          return (
                            <div className="space-y-1">
                              {stage ? <Link href={`/commissioning?show=${stage}`}><Badge status={STAGE[stage].badge} label={STAGE[stage].label.toLowerCase()} /></Link> : <Badge status="UNKNOWN" label="not commissioned" />}
                              {canCommission && stage !== 'ACCEPTED' && stage !== 'TO_VERIFY' && <div><CommissionModal point={p} triggerLabel="Commission" triggerClassName={smallGhostCls} /></div>}
                            </div>
                          );
                        })()}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>

          <Card title="Recent Uploads" icon={PackageCheck}>
            {g.batches.length === 0 ? <Empty>No uploads received yet.</Empty> : (
              <Table head={['Received', 'How', 'Result', 'Readings', 'Accepted', 'Refused', 'Repeats']}>
                {g.batches.slice(0, 15).map((b) => (
                  <tr key={b.batchId}>
                    <Td className="text-sm"><TimeAgo at={b.receivedAt} /><div className="font-mono text-[11px] text-subtle" title={b.batchId}>{b.batchId.slice(0, 8)}</div></Td>
                    <Td className="text-sm">{b.transport}{b.buffered && <div className="text-xs text-muted">sent late from buffer</div>}</Td>
                    <Td><Badge status={b.status} /></Td>
                    <Td className="tabular-nums">{b.readingCount}</Td>
                    <Td className="tabular-nums">{b.accepted}</Td>
                    <Td className={`tabular-nums ${b.rejected ? 'text-bad' : ''}`}>{b.rejected}</Td>
                    <Td className="tabular-nums">{b.duplicates}</Td>
                  </tr>
                ))}
              </Table>
            )}
            {g.rejections.length > 0 && (
              <details className="mt-4 text-sm">
                <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-bad"><CircleAlert aria-hidden className="h-4 w-4" />Refused MQTT messages ({g.rejections.length})</summary>
                <Table head={['Received', 'Reason', 'Detail']}>
                  {g.rejections.slice(0, 10).map((x) => (
                    <tr key={x.id}>
                      <Td className="text-sm"><TimeAgo at={x.receivedAt} /></Td>
                      <Td><Badge status="REJECTED" label={x.reasonCode} /></Td>
                      <Td className="text-xs">{x.message}</Td>
                    </tr>
                  ))}
                </Table>
              </details>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Connection" icon={Network}>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted">Uploads over</dt><dd>{g.mqttAccount?.status === 'ACTIVE' ? 'HTTPS and MQTT' : 'HTTPS'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Firmware</dt><dd>{g.firmwareVersion ?? '—'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Agent</dt><dd>{g.agentVersion ?? '—'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Added</dt><dd>{fmtDate(g.createdAt)}</dd></div>
            </dl>
            {g.mqtt && (
              <details className="mt-3 text-xs">
                <summary className="cursor-pointer text-brand">MQTT details (technical)</summary>
                <dl className="mt-2 space-y-1 text-muted">
                  <div>Broker <span className="font-mono text-ink">{g.mqtt.url}</span></div>
                  <div>Username <span className="font-mono text-ink">{g.mqtt.username}</span></div>
                  <div>Publishes to <span className="font-mono text-ink">{g.mqtt.topics.telemetry}</span></div>
                  <div>Acknowledged on <span className="font-mono text-ink">{g.mqtt.topics.ack}</span></div>
                </dl>
              </details>
            )}
            {g.mqttAccount?.lastError && <p className="mt-2 text-xs text-bad">MQTT problem: {g.mqttAccount.lastError}</p>}
            {sysAdmin && (
              <div className="mt-4 space-y-2 border-t border-line pt-4">
                <ActionForm action={enableMqtt.bind(null, g.id)} submitLabel={g.mqttAccount?.status === 'ACTIVE' ? 'Reset MQTT (new credential)' : 'Allow MQTT (new credential)'} submitClassName={ghostButtonCls} />
                {g.mqttAccount?.status === 'ACTIVE' && <ActionForm action={disableMqtt.bind(null, g.id)} submitLabel="Stop MQTT uploads" submitClassName={ghostButtonCls} />}
                <p className="text-xs text-muted">A new credential replaces the old one for HTTPS and MQTT and is shown once.</p>
              </div>
            )}
          </Card>
          <p className="text-xs text-muted">Field devices are read-only and must be installed by qualified personnel with appropriate isolation and protection.</p>
        </div>
      </div>
    </>
  );
}
