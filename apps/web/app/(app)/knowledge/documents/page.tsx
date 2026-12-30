import { FileText } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { ACCEPT, Authority, KINDS, KnowledgeStatus, KnowledgeTabs, nice } from '@/components/knowledge';
import { ApiError, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { createDocument } from '../actions';

export const metadata = { title: 'Engineering Documents' };

interface DocumentRow {
  id: string; referenceKey: string; kind: string; title: string; publisher: string | null; documentNumber: string | null; edition: string | null;
  status: string; equipmentTypeKeys: string[]; authoritative: boolean; versionCount: number; citationCount: number; companyId: string | null;
  latestVersion: { versionNo: number; status: string; fileName: string; extractionStatus: string; uploadedAt: string } | null;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default async function DocumentsPage(props: PageProps<'/knowledge/documents'>) {
  const sp = await props.searchParams;
  const filter = { q: one(sp.q), status: one(sp.status), kind: one(sp.kind), equipmentType: one(sp.equipmentType) };
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
  const docs = await api<DocumentRow[]>(`/api/asset/v1/documents${qs ? `?${qs}` : ''}`);

  return (
    <>
      <PageHeader hideTitle title="Engineering Documents" subtitle="Manuals, datasheets, standards, SOPs and other sources. Every file is kept as an immutable, hashed version; an engineer other than the uploader approves it before knowledge can rest on it." action={engineer ? (
        <ModalForm wide triggerLabel="Add New Document" title="Add New Document" description="Registered as a draft. An engineer other than the uploader approves it." action={createDocument} submitLabel="Register draft">
          <div className="grid gap-3 lg:grid-cols-3">
            <Field label="Reference key" hint="Your identifier, e.g. OEM-AHU-01-IOM"><input name="referenceKey" required className={inputCls} /></Field>
            <Field label="Kind"><select name="kind" required className={inputCls}>{KINDS.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</select></Field>
            <Field label="Title"><input name="title" required minLength={3} className={inputCls} /></Field>
            <Field label="Publisher / manufacturer"><input name="publisher" className={inputCls} /></Field>
            <Field label="Document number"><input name="documentNumber" className={inputCls} /></Field>
            <Field label="Edition / revision"><input name="edition" className={inputCls} /></Field>
            <Field label="Publication date"><input type="date" name="publicationDate" className={inputCls} /></Field>
            <Field label="Effective date"><input type="date" name="effectiveDate" className={inputCls} /></Field>
            <Field label="Link (optional)"><input type="url" name="url" className={inputCls} /></Field>
            <Field label="Equipment types"><input name="equipmentTypes" className={inputCls} placeholder="AHU, CHW_PUMP" /></Field>
            <Field label="Component types"><input name="componentTypes" className={inputCls} /></Field>
            <Field label="Parameter keys"><input name="parameterKeys" className={inputCls} /></Field>
            <div className="lg:col-span-3"><Field label="Description"><textarea name="description" rows={2} className={inputCls} /></Field></div>
            <Field label="File (optional, up to 20 MB)" hint="PDF, Word, Excel, image or text. Text is extracted for search."><input type="file" name="file" accept={ACCEPT} className={inputCls} /></Field>
            <div className="lg:col-span-2"><Field label="Text for images or scans (optional)" hint="Typed text used for search when a file has no extractable text."><textarea name="manualText" rows={2} className={inputCls} /></Field></div>
          </div>
        </ModalForm>
      ) : undefined} />
      <KnowledgeTabs active="/knowledge/documents" />

      <Card title="Documents" icon={FileText} className="mb-6">
        <form className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" method="get">
          <Field label="Search"><input name="q" defaultValue={filter.q} className={inputCls} placeholder="Title, key, number, publisher" /></Field>
          <Field label="Kind">
            <select name="kind" defaultValue={filter.kind} className={inputCls}><option value="">All</option>{KINDS.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</select>
          </Field>
          <Field label="Status">
            <select name="status" defaultValue={filter.status} className={inputCls}>
              <option value="">All</option>
              {[['APPROVED', 'Approved'], ['IN_REVIEW', 'Under review'], ['DRAFT', 'Draft'], ['REJECTED', 'Rejected'], ['RETIRED', 'Archived']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="Equipment type">
            <select name="equipmentType" defaultValue={filter.equipmentType} className={inputCls}><option value="">All</option><option value="AHU">AHU</option><option value="CHW_PUMP">Chilled-water pump</option></select>
          </Field>
          <div className="flex items-end gap-2">
            <button type="submit" className={ghostButtonCls}>Filter</button>
            {qs && <Link href="/knowledge/documents" className="text-sm text-brand">Clear</Link>}
          </div>
        </form>

        {!docs.ok ? <ApiError result={docs} what="documents" /> : docs.data.length === 0 ? <Empty>No documents{qs ? ' match these filters' : ' registered yet'}.</Empty> : (
          <Table head={['Document', 'Kind', 'Latest file', 'Cited by', 'Status']}>
            {docs.data.map((d) => (
              <tr key={d.id}>
                <Td>
                  <Link href={`/knowledge/documents/${d.id}`} className="font-medium text-brand hover:underline">{d.title}</Link>
                  <div className="font-mono text-[11px] text-muted">{d.referenceKey}{d.documentNumber ? ` · ${d.documentNumber}` : ''}{d.edition ? ` · ${d.edition}` : ''}{d.publisher ? ` · ${d.publisher}` : ''}</div>
                </Td>
                <Td className="text-xs">{nice(d.kind)}</Td>
                <Td className="text-xs">
                  {d.latestVersion ? <>v{d.latestVersion.versionNo} · {d.latestVersion.fileName}<div className="text-muted">{fmtDate(d.latestVersion.uploadedAt)} · text {nice(d.latestVersion.extractionStatus)}</div></> : <span className="text-muted">no file</span>}
                </Td>
                <Td className="text-xs">{d.citationCount} item(s)</Td>
                <Td><div className="flex flex-col gap-1"><KnowledgeStatus status={d.status} /><Authority authoritative={d.authoritative} /></div></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

    </>
  );
}
