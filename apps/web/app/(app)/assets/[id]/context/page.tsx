import { ArrowDownRight, ArrowUpLeft, ClipboardCheck, Link2, MapPin, ShieldAlert, Siren } from 'lucide-react';
import Link from 'next/link';
import { AssetTabs } from '@/components/asset-tabs';
import { TimeAgo } from '@/components/condition-ui';
import { ModalForm } from '@/components/modal';
import { ClassificationBadge } from '@/components/outcome-ui';
import { ApiError, Badge, Card, Chip, Empty, Field, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { criticalityWords, occupancyWords, priorityWords } from '@/lib/condition-words';
import { hasRole, requireSession } from '@/lib/session';
import { addDependency, endDependency, endLink, linkArea } from '../../../facilities/context-actions';

export const metadata = { title: 'Where It Is Used' };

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

const words = (s: string) => s.replaceAll('_', ' ').toLowerCase();
const SEV_WORDS: Record<Sev, string> = { INFO: 'a minor issue', WARNING: 'a warning', CRITICAL: 'an urgent problem' };
const IMPACT: Record<string, string> = { HIGH: 'Big impact', MEDIUM: 'Some impact', LOW: 'Little impact', NONE: 'No impact now', UNKNOWN: 'Impact unknown' };

export default async function AssetContextPage(props: PageProps<'/assets/[id]/context'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const e = encodeURIComponent(id);
  const r = await api<AssetCtx>(`/api/asset/v1/assets/${e}/context`);
  if (!r.ok) return <ApiError result={r} what="equipment" />;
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
        title={c.asset.name}
        subtitle={<span className="flex flex-wrap items-center gap-x-3"><span>{c.asset.equipmentType.name}</span><span className="font-mono text-xs text-subtle">{c.asset.assetTag}</span>{c.asset.criticality && <Chip tone={c.asset.criticality === 'CRITICAL' ? 'bad' : c.asset.criticality === 'HIGH' ? 'warn' : 'neutral'}>{criticalityWords(c.asset.criticality)} importance</Chip>}</span>}
      />
      <AssetTabs id={id} current="context" />

      <div className="space-y-6">
        <Card title="Areas It Looks After" icon={MapPin} action={editor ? (
          <ModalForm triggerLabel="Add New Area" triggerClassName={smallGhostCls} title="Link an Area" description="An area this equipment serves, such as a room it cools or ventilates." action={linkArea.bind(null, id)} submitLabel="Link area">
            <Field label="Area"><select name="areaId" required className={inputCls}>{areas.ok && areas.data.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.building.code})</option>)}</select></Field>
            <Field label="What does it provide?" hint="e.g. Cooling, Ventilation, Heating"><input name="serviceType" required className={inputCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Its role"><select name="role" className={inputCls}><option value="">Not stated</option><option value="PRIMARY">Main supply</option><option value="BACKUP">Backup</option><option value="SHARED">Shared with others</option><option value="SUPPLEMENTARY">Extra support</option></select></Field>
              <Field label="How much of the area?"><select name="coverage" className={inputCls}><option value="">Not stated</option><option value="FULL">All of it</option><option value="PARTIAL">Part of it</option></select></Field>
            </div>
          </ModalForm>
        ) : undefined}>
          {c.affectedAreas.length === 0 ? <Empty>No area is linked yet. Link the areas it serves so alerts can show who is affected.</Empty> : (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {c.affectedAreas.map((a) => {
                const i = c.impact.areas.find((x) => x.areaId === a.areaId);
                const link = c.serves.find((s) => s.area.id === a.areaId && s.status === 'ACTIVE');
                return (
                  <li key={a.areaId} className="rounded-xl border border-line p-4">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/areas/${a.areaId}`} className="font-medium hover:text-brand">{a.name}</Link>
                      {a.criticality && <Chip tone={a.criticality === 'CRITICAL' ? 'bad' : a.criticality === 'HIGH' ? 'warn' : 'neutral'}>{criticalityWords(a.criticality)}</Chip>}
                    </div>
                    <p className="text-xs text-muted">{a.serviceTypes.map(words).join(', ') || 'serves it'}{a.relation === 'INDIRECT' ? `, through ${a.path.join(' → ')}` : ''}</p>
                    {a.complianceCritical && <p className="mt-1 inline-flex items-center gap-1 text-xs text-bad"><ShieldAlert aria-hidden className="h-3.5 w-3.5" />Safety-critical</p>}
                    <p className="mt-2 text-sm">{i?.occupancy ? occupancyWords(i.occupancy) : 'Use unknown'} now · <span className="text-soft">{i ? IMPACT[i.impact] ?? words(i.impact) : ''}</span></p>
                    <p className="text-xs text-muted">{a.alternativeServers.length ? `Backup: ${a.alternativeServers.join(', ')}` : 'No backup equipment'}</p>
                    {editor && link && (
                      <div className="mt-2">
                        <ModalForm triggerLabel="Unlink" plusIcon={false} triggerClassName={smallGhostCls} title={`Unlink ${a.name}`} description="The link is ended but kept in the history." action={endLink.bind(null, id, link.id)} submitLabel="Unlink">
                          <Field label="Why?"><input name="reason" required minLength={10} className={inputCls} /></Field>
                        </ModalForm>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {c.impact.reasons.length > 0 && <ul className="mt-4 space-y-0.5 text-xs text-muted">{c.impact.reasons.map((x) => <li key={x}>• {x}</li>)}</ul>}
        </Card>

        <Card title="If Something Goes Wrong Here" icon={Siren}>
          <p className="mb-3 text-sm text-soft">How urgent a problem on this equipment would be, given the areas it looks after and whether they are in use. The problem itself is never made to look smaller.{!c.policy && ' No priority rules are approved yet, so urgency simply follows how serious the problem is.'}</p>
          <ul className="grid gap-3 md:grid-cols-3">
            {sevs.map((s, k) => {
              const ev = evals[k]!;
              const p = ev.ok ? ev.data.priority : null;
              return (
                <li key={s} className="rounded-xl border border-line p-4">
                  <p className="text-xs text-muted">If there is {SEV_WORDS[s]}</p>
                  <p className="mt-1 text-lg font-semibold">{p ? `${priorityWords(p.priority)} priority` : '—'}</p>
                  {p && p.reasons.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-soft">{p.reasons.map((x) => <li key={x}>• {x}</li>)}</ul>}
                  {!ev.ok && <p className="text-xs text-bad">{ev.message}</p>}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card title="Connected Equipment" icon={Link2} action={editor ? (
          <ModalForm triggerLabel="Add New Dependency" triggerClassName={smallGhostCls} title="Add Connected Equipment" description="Equipment this one supplies, for example a chiller supplying chilled water to an air handler." action={addDependency.bind(null, id)} submitLabel="Add">
            <Field label="This equipment supplies"><select name="downstreamAssetId" required className={inputCls}>{assets.ok && assets.data.filter((a) => a.id !== id).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.assetTag})</option>)}</select></Field>
            <Field label="With" hint="e.g. Chilled water, Condenser water, Power"><input name="dependencyType" required className={inputCls} /></Field>
            <Field label="Description" hint="Optional"><input name="description" className={inputCls} /></Field>
          </ModalForm>
        ) : undefined}>
          {c.dependsOn.length + c.supplies.length === 0 ? <Empty>No connected equipment recorded.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {c.dependsOn.map((d) => (
                <li key={d.id} className={`flex items-center gap-3 py-2.5 ${d.live ? '' : 'opacity-60'}`}>
                  <ArrowUpLeft aria-hidden className="h-4 w-4 text-muted" />
                  <span>Gets {words(d.dependencyType)} from <Link href={`/assets/${d.upstream.id}/context`} className="font-medium text-brand hover:underline">{d.upstream.name}</Link>{!d.live && ' (ended)'}</span>
                </li>
              ))}
              {c.supplies.map((d) => (
                <li key={d.id} className={`flex flex-wrap items-center gap-3 py-2.5 ${d.live ? '' : 'opacity-60'}`}>
                  <ArrowDownRight aria-hidden className="h-4 w-4 text-muted" />
                  <span className="flex-1">Supplies {words(d.dependencyType)} to <Link href={`/assets/${d.downstream.id}/context`} className="font-medium text-brand hover:underline">{d.downstream.name}</Link>{!d.live && ' (ended)'}</span>
                  {editor && d.status === 'ACTIVE' && (
                    <ModalForm triggerLabel="Remove" plusIcon={false} triggerClassName={smallGhostCls} title="Remove This Connection" description="It is ended but kept in the history." action={endDependency.bind(null, id, d.id)} submitLabel="Remove">
                      <Field label="Why?"><input name="reason" required minLength={10} className={inputCls} /></Field>
                    </ModalForm>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Maintenance Done on It" icon={ClipboardCheck}>
          {!hist.ok ? <ApiError result={hist} what="maintenance history" /> : hist.data.records.length === 0 ? <Empty>No maintenance recorded yet.</Empty> : (
            <ul className="divide-y divide-line">
              {hist.data.records.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <Link href={`/records/${h.id}/outcome`} className="font-medium hover:text-brand">{h.procedure.title}</Link>
                    <p className="text-xs text-muted">{h.recordNumber} · <TimeAgo at={h.createdAt} />{h.reopened && ' · reopened'}{h.overridden && ' · engineer override'}</p>
                  </div>
                  <span className="flex items-center gap-2"><ClassificationBadge value={h.classification} />{h.finalOutcome && <Badge status={h.finalOutcome} label={words(h.finalOutcome)} />}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
