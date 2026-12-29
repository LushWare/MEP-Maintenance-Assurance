import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ProcedureStatus } from '@/components/procedure-view';
import { ApiError, Card, Empty, Field, ghostButtonCls, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { adoptProcedure, createProcedure } from './actions';

export const metadata = { title: 'Procedures' };

interface Row {
  id: string; procedureKey: string; title: string; equipmentTypes: string[]; scope: 'TENANT' | 'PLATFORM'; adopted: boolean;
  published: { id: string; version: string; approvedAt: string | null } | null;
  open: { id: string; version: string; status: string } | null;
  versions: { id: string; version: string; status: string }[];
}
interface Requirement { requirementKey: string; title: string; equipmentType: string }
interface Template { equipmentType: string }

export default async function ProceduresPage() {
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [list, requirements, templates] = await Promise.all([
    api<Row[]>('/api/assurance/v1/procedure-builder'),
    engineer ? api<Requirement[]>('/api/assurance/v1/requirements') : null,
    engineer ? api<Template[]>('/api/asset/v1/templates') : null,
  ]);
  const tenant = list.ok ? list.data.filter((r) => r.scope === 'TENANT') : [];
  const platform = list.ok ? list.data.filter((r) => r.scope === 'PLATFORM') : [];
  const types = templates?.ok ? [...new Set(templates.data.map((t) => t.equipmentType))].sort() : [];
  const reqs = requirements?.ok ? [...new Map(requirements.data.map((r) => [r.requirementKey, r])).values()] : [];

  return (
    <>
      <PageHeader hideTitle title="Procedures" subtitle="Build your organisation's maintenance procedures. A version is used for work only after another HVAC engineer approves it, which publishes it." />
      {!list.ok ? <ApiError result={list} what="procedures" /> : (
        <div className="space-y-6">
          <Card title={`Your procedures (${tenant.length})`}>
            {tenant.length === 0 ? <Empty>None yet. Adopt a platform procedure below, or start one from scratch.</Empty> : (
              <Table head={['Procedure', 'Equipment', 'Published', 'In progress', '']}>
                {tenant.map((r) => (
                  <tr key={r.id}>
                    <Td><Link href={`/procedures/${(r.open ?? r.published ?? r.versions[0])?.id}`} className="font-medium text-brand hover:underline">{r.title}</Link><div className="font-mono text-xs text-muted">{r.procedureKey}</div></Td>
                    <Td>{r.equipmentTypes.join(', ')}</Td>
                    <Td>{r.published ? <Link href={`/procedures/${r.published.id}`} className="hover:underline">v{r.published.version}</Link> : <span className="text-xs text-warn">not published</span>}</Td>
                    <Td>{r.open ? <Link href={`/procedures/${r.open.id}`} className="inline-flex items-center gap-2 hover:underline">v{r.open.version} <ProcedureStatus status={r.open.status} /></Link> : '—'}</Td>
                    <Td className="text-xs text-muted">{r.versions.length} version(s)</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card title={`Platform procedures (${platform.length})`}>
            <p className="mb-3 text-xs text-muted">Illustrative examples, not approved engineering content. Adopting copies one into your organisation as a draft for your engineers to adapt, cite and approve.</p>
            {platform.length === 0 ? <Empty>None.</Empty> : (
              <Table head={['Procedure', 'Equipment', 'Version', '']}>
                {platform.map((r) => (
                  <tr key={r.id}>
                    <Td><Link href={`/procedures/${r.versions[0]?.id}`} className="font-medium text-brand hover:underline">{r.title}</Link><div className="font-mono text-xs text-muted">{r.procedureKey}</div></Td>
                    <Td>{r.equipmentTypes.join(', ')}</Td>
                    <Td>{r.versions[0] ? <span className="inline-flex items-center gap-2">v{r.versions[0].version} <ProcedureStatus status={r.versions[0].status} /></span> : '—'}</Td>
                    <Td>{r.adopted ? <span className="text-xs text-muted">adopted</span> : engineer ? <ActionForm action={adoptProcedure.bind(null, r.procedureKey)} submitLabel="Adopt" submitClassName={ghostButtonCls} /> : null}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          {engineer && (
            <Card title="New procedure">
              <ActionForm action={createProcedure} submitLabel="Create draft" className="grid gap-4 md:grid-cols-2">
                <Field label="Key" hint="Upper case, dot separated, e.g. AHU.PROC.COIL_CLEAN"><input name="procedureKey" required pattern="[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*" className={inputCls} /></Field>
                <Field label="Equipment type">
                  <select name="equipmentType" required className={inputCls}>{types.map((t) => <option key={t}>{t}</option>)}</select>
                </Field>
                <Field label="Title"><input name="title" required minLength={5} className={inputCls} /></Field>
                <Field label="Requirements it fulfils" hint="Hold Ctrl or Cmd to choose several">
                  <select name="requirementKeys" multiple required size={Math.min(6, Math.max(3, reqs.length))} className={inputCls}>
                    {reqs.map((r) => <option key={r.requirementKey} value={r.requirementKey}>{r.requirementKey} · {r.title}</option>)}
                  </select>
                </Field>
                <div className="md:col-span-2"><Field label="Objective"><textarea name="objective" required minLength={10} rows={2} className={inputCls} /></Field></div>
              </ActionForm>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
