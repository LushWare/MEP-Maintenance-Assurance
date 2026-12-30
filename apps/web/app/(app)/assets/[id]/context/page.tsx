import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { ClassificationBadge } from '@/components/outcome-ui';
import { ApiError, Badge, Card, Chip, Empty, fmtDate, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { addDependency, endDependency, endLink, linkArea } from '../../../facilities/context-actions';

export const metadata = { title: 'Equipment Context' };

type Sev = 'INFO' | 'WARNING' | 'CRITICAL';
interface AssetCtx {
  asset: { id: string; assetTag: string; name: string; facilityId: string; status: string; criticality: string | null; equipmentType: { key: string; name: string } };
  serves: { id: string; serviceType: string; role: string | null; coverage: string | null; status: string; live: boolean; area: { id: string; code: string; name: string; areaType: string; criticality: string | null } }[];
  dependsOn: { id: string; dependencyType: string; status: string; live: boolean; upstream: { id: string; assetTag: string; name: string } }[];
  supplies: { id: string; dependencyType: string; status: string; live: boolean; downstream: { id: string; assetTag: string; name: string } }[];
  affectedAreas: { areaId: string; code: string; name: string; criticality: string | null; complianceCritical: boolean; relation: string; path: string[]; serviceTypes: string[]; alternativeServers: string[] }[];
  impact: { impact: string; allInactive: boolean; complianceCritical: boolean; backupDeclared: boolean; reasons: string[]; areas: { areaId: string; occupancy: string | null; active: boolean; impact: string }[] };
  policy: { version: number } | null;
}
interface Evaluation { priority: { priority: string; baseline: string; policyApplied: boolean; reasons: string[] } | null }
interface History { records: { id: string; recordNumber: string; procedure: { title: string }; createdAt: string; classification: string | null; finalOutcome: string | null; overridden: boolean; reopened: boolean; openExceptions: number }[] }
interface AreaOpt { id: string; code: string; name: string; building: { code: string; facilityId: string } }
interface AssetOpt { id: string; assetTag: string; name: string }

const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();

export default async function AssetContextPage(props: PageProps<'/assets/[id]/context'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const e = encodeURIComponent(id);
  const r = await api<AssetCtx>(`/api/asset/v1/assets/${e}/context`);
  if (!r.ok) return <ApiError result={r} what="equipment context" />;
  const c = r.data;
  const sevs: Sev[] = ['INFO', 'WARNING', 'CRITICAL'];
  const [evals, hist, areas, assets] = await Promise.all([
    Promise.all(sevs.map((s) => api<Evaluation>(`/api/asset/v1/assets/${e}/context-evaluation?severity=${s}`))),
    api<History>(`/api/assurance/v1/outcome-assurance/assets/${e}`),
    api<AreaOpt[]>(`/api/asset/v1/areas?facilityId=${encodeURIComponent(c.asset.facilityId)}`),
    api<AssetOpt[]>('/api/asset/v1/assets'),
  ]);
  const editor = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  return (
    <>
      <PageHeader
        title={`${c.asset.assetTag}: Operating Context`}
        subtitle={`${c.asset.equipmentType.name} · ${c.asset.name}${c.asset.criticality ? ` · criticality ${c.asset.criticality}` : ''}. What this equipment serves and depends on, the areas a fault would affect, and what that means for priority now.`}
        action={<Link href={`/assets/${id}`} className="text-sm text-brand hover:underline">Equipment details</Link>}
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Areas Affected Now">
            {c.affectedAreas.length === 0 ? <Empty>No area is recorded as served by this equipment or anything it supplies.</Empty> : (
              <Table head={['Area', 'How', 'Criticality', 'In use now', 'Impact', 'Alternative supply']}>
                {c.affectedAreas.map((a) => {
                  const i = c.impact.areas.find((x) => x.areaId === a.areaId);
                  return (
                    <tr key={a.areaId}>
                      <Td className="font-medium"><Link href={`/areas/${a.areaId}`} className="text-brand hover:underline">{a.code}</Link><div className="text-xs text-muted">{a.name}</div>{a.complianceCritical && <Chip tone="bad">compliance-critical</Chip>}</Td>
                      <Td>{a.relation === 'DIRECT' ? 'Directly' : 'Through'} {a.relation === 'INDIRECT' && <div className="text-xs text-muted">{a.path.join(' → ')}</div>}<div className="text-xs text-muted">{a.serviceTypes.join(', ')}</div></Td>
                      <Td>{a.criticality ?? <span className="text-xs text-muted">not assessed</span>}</Td>
                      <Td>{i?.occupancy ? nice(i.occupancy) : <span className="text-xs text-muted">unknown{i?.active ? ' (treated as in use)' : ''}</span>}</Td>
                      <Td>{i ? nice(i.impact) : '—'}</Td>
                      <Td className="text-xs">{a.alternativeServers.length ? a.alternativeServers.join(', ') : 'none declared'}</Td>
                    </tr>
                  );
                })}
              </Table>
            )}
            <ul className="mt-3 list-disc pl-5 text-xs text-muted">{c.impact.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
          </Card>

          <Card title="What a Condition Here Would Mean">
            <p className="mb-3 text-xs text-muted">Contextual priority beside technical severity (which never changes). {c.policy ? `Context priority policy v${c.policy.version} applies.` : 'No approved context priority policy: priority follows severity only.'}</p>
            <Table head={['Technical severity', 'Contextual priority', 'Why']}>
              {sevs.map((s, k) => {
                const ev = evals[k]!;
                return (
                  <tr key={s}>
                    <Td><Badge status={s === 'INFO' ? 'NOT_EVALUABLE' : s} label={s} /></Td>
                    <Td className="font-semibold">{ev.ok && ev.data.priority ? ev.data.priority.priority : '—'}</Td>
                    <Td className="text-xs text-soft">{ev.ok && ev.data.priority ? ev.data.priority.reasons.join('; ') : ev.ok ? '' : ev.message}</Td>
                  </tr>
                );
              })}
            </Table>
          </Card>

          <Card title="Assurance History">
            {!hist.ok ? <ApiError result={hist} what="assurance history" /> : hist.data.records.length === 0 ? <Empty>No assurance records yet.</Empty> : (
              <Table head={['Record', 'Procedure', 'Classification', 'Final', 'Opened']}>
                {hist.data.records.map((h) => (
                  <tr key={h.id}>
                    <Td className="font-medium"><Link href={`/records/${h.id}/outcome`} className="text-brand hover:underline">{h.recordNumber}</Link>{h.reopened && <div><Chip>reopened</Chip></div>}</Td>
                    <Td>{h.procedure.title}</Td>
                    <Td><ClassificationBadge value={h.classification} /></Td>
                    <Td>{h.finalOutcome ? <Badge status={h.finalOutcome} /> : '—'}{h.overridden && <div className="text-xs text-muted">engineering override</div>}</Td>
                    <Td className="text-xs">{fmtDate(h.createdAt)}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Serves" action={editor ? (
            <ModalForm triggerLabel="Add New Area" triggerClassName={smallGhostCls} title="Link an Area This Equipment Serves" description="Which area it serves, with what, and in what role." action={linkArea.bind(null, id)} submitLabel="Link area">
              <label className="block text-sm"><span className="font-medium">Area</span><select name="areaId" required className={`${inputCls} mt-1.5`}>{areas.ok && areas.data.map((a) => <option key={a.id} value={a.id}>{a.building.code} / {a.code} · {a.name}</option>)}</select></label>
              <label className="block text-sm"><span className="font-medium">Service</span><input name="serviceType" required placeholder="e.g. COOLING, VENTILATION" className={`${inputCls} mt-1.5`} /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-sm"><span className="font-medium">Role</span><select name="role" className={`${inputCls} mt-1.5`}><option value="">Not stated</option><option value="PRIMARY">Primary</option><option value="BACKUP">Backup</option><option value="SHARED">Shared</option><option value="SUPPLEMENTARY">Supplementary</option></select></label>
                <label className="block text-sm"><span className="font-medium">Coverage</span><select name="coverage" className={`${inputCls} mt-1.5`}><option value="">Not stated</option><option value="FULL">Full</option><option value="PARTIAL">Partial</option></select></label>
              </div>
            </ModalForm>
          ) : undefined}>
            {c.serves.length === 0 ? <Empty>No area linked.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {c.serves.map((s) => (
                  <li key={s.id} className="py-2">
                    <Link href={`/areas/${s.area.id}`} className="font-medium text-brand hover:underline">{s.area.code}</Link> <span className="text-xs text-muted">{s.serviceType}{s.role ? ` · ${nice(s.role)}` : ''}{s.coverage ? ` · ${nice(s.coverage)}` : ''}</span>
                    {!s.live && <Badge status="NOT_EVALUABLE" label={s.status === 'ACTIVE' ? 'not in effect' : 'ended'} />}
                    {editor && s.status === 'ACTIVE' && <details><summary className="cursor-pointer text-xs text-muted">End link</summary><ActionForm action={endLink.bind(null, id, s.id)} submitLabel="End" submitClassName={smallGhostCls} className="mt-1 flex gap-2"><input name="reason" required minLength={10} placeholder="Why" className={inputCls} /></ActionForm></details>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Depends on / Supplies" action={editor ? (
            <ModalForm triggerLabel="Add New Dependency" triggerClassName={smallGhostCls} title="Add New Dependency" description="Equipment that this one supplies. A loop of dependencies is refused." action={addDependency.bind(null, id)} submitLabel="Add dependency">
              <label className="block text-sm"><span className="font-medium">This equipment supplies</span><select name="downstreamAssetId" required className={`${inputCls} mt-1.5`}>{assets.ok && assets.data.filter((a) => a.id !== id).map((a) => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}</select></label>
              <label className="block text-sm"><span className="font-medium">With</span><input name="dependencyType" required placeholder="e.g. CHILLED_WATER, CONDENSER_WATER, POWER" className={`${inputCls} mt-1.5`} /></label>
              <label className="block text-sm"><span className="font-medium">Description</span><input name="description" className={`${inputCls} mt-1.5`} /></label>
            </ModalForm>
          ) : undefined}>
            <ul className="space-y-1 text-sm">
              {c.dependsOn.map((d) => <li key={d.id}>← <Link href={`/assets/${d.upstream.id}/context`} className="text-brand hover:underline">{d.upstream.assetTag}</Link> <span className="text-xs text-muted">{d.dependencyType}{d.live ? '' : ' (ended)'}</span></li>)}
              {c.supplies.map((d) => (
                <li key={d.id}>→ <Link href={`/assets/${d.downstream.id}/context`} className="text-brand hover:underline">{d.downstream.assetTag}</Link> <span className="text-xs text-muted">{d.dependencyType}{d.live ? '' : ' (ended)'}</span>
                  {editor && d.status === 'ACTIVE' && <details><summary className="cursor-pointer text-xs text-muted">End</summary><ActionForm action={endDependency.bind(null, id, d.id)} submitLabel="End" submitClassName={smallGhostCls} className="mt-1 flex gap-2"><input name="reason" required minLength={10} placeholder="Why" className={inputCls} /></ActionForm></details>}
                </li>
              ))}
              {c.dependsOn.length + c.supplies.length === 0 && <li className="text-muted">No dependency recorded.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
