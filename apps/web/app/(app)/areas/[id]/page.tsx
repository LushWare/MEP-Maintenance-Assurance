import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ScheduleForm, ScheduleList, type ScheduleRow } from '@/components/context-ui';
import { ApiError, Badge, Card, Chip, dangerButtonCls, Empty, Field, fmtDate, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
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
        subtitle={<span>{a.areaType} in <Link href={`/facilities/${a.building.facility.id}`} className="text-brand hover:underline">{a.building.facility.code}</Link> / {a.building.code}{a.parent ? <> / <Link href={`/areas/${a.parent.id}`} className="text-brand hover:underline">{a.parent.code}</Link></> : null}{a.contextProfile ? ` · profile ${a.contextProfile.name}` : ''}</span>}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card><p className="text-xs uppercase tracking-wide text-muted">Criticality</p><p className="mt-2 font-semibold">{a.criticality ?? 'Not assessed'}</p>{a.complianceCritical && <Chip tone="bad">safety / compliance-critical</Chip>}</Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">In use now</p><p className="mt-2 font-semibold">{occupancyNow ? nice(occupancyNow) : 'Unknown'}</p><p className="text-xs text-muted">{nice(scheduleSource)} schedule · {a.building.facility.timezone}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Served by</p><p className="mt-2 font-semibold">{a.servedBy.filter((s) => s.status === 'ACTIVE').length} directly · {indirectlyServedBy.length} upstream</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Condition</p><div className="mt-2 flex flex-wrap gap-1">{compliance.length === 0 ? <span className="text-sm text-muted">No approved requirement</span> : compliance.map((c) => <Badge key={c.parameterKey} status={c.result === 'MET' ? 'PASS' : c.result === 'NOT_MET' ? 'FAIL' : 'NOT_EVALUABLE'} label={`${c.parameterKey} ${nice(c.result)}`} title={c.explanation} />)}</div></Card>
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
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

          <Card title="Environmental Requirements">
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
            {engineer && (
              <details className="mt-3"><summary className="cursor-pointer text-sm text-brand">Propose a requirement</summary>
                <ActionForm action={proposeRequirement.bind(null, id)} submitLabel="Save draft" className="mt-2 space-y-2">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <input name="parameterKey" required placeholder="Parameter, e.g. temperature" className={inputCls} /><input name="unit" required placeholder="Unit, e.g. degC" className={inputCls} />
                    <input name="minValue" type="number" step="any" placeholder="Minimum" className={inputCls} /><input name="maxValue" type="number" step="any" placeholder="Maximum" className={inputCls} />
                    <input name="targetValue" type="number" step="any" placeholder="Target" className={inputCls} /><input name="tolerance" type="number" step="any" placeholder="± tolerance" className={inputCls} />
                    <select name="occupancyState" className={inputCls}><option value="">Always</option><option value="OCCUPIED">When occupied</option><option value="UNOCCUPIED">When unoccupied</option><option value="SETBACK">Setback</option></select>
                  </div>
                  <input name="sourceReferenceIds" required placeholder="Source reference ids, comma separated (Engineering approvals → references)" className={`${inputCls} w-full`} />
                  <input name="rationale" placeholder="Rationale" className={`${inputCls} w-full`} />
                  <div className="grid grid-cols-2 gap-2"><input name="monitoredAssetId" placeholder="Monitored asset id (optional)" className={inputCls} /><input name="monitoredParameterKey" placeholder="Its parameter key" className={inputCls} /></div>
                </ActionForm>
              </details>
            )}
          </Card>

          <Card title="Area Readings">
            {readings.length === 0 ? <Empty>No readings yet.</Empty> : (
              <Table head={['When', 'Parameter', 'Value', 'Quality', 'Source', 'Record']}>
                {readings.slice(0, 30).map((m) => <tr key={m.id}><Td className="text-xs">{fmtDate(m.measuredAt)}</Td><Td>{m.parameterKey}</Td><Td>{m.value} {m.unit}</Td><Td><Badge status={m.quality} /></Td><Td>{nice(m.source)}</Td><Td>{m.assuranceRecordId ? <Link href={`/records/${m.assuranceRecordId}/outcome`} className="text-brand hover:underline">record</Link> : '—'}</Td></tr>)}
              </Table>
            )}
            {hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER') && (
              <details className="mt-3"><summary className="cursor-pointer text-sm text-brand">Record a reading</summary>
                <ActionForm action={recordAreaReading.bind(null, id)} submitLabel="Record" className="mt-2 space-y-2" submitClassName={smallGhostCls}>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <input name="parameterKey" required placeholder="Parameter" className={inputCls} /><input name="value" type="number" step="any" required placeholder="Value" className={inputCls} />
                    <input name="unit" required placeholder="Unit" className={inputCls} /><select name="quality" className={inputCls}><option value="GOOD">Good</option><option value="UNCERTAIN">Uncertain</option><option value="BAD">Bad</option></select>
                    <input name="measuredAt" type="datetime-local" className={inputCls} /><input name="assuranceRecordId" placeholder="Assurance record id (optional)" className={inputCls} /><input name="instrumentRef" placeholder="Instrument" className={inputCls} />
                  </div>
                </ActionForm>
              </details>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Area Schedules">
            <ScheduleList schedules={a.schedules} back={`/areas/${id}`} canEdit={scheduler} />
            {scheduler && <details className="mt-3"><summary className="cursor-pointer text-sm text-brand">Add a schedule for this area</summary><div className="mt-2"><ScheduleForm owner={{ kind: 'areaId', id }} back={`/areas/${id}`} /></div></details>}
          </Card>
          {hasRole(session, 'HVAC_ENGINEER', 'FACILITY_MANAGER') && (
            <Card title="Assess Criticality">
              <ActionForm action={assessCriticality.bind(null, id)} submitLabel="Record assessment" className="space-y-2" submitClassName={smallGhostCls}>
                <select name="criticality" defaultValue={a.criticality ?? 'MEDIUM'} className={inputCls}>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((c) => <option key={c}>{c}</option>)}</select>
                <textarea name="rationale" required minLength={10} rows={2} placeholder="Rationale: what depends on this area" className={`${inputCls} w-full`} />
              </ActionForm>
              {a.criticalityHistory.length > 0 && <ul className="mt-3 space-y-1 text-xs text-muted">{a.criticalityHistory.map((h) => <li key={h.id}><b>{h.criticality}</b> · {fmtDate(h.assessedAt)}: {h.rationale}</li>)}</ul>}
            </Card>
          )}
          {editor && (
            <Card title="Area Profile">
              <ActionForm action={updateArea.bind(null, id)} submitLabel="Save" className="space-y-2" submitClassName={smallGhostCls}>
                <Field label="Name"><input name="name" defaultValue={a.name} className={inputCls} /></Field>
                <Field label="Purpose"><input name="operationalPurpose" defaultValue={a.operationalPurpose ?? ''} className={inputCls} /></Field>
                <Field label="Activities" hint="comma separated"><input name="activities" defaultValue={a.activities.join(', ')} className={inputCls} /></Field>
                <Field label="Products"><input name="products" defaultValue={a.products.join(', ')} className={inputCls} /></Field>
                <Field label="Materials"><input name="materials" defaultValue={a.materials.join(', ')} className={inputCls} /></Field>
                <div className="grid grid-cols-2 gap-2"><Field label="Typical occupancy"><input name="typicalOccupancy" type="number" min={0} defaultValue={a.typicalOccupancy ?? ''} className={inputCls} /></Field><Field label="Maximum"><input name="maxOccupancy" type="number" min={0} defaultValue={a.maxOccupancy ?? ''} className={inputCls} /></Field></div>
                <Field label="Responsible department"><input name="responsibleDepartment" defaultValue={a.responsibleDepartment ?? ''} className={inputCls} /></Field>
                <Field label="Status"><select name="status" defaultValue={a.status} className={inputCls}><option>ACTIVE</option><option>INACTIVE</option><option>DECOMMISSIONED</option></select></Field>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="complianceCritical" defaultChecked={a.complianceCritical} /> Safety- or compliance-critical</label>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
