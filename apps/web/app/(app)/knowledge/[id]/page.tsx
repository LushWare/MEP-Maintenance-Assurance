import { FileText, GitBranch, History, Link2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Authority, CATEGORIES, Category, categoryLabel, KnowledgeStatus, KnowledgeTabs, nice, NODE_TYPES, NodeRef, NotApprovedBanner, RELATIONS } from '@/components/knowledge';
import { ApiError, Card, dangerButtonCls, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import {
  addLink, addSource, adoptItem, archiveItem, confirmReviewed, decideItem, newVersion, removeLink, removeSource, submitItem, updateItem, withdrawItem,
} from '../actions';

export const metadata = { title: 'Knowledge Item' };

interface Source {
  id: string; locator: string | null; excerpt: string | null; createdAt: string;
  reference: { id: string; referenceKey: string; title: string; kind: string; status: string; publisher: string | null; documentNumber: string | null; edition: string | null };
  documentVersion: { id: string; versionNo: number; status: string; fileName: string } | null;
}
interface KnowledgeLink { id: string; fromType: string; fromKey: string; fromLabel: string | null; relation: string; toType: string; toKey: string; toLabel: string | null; note: string | null }
interface Item {
  id: string; knowledgeKey: string; version: number; category: string; kind: string | null; title: string; summary: string | null; body: string | null; status: string;
  scope: 'TENANT' | 'PLATFORM'; authoritative: boolean; illustrative: boolean; equipmentTypeKeys: string[]; componentTypes: string[]; parameterKeys: string[];
  manufacturer: string | null; modelPattern: string | null; createdBy: string | null; createdAt: string; submittedBy: string | null; submittedAt: string | null;
  approvedBy: string | null; approvedAt: string | null; lastReviewedAt: string | null; effectiveFrom: string | null; effectiveTo: string | null; updatedAt: string;
  adoptedFromId: string | null; sources: Source[]; links: KnowledgeLink[];
  versions: { id: string; version: number; status: string; createdAt: string; approvedAt: string | null; effectiveTo: string | null }[];
  approvals: { id: string; decision: string; decidedBy: string; decidedAt: string; comment: string | null; subjectSha256: string | null }[];
  history: { seq: string; action: string; actorId: string | null; reason: string | null; occurredAt: string; entryHash: string }[];
  workflow: { editable: boolean; submitProblems: string[]; approveProblems: string[]; canAdopt: boolean; canCreateVersion: boolean };
}
interface DocumentOption { id: string; referenceKey: string; title: string; status: string; latestVersion: { id: string; versionNo: number; status: string } | null }

export default async function KnowledgeItemPage(props: PageProps<'/knowledge/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const r = await api<Item>(`/api/asset/v1/knowledge/${encodeURIComponent(id)}`);
  if (!r.ok) return (<><KnowledgeTabs active="/knowledge" /><ApiError result={r} what="knowledge item" /></>);
  const item = r.data;
  const w = item.workflow;
  const docs = engineer && w.editable ? await api<DocumentOption[]>('/api/asset/v1/documents') : null;
  const citable = docs?.ok ? docs.data.filter((d) => d.status !== 'RETIRED' && d.status !== 'REJECTED') : [];

  return (
    <>
      <PageHeader hideTitle title={item.title} />
      <KnowledgeTabs active="/knowledge" />
      <div className="mb-4 text-sm"><Link href="/knowledge" className="text-brand">← Library</Link></div>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2"><Category category={item.category} /><KnowledgeStatus status={item.status} /><Authority authoritative={item.authoritative} illustrative={item.illustrative} /></div>
          <h1 className="text-xl font-semibold">{item.title}</h1>
          <div className="font-mono text-xs text-muted">{item.knowledgeKey} · version {item.version} · {item.scope === 'PLATFORM' ? 'platform content' : 'your organisation'}</div>
        </div>
      </div>

      {!item.authoritative && (
        <NotApprovedBanner>
          <strong>Not authoritative.</strong>{' '}
          {item.scope === 'PLATFORM'
            ? 'This is illustrative platform content with no cited sources. Adopt it, cite approved documents and have it approved before relying on it.'
            : item.status === 'SUPERSEDED' ? 'A newer approved version replaces this one.' : item.status === 'RETIRED' ? 'This item is archived.' : 'This item has not been approved by a second engineer. Treat it as research, not as an engineering basis.'}
        </NotApprovedBanner>
      )}

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Card title="Content" className="xl:col-span-2">
          {item.summary ? <p className="mb-4 font-medium">{item.summary}</p> : <p className="mb-4 text-sm text-warn">No summary yet (needed before review).</p>}
          {item.body ? <div className="whitespace-pre-wrap text-sm leading-relaxed text-soft">{item.body}</div> : <Empty>No body.</Empty>}
          <dl className="mt-6 grid gap-3 text-sm sm:grid-cols-2">
            <Meta label="Equipment types" value={item.equipmentTypeKeys.join(', ')} />
            <Meta label="Component types" value={item.componentTypes.join(', ')} />
            <Meta label="Parameters" value={item.parameterKeys.join(', ')} />
            <Meta label="Manufacturer / model" value={[item.manufacturer, item.modelPattern].filter(Boolean).join(' · ')} />
          </dl>
        </Card>

        <Card title="Governance" icon={ShieldCheck}>
          <dl className="grid gap-2 text-sm">
            <Meta label="Created" value={`${fmtDate(item.createdAt)}${item.createdBy ? ` by ${short(item.createdBy)}` : ''}`} />
            <Meta label="Submitted" value={item.submittedAt ? `${fmtDate(item.submittedAt)} by ${short(item.submittedBy)}` : ''} />
            <Meta label="Approved" value={item.approvedAt ? `${fmtDate(item.approvedAt)} by ${short(item.approvedBy)}` : ''} />
            <Meta label="Effective" value={item.effectiveFrom ? `${fmtDate(item.effectiveFrom)}${item.effectiveTo ? ` to ${fmtDate(item.effectiveTo)}` : ''}` : ''} />
            <Meta label="Last reviewed" value={item.lastReviewedAt ? fmtDate(item.lastReviewedAt) : ''} />
          </dl>

          {engineer && (
            <div className="mt-5 grid gap-4 border-t border-line pt-4">
              {w.canAdopt && <ActionForm action={adoptItem.bind(null, item.id)} submitLabel="Adopt into my organisation" />}
              {w.editable && (w.submitProblems.length
                ? <Problems title="Before it can be submitted" problems={w.submitProblems} />
                : <ActionForm action={submitItem.bind(null, item.id)} submitLabel="Submit for review" />)}
              {item.status === 'IN_REVIEW' && (
                <>
                  {w.approveProblems.length ? <Problems title="You cannot approve this item" problems={w.approveProblems} /> : (
                    <ActionForm action={decideItem.bind(null, item.id, 'APPROVED')} submitLabel="Approve">
                      <Field label="Comment (optional)"><textarea name="comment" rows={2} className={inputCls} /></Field>
                    </ActionForm>
                  )}
                  {item.submittedBy !== session.userId && (
                    <ActionForm action={decideItem.bind(null, item.id, 'REJECTED')} submitLabel="Reject" submitClassName={dangerButtonCls}>
                      <Field label="Reason for rejection"><textarea name="comment" rows={2} required className={inputCls} /></Field>
                    </ActionForm>
                  )}
                  <ActionForm action={withdrawItem.bind(null, item.id)} submitLabel="Withdraw to draft" submitClassName={ghostButtonCls} />
                </>
              )}
              {item.status === 'APPROVED' && item.scope === 'TENANT' && (
                <ActionForm action={confirmReviewed.bind(null, item.id)} submitLabel="Confirm still valid" submitClassName={ghostButtonCls}>
                  <Field label="Review note"><input name="reason" required minLength={3} className={inputCls} /></Field>
                </ActionForm>
              )}
              {w.canCreateVersion && <ActionForm action={newVersion.bind(null, item.id)} submitLabel="Start a new version" submitClassName={ghostButtonCls} />}
              {item.scope === 'TENANT' && item.status !== 'RETIRED' && item.status !== 'SUPERSEDED' && (
                <ActionForm action={archiveItem.bind(null, item.id)} submitLabel="Archive" submitClassName={dangerButtonCls}>
                  <Field label="Reason for archiving"><input name="reason" required minLength={3} className={inputCls} /></Field>
                </ActionForm>
              )}
            </div>
          )}
        </Card>
      </div>

      <Card title={`Sources (${item.sources.length})`} icon={FileText} className="mb-6">
        {item.sources.length === 0 ? <Empty>No source cited. Approved knowledge must rest on at least one approved document.</Empty> : (
          <Table head={['Document', 'File version', 'Where', 'Document status', w.editable && engineer ? '' : ' ']}>
            {item.sources.map((s) => (
              <tr key={s.id}>
                <Td>
                  <Link href={`/knowledge/documents/${s.reference.id}`} className="font-medium text-brand hover:underline">{s.reference.title}</Link>
                  <div className="font-mono text-[11px] text-muted">{s.reference.referenceKey}{s.reference.documentNumber ? ` · ${s.reference.documentNumber}` : ''}{s.reference.edition ? ` · ${s.reference.edition}` : ''}</div>
                </Td>
                <Td className="text-xs">{s.documentVersion ? <>v{s.documentVersion.versionNo} · {s.documentVersion.fileName} <KnowledgeStatus status={s.documentVersion.status} /></> : <span className="text-muted">document record only</span>}</Td>
                <Td className="text-xs">{s.locator ?? '—'}{s.excerpt && <div className="mt-1 italic text-muted">“{s.excerpt}”</div>}</Td>
                <Td><KnowledgeStatus status={s.reference.status} /></Td>
                <Td>{w.editable && engineer && <ActionForm action={removeSource.bind(null, item.id, s.id)} submitLabel="Remove" submitClassName={smallGhostCls} />}</Td>
              </tr>
            ))}
          </Table>
        )}
        {w.editable && engineer && (
          <div className="mt-5 border-t border-line pt-4">
            {docs && !docs.ok ? <ApiError result={docs} what="documents" /> : citable.length === 0 ? (
              <Empty>No documents to cite yet. <Link href="/knowledge/documents" className="text-brand">Register a document</Link> first.</Empty>
            ) : (
              <ActionForm action={addSource.bind(null, item.id)} submitLabel="Cite source" className="grid gap-3 lg:grid-cols-3">
                <Field label="Document" hint="The latest approved file version is cited unless the document has none.">
                  <select name="referenceId" required className={inputCls}>
                    {citable.map((d) => <option key={d.id} value={d.id}>{d.referenceKey} · {d.title} ({nice(d.status)})</option>)}
                  </select>
                </Field>
                <Field label="Page, section or table"><input name="locator" className={inputCls} placeholder="Section, page" /></Field>
                <Field label="Short excerpt (optional)"><input name="excerpt" className={inputCls} /></Field>
              </ActionForm>
            )}
          </div>
        )}
      </Card>

      <Card title={`Relationships (${item.links.length})`} icon={Link2} className="mb-6">
        {item.links.length === 0 ? <Empty>No relationships.</Empty> : (
          <Table head={['From', 'Relation', 'To', 'Note', '']}>
            {item.links.map((l) => (
              <tr key={l.id}>
                <Td><NodeRef type={l.fromType} nodeKey={l.fromKey} label={l.fromLabel} /></Td>
                <Td className="whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-soft">{nice(l.relation)}</Td>
                <Td><NodeRef type={l.toType} nodeKey={l.toKey} label={l.toLabel} /></Td>
                <Td className="text-xs text-muted">{l.note ?? ''}</Td>
                <Td>{w.editable && engineer && <ActionForm action={removeLink.bind(null, item.id, l.id)} submitLabel="Remove" submitClassName={smallGhostCls} />}</Td>
              </tr>
            ))}
          </Table>
        )}
        {w.editable && engineer && (
          <ActionForm action={addLink.bind(null, item.id)} submitLabel="Add relationship" className="mt-5 grid gap-3 border-t border-line pt-4 lg:grid-cols-4">
            <Field label="From type"><select name="fromType" defaultValue="EQUIPMENT_TYPE" className={inputCls}>{NODE_TYPES.map((t) => <option key={t} value={t}>{nice(t)}</option>)}</select></Field>
            <Field label="From key"><input name="fromKey" required defaultValue={item.equipmentTypeKeys[0] ?? ''} className={inputCls} /></Field>
            <Field label="Relation"><select name="relation" className={inputCls}>{RELATIONS.map((t) => <option key={t} value={t}>{nice(t)}</option>)}</select></Field>
            <div />
            <Field label="To type"><select name="toType" defaultValue="KNOWLEDGE_ITEM" className={inputCls}>{NODE_TYPES.map((t) => <option key={t} value={t}>{nice(t)}</option>)}</select></Field>
            <Field label="To key" hint="Component type, parameter key, knowledge key, rule key, PROC#criterion"><input name="toKey" required className={inputCls} /></Field>
            <Field label="Label (optional)"><input name="toLabel" className={inputCls} /></Field>
            <Field label="Note (optional)"><input name="note" className={inputCls} /></Field>
          </ActionForm>
        )}
      </Card>

      {w.editable && engineer && (
        <Card title="Edit" className="mb-6">
          <ActionForm action={updateItem.bind(null, item.id)} submitLabel="Save draft" className="grid gap-3 lg:grid-cols-2">
            <Field label="Category">
              <select name="category" defaultValue={item.category} className={inputCls}>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}</select>
            </Field>
            <Field label="Title"><input name="title" defaultValue={item.title} required minLength={3} className={inputCls} /></Field>
            <div className="lg:col-span-2"><Field label="Summary"><textarea name="summary" rows={2} defaultValue={item.summary ?? ''} className={inputCls} /></Field></div>
            <div className="lg:col-span-2"><Field label="Body" hint="No limits, intervals or quantities: those are approved per asset with their own evidence."><textarea name="body" rows={10} defaultValue={item.body ?? ''} className={inputCls} /></Field></div>
            <Field label="Equipment types"><input name="equipmentTypes" defaultValue={item.equipmentTypeKeys.join(', ')} required className={inputCls} /></Field>
            <Field label="Component types"><input name="componentTypes" defaultValue={item.componentTypes.join(', ')} className={inputCls} /></Field>
            <Field label="Parameter keys"><input name="parameterKeys" defaultValue={item.parameterKeys.join(', ')} className={inputCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Manufacturer"><input name="manufacturer" defaultValue={item.manufacturer ?? ''} className={inputCls} /></Field>
              <Field label="Model"><input name="modelPattern" defaultValue={item.modelPattern ?? ''} className={inputCls} /></Field>
            </div>
          </ActionForm>
          {item.status === 'REJECTED' && <p className="mt-3 text-xs text-muted">Saving a rejected item returns it to draft.</p>}
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Versions" icon={GitBranch}>
          <Table head={['Version', 'Status', 'Created', 'Approved']}>
            {item.versions.map((v) => (
              <tr key={v.id}>
                <Td>{v.id === item.id ? <strong>v{v.version}</strong> : <Link href={`/knowledge/${v.id}`} className="text-brand">v{v.version}</Link>}</Td>
                <Td><KnowledgeStatus status={v.status} /></Td>
                <Td className="text-xs">{fmtDate(v.createdAt)}</Td>
                <Td className="text-xs">{fmtDate(v.approvedAt)}</Td>
              </tr>
            ))}
          </Table>
          {item.approvals.length > 0 && (
            <div className="mt-5">
              <h3 className="mb-2 text-sm font-semibold">Decisions</h3>
              <ul className="grid gap-2 text-sm">
                {item.approvals.map((a) => (
                  <li key={a.id}>
                    <KnowledgeStatus status={a.decision} /> <span className="text-xs text-muted">{fmtDate(a.decidedAt)} by {short(a.decidedBy)}</span>
                    {a.comment && <div className="text-soft">{a.comment}</div>}
                    {a.subjectSha256 && <div className="font-mono text-[10px] text-subtle">sha256 {a.subjectSha256.slice(0, 16)}…</div>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        <Card title="Audit Trail" icon={History}>
          {item.history.length === 0 ? <Empty>No recorded changes in your organisation.</Empty> : (
            <ol className="grid gap-2 text-sm">
              {item.history.map((h) => (
                <li key={h.seq} className="flex flex-wrap gap-x-2">
                  <span className="font-mono text-xs text-subtle">#{h.seq}</span>
                  <span className="font-medium">{nice(h.action)}</span>
                  <span className="text-xs text-muted">{fmtDate(h.occurredAt)}{h.actorId ? ` by ${short(h.actorId)}` : ''}</span>
                  {h.reason && <span className="w-full text-soft">{h.reason}</span>}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}

const short = (id: string | null | undefined) => (id ? id.slice(0, 8) : '—');

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{label}</dt>
      <dd className={value ? '' : 'text-muted'}>{value || '—'}</dd>
    </div>
  );
}

function Problems({ title, problems }: { title: string; problems: string[] }) {
  return (
    <div className="rounded-lg border border-line p-3 text-sm">
      <div className="mb-1 font-medium">{title}</div>
      <ul className="list-disc pl-5 text-soft">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
    </div>
  );
}
