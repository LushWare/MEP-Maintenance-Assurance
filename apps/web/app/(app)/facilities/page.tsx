import { Building2, Clock, Gauge, LayoutGrid, List } from 'lucide-react';
import Link from 'next/link';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Chip, Empty, Field, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { Facility } from '@/lib/types';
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

function FacilityGrid({ facilities }: { facilities: Facility[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {facilities.map((f) => (
        <Link
          key={f.id}
          href={`/facilities/${f.id}`}
          className="group flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] transition-colors hover:border-brand/50"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand">{f.code}</p>
              <p className="mt-1 truncate text-base font-semibold group-hover:text-brand">{f.name}</p>
            </div>
            {f.facilityType && <Chip>{f.facilityType}</Chip>}
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted"><Clock aria-hidden className="h-3.5 w-3.5" />{f.timezone}</p>
          <div className="mt-4 flex gap-4 border-t border-line pt-3 text-sm">
            <span className="flex items-center gap-1.5"><Gauge aria-hidden className="h-4 w-4 text-muted" /><b>{f._count?.assets ?? 0}</b> <span className="text-muted">equipment</span></span>
            <span className="flex items-center gap-1.5"><Building2 aria-hidden className="h-4 w-4 text-muted" /><b>{f._count?.buildings ?? 0}</b> <span className="text-muted">buildings</span></span>
          </div>
        </Link>
      ))}
    </div>
  );
}

function FacilityList({ facilities }: { facilities: Facility[] }) {
  return (
    <Card>
      <Table head={['Code', 'Name', 'Type', 'Time zone', 'Buildings', 'Equipment']}>
        {facilities.map((f) => (
          <tr key={f.id}>
            <Td className="font-medium"><Link href={`/facilities/${f.id}`} className="text-brand hover:underline">{f.code}</Link></Td>
            <Td>{f.name}</Td>
            <Td>{f.facilityType ?? '—'}</Td>
            <Td>{f.timezone}</Td>
            <Td>{f._count?.buildings ?? 0}</Td>
            <Td>{f._count?.assets ?? 0}</Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

export default async function FacilitiesPage(props: PageProps<'/facilities'>) {
  const { view: raw } = await props.searchParams;
  const view: View = raw === 'list' ? 'list' : 'grid';
  const session = await requireSession();
  const facilities = await api<Facility[]>('/api/asset/v1/facilities');
  const canCreate = hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  return (
    <>
      <PageHeader
        hideTitle
        title="Facilities"
        subtitle="Sites whose equipment is under maintenance assurance. Open a facility to see its equipment."
        action={
          <div className="flex items-center gap-3">
            <ViewToggle view={view} />
            {canCreate && (
              <ModalForm triggerLabel="Add New Facility" title="Add new facility" action={createFacility} submitLabel="Create facility">
                <Field label="Code" hint="Upper case letters, digits, - and _"><input name="code" required className={inputCls} placeholder="HQ-01" /></Field>
                <Field label="Name"><input name="name" required className={inputCls} /></Field>
                <Field label="Time zone" hint="IANA name, e.g. Asia/Colombo"><input name="timezone" required className={inputCls} placeholder="Asia/Colombo" /></Field>
                <Field label="Type (optional)"><input name="facilityType" className={inputCls} placeholder="OFFICE" /></Field>
              </ModalForm>
            )}
          </div>
        }
      />
      {!facilities.ok ? <ApiError result={facilities} what="facilities" /> : facilities.data.length === 0 ? <Card><Empty>No facilities yet.</Empty></Card> : view === 'grid' ? <FacilityGrid facilities={facilities.data} /> : <FacilityList facilities={facilities.data} />}
    </>
  );
}
