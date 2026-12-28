import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow, Facility, TemplateRow } from '@/lib/types';
import { createAsset } from './actions';

export const metadata = { title: 'Equipment' };

export default async function AssetsPage() {
  const session = await requireSession();
  const [assets, facilities, templates] = await Promise.all([
    api<AssetRow[]>('/api/asset/v1/assets'),
    api<Facility[]>('/api/asset/v1/facilities'),
    api<TemplateRow[]>('/api/asset/v1/templates'),
  ]);
  const options = templates.ok ? templates.data.flatMap((t) => t.versions.map((v) => ({ t, v }))) : [];
  const configOptions = [...new Map(options.flatMap(({ v }) => v.configurationOptions.map((o) => [o.key, o]))).values()];

  return (
    <>
      <PageHeader hideTitle title="Equipment" subtitle="Assets are created from equipment templates. Every limit, setting and OEM value starts unconfigured." />
      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Assets" className="xl:col-span-2">
          {!assets.ok ? <ApiError result={assets} what="assets" /> : assets.data.length === 0 ? <Empty>No assets yet.</Empty> : (
            <Table head={['Tag', 'Name', 'Type', 'Facility', 'Template', 'Monitoring']}>
              {assets.data.map((a) => (
                <tr key={a.id}>
                  <Td className="whitespace-nowrap font-medium"><Link className="text-brand hover:underline" href={`/assets/${a.id}`}>{a.assetTag}</Link></Td>
                  <Td>{a.name}</Td>
                  <Td>{a.equipmentType}</Td>
                  <Td className="whitespace-nowrap">{a.facility.code}</Td>
                  <Td className="whitespace-nowrap"><span className="mr-1">{a.template.key}@{a.template.version}</span><Badge status={a.template.status} /></Td>
                  <Td>{a.monitoringEnabled ? <Badge status="ONLINE" label="on" /> : <Badge status="UNKNOWN" label="off" />}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        {hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') && (
          <Card title="Add asset from template">
            {!facilities.ok || !templates.ok ? <p className="text-sm text-bad">Facilities or templates unavailable.</p> : facilities.data.length === 0 ? <Empty>Create a facility first.</Empty> : (
              <ActionForm action={createAsset} submitLabel="Create asset" className="space-y-3">
                <Field label="Facility">
                  <select name="facilityId" className={inputCls}>{facilities.data.map((f) => <option key={f.id} value={f.id}>{f.code} · {f.name}</option>)}</select>
                </Field>
                <Field label="Template">
                  <select name="template" className={inputCls}>
                    {options.map(({ t, v }) => <option key={v.id} value={`${t.templateKey}@${v.version}`}>{t.name} · v{v.version} ({v.status}{v.illustrative ? ', illustrative' : ''})</option>)}
                  </select>
                </Field>
                <Field label="Asset tag"><input name="assetTag" required className={inputCls} placeholder="AHU-01" /></Field>
                <Field label="Name"><input name="name" required className={inputCls} /></Field>
                <Field label="FSM equipment id" hint="The equipment record in the FSM (crm.equipment.id)"><input name="fsmEquipmentId" required className={inputCls} /></Field>
                <Field label="Criticality">
                  <select name="criticality" className={inputCls} defaultValue=""><option value="">Not assessed</option>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((c) => <option key={c}>{c}</option>)}</select>
                </Field>
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">Configuration options</summary>
                  <p className="my-2 text-xs text-muted">Leave blank to use the template default. Options that do not belong to the chosen template are rejected.</p>
                  <div className="space-y-2">
                    {configOptions.map((o) => (
                      <Field key={o.key} label={o.label}>
                        <select name={`cfg.${o.key}`} className={inputCls} defaultValue=""><option value="">Default{o.default ? ` (${o.default})` : ''}</option>{o.values.map((v) => <option key={v}>{v}</option>)}</select>
                      </Field>
                    ))}
                  </div>
                </details>
              </ActionForm>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
