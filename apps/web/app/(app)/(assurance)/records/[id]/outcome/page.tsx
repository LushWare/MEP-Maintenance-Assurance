import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { BeforeAfterChart, ClassificationBadge, STAGE_LABEL, type OutcomePair } from '@/components/outcome-ui';
import { ApiError, Badge, Card, dangerButtonCls, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { areaCheck, closeException, decideOutcome, finalizeOutcome, followUpMeasurement, reopenOutcome } from './actions';

export const metadata = { title: 'Maintenance Outcome' };

interface Check { parameterKey: string; result: string; value: number | null; unit: string | null; requirementVersion: number | null; explanation: string }
interface OutcomeView {
  record: {
    id: string; recordNumber: string; assetId: string; executionStatus: string; verificationStatus: string; outcomeStatus: string; assuranceStatus: string;
    finalOutcome: string | null; reviewRequirement: string | null; sealedAt: string | null; sealedBy: string | null; snapshotSha256: string | null; performedBy: string[];
    acceptanceCriteriaVersionIds: string[]; followUpOfRecordId: string | null;
  };
  stage: { stage: string; detail: string };
  assessment: {
    id: string; classification: string; explanation: string; createdAt: string; engineVersion: string; inputsSha256: string;
    detail: { caveats: string[]; criteria: { criterionKey: string; label: string; result: string; mandatory: boolean; source: string; setKey: string | null; explanation: string; comparability: { status: string; explanation?: string } | null }[] } | null;
  } | null;
  pairs: OutcomePair[];
  history: { id: string; classification: string; explanation: string; createdAt: string }[];
  review: {
    criticality: string | null; requirement: string; reasons: string[]; policyVersion: number | null;
    approval: { satisfied: boolean; approvals: { by: string; as: string }[]; missing: string[]; rejectedBy: string | null; override: { by: string; to: string } | null };
    openRequests: { decisionId: string; requestedBy: string; reason: string | null; missing: { measurementKey: string; note?: string | null }[] }[];
    finalize: { allowed: boolean; reason: string };
    reopened: boolean;
  };
  decisions: { id: string; seq: number; kind: string; decidedBy: string; decidedRoles: string[]; automatedOutcome: string | null; finalOutcome: string | null; reason: string | null; explanation: string | null; createdAt: string }[];
  decisionIntegrity: { valid: boolean; brokenAt: number | null };
  exceptions: { id: string; category: string; subjectKey: string; detail: string; blocking: boolean; followUp: string; assignedRole: string; status: string; raisedAt: string; resolution: string | null }[];
  area: { since: string | null; restoration: { status: string; explanation: string }; areas: { areaId: string; code: string; name: string; checks: Check[] }[] } | null;
}

const fmt = (n: number | null) => (n === null ? '—' : String(+n.toFixed(3)));
const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();
const who = (id: string, me: string) => (id === me ? 'you' : id.slice(0, 8));

export default async function OutcomePage(props: PageProps<'/records/[id]/outcome'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<OutcomeView>(`/api/assurance/v1/outcome-assurance/records/${encodeURIComponent(id)}`);
  if (!r.ok) return <ApiError result={r} what="maintenance outcome" />;
  const v = r.data;
  const sealed = Boolean(v.record.sealedAt);
  const reviewer = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const performer = v.record.performedBy.includes(session.userId);
  const cls = v.assessment?.classification ?? null;

  return (
    <>
      <PageHeader
        title={`${v.record.recordNumber}: Maintenance Outcome`}
        subtitle="Did the maintenance achieve its intended result? The classification is the deterministic engine's; people approve, request measurements or override with a justification, and the automated result is always kept."
        action={<Link href={`/records/${id}`} className={ghostButtonCls}>Back to record</Link>}
      />

      <div className="grid gap-4 lg:grid-cols-4">
        <Card><p className="text-xs uppercase tracking-wide text-muted">Stage</p><p className="mt-2 font-semibold">{STAGE_LABEL[v.stage.stage] ?? v.stage.stage}</p><p className="mt-1 text-xs text-muted">{v.stage.detail}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Automated classification</p><div className="mt-2"><ClassificationBadge value={cls} /></div><p className="mt-1 text-xs text-muted">{v.assessment ? `Engine ${v.assessment.engineVersion}, ${fmtDate(v.assessment.createdAt)}` : 'No assessment yet'}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Final outcome</p><div className="mt-2">{v.record.finalOutcome ? <Badge status={v.record.finalOutcome} /> : v.review.approval.override ? <Badge status="PENDING" label={`Override to ${nice(v.review.approval.override.to)}`} /> : <Badge status="PENDING" label="Not final" />}</div><p className="mt-1 text-xs text-muted">{sealed ? `Sealed ${fmtDate(v.record.sealedAt)}` : 'Set when the record is finalized'}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Assurance</p><div className="mt-2"><Badge status={v.record.assuranceStatus} /></div><p className="mt-1 text-xs text-muted">Review: {v.review.requirement}{v.review.criticality ? ` · criticality ${v.review.criticality}` : ''}</p></Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Before and After">
            {v.assessment && <p className="mb-3 text-sm text-soft">{v.assessment.explanation}</p>}
            {v.pairs.length === 0 ? <Empty>No compared measurement yet. Pre- and post-maintenance values appear here once captured and evaluated.</Empty> : (
              <>
                <BeforeAfterChart pairs={v.pairs} />
                <div className="mt-4">
                  <Table head={['Criterion', 'Before', 'After', 'Change', 'Limit', 'Comparability', 'Result']}>
                    {v.pairs.map((p) => (
                      <tr key={p.criterionKey}>
                        <Td className="font-medium">{p.label}<div className="text-xs text-muted">{p.preKey} → {p.postKey}</div></Td>
                        <Td>{fmt(p.pre)} {p.unit}</Td>
                        <Td>{fmt(p.post)} {p.unit}</Td>
                        <Td>{p.percentChange === null ? '—' : `${p.percentChange > 0 ? '+' : ''}${fmt(p.percentChange)}%`}<div className="text-xs text-muted">{nice(p.verdict)}</div></Td>
                        <Td>{p.limitValue === null ? '—' : `${fmt(p.limitValue)} ${p.unit}`}</Td>
                        <Td>{p.comparability ? <Badge status={p.comparability} /> : '—'}</Td>
                        <Td><Badge status={p.result} /></Td>
                      </tr>
                    ))}
                  </Table>
                </div>
              </>
            )}
          </Card>

          <Card title="Acceptance Criteria">
            {!v.assessment?.detail ? <Empty>No assessment yet.</Empty> : (
              <>
                <Table head={['Criterion', 'Source', 'Result', 'Explanation']}>
                  {v.assessment.detail.criteria.map((c) => (
                    <tr key={c.criterionKey}>
                      <Td className="font-medium">{c.label}{!c.mandatory && <div className="text-xs text-muted">advisory</div>}</Td>
                      <Td className="text-xs">{c.source === 'CRITERIA_SET' ? `Set ${c.setKey}` : 'Procedure'}</Td>
                      <Td><Badge status={c.result} /></Td>
                      <Td className="text-xs text-soft">{c.explanation}{c.comparability && c.comparability.status !== 'COMPARABLE' && <div className="mt-1">Comparability: {nice(c.comparability.status)}</div>}</Td>
                    </tr>
                  ))}
                </Table>
                {v.assessment.detail.caveats.length > 0 && <ul className="mt-3 list-disc pl-5 text-xs text-muted">{v.assessment.detail.caveats.map((c) => <li key={c}>{c}</li>)}</ul>}
              </>
            )}
          </Card>

          <Card title="Served Areas" action={!sealed && <ActionForm action={areaCheck.bind(null, id)} submitLabel="Check area condition" submitClassName={smallGhostCls} />}>
            {!v.area ? <Empty>The served areas could not be read now.</Empty> : v.area.areas.length === 0 ? <Empty>No area is recorded as served by this equipment.</Empty> : (
              <>
                <div className="mb-3 flex items-center gap-2"><Badge status={v.area.restoration.status === 'AREA_RESTORED' ? 'SUCCESSFUL' : v.area.restoration.status === 'AREA_NOT_RESTORED' ? 'UNSUCCESSFUL' : 'NOT_EVALUABLE'} label={nice(v.area.restoration.status)} /><span className="text-xs text-muted">Equipment outcome and area condition are separate facts; the area never changes the equipment classification.</span></div>
                <Table head={['Area', 'Parameter', 'Reading', 'Result', 'Explanation']}>
                  {v.area.areas.flatMap((a) => (a.checks.length ? a.checks : [{ parameterKey: '—', result: 'NO_REQUIREMENT', value: null, unit: null, requirementVersion: null, explanation: 'No approved environmental requirement' }]).map((c) => (
                    <tr key={`${a.areaId}-${c.parameterKey}`}>
                      <Td className="font-medium"><Link href={`/areas/${a.areaId}`} className="text-brand hover:underline">{a.code}</Link></Td>
                      <Td>{c.parameterKey}</Td>
                      <Td>{c.value === null ? '—' : `${fmt(c.value)} ${c.unit ?? ''}`}</Td>
                      <Td><Badge status={c.result === 'MET' ? 'PASS' : c.result === 'NOT_MET' ? 'FAIL' : 'NOT_EVALUABLE'} label={nice(c.result)} /></Td>
                      <Td className="text-xs text-soft">{c.explanation}</Td>
                    </tr>
                  )))}
                </Table>
              </>
            )}
          </Card>

          <Card title="Exceptions">
            {v.exceptions.length === 0 ? <Empty>No exceptions.</Empty> : (
              <ul className="divide-y divide-line">
                {v.exceptions.map((x) => (
                  <li key={x.id} className="py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2"><Badge status={x.status === 'OPEN' ? (x.blocking ? 'CRITICAL' : 'WARNING') : 'NOT_EVALUABLE'} label={x.status === 'OPEN' ? (x.blocking ? 'Open · blocking' : 'Open') : x.status} /><span className="font-medium">{nice(x.category)}</span><span className="text-xs text-muted">{x.subjectKey} · for {nice(x.assignedRole)}</span></div>
                    <p className="mt-1 text-soft">{x.detail}</p>
                    <p className="text-xs text-muted">Follow-up: {nice(x.followUp)}{x.resolution ? ` · ${x.resolution}` : ''}</p>
                    {x.status === 'OPEN' && !sealed && (
                      <details className="mt-2"><summary className="cursor-pointer text-xs text-brand">Resolve or waive</summary>
                        <ActionForm action={closeException.bind(null, id, x.id)} submitLabel="Close exception" className="mt-2 space-y-2" submitClassName={smallGhostCls}>
                          <select name="status" className={inputCls} defaultValue="RESOLVED"><option value="RESOLVED">Resolved</option><option value="WAIVED">Waived (accepted)</option></select>
                          <textarea name="resolution" required minLength={10} rows={2} className={`${inputCls} w-full`} placeholder="What was done, or why it is accepted (10 characters or more)" />
                        </ActionForm>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Review">
            <p className="text-sm"><span className="font-medium">Requirement: {v.review.requirement}</span>{v.review.policyVersion ? <span className="text-xs text-muted"> (policy v{v.review.policyVersion})</span> : <span className="text-xs text-muted"> (default policy)</span>}</p>
            <ul className="mt-1 list-disc pl-5 text-xs text-muted">{v.review.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
            <div className="mt-3 text-sm">
              {v.review.approval.approvals.length > 0 && <p>Approved by {v.review.approval.approvals.map((a) => `${who(a.by, session.userId)} (${a.as.toLowerCase()})`).join(', ')}</p>}
              {v.review.approval.override && <p>Override to <b>{nice(v.review.approval.override.to)}</b> by {who(v.review.approval.override.by, session.userId)}</p>}
              {v.review.approval.rejectedBy && <p className="text-bad">Rejected by {who(v.review.approval.rejectedBy, session.userId)}</p>}
              {v.review.approval.missing.length > 0 && <p className="text-muted">Still needed: {v.review.approval.missing.join('; ')}</p>}
              {v.review.openRequests.map((q) => <p key={q.decisionId} className="text-warn">Measurements requested: {q.missing.map((m) => m.measurementKey).join(', ')}{q.reason ? ` (${q.reason})` : ''}</p>)}
            </div>
            <p className={`mt-3 text-xs ${v.review.finalize.allowed ? 'text-ok' : 'text-muted'}`}>{v.review.finalize.allowed ? 'Ready to finalize' : `Not ready: ${v.review.finalize.reason}`}</p>
            {performer && !sealed && <p className="mt-2 text-xs text-muted">You performed this work, so you cannot approve or override its outcome.</p>}
          </Card>

          {!sealed && reviewer && !performer && (
            <Card title="Decide">
              <div className="space-y-4">
                <ActionForm action={decideOutcome.bind(null, id, 'APPROVE')} submitLabel="Approve outcome" className="space-y-2">
                  <input name="reason" className={`${inputCls} w-full`} placeholder="Comment (optional)" />
                </ActionForm>
                <details><summary className="cursor-pointer text-sm text-brand">Request measurements</summary>
                  <ActionForm action={decideOutcome.bind(null, id, 'REQUEST_MEASUREMENTS')} submitLabel="Request" className="mt-2 space-y-2" submitClassName={smallGhostCls}>
                    <input name="measurements" required className={`${inputCls} w-full`} placeholder="Measurement keys, comma separated (followup.<key> for a later observation)" />
                    <input name="reason" required minLength={10} className={`${inputCls} w-full`} placeholder="Why (10 characters or more)" />
                  </ActionForm>
                </details>
                <details><summary className="cursor-pointer text-sm text-bad">Reject</summary>
                  <ActionForm action={decideOutcome.bind(null, id, 'REJECT')} submitLabel="Reject outcome" className="mt-2 space-y-2" submitClassName={dangerButtonCls}>
                    <textarea name="reason" required minLength={10} rows={2} className={`${inputCls} w-full`} placeholder="Why the outcome is rejected" />
                  </ActionForm>
                </details>
                {engineer && (
                  <details><summary className="cursor-pointer text-sm text-brand">Engineering override</summary>
                    <p className="mt-1 text-xs text-muted">The automated classification ({cls ? nice(cls) : '—'}) stays on the record beside your decision. A second person approves the override.</p>
                    <ActionForm action={decideOutcome.bind(null, id, 'OVERRIDE')} submitLabel="Record override" className="mt-2 space-y-2" submitClassName={smallGhostCls}>
                      <select name="finalOutcome" required className={inputCls}><option value="SUCCESSFUL">Successful</option><option value="PARTIALLY_SUCCESSFUL">Partially successful</option><option value="UNSUCCESSFUL">Unsuccessful</option></select>
                      <input name="reason" required minLength={20} className={`${inputCls} w-full`} placeholder="Reason (20 characters or more)" />
                      <textarea name="explanation" required minLength={20} rows={3} className={`${inputCls} w-full`} placeholder="Engineering explanation (20 characters or more)" />
                    </ActionForm>
                  </details>
                )}
              </div>
            </Card>
          )}

          {!sealed && reviewer && (
            <Card title="Finalize">
              <p className="mb-3 text-xs text-muted">Seals the record with its final outcome, decisions, evidence hashes and served-area condition (SHA-256). A shortfall raises a follow-up recommendation.</p>
              <ActionForm action={finalizeOutcome.bind(null, id)} submitLabel="Finalize record" />
            </Card>
          )}

          {!sealed && hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') && (
            <Card title="Follow-Up Observation" action={
              <ModalForm triggerLabel="Add New Observation" triggerClassName={smallGhostCls} title="Add New Follow-Up Observation" description="A reading taken after the work, for example when a reviewer asked for more measurements." action={followUpMeasurement.bind(null, id)} submitLabel="Record observation">
                <Field label="Post-work step key"><input name="stepKey" required className={inputCls} /></Field>
                <div className="grid grid-cols-2 gap-2"><Field label="Value"><input name="value" required type="number" step="any" className={inputCls} /></Field><Field label="Unit"><input name="unit" required className={inputCls} /></Field></div>
                <Field label="Measured at"><input name="measuredAt" type="datetime-local" className={inputCls} /></Field>
                <input type="hidden" name="requestDecisionId" value={v.review.openRequests[0]?.decisionId ?? ''} />
              </ModalForm>
            }>
              <p className="text-xs text-muted">Add readings taken after the work, when a reviewer asks for them.</p>
            </Card>
          )}

          {sealed && (
            <Card title="Final Record">
              <p className="break-all text-xs text-muted">SHA-256 {v.record.snapshotSha256}</p>
              {reviewer && (
                <div className="mt-3">
                  <ModalForm triggerLabel="Add New Amendment" triggerClassName={smallGhostCls} title="Add New Amendment" description="The sealed record is not changed: an amendment is added next to it." action={decideOutcome.bind(null, id, 'AMEND')} submitLabel="Add amendment">
                    <Field label="What is added"><textarea name="note" required minLength={10} rows={3} className={inputCls} /></Field>
                    <Field label="Why"><input name="reason" required minLength={10} className={inputCls} /></Field>
                  </ModalForm>
                </div>
              )}
              {!v.review.reopened && hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER') && (
                <details className="mt-3"><summary className="cursor-pointer text-sm text-bad">Reopen</summary>
                  <p className="mt-1 text-xs text-muted">The sealed record is not changed: reopening is a decision, and a follow-up recommendation carries the work on.</p>
                  <ActionForm action={reopenOutcome.bind(null, id)} submitLabel="Reopen record" className="mt-2 space-y-2" submitClassName={dangerButtonCls}>
                    <textarea name="reason" required minLength={20} rows={2} className={`${inputCls} w-full`} placeholder="Why (20 characters or more)" />
                  </ActionForm>
                </details>
              )}
            </Card>
          )}

          <Card title="Decisions" action={<Badge status={v.decisionIntegrity.valid ? 'VERIFIED' : 'FAIL'} label={v.decisionIntegrity.valid ? 'Chain intact' : `Chain broken at ${v.decisionIntegrity.brokenAt}`} />}>
            {v.decisions.length === 0 ? <Empty>No decisions yet.</Empty> : (
              <ol className="space-y-2 text-sm">
                {v.decisions.map((d) => (
                  <li key={d.id}>
                    <span className="font-medium">{d.seq}. {nice(d.kind)}</span> <span className="text-xs text-muted">{who(d.decidedBy, session.userId)} · {fmtDate(d.createdAt)}</span>
                    {d.finalOutcome && d.kind !== 'APPROVE' && <div className="text-xs">→ {nice(d.finalOutcome)}{d.automatedOutcome ? ` (automated: ${nice(d.automatedOutcome)})` : ''}</div>}
                    {d.reason && <div className="text-xs text-soft">{d.reason}</div>}
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card title="Assessment History">
            {v.history.length === 0 ? <Empty>None yet.</Empty> : (
              <ul className="space-y-2 text-xs">{v.history.map((h) => <li key={h.id}><ClassificationBadge value={h.classification} /> <span className="text-muted">{fmtDate(h.createdAt)}</span></li>)}</ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
