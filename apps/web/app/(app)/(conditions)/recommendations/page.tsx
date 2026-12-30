import { Plus, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { ConditionRow, FilterBar, ListPanel, Meta, RowList, titleCase, ScopeBanner, SeveritySummary, TimeAgo } from '@/components/condition-ui';
import { niceLabel, OutcomeChip, PathChip, SourceChip, workStatus } from '@/components/recommendation-ui';
import { ApiError, Badge, buttonCls, Empty, ghostButtonCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { RecommendationModal } from '@/components/recommendation-modal';
import { resolveScope, scopedList } from '@/lib/condition-scope';
import { hasRole, requireSession } from '@/lib/session';
import { outcomeWords, recStatusWords, roleWords } from '@/lib/condition-words';
import type { AssetRow, Recommendation } from '@/lib/types';

export const metadata = { title: 'Recommendations' };

const STATUSES = [
  ['OPEN', recStatusWords('OPEN')],
  ['APPROVED', recStatusWords('APPROVED')],
  ['REJECTED', recStatusWords('REJECTED')],
  ['SUPERSEDED', recStatusWords('SUPERSEDED')],
  ['EXPIRED', recStatusWords('EXPIRED')],
  ['ALL', 'All'],
] as const;
const OUTCOMES = ['CONTINUE_MONITORING', 'MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW', 'CRITICAL_ESCALATION'];
const PRIORITIES = ['EMERGENCY', 'HIGH', 'MEDIUM', 'LOW', 'ROUTINE'];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default async function RecommendationsPage(props: PageProps<'/recommendations'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const status = STATUSES.some(([s]) => s === one(sp.status)) ? one(sp.status) : 'OPEN';
  const outcome = OUTCOMES.includes(one(sp.outcome)) ? one(sp.outcome) : '';
  const priority = PRIORITIES.includes(one(sp.priority)) ? one(sp.priority) : '';
  const assets = await api<AssetRow[]>('/api/asset/v1/assets');
  const scope = await resolveScope(sp, assets);
  const sc = scope?.params ?? {};
  const href = (o: { status?: string; outcome?: string; priority?: string }) => {
    const q = new URLSearchParams(Object.entries({ ...sc, status, outcome, priority, ...o }).filter(([k, v]) => v && !(k === 'status' && v === 'OPEN'))).toString();
    return q ? `/recommendations?${q}` : '/recommendations';
  };
  const r = await scopedList<Recommendation>('/api/assurance/v1/recommendations', { status, outcome }, scope);
  // The API filters on status and outcome; priority is filtered here so the tiles keep their totals.
  const rows = r.ok ? (priority ? r.data.filter((x) => x.priority === priority) : r.data) : [];
  const counts = r.ok ? r.data.reduce<Record<string, number>>((m, x) => ({ ...m, [x.priority]: (m[x.priority] ?? 0) + 1 }), {}) : {};
  const assetName = new Map(assets.ok ? assets.data.map((a) => [a.id, a.name]) : []);
  const statusLabel = STATUSES.find(([s]) => s === status)?.[1] ?? status;

  const canRaise = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  return (
    <>
      <PageHeader
        hideTitle
        title="Recommendations"
        subtitle="What the system suggests doing about each problem, and why. A person always decides: nothing turns into work until someone approves it."
        action={
          <div className="flex items-center gap-2">
            <Link href="/recommendations/policy" className={ghostButtonCls}><Settings2 aria-hidden className="h-4 w-4" />How Suggestions Are Made</Link>
            {canRaise && <RecommendationModal assets={assets.ok ? assets.data : []} />}
          </div>
        }
      />
      <ScopeBanner scope={scope} clearHref="/recommendations" />
      {r.ok && (
        <SeveritySummary
          levels={['EMERGENCY', 'HIGH', 'MEDIUM']}
          counts={counts}
          current={priority}
          hrefFor={(p) => href({ priority: p })}
          extra={[
            { label: 'Sensor Checks', value: r.data.filter((x) => x.path === 'INSTRUMENTATION').length, tone: 'neutral' },
            { label: 'Approved, No Job Yet', value: r.data.filter((x) => x.status === 'APPROVED' && x.records.length === 0).length, tone: 'warn' },
          ]}
        />
      )}
      <ListPanel
        title={titleCase(statusLabel)}
        count={r.ok ? rows.length : undefined}
        toolbar={
          <FilterBar
            clearHref={href({ status: 'OPEN', outcome: '', priority: '' })}
            active={status !== 'OPEN' || !!outcome || !!priority}
            hidden={{ ...sc, priority }}
            fields={[
              { name: 'status', label: 'Show', value: status, options: STATUSES.map(([value, label]) => ({ value, label })) },
              { name: 'outcome', label: 'Suggests', value: outcome, options: [{ value: '', label: 'Anything' }, ...OUTCOMES.map((o) => ({ value: o, label: outcomeWords(o) }))] },
            ]}
          />
        }
      >
        {!r.ok ? <div className="p-5"><ApiError result={r} what="recommendations" /></div> : rows.length === 0 ? <Empty>Nothing here.</Empty> : (
          <RowList>
            {rows.map((rec) => (
              <ConditionRow
                key={rec.id}
                severity={rec.priority}
                href={`/recommendations/${rec.id}`}
                title={rec.title}
                when={<TimeAgo at={rec.proposedAt} prefix="proposed" />}
                meta={<Meta parts={[
                  <Link key="asset" href={`/assets/${rec.assetId}`} className="text-brand hover:underline">{assetName.get(rec.assetId) ?? 'equipment'}</Link>,
                  rec.anomalyId && <Link key="anomaly" href={`/condition/anomalies/${rec.anomalyId}`} className="text-brand hover:underline">the problem</Link>,
                  rec.parentRecommendationId && <Link key="parent" href={`/recommendations/${rec.parentRecommendationId}`} className="text-brand hover:underline">follow-up of an earlier one</Link>,
                  `${roleWords(rec.approver)} decide`,
                  rec.dueBy && <TimeAgo key="due" at={rec.dueBy} prefix="due" />,
                ]} />}
                description={<>
                  {rec.explanation}
                  <span className="block text-xs text-muted">{rec.requirementVersion ? `${rec.requirementVersion.requirement.title} · ` : ''}Job: {workStatus(rec.records)}</span>
                </>}
                status={<Badge status={rec.status} label={recStatusWords(rec.status)} />}
                tags={<>
                  <OutcomeChip outcome={rec.outcome} />
                  <PathChip path={rec.path} />
                  <SourceChip source={rec.source} />
                  {rec.confidence && <span className="text-xs text-muted">{rec.confidence === 'HIGH' ? 'strong' : rec.confidence === 'MEDIUM' ? 'some' : 'weak'} evidence</span>}
                </>}
              />
            ))}
          </RowList>
        )}
      </ListPanel>
    </>
  );
}
