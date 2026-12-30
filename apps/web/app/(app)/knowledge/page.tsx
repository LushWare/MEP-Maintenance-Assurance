import { BookOpen, CheckCircle2, Clock, FileText, Layers } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { Authority, CATEGORIES, Category, categoryLabel, KnowledgeStatus, KnowledgeTabs } from '@/components/knowledge';
import { ApiError, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls, StatCard, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { adoptItem, createItem } from './actions';

export const metadata = { title: 'Knowledge' };

export interface KnowledgeRow {
  id: string; knowledgeKey: string; version: number; category: string; title: string; summary: string | null; status: string; scope: 'TENANT' | 'PLATFORM';
  equipmentTypeKeys: string[]; componentTypes: string[]; parameterKeys: string[]; illustrative: boolean; sourceCount: number; linkCount: number;
  authoritative: boolean; adoptable: boolean; updatedAt: string; approvedAt: string | null;
}
interface Overview { items: { category: string; status: string; count: number }[]; platformItems: number; documents: { status: string; count: number }[]; itemsInReview: number }

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default async function KnowledgePage(props: PageProps<'/knowledge'>) {
  const sp = await props.searchParams;
  const filter = { category: one(sp.category), status: one(sp.status), equipmentType: one(sp.equipmentType), scope: one(sp.scope) };
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
  const [overview, items] = await Promise.all([api<Overview>('/api/asset/v1/knowledge/overview'), api<KnowledgeRow[]>(`/api/asset/v1/knowledge${qs ? `?${qs}` : ''}`)]);

  const count = (pred: (g: Overview['items'][number]) => boolean) => (overview.ok ? overview.data.items.filter(pred).reduce((n, g) => n + g.count, 0) : 0);
  const docsApproved = overview.ok ? overview.data.documents.filter((d) => d.status === 'APPROVED').reduce((n, d) => n + d.count, 0) : 0;
  const tenant = items.ok ? items.data.filter((i) => i.scope === 'TENANT') : [];
  const platform = items.ok ? items.data.filter((i) => i.scope === 'PLATFORM' && i.adoptable) : [];

  return (
    <>
      <PageHeader
        hideTitle
        title="Knowledge"
        action={engineer ? (
          <ModalForm wide triggerLabel="Add New Knowledge Item" title="Add New Knowledge Item" description="Saved as a draft. Another HVAC engineer approves it before it counts." action={createItem} submitLabel="Create draft">
            <div className="grid gap-3 lg:grid-cols-2">
            <Field label="Key" hint="Upper case, dotted, e.g. AHU.FM.FILTER_LOADING"><input name="knowledgeKey" required className={inputCls} placeholder="AHU.FM.FILTER_LOADING" /></Field>
            <Field label="Category">
              <select name="category" required className={inputCls}>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}</select>
            </Field>
            <div className="lg:col-span-2"><Field label="Title"><input name="title" required minLength={3} className={inputCls} /></Field></div>
            <div className="lg:col-span-2"><Field label="Summary" hint="One or two sentences. Required before review."><textarea name="summary" rows={2} className={inputCls} /></Field></div>
            <div className="lg:col-span-2"><Field label="Body" hint="Describe what is known. Do not write limits, intervals or quantities: those are approved per asset."><textarea name="body" rows={6} className={inputCls} /></Field></div>
            <Field label="Equipment types" hint="AHU, CHW_PUMP"><input name="equipmentTypes" required className={inputCls} placeholder="AHU" /></Field>
            <Field label="Component types" hint="From the equipment template, e.g. FILTER_BANK"><input name="componentTypes" className={inputCls} /></Field>
            <Field label="Parameter keys" hint="e.g. ahu.final_filter.dp"><input name="parameterKeys" className={inputCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Manufacturer (optional)"><input name="manufacturer" className={inputCls} /></Field>
              <Field label="Model (optional)"><input name="modelPattern" className={inputCls} /></Field>
            </div>
            </div>
          </ModalForm>
        ) : undefined}
        subtitle="Structured knowledge about equipment, components, parameters, failure mechanisms, maintenance and operation. Only approved knowledge, backed by approved source documents, is authoritative."
      />
      <KnowledgeTabs active="/knowledge" />

      {overview.ok && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Approved Items" value={count((g) => g.status === 'APPROVED')} icon={CheckCircle2} tone="ok" note="Authoritative in your organisation" href="/knowledge?status=APPROVED&scope=TENANT" />
          <StatCard label="Under Review" value={overview.data.itemsInReview} icon={Clock} tone="warn" note="Waiting for a second engineer" href="/knowledge?status=IN_REVIEW&scope=TENANT" />
          <StatCard label="Drafts" value={count((g) => g.status === 'DRAFT' || g.status === 'REJECTED')} icon={Layers} tone="neutral" note={`${overview.data.platformItems} illustrative platform items available`} href="/knowledge?status=DRAFT&scope=TENANT" />
          <StatCard label="Approved Documents" value={docsApproved} icon={FileText} tone="brand" note="Sources knowledge can rest on" href="/knowledge/documents?status=APPROVED" />
        </div>
      )}

      <Card title="Library" icon={BookOpen} className="mb-6">
        <form className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" method="get">
          <Field label="Category">
            <select name="category" defaultValue={filter.category} className={inputCls}>
              <option value="">All</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select name="status" defaultValue={filter.status} className={inputCls}>
              <option value="">All</option>
              {[['APPROVED', 'Approved'], ['IN_REVIEW', 'Under review'], ['DRAFT', 'Draft'], ['REJECTED', 'Rejected'], ['SUPERSEDED', 'Superseded'], ['RETIRED', 'Archived']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="Equipment type">
            <select name="equipmentType" defaultValue={filter.equipmentType} className={inputCls}>
              <option value="">All</option>
              <option value="AHU">AHU</option>
              <option value="CHW_PUMP">Chilled-water pump</option>
            </select>
          </Field>
          <Field label="Scope">
            <select name="scope" defaultValue={filter.scope} className={inputCls}>
              <option value="">Organisation and platform</option>
              <option value="TENANT">My organisation</option>
              <option value="PLATFORM">Platform (illustrative)</option>
            </select>
          </Field>
          <div className="flex items-end gap-2">
            <button type="submit" className={ghostButtonCls}>Filter</button>
            {qs && <Link href="/knowledge" className="text-sm text-brand">Clear</Link>}
          </div>
        </form>

        {!items.ok ? <ApiError result={items} what="knowledge" /> : tenant.length === 0 ? (
          <Empty>No knowledge in your organisation{qs ? ' matches these filters' : ' yet'}. Adopt platform items below or create one.</Empty>
        ) : (
          <Table head={['Item', 'Category', 'Applies to', 'Sources', 'Status', 'Updated']}>
            {tenant.map((i) => (
              <tr key={i.id}>
                <Td>
                  <Link href={`/knowledge/${i.id}`} className="font-medium text-brand hover:underline">{i.title}</Link>
                  <div className="font-mono text-[11px] text-muted">{i.knowledgeKey} · v{i.version}</div>
                </Td>
                <Td><Category category={i.category} /></Td>
                <Td className="text-xs">{i.equipmentTypeKeys.join(', ')}{i.componentTypes.length ? <div className="text-muted">{i.componentTypes.slice(0, 3).join(', ')}{i.componentTypes.length > 3 ? ' …' : ''}</div> : null}</Td>
                <Td className="text-xs">{i.sourceCount === 0 ? <span className="text-warn">none</span> : i.sourceCount} · {i.linkCount} links</Td>
                <Td><div className="flex flex-col gap-1"><KnowledgeStatus status={i.status} /><Authority authoritative={i.authoritative} illustrative={i.illustrative} /></div></Td>
                <Td className="text-xs">{fmtDate(i.updatedAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {items.ok && platform.length > 0 && (
        <Card title={`Platform Knowledge to Adopt (${platform.length})`} className="mb-6">
          <p className="mb-4 text-sm text-muted">
            Illustrative drafts shipped with the platform for AHUs and chilled-water pumps. They cite no sources and contain no limits. Adopt one to make it your own draft, cite your documents, and have a second engineer approve it.
          </p>
          <Table head={['Item', 'Category', 'Equipment', engineer ? 'Adopt' : '']}>
            {platform.map((i) => (
              <tr key={i.id}>
                <Td>
                  <Link href={`/knowledge/${i.id}`} className="font-medium text-brand hover:underline">{i.title}</Link>
                  <div className="font-mono text-[11px] text-muted">{i.knowledgeKey}</div>
                </Td>
                <Td><Category category={i.category} /></Td>
                <Td className="text-xs">{i.equipmentTypeKeys.join(', ')}</Td>
                <Td>{engineer && <ActionForm action={adoptItem.bind(null, i.id)} submitLabel="Adopt" submitClassName={smallGhostCls} />}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

    </>
  );
}
