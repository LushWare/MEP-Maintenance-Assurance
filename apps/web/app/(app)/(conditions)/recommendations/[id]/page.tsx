import { BookOpen, ClipboardList, Gavel, History, Lightbulb, Search, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { TimeAgo } from '@/components/condition-ui';
import { TechnicalDetails, TimelineItem } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { OutcomeChip, PathChip, PriorityChip, SourceChip, workStatus } from '@/components/recommendation-ui';
import { ApiError, Badge, Card, Chip, Empty, Field, ghostButtonCls, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { RecommendationWorkOrders } from '@/components/work-order-ui';
import { api } from '@/lib/api';
import { categoryWords, confidenceWords, outcomeWords, priorityWords, recStatusWords, roleWords } from '@/lib/condition-words';
import { paramWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
import type { Recommendation, RecommendationEventRow } from '@/lib/types';
import { decide, issue, linkRequirement, requestInspection, setPriority } from '../actions';

export const metadata = { title: 'Suggested Work' };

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

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const cap = (v: string) => v.replace(/^./, (c) => c.toUpperCase());
const PRIORITIES = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];
const Bullets = ({ items }: { items: string[] }) => <ul className="mt-1 space-y-0.5 text-sm text-soft">{items.map((x) => <li key={x}>• {x}</li>)}</ul>;
const EVENT: Record<string, string> = {
  PROPOSED: 'Suggested', DECIDED: 'Decided', PRIORITY_CHANGED: 'Priority changed', PRIORITY_RAISED: 'Priority raised', REQUIREMENT_LINKED: 'Maintenance task linked',
  RECORD_ISSUED: 'Job opened', WORK_ORDER_CREATED: 'Work order created', REQUESTED: 'Inspection asked for', CANCELLED: 'Cancelled', COVERED_BY_EXISTING: 'Covered by an existing job',
};
const SUPPORT: Record<string, string> = { STRONG: 'fits well', MODERATE: 'fits partly', WEAK: 'weak fit', SUPPORTED: 'fits', PARTIAL: 'fits partly' };

export default async function RecommendationPage(props: PageProps<'/recommendations/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const [r, h] = await Promise.all([
    api<Detail>(`/api/assurance/v1/recommendations/${id}`),
    api<{ events: RecommendationEventRow[]; integrity: { valid: boolean; brokenAt: number | null } }>(`/api/assurance/v1/recommendations/${id}/history`),
  ]);
  if (!r.ok) return <><PageHeader title="Suggested Work" /><ApiError result={r} what="suggested work" /></>;
  const rec = r.data;
  const asset = await api<{ name: string }>(`/api/asset/v1/assets/${rec.assetId}`);
  const b = rec.basis;
  const open = rec.status === 'PROPOSED' || rec.status === 'INSPECTION_REQUESTED';
  const decider = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const supervisor = hasRole(session, 'MAINTENANCE_SUPERVISOR');
  const instrumentation = rec.path === 'INSTRUMENTATION';
  const me = (u: string | null | undefined) => (!u ? 'someone' : u === session.userId ? 'you' : u.startsWith('system') ? 'the system' : 'a colleague');
  const safety = b?.procedure?.output.safety;

  return (
    <>
      <PageHeader
        title={rec.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={rec.status} label={recStatusWords(rec.status)} /><OutcomeChip outcome={rec.outcome} /><PriorityChip priority={rec.priority} />{instrumentation && <PathChip path={rec.path} />}<SourceChip source={rec.source} />
            <Link href={`/assets/${rec.assetId}`} className="text-brand hover:underline">{asset.ok ? asset.data.name : 'Equipment'}</Link>
            {rec.anomalyId && <Link href={`/condition/anomalies/${rec.anomalyId}`} className="text-brand hover:underline">the problem</Link>}
          </span>
        }
        action={<Link href="/recommendations" className={ghostButtonCls}>All Suggested Work</Link>}
      />

      <div className="space-y-6">
        <Card title="Decision" icon={Gavel}>
          <div className="grid gap-6 lg:grid-cols-5">
            <div className="lg:col-span-3">
              <p className="text-lg font-semibold">{outcomeWords(rec.outcome)}, {priorityWords(rec.priority).toLowerCase()} priority</p>
              <p className="mt-1 whitespace-pre-line text-sm text-soft">{rec.explanation}</p>
              <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted">Who decides</dt><dd>{roleWords(rec.approval.approver)}{rec.approval.authorMayDecide ? '' : ', but not the person who suggested it'}</dd>
                <dt className="text-muted">Suggested</dt><dd><TimeAgo at={rec.proposedAt} /> by {me(rec.proposedBy)}{rec.confidence && <span className="text-muted"> · {confidenceWords(rec.confidence).toLowerCase()}</span>}</dd>
                {rec.decidedAt && <><dt className="text-muted">Decided</dt><dd><TimeAgo at={rec.decidedAt} /> by {me(rec.decidedBy)}{rec.decisionComment && <>: &ldquo;{rec.decisionComment}&rdquo;</>}</dd></>}
                {rec.closedAt && <><dt className="text-muted">Closed</dt><dd><TimeAgo at={rec.closedAt} />: {rec.closedReason}{rec.supersededBy && <> · <Link className="text-brand hover:underline" href={`/recommendations/${rec.supersededBy.id}`}>see the newer one</Link></>}</dd></>}
                <dt className="text-muted">Due</dt><dd>{rec.dueBy ? <TimeAgo at={rec.dueBy} /> : 'No due date'}</dd>
                <dt className="text-muted">Job</dt><dd>{workStatus(rec.records)}{!rec.work.ok && rec.status === 'APPROVED' ? ` (${rec.work.reason})` : ''}</dd>
              </dl>
              {(rec.parent || rec.inspections.length > 0 || rec.supersedes.length > 0) && (
                <ul className="mt-3 space-y-1 text-sm">
                  {rec.parent && <li>Inspection asked for by <Link className="text-brand hover:underline" href={`/recommendations/${rec.parent.id}`}>{rec.parent.title}</Link></li>}
                  {rec.inspections.map((x) => <li key={x.id}>Inspection asked for: <Link className="text-brand hover:underline" href={`/recommendations/${x.id}`}>{x.title}</Link> <span className="text-xs text-muted">({recStatusWords(x.status).toLowerCase()})</span></li>)}
                  {rec.supersedes.map((x) => <li key={x.id}>Replaces <Link className="text-brand hover:underline" href={`/recommendations/${x.id}`}>{x.title}</Link></li>)}
                </ul>
              )}
            </div>
            <div className="rounded-xl border border-line p-4 lg:col-span-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What you can do</p>
              {!open ? <p className="mt-2 text-sm text-soft">{rec.status === 'APPROVED' ? 'Approved. Open a job or a work order for it below.' : `This is ${recStatusWords(rec.status).toLowerCase()}.`}</p>
                : !decider ? <p className="mt-2 text-sm text-soft">Waiting for {roleWords(rec.approval.approver).toLowerCase()} to decide.</p>
                : !rec.approval.canDecide ? <p className="mt-2 text-sm text-soft">You can&apos;t decide this one: {rec.approval.reasons.join('; ').toLowerCase()}.</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {open && rec.approval.canDecide && (
                  <>
                    <ModalForm triggerLabel="Approve" plusIcon={false} triggerClassName={smallButtonCls} title="Approve This Work" description="It can then be turned into a job or a work order." action={decide.bind(null, rec.id, 'APPROVED')} submitLabel="Approve">
                      <Field label="Note" hint="Optional"><input name="comment" className={inputCls} /></Field>
                    </ModalForm>
                    <ModalForm triggerLabel="Turn down" plusIcon={false} triggerClassName={smallGhostCls} title="Turn Down This Work" action={decide.bind(null, rec.id, 'REJECTED')} submitLabel="Turn down">
                      <Field label="Why?"><textarea name="comment" required minLength={10} rows={3} className={inputCls} /></Field>
                    </ModalForm>
                    {rec.status === 'PROPOSED' && (
                      <ModalForm triggerLabel="Inspect first" plusIcon={false} triggerClassName={smallGhostCls} title="Ask for an Inspection First" description="Someone checks the equipment before any maintenance is decided." action={requestInspection.bind(null, rec.id)} submitLabel="Ask for inspection">
                        <Field label="What should be checked, and why?"><textarea name="comment" required minLength={10} rows={3} className={inputCls} /></Field>
                        {!instrumentation && <Field label="Maintenance task" hint={rec.requirementVersion ? `Leave empty to use ${rec.requirementVersion.requirement.title}` : 'Optional'}><input name="requirementKey" list="matched-requirements" className={inputCls} /></Field>}
                      </ModalForm>
                    )}
                  </>
                )}
                {open && decider && (
                  <ModalForm triggerLabel="Change priority" plusIcon={false} triggerClassName={smallGhostCls} title="Change the Priority" action={setPriority.bind(null, rec.id)} submitLabel="Save">
                    <Field label="Priority"><select name="priority" defaultValue={rec.priority} className={inputCls}>{PRIORITIES.map((x) => <option key={x} value={x}>{priorityWords(x)}</option>)}</select></Field>
                    <Field label="Why?"><textarea name="reason" required minLength={10} rows={3} className={inputCls} /></Field>
                  </ModalForm>
                )}
                {open && decider && !rec.requirementVersion && rec.path !== 'MONITORING' && (
                  <ModalForm triggerLabel="Link a task" plusIcon={false} triggerClassName={smallGhostCls} title="Link a Maintenance Task" description="The task says what the work involves and how it is checked." action={linkRequirement.bind(null, rec.id)} submitLabel="Link">
                    <Field label="Maintenance task" hint="Pick a suggested match or type its key"><input name="requirementKey" required list="matched-requirements" className={inputCls} /></Field>
                  </ModalForm>
                )}
                {rec.work.ok && rec.records.length === 0 && supervisor && <ActionForm action={issue.bind(null, rec.id)} submitLabel="Open a job without a work order" submitClassName={smallGhostCls} />}
              </div>
              <datalist id="matched-requirements">{(b?.engine?.matches ?? []).map((m) => <option key={m.requirementKey} value={m.requirementKey}>{m.title}</option>)}</datalist>
            </div>
          </div>
        </Card>

        <RecommendationWorkOrders recommendation={rec} session={session} />

        {!b ? <Card><Empty>No reasons were recorded for this suggestion.</Empty></Card> : (
          <>
            <div className="grid gap-6 xl:grid-cols-2">
              <Card title="Why This Is Suggested" icon={Lightbulb}>
                {instrumentation && <p className="mb-3 rounded-lg bg-info/5 p-3 text-sm">This is about a sensor or its connection. The equipment itself isn&apos;t known to be faulty; the work is on the sensor.</p>}
                {b.trigger.explanation && <p className="whitespace-pre-line text-sm">{b.trigger.explanation}</p>}
                <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
                  {b.trigger.ruleName && <><dt className="text-muted">Found by</dt><dd>{b.trigger.ruleName}</dd></>}
                  {b.trigger.category && <><dt className="text-muted">Type</dt><dd>{categoryWords(b.trigger.category)}</dd></>}
                  {b.trigger.parameterKeys && b.trigger.parameterKeys.length > 0 && <><dt className="text-muted">Readings</dt><dd>{b.trigger.parameterKeys.map((k) => paramWords(k)).join(', ')}</dd></>}
                  {(b.trigger.occurrence ?? 1) > 1 && <><dt className="text-muted">Happened</dt><dd>{b.trigger.occurrence} times</dd></>}
                  {b.condition?.component && <><dt className="text-muted">Part</dt><dd>{b.condition.component.label}</dd></>}
                  {(b.trigger.events ?? []).length > 0 && <><dt className="text-muted">Events</dt><dd>{b.trigger.events!.map((e) => nice(e.eventType)).join(', ')}</dd></>}
                </dl>
                <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Why “{outcomeWords(rec.outcome).toLowerCase()}”</p>
                <Bullets items={b.engine?.outcomeReasons ?? [rec.explanation]} />
                {b.condition?.recommendedAction && <p className="mt-3 rounded-lg bg-inset p-3 text-sm">{b.condition.recommendedAction}</p>}
                <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Why {priorityWords(rec.priority).toLowerCase()} priority{b.priority.priority !== rec.priority ? ` (first suggested ${priorityWords(b.priority.priority).toLowerCase()})` : ''}</p>
                <Bullets items={b.priority.reasons} />
                {b.engine?.timeframe.reason && <p className="mt-2 text-sm text-soft">{b.engine.timeframe.reason}</p>}
                {b.author && <p className="mt-3 text-xs text-muted">Written by {me(b.author.id)}.</p>}
              </Card>

              <Card title="What Might Be Causing It" icon={Search}>
                {!b.condition || b.condition.possibleCauses.length === 0 ? <Empty>{instrumentation ? 'Not relevant to a sensor problem.' : 'Nothing in the knowledge base matches this problem yet.'}</Empty> : (
                  <ul className="space-y-3 text-sm">
                    {b.condition.possibleCauses.map((c) => (
                      <li key={c.failureModeKey} className="rounded-lg border border-line p-3">
                        <p className="flex flex-wrap items-center gap-2 font-medium">{c.name}<Chip>{SUPPORT[c.support] ?? nice(c.support)}</Chip>{c.status !== 'APPROVED' && <span className="text-xs font-normal text-muted">not yet approved</span>}</p>
                        {c.description && <p className="mt-0.5 text-soft">{c.description}</p>}
                        {c.matchedSymptoms.length > 0 && <p className="mt-1 text-xs text-muted">Because: {c.matchedSymptoms.map((x) => x.name).join(', ')}</p>}
                        {c.correctiveActions.length > 0 && <p className="mt-1 text-xs text-muted">Usual fix: {c.correctiveActions.map((x) => x.description).join('; ')}</p>}
                      </li>
                    ))}
                  </ul>
                )}
                {b.condition && b.condition.contradicted.length > 0 && <p className="mt-2 text-xs text-muted">Less likely: {b.condition.contradicted.map((c) => c.name).join(', ')}</p>}
                <p className="mt-3 text-xs text-muted">These are possibilities, not a diagnosis. Someone confirms the cause on site.</p>
              </Card>
            </div>

            <Card title="What the Work Involves" icon={ClipboardList}>
              {!b.requirement && !rec.requirementVersion && !b.procedure ? <Empty>No maintenance task linked yet{open && decider ? ': use “Link a task” above' : ''}.</Empty> : (
                <div className="grid gap-6 lg:grid-cols-2">
                  <div>
                    <p className="font-medium">{b.requirement?.title ?? rec.requirementVersion?.requirement.title}</p>
                    {b.requirement?.objective && <p className="mt-1 text-sm text-soft">{b.requirement.objective}</p>}
                    {b.procedure && <p className="mt-2 text-sm"><span className="text-muted">Procedure: </span>{b.procedure.title}{b.procedure.status !== 'APPROVED' && <span className="text-xs text-muted"> (not approved yet)</span>}</p>}
                    {b.requirement?.verificationMethod && <p className="mt-1 text-sm"><span className="text-muted">Checked by: </span>{b.requirement.verificationMethod}</p>}
                    {safety && (
                      <div className="mt-3 rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm">
                        <p className="flex items-center gap-1.5 font-medium text-warn"><ShieldAlert aria-hidden className="h-4 w-4" />Safety</p>
                        <ul className="mt-1 space-y-0.5 text-soft">
                          <li>• {safety.isolationRequired ? 'Isolate the equipment first' : 'No isolation needed'}{safety.lockoutTagoutRequired ? ', with lock-out tag-out' : ''}</li>
                          {safety.permitsRequired.length > 0 && <li>• Permits: {safety.permitsRequired.join(', ')}</li>}
                          {b.procedure!.output.competency.length > 0 && <li>• Done by: {b.procedure!.output.competency.join(', ')}</li>}
                        </ul>
                      </div>
                    )}
                  </div>
                  {b.procedure && (
                    <div className="space-y-3 text-sm">
                      {b.procedure.output.measurements.length > 0 && <div><p className="text-xs font-medium uppercase tracking-wide text-muted">Measurements to take</p><ul className="mt-1 space-y-0.5 text-soft">{b.procedure.output.measurements.map((m) => <li key={m.measurementKey}>• {m.title} ({m.unit}, {m.phase.toLowerCase().replace('_', ' ')}){m.required ? '' : ', optional'}</li>)}</ul></div>}
                      {b.procedure.output.evidence.length > 0 && <div><p className="text-xs font-medium uppercase tracking-wide text-muted">Evidence to attach</p><ul className="mt-1 space-y-0.5 text-soft">{b.procedure.output.evidence.map((e) => <li key={`${e.stepKey}:${e.kind}`}>• {e.label}{e.minCount > 1 ? ` (${e.minCount})` : ''}</li>)}</ul></div>}
                      {b.procedure.output.acceptanceCriteria.length > 0 && <div><p className="text-xs font-medium uppercase tracking-wide text-muted">How we know it worked</p><ul className="mt-1 space-y-0.5 text-soft">{b.procedure.output.acceptanceCriteria.map((c) => <li key={c.criterionKey}>• {c.label}</li>)}</ul></div>}
                    </div>
                  )}
                </div>
              )}
            </Card>

            <Card title="Where This Comes From" icon={BookOpen}>
              {b.gaps.length > 0 ? <div className="mb-3 rounded-lg bg-warn/5 p-3 text-sm"><p className="font-medium text-warn">Not everything behind this is approved yet</p><Bullets items={b.gaps} /></div> : <p className="mb-3 text-sm text-ok">Everything behind this suggestion is approved.</p>}
              {b.sources.length > 0 && <><p className="text-xs font-medium uppercase tracking-wide text-muted">Documents</p><ul className="mt-1 space-y-0.5 text-sm">{b.sources.map((x) => <li key={x.referenceKey}>{x.title ?? x.referenceKey}{x.sections.length > 0 && <span className="text-xs text-muted"> · {x.sections.join(', ')}</span>}{x.status === 'NOT_IN_CATALOGUE' && <span className="text-xs text-warn"> · not in the document list</span>}</li>)}</ul></>}
              {b.knowledge.length > 0 && <><p className="mt-3 text-xs font-medium uppercase tracking-wide text-muted">Approved knowledge</p><ul className="mt-1 space-y-0.5 text-sm">{b.knowledge.map((k) => <li key={k.id}><Link href={`/knowledge/${k.id}`} className="text-brand hover:underline">{k.title}</Link></li>)}</ul></>}
              {b.knowledgeAnswer && <p className="mt-3 text-sm text-soft">Written with AI help, from the question: &ldquo;{b.knowledgeAnswer.question}&rdquo;</p>}
              <p className="mt-3 text-xs text-muted">{rec.basisIntact ? 'The reasons were saved when this was suggested and haven’t changed since.' : 'Warning: the saved reasons don’t match their fingerprint. They may have been changed.'}</p>
              <TechnicalDetails value={b} />
            </Card>
          </>
        )}

        <Card title="History" icon={History}>
          {!h.ok ? <ApiError result={h} what="history" /> : h.data.events.length === 0 ? <Empty>No history recorded.</Empty> : (
            <ol className="ml-1 border-l border-line">
              {h.data.events.map((e) => {
                const p = (e.payload ?? {}) as Record<string, unknown>;
                const note = [p.comment, p.reason].find((x) => typeof x === 'string') as string | undefined;
                return (
                  <TimelineItem key={e.seq} tone={e.toStatus === 'APPROVED' ? 'ok' : e.toStatus === 'REJECTED' ? 'bad' : 'muted'}>
                    <p className="text-sm font-medium">{EVENT[e.eventType] ?? cap(nice(e.eventType))}{e.toStatus && <span className="font-normal text-muted">: {recStatusWords(e.toStatus).toLowerCase()}</span>}</p>
                    <p className="text-xs text-muted">{me(e.actorId)} · <TimeAgo at={e.occurredAt} /></p>
                    {note && <p className="mt-0.5 text-sm text-soft">{note}</p>}
                  </TimelineItem>
                );
              })}
            </ol>
          )}
          {h.ok && !h.data.integrity.valid && <p className="mt-3 text-xs text-bad">Warning: the history may have been tampered with (entry {h.data.integrity.brokenAt}).</p>}
        </Card>
      </div>
    </>
  );
}
