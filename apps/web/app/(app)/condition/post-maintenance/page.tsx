import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { OUTCOME_TEXT } from '@/components/lifecycle-ui';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { PostMaintenancePolicyVersion, PostMaintenanceSession } from '@/lib/types';
import { decidePostMaintenancePolicy, proposePostMaintenancePolicy } from '../actions';

export const metadata = { title: 'Monitoring after maintenance' };

const mins = (s: number | undefined) => (s === undefined ? '' : String(s / 60));

export default async function PostMaintenancePage() {
  const session = await requireSession();
  const [pol, sessions] = await Promise.all([
    api<{ active: PostMaintenancePolicyVersion | null; versions: PostMaintenancePolicyVersion[] }>('/api/monitoring/v1/post-maintenance/policy'),
    api<PostMaintenanceSession[]>('/api/monitoring/v1/post-maintenance/sessions'),
  ]);
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const active = pol.ok ? pol.data.active : null;
  return (
    <>
      <PageHeader
        title="Monitoring after maintenance"
        subtitle="After maintenance, the original condition is observed for a window the tenant's HVAC engineers set. The result is an observation of the condition, never a verdict on the maintenance."
        action={<Link href="/condition" className="text-sm text-brand hover:underline">Condition</Link>}
      />
      {!pol.ok ? <ApiError result={pol} what="policy" /> : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title={active ? `Policy in force: version ${active.version}` : 'No approved policy'}>
            {active ? (
              <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted">Observation window</dt><dd>{active.document.observationWindowSeconds / 60} min after the maintenance is completed</dd>
                <dt className="text-muted">Data needed</dt><dd>at least {active.document.minEvaluations} evaluable evaluations, {Math.round(active.document.minEvaluableShare * 100)}% of all evaluations evaluable</dd>
                <dt className="text-muted">Recurrence window</dt><dd>{active.document.recurrenceWindowSeconds ? `${active.document.recurrenceWindowSeconds / 60} min` : 'none (every later occurrence is recorded, without a window)'}</dd>
                <dt className="text-muted">By equipment type</dt><dd className="font-mono text-xs">{active.document.byEquipmentType ? JSON.stringify(active.document.byEquipmentType) : '—'}</dd>
                <dt className="text-muted">Approved</dt><dd>{fmtDate(active.decidedAt)} by {active.decidedBy}; proposed by {active.proposedBy}: {active.changeNote}</dd>
              </dl>
            ) : <Empty>Without an approved policy, monitoring sessions wait: there is no default window, because the time a condition needs to show recovery is an engineering decision for each tenant and equipment type.</Empty>}
            <h3 className="mt-4 text-sm font-medium">What a session can observe</h3>
            <ul className="mt-1 space-y-1 text-xs text-soft">{Object.entries(OUTCOME_TEXT).map(([k, v]) => <li key={k}><Badge status={k} />: {v}</li>)}</ul>
          </Card>
          {engineer ? (
            <Card title="Propose a new version">
              <p className="mb-2 text-xs text-muted">Every value is required and has no default. Another HVAC engineer approves it; it applies to sessions waiting for a policy and to sessions started from then on.</p>
              <ActionForm action={proposePostMaintenancePolicy} submitLabel="Propose" className="space-y-2">
                <Field label="Observation window (minutes)"><input name="observationWindowMinutes" type="number" min={1} step="any" defaultValue={mins(active?.document.observationWindowSeconds)} className={inputCls} /></Field>
                <Field label="Minimum evaluable evaluations"><input name="minEvaluations" type="number" min={1} step={1} defaultValue={active?.document.minEvaluations ?? ''} className={inputCls} /></Field>
                <Field label="Minimum evaluable share (%)"><input name="minEvaluablePercent" type="number" min={0} max={100} step="any" defaultValue={active ? active.document.minEvaluableShare * 100 : ''} className={inputCls} /></Field>
                <Field label="Recurrence window (minutes, 0 for none)"><input name="recurrenceWindowMinutes" type="number" min={0} step="any" defaultValue={mins(active?.document.recurrenceWindowSeconds)} className={inputCls} /></Field>
                <Field label="By equipment type (JSON, optional)" hint='e.g. {"AHU": {"observationWindowSeconds": ...}} with your own values'>
                  <textarea name="byEquipmentType" rows={3} defaultValue={active?.document.byEquipmentType ? JSON.stringify(active.document.byEquipmentType, null, 2) : ''} className={`${inputCls} font-mono text-xs`} />
                </Field>
                <Field label="Why, with the engineering basis"><textarea name="changeNote" rows={2} required minLength={10} className={inputCls} /></Field>
              </ActionForm>
            </Card>
          ) : <Card title="Changes"><Empty>HVAC engineers propose and approve the policy.</Empty></Card>}
          <Card title="Versions" className="xl:col-span-2">
            {pol.data.versions.length === 0 ? <Empty>No versions yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {pol.data.versions.map((v) => (
                  <li key={v.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">v{v.version}</span><Badge status={v.status} />
                      <span className="text-xs text-muted">window {v.document.observationWindowSeconds / 60} min · min {v.document.minEvaluations} · {Math.round(v.document.minEvaluableShare * 100)}% · proposed {fmtDate(v.proposedAt)} by {v.proposedBy === session.userId ? 'you' : v.proposedBy}: {v.changeNote}</span>
                    </div>
                    {v.decisionComment && <p className="text-xs text-soft">Decision: {v.decisionComment}</p>}
                    {v.status === 'PROPOSED' && engineer && v.proposedBy !== session.userId && (
                      <ActionForm action={decidePostMaintenancePolicy.bind(null, v.id)} submitLabel="Record decision" submitClassName={ghostButtonCls} className="mt-2 flex flex-wrap gap-2">
                        <select name="decision" className={inputCls}><option value="APPROVED">Approve</option><option value="REJECTED">Reject</option></select>
                        <input name="comment" placeholder="Comment (required to reject)" className={inputCls} />
                      </ActionForm>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      <div className="mt-6">
        <Card title="Sessions">
          {!sessions.ok ? <ApiError result={sessions} what="sessions" /> : sessions.data.length === 0 ? <Empty>No maintenance has completed on an anomaly yet.</Empty> : (
            <Table head={['Anomaly', 'Completed', 'Status', 'Observation', 'Verification', 'Window ends']}>
              {sessions.data.map((s) => (
                <tr key={s.id}>
                  <Td><Link className="text-brand hover:underline" href={`/condition/anomalies/${s.anomalyId}`}>{s.anomaly?.anomalyType ?? s.anomalyId.slice(0, 8)}</Link></Td>
                  <Td className="text-xs">{fmtDate(s.maintenanceCompletedAt)}</Td>
                  <Td><Badge status={s.status} /></Td>
                  <Td>{s.outcome ? <Badge status={s.outcome} /> : '—'}</Td>
                  <Td className="text-xs">{s.verificationStatus ?? '—'}</Td>
                  <Td className="text-xs">{s.windowEndsAt ? fmtDate(s.windowEndsAt) : '—'}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
