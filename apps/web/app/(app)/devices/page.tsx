import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, fmtDate, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow, Facility } from '@/lib/types';
import { addDataPoint, mapDataPoint, provisionGateway } from './actions';

export const metadata = { title: 'IoT devices' };

interface GatewayRow { id: string; serialNumber: string; name: string; status: string; lastSeenAt: string | null; facilityId: string; _count: { dataPoints: number } }
interface GatewayDetail {
  id: string; serialNumber: string;
  dataPoints: { id: string; externalRef: string; source: string; unit: string; staleAfterSeconds: number; lastMeasuredAt: string | null; mappings: { assetId: string; parameterId: string }[] }[];
  batches: { batchId: string; receivedAt: string; accepted: number; rejected: number; duplicates: number; status: string }[];
}

export default async function DevicesPage() {
  const session = await requireSession();
  const admin = hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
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
        subtitle="Gateways upload telemetry over HTTPS. Field devices are read-only and must be installed by qualified personnel with appropriate isolation and protection."
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {!gateways.ok ? <ApiError result={gateways} what="gateways" /> : gateways.data.length === 0 ? <Card><Empty>No gateways provisioned.</Empty></Card> : gateways.data.map((g, i) => {
            const d = details[i];
            return (
              <Card key={g.id} title={<>{g.serialNumber} · {g.name} <Badge status={g.status} /></>} action={<span className="text-xs text-slate-500">last seen {fmtDate(g.lastSeenAt)}</span>}>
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
                    {d.data.batches.length > 0 && <p className="mt-3 text-xs text-slate-500">Last batch {fmtDate(d.data.batches[0]!.receivedAt)}: {d.data.batches[0]!.accepted} accepted, {d.data.batches[0]!.rejected} rejected, {d.data.batches[0]!.duplicates} duplicates</p>}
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
        {admin && (
          <div className="space-y-6">
            <Card title="Provision gateway">
              {!facilities.ok ? <ApiError result={facilities} what="facilities" /> : (
                <ActionForm action={provisionGateway} submitLabel="Provision" className="space-y-3">
                  <Field label="Facility"><select name="facilityId" className={inputCls}>{facilities.data.map((f) => <option key={f.id} value={f.id}>{f.code}</option>)}</select></Field>
                  <Field label="Serial number"><input name="serialNumber" required className={inputCls} placeholder="GW-0001" /></Field>
                  <Field label="Name"><input name="name" required className={inputCls} /></Field>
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
          </div>
        )}
      </div>
    </>
  );
}
