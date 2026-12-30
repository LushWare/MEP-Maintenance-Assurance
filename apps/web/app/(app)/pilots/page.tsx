import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, fmtDate, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow, Facility } from '@/lib/types';
import { Classification, PilotStatus, type PilotRow } from '@/components/pilot-ui';
import { createPilot } from './actions';

export const metadata = { title: 'Pilots' };

export default async function PilotsPage() {
  const session = await requireSession();
  const canCreate = hasRole(session, 'FACILITY_MANAGER', 'HVAC_ENGINEER', 'SYSTEM_ADMIN');
  const [pilots, facilities, assets] = await Promise.all([
    api<PilotRow[]>('/api/assurance/v1/pilots'),
    api<Facility[]>('/api/asset/v1/facilities'),
    api<AssetRow[]>('/api/asset/v1/assets'),
  ]);

  return (
    <>
      <PageHeader
        title="Pilots"
        subtitle="A pilot starts only after its engineering commissioning checklist is approved by an HVAC engineer other than the one who prepared it. Every deployment states what its data is: a demonstration is always SIMULATED, and no simulated result is pilot performance."
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Deployments" className="xl:col-span-2">
          {!pilots.ok ? <ApiError result={pilots} what="pilots" /> : pilots.data.length === 0 ? <Empty>No deployment yet.</Empty> : (
            <Table head={['Code', 'Kind', 'Data', 'Status', 'Assets', 'Latest review', 'Created']}>
              {pilots.data.map((p) => (
                <tr key={p.id}>
                  <Td><Link href={`/pilots/${p.id}`} className="font-medium hover:underline">{p.code}</Link><div className="text-xs text-muted">{p.name}</div></Td>
                  <Td className="text-xs">{p.kind}</Td>
                  <Td><Classification value={p.dataClassification} /></Td>
                  <Td><PilotStatus status={p.status} /></Td>
                  <Td>{p.assetIds.length}</Td>
                  <Td className="text-xs">{p.reviews[0] ? <><Badge status={p.reviews[0].decision ?? 'PENDING_REVIEW'} /> {p.reviews[0].blockingGaps} gap(s)</> : '—'}</Td>
                  <Td className="text-xs">{fmtDate(p.createdAt)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        {canCreate && (
          <Card title="New deployment">
            {!facilities.ok ? <ApiError result={facilities} what="facilities" /> : (
              <ActionForm action={createPilot} submitLabel="Create" className="space-y-3">
                <Field label="Code" hint="Upper case, e.g. PILOT-01"><input name="code" required pattern="[A-Z0-9][A-Z0-9_.\-]{1,39}" className={inputCls} /></Field>
                <Field label="Name"><input name="name" required minLength={3} className={inputCls} /></Field>
                <Field label="Kind"><select name="kind" className={inputCls}>{['PILOT', 'VALIDATION', 'DEMONSTRATION'].map((x) => <option key={x}>{x}</option>)}</select></Field>
                <Field label="Data classification" hint="A demonstration is SIMULATED only"><select name="dataClassification" className={inputCls}>{['SIMULATED', 'ACTUAL', 'MIXED'].map((x) => <option key={x}>{x}</option>)}</select></Field>
                <Field label="Facility"><select name="facilityId" className={inputCls}>{facilities.data.map((f) => <option key={f.id} value={f.id}>{f.code}</option>)}</select></Field>
                <Field label="Assets" hint="In the facility above">
                  {assets.ok ? <select name="assetIds" multiple size={6} className={inputCls}>{assets.data.map((a) => <option key={a.id} value={a.id}>{a.assetTag}</option>)}</select> : <ApiError result={assets} what="assets" />}
                </Field>
                <Field label="Objectives"><textarea name="objectives" rows={3} className={inputCls} /></Field>
              </ActionForm>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
