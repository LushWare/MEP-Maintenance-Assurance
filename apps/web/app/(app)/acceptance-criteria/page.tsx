import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, dangerButtonCls, Empty, fmtDate, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { createCriteriaSet, criteriaAction } from '@/app/(app)/(assurance)/assurance/actions';

export const metadata = { title: 'Acceptance Criteria' };

interface SetRow {
  id: string; setKey: string; title: string;
  versions: { id: string; version: number; status: string; equipmentTypes: string[]; effectiveFrom: string | null; effectiveTo: string | null; createdBy: string; approvedBy: string | null; approvedAt: string | null; changeNote: string; createdAt: string }[];
}

/** A skeleton only: every criterion refers to an approved limit or setting of the asset; no value is written here. */
const TEMPLATE = {
  schema: 'hvactor.assurance.acceptance-criteria/v1',
  setKey: 'TENANT_AHU_FILTER_OUTCOME',
  title: 'AHU filter replacement: what counts as successful',
  applicability: { equipmentTypes: ['AHU'] },
  criteria: [],
  sourceReferenceKeys: [],
};

export default async function AcceptanceCriteriaPage() {
  const session = await requireSession();
  const r = await api<SetRow[]>('/api/assurance/v1/acceptance-criteria-sets');
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  return (
    <>
      <PageHeader
        title="Acceptance Criteria"
        subtitle="What successful maintenance means for your equipment, as your HVAC engineers define it. Criteria refer to the asset's approved limits and settings (no numbers are stored here), each version is approved by a second engineer, and records pin the versions in force when they are issued."
        action={<Link href="/assurance" className="text-sm text-brand hover:underline">Assurance</Link>}
      />
      {!r.ok ? <ApiError result={r} what="acceptance criteria" /> : (
        <div className="grid gap-6 xl:grid-cols-3">
          <div className="space-y-6 xl:col-span-2">
            {r.data.length === 0 ? <Card><Empty>No acceptance criteria sets yet. Records are judged by their procedure&apos;s criteria alone.</Empty></Card> : r.data.map((s) => (
              <Card key={s.id} title={<span>{s.title} <span className="font-mono text-xs text-muted">{s.setKey}</span></span>}>
                <ul className="divide-y divide-line">
                  {s.versions.map((v) => (
                    <li key={v.id} className="py-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">Version {v.version}</span><Badge status={v.status} />
                        <span className="text-xs text-muted">{v.equipmentTypes.join(', ')} · by {v.createdBy === session.userId ? 'you' : v.createdBy.slice(0, 8)} · {fmtDate(v.createdAt)}</span>
                        {v.approvedAt && <span className="text-xs text-muted">approved {fmtDate(v.approvedAt)}</span>}
                      </div>
                      <p className="text-soft">{v.changeNote}</p>
                      {engineer && (
                        <div className="mt-2 flex flex-wrap gap-3">
                          {v.status === 'DRAFT' && v.createdBy === session.userId && <ActionForm action={criteriaAction.bind(null, v.id, 'submit')} submitLabel="Submit for review" submitClassName={smallGhostCls} />}
                          {v.status === 'IN_REVIEW' && v.createdBy !== session.userId && (
                            <>
                              <ActionForm action={criteriaAction.bind(null, v.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallGhostCls} />
                              <ActionForm action={criteriaAction.bind(null, v.id, 'REJECTED')} submitLabel="Reject" submitClassName={smallGhostCls} className="flex items-center gap-2">
                                <input name="comment" minLength={10} placeholder="Why (10+ characters)" className={inputCls} />
                              </ActionForm>
                            </>
                          )}
                          {v.status === 'APPROVED' && (
                            <ActionForm action={criteriaAction.bind(null, v.id, 'retire')} submitLabel="Retire" submitClassName={dangerButtonCls} className="flex items-center gap-2">
                              <input name="reason" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} />
                            </ActionForm>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {engineer && !s.versions.some((v) => v.status === 'DRAFT' || v.status === 'IN_REVIEW') && (
                  <details className="mt-2"><summary className="cursor-pointer text-sm text-brand">Draft the next version</summary>
                    <ActionForm action={createCriteriaSet.bind(null, s.id)} submitLabel="Save draft" className="mt-2 space-y-2">
                      <textarea name="document" rows={12} className={`${inputCls} w-full font-mono text-xs`} defaultValue={JSON.stringify({ ...TEMPLATE, setKey: s.setKey, title: s.title }, null, 2)} />
                      <input name="changeNote" required minLength={10} placeholder="What changes and why" className={`${inputCls} w-full`} />
                    </ActionForm>
                  </details>
                )}
              </Card>
            ))}
          </div>
          {engineer ? (
            <Card title="New Set">
              <p className="mb-2 text-xs text-muted">
                Each criterion uses a kind (LIMIT, IMPROVEMENT, WITHIN_RANGE, TARGET_TOLERANCE, TREND_STABLE, …) and points at an approved limit level or setting key, never a number.
                The engine refuses criteria it cannot resolve for an asset (they are reported, not guessed). See docs/maintenance-assurance for the document format.
              </p>
              <ActionForm action={createCriteriaSet.bind(null, null)} submitLabel="Save draft" className="space-y-2">
                <textarea name="document" rows={16} className={`${inputCls} w-full font-mono text-xs`} defaultValue={JSON.stringify(TEMPLATE, null, 2)} />
                <input name="changeNote" required minLength={10} placeholder="Why this set (10 characters or more)" className={`${inputCls} w-full`} />
                <div className="grid grid-cols-2 gap-2"><input type="date" name="effectiveFrom" className={inputCls} /><input type="date" name="effectiveTo" className={inputCls} /></div>
              </ActionForm>
            </Card>
          ) : <Card title="Writing Criteria"><Empty>HVAC engineers write and approve acceptance criteria.</Empty></Card>}
        </div>
      )}
    </>
  );
}
