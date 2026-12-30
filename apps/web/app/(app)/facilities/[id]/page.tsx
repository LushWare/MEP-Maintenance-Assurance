import Link from 'next/link';
import { AssetFormFields } from '@/components/asset-form';
import { ModalForm } from '@/components/modal';
import { RelatedConditionLinks } from '@/components/condition-ui';
import { relatedConditions } from '@/lib/condition-scope';
import { ApiError, Badge, Card, Chip, Empty, Field, ghostButtonCls, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { ScheduleList, ScheduleModal, type ScheduleRow } from '@/components/context-ui';
import type { AssetRow, TemplateRow } from '@/lib/types';
import { createAsset } from '../../assets/actions';
import { createArea, saveFacilityProfile } from '../context-actions';

export const metadata = { title: 'Facility' };

interface Check { parameterKey: string; result: string }
interface FacilityContext {
  facility: { id: string; code: string; name: string; timezone: string; facilityType: string | null; industry: string | null; description: string | null; operatingModel: string | null; criticality: string | null };
  buildings: { id: string; code: string; name: string; areas: { id: string; code: string; name: string; areaType: string; criticality: string | null; complianceCritical: boolean; status: string; parentAreaId: string | null; servedBy: number; requirements: number; occupancyNow: string | null; scheduleSource: string; compliance: Check[] }[] }[];
  schedules: ScheduleRow[];
}
interface Template { id: string; name: string; profileType: string; companyId: string | null }

const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();

export default async function FacilityPage(props: PageProps<'/facilities/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const [r, t, assets, templates] = await Promise.all([
    api<FacilityContext>(`/api/asset/v1/facilities/${encodeURIComponent(id)}/context`),
    api<Template[]>('/api/asset/v1/area-profile-templates'),
    api<AssetRow[]>(`/api/asset/v1/assets?facilityId=${encodeURIComponent(id)}`),
    api<TemplateRow[]>('/api/asset/v1/templates'),
  ]);
  const related = await relatedConditions(assets.ok ? assets.data.map((a) => a.id) : []);
  const openAlerts = new Map<string, { n: number; critical: boolean }>();
  for (const al of related.alerts.ok ? related.alerts.data : []) {
    const m = openAlerts.get(al.assetId) ?? { n: 0, critical: false };
    openAlerts.set(al.assetId, { n: m.n + 1, critical: m.critical || al.severity === 'CRITICAL' });
  }
  if (!r.ok) return <ApiError result={r} what="facility" />;
  const { facility: f, buildings, schedules } = r.data;
  const editor = hasRole(session, 'SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const scheduler = hasRole(session, 'SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  const assetCreator = hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  return (
    <>
      <PageHeader
        title={`${f.code} · ${f.name}`}
        subtitle={<span>{[f.industry, f.facilityType, f.operatingModel, f.timezone].filter(Boolean).join(' · ')}{f.criticality && <> · criticality <b>{f.criticality}</b></>}</span>}
        action={
          <span className="flex flex-wrap items-center gap-3">
            <Link href="/facilities" className="text-sm text-brand hover:underline">All facilities</Link>
            {editor && (
              <ModalForm triggerLabel="Edit Profile" triggerClassName={ghostButtonCls} plusIcon={false} title={`Edit ${f.code} Profile`} action={saveFacilityProfile.bind(null, id)} submitLabel="Save profile">
                <Field label="Industry"><input name="industry" defaultValue={f.industry ?? ''} className={inputCls} /></Field>
                <Field label="Facility type"><input name="facilityType" defaultValue={f.facilityType ?? ''} className={inputCls} /></Field>
                <Field label="Operating model" hint="e.g. 24/7, office hours Mon–Fri, two shifts"><input name="operatingModel" defaultValue={f.operatingModel ?? ''} className={inputCls} /></Field>
                <Field label="Criticality"><select name="criticality" defaultValue={f.criticality ?? ''} className={inputCls}><option value="">Not assessed</option>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((c) => <option key={c}>{c}</option>)}</select></Field>
                <Field label="Description"><textarea name="description" rows={2} defaultValue={f.description ?? ''} className={inputCls} /></Field>
              </ModalForm>
            )}
          </span>
        }
      />
      <RelatedConditionLinks params={{ facilityId: id }} {...related} className="mb-6" />
      <div className="space-y-6">
          <Card
            title={<>Equipment{assets.ok && <Chip>{assets.data.length}</Chip>}</>}
            action={assetCreator && (templates.ok && templates.data.length > 0 ? (
              <ModalForm
                triggerLabel="Add New Asset"
                title={`Add New Asset to ${f.code}`}
                description="Assets are created from equipment templates. Every limit, setting and OEM value starts unconfigured."
                action={createAsset}
                submitLabel="Create asset"
              >
                <AssetFormFields facilityId={f.id} templates={templates.data} />
              </ModalForm>
            ) : <span className="text-xs text-muted">{templates.ok ? 'No equipment templates yet' : 'Templates unavailable'}</span>)}
          >
            {!assets.ok ? <ApiError result={assets} what="equipment" /> : assets.data.length === 0 ? <Empty>No equipment at this facility yet.</Empty> : (
              <Table head={['Tag', 'Name', 'Type', 'Template', 'Criticality', 'Monitoring', 'Alerts']}>
                {assets.data.map((a) => (
                  <tr key={a.id}>
                    <Td className="whitespace-nowrap font-medium"><Link className="text-brand hover:underline" href={`/assets/${a.id}`}>{a.assetTag}</Link></Td>
                    <Td>{a.name}</Td>
                    <Td>{a.equipmentType}</Td>
                    <Td className="whitespace-nowrap"><span className="mr-1">{a.template.key}@{a.template.version}</span><Badge status={a.template.status} /></Td>
                    <Td>{a.criticality ? <Chip tone={a.criticality === 'CRITICAL' || a.criticality === 'HIGH' ? 'warn' : 'neutral'}>{a.criticality}</Chip> : <span className="text-xs text-muted">not assessed</span>}</Td>
                    <Td>{a.monitoringEnabled ? <Badge status="ONLINE" label="on" /> : <Badge status="UNKNOWN" label="off" />}</Td>
                    <Td>{(() => {
                      const o = openAlerts.get(a.id);
                      return o ? <Link href={`/alerts?assetId=${a.id}`} className="hover:opacity-80"><Badge status={o.critical ? 'CRITICAL' : 'WARNING'} label={`${o.n} open`} /></Link> : <span className="text-xs text-muted">none</span>;
                    })()}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          {buildings.length === 0 ? <Card><Empty>No buildings yet.</Empty></Card> : buildings.map((b) => (
            <Card key={b.id} title={`${b.code} · ${b.name}`} action={editor ? (
              <ModalForm triggerLabel="Add New Area" triggerClassName={smallGhostCls} title={`Add New Area to ${b.code}`} description="Criticality and environmental requirements are set on the area page afterwards (assessed and approved, never assumed)." action={createArea.bind(null, id)} submitLabel="Create area">
                <input type="hidden" name="buildingId" value={b.id} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Code"><input name="code" required placeholder="L2-OR1" className={inputCls} /></Field>
                  <Field label="Name"><input name="name" required placeholder="Operating room 1" className={inputCls} /></Field>
                </div>
                <Field label="Type" hint="e.g. OFFICE, COLD_STORE, CLEANROOM"><input name="areaType" required className={inputCls} /></Field>
                <Field label="Profile template"><select name="contextProfileId" className={inputCls}><option value="">None</option>{t.ok && t.data.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.profileType})</option>)}</select></Field>
                <Field label="Inside another area"><select name="parentAreaId" className={inputCls}><option value="">No</option>{b.areas.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></Field>
                <Field label="What the area is used for"><input name="operationalPurpose" className={inputCls} /></Field>
                <Field label="Activities" hint="Comma separated"><input name="activities" className={inputCls} /></Field>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="complianceCritical" /> Safety- or compliance-critical</label>
              </ModalForm>
            ) : undefined}>
              {b.areas.length === 0 ? <Empty>No areas recorded.</Empty> : (
                <Table head={['Area', 'Type', 'Criticality', 'In use now', 'Served by', 'Requirements', 'Condition']}>
                  {b.areas.map((a) => (
                    <tr key={a.id}>
                      <Td className="font-medium"><Link href={`/areas/${a.id}`} className="text-brand hover:underline">{a.code}</Link><div className="text-xs text-muted">{a.name}</div>{a.complianceCritical && <Chip tone="bad">compliance-critical</Chip>}</Td>
                      <Td>{a.areaType}{a.status !== 'ACTIVE' && <div><Badge status="NOT_EVALUABLE" label={a.status} /></div>}</Td>
                      <Td>{a.criticality ? <Chip tone={a.criticality === 'CRITICAL' || a.criticality === 'HIGH' ? 'warn' : 'neutral'}>{a.criticality}</Chip> : <span className="text-xs text-muted">not assessed</span>}</Td>
                      <Td>{a.occupancyNow ? nice(a.occupancyNow) : <span className="text-xs text-muted">unknown</span>}<div className="text-xs text-muted">{nice(a.scheduleSource)} schedule</div></Td>
                      <Td>{a.servedBy}</Td>
                      <Td>{a.requirements}</Td>
                      <Td>{a.compliance.length === 0 ? <span className="text-xs text-muted">—</span> : a.compliance.map((c) => <div key={c.parameterKey}><Badge status={c.result === 'MET' ? 'PASS' : c.result === 'NOT_MET' ? 'FAIL' : 'NOT_EVALUABLE'} label={`${c.parameterKey} ${nice(c.result)}`} /></div>)}</Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          ))}
          <Card title="Facility and Building Schedules" action={scheduler ? (
            <ScheduleModal
              owners={[{ value: `facilityId:${f.id}`, label: `Whole facility (${f.code})` }, ...buildings.map((b) => ({ value: `buildingId:${b.id}`, label: `Building ${b.code} · ${b.name}` }))]}
              back={`/facilities/${id}`}
              note="A building schedule replaces the facility schedule for that building's areas, unless an area has its own."
              triggerClassName={smallGhostCls}
            />
          ) : undefined}>
            <ScheduleList schedules={schedules} back={`/facilities/${id}`} canEdit={scheduler} ownerLabel={(s) => (s.buildingId ? `Building ${buildings.find((b) => b.id === s.buildingId)?.code ?? '?'}` : 'Facility')} />
            <p className="mt-2 text-xs text-muted">An area uses its own schedule, else its parent area&apos;s, its building&apos;s, then the facility&apos;s. Without any, occupancy is unknown and treated as in use.</p>
          </Card>
      </div>
    </>
  );
}
