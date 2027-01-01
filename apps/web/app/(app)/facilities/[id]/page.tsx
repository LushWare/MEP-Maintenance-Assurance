import { AlertTriangle, Bell, Building2, CheckCircle2, CircleHelp, Clock, Eye, EyeOff, Gauge, MapPin, ShieldAlert, Users } from 'lucide-react';
import Link from 'next/link';
import { AssetFormFields } from '@/components/asset-form';
import { RelatedConditionLinks } from '@/components/condition-ui';
import { ScheduleList, ScheduleModal, type ScheduleRow } from '@/components/context-ui';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Chip, Empty, Field, ghostButtonCls, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { organizations } from '@/lib/org';
import { relatedConditions } from '@/lib/condition-scope';
import { criticalityWords, occupancyWords, scheduleSourceWords } from '@/lib/condition-words';
import { paramWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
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

const words = (s: string) => s.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const IMPORTANCE_TONE: Record<string, 'bad' | 'warn' | 'neutral'> = { CRITICAL: 'bad', HIGH: 'warn' };

function Importance({ value }: { value: string | null }) {
  return value ? <Chip tone={IMPORTANCE_TONE[value] ?? 'neutral'}>{criticalityWords(value)} importance</Chip> : <span className="text-xs text-subtle">Importance not assessed</span>;
}

function ComplianceLine({ checks }: { checks: Check[] }) {
  if (checks.length === 0) return <span className="text-xs text-subtle">No conditions set</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {checks.map((c) => (
        <span key={c.parameterKey} className={`inline-flex items-center gap-1 ${c.result === 'MET' ? 'text-ok' : c.result === 'NOT_MET' ? 'text-bad' : 'text-muted'}`}>
          {c.result === 'MET' ? <CheckCircle2 aria-hidden className="h-3.5 w-3.5" /> : c.result === 'NOT_MET' ? <AlertTriangle aria-hidden className="h-3.5 w-3.5" /> : <CircleHelp aria-hidden className="h-3.5 w-3.5" />}
          {paramWords(c.parameterKey).replace(/^./, (x) => x.toUpperCase())} {c.result === 'MET' ? 'OK' : c.result === 'NOT_MET' ? 'out of range' : 'unknown'}
        </span>
      ))}
    </span>
  );
}

