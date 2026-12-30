import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ScheduleList, ScheduleModal, type ScheduleRow } from '@/components/context-ui';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Chip, dangerButtonCls, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { assessCriticality, proposeRequirement, recordAreaReading, requirementAction, updateArea } from '../../facilities/context-actions';

export const metadata = { title: 'Area' };

interface Requirement { id: string; parameterKey: string; unit: string; minValue: number | null; maxValue: number | null; targetValue: number | null; tolerance: number | null; occupancyState: string | null; version: number; status: string; rationale: string | null; sourceReferenceIds: string[]; createdBy: string | null; approvedBy: string | null; approvedAt: string | null }
interface AreaView {
  area: {
    id: string; code: string; name: string; areaType: string; floor: string | null; operationalPurpose: string | null; description: string | null; activities: string[]; products: string[]; materials: string[];
    occupancyType: string | null; typicalOccupancy: number | null; maxOccupancy: number | null; responsibleDepartment: string | null; complianceCritical: boolean; status: string; criticality: string | null;
    building: { id: string; code: string; name: string; facility: { id: string; code: string; name: string; timezone: string } };
    parent: { id: string; code: string } | null; children: { id: string; code: string; name: string }[]; contextProfile: { name: string; profileType: string } | null;
    servedBy: { id: string; serviceType: string; role: string | null; coverage: string | null; status: string; asset: { id: string; assetTag: string; name: string; status: string; equipmentType: { key: string } } }[];
    environmental: Requirement[]; schedules: ScheduleRow[]; criticalityHistory: { id: string; criticality: string; rationale: string; assessedBy: string; assessedAt: string }[];
  };
  occupancyNow: string | null; scheduleSource: string;
  indirectlyServedBy: { assetId: string; assetTag: string; path: string[] }[];
  compliance: { parameterKey: string; result: string; value: number | null; unit: string | null; explanation: string }[];
  readings: { id: string; parameterKey: string; value: number; unit: string; quality: string; source: string; measuredAt: string; assuranceRecordId: string | null }[];
}

const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();
const range = (r: Requirement) => [r.minValue !== null ? `≥ ${r.minValue}` : null, r.maxValue !== null ? `≤ ${r.maxValue}` : null, r.targetValue !== null ? `target ${r.targetValue}${r.tolerance !== null ? ` ± ${r.tolerance}` : ''}` : null].filter(Boolean).join(', ') + ` ${r.unit}`;

