import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Chip, Empty, fmtDate, ghostButtonCls, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { niceLabel, OutcomeChip, PathChip, PriorityChip, SourceChip, workStatus } from '@/components/recommendation-ui';
import { RecommendationWorkOrders } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { Recommendation, RecommendationEventRow } from '@/lib/types';
import { decide, issue, linkRequirement, requestInspection, setPriority } from '../actions';

export const metadata = { title: 'Recommendation' };

interface Basis {
  schema: string;
  trigger: {
    kind: string; anomalyId: string | null; ruleKey?: string | null; ruleVersion?: string | null; ruleType?: string | null; ruleName?: string | null; severity?: string; anomalyType?: string | null;
    category?: string | null; detectionMethod?: string | null; parameterKeys?: string[]; confidence?: string | null; occurrence?: number; explanation?: string;
    observed?: Record<string, unknown> | null; limitsUsed?: Record<string, unknown> | null; settingsUsed?: Record<string, unknown> | null;
    events?: { eventId: string; eventType: string; occurredAt: string; componentType?: string | null }[];
    context?: { assetCriticality?: string | null; areaCriticality?: string | null; occupancyState?: string | null; operatingMode?: string | null } | null;
  };
  condition?: {
    component: { id: string; type: string; label: string } | null;
    recommendedAction: string | null;
    possibleCauses: { failureModeKey: string; name: string; description: string | null; effects: string | null; status: string; support: string; matchedSymptoms: { name: string; relation: string; on: string }[]; correctiveActions: { actionKey: string; description: string; requirementKey: string | null }[] }[];
    contradicted: { failureModeKey: string; name: string; symptoms: string[] }[];
  };
  requirement: { key: string; version: string; status: string; title: string; activity: string; objective: string; competency: string[]; verificationMethod: string; requiredEvidence: string[] } | null;
  procedure: null | {
    key: string; version: string; status: string; title: string; documentSha256: string | null;
    output: {
      measurements: { measurementKey: string; title: string; unit: string; phase: string; required: boolean }[];
      evidence: { stepKey: string; kind: string; minCount: number; label: string }[];
      safety: { isolationRequired: boolean; lockoutTagoutRequired: boolean; permitsRequired: string[]; safetyGateSteps: string[] };
      competency: string[]; tools: string[];
      acceptanceCriteria: { criterionKey: string; label: string; kind: string; significance: string }[];
    };
  };
  sources: { referenceKey: string; title: string | null; status: string; citedBy: string[]; sections: string[]; notes: string[] }[];
  knowledge: { id: string; knowledgeKey: string; version: number; title: string; category: string; approvedAt: string | null }[];
  engine?: {
    outcome: string; path: string; outcomeReasons: string[]; timeframe: { dueBy: string | null; reason: string };
    approval: { approver: string; authorMayDecide: boolean; reasons: string[] };
    matches: { requirementKey: string; title: string; status: string; procedureKey: string; score: number; matchedBy: string[] }[];
    redundancy: { status: string; availablePartners: string[]; reasons: string[] };
    deterioration: { evidenced: boolean; detail: string[] } | null;
    policyVersion: number | null;
  };
  priority: { priority: string; reasons: string[] };
  author?: { id: string; roles: string[] };
  knowledgeAnswer?: { id: string; question: string; mode: string; model: string | null; statements: unknown };
  gaps: string[];
}
type Detail = Recommendation & {
  basis: Basis | null; basisIntact: boolean | null; decisionComment: string | null; closedAt: string | null; closedReason: string | null; knowledgeAnswerId: string | null;
  approval: { approver: string; authorMayDecide: boolean; reasons: string[]; canDecide: boolean };
  work: { ok: boolean; reason: string };
  parent: { id: string; title: string; status: string; outcome: string } | null;
  inspections: { id: string; title: string; status: string; requirementVersionId: string | null; proposedAt: string }[];
  supersededBy: { id: string; title: string; status: string } | null;
  supersedes: { id: string; title: string; status: string }[];
  policy: { version: number } | null;
};

