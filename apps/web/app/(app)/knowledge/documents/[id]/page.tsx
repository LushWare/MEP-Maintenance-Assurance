import { BookOpen, Download, FileText, History, ShieldCheck, Upload } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ACCEPT, Authority, KINDS, KnowledgeStatus, KnowledgeTabs, nice, NotApprovedBanner } from '@/components/knowledge';
import { ApiError, Card, dangerButtonCls, Empty, Field, fmtDate, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { archiveDocument, decideDocument, submitDocument, updateDocument, uploadVersion, withdrawVersion } from '../../actions';

export const metadata = { title: 'Engineering Document' };

interface Version {
  id: string; versionNo: number; status: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; extractionStatus: string; extractionNote: string | null;
  scanStatus: string; changeNote: string | null; uploadedBy: string; uploadedAt: string; textLength: number; textPreview: string | null;
}
interface Doc {
  id: string; referenceKey: string; kind: string; title: string; publisher: string | null; documentNumber: string | null; edition: string | null; section: string | null; url: string | null;
  description: string | null; publicationDate: string | null; effectiveDate: string | null; equipmentTypeKeys: string[]; componentTypes: string[]; parameterKeys: string[];
  status: string; scope: 'TENANT' | 'PLATFORM'; authoritative: boolean; verified: boolean; createdBy: string | null; createdAt: string; submittedBy: string | null; submittedAt: string | null;
  approvedBy: string | null; approvedAt: string | null;
  versions: Version[];
  citations: { id: string; locator: string | null; documentVersionId: string | null; item: { id: string; knowledgeKey: string; version: number; title: string; status: string } }[];
  approvals: { id: string; decision: string; decidedBy: string; decidedAt: string; comment: string | null }[];
  history: { seq: string; action: string; actorId: string | null; reason: string | null; occurredAt: string }[];
  workflow: { editable: boolean; canSubmit: boolean; inReview: boolean; canDecide: boolean; canUpload: boolean };
}

const short = (id: string | null | undefined) => (id ? id.slice(0, 8) : '—');
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const day = (v: string | null) => (v ? v.slice(0, 10) : '');

export default async function DocumentPage(props: PageProps<'/knowledge/documents/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const r = await api<Doc>(`/api/asset/v1/documents/${encodeURIComponent(id)}`);
  if (!r.ok) return (<><KnowledgeTabs active="/knowledge/documents" /><ApiError result={r} what="document" /></>);
  const d = r.data;
  const w = d.workflow;
  const href = (v: Version) => `/documents/${d.id}/${v.id}`;

  return (
    <>
      <PageHeader hideTitle title={d.title} />
      <KnowledgeTabs active="/knowledge/documents" />
      <div className="mb-4 text-sm"><Link href="/knowledge/documents" className="text-brand">← Documents</Link></div>

      <div className="mb-6">
        <div className="mb-1 flex flex-wrap items-center gap-2"><KnowledgeStatus status={d.status} /><Authority authoritative={d.authoritative} /><span className="text-xs text-muted">{nice(d.kind)}</span></div>
        <h1 className="text-xl font-semibold">{d.title}</h1>
        <div className="font-mono text-xs text-muted">{d.referenceKey}{d.documentNumber ? ` · ${d.documentNumber}` : ''}{d.edition ? ` · ${d.edition}` : ''}</div>
      </div>

      {!d.authoritative && (
        <NotApprovedBanner>
          <strong>Not approved.</strong> {d.status === 'RETIRED' ? 'This document is archived; existing citations keep pointing at its versions.' : 'Knowledge citing this document cannot be approved until a second engineer approves the document.'}
        </NotApprovedBanner>
      )}

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Card title="Details" icon={BookOpen} className="xl:col-span-2">
          {d.description && <p className="mb-4 text-sm text-soft">{d.description}</p>}
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <Meta label="Publisher" value={d.publisher ?? ''} />
            <Meta label="Section" value={d.section ?? ''} />
            <Meta label="Link" value={d.url ?? ''} />
            <Meta label="Published" value={day(d.publicationDate)} />
            <Meta label="Effective" value={day(d.effectiveDate)} />
            <Meta label="Equipment" value={d.equipmentTypeKeys.join(', ')} />
            <Meta label="Components" value={d.componentTypes.join(', ')} />
            <Meta label="Parameters" value={d.parameterKeys.join(', ')} />
          </dl>
        </Card>
        <Card title="Governance" icon={ShieldCheck}>
          <dl className="grid gap-2 text-sm">
            <Meta label="Registered" value={`${fmtDate(d.createdAt)}${d.createdBy ? ` by ${short(d.createdBy)}` : ''}`} />
            <Meta label="Submitted" value={d.submittedAt ? `${fmtDate(d.submittedAt)} by ${short(d.submittedBy)}` : ''} />
            <Meta label="Approved" value={d.approvedAt ? `${fmtDate(d.approvedAt)} by ${short(d.approvedBy)}` : ''} />
          </dl>
          {engineer && d.scope === 'TENANT' && (
            <div className="mt-5 grid gap-4 border-t border-line pt-4">
              {w.canSubmit && <ActionForm action={submitDocument.bind(null, d.id)} submitLabel={d.status === 'APPROVED' ? 'Submit new file for review' : 'Submit for review'} />}
              {w.inReview && (w.canDecide ? (
                <>
                  <ActionForm action={decideDocument.bind(null, d.id, 'APPROVED')} submitLabel="Approve">
                    <Field label="Comment (optional)"><textarea name="comment" rows={2} className={inputCls} /></Field>
                  </ActionForm>
                  <ActionForm action={decideDocument.bind(null, d.id, 'REJECTED')} submitLabel="Reject" submitClassName={dangerButtonCls}>
                    <Field label="Reason for rejection"><textarea name="comment" rows={2} required className={inputCls} /></Field>
                  </ActionForm>
                </>
              ) : <p className="text-sm text-muted">Waiting for another engineer: whoever registered, submitted or uploaded it cannot approve it.</p>)}
              {d.status !== 'RETIRED' && (
                <ActionForm action={archiveDocument.bind(null, d.id)} submitLabel="Archive" submitClassName={dangerButtonCls}>
                  <Field label="Reason for archiving"><input name="reason" required minLength={3} className={inputCls} /></Field>
                </ActionForm>
              )}
            </div>
          )}
        </Card>
      </div>

      <Card title={`File Versions (${d.versions.length})`} icon={FileText} className="mb-6">
        {d.versions.length === 0 ? <Empty>No file uploaded. A document can be approved as a record only, but a file makes it searchable.</Empty> : (
          <div className="grid gap-4">
            {d.versions.map((v) => (
              <div key={v.id} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><strong>v{v.versionNo}</strong><span className="truncate">{v.fileName}</span><KnowledgeStatus status={v.status} /></div>
                    <div className="text-xs text-muted">{size(v.sizeBytes)} · {v.mimeType} · uploaded {fmtDate(v.uploadedAt)} by {short(v.uploadedBy)}</div>
                    <div className="font-mono text-[10px] text-subtle">sha256 {v.sha256}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a href={href(v)} className={smallGhostCls}><Download aria-hidden className="mr-1 inline h-3.5 w-3.5" />Download</a>
                    {engineer && v.status === 'DRAFT' && <ActionForm action={withdrawVersion.bind(null, d.id, v.id)} submitLabel="Withdraw" submitClassName={smallGhostCls} />}
                  </div>
                </div>
                {v.changeNote && <p className="mt-2 text-sm text-soft">{v.changeNote}</p>}
                <div className="mt-2 text-xs text-muted">
                  Text: {nice(v.extractionStatus)}{v.textLength ? ` · ${v.textLength.toLocaleString()} characters` : ''}{v.extractionNote ? ` · ${v.extractionNote}` : ''} · malware scan: {nice(v.scanStatus)}
                </div>
                {v.textPreview && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-brand">Extracted text preview</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-inset p-3 text-xs">{v.textPreview}{v.textLength > v.textPreview.length ? '\n…' : ''}</pre>
                  </details>
                )}
              </div>
            ))}
          </div>
        )}
        {engineer && w.canUpload && (
          <ActionForm action={uploadVersion.bind(null, d.id)} submitLabel="Upload file" className="mt-5 grid gap-3 border-t border-line pt-4 lg:grid-cols-3">
            <Field label={d.versions.length ? 'New file version' : 'File'} hint="Up to 20 MB. The file is never changed after upload."><input type="file" name="file" required accept={ACCEPT} className={inputCls} /></Field>
            <Field label="What changed (optional)"><input name="changeNote" className={inputCls} /></Field>
            <Field label="Text for images or scans (optional)"><textarea name="manualText" rows={1} className={inputCls} /></Field>
          </ActionForm>
        )}
        {engineer && !w.canUpload && d.scope === 'TENANT' && d.status !== 'RETIRED' && <p className="mt-4 text-xs text-muted"><Upload aria-hidden className="mr-1 inline h-3.5 w-3.5" />A file version is already pending; approve, reject or withdraw it before uploading another.</p>}
      </Card>

      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <Card title={`Cited by (${d.citations.length})`}>
          {d.citations.length === 0 ? <Empty>No knowledge cites this document.</Empty> : (
            <Table head={['Knowledge item', 'Where', 'Status']}>
              {d.citations.map((c) => (
                <tr key={c.id}>
                  <Td><Link href={`/knowledge/${c.item.id}`} className="text-brand hover:underline">{c.item.title}</Link><div className="font-mono text-[11px] text-muted">{c.item.knowledgeKey} · v{c.item.version}</div></Td>
                  <Td className="text-xs">{c.locator ?? '—'}{c.documentVersionId && <div className="text-muted">file v{d.versions.find((v) => v.id === c.documentVersionId)?.versionNo ?? '?'}</div>}</Td>
                  <Td><KnowledgeStatus status={c.item.status} /></Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title="Decisions and Audit Trail" icon={History}>
          {d.approvals.length === 0 && d.history.length === 0 ? <Empty>No recorded changes.</Empty> : (
            <ol className="grid gap-2 text-sm">
              {d.approvals.map((a) => (
                <li key={a.id}><KnowledgeStatus status={a.decision} /> <span className="text-xs text-muted">{fmtDate(a.decidedAt)} by {short(a.decidedBy)}</span>{a.comment && <div className="text-soft">{a.comment}</div>}</li>
              ))}
              {d.history.map((h) => (
                <li key={h.seq} className="flex flex-wrap gap-x-2">
                  <span className="font-mono text-xs text-subtle">#{h.seq}</span><span className="font-medium">{nice(h.action)}</span>
                  <span className="text-xs text-muted">{fmtDate(h.occurredAt)}{h.actorId ? ` by ${short(h.actorId)}` : ''}</span>
                  {h.reason && <span className="w-full text-soft">{h.reason}</span>}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      {engineer && w.editable && (
        <Card title="Edit Details">
          <ActionForm action={updateDocument.bind(null, d.id)} submitLabel="Save" className="grid gap-3 lg:grid-cols-3">
            <Field label="Title"><input name="title" defaultValue={d.title} required minLength={3} className={inputCls} /></Field>
            <Field label="Kind"><select name="kind" defaultValue={d.kind} className={inputCls}>{KINDS.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</select></Field>
            <Field label="Publisher"><input name="publisher" defaultValue={d.publisher ?? ''} className={inputCls} /></Field>
            <Field label="Document number"><input name="documentNumber" defaultValue={d.documentNumber ?? ''} className={inputCls} /></Field>
            <Field label="Edition"><input name="edition" defaultValue={d.edition ?? ''} className={inputCls} /></Field>
            <Field label="Section"><input name="section" defaultValue={d.section ?? ''} className={inputCls} /></Field>
            <Field label="Publication date"><input type="date" name="publicationDate" defaultValue={day(d.publicationDate)} className={inputCls} /></Field>
            <Field label="Effective date"><input type="date" name="effectiveDate" defaultValue={day(d.effectiveDate)} className={inputCls} /></Field>
            <Field label="Link"><input type="url" name="url" defaultValue={d.url ?? ''} className={inputCls} /></Field>
            <Field label="Equipment types"><input name="equipmentTypes" defaultValue={d.equipmentTypeKeys.join(', ')} className={inputCls} /></Field>
            <Field label="Component types"><input name="componentTypes" defaultValue={d.componentTypes.join(', ')} className={inputCls} /></Field>
            <Field label="Parameter keys"><input name="parameterKeys" defaultValue={d.parameterKeys.join(', ')} className={inputCls} /></Field>
            <div className="lg:col-span-3"><Field label="Description"><textarea name="description" rows={2} defaultValue={d.description ?? ''} className={inputCls} /></Field></div>
          </ActionForm>
        </Card>
      )}
      {!engineer && <p className="text-xs text-muted">Only engineers register, edit and approve documents.</p>}
    </>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{label}</dt>
      <dd className={`truncate ${value ? '' : 'text-muted'}`}>{value || '—'}</dd>
    </div>
  );
}
