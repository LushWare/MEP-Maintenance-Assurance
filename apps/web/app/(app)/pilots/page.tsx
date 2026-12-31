import { Building2, ChevronRight, Gauge, Rocket, Target } from 'lucide-react';
import Link from 'next/link';
import { TimeAgo } from '@/components/condition-ui';
import { Guarantees, Step } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { Classification, DATA_WORDS, KIND_WORDS, PILOT_STATUS, PilotStatus, readiness, type PilotRow } from '@/components/pilot-ui';
import { ApiError, Card, Empty, Field, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { orgAssets, orgFacilities, orgScope } from '@/lib/org';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow, Facility } from '@/lib/types';
import { createPilot } from './actions';

export const metadata = { title: 'Pilots' };

const FILTERS = [
  { key: 'OPEN', label: 'In progress', match: (s: string) => s !== 'CLOSED' },
  { key: 'ACTIVE', label: 'Running', match: (s: string) => s === 'ACTIVE' },
  { key: 'READY', label: 'Getting ready', match: (s: string) => s === 'PLANNING' || s === 'COMMISSIONING' },
  { key: 'CLOSED', label: 'Closed', match: (s: string) => s === 'CLOSED' },
  { key: 'ALL', label: 'All', match: () => true },
];
const TONE_TEXT = { ok: 'text-ok', warn: 'text-warn', bad: 'text-bad', muted: 'text-muted' };

