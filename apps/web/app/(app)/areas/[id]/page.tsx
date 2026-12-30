import { AlertTriangle, CheckCircle2, CircleHelp, Clock, Gauge, Gem, ShieldAlert, Thermometer, Users } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { TimeAgo } from '@/components/condition-ui';
import { ScheduleList, ScheduleModal, type ScheduleRow } from '@/components/context-ui';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Chip, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { criticalityWords, occupancyWords, qualityWords, scheduleSourceWords } from '@/lib/condition-words';
import { paramWords, unitWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow } from '@/lib/types';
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
interface Reference { id: string; referenceKey: string; title: string }

const words = (s: string) => s.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const u = (x: string) => unitWords(x);
function rangeWords(r: Requirement): string {
  const unit = u(r.unit);
  if (r.targetValue !== null) return `${r.targetValue} ${unit}${r.tolerance !== null ? `, give or take ${r.tolerance}` : ''}`;
  if (r.minValue !== null && r.maxValue !== null) return `Between ${r.minValue} and ${r.maxValue} ${unit}`;
  if (r.minValue !== null) return `At least ${r.minValue} ${unit}`;
  if (r.maxValue !== null) return `No more than ${r.maxValue} ${unit}`;
  return 'No values';
}
const REQ_STATUS: Record<string, string> = { DRAFT: 'Draft', IN_REVIEW: 'Waiting for approval', APPROVED: 'In force', REJECTED: 'Turned down', RETIRED: 'No longer used' };
const WHEN: Record<string, string> = { OCCUPIED: 'When in use', UNOCCUPIED: 'When empty', SETBACK: 'In reduced use' };