export default async function AreaPage(props: PageProps<'/areas/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<AreaView>(`/api/asset/v1/areas/${encodeURIComponent(id)}`);
  if (!r.ok) return <ApiError result={r} what="area" />;
  const { area: a, occupancyNow, scheduleSource, indirectlyServedBy, compliance, readings } = r.data;
  const editor = hasRole(session, 'SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const scheduler = hasRole(session, 'SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  return (
    <>
      <PageHeader
        title={`${a.code} · ${a.name}`}
        action={
          <span className="flex flex-wrap gap-2">
            {hasRole(session, 'HVAC_ENGINEER', 'FACILITY_MANAGER') && (
              <ModalForm triggerLabel="Assess Criticality" triggerClassName={ghostButtonCls} plusIcon={false} title="Assess Criticality" description="Recorded as a new assessment; earlier ones stay in the history." action={assessCriticality.bind(null, id)} submitLabel="Record assessment">
                <Field label="Criticality"><select name="criticality" defaultValue={a.criticality ?? 'MEDIUM'} className={inputCls}>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((c) => <option key={c}>{c}</option>)}</select></Field>
                <Field label="Rationale" hint="What depends on this area"><textarea name="rationale" required minLength={10} rows={3} className={inputCls} /></Field>
              </ModalForm>
            )}
            {editor && (
              <ModalForm wide triggerLabel="Edit Profile" triggerClassName={ghostButtonCls} plusIcon={false} title={`Edit ${a.code} Profile`} action={updateArea.bind(null, id)} submitLabel="Save">
                <Field label="Name"><input name="name" defaultValue={a.name} className={inputCls} /></Field>
                <Field label="Purpose"><input name="operationalPurpose" defaultValue={a.operationalPurpose ?? ''} className={inputCls} /></Field>
                <Field label="Activities" hint="comma separated"><input name="activities" defaultValue={a.activities.join(', ')} className={inputCls} /></Field>
                <Field label="Products"><input name="products" defaultValue={a.products.join(', ')} className={inputCls} /></Field>
                <Field label="Materials"><input name="materials" defaultValue={a.materials.join(', ')} className={inputCls} /></Field>
                <div className="grid grid-cols-2 gap-2"><Field label="Typical occupancy"><input name="typicalOccupancy" type="number" min={0} defaultValue={a.typicalOccupancy ?? ''} className={inputCls} /></Field><Field label="Maximum"><input name="maxOccupancy" type="number" min={0} defaultValue={a.maxOccupancy ?? ''} className={inputCls} /></Field></div>
                <Field label="Responsible department"><input name="responsibleDepartment" defaultValue={a.responsibleDepartment ?? ''} className={inputCls} /></Field>
                <Field label="Status"><select name="status" defaultValue={a.status} className={inputCls}><option>ACTIVE</option><option>INACTIVE</option><option>DECOMMISSIONED</option></select></Field>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="complianceCritical" defaultChecked={a.complianceCritical} /> Safety- or compliance-critical</label>
              </ModalForm>
            )}
          </span>
        }
        subtitle={<span>{a.areaType} in <Link href={`/facilities/${a.building.facility.id}`} className="text-brand hover:underline">{a.building.facility.code}</Link> / {a.building.code}{a.parent ? <> / <Link href={`/areas/${a.parent.id}`} className="text-brand hover:underline">{a.parent.code}</Link></> : null}{a.contextProfile ? ` · profile ${a.contextProfile.name}` : ''}</span>}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card><p className="text-xs uppercase tracking-wide text-muted">Criticality</p><p className="mt-2 font-semibold">{a.criticality ?? 'Not assessed'}</p>{a.complianceCritical && <Chip tone="bad">safety / compliance-critical</Chip>}{a.criticalityHistory.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-xs text-brand">Assessment history</summary>{<ul className="mt-1 space-y-1 text-xs text-muted">{a.criticalityHistory.map((h) => <li key={h.id}><b>{h.criticality}</b> · {fmtDate(h.assessedAt)}: {h.rationale}</li>)}</ul>}</details>}</Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">In use now</p><p className="mt-2 font-semibold">{occupancyNow ? nice(occupancyNow) : 'Unknown'}</p><p className="text-xs text-muted">{nice(scheduleSource)} schedule · {a.building.facility.timezone}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Served by</p><p className="mt-2 font-semibold">{a.servedBy.filter((s) => s.status === 'ACTIVE').length} directly · {indirectlyServedBy.length} upstream</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Condition</p><div className="mt-2 flex flex-wrap gap-1">{compliance.length === 0 ? <span className="text-sm text-muted">No approved requirement</span> : compliance.map((c) => <Badge key={c.parameterKey} status={c.result === 'MET' ? 'PASS' : c.result === 'NOT_MET' ? 'FAIL' : 'NOT_EVALUABLE'} label={`${c.parameterKey} ${nice(c.result)}`} title={c.explanation} />)}</div></Card>
      </div>
      <div>
        <div className="space-y-6">
          <Card title="Equipment Serving the Area">
            {a.servedBy.length === 0 && indirectlyServedBy.length === 0 ? <Empty>No equipment is linked to this area. Link it from the equipment&apos;s context page.</Empty> : (
              <Table head={['Equipment', 'Service', 'Role', 'Status']}>
                {a.servedBy.map((s) => (
                  <tr key={s.id}><Td className="font-medium"><Link href={`/assets/${s.asset.id}/context`} className="text-brand hover:underline">{s.asset.assetTag}</Link><div className="text-xs text-muted">{s.asset.equipmentType.key} · {s.asset.name}</div></Td><Td>{s.serviceType}{s.coverage ? ` (${nice(s.coverage)})` : ''}</Td><Td>{s.role ? nice(s.role) : '—'}</Td><Td><Badge status={s.status === 'ACTIVE' ? 'APPROVED' : 'NOT_EVALUABLE'} label={s.status} /></Td></tr>
                ))}
                {indirectlyServedBy.map((u) => (
                  <tr key={u.assetId}><Td className="font-medium"><Link href={`/assets/${u.assetId}/context`} className="text-brand hover:underline">{u.assetTag}</Link></Td><Td className="text-xs text-muted">upstream: {u.path.join(' → ')}</Td><Td>—</Td><Td>—</Td></tr>
                ))}
              </Table>
            )}
          </Card>

          <Card title="Environmental Requirements" action={engineer ? (
            <ModalForm wide triggerLabel="Add New Requirement" triggerClassName={smallGhostCls} title="Add New Environmental Requirement" description="Saved as a draft. Submit it from the list; another HVAC engineer approves it. Take every value from the cited source." action={proposeRequirement.bind(null, id)} submitLabel="Save draft">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Parameter" hint="e.g. temperature, humidity"><input name="parameterKey" required className={inputCls} /></Field>
                <Field label="Unit" hint="e.g. degC, %RH"><input name="unit" required className={inputCls} /></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Minimum"><input name="minValue" type="number" step="any" className={inputCls} /></Field>
                <Field label="Maximum"><input name="maxValue" type="number" step="any" className={inputCls} /></Field>
                <Field label="Target"><input name="targetValue" type="number" step="any" className={inputCls} /></Field>
                <Field label="± Tolerance"><input name="tolerance" type="number" step="any" className={inputCls} /></Field>
              </div>
              <Field label="Applies"><select name="occupancyState" className={inputCls}><option value="">Always</option><option value="OCCUPIED">When occupied</option><option value="UNOCCUPIED">When unoccupied</option><option value="SETBACK">On setback</option></select></Field>
              <Field label="Source reference ids" hint="Comma separated, from Engineering → Approvals → Sources"><input name="sourceReferenceIds" required className={inputCls} /></Field>
              <Field label="Rationale"><input name="rationale" className={inputCls} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Monitored asset id (optional)"><input name="monitoredAssetId" className={inputCls} /></Field>
                <Field label="Its parameter key"><input name="monitoredParameterKey" className={inputCls} /></Field>
              </div>
            </ModalForm>
          ) : undefined}>
            <p className="mb-3 text-xs text-muted">Approved conditions the area must be kept within, each from a cited source (client specification, standard, regulation, product data). Proposed by one HVAC engineer, approved by another. Nothing is assumed.</p>
            {a.environmental.length === 0 ? <Empty>No requirement recorded.</Empty> : (
              <Table head={['Parameter', 'Requirement', 'When', 'Version', 'Status', '']}>
                {a.environmental.map((q) => (
                  <tr key={q.id}>
                    <Td className="font-medium">{q.parameterKey}</Td>
                    <Td>{range(q)}{q.rationale && <div className="text-xs text-muted">{q.rationale}</div>}</Td>
                    <Td>{q.occupancyState ? nice(q.occupancyState) : 'always'}</Td>
                    <Td>v{q.version}</Td>
                    <Td><Badge status={q.status} /></Td>
                    <Td>
                      {engineer && q.status === 'DRAFT' && <ActionForm action={requirementAction.bind(null, id, q.id, 'submit')} submitLabel="Submit" submitClassName={smallGhostCls} />}
                      {engineer && q.status === 'IN_REVIEW' && q.createdBy !== session.userId && (
                        <div className="space-y-1">
                          <ActionForm action={requirementAction.bind(null, id, q.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallGhostCls} />
                          <ActionForm action={requirementAction.bind(null, id, q.id, 'REJECTED')} submitLabel="Reject" submitClassName={smallGhostCls}><input name="comment" required minLength={10} placeholder="Why" className={`${inputCls} mb-1`} /></ActionForm>
                        </div>
                      )}
                      {engineer && q.status === 'APPROVED' && <ActionForm action={requirementAction.bind(null, id, q.id, 'retire')} submitLabel="Retire" submitClassName={dangerButtonCls}><input name="reason" required minLength={10} placeholder="Why" className={`${inputCls} mb-1`} /></ActionForm>}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card title="Area Readings" action={hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER') ? (
            <ModalForm triggerLabel="Add New Reading" triggerClassName={smallGhostCls} title="Add New Area Reading" description="A reading taken in the area, for example with a handheld instrument." action={recordAreaReading.bind(null, id)} submitLabel="Record reading">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Parameter"><input name="parameterKey" required className={inputCls} /></Field>
                <Field label="Value"><input name="value" type="number" step="any" required className={inputCls} /></Field>
                <Field label="Unit"><input name="unit" required className={inputCls} /></Field>
                <Field label="Quality"><select name="quality" className={inputCls}><option value="GOOD">Good</option><option value="UNCERTAIN">Uncertain</option><option value="BAD">Bad</option></select></Field>
                <Field label="Taken at" hint="Blank means now"><input name="measuredAt" type="datetime-local" className={inputCls} /></Field>
                <Field label="Instrument"><input name="instrumentRef" className={inputCls} /></Field>
              </div>
              <Field label="Assurance record id (optional)"><input name="assuranceRecordId" className={inputCls} /></Field>
            </ModalForm>
          ) : undefined}>
            {readings.length === 0 ? <Empty>No readings yet.</Empty> : (
              <Table head={['When', 'Parameter', 'Value', 'Quality', 'Source', 'Record']}>
                {readings.slice(0, 30).map((m) => <tr key={m.id}><Td className="text-xs">{fmtDate(m.measuredAt)}</Td><Td>{m.parameterKey}</Td><Td>{m.value} {m.unit}</Td><Td><Badge status={m.quality} /></Td><Td>{nice(m.source)}</Td><Td>{m.assuranceRecordId ? <Link href={`/records/${m.assuranceRecordId}/outcome`} className="text-brand hover:underline">record</Link> : '—'}</Td></tr>)}
              </Table>
            )}
          </Card>
          <Card title="Area Schedules" action={scheduler ? <ScheduleModal owner={{ kind: 'areaId', id }} back={`/areas/${id}`} triggerClassName={smallGhostCls} note="This area's own schedule replaces its building's and facility's." /> : undefined}>
            <ScheduleList schedules={a.schedules} back={`/areas/${id}`} canEdit={scheduler} />
          </Card>
        </div>
      </div>
    </>
  );
}