const json = (v: unknown) => (v == null ? '—' : JSON.stringify(v, null, 1));
const yesNo = (v: boolean) => (v ? 'yes' : 'no');
const PRIORITIES = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];
const Reasons = ({ items }: { items: string[] }) => <ul className="mt-1 list-disc pl-5 text-sm text-soft">{items.map((x) => <li key={x}>{x}</li>)}</ul>;

export default async function RecommendationPage(props: PageProps<'/recommendations/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const [r, h] = await Promise.all([
    api<Detail>(`/api/assurance/v1/recommendations/${id}`),
    api<{ events: RecommendationEventRow[]; integrity: { valid: boolean; brokenAt: number | null } }>(`/api/assurance/v1/recommendations/${id}/history`),
  ]);
  if (!r.ok) return <><PageHeader title="Recommendation" /><ApiError result={r} what="recommendation" /></>;
  const rec = r.data;
  const b = rec.basis;
  const open = rec.status === 'PROPOSED' || rec.status === 'INSPECTION_REQUESTED';
  const decider = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const supervisor = hasRole(session, 'MAINTENANCE_SUPERVISOR');
  const instrumentation = rec.path === 'INSTRUMENTATION';

  return (
    <>
      <PageHeader
        title={rec.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={rec.status} /><OutcomeChip outcome={rec.outcome} /><PriorityChip priority={rec.priority} /><PathChip path={rec.path} /><SourceChip source={rec.source} />
            {rec.confidence && <Chip>{niceLabel(rec.confidence)} confidence</Chip>}
            <Link href={`/assets/${rec.assetId}`} className="text-brand hover:underline">equipment</Link>
            {rec.anomalyId && <Link href={`/condition/anomalies/${rec.anomalyId}`} className="text-brand hover:underline">anomaly</Link>}
            <Link href="/recommendations" className="text-brand hover:underline">recommendation centre</Link>
          </span>
        }
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Decision" className="xl:col-span-2">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Approval</dt><dd>{niceLabel(rec.approval.approver)} decides{rec.approval.authorMayDecide ? '' : '; not the author'} · <Badge status={rec.status} /></dd>
            <dt className="text-muted">Proposed</dt><dd>{fmtDate(rec.proposedAt)} by {rec.proposedBy === session.userId ? 'you' : rec.proposedBy}{rec.policy ? ` · policy v${rec.policy.version}` : ' · default policy'}</dd>
            {rec.decidedAt && <><dt className="text-muted">Decided</dt><dd>{fmtDate(rec.decidedAt)} by {rec.decidedBy === session.userId ? 'you' : rec.decidedBy}{rec.decisionComment ? `: ${rec.decisionComment}` : ''}</dd></>}
            {rec.closedAt && <><dt className="text-muted">Closed</dt><dd>{fmtDate(rec.closedAt)}: {rec.closedReason}{rec.supersededBy && <> · <Link className="text-brand hover:underline" href={`/recommendations/${rec.supersededBy.id}`}>successor</Link></>}</dd></>}
            <dt className="text-muted">Due</dt><dd>{rec.dueBy ? fmtDate(rec.dueBy) : b?.engine?.timeframe.reason ?? 'no timeframe'}</dd>
            <dt className="text-muted">Work</dt><dd>{workStatus(rec.records)}{!rec.work.ok && rec.status === 'APPROVED' ? ` · ${rec.work.reason}` : ''}</dd>
          </dl>
          <Reasons items={rec.approval.reasons} />
          {open && rec.approval.canDecide && (
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionForm action={decide.bind(null, rec.id, 'APPROVED')} submitLabel="Approve" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" placeholder="Comment (optional)" className={inputCls} /></ActionForm>
              <ActionForm action={decide.bind(null, rec.id, 'REJECTED')} submitLabel="Reject" submitClassName={ghostButtonCls} className="flex gap-2"><input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} /></ActionForm>
              {rec.status === 'PROPOSED' && (
                <ActionForm action={requestInspection.bind(null, rec.id)} submitLabel="Request further inspection" submitClassName={ghostButtonCls} className="flex flex-wrap gap-2">
                  <input name="comment" required minLength={10} placeholder="What to inspect and why" className={inputCls} />
                  {!instrumentation && <input name="requirementKey" placeholder={rec.requirementVersion ? `Requirement (default ${rec.requirementVersion.requirement.requirementKey})` : 'Requirement key (optional)'} className={inputCls} />}
                </ActionForm>
              )}
            </div>
          )}
          {open && !rec.approval.canDecide && decider && <p className="mt-2 text-xs text-muted">You cannot decide this one: {rec.approval.reasons.join('; ')}.</p>}
          {open && decider && (
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionForm action={setPriority.bind(null, rec.id)} submitLabel="Set priority" submitClassName={ghostButtonCls} className="flex flex-wrap gap-2">
                <select name="priority" defaultValue={rec.priority} className={inputCls}>{PRIORITIES.map((x) => <option key={x} value={x}>{niceLabel(x)}</option>)}</select>
                <input name="reason" required minLength={10} placeholder="Reason (10+ characters)" className={inputCls} />
              </ActionForm>
              {!rec.requirementVersion && rec.path !== 'MONITORING' && (
                <ActionForm action={linkRequirement.bind(null, rec.id)} submitLabel="Link requirement" submitClassName={ghostButtonCls} className="flex gap-2">
                  <input name="requirementKey" required list="matched-requirements" placeholder="Requirement key" className={inputCls} />
                  <datalist id="matched-requirements">{(b?.engine?.matches ?? []).map((m) => <option key={m.requirementKey} value={m.requirementKey}>{m.title}</option>)}</datalist>
                </ActionForm>
              )}
            </div>
          )}
          {rec.work.ok && rec.records.length === 0 && supervisor && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ActionForm action={issue.bind(null, rec.id)} submitLabel="Open assurance record only" submitClassName={ghostButtonCls} />
              <span className="text-xs text-muted">without an FSM job; to have the FSM do the work, create the work order below</span>
            </div>
          )}
          {(rec.parent || rec.inspections.length > 0 || rec.supersedes.length > 0) && (
            <ul className="mt-3 space-y-1 text-sm">
              {rec.parent && <li>Inspection requested by <Link className="text-brand hover:underline" href={`/recommendations/${rec.parent.id}`}>{rec.parent.title}</Link> <Badge status={rec.parent.status} /></li>}
              {rec.inspections.map((x) => <li key={x.id}>Requested inspection: <Link className="text-brand hover:underline" href={`/recommendations/${x.id}`}>{x.title}</Link> <Badge status={x.status} />{x.requirementVersionId ? '' : ' · no requirement'}</li>)}
              {rec.supersedes.map((x) => <li key={x.id}>Supersedes <Link className="text-brand hover:underline" href={`/recommendations/${x.id}`}>{x.title}</Link> <Badge status={x.status} /></li>)}
            </ul>
          )}
        </Card>

        <RecommendationWorkOrders recommendation={rec} session={session} />

        {!b ? (
          <Card className="xl:col-span-2"><Empty>This recommendation was proposed before bases were recorded.</Empty><p className="mt-2 whitespace-pre-line text-sm text-soft">{rec.explanation}</p></Card>
        ) : (
          <>
            <Card title="Identified condition and evidence">
              {instrumentation && <p className="mb-2 rounded bg-raised p-2 text-sm">A sensor or communication fault: the equipment&apos;s condition for this parameter is unknown, not abnormal. The recommended work is on the instrument.</p>}
              <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
                {b.trigger.ruleKey && <><dt className="text-muted">Rule</dt><dd><span className="font-mono text-xs">{b.trigger.ruleKey}</span>{b.trigger.ruleVersion ? ` v${b.trigger.ruleVersion}` : ''}{b.trigger.ruleName ? ` · ${b.trigger.ruleName}` : ''}</dd></>}
                {b.trigger.severity && <><dt className="text-muted">Anomaly</dt><dd>{b.trigger.severity} · {b.trigger.anomalyType ?? '—'}{b.trigger.category ? ` · ${niceLabel(b.trigger.category)}` : ''}{b.trigger.detectionMethod ? ` · ${niceLabel(b.trigger.detectionMethod)}` : ''}</dd></>}
                {b.trigger.parameterKeys && b.trigger.parameterKeys.length > 0 && <><dt className="text-muted">Parameters</dt><dd className="font-mono text-xs">{b.trigger.parameterKeys.join(', ')}</dd></>}
                {(b.trigger.occurrence ?? 1) > 1 && <><dt className="text-muted">Recurrence</dt><dd>occurrence {b.trigger.occurrence}</dd></>}
                {b.condition?.component && <><dt className="text-muted">Component</dt><dd>{b.condition.component.label} ({b.condition.component.type})</dd></>}
                {b.trigger.context && <><dt className="text-muted">Context</dt><dd>asset {b.trigger.context.assetCriticality ?? 'not assessed'} · area {b.trigger.context.areaCriticality ?? 'not assessed'} · occupancy {b.trigger.context.occupancyState ?? 'no schedule'} · {b.trigger.context.operatingMode ?? ''}</dd></>}
              </dl>
              {b.trigger.explanation && <p className="mt-2 whitespace-pre-line text-sm text-soft">{b.trigger.explanation}</p>}
              {(b.trigger.events ?? []).length > 0 && <ul className="mt-2 text-sm">{b.trigger.events!.map((e) => <li key={e.eventId}><span className="font-mono text-xs">{e.eventType}</span> {e.componentType ?? ''} · {fmtDate(e.occurredAt)}</li>)}</ul>}
              <details className="mt-2 text-xs"><summary className="cursor-pointer">Observed values, limits and settings used</summary>
                <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-muted">observed {json(b.trigger.observed)}{'\n'}limits {json(b.trigger.limitsUsed)}{'\n'}settings {json(b.trigger.settingsUsed)}</pre>
              </details>
            </Card>

            <Card title="Recommended action">
              <p className="text-sm font-medium"><OutcomeChip outcome={rec.outcome} /> <PathChip path={rec.path} /></p>
              {b.condition?.recommendedAction && <p className="mt-2 text-sm">{b.condition.recommendedAction}</p>}
              <Reasons items={b.engine?.outcomeReasons ?? [rec.explanation]} />
              {b.author && <p className="mt-2 text-xs text-muted">Written by {b.author.id === session.userId ? 'you' : b.author.id} ({b.author.roles.map(niceLabel).join(', ')}).</p>}
              {b.knowledgeAnswer && (
                <details className="mt-2 text-xs"><summary className="cursor-pointer">AI-assisted: knowledge answer {b.knowledgeAnswer.id} ({b.knowledgeAnswer.mode}{b.knowledgeAnswer.model ? `, ${b.knowledgeAnswer.model}` : ''})</summary>
                  <p className="mt-1">Q: {b.knowledgeAnswer.question}</p><pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-muted">{json(b.knowledgeAnswer.statements)}</pre>
                </details>
              )}
            </Card>

            <Card title="Possible causes (engineering interpretation)">
              {!b.condition || b.condition.possibleCauses.length === 0 ? <Empty>{instrumentation ? 'Not applicable to an instrument fault.' : 'No failure mode in the knowledge base matches this condition.'}</Empty> : (
                <ul className="space-y-2 text-sm">
                  {b.condition.possibleCauses.map((c) => (
                    <li key={c.failureModeKey}>
                      <span className="font-medium">{c.name}</span> <Badge status={c.status} /> <Chip>{niceLabel(c.support)}</Chip>
                      {c.description && <p className="text-soft">{c.description}</p>}
                      <p className="text-xs text-muted">Matched: {c.matchedSymptoms.map((s) => `${s.name} (${s.on})`).join(', ')}</p>
                      {c.correctiveActions.length > 0 && <p className="text-xs text-muted">Corrective actions: {c.correctiveActions.map((a) => a.description + (a.requirementKey ? ` [${a.requirementKey}]` : '')).join('; ')}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {b.condition && b.condition.contradicted.length > 0 && <p className="mt-2 text-xs text-muted">Argued against: {b.condition.contradicted.map((c) => `${c.name} (${c.symptoms.join(', ')})`).join('; ')}</p>}
              <p className="mt-2 text-xs text-muted">Possibilities from the failure-mode knowledge, never a diagnosis. Unapproved entries are listed as gaps.</p>
            </Card>

            <Card title="Priority and timeframe">
              <p className="text-sm"><PriorityChip priority={rec.priority} />{b.priority.priority !== rec.priority ? <span className="text-xs text-muted"> (engine proposed {niceLabel(b.priority.priority)})</span> : null}</p>
              <Reasons items={b.priority.reasons} />
              {b.engine && <p className="mt-2 text-sm text-soft">{b.engine.timeframe.reason}</p>}
              {b.engine?.redundancy && <p className="mt-2 text-xs text-muted">Redundancy: {niceLabel(b.engine.redundancy.status)}</p>}
            </Card>

            <Card title="Relevant procedure">
              {b.requirement ? (
                <>
                  <p className="text-sm"><span className="font-mono text-xs">{b.requirement.key}</span> v{b.requirement.version} <Badge status={b.requirement.status} /> {b.requirement.title}</p>
                  <p className="mt-1 text-sm text-soft">{b.requirement.objective}</p>
                </>
              ) : rec.requirementVersion ? (
                <p className="text-sm">Linked after proposal: <span className="font-mono text-xs">{rec.requirementVersion.requirement.requirementKey}</span> v{rec.requirementVersion.version} <Badge status={rec.requirementVersion.status} /></p>
              ) : <Empty>No requirement linked.</Empty>}
              {b.procedure && <p className="mt-2 text-sm"><span className="font-mono text-xs">{b.procedure.key}</span> v{b.procedure.version} <Badge status={b.procedure.status} /> {b.procedure.title}</p>}
              {(b.engine?.matches ?? []).length > 0 && (
                <>
                  <div className="mt-3 text-sm font-medium">Matched to this condition</div>
                  <ul className="text-sm text-soft">{b.engine!.matches.map((m) => <li key={m.requirementKey}><span className="font-mono text-xs">{m.requirementKey}</span> {m.title} <Badge status={m.status} /> <span className="text-xs text-muted">{m.matchedBy.map(niceLabel).join(', ')}</span></li>)}</ul>
                </>
              )}
            </Card>

            <Card title="Required measurements, evidence and verification">
              {!b.procedure ? <Empty>Named by the procedure once a requirement is linked.</Empty> : (
                <>
                  <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
                    <dt className="text-muted">Isolation</dt><dd>{yesNo(b.procedure.output.safety.isolationRequired)} · LOTO {yesNo(b.procedure.output.safety.lockoutTagoutRequired)}</dd>
                    <dt className="text-muted">Permits</dt><dd>{b.procedure.output.safety.permitsRequired.join(', ') || '—'}</dd>
                    <dt className="text-muted">Competency</dt><dd>{b.procedure.output.competency.join(', ') || '—'}</dd>
                    {b.requirement && <><dt className="text-muted">Verification</dt><dd>{b.requirement.verificationMethod}</dd></>}
                  </dl>
                  <div className="mt-3 text-sm font-medium">Measurements</div>
                  <ul className="text-sm text-soft">{b.procedure.output.measurements.map((m) => <li key={m.measurementKey}>{m.title} ({m.unit}, {m.phase}){m.required ? '' : ' · optional'}</li>)}</ul>
                  <div className="mt-3 text-sm font-medium">Evidence</div>
                  <ul className="text-sm text-soft">{b.procedure.output.evidence.map((e) => <li key={`${e.stepKey}:${e.kind}`}>{e.label}: {e.kind} × {e.minCount}</li>)}</ul>
                  <div className="mt-3 text-sm font-medium">Acceptance criteria</div>
                  <ul className="text-sm text-soft">{b.procedure.output.acceptanceCriteria.map((c) => <li key={c.criterionKey}>{c.label} <span className="text-xs text-muted">{c.significance}</span></li>)}</ul>
                </>
              )}
            </Card>

            <Card title="Basis integrity and gaps" className="xl:col-span-2">
              <p className="text-sm">
                {rec.basisIntact ? <Badge status="APPROVED" label="hash verified" /> : <Badge status="REJECTED" label="hash mismatch" />}{' '}
                <span className="font-mono text-xs text-muted">sha256 {rec.basisSha256}</span> <span className="text-xs text-muted">{b.schema}</span>
              </p>
              <p className="mt-1 text-xs text-muted">Frozen when the recommendation was proposed and assembled from records (rule, requirement, procedure, sources, approved knowledge, failure modes), never generated.</p>
              {b.gaps.length > 0 ? <><div className="mt-3 text-sm font-medium">Gaps: this basis is not fully approved</div><Reasons items={b.gaps} /></> : <p className="mt-2 text-sm">No gaps.</p>}
            </Card>

            <Card title="Sources" className="xl:col-span-2">
              {b.sources.length === 0 ? <Empty>No sources cited.</Empty> : (
                <Table head={['Reference', 'Status', 'Cited by', 'Sections']}>
                  {b.sources.map((s) => (
                    <tr key={s.referenceKey}>
                      <Td><span className="font-mono text-xs">{s.referenceKey}</span>{s.title && <div className="text-xs text-muted">{s.title}</div>}</Td>
                      <Td><Badge status={s.status === 'NOT_IN_CATALOGUE' ? 'UNKNOWN' : s.status} label={s.status === 'NOT_IN_CATALOGUE' ? 'not in catalogue' : undefined} /></Td>
                      <Td className="text-xs">{s.citedBy.join(', ')}</Td>
                      <Td className="text-xs">{s.sections.join(', ') || '—'}</Td>
                    </tr>
                  ))}
                </Table>
              )}
              <div className="mt-3 text-sm font-medium">Approved engineering knowledge</div>
              {b.knowledge.length === 0 ? <Empty>None approved for these keys.</Empty> : (
                <ul className="space-y-1 text-sm">
                  {b.knowledge.map((k) => <li key={k.id}><Link href={`/knowledge/${k.id}`} className="text-brand hover:underline">{k.title}</Link> <span className="font-mono text-xs text-muted">{k.knowledgeKey} v{k.version}</span> · {k.category} · approved {fmtDate(k.approvedAt)}</li>)}
                </ul>
              )}
            </Card>
          </>
        )}

        <Card title={<>History {h.ok ? (h.data.integrity.valid ? <Badge status="VERIFIED" label="chain intact" /> : <Badge status="FAIL" label={`chain broken at ${h.data.integrity.brokenAt}`} />) : null}</>} className="xl:col-span-2">
          {!h.ok ? <ApiError result={h} what="history" /> : h.data.events.length === 0 ? <Empty>No history (proposed before Phase 4 Milestone 4).</Empty> : (
            <ol className="space-y-2 text-sm">
              {h.data.events.map((e) => (
                <li key={e.seq} className="border-l-2 border-line pl-3">
                  <span className="font-medium">{niceLabel(e.eventType)}</span>{e.toStatus ? <> → <Badge status={e.toStatus} /></> : null} <span className="text-xs text-muted">{fmtDate(e.occurredAt)} · {e.actorId === session.userId ? 'you' : e.actorId}</span>
                  {e.payload != null && <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-xs text-muted">{JSON.stringify(e.payload)}</pre>}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}
