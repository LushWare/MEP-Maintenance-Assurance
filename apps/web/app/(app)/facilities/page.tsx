import { AlertTriangle, Bell, Building2, CheckCircle2, Factory, Gauge, LayoutGrid, List } from 'lucide-react';
import Link from 'next/link';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Empty, Field, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { activeOrganization, organizations, orgAssets, orgFacilities } from '@/lib/org';
import { hasRole, requireSession } from '@/lib/session';
import type { AlertRow, AssetRow, Facility } from '@/lib/types';
import { createFacility } from './actions';

export const metadata = { title: 'Facilities' };

type View = 'grid' | 'list';

function ViewToggle({ view }: { view: View }) {
  const item = (v: View, label: string, Icon: typeof List) => (
    <Link
      href={v === 'grid' ? '/facilities' : '/facilities?view=list'}
      aria-current={view === v ? 'page' : undefined}
      aria-label={`${label} view`}
      title={`${label} view`}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${view === v ? 'bg-surface text-brand shadow-sm' : 'text-muted hover:text-ink'}`}
    >
      <Icon aria-hidden className="h-4 w-4" />
    </Link>
  );
  return (
    <div role="group" aria-label="Layout" className="inline-flex gap-0.5 rounded-lg border border-line bg-inset p-0.5">
      {item('grid', 'Grid', LayoutGrid)}
      {item('list', 'List', List)}
    </div>
  );
}

interface Health { equipment: number; watched: number; alerts: number; urgent: number }
const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

function HealthLine({ h }: { h: Health | undefined }) {
  if (!h || h.equipment === 0) return <span className="text-muted">No equipment yet</span>;
  if (h.urgent) return <span className="inline-flex items-center gap-1.5 font-medium text-bad"><AlertTriangle aria-hidden className="h-4 w-4" />{h.urgent} urgent alert{h.urgent === 1 ? '' : 's'}</span>;
  if (h.alerts) return <span className="inline-flex items-center gap-1.5 font-medium text-warn"><Bell aria-hidden className="h-4 w-4" />{h.alerts} alert{h.alerts === 1 ? '' : 's'} to look at</span>;
  return <span className="inline-flex items-center gap-1.5 font-medium text-ok"><CheckCircle2 aria-hidden className="h-4 w-4" />All quiet</span>;
}

function FacilityGrid({ facilities, health }: { facilities: Facility[]; health: Map<string, Health> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {facilities.map((f) => {
        const h = health.get(f.code);
        return (
          <Link
            key={f.id}
            href={`/facilities/${f.id}`}
            className="group flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] transition-colors hover:border-brand/50"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-base font-semibold group-hover:text-brand">{f.name}</p>
                <p className="mt-0.5 text-xs text-muted">{f.facilityType ? nice(f.facilityType) : 'Site'} · {f.code}</p>
              </div>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand"><Factory aria-hidden className="h-5 w-5" /></span>
            </div>
            <p className="mt-4 text-sm"><HealthLine h={h} /></p>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-sm">
              <span className="flex items-center gap-1.5"><Building2 aria-hidden className="h-4 w-4 text-muted" /><b>{f._count?.buildings ?? 0}</b> <span className="text-muted">building{f._count?.buildings === 1 ? '' : 's'}</span></span>
              <span className="flex items-center gap-1.5"><Gauge aria-hidden className="h-4 w-4 text-muted" /><b>{f._count?.assets ?? 0}</b> <span className="text-muted">equipment</span>{h && h.equipment > 0 && <span className="text-xs text-subtle">({h.watched} watched)</span>}</span>
            </div>
          </Link>
        );
      })}
    </div>
  );
}

function FacilityList({ facilities, health }: { facilities: Facility[]; health: Map<string, Health> }) {
  return (
    <Card>
      <Table head={['Site', 'Type', 'Buildings', 'Equipment', 'Right now']}>
        {facilities.map((f) => (
          <tr key={f.id}>
            <Td><Link href={`/facilities/${f.id}`} className="font-medium text-brand hover:underline">{f.name}</Link><div className="text-xs text-muted">{f.code}</div></Td>
            <Td>{f.facilityType ? nice(f.facilityType) : '—'}</Td>
            <Td>{f._count?.buildings ?? 0}</Td>
            <Td>{f._count?.assets ?? 0}</Td>
            <Td className="text-sm"><HealthLine h={health.get(f.code)} /></Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

const TYPES = ['Office', 'Hospital', 'Hotel', 'Data centre', 'Factory', 'Warehouse', 'Laboratory', 'Shopping centre', 'School', 'Residential'];
const ZONES = ['Asia/Colombo', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'Australia/Sydney', 'UTC'];

export default async function FacilitiesPage(props: PageProps<'/facilities'>) {
  const { view: raw } = await props.searchParams;
  const view: View = raw === 'list' ? 'list' : 'grid';
  const session = await requireSession();
  const [facilities, assets, alerts, org, orgs] = await Promise.all([
    orgFacilities(),
    orgAssets(),
    api<AlertRow[]>('/api/monitoring/v1/alerts'),
    activeOrganization(),
    organizations(),
  ]);
  // Sites of the organisation in the header, at most `maxSites` of them (ADR-101).
  const maxSites = orgs.ok ? orgs.data.limits.facilitiesPerOrganization : null;
  const siteCount = facilities.ok ? facilities.data.length : 0;
  const full = maxSites !== null && siteCount >= maxSites;
  // Per site, keyed by facility code (the equipment list carries the code).
  const health = new Map<string, Health>();
  const codeOf = new Map<string, string>();
  for (const a of assets.ok ? assets.data : []) {
    const h = health.get(a.facility.code) ?? { equipment: 0, watched: 0, alerts: 0, urgent: 0 };
    health.set(a.facility.code, { ...h, equipment: h.equipment + 1, watched: h.watched + (a.monitoringEnabled ? 1 : 0) });
    codeOf.set(a.id, a.facility.code);
  }
  for (const al of alerts.ok ? alerts.data : []) {
    const code = codeOf.get(al.assetId);
    const h = code ? health.get(code) : undefined;
    if (h) { h.alerts += 1; if (al.severity === 'CRITICAL') h.urgent += 1; }
  }
  const canCreate = !!org && hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  return (
    <>
      <PageHeader
        hideTitle
        title="Facilities"
        subtitle={org
          ? <>The sites of <b className="font-semibold text-ink">{org.name}</b> and how their equipment is doing{maxSites !== null && <> ({siteCount} of {maxSites} sites)</>}. Open a site to see its buildings, areas and equipment.</>
          : 'Your sites and how their equipment is doing. Open a site to see its buildings, areas and equipment.'}
        action={
          <div className="flex items-center gap-3">
            <ViewToggle view={view} />
            {canCreate && full && <span className="text-xs text-muted">{org.name} has {maxSites} sites, the most allowed</span>}
            {canCreate && !full && (
              <ModalForm triggerLabel="Add New Facility" title={`Add New Facility to ${org.name}`} description="A site (branch) with buildings and equipment. You can add buildings, areas and equipment after it is created." action={createFacility} submitLabel="Create facility">
                <input type="hidden" name="organizationId" value={org.id} />
                <Field label="Name"><input name="name" required className={inputCls} placeholder="e.g. Head Office" /></Field>
                <Field label="Short code" hint="Capitals, numbers, - and _, e.g. HQ-01"><input name="code" required className={`${inputCls} uppercase`} placeholder="HQ-01" /></Field>
                <Field label="What kind of site?" hint="Optional. Pick one or type your own">
                  <input name="facilityType" list="facility-types" className={inputCls} placeholder="e.g. Office" />
                  <datalist id="facility-types">{TYPES.map((t) => <option key={t} value={t} />)}</datalist>
                </Field>
                <Field label="Time zone" hint="Used for working hours and schedules">
                  <input name="timezone" required list="time-zones" defaultValue="Asia/Colombo" className={inputCls} />
                  <datalist id="time-zones">{ZONES.map((z) => <option key={z} value={z} />)}</datalist>
                </Field>
              </ModalForm>
            )}
          </div>
        }
      />
      {!facilities.ok ? <ApiError result={facilities} what="facilities" /> : !org ? <Card><Empty>There is no organization yet. <Link href="/organizations" className="text-brand hover:underline">Add one</Link>, then add its sites here.</Empty></Card> : facilities.data.length === 0 ? <Card><Empty>{org.name} has no sites yet. Add the first one to get started.</Empty></Card> : view === 'grid' ? <FacilityGrid facilities={facilities.data} health={health} /> : <FacilityList facilities={facilities.data} health={health} />}
    </>
  );
}
