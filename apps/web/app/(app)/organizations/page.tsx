import { Building2, Check, Factory, Gauge } from 'lucide-react';
import Link from 'next/link';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Chip, Empty, Field, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { activeOrganization, organizations } from '@/lib/org';
import { hasRole, requireSession } from '@/lib/session';
import type { Facility } from '@/lib/types';
import { createOrganization, moveFacility } from './actions';

export const metadata = { title: 'Organizations' };

const SECTORS = ['Food manufacturing', 'Food & beverage distribution', 'Retail', 'Healthcare', 'Hospitality', 'Offices', 'Data centres', 'Pharmaceuticals', 'Education'];

export default async function OrganizationsPage() {
  const session = await requireSession();
  const [list, active, facilities] = await Promise.all([organizations(), activeOrganization(), api<Facility[]>('/api/asset/v1/facilities')]);
  const canManage = hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR');
  const limits = list.ok ? list.data.limits : null;
  const orgs = list.ok ? list.data.organizations : [];
  const sitesOf = new Map<string, Facility[]>();
  for (const f of facilities.ok ? facilities.data : []) sitesOf.set(f.organizationId, [...(sitesOf.get(f.organizationId) ?? []), f]);

  return (
    <>
      <PageHeader
        title="Organizations"
        subtitle={
          limits
            ? `Each organization groups the sites of one infrastructure: up to ${limits.facilitiesPerOrganization} sites, each with up to ${limits.equipmentPerFacility} pieces of equipment. Choose which one you see from the header.`
            : 'Each organization groups the sites of one infrastructure. Choose which one you see from the header.'
        }
        action={canManage && (
          <ModalForm triggerLabel="Add New Organization" title="Add New Organization" description="A client whose sites you look after, such as a hospital group or a food manufacturer. Add its sites on the Facilities page afterwards." action={createOrganization} submitLabel="Create organization">
            <Field label="Name"><input name="name" required minLength={2} maxLength={120} className={inputCls} placeholder="e.g. City Hospital Group" /></Field>
            <Field label="Short code" hint="Capitals, numbers, - and _, e.g. CITY-HOSP"><input name="code" required pattern="[A-Za-z0-9][A-Za-z0-9_\-]{1,39}" className={`${inputCls} uppercase`} placeholder="CITY-HOSP" /></Field>
            <Field label="What does it do?" hint="Optional. Pick one or type your own">
              <input name="sector" list="org-sectors" className={inputCls} placeholder="e.g. Healthcare" />
              <datalist id="org-sectors">{SECTORS.map((t) => <option key={t} value={t} />)}</datalist>
            </Field>
            <Field label="Description" hint="Optional"><textarea name="description" rows={2} maxLength={2000} className={inputCls} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="switch" defaultChecked className="accent-brand" />Show this organization now</label>
          </ModalForm>
        )}
      />
      {!list.ok ? <ApiError result={list} what="organizations" /> : orgs.length === 0 ? (
        <Card><Empty>No organizations yet.{canManage ? ' Add the first one to start adding sites.' : ' Ask a system administrator to add one.'}</Empty></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {orgs.map((o) => {
            const sites = sitesOf.get(o.id) ?? [];
            const others = orgs.filter((x) => x.id !== o.id && (!limits || x.facilityCount < limits.facilitiesPerOrganization));
            return (
              <Card
                key={o.id}
                icon={Building2}
                title={<>{o.name}{o.id === active?.id && <Chip tone="brand"><Check aria-hidden className="mr-1 inline h-3 w-3" />Showing</Chip>}</>}
                action={<span className="text-xs text-muted">{o.code}</span>}
              >
                <p className="text-sm text-soft">{[o.sector, o.description].filter(Boolean).join(' · ') || 'No description'}</p>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <span className="flex items-center gap-1.5"><Factory aria-hidden className="h-4 w-4 text-muted" /><b>{o.facilityCount}</b><span className="text-muted">{limits ? `of ${limits.facilitiesPerOrganization} sites` : 'sites'}</span></span>
                  <span className="flex items-center gap-1.5"><Gauge aria-hidden className="h-4 w-4 text-muted" /><b>{o.equipmentCount}</b><span className="text-muted">equipment</span></span>
                </div>
                {sites.length > 0 && (
                  <ul className="mt-4 divide-y divide-line border-t border-line">
                    {sites.map((f) => (
                      <li key={f.id} className="flex items-center justify-between gap-3 py-2.5">
                        <span className="min-w-0">
                          <Link href={`/facilities/${f.id}`} className="block truncate text-sm font-medium text-brand hover:underline">{f.name}</Link>
                          <span className="block text-xs text-muted">{f.code} · {f._count?.assets ?? 0}{limits ? ` of ${limits.equipmentPerFacility}` : ''} equipment</span>
                        </span>
                        {canManage && others.length > 0 && (
                          <ModalForm triggerLabel="Move" triggerClassName={smallGhostCls} plusIcon={false} title={`Move ${f.name}`} description="The site keeps its buildings, areas, equipment and history." action={moveFacility.bind(null, f.id)} submitLabel="Move site">
                            <Field label="Move to"><select name="organizationId" required className={inputCls}>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
                          </ModalForm>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