export default async function FacilityPage(props: PageProps<'/facilities/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const [r, t, assets, templates, orgs] = await Promise.all([
    api<FacilityContext>(`/api/asset/v1/facilities/${encodeURIComponent(id)}/context`),
    api<Template[]>('/api/asset/v1/area-profile-templates'),
    api<AssetRow[]>(`/api/asset/v1/assets?facilityId=${encodeURIComponent(id)}`),
    api<TemplateRow[]>('/api/asset/v1/templates'),
    organizations(),
  ]);
  // At most this many units per site (ADR-101); decommissioned units do not count.
  const maxUnits = orgs.ok ? orgs.data.limits.equipmentPerFacility : null;
  const units = assets.ok ? assets.data.filter((a) => a.status !== 'DECOMMISSIONED').length : 0;
  const full = maxUnits !== null && units >= maxUnits;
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
  const areaCount = buildings.reduce((n, b) => n + b.areas.length, 0);

  return (
    <>
      <PageHeader
        title={f.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{[f.facilityType && words(f.facilityType), f.industry].filter(Boolean).join(' · ') || 'Site'}</span>
            <span className="font-mono text-xs text-subtle">{f.code}</span>
            {f.operatingModel && <span className="inline-flex items-center gap-1"><Clock aria-hidden className="h-3.5 w-3.5" />{f.operatingModel}</span>}
            <Importance value={f.criticality} />
          </span>
        }
        action={
          <span className="flex flex-wrap items-center gap-2">
            <Link href="/facilities" className={ghostButtonCls}>All Sites</Link>
            {editor && (
              <ModalForm triggerLabel="Edit Profile" triggerClassName={ghostButtonCls} plusIcon={false} title={`Edit ${f.name}`} action={saveFacilityProfile.bind(null, id)} submitLabel="Save">
                <Field label="Kind of site" hint="e.g. Office, Hospital, Data centre"><input name="facilityType" defaultValue={f.facilityType ?? ''} className={inputCls} /></Field>
                <Field label="Industry"><input name="industry" defaultValue={f.industry ?? ''} className={inputCls} /></Field>
                <Field label="Opening hours" hint="e.g. 24/7, office hours Mon–Fri, two shifts"><input name="operatingModel" defaultValue={f.operatingModel ?? ''} className={inputCls} /></Field>
                <Field label="How important is this site?"><select name="criticality" defaultValue={f.criticality ?? ''} className={inputCls}><option value="">Not assessed</option>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((c) => <option key={c} value={c}>{criticalityWords(c)}</option>)}</select></Field>
                <Field label="Description"><textarea name="description" rows={2} defaultValue={f.description ?? ''} className={inputCls} /></Field>
              </ModalForm>
            )}
          </span>
        }
      />
      {f.description && <p className="-mt-2 mb-4 max-w-3xl text-sm text-soft">{f.description}</p>}
      <RelatedConditionLinks params={{ facilityId: id }} {...related} className="mb-6" />

      <div className="space-y-6">
        <Card
          title={<>Equipment{assets.ok && <Chip>{maxUnits !== null ? `${units} of ${maxUnits}` : assets.data.length}</Chip>}</>}
          icon={Gauge}
          action={assetCreator && (full ? (
            <span className="text-xs text-muted" title="Decommission a unit to make room">This site is full ({maxUnits} equipment at most)</span>
          ) : templates.ok && templates.data.length > 0 ? (
            <ModalForm triggerLabel="Add New Asset" title={`Add New Equipment to ${f.name}`} description="Pick the kind of equipment. Its limits and settings start empty until an engineer fills them in from the manufacturer's data." action={createAsset} submitLabel="Add equipment">
              <AssetFormFields facilityId={f.id} templates={templates.data} />
            </ModalForm>
          ) : <span className="text-xs text-muted">{templates.ok ? 'No equipment types set up yet' : 'Equipment types unavailable'}</span>)}
        >
          {!assets.ok ? <ApiError result={assets} what="equipment" /> : assets.data.length === 0 ? <Empty>No equipment at this site yet.</Empty> : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {assets.data.map((a) => {
                const o = openAlerts.get(a.id);
                return (
                  <li key={a.id}>
                    <Link href={`/assets/${a.id}`} className="group flex h-full flex-col rounded-xl border border-line p-4 transition hover:border-brand/40 hover:shadow-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium group-hover:text-brand">{a.name}</p>
                          <p className="text-xs text-muted">{a.equipmentType} · {a.assetTag}</p>
                        </div>
                        {a.criticality && <Importance value={a.criticality} />}
                      </div>
                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3 text-xs">
                        {o ? <span className={`inline-flex items-center gap-1 font-medium ${o.critical ? 'text-bad' : 'text-warn'}`}><Bell aria-hidden className="h-3.5 w-3.5" />{o.n} alert{o.n === 1 ? '' : 's'}</span>
                          : a.monitoringEnabled ? <span className="inline-flex items-center gap-1 text-ok"><CheckCircle2 aria-hidden className="h-3.5 w-3.5" />No alerts</span> : <span />}
                        {a.monitoringEnabled ? <span className="inline-flex items-center gap-1 text-muted"><Eye aria-hidden className="h-3.5 w-3.5" />Being watched</span> : <span className="inline-flex items-center gap-1 text-subtle"><EyeOff aria-hidden className="h-3.5 w-3.5" />Not watched</span>}
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {buildings.length === 0 ? <Card title="Buildings and Areas" icon={Building2}><Empty>No buildings yet.</Empty></Card> : (
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Building2 aria-hidden className="h-4 w-4 text-muted" />Buildings and Areas <span className="text-xs font-normal text-muted">{buildings.length} building{buildings.length === 1 ? '' : 's'} · {areaCount} area{areaCount === 1 ? '' : 's'}</span></h2>
            {buildings.map((b) => (
              <Card key={b.id} title={<>{b.name} <span className="text-xs font-normal text-muted">{b.code}</span></>} action={editor ? (
                <ModalForm triggerLabel="Add New Area" triggerClassName={smallGhostCls} title={`Add New Area to ${b.name}`} description="A room, floor or zone. You set how important it is and the conditions it needs (temperature, humidity…) on its page afterwards." action={createArea.bind(null, id)} submitLabel="Add area">
                  <input type="hidden" name="buildingId" value={b.id} />
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Name"><input name="name" required placeholder="e.g. Operating room 1" className={inputCls} /></Field>
                    <Field label="Short code"><input name="code" required placeholder="e.g. L2-OR1" className={inputCls} /></Field>
                  </div>
                  <Field label="What kind of area?" hint="e.g. Office, Cold store, Cleanroom"><input name="areaType" required className={inputCls} /></Field>
                  <Field label="Start from a template" hint="Optional"><select name="contextProfileId" className={inputCls}><option value="">No template</option>{t.ok && t.data.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
                  <Field label="Inside another area?"><select name="parentAreaId" className={inputCls}><option value="">No</option>{b.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
                  <Field label="What is it used for?" hint="Optional"><input name="operationalPurpose" className={inputCls} /></Field>
                  <Field label="Activities" hint="Optional, separated by commas"><input name="activities" className={inputCls} /></Field>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="complianceCritical" /> Safety or compliance depends on this area</label>
                </ModalForm>
              ) : undefined}>
                {b.areas.length === 0 ? <Empty>No areas recorded.</Empty> : (
                  <ul className="divide-y divide-line">
                    {b.areas.map((a) => (
                      <li key={a.id}>
                        <Link href={`/areas/${a.id}`} className="group flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                          <span className="min-w-[12rem] flex-1">
                            <span className="flex flex-wrap items-center gap-2 font-medium group-hover:text-brand"><MapPin aria-hidden className="h-4 w-4 text-muted" />{a.name}{a.complianceCritical && <span className="inline-flex items-center gap-1 text-xs font-normal text-bad"><ShieldAlert aria-hidden className="h-3.5 w-3.5" />safety-critical</span>}{a.status !== 'ACTIVE' && <Chip>{words(a.status)}</Chip>}</span>
                            <span className="block pl-6 text-xs text-muted">{words(a.areaType)} · {a.code}</span>
                          </span>
                          <span className="w-36"><Importance value={a.criticality} /></span>
                          <span className="w-40 text-xs">
                            <span className="inline-flex items-center gap-1 text-soft"><Users aria-hidden className="h-3.5 w-3.5" />{a.occupancyNow ? occupancyWords(a.occupancyNow) : 'Use unknown'} now</span>
                            <span className="block text-subtle">{a.scheduleSource === 'NONE' ? 'no schedule' : `${scheduleSourceWords(a.scheduleSource)} schedule`}</span>
                          </span>
                          <span className="w-32 text-xs text-muted">{a.servedBy} equipment serve{a.servedBy === 1 ? 's' : ''} it</span>
                          <span className="min-w-[10rem]"><ComplianceLine checks={a.compliance} /></span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ))}
          </section>
        )}

        <Card title="Working Hours" icon={Clock} action={scheduler ? (
          <ScheduleModal
            owners={[{ value: `facilityId:${f.id}`, label: `The whole site (${f.name})` }, ...buildings.map((b) => ({ value: `buildingId:${b.id}`, label: `Building: ${b.name}` }))]}
            back={`/facilities/${id}`}
            note="A building's hours replace the site's hours for that building, unless an area has its own."
            triggerClassName={smallGhostCls}
          />
        ) : undefined}>
          <p className="mb-3 text-sm text-soft">When the site and its buildings are in use. Alerts can take this into account, for example treating a problem in an empty area as less urgent.</p>
          <ScheduleList schedules={schedules} back={`/facilities/${id}`} canEdit={scheduler} ownerLabel={(s) => (s.buildingId ? buildings.find((b) => b.id === s.buildingId)?.name ?? 'Building' : 'Whole site')} />
          <p className="mt-3 text-xs text-muted">An area follows its own hours first, then its parent area&apos;s, its building&apos;s, then the site&apos;s. With no hours at all, an area is treated as in use. Times are in {f.timezone}.</p>
        </Card>
      </div>
    </>
  );
}