export default async function PilotsPage({ searchParams }: PageProps<'/pilots'>) {
  const sp = await searchParams;
  const session = await requireSession();
  const canCreate = hasRole(session, 'FACILITY_MANAGER', 'HVAC_ENGINEER', 'SYSTEM_ADMIN');
  const [pilotsAll, facilities, assets, scope] = await Promise.all([
    api<PilotRow[]>('/api/assurance/v1/pilots'),
    orgFacilities(),
    orgAssets(),
    orgScope(),
  ]);
  const pilots = scope.byFacility(pilotsAll, (p) => p.facilityId);
  const facilityById = new Map((facilities.ok ? facilities.data : []).map((f) => [f.id, f]));
  const all = pilots.ok ? pilots.data : [];
  const count = (s: string) => all.filter((p) => p.status === s).length;
  const filter = FILTERS.find((f) => f.key === sp.show) ?? FILTERS[0]!;
  const list = all.filter((p) => filter.match(p.status));

  const byFacility = new Map<string, AssetRow[]>();
  for (const a of assets.ok ? assets.data : []) byFacility.set(a.facility.name, [...(byFacility.get(a.facility.name) ?? []), a]);

  return (
    <>
      <PageHeader
        title="Pilots"
        subtitle="Try the platform on a few pieces of equipment before using it everywhere. A pilot starts only once a readiness checklist is complete and a second engineer has signed it off."
        action={canCreate && facilities.ok ? (
          <ModalForm wide triggerLabel="Add New Deployment" title="Add New Deployment" description="Choose where it runs and which equipment it covers. You check its readiness and get it signed off before it starts." action={createPilot} submitLabel="Create deployment">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" hint="What people will call it, e.g. “Level 3 air handlers”"><input name="name" required minLength={3} className={inputCls} /></Field>
              <Field label="Short code" hint="Capitals, numbers and dashes, e.g. PILOT-01"><input name="code" required pattern="[A-Z0-9][A-Z0-9_.\-]{1,39}" className={`${inputCls} uppercase`} /></Field>
              <Field label="What kind of deployment?">
                <select name="kind" className={inputCls}>{Object.entries(KIND_WORDS).map(([k, v]) => <option key={k} value={k}>{v.label}: {v.help}</option>)}</select>
              </Field>
              <Field label="What data will it use?" hint="A demonstration always uses simulated data">
                <select name="dataClassification" className={inputCls}>{['ACTUAL', 'SIMULATED', 'MIXED'].map((k) => <option key={k} value={k}>{DATA_WORDS[k]!.label}</option>)}</select>
              </Field>
              <Field label="Facility"><select name="facilityId" className={inputCls}>{facilities.data.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
            </div>
            <Field label="Equipment in the pilot" hint="Pick equipment from the facility chosen above">
              {!assets.ok ? <ApiError result={assets} what="equipment" /> : assets.data.length === 0 ? <p className="text-sm text-muted">No equipment registered yet.</p> : (
                <div className="max-h-56 space-y-3 overflow-auto rounded-lg border border-line p-3">
                  {[...byFacility].map(([facility, list]) => (
                    <fieldset key={facility}>
                      <legend className="mb-1 text-xs font-medium text-muted">{facility}</legend>
                      <div className="grid gap-1 sm:grid-cols-2">
                        {list.map((a) => (
                          <label key={a.id} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-inset">
                            <input type="checkbox" name="assetIds" value={a.id} className="accent-brand" />
                            <span className="min-w-0 truncate">{a.name} <span className="text-xs text-muted">{a.assetTag}</span></span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </div>
              )}
            </Field>
            <Field label="What do you want to learn?" hint="Optional"><textarea name="objectives" rows={3} className={inputCls} placeholder="e.g. Do filter alerts lead to timely, effective maintenance?" /></Field>
          </ModalForm>
        ) : undefined}
      />
      {!pilots.ok ? <ApiError result={pilots} what="pilots" /> : (
        <div className="space-y-6">
          <Card title="How It Works" icon={Target}>
            <ol className="grid gap-5 lg:grid-cols-3">
              <Step n={1} title="Set it up">Pick a facility and the equipment to include, and say whether the data is real or simulated.</Step>
              <Step n={2} title="Check it is ready">A checklist confirms the equipment, sensors, approved limits, rules and procedures are all in place.</Step>
              <Step n={3} title="Sign off and start">An engineer prepares the sign-off; a different engineer approves it. Then the pilot can start.</Step>
            </ol>
            <Guarantees items={[
              'Nobody approves a sign-off they prepared themselves.',
              'A pilot cannot start while anything on its checklist blocks it.',
              'If the checklist changes after sign-off, it has to be signed off again.',
              'Results from simulated data are never reported as site performance.',
            ]} />
          </Card>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {([['ACTIVE', 'Running', 'text-ok'], ['COMMISSIONING', 'Getting ready', 'text-brand'], ['PLANNING', 'Planning', 'text-soft'], ['CLOSED', 'Closed', 'text-muted']] as const).map(([k, l, tone]) => (
              <div key={k} className="rounded-xl border border-line bg-surface p-3" title={PILOT_STATUS[k]!.help}>
                <p className="text-xs text-muted">{l}</p>
                <p className={`mt-0.5 text-2xl font-semibold tabular-nums ${tone}`}>{count(k)}</p>
              </div>
            ))}
          </div>

          <Card
            title="Deployments"
            icon={Rocket}
            action={
              <nav aria-label="Show" className="flex flex-wrap gap-1 rounded-lg bg-inset p-1 text-xs">
                {FILTERS.map((f) => <Link key={f.key} href={`/pilots?show=${f.key}`} aria-current={filter.key === f.key ? 'page' : undefined} className={`rounded-md px-2.5 py-1 ${filter.key === f.key ? 'bg-surface font-medium text-brand shadow-sm' : 'text-muted hover:text-ink'}`}>{f.label}</Link>)}
              </nav>
            }
          >
            {list.length === 0 ? <Empty>{all.length ? 'Nothing here.' : 'No deployment yet. Add one to start a pilot.'}</Empty> : (
              <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {list.map((p) => {
                  const ready = readiness(p);
                  const facility = facilityById.get(p.facilityId);
                  return (
                    <li key={p.id}>
                      <Link href={`/pilots/${p.id}`} className="group flex h-full flex-col rounded-xl border border-line bg-surface p-4 transition hover:border-brand/40 hover:shadow-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-medium group-hover:text-brand">{p.name}</p>
                            <p className="font-mono text-xs text-subtle">{p.code}</p>
                          </div>
                          <PilotStatus status={p.status} />
                        </div>
                        <p className="mt-3 text-sm text-soft">{KIND_WORDS[p.kind]?.label ?? p.kind} on <Classification value={p.dataClassification} /></p>
                        {p.objectives && <p className="mt-2 line-clamp-2 text-sm text-muted">{p.objectives}</p>}
                        <div className="mt-auto pt-4">
                          <p className={`text-sm font-medium ${TONE_TEXT[ready.tone]}`}>{ready.text}</p>
                          <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-xs text-muted">
                            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              {facility && <span className="inline-flex items-center gap-1"><Building2 aria-hidden className="h-3.5 w-3.5" />{facility.name}</span>}
                              <span className="inline-flex items-center gap-1"><Gauge aria-hidden className="h-3.5 w-3.5" />{p.assetIds.length} equipment</span>
                            </span>
                            <span className="inline-flex items-center gap-1"><TimeAgo at={p.createdAt} prefix="added" /><ChevronRight aria-hidden className="h-3.5 w-3.5" /></span>
                          </div>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
