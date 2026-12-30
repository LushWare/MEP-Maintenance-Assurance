import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Card, Empty, fmtDate, inputCls, PageHeader } from '@/components/ui';
import { niceLabel } from '@/components/recommendation-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { RecommendationPolicyVersion } from '@/lib/types';
import { saveRecommendationPolicy } from '../actions';

export const metadata = { title: 'Recommendation policy' };

const DEFAULTS: [string, string][] = [
  ['outcomeBySeverity', 'INFO → continue monitoring, WARNING → planned maintenance, CRITICAL → urgent maintenance (condition anomalies; schedule rules always plan maintenance, event rules ask for an inspection)'],
  ['lowConfidenceOutcome', 'MANUAL_INSPECTION: weak evidence is confirmed before maintenance (a CRITICAL condition goes to engineering review instead)'],
  ['escalateCriticalOnCriticalEquipment', 'true: a CRITICAL condition on CRITICAL equipment or served area is a critical escalation'],
  ['inspectRecurringConditions', 'true: a recurring INFO condition is inspected rather than only monitored'],
  ['instrumentation', 'PROPOSE: sensor and communication faults propose an instrument check'],
  ['priority.raiseOnDeterioration / raiseOnRecurrence', 'true: each raises the priority one level, up to HIGH'],
  ['priority.redundancyLowersPriority', 'false: an available standby never lowers a priority unless you enable it'],
  ['timeframes', 'none: no due date is set'],
  ['autoApprove', 'none: every recommendation waits for a person (only CRITICAL_ESCALATION may be listed, and only a fully approved basis is approved automatically)'],
];

export default async function RecommendationPolicyPage() {
  const session = await requireSession();
  const r = await api<{ active: RecommendationPolicyVersion | null; versions: RecommendationPolicyVersion[] }>('/api/assurance/v1/recommendation-policy');
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  const active = r.ok ? r.data.active : null;
  return (
    <>
      <PageHeader
        title="Recommendation policy"
        subtitle="How the engine turns a condition into a recommended outcome, priority and timeframe, and whether anything is approved without a person. These are your organisation's choices, not engineering values: limits and thresholds stay in approved rules, limit sets and settings."
        action={<Link href="/recommendations" className="text-sm text-brand hover:underline">Recommendation centre</Link>}
      />
      {!r.ok ? <ApiError result={r} what="policy" /> : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title={active ? `In force: version ${active.version}` : 'No policy set: defaults apply'}>
            {active ? <pre className="overflow-x-auto rounded bg-inset p-2 text-xs">{JSON.stringify(active.document, null, 2)}</pre> : null}
            <div className="mt-3 text-sm font-medium">Defaults for anything not set</div>
            <ul className="mt-1 space-y-1 text-sm text-soft">{DEFAULTS.map(([k, v]) => <li key={k}><span className="font-mono text-xs">{k}</span>: {v}</li>)}</ul>
            {active && <p className="mt-3 text-xs text-muted">Set {fmtDate(active.createdAt)}: {active.changeNote}</p>}
          </Card>
          {canEdit ? (
            <Card title="Save a new version">
              <p className="mb-2 text-xs text-muted">
                JSON with any of the fields on the left. Outcomes: {['CONTINUE_MONITORING', 'MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW'].map(niceLabel).join(', ')} (upper case with underscores).
                Timeframes are whole seconds per priority (ROUTINE … EMERGENCY), at least 60, and a more urgent priority cannot allow longer. A new version applies to recommendations proposed from then on.
              </p>
              <ActionForm action={saveRecommendationPolicy} submitLabel="Save policy version" className="space-y-2">
                <textarea name="document" rows={14} defaultValue={JSON.stringify(active?.document ?? {}, null, 2)} className={`${inputCls} w-full font-mono text-xs`} />
                <input name="changeNote" required minLength={10} placeholder="Why this change (10 characters or more)" className={`${inputCls} w-full`} />
              </ActionForm>
            </Card>
          ) : <Card title="Changes"><Empty>A facility manager or maintenance supervisor sets the policy.</Empty></Card>}
          <Card title="Versions" className="xl:col-span-2">
            {r.data.versions.length === 0 ? <Empty>No versions yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.versions.map((v) => (
                  <li key={v.id} className="py-2">
                    <span className="font-medium">Version {v.version}</span> <span className="text-xs text-muted">{fmtDate(v.createdAt)} · {v.createdBy === session.userId ? 'you' : v.createdBy}</span>
                    <p className="text-soft">{v.changeNote}</p>
                    <details className="text-xs text-muted"><summary className="cursor-pointer">document</summary><pre className="mt-1 overflow-x-auto rounded bg-inset p-2">{JSON.stringify(v.document, null, 2)}</pre></details>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
