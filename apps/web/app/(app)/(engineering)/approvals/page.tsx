import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { createReference, decide } from './actions';

export const metadata = { title: 'Engineering Approvals' };

type Base = { id: string; createdBy: string; createdAt: string; rationale?: string; sourceReferenceIds?: string[]; version: number };
interface Pending {
  limitSets: (Base & { parameter: { parameterKey: string; assetId: string }; unit: string; warningHigh: number | null; warningLow: number | null; criticalHigh: number | null; criticalLow: number | null; designValue: number | null })[];
  settings: (Base & { settingKey: string; assetId: string; valueNumber: number; unit: string })[];
  specifications: (Base & { fieldKey: string; assetId: string; valueNumber: number | null; valueText: string | null; valueBool: boolean | null; unit: string | null; sourceReferenceId: string | null })[];
}
interface Reference { id: string; referenceKey: string; kind: string; title: string; documentNumber: string | null }

export default async function ApprovalsPage() {
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [pending, refs] = await Promise.all([api<Pending>('/api/asset/v1/approvals/pending'), api<Reference[]>('/api/asset/v1/references')]);

  const Decide = ({ type, id, author }: { type: string; id: string; author: string }) =>
    !engineer ? null : author === session.userId ? <p className="text-xs text-muted">You proposed this: another engineer must approve it.</p> : (
      <div className="flex flex-wrap gap-2">
        <ActionForm action={decide.bind(null, type, id, 'APPROVED')} submitLabel="Approve" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" placeholder="Comment" className="min-w-0 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-sm text-ink placeholder:text-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" /></ActionForm>
        <ActionForm action={decide.bind(null, type, id, 'REJECTED')} submitLabel="Reject" submitClassName={ghostButtonCls} />
      </div>
    );

  return (
    <>
      <PageHeader hideTitle title="Engineering Approvals" subtitle="Limits, settings and OEM values take effect only after a second HVAC engineer approves them. Approved values are immutable; changes are new versions." />
      {!pending.ok ? <ApiError result={pending} what="pending approvals" /> : (
        <div className="space-y-6">
          <Card title={`Limit Sets (${pending.data.limitSets.length})`}>
            {pending.data.limitSets.length === 0 ? <Empty>None waiting.</Empty> : (
              <Table head={['Parameter', 'Values', 'Rationale', 'Proposed', 'Decision']}>
                {pending.data.limitSets.map((l) => (
                  <tr key={l.id}>
                    <Td><span className="font-mono text-xs">{l.parameter.parameterKey}</span><div><Link href={`/assets/${l.parameter.assetId}`} className="text-xs text-brand">asset</Link> · v{l.version}</div></Td>
                    <Td className="text-xs">{[['design', l.designValue], ['warn low', l.warningLow], ['warn high', l.warningHigh], ['crit low', l.criticalLow], ['crit high', l.criticalHigh]].filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(' · ')} {l.unit}</Td>
                    <Td className="max-w-xs text-xs">{l.rationale}<div className="text-muted">refs: {l.sourceReferenceIds?.join(', ')}</div></Td>
                    <Td className="text-xs">{fmtDate(l.createdAt)}</Td>
                    <Td><Decide type="LIMIT_SET" id={l.id} author={l.createdBy} /></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          <Card title={`Settings (${pending.data.settings.length})`}>
            {pending.data.settings.length === 0 ? <Empty>None waiting.</Empty> : (
              <Table head={['Setting', 'Value', 'Rationale', 'Decision']}>
                {pending.data.settings.map((s) => (
                  <tr key={s.id}>
                    <Td><span className="font-mono text-xs">{s.settingKey}</span><div><Link href={`/assets/${s.assetId}`} className="text-xs text-brand">asset</Link> · v{s.version}</div></Td>
                    <Td>{s.valueNumber} {s.unit}</Td>
                    <Td className="max-w-xs text-xs">{s.rationale}</Td>
                    <Td><Decide type="SETTING" id={s.id} author={s.createdBy} /></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          <Card title={`OEM / Nameplate Values (${pending.data.specifications.length})`}>
            {pending.data.specifications.length === 0 ? <Empty>None waiting.</Empty> : (
              <Table head={['Field', 'Value', 'Source', 'Decision']}>
                {pending.data.specifications.map((s) => (
                  <tr key={s.id}>
                    <Td><span className="font-mono text-xs">{s.fieldKey}</span><div><Link href={`/assets/${s.assetId}`} className="text-xs text-brand">asset</Link></div></Td>
                    <Td>{String(s.valueNumber ?? s.valueText ?? s.valueBool)} {s.unit}</Td>
                    <Td className="text-xs">{s.sourceReferenceId ?? <Badge status="UNKNOWN" label="no source: cannot be verified" />}</Td>
                    <Td><Decide type="SPECIFICATION" id={s.id} author={s.createdBy} /></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Engineering References">
          {!refs.ok ? <ApiError result={refs} what="references" /> : refs.data.length === 0 ? <Empty>No references. Every approved value must cite one.</Empty> : (
            <ul className="space-y-1 text-sm">{refs.data.map((r) => <li key={r.id}><span className="font-medium">{r.referenceKey}</span> · {r.title} <span className="text-xs text-muted">({r.kind}) id {r.id}</span></li>)}</ul>
          )}
        </Card>
        {engineer && (
          <Card title="Add Reference">
            <ActionForm action={createReference} submitLabel="Add reference" className="space-y-3">
              <Field label="Key"><input name="referenceKey" required className={inputCls} placeholder="OEM.MAKER.AHU-IOM" /></Field>
              <Field label="Kind"><select name="kind" className={inputCls}>{['OEM_MANUAL', 'DATASHEET', 'STANDARD', 'GUIDELINE', 'SOP', 'ENGINEERING_NOTE'].map((k) => <option key={k}>{k}</option>)}</select></Field>
              <Field label="Title"><input name="title" required className={inputCls} /></Field>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Document no."><input name="documentNumber" className={inputCls} /></Field>
                <Field label="Edition"><input name="edition" className={inputCls} /></Field>
                <Field label="Section"><input name="section" className={inputCls} /></Field>
              </div>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
