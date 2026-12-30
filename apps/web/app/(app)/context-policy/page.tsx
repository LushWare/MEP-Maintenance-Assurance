import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, fmtDate, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { decideContextPolicy, proposeContextPolicy } from '@/app/(app)/(assurance)/assurance/actions';

export const metadata = { title: 'Context Priority Policy' };

interface Policy { id: string; version: number; document: Record<string, unknown>; changeNote: string; status: string; proposedBy: string; proposedAt: string; decidedBy: string | null; decidedAt: string | null; decisionComment: string | null }

export default async function ContextPolicyPage() {
  const session = await requireSession();
  const r = await api<Policy[]>('/api/asset/v1/context-priority-policies');
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const active = r.ok ? r.data.find((p) => p.status === 'APPROVED') ?? null : null;
  return (
    <>
      <PageHeader
        title="Context Priority Policy"
        subtitle="How the operational impact of a condition (which areas it affects, how critical they are, whether they are in use) adjusts alert and work priority. Technical severity never changes. A CRITICAL condition is never below HIGH and never lowered because an area is empty; safety- and compliance-critical areas are never lowered. Without an approved policy, priority follows severity only."
      />
      {!r.ok ? <ApiError result={r} what="context policy" /> : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title={active ? `In Force: Version ${active.version}` : 'No Approved Policy: Priority from Severity Only'}>
            {active ? <pre className="overflow-x-auto rounded bg-inset p-2 text-xs">{JSON.stringify(active.document, null, 2)}</pre> : <p className="text-sm text-soft">INFO → LOW, WARNING → MEDIUM, CRITICAL → HIGH.</p>}
          </Card>
          {canEdit ? (
            <Card title="Propose a Version">
              <p className="mb-2 text-xs text-muted">
                Fields: matrix (severity × impact NONE/LOW/MODERATE/HIGH/SEVERE → ROUTINE…EMERGENCY), raiseWhenNoBackup, lowerWhenInactive, complianceMinimum, unknownScheduleIsOperational (default true).
                Impact comes from each affected area&apos;s assessed criticality.
              </p>
              <ActionForm action={proposeContextPolicy} submitLabel="Propose" className="space-y-2">
                <textarea name="document" rows={12} defaultValue={JSON.stringify(active?.document ?? { matrix: {}, raiseWhenNoBackup: false, lowerWhenInactive: false }, null, 2)} className={`${inputCls} w-full font-mono text-xs`} />
                <input name="changeNote" required minLength={10} placeholder="Why this change (10 characters or more)" className={`${inputCls} w-full`} />
              </ActionForm>
            </Card>
          ) : <Card title="Changes"><Empty>A facility manager, maintenance supervisor or HVAC engineer proposes; another of them decides.</Empty></Card>}
          <Card title="Versions" className="xl:col-span-2">
            {r.data.length === 0 ? <Empty>No versions yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.map((p) => (
                  <li key={p.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Version {p.version}</span><Badge status={p.status} /><span className="text-xs text-muted">proposed {fmtDate(p.proposedAt)} by {p.proposedBy === session.userId ? 'you' : p.proposedBy.slice(0, 8)}</span></div>
                    <p className="text-soft">{p.changeNote}</p>
                    {p.decisionComment && <p className="text-xs text-muted">{p.decisionComment}</p>}
                    <details className="text-xs text-muted"><summary className="cursor-pointer">document</summary><pre className="mt-1 overflow-x-auto rounded bg-inset p-2">{JSON.stringify(p.document, null, 2)}</pre></details>
                    {p.status === 'PROPOSED' && canEdit && p.proposedBy !== session.userId && (
                      <div className="mt-2 flex flex-wrap gap-3">
                        <ActionForm action={decideContextPolicy.bind(null, p.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallGhostCls} />
                        <ActionForm action={decideContextPolicy.bind(null, p.id, 'REJECTED')} submitLabel="Reject" submitClassName={smallGhostCls} className="flex items-center gap-2">
                          <input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} />
                        </ActionForm>
                      </div>
                    )}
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
