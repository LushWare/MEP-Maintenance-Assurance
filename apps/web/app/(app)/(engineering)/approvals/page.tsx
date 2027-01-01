import { BookMarked, CircleAlert, Gauge, Inbox, Library, SlidersHorizontal, Tag, Target } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { Guarantees, Step } from '@/components/explainer';
import { ApiError, Card, Chip, Empty, fmtDate, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { orgAssets } from '@/lib/org';
import { keyWords, levelWords, paramWords, unitWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
import { createReference, decide } from './actions';

export const metadata = { title: 'Engineering Approvals' };

type Base = { id: string; createdBy: string; createdAt: string; rationale?: string; sourceReferenceIds?: string[]; version: number };
type LimitSet = Base & {
  parameter: { parameterKey: string; assetId: string }; unit: string; operatingMode?: string | null;
  designValue: number | null; expectedMin: number | null; expectedMax: number | null;
  warningLow: number | null; warningHigh: number | null; criticalLow: number | null; criticalHigh: number | null;
};
type Setting = Base & { settingKey: string; assetId: string; valueNumber: number; unit: string };
type Spec = Base & { fieldKey: string; assetId: string; valueNumber: number | null; valueText: string | null; valueBool: boolean | null; unit: string | null; sourceReferenceId: string | null };
interface Pending { limitSets: LimitSet[]; settings: Setting[]; specifications: Spec[] }
interface Reference { id: string; referenceKey: string; kind: string; title: string; documentNumber: string | null; publisher?: string | null; edition?: string | null; section?: string | null }
interface AssetRow { id: string; name: string; assetTag: string; equipmentType: string; facility?: { name: string } | null }

const REF_KINDS: Record<string, string> = {
  OEM_MANUAL: 'Manufacturer manual', DATASHEET: 'Datasheet', STANDARD: 'Standard', GUIDELINE: 'Guideline', SOP: 'Standard operating procedure',
  ENGINEERING_NOTE: 'Engineering note', LESSON_LEARNED: 'Lesson learned', DESIGN_DOCUMENT: 'Design document', COMMISSIONING_REPORT: 'Commissioning report',
  FACILITY_REQUIREMENT: 'Facility requirement', MAINTENANCE_HISTORY: 'Maintenance history',
};

/** One proposal, whatever its kind, in the shape the page shows. */
interface Item {
  type: 'LIMIT_SET' | 'SETTING' | 'SPECIFICATION'; id: string; assetId: string; createdBy: string; createdAt: string; version: number;
  kind: string; title: string; values: [string, string][]; reason?: string; sources: string[]; missingSource?: boolean;
}

const fmt = (v: number | string | boolean | null, unit?: string | null) => `${v === true ? 'Yes' : v === false ? 'No' : v} ${unitWords(unit)}`.trim();

function items(p: Pending, refTitle: (id: string) => string): Item[] {
  const limits = p.limitSets.map((l): Item => ({
    type: 'LIMIT_SET', id: l.id, assetId: l.parameter.assetId, createdBy: l.createdBy, createdAt: l.createdAt, version: l.version,
    kind: 'Limits', title: `${paramWords(l.parameter.parameterKey).replace(/^./, (c) => c.toUpperCase())}${l.operatingMode ? ` (${keyWords(l.operatingMode, false).toLowerCase()} mode)` : ''}`,
    values: ([['design', l.designValue], ['expected_min', l.expectedMin], ['expected_max', l.expectedMax], ['warning_low', l.warningLow], ['warning_high', l.warningHigh], ['critical_low', l.criticalLow], ['critical_high', l.criticalHigh]] as const)
      .filter(([, v]) => v != null).map(([k, v]) => [levelWords(k).replace(/^./, (c) => c.toUpperCase()), fmt(v, l.unit)]),
    reason: l.rationale, sources: (l.sourceReferenceIds ?? []).map(refTitle),
  }));
  const settings = p.settings.map((s): Item => ({
    type: 'SETTING', id: s.id, assetId: s.assetId, createdBy: s.createdBy, createdAt: s.createdAt, version: s.version,
    kind: 'Setting', title: keyWords(s.settingKey), values: [['Value', fmt(s.valueNumber, s.unit)]], reason: s.rationale, sources: (s.sourceReferenceIds ?? []).map(refTitle),
  }));
  const specs = p.specifications.map((s): Item => ({
    type: 'SPECIFICATION', id: s.id, assetId: s.assetId, createdBy: s.createdBy, createdAt: s.createdAt, version: s.version,
    kind: 'Manufacturer value', title: keyWords(s.fieldKey, false), values: [['Value', fmt(s.valueNumber ?? s.valueText ?? s.valueBool, s.unit)]],
    sources: s.sourceReferenceId ? [refTitle(s.sourceReferenceId)] : [], missingSource: !s.sourceReferenceId,
  }));
  return [...limits, ...settings, ...specs];
}

function Label({ children }: { children: ReactNode }) {
  return <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</span>;
}

export default async function ApprovalsPage() {
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [pending, refs, assets] = await Promise.all([
    api<Pending>('/api/asset/v1/approvals/pending'),
    api<Reference[]>('/api/asset/v1/references'),
    orgAssets(),
  ]);
  const refById = new Map((refs.ok ? refs.data : []).map((r) => [r.id, r]));
  const refTitle = (id: string) => refById.get(id)?.title ?? 'Unknown source';
  const assetById = new Map((assets.ok ? assets.data : []).map((a) => [a.id, a]));
  const who = (id: string) => (id === session.userId ? 'you' : `user ${id.slice(0, 8)}`);

  // Proposals on the equipment of the organisation in the header.
  const all = pending.ok ? items(pending.data, refTitle).filter((i) => assetById.has(i.assetId)) : [];
  const byAsset = [...all.reduce((m, i) => m.set(i.assetId, [...(m.get(i.assetId) ?? []), i]), new Map<string, Item[]>())];
  const count = (t: Item['type']) => all.filter((i) => i.type === t).length;

  const Decide = ({ item }: { item: Item }) =>
    !engineer ? <p className="text-xs text-muted">An HVAC engineer decides.</p>
      : item.createdBy === session.userId ? <p className="text-xs text-muted">You proposed this, so another HVAC engineer decides.</p> : (
        <div className="grid gap-2 sm:grid-cols-2">
          <ActionForm action={decide.bind(null, item.type, item.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallButtonCls} className="flex items-center gap-2">
            <input name="comment" placeholder="Comment (optional)" className={`${inputCls} py-1.5 text-xs`} />
          </ActionForm>
          <ActionForm action={decide.bind(null, item.type, item.id, 'REJECTED')} submitLabel="Reject" submitClassName={smallGhostCls} className="flex items-center gap-2">
            <input name="comment" placeholder="Why (optional)" className={`${inputCls} py-1.5 text-xs`} />
          </ActionForm>
        </div>
      );

  return (
    <>
      <PageHeader
        hideTitle
        title="Engineering Approvals"
        subtitle="The limits, settings and manufacturer values that equipment is judged against. Each one is checked against its source by a second HVAC engineer before the system uses it."
      />
      <div className="space-y-6">
        <Card title="How It Works" icon={Target}>
          <ol className="grid gap-5 lg:grid-cols-3">
            <Step n={1} title="An engineer proposes a value">For an asset, with the document it comes from: a manufacturer manual, datasheet or commissioning report.</Step>
            <Step n={2} title="A second engineer checks it">They compare it with the source and approve it, or reject it with a reason.</Step>
            <Step n={3} title="The system starts using it">Alerts, condition checks and assurance records use only approved values.</Step>
          </ol>
          <Guarantees items={[
            'Nothing is used until it is approved.',
            'Nobody approves their own proposal.',
            'Every value names the source it came from.',
            'An approved value never changes: a change is a new version.',
          ]} />
        </Card>

        {!pending.ok ? <ApiError result={pending} what="pending approvals" /> : (
          <Card
            title={`Waiting for Approval (${all.length})`}
            icon={Inbox}
            action={all.length ? <span className="flex flex-wrap gap-1.5"><Chip tone="brand">{count('LIMIT_SET')} limits</Chip><Chip tone="info">{count('SETTING')} settings</Chip><Chip tone="accent">{count('SPECIFICATION')} manufacturer values</Chip></span> : undefined}
          >
            {all.length === 0 ? <Empty>Nothing is waiting. New proposals appear here.</Empty> : (
              <div className="space-y-6">
                {byAsset.map(([assetId, list]) => {
                  const a = assetById.get(assetId);
                  return (
                    <section key={assetId}>
                      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                        <Link href={`/assets/${assetId}`} className="font-semibold text-brand hover:underline">{a?.name ?? 'Asset'}</Link>
                        <span className="text-xs text-muted">{[a?.assetTag, a?.facility?.name].filter(Boolean).join(' · ')} · {list.length} waiting</span>
                      </div>
                      <ul className="space-y-3">
                        {list.map((i) => (
                          <li key={i.id} className="rounded-xl border border-line p-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand/10 text-brand">
                                {i.type === 'LIMIT_SET' ? <Gauge aria-hidden className="h-3.5 w-3.5" /> : i.type === 'SETTING' ? <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" /> : <Tag aria-hidden className="h-3.5 w-3.5" />}
                              </span>
                              <span className="font-medium">{i.title}</span>
                              <Chip tone={i.type === 'LIMIT_SET' ? 'brand' : i.type === 'SETTING' ? 'info' : 'accent'}>{i.kind}</Chip>
                              <span className="text-xs text-muted">{i.version > 1 ? `replaces version ${i.version - 1}` : 'new'}</span>
                            </div>
                            <dl className="mt-3 flex flex-wrap gap-2">
                              {i.values.map(([k, v]) => (
                                <div key={k} className="rounded-lg bg-inset px-3 py-1.5">
                                  <dt className="text-[11px] text-muted">{k}</dt>
                                  <dd className="text-sm font-semibold tabular-nums">{v}</dd>
                                </div>
                              ))}
                            </dl>
                            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                              {i.reason && <div><Label>Why</Label><p className="text-soft">{i.reason}</p></div>}
                              <div>
                                <Label>Source</Label>
                                {i.missingSource
                                  ? <p className="flex items-center gap-1.5 text-warn"><CircleAlert aria-hidden className="h-3.5 w-3.5" />No source given, so it cannot be checked</p>
                                  : <p className="text-soft">{i.sources.join(', ') || '—'}</p>}
                              </div>
                            </div>
                            <p className="mt-2 text-xs text-muted">Proposed by {who(i.createdBy)} · {fmtDate(i.createdAt)}</p>
                            <div className="mt-3 border-t border-line pt-3"><Decide item={i} /></div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        <div>
          <Card title="Sources" icon={Library} action={engineer ? (
            <ModalForm triggerLabel="Add New Source" triggerClassName={smallGhostCls} title="Add New Source" description="A document that values can cite: add it before proposing values taken from it." action={createReference} submitLabel="Add source">
                <label className="block text-sm"><span className="font-medium">Title</span>
                  <input name="title" required minLength={3} placeholder="For example: AHU installation and maintenance manual" className={`${inputCls} mt-1.5`} />
                </label>
                <label className="block text-sm"><span className="font-medium">What kind of document</span>
                  <select name="kind" className={`${inputCls} mt-1.5`}>{Object.entries(REF_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                </label>
                <label className="block text-sm"><span className="font-medium">Publisher</span>
                  <input name="publisher" placeholder="Manufacturer or author (optional)" className={`${inputCls} mt-1.5`} />
                </label>
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <label className="block"><span className="text-xs text-muted">Document number</span><input name="documentNumber" className={`${inputCls} mt-1`} /></label>
                  <label className="block"><span className="text-xs text-muted">Edition</span><input name="edition" className={`${inputCls} mt-1`} /></label>
                  <label className="block"><span className="text-xs text-muted">Section</span><input name="section" className={`${inputCls} mt-1`} /></label>
                </div>
                <details>
                  <summary className="cursor-pointer text-xs text-brand">Reference key (technical)</summary>
                  <input name="referenceKey" pattern="[A-Za-z0-9][A-Za-z0-9_.:\-]{2,80}" placeholder="Made from the title if left blank" className={`${inputCls} mt-1.5`} />
                </details>
            </ModalForm>
          ) : undefined}>
            <p className="mb-3 text-sm text-soft">Documents that values can cite.</p>
            {!refs.ok ? <ApiError result={refs} what="sources" /> : refs.data.length === 0 ? <Empty>No sources yet.</Empty> : (
              <ul className="divide-y divide-line">
                {refs.data.map((r) => (
                  <li key={r.id} className="flex items-start gap-3 py-2.5">
                    <BookMarked aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{r.title}</p>
                      <p className="text-xs text-muted">{[REF_KINDS[r.kind] ?? keyWords(r.kind, false), r.publisher, r.documentNumber && `No. ${r.documentNumber}`, r.edition && `edition ${r.edition}`, r.section && `section ${r.section}`].filter(Boolean).join(' · ')}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
