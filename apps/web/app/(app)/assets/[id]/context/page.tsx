import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpLeft, ClipboardCheck, Equal, Link2, MapPin, ShieldAlert, Siren, Users } from 'lucide-react';
import Link from 'next/link';
import { AssetTabs } from '@/components/asset-tabs';
import { TimeAgo } from '@/components/condition-ui';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Chip, Empty, Field, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { orgAssets } from '@/lib/org';
import { criticalityWords, occupancyWords, priorityWords } from '@/lib/condition-words';
import { OUTCOME_CLASS } from '@/lib/equipment-words';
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
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SEV_WORDS: Record<Sev, { title: string; tone: string }> = {
  INFO: { title: 'A small issue', tone: 'text-info' }, WARNING: { title: 'A warning', tone: 'text-warn' }, CRITICAL: { title: 'An urgent problem', tone: 'text-bad' },
};
const IMPACT: Record<string, { label: string; tone: 'bad' | 'warn' | 'neutral' | 'ok' }> = {
  HIGH: { label: 'Big impact', tone: 'bad' }, MEDIUM: { label: 'Some impact', tone: 'warn' }, LOW: { label: 'Little impact', tone: 'neutral' }, NONE: { label: 'No impact now', tone: 'ok' }, UNKNOWN: { label: 'Impact not known', tone: 'neutral' },
};
const ROLE: Record<string, string> = { PRIMARY: 'main supply', BACKUP: 'backup', SHARED: 'shared with other equipment', SUPPLEMENTARY: 'extra support' };
const RANK = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'EMERGENCY'];
const SERVICES = ['Cooling', 'Heating', 'Ventilation', 'Fresh air', 'Extract', 'Humidity control', 'Chilled water', 'Hot water', 'Power'];
const TONE_CLS = { ok: 'text-ok', warn: 'text-warn', bad: 'text-bad', muted: 'text-muted' } as const;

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
    orgAssets(),
  ]);
  const editor = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');

  // The short story, in our own words instead of the engine's reasons.
  const total = c.affectedAreas.length;
  const direct = c.affectedAreas.filter((a) => a.relation !== 'INDIRECT').length;
  const inUse = c.impact.areas.filter((a) => a.active).length;
  const safety = c.affectedAreas.filter((a) => a.complianceCritical).length;
  const noBackup = c.affectedAreas.filter((a) => a.alternativeServers.length === 0).length;
  const liveSupplies = c.supplies.filter((d) => d.live).length;
  const liveDepends = c.dependsOn.filter((d) => d.live).length;
  const story: { text: string; tone?: 'bad' | 'warn' | 'ok' }[] = total === 0 ? [{ text: 'No area is linked to it yet, so nobody can see who a problem here would affect.', tone: 'warn' }] : [
    { text: `It looks after ${plural(total, 'area')}${total > direct ? `, ${total - direct} of them through other equipment` : ''}.` },
    { text: inUse ? `${inUse === total ? (total === 1 ? 'It is' : 'All are') : `${inUse} ${inUse === 1 ? 'is' : 'are'}`} in use right now.` : 'None of them is in use right now.', tone: inUse ? undefined : 'ok' },
    ...(safety ? [{ text: `${safety === 1 ? 'One is' : `${safety} are`} safety-critical, so problems are never played down.`, tone: 'bad' as const }] : []),
    { text: noBackup === 0 ? 'Every area has backup equipment.' : noBackup === total ? 'There is no backup equipment if it stops.' : `${plural(noBackup, 'area')} would have no backup if it stops.`, tone: noBackup ? 'warn' : 'ok' },
    ...(liveSupplies || liveDepends ? [{ text: [liveSupplies && `It supplies ${plural(liveSupplies, 'other piece')} of equipment`, liveDepends && `it relies on ${plural(liveDepends, 'other')}`].filter(Boolean).join(' and ').replace(/^./, (x) => x.toUpperCase()) + '.' }] : []),
  ];

  return (
    <>
      <PageHeader
        title={c.asset.name}
        subtitle={<span className="flex flex-wrap items-center gap-x-3"><span>{c.asset.equipmentType.name}</span>{c.asset.criticality && <Chip tone={c.asset.criticality === 'CRITICAL' ? 'bad' : c.asset.criticality === 'HIGH' ? 'warn' : 'neutral'}>{criticalityWords(c.asset.criticality)} importance</Chip>}<span className="text-xs text-subtle">Tag {c.asset.assetTag}</span></span>}
      />
      <AssetTabs id={id} current="context" />

      <div className="space-y-6">
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
          <div className="flex gap-3">
            <Users aria-hidden className="h-7 w-7 shrink-0 text-brand" />
            <div>
              <p className="text-lg font-semibold">Who depends on it</p>
              <ul className="mt-1 space-y-0.5 text-sm">
                {story.map((s) => <li key={s.text} className={s.tone === 'bad' ? 'text-bad' : s.tone === 'warn' ? 'text-warn' : 'text-soft'}>{s.text}</li>)}
              </ul>
            </div>
          </div>
        </section>

        <Card title="Areas It Looks After" icon={MapPin} action={editor ? (
          <ModalForm triggerLabel="Add New Area" triggerClassName={smallGhostCls} title="Add New Area" description="An area this equipment serves, such as a room it cools or ventilates." action={linkArea.bind(null, id)} submitLabel="Add area">
            <Field label="Which area?"><select name="areaId" required className={inputCls}>{areas.ok && areas.data.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.building.code})</option>)}</select></Field>
            <Field label="What does it give the area?" hint="e.g. Cooling, Ventilation, Heating">
              <input name="serviceType" required list="service-types" className={inputCls} />
              <datalist id="service-types">{SERVICES.map((s) => <option key={s} value={s} />)}</datalist>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Its role"><select name="role" className={inputCls}><option value="">Not sure</option><option value="PRIMARY">Main supply</option><option value="BACKUP">Backup</option><option value="SHARED">Shared with others</option><option value="SUPPLEMENTARY">Extra support</option></select></Field>
              <Field label="How much of the area?"><select name="coverage" className={inputCls}><option value="">Not sure</option><option value="FULL">All of it</option><option value="PARTIAL">Part of it</option></select></Field>
            </div>
          </ModalForm>
        ) : undefined}>
          {total === 0 ? <Empty>No area is linked yet. Add the areas it serves so alerts can show who is affected.</Empty> : (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {c.affectedAreas.map((a) => {
                const i = c.impact.areas.find((x) => x.areaId === a.areaId);
                const link = c.serves.find((s) => s.area.id === a.areaId && s.status === 'ACTIVE');
                const imp = i ? IMPACT[i.impact] : undefined;
                return (
                  <li key={a.areaId} className="flex flex-col rounded-xl border border-line p-4">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/areas/${a.areaId}`} className="font-medium hover:text-brand">{a.name}</Link>
                      {a.criticality && <Chip tone={a.criticality === 'CRITICAL' ? 'bad' : a.criticality === 'HIGH' ? 'warn' : 'neutral'}>{criticalityWords(a.criticality)} importance</Chip>}
                    </div>
                    <p className="text-sm text-soft">
                      {a.serviceTypes.length ? `Gets ${a.serviceTypes.map(words).join(' and ')}` : 'Served by it'}
                      {link?.role && ROLE[link.role] ? ` (${ROLE[link.role]})` : ''}
                      {a.relation === 'INDIRECT' && a.path.length ? `, through ${a.path.join(' then ')}` : ''}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Chip tone={i?.active ? 'info' : 'neutral'}>{i?.occupancy ? occupancyWords(i.occupancy) : 'Use not known'} now</Chip>
                      {imp && <Chip tone={imp.tone}>{imp.label}</Chip>}
                      {a.complianceCritical && <span className="inline-flex items-center gap-1 text-xs text-bad"><ShieldAlert aria-hidden className="h-3.5 w-3.5" />Safety-critical</span>}
                    </div>
                    <p className="mt-2 text-xs text-muted">{a.alternativeServers.length ? `Backup: ${a.alternativeServers.join(', ')}` : 'No backup equipment'}</p>
                    {editor && link && (
                      <div className="mt-auto pt-3">
                        <ModalForm triggerLabel="Remove" plusIcon={false} triggerClassName={smallGhostCls} title={`Stop Linking ${a.name}`} description="Use this when the equipment no longer serves this area. The link is kept in the history." action={endLink.bind(null, id, link.id)} submitLabel="Remove">
                          <Field label="Why?"><input name="reason" required minLength={10} className={inputCls} /></Field>
                        </ModalForm>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="If Something Goes Wrong Here" icon={Siren}>
          <p className="mb-4 text-sm text-soft">How quickly someone should act if this equipment has a problem, given who depends on it right now. A problem can be moved up, but never made to look less serious than it is.{!c.policy && ' No priority rules are approved yet, so it simply follows how serious the problem is.'}</p>
          <ul className="grid gap-3 md:grid-cols-3">
            {sevs.map((s, k) => {
              const ev = evals[k]!;
              const p = ev.ok ? ev.data.priority : null;
              const move = p ? Math.sign(RANK.indexOf(p.priority) - RANK.indexOf(p.baseline)) : 0;
              const Icon = move > 0 ? ArrowUp : move < 0 ? ArrowDown : Equal;
              return (
                <li key={s} className="rounded-xl border border-line p-4">
                  <p className={`text-xs font-medium ${SEV_WORDS[s].tone}`}>{SEV_WORDS[s].title}</p>
                  <p className="mt-1 text-lg font-semibold">{p ? `${priorityWords(p.priority)} priority` : '—'}</p>
                  {p && (
                    <p className="mt-1 flex gap-1.5 text-sm text-soft">
                      <Icon aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${move > 0 ? 'text-warn' : move < 0 ? 'text-ok' : 'text-subtle'}`} />
                      {move > 0 ? `Moved up from ${priorityWords(p.baseline).toLowerCase()} because of the areas it looks after.`
                        : move < 0 ? `Moved down from ${priorityWords(p.baseline).toLowerCase()} because the areas are empty right now.`
                        : 'Same as how serious the problem is.'}
                    </p>
                  )}
                  {p && p.reasons.length > 0 && (
                    <details className="mt-2 text-xs text-muted">
                      <summary className="cursor-pointer text-brand">Technical details</summary>
                      <ul className="mt-1 space-y-0.5">{p.reasons.map((x) => <li key={x}>• {x}</li>)}</ul>
                    </details>
                  )}
                  {!ev.ok && <p className="text-xs text-bad">{ev.message}</p>}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card title="Connected Equipment" icon={Link2} action={editor ? (
          <ModalForm triggerLabel="Add Connected Equipment" triggerClassName={smallGhostCls} title="Add Connected Equipment" description="Equipment this one supplies, for example a chiller supplying chilled water to an air handler." action={addDependency.bind(null, id)} submitLabel="Add">
            <Field label="This equipment supplies"><select name="downstreamAssetId" required className={inputCls}>{assets.ok && assets.data.filter((a) => a.id !== id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
            <Field label="With what?" hint="e.g. Chilled water, Condenser water, Power">
              <input name="dependencyType" required list="dependency-types" className={inputCls} />
              <datalist id="dependency-types">{['Chilled water', 'Condenser water', 'Hot water', 'Air', 'Power', 'Control signal'].map((s) => <option key={s} value={s} />)}</datalist>
            </Field>
            <Field label="Anything else to note?" hint="Optional"><input name="description" className={inputCls} /></Field>
          </ModalForm>
        ) : undefined}>
          {c.dependsOn.length + c.supplies.length === 0 ? <Empty>Not connected to other equipment.</Empty> : (
            <div className="grid gap-6 md:grid-cols-2">
              <div>
                <p className="mb-1 text-sm font-medium">It relies on</p>
                {c.dependsOn.length === 0 ? <p className="text-sm text-muted">Nothing recorded.</p> : (
                  <ul className="divide-y divide-line text-sm">
                    {c.dependsOn.map((d) => (
                      <li key={d.id} className={`flex items-center gap-3 py-2.5 ${d.live ? '' : 'opacity-60'}`}>
                        <ArrowUpLeft aria-hidden className="h-4 w-4 text-muted" />
                        <span><Link href={`/assets/${d.upstream.id}/context`} className="font-medium text-brand hover:underline">{d.upstream.name}</Link> <span className="text-muted">for {words(d.dependencyType)}</span>{!d.live && ' (no longer)'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="mb-1 text-sm font-medium">It supplies</p>
                {c.supplies.length === 0 ? <p className="text-sm text-muted">Nothing recorded.</p> : (
                  <ul className="divide-y divide-line text-sm">
                    {c.supplies.map((d) => (
                      <li key={d.id} className={`flex flex-wrap items-center gap-3 py-2.5 ${d.live ? '' : 'opacity-60'}`}>
                        <ArrowDownRight aria-hidden className="h-4 w-4 text-muted" />
                        <span className="flex-1"><Link href={`/assets/${d.downstream.id}/context`} className="font-medium text-brand hover:underline">{d.downstream.name}</Link> <span className="text-muted">with {words(d.dependencyType)}</span>{!d.live && ' (no longer)'}</span>
                        {editor && d.status === 'ACTIVE' && (
                          <ModalForm triggerLabel="Remove" plusIcon={false} triggerClassName={smallGhostCls} title="Remove This Connection" description="Use this when they are no longer connected. It is kept in the history." action={endDependency.bind(null, id, d.id)} submitLabel="Remove">
                            <Field label="Why?"><input name="reason" required minLength={10} className={inputCls} /></Field>
                          </ModalForm>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Card>

        <Card title="Maintenance Done on It" icon={ClipboardCheck} action={<Link href="/records" className="text-xs text-brand hover:underline">All maintenance</Link>}>
          {!hist.ok ? <ApiError result={hist} what="maintenance history" /> : hist.data.records.length === 0 ? <Empty>No maintenance recorded yet.</Empty> : (
            <ul className="divide-y divide-line">
              {hist.data.records.map((h) => {
                const res = OUTCOME_CLASS[h.finalOutcome ?? h.classification ?? ''] ?? { label: 'Not judged yet', tone: 'muted' as const };
                return (
                  <li key={h.id}>
                    <Link href={`/records/${h.id}/outcome`} className="flex flex-wrap items-center justify-between gap-3 py-3 hover:text-brand">
                      <div>
                        <p className="font-medium">{h.procedure.title}</p>
                        <p className="text-xs text-muted"><TimeAgo at={h.createdAt} /> · {h.recordNumber}{h.reopened && ' · reopened'}{h.overridden && ' · result changed by an engineer'}{h.openExceptions > 0 && ` · ${plural(h.openExceptions, 'open issue')}`}</p>
                      </div>
                      <span className={`text-sm font-medium ${TONE_CLS[res.tone]}`}>{res.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
