import { AlertTriangle, FileText, Network, Search } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Authority, CATEGORIES, Category, categoryLabel, KnowledgeStatus, KnowledgeTabs, nice, NodeRef, NotApprovedBanner } from '@/components/knowledge';
import { ApiError, Card, Empty, Field, ghostButtonCls, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { requireSession } from '@/lib/session';

export const metadata = { title: 'Knowledge Search' };

interface ItemHit {
  id: string; knowledgeKey: string; version: number; title: string; summary: string | null; category: string; status: string; scope: string;
  equipmentTypes: string[]; rank: number; snippet: string | null; matchedBy: 'KEY' | 'TEXT' | 'FILTER'; authoritative: boolean;
}
interface DocHit { referenceId: string; referenceKey: string; title: string; kind: string; status: string; versionId: string; versionNo: number; versionStatus: string; snippet: string | null; page: number | null; authoritative: boolean }
interface SearchResult { items: ItemHit[]; documents: DocHit[]; notice: string | null }

interface ContextItem {
  id: string; knowledgeKey: string; version: number; title: string; summary: string | null; category: string; status: string; scope: string; authoritative: boolean; illustrative: boolean;
  sources: { referenceId: string; referenceKey: string; title: string; locator: string | null; status: string }[];
}
interface ContextResult {
  authoritative: Record<string, ContextItem[]>;
  drafts: ContextItem[];
  graph: { focus: string[]; nodes: { id: string; type: string; key: string; label: string }[]; edges: { from: string; relation: string; to: string; itemId: string; itemKey: string; status: string }[] };
  documents: { id: string; referenceKey: string; title: string; kind: string; status: string; authoritative: boolean }[];
  gaps: string[];
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

/** «term» markers from ts_headline, rendered as <mark> without trusting any HTML in the text. */
function Snippet({ text }: { text: string | null }) {
  if (!text) return null;
  const parts = text.split(/(«[^»]*»)/g);
  return <span className="text-xs text-soft">{parts.map((p, i) => (p.startsWith('«') ? <mark key={i} className="rounded bg-warn/20 px-0.5 text-ink">{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>))}</span>;
}

export default async function KnowledgeSearchPage(props: PageProps<'/knowledge/search'>) {
  const sp = await props.searchParams;
  const f = {
    q: one(sp.q), equipmentType: one(sp.equipmentType), componentType: one(sp.componentType), parameterKey: one(sp.parameterKey),
    subjectKey: one(sp.subjectKey), category: one(sp.category), includeDrafts: one(sp.includeDrafts) === 'true' ? 'true' : '',
  };
  await requireSession();
  const params = (keys: (keyof typeof f)[]) => new URLSearchParams(keys.filter((k) => f[k]).map((k) => [k, f[k]])).toString();
  const [search, context] = await Promise.all([
    f.q || f.componentType || f.parameterKey ? api<SearchResult>(`/api/asset/v1/knowledge/search?${params(['q', 'equipmentType', 'componentType', 'parameterKey', 'category', 'includeDrafts'])}`) : null,
    f.equipmentType ? api<ContextResult>(`/api/asset/v1/knowledge/context?${params(['equipmentType', 'componentType', 'parameterKey', 'subjectKey', 'includeDrafts'])}`) : null,
  ]);

  return (
    <>
      <PageHeader hideTitle title="Knowledge Search" subtitle="Find what is known about a piece of equipment, a component, a parameter or a failure mode. Approved knowledge comes first and is the only authority; drafts are shown only when you ask, and are marked." />
      <KnowledgeTabs active="/knowledge/search" />

      <Card title="Search" icon={Search} className="mb-6">
        <form method="get" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2"><Field label="Words or key" hint="Text, or an exact key such as AHU.FM.FILTER_LOADING or ahu.final_filter.dp"><input name="q" defaultValue={f.q} className={inputCls} placeholder="filter loading" /></Field></div>
          <Field label="Equipment type" hint="Needed for the context view">
            <select name="equipmentType" defaultValue={f.equipmentType} className={inputCls}><option value="">Any</option><option value="AHU">AHU</option><option value="CHW_PUMP">Chilled-water pump</option></select>
          </Field>
          <Field label="Category">
            <select name="category" defaultValue={f.category} className={inputCls}><option value="">Any</option>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}</select>
          </Field>
          <Field label="Component type"><input name="componentType" defaultValue={f.componentType} className={inputCls} placeholder="FILTER_BANK" /></Field>
          <Field label="Parameter key"><input name="parameterKey" defaultValue={f.parameterKey} className={inputCls} placeholder="ahu.final_filter.dp" /></Field>
          <Field label="Focus key (failure mode, requirement, procedure, rule)"><input name="subjectKey" defaultValue={f.subjectKey} className={inputCls} /></Field>
          <div className="flex items-end gap-4">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="includeDrafts" value="true" defaultChecked={!!f.includeDrafts} /> Include drafts</label>
            <button type="submit" className={ghostButtonCls}>Search</button>
          </div>
        </form>
      </Card>

      {!search && !context && <Empty>Enter words or a key, or choose an equipment type to see its knowledge context.</Empty>}

      {search && (!search.ok ? <ApiError result={search} what="search" /> : (
        <>
          {search.data.notice && <NotApprovedBanner>{search.data.notice}</NotApprovedBanner>}
          <div className="mb-6 grid gap-6 xl:grid-cols-2">
            <Card title={`Knowledge (${search.data.items.length})`}>
              {search.data.items.length === 0 ? <Empty>No knowledge matches.</Empty> : (
                <ul className="grid gap-3">
                  {search.data.items.map((i) => (
                    <li key={i.id} className={`rounded-xl border p-3 ${i.authoritative ? 'border-line' : 'border-warn/40 border-dashed'}`}>
                      <div className="mb-1 flex flex-wrap items-center gap-2"><Category category={i.category} /><KnowledgeStatus status={i.status} /><Authority authoritative={i.authoritative} />{i.matchedBy === 'KEY' && <span className="text-[11px] font-semibold uppercase text-brand">exact key</span>}</div>
                      <Link href={`/knowledge/${i.id}`} className="font-medium text-brand hover:underline">{i.title}</Link>
                      <div className="font-mono text-[11px] text-muted">{i.knowledgeKey} · v{i.version} · {i.equipmentTypes.join(', ')}{i.scope === 'PLATFORM' ? ' · platform' : ''}</div>
                      <div className="mt-1">{i.snippet ? <Snippet text={i.snippet} /> : <span className="text-xs text-soft">{i.summary}</span>}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={`Documents (${search.data.documents.length})`} icon={FileText}>
              {search.data.documents.length === 0 ? <Empty>{f.q ? 'No document text matches.' : 'Document text is searched when you enter words.'}</Empty> : (
                <ul className="grid gap-3">
                  {search.data.documents.map((d) => (
                    <li key={d.versionId} className={`rounded-xl border p-3 ${d.authoritative ? 'border-line' : 'border-warn/40 border-dashed'}`}>
                      <div className="mb-1 flex flex-wrap items-center gap-2"><KnowledgeStatus status={d.status} /><Authority authoritative={d.authoritative} /><span className="text-xs text-muted">{nice(d.kind)}</span></div>
                      <Link href={`/knowledge/documents/${d.referenceId}`} className="font-medium text-brand hover:underline">{d.title}</Link>
                      <div className="font-mono text-[11px] text-muted">{d.referenceKey} · file v{d.versionNo}{d.versionStatus !== 'APPROVED' ? ` (${nice(d.versionStatus)})` : ''}{d.page ? ` · around page ${d.page}` : ''}</div>
                      <div className="mt-1"><Snippet text={d.snippet} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      ))}

      {context && (!context.ok ? <ApiError result={context} what="knowledge context" /> : <ContextView c={context.data} />)}
    </>
  );
}

function ContextView({ c }: { c: ContextResult }) {
  const node = new Map(c.graph.nodes.map((n) => [n.id, n]));
  const categories = CATEGORIES.filter((k) => c.authoritative[k]?.length);
  return (
    <>
      {c.gaps.length > 0 && (
        <div role="note" className="mb-6 rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm">
          <div className="mb-2 flex items-center gap-2 font-semibold text-warn"><AlertTriangle aria-hidden className="h-4 w-4" /> Gaps in approved knowledge</div>
          <ul className="list-disc pl-5 text-soft">{c.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
        </div>
      )}

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Card title="Approved Knowledge" className="xl:col-span-2">
          {categories.length === 0 ? <Empty>No approved knowledge for this context.</Empty> : categories.map((k) => (
            <section key={k} className="mb-4 last:mb-0">
              <h3 className="mb-2 text-sm font-semibold">{categoryLabel(k)}</h3>
              <ul className="grid gap-2">{c.authoritative[k].map((i) => <ContextRow key={i.id} i={i} />)}</ul>
            </section>
          ))}
        </Card>
        <Card title="Approved Documents" icon={FileText}>
          {c.documents.length === 0 ? <Empty>None associated with this equipment.</Empty> : (
            <ul className="grid gap-2 text-sm">
              {c.documents.map((d) => (
                <li key={d.id}><Link href={`/knowledge/documents/${d.id}`} className="text-brand hover:underline">{d.title}</Link><div className="font-mono text-[11px] text-muted">{d.referenceKey} · {nice(d.kind)}</div>{!d.authoritative && <KnowledgeStatus status={d.status} />}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title={`Relationships (${c.graph.edges.length})`} icon={Network} className="mb-6">
        {c.graph.edges.length === 0 ? <Empty>No relationships recorded in {c.drafts.length ? 'approved ' : ''}knowledge for this focus.</Empty> : (
          <Table head={['From', 'Relation', 'To', 'Asserted by']}>
            {c.graph.edges.map((e, n) => {
              const from = node.get(e.from);
              const to = node.get(e.to);
              return (
                <tr key={`${e.itemId}-${n}`}>
                  <Td>{from ? <NodeRef type={from.type} nodeKey={from.key} label={from.label} /> : e.from}</Td>
                  <Td className="whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-soft">{nice(e.relation)}</Td>
                  <Td>{to ? <NodeRef type={to.type} nodeKey={to.key} label={to.label} /> : e.to}</Td>
                  <Td className="text-xs"><Link href={`/knowledge/${e.itemId}`} className="font-mono text-brand">{e.itemKey}</Link>{e.status !== 'APPROVED' && <div><KnowledgeStatus status={e.status} /></div>}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      {c.drafts.length > 0 && (
        <Card title={`Not Approved: Drafts and Items Under Review (${c.drafts.length})`}>
          <p className="mb-3 text-sm text-warn">For research only. These must not be used as engineering requirements.</p>
          <ul className="grid gap-2">{c.drafts.map((i) => <ContextRow key={i.id} i={i} />)}</ul>
        </Card>
      )}
    </>
  );
}

function ContextRow({ i }: { i: ContextItem }): ReactNode {
  return (
    <li className={`rounded-lg border p-3 ${i.authoritative ? 'border-line' : 'border-dashed border-warn/40'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/knowledge/${i.id}`} className="font-medium text-brand hover:underline">{i.title}</Link>
        {!i.authoritative && <><KnowledgeStatus status={i.status} /><Authority authoritative={false} illustrative={i.illustrative} /></>}
      </div>
      <div className="font-mono text-[11px] text-muted">{i.knowledgeKey} · v{i.version}{i.scope === 'PLATFORM' ? ' · platform' : ''}</div>
      {i.summary && <p className="mt-1 text-xs text-soft">{i.summary}</p>}
      {i.sources.length > 0 && <div className="mt-1 text-[11px] text-muted">Sources: {i.sources.map((s) => `${s.referenceKey}${s.locator ? ` (${s.locator})` : ''}`).join('; ')}</div>}
    </li>
  );
}
