import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Card, Empty, Field, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { Facility } from '@/lib/types';
import { createFacility } from './actions';

export const metadata = { title: 'Facilities' };

export default async function FacilitiesPage() {
  const session = await requireSession();
  const facilities = await api<Facility[]>('/api/asset/v1/facilities');
  return (
    <>
      <PageHeader hideTitle title="Facilities" subtitle="Sites whose equipment is under maintenance assurance." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="All facilities" className="lg:col-span-2">
          {!facilities.ok ? <ApiError result={facilities} what="facilities" /> : facilities.data.length === 0 ? <Empty>No facilities yet.</Empty> : (
            <Table head={['Code', 'Name', 'Type', 'Time zone', 'Assets']}>
              {facilities.data.map((f) => (
                <tr key={f.id}>
                  <Td className="font-medium"><Link href={`/facilities/${f.id}`} className="text-brand hover:underline">{f.code}</Link></Td>
                  <Td>{f.name}</Td>
                  <Td>{f.facilityType ?? '—'}</Td>
                  <Td>{f.timezone}</Td>
                  <Td>{f._count?.assets ?? 0}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        {hasRole(session, 'SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') && (
          <Card title="Add facility">
            <ActionForm action={createFacility} submitLabel="Create facility" className="space-y-3">
              <Field label="Code" hint="Upper case letters, digits, - and _"><input name="code" required className={inputCls} placeholder="HQ-01" /></Field>
              <Field label="Name"><input name="name" required className={inputCls} /></Field>
              <Field label="Time zone" hint="IANA name, e.g. Asia/Colombo"><input name="timezone" required className={inputCls} placeholder="Asia/Colombo" /></Field>
              <Field label="Type (optional)"><input name="facilityType" className={inputCls} placeholder="OFFICE" /></Field>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
