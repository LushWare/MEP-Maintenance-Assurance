import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, fmtDate, ghostButtonCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { Recommendation } from '@/lib/types';
import { decide, issue } from './actions';

export const metadata = { title: 'Recommendations' };

export default async function RecommendationsPage() {
  const session = await requireSession();
  const supervisor = hasRole(session, 'MAINTENANCE_SUPERVISOR');
  const [proposed, approved] = await Promise.all([
    api<Recommendation[]>('/api/assurance/v1/recommendations?status=PROPOSED'),
    api<Recommendation[]>('/api/assurance/v1/recommendations?status=APPROVED'),
  ]);
  const Row = ({ r, children }: { r: Recommendation; children?: React.ReactNode }) => (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge status={r.status} />
        <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-soft">{r.priority}</span>
        <span className="font-medium">{r.requirementVersion.requirement.title}</span>
        <span className="text-xs text-muted">{r.requirementVersion.requirement.requirementKey} v{r.requirementVersion.version} · {r.triggerKind} · {fmtDate(r.proposedAt)}</span>
        <Link href={`/assets/${r.assetId}`} className="text-xs text-brand hover:underline">asset</Link>
        <Link href={`/recommendations/${r.id}`} className="text-xs text-brand hover:underline">basis</Link>
      </div>
      <p className="mt-1 whitespace-pre-line text-soft">{r.explanation}</p>
      {children}
    </li>
  );
  return (
    <>
      <PageHeader hideTitle title="Recommendations" subtitle="The engine proposes; a maintenance supervisor decides. Nothing becomes work without that decision." />
      <div className="space-y-6">
        <Card title="Proposed">
          {!proposed.ok ? <ApiError result={proposed} what="recommendations" /> : proposed.data.length === 0 ? <Empty>Nothing proposed.</Empty> : (
            <ul className="divide-y divide-line">
              {proposed.data.map((r) => (
                <Row key={r.id} r={r}>
                  {supervisor && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <ActionForm action={decide.bind(null, r.id, 'APPROVED')} submitLabel="Approve" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" placeholder="Comment" className="min-w-0 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-sm text-ink placeholder:text-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" /></ActionForm>
                      <ActionForm action={decide.bind(null, r.id, 'REJECTED')} submitLabel="Reject" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" placeholder="Reason" className="min-w-0 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-sm text-ink placeholder:text-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" /></ActionForm>
                    </div>
                  )}
                </Row>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Approved, waiting to be issued">
          {!approved.ok ? <ApiError result={approved} what="recommendations" /> : approved.data.length === 0 ? <Empty>None.</Empty> : (
            <ul className="divide-y divide-line">
              {approved.data.map((r) => (
                <Row key={r.id} r={r}>{supervisor && <div className="mt-2"><ActionForm action={issue.bind(null, r.id)} submitLabel="Open assurance record" submitClassName={ghostButtonCls} /></div>}</Row>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