function Stat({ icon: Icon, label, children }: { icon: typeof Gem; label: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <p className="flex items-center gap-1.5 text-xs text-muted"><Icon aria-hidden className="h-3.5 w-3.5" />{label}</p>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

export default async function AreaPage(props: PageProps<'/areas/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const [r, references, assets] = await Promise.all([
    api<AreaView>(`/api/asset/v1/areas/${encodeURIComponent(id)}`),
    api<Reference[]>('/api/asset/v1/references'),
    api<AssetRow[]>('/api/asset/v1/assets'),
  ]);
  if (!r.ok) return <ApiError result={r} what="area" />;
  const { area: a, occupancyNow, scheduleSource, indirectlyServedBy, compliance, readings } = r.data;
  const editor = hasRole(session, 'SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const scheduler = hasRole(session, 'SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  const direct = a.servedBy.filter((s) => s.status === 'ACTIVE');
  const refs = references.ok ? references.data : [];
  const facilityAssets = assets.ok ? assets.data.filter((x) => x.facility.code === a.building.facility.code) : [];

  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{words(a.areaType)}</span><span className="text-subtle">in</span>
            <Link href={`/facilities/${a.building.facility.id}`} className="text-brand hover:underline">{a.building.facility.name}</Link><span className="text-subtle">›</span><span>{a.building.name}</span>
            {a.parent && <><span className="text-subtle">›</span><Link href={`/areas/${a.parent.id}`} className="text-brand hover:underline">{a.parent.code}</Link></>}
            <span className="font-mono text-xs text-subtle">{a.code}</span>
          </span>
        }
        action={
          <span className="flex flex-wrap gap-2">
            {hasRole(session, 'HVAC_ENGINEER', 'FACILITY_MANAGER') && (
              <ModalForm triggerLabel="Set Importance" triggerClassName={ghostButtonCls} plusIcon={false} title="How Important Is This Area?" description="Saved as a new assessment; earlier ones stay in the history. Importance can raise the priority of alerts here." action={assessCriticality.bind(null, id)} submitLabel="Save">
                <Field label="Importance"><select name="criticality" defaultValue={a.criticality ?? 'MEDIUM'} className={inputCls}>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((c) => <option key={c} value={c}>{criticalityWords(c)}</option>)}</select></Field>
                <Field label="Why?" hint="What depends on this area, e.g. patients, stored medicines, servers"><textarea name="rationale" required minLength={10} rows={3} className={inputCls} /></Field>
              </ModalForm>
            )}
            {editor && (
              <ModalForm wide triggerLabel="Edit Profile" triggerClassName={ghostButtonCls} plusIcon={false} title={`Edit ${a.name}`} action={updateArea.bind(null, id)} submitLabel="Save">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Name"><input name="name" defaultValue={a.name} className={inputCls} /></Field>
                  <Field label="Department responsible"><input name="responsibleDepartment" defaultValue={a.responsibleDepartment ?? ''} className={inputCls} /></Field>
                </div>
                <Field label="What is it used for?"><input name="operationalPurpose" defaultValue={a.operationalPurpose ?? ''} className={inputCls} /></Field>
                <Field label="Activities" hint="Separated by commas"><input name="activities" defaultValue={a.activities.join(', ')} className={inputCls} /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Products kept here" hint="Separated by commas"><input name="products" defaultValue={a.products.join(', ')} className={inputCls} /></Field>
                  <Field label="Materials kept here" hint="Separated by commas"><input name="materials" defaultValue={a.materials.join(', ')} className={inputCls} /></Field>
                  <Field label="People usually here"><input name="typicalOccupancy" type="number" min={0} defaultValue={a.typicalOccupancy ?? ''} className={inputCls} /></Field>
                  <Field label="Most people at once"><input name="maxOccupancy" type="number" min={0} defaultValue={a.maxOccupancy ?? ''} className={inputCls} /></Field>
                  <Field label="Status"><select name="status" defaultValue={a.status} className={inputCls}><option value="ACTIVE">In use</option><option value="INACTIVE">Not in use</option><option value="DECOMMISSIONED">Closed down</option></select></Field>
                </div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="complianceCritical" defaultChecked={a.complianceCritical} /> Safety or compliance depends on this area</label>
              </ModalForm>
            )}
          </span>
        }
      />
      {a.operationalPurpose && <p className="-mt-2 mb-4 max-w-3xl text-sm text-soft">{a.operationalPurpose}{a.activities.length > 0 && <span className="text-muted"> · {a.activities.join(', ')}</span>}</p>}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon={Gem} label="Importance">
          <p className="text-lg font-semibold">{a.criticality ? criticalityWords(a.criticality) : 'Not assessed'}</p>
          {a.complianceCritical && <p className="inline-flex items-center gap-1 text-xs text-bad"><ShieldAlert aria-hidden className="h-3.5 w-3.5" />Safety or compliance depends on it</p>}
          {a.criticalityHistory.length > 0 && <details className="mt-1"><summary className="cursor-pointer text-xs text-brand">Why, and earlier assessments</summary><ul className="mt-1 space-y-1 text-xs text-muted">{a.criticalityHistory.map((h) => <li key={h.id}><b>{criticalityWords(h.criticality)}</b>, <TimeAgo at={h.assessedAt} />: {h.rationale}</li>)}</ul></details>}
        </Stat>
        <Stat icon={Users} label="Right now">
          <p className="text-lg font-semibold">{occupancyNow ? occupancyWords(occupancyNow) : 'Unknown'}</p>
          <p className="text-xs text-muted">{scheduleSource === 'NONE' ? 'No working hours set, so treated as in use' : `Going by ${scheduleSourceWords(scheduleSource)} working hours`}</p>
        </Stat>
        <Stat icon={Gauge} label="Equipment serving it">
          <p className="text-lg font-semibold">{direct.length}</p>
          {indirectlyServedBy.length > 0 && <p className="text-xs text-muted">and {indirectlyServedBy.length} more further up the system</p>}
        </Stat>
        <Stat icon={Thermometer} label="Conditions right now">
          {compliance.length === 0 ? <p className="text-sm text-muted">No conditions set yet</p> : (
            <ul className="space-y-0.5 text-sm">
              {compliance.map((c) => (
                <li key={c.parameterKey} title={c.explanation} className={`flex items-center gap-1.5 ${c.result === 'MET' ? 'text-ok' : c.result === 'NOT_MET' ? 'text-bad' : 'text-muted'}`}>
                  {c.result === 'MET' ? <CheckCircle2 aria-hidden className="h-4 w-4" /> : c.result === 'NOT_MET' ? <AlertTriangle aria-hidden className="h-4 w-4" /> : <CircleHelp aria-hidden className="h-4 w-4" />}
                  {cap(paramWords(c.parameterKey))}{c.value !== null ? `: ${c.value} ${u(c.unit ?? '')}` : ''}
                  <span className="text-xs">{c.result === 'MET' ? 'OK' : c.result === 'NOT_MET' ? 'out of range' : 'can’t tell'}</span>
                </li>
              ))}
            </ul>
          )}
        </Stat>
      </div>

      <div className="space-y-6">
        <Card title="Equipment Serving This Area" icon={Gauge}>
          {a.servedBy.length === 0 && indirectlyServedBy.length === 0 ? <Empty>No equipment is linked to this area yet. Link it from the equipment&apos;s page, under “Where it is used”.</Empty> : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {a.servedBy.map((s) => (
                <li key={s.id}>
                  <Link href={`/assets/${s.asset.id}`} className={`group block rounded-xl border border-line p-3 transition hover:border-brand/40 ${s.status === 'ACTIVE' ? '' : 'opacity-60'}`}>
                    <p className="font-medium group-hover:text-brand">{s.asset.name}</p>
                    <p className="text-xs text-muted">{s.asset.equipmentType.key} · {s.asset.assetTag}</p>
                    <p className="mt-1.5 text-xs text-soft">{words(s.serviceType)}{s.role ? `, ${s.role.replaceAll('_', ' ').toLowerCase()}` : ''}{s.coverage ? `, ${s.coverage.replaceAll('_', ' ').toLowerCase()}` : ''}{s.status !== 'ACTIVE' && ' · not in use'}</p>
                  </Link>
                </li>
              ))}
              {indirectlyServedBy.map((x) => (
                <li key={x.assetId}>
                  <Link href={`/assets/${x.assetId}`} className="group block rounded-xl border border-dashed border-line p-3 transition hover:border-brand/40">
                    <p className="font-medium group-hover:text-brand">{x.assetTag}</p>
                    <p className="mt-1.5 text-xs text-muted">Further up the system, through {x.path.join(' → ')}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Conditions This Area Needs" icon={Thermometer} action={engineer ? (
          <ModalForm wide triggerLabel="Add New Requirement" triggerClassName={smallGhostCls} title="Add New Condition" description="For example the temperature or humidity the area must be kept at. Take the values from the document you name. It is saved as a draft; another HVAC engineer approves it." action={proposeRequirement.bind(null, id)} submitLabel="Save draft">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="What is measured?" hint="e.g. temperature, humidity, pressure"><input name="parameterKey" required className={inputCls} /></Field>
              <Field label="Unit" hint="e.g. degC, %RH, Pa"><input name="unit" required className={inputCls} /></Field>
            </div>
            <p className="text-xs text-muted">Fill in a range (lowest and highest), or a target with how far it may drift.</p>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Lowest"><input name="minValue" type="number" step="any" className={inputCls} /></Field>
              <Field label="Highest"><input name="maxValue" type="number" step="any" className={inputCls} /></Field>
              <Field label="Target"><input name="targetValue" type="number" step="any" className={inputCls} /></Field>
              <Field label="Give or take"><input name="tolerance" type="number" step="any" className={inputCls} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="When does it apply?"><select name="occupancyState" className={inputCls}><option value="">Always</option><option value="OCCUPIED">When in use</option><option value="UNOCCUPIED">When empty</option><option value="SETBACK">In reduced use</option></select></Field>
              <Field label="Where do the values come from?" hint="Add documents under Engineering → Approvals → Sources">
                <select name="sourceReferenceIds" required defaultValue="" className={inputCls}><option value="" disabled>{refs.length ? 'Choose a document' : 'No documents yet'}</option>{refs.map((x) => <option key={x.id} value={x.id}>{x.title ?? x.referenceKey}</option>)}</select>
              </Field>
            </div>
            <Field label="Why these values?" hint="Optional"><input name="rationale" className={inputCls} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Equipment whose sensor checks it" hint="Optional"><select name="monitoredAssetId" className={inputCls}><option value="">None</option>{facilityAssets.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.assetTag})</option>)}</select></Field>
              <Field label="Which of its readings" hint="Optional, e.g. ahu.supply_air.temperature"><input name="monitoredParameterKey" className={inputCls} /></Field>
            </div>
          </ModalForm>
        ) : undefined}>
          <p className="mb-3 text-sm text-soft">What the area must be kept within, such as temperature or humidity. Each comes from a named document (a client specification, standard or regulation) and is approved by a second HVAC engineer.</p>
          {a.environmental.length === 0 ? <Empty>No conditions set yet.</Empty> : (
            <ul className="divide-y divide-line">
              {a.environmental.map((q) => (
                <li key={q.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{cap(paramWords(q.parameterKey))}: <span className="font-normal">{rangeWords(q)}</span></p>
                    <p className="text-xs text-muted">{q.occupancyState ? WHEN[q.occupancyState] ?? words(q.occupancyState) : 'Always'} · version {q.version}{q.rationale ? ` · ${q.rationale}` : ''}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge status={q.status === 'APPROVED' ? 'APPROVED' : q.status} label={REQ_STATUS[q.status] ?? words(q.status)} />
                    {engineer && q.status === 'DRAFT' && <ActionForm action={requirementAction.bind(null, id, q.id, 'submit')} submitLabel="Send for approval" submitClassName={smallGhostCls} />}
                    {engineer && q.status === 'IN_REVIEW' && q.createdBy !== session.userId && (
                      <>
                        <ActionForm action={requirementAction.bind(null, id, q.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallButtonCls} />
                        <ModalForm triggerLabel="Turn down" plusIcon={false} triggerClassName={smallGhostCls} title="Turn Down This Condition" action={requirementAction.bind(null, id, q.id, 'REJECTED')} submitLabel="Turn down">
                          <Field label="What needs to change?"><textarea name="comment" required minLength={10} rows={3} className={inputCls} /></Field>
                        </ModalForm>
                      </>
                    )}
                    {engineer && q.status === 'IN_REVIEW' && q.createdBy === session.userId && <span className="text-xs text-muted">Another engineer approves it</span>}
                    {engineer && q.status === 'APPROVED' && (
                      <ModalForm triggerLabel="Stop using" plusIcon={false} triggerClassName={smallGhostCls} title="Stop Using This Condition" description="It stays in the history but is no longer checked." action={requirementAction.bind(null, id, q.id, 'retire')} submitLabel="Stop using">
                        <Field label="Why?"><textarea name="reason" required minLength={10} rows={3} className={inputCls} /></Field>
                      </ModalForm>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Readings Taken Here" icon={Thermometer} action={hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER') ? (
          <ModalForm triggerLabel="Add New Reading" triggerClassName={smallGhostCls} title="Add New Reading" description="A reading taken in the area, for example with a handheld thermometer." action={recordAreaReading.bind(null, id)} submitLabel="Save reading">
            <div className="grid grid-cols-2 gap-3">
              <Field label="What was measured?" hint="e.g. temperature"><input name="parameterKey" required className={inputCls} /></Field>
              <Field label="Instrument used" hint="Optional"><input name="instrumentRef" className={inputCls} /></Field>
              <Field label="Value"><input name="value" type="number" step="any" required className={inputCls} /></Field>
              <Field label="Unit" hint="e.g. degC"><input name="unit" required className={inputCls} /></Field>
              <Field label="How reliable is it?"><select name="quality" className={inputCls}><option value="GOOD">Good</option><option value="UNCERTAIN">Not sure</option><option value="BAD">Poor</option></select></Field>
              <Field label="When" hint="Leave empty for now"><input name="measuredAt" type="datetime-local" className={inputCls} /></Field>
            </div>
            <details>
              <summary className="cursor-pointer text-xs text-brand">Link to a maintenance record (optional)</summary>
              <div className="mt-2"><Field label="Maintenance record id"><input name="assuranceRecordId" className={inputCls} /></Field></div>
            </details>
          </ModalForm>
        ) : undefined}>
          {readings.length === 0 ? <Empty>No readings yet.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {readings.slice(0, 30).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span><span className="font-medium">{cap(paramWords(m.parameterKey))}: {m.value} {u(m.unit)}</span>{m.quality !== 'GOOD' && <span className="ml-2 text-xs text-warn">{qualityWords(m.quality).toLowerCase()} reading</span>}</span>
                  <span className="text-xs text-muted">{m.source.replaceAll('_', ' ').toLowerCase()} · <span title={fmtDate(m.measuredAt)}><TimeAgo at={m.measuredAt} /></span>{m.assuranceRecordId && <> · <Link href={`/records/${m.assuranceRecordId}/outcome`} className="text-brand hover:underline">maintenance record</Link></>}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Working Hours" icon={Clock} action={scheduler ? <ScheduleModal owner={{ kind: 'areaId', id }} back={`/areas/${id}`} triggerClassName={smallGhostCls} note="This area's own hours replace its building's and site's." /> : undefined}>
          {a.schedules.length === 0 && scheduleSource !== 'NONE' && <p className="mb-2 text-sm text-soft">This area has no hours of its own, so it follows {scheduleSourceWords(scheduleSource)} hours.</p>}
          <ScheduleList schedules={a.schedules} back={`/areas/${id}`} canEdit={scheduler} />
        </Card>
        {a.children.length > 0 && (
          <Card title="Areas Inside This One">
            <ul className="flex flex-wrap gap-2">{a.children.map((c) => <li key={c.id}><Link href={`/areas/${c.id}`} className="inline-flex"><Chip tone="brand">{c.name}</Chip></Link></li>)}</ul>
          </Card>
        )}
      </div>
    </>
  );
}
