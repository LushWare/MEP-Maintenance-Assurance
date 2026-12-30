import Link from 'next/link';
import { ApiError, Badge, Card, Empty, fmtDate, PageHeader } from '@/components/ui';
import { niceLabel, OutcomeChip, PathChip, PriorityChip, SourceChip, workStatus } from '@/components/recommendation-ui';
import { api } from '@/lib/api';
import { requireSession } from '@/lib/session';
import type { Recommendation } from '@/lib/types';

export const metadata = { title: 'Recommendation centre' };

const STATUS_TABS = [
  ['OPEN', 'Awaiting decision'],
  ['APPROVED', 'Approved'],
  ['REJECTED', 'Rejected'],
  ['SUPERSEDED', 'Superseded'],
  ['EXPIRED', 'Expired'],
  ['ALL', 'All'],
] as const;
const OUTCOMES = ['CONTINUE_MONITORING', 'MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW', 'CRITICAL_ESCALATION'];

export default async function RecommendationsPage(props: PageProps<'/recommendations'>) {
  await requireSession();
  const sp = await props.searchParams;
  const status = typeof sp.status === 'string' ? sp.status : 'OPEN';
  const outcome = typeof sp.outcome === 'string' && OUTCOMES.includes(sp.outcome) ? sp.outcome : '';
  const qs = new URLSearchParams({ status, ...(outcome ? { outcome } : {}) });
  const r = await api<Recommendation[]>(`/api/assurance/v1/recommendations?${qs}`);
  const href = (s: string, o: string) => `/recommendations?${new URLSearchParams({ status: s, ...(o ? { outcome: o } : {}) })}`;

  return (
    <>
      <PageHeader
        title="Recommendation centre"
        subtitle="The engine proposes what to do about a condition, with its reasons; people decide. Sensor and communication faults are instrument checks, never equipment maintenance. Nothing becomes work without an approval."
        action={<span className="flex gap-3 text-sm"><Link href="/recommendations/new" className="text-brand hover:underline">Raise a recommendation</Link><Link href="/recommendations/policy" className="text-brand hover:underline">Policy</Link></span>}
      />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {STATUS_TABS.map(([s, label]) => (
          <Link key={s} href={href(s, outcome)} className={`rounded-full px-3 py-1 ${s === status ? 'bg-brand text-white' : 'bg-raised text-soft hover:text-ink'}`}>{label}</Link>
        ))}
        <span className="mx-2 text-muted">|</span>
        <Link href={href(status, '')} className={`rounded-full px-3 py-1 ${!outcome ? 'bg-brand text-white' : 'bg-raised text-soft hover:text-ink'}`}>any outcome</Link>
        {OUTCOMES.map((o) => (
          <Link key={o} href={href(status, o)} className={`rounded-full px-3 py-1 ${o === outcome ? 'bg-brand text-white' : 'bg-raised text-soft hover:text-ink'}`}>{niceLabel(o)}</Link>
        ))}
      </div>
      <Card>
        {!r.ok ? <ApiError result={r} what="recommendations" /> : r.data.length === 0 ? <Empty>No recommendations here.</Empty> : (
          <ul className="divide-y divide-line">
            {r.data.map((rec) => (
              <li key={rec.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge status={rec.status} />
                  <OutcomeChip outcome={rec.outcome} />
                  <PriorityChip priority={rec.priority} />
                  <PathChip path={rec.path} />
                  <SourceChip source={rec.source} />
                  <Link href={`/recommendations/${rec.id}`} className="font-medium text-brand hover:underline">{rec.title}</Link>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                  <span>{rec.requirementVersion ? `${rec.requirementVersion.requirement.title} (${rec.requirementVersion.requirement.requirementKey} v${rec.requirementVersion.version})` : 'no requirement linked'}</span>
                  <span>decided by {niceLabel(rec.approver)}</span>
                  {rec.confidence && <span>confidence {niceLabel(rec.confidence)}</span>}
                  {rec.dueBy && <span>due {fmtDate(rec.dueBy)}</span>}
                  <span>proposed {fmtDate(rec.proposedAt)}</span>
                  <Link href={`/assets/${rec.assetId}`} className="text-brand hover:underline">equipment</Link>
                  {rec.anomalyId && <Link href={`/condition/anomalies/${rec.anomalyId}`} className="text-brand hover:underline">anomaly</Link>}
                  {rec.parentRecommendationId && <Link href={`/recommendations/${rec.parentRecommendationId}`} className="text-brand hover:underline">requested by</Link>}
                </div>
                <div className="mt-1 text-xs text-soft">Work: {workStatus(rec.records)}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
