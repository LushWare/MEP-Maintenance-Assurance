import { CircleCheck, CircleHelp, CircleX, Eye, FileClock, RotateCcw, Target } from 'lucide-react';
import Link from 'next/link';
import { TimeAgo } from '@/components/condition-ui';
import { Guarantees, Step, TechnicalDetails } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Empty, Field, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { orgScope } from '@/lib/org';
import { categoryWords } from '@/lib/condition-words';
import { hasRole, requireSession } from '@/lib/session';
import type { PostMaintenancePolicyVersion, PostMaintenanceSession } from '@/lib/types';
import { decidePostMaintenancePolicy, proposePostMaintenancePolicy } from '../actions';

export const metadata = { title: 'After Maintenance' };

const mins = (s: number | undefined) => (s === undefined ? '' : String(s / 60));
const span = (s: number | null | undefined) => (!s ? 'no time' : s < 3600 ? `${Math.round(s / 60)} minutes` : s < 86400 * 2 ? `${+(s / 3600).toFixed(1)} hours` : `${+(s / 86400).toFixed(1)} days`);
const RESULT: Record<string, { label: string; text: string; tone: string; icon: typeof CircleCheck }> = {
  APPARENTLY_RECOVERED: { label: 'Looks fixed', text: 'The problem didn’t show up again while it was watched, with enough readings to tell.', tone: 'text-ok', icon: CircleCheck },
  PERSISTS: { label: 'Still there', text: 'The problem was still showing after the work.', tone: 'text-bad', icon: CircleX },
  RECURRING: { label: 'Came back', text: 'The problem showed up again while it was watched.', tone: 'text-bad', icon: CircleX },
  INSUFFICIENT_DATA: { label: 'Not enough readings', text: 'There weren’t enough usable readings to tell.', tone: 'text-warn', icon: CircleHelp },
  NOT_OBSERVABLE: { label: 'Can’t be watched', text: 'This kind of problem (a due date or an event) isn’t visible in readings; the inspection decides.', tone: 'text-muted', icon: CircleHelp },
};
const STATUS: Record<string, string> = { AWAITING_POLICY: 'Waiting for rules to be approved', OBSERVING: 'Watching now', CONCLUDED: 'Finished' };
const VSTATUS: Record<string, string> = { PROPOSED: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Turned down' };

export default async function PostMaintenancePage() {
  const session = await requireSession();
  const [pol, sessions] = await Promise.all([
    api<{ active: PostMaintenancePolicyVersion | null; versions: PostMaintenancePolicyVersion[] }>('/api/monitoring/v1/post-maintenance/policy'),
    api<PostMaintenanceSession[]>('/api/monitoring/v1/post-maintenance/sessions'),
  ]);
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const active = pol.ok ? pol.data.active : null;
  const d = active?.document;
  const me = (u: string | null) => (!u ? 'someone' : u === session.userId ? 'you' : 'a colleague');
  const scope = await orgScope();
  const list = sessions.ok ? sessions.data.filter((x) => scope.assetIds.has(x.assetId)) : [];

  return (
    <>
      <PageHeader
        hideTitle
        title="After Maintenance"
        subtitle="Once work is finished, the original problem is watched for a while to see whether it has really gone. This tells you about the problem, not a verdict on the people who did the work."
        action={engineer && pol.ok ? (
          <ModalForm wide triggerLabel="Propose New Rules" title="Propose New Watching Rules" description="Every value is your engineers’ decision; nothing is filled in for you. Another HVAC engineer approves it. It applies to work finished from then on, and to any waiting." action={proposePostMaintenancePolicy} submitLabel="Send for approval">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Watch for how long after the work? (minutes)"><input name="observationWindowMinutes" type="number" min={1} step="any" required defaultValue={mins(d?.observationWindowSeconds)} className={inputCls} /></Field>
              <Field label="Count it as “came back” if seen again within (minutes)" hint="0 to record every return, with no time limit"><input name="recurrenceWindowMinutes" type="number" min={0} step="any" required defaultValue={mins(d?.recurrenceWindowSeconds)} className={inputCls} /></Field>
              <Field label="At least how many usable checks?"><input name="minEvaluations" type="number" min={1} step={1} required defaultValue={d?.minEvaluations ?? ''} className={inputCls} /></Field>
              <Field label="At least what share of checks usable? (%)"><input name="minEvaluablePercent" type="number" min={0} max={100} step="any" required defaultValue={d ? d.minEvaluableShare * 100 : ''} className={inputCls} /></Field>
            </div>
            <Field label="Why these values?" hint="The engineering reasoning"><textarea name="changeNote" rows={3} required minLength={10} className={inputCls} /></Field>
            <details>
              <summary className="cursor-pointer text-xs text-brand">Different values for some kinds of equipment (advanced)</summary>
              <div className="mt-2"><Field label="Per equipment type, as text" hint='e.g. {"AHU": {"observationWindowSeconds": 7200}}, with your own values'><textarea name="byEquipmentType" rows={4} defaultValue={d?.byEquipmentType ? JSON.stringify(d.byEquipmentType, null, 2) : ''} className={`${inputCls} font-mono text-xs`} /></Field></div>
            </details>
          </ModalForm>
        ) : undefined}
      />
      {!pol.ok ? <ApiError result={pol} what="rules" /> : (
        <div className="space-y-6">
          <Card title="How It Works" icon={Target}>
            <ol className="grid gap-5 lg:grid-cols-3">
              <Step n={1} title="Work is finished">When a work order is completed or an inspection is handed in, watching starts.</Step>
              <Step n={2} title="The problem is watched">For a set time, the same check that found the problem keeps running on new readings.</Step>
              <Step n={3} title="A result is noted">Looks fixed, still there, came back, or not enough readings to tell.</Step>
            </ol>
            <Guarantees items={[
              'No watching time is assumed: your engineers set it.',
              'Missing readings never count as “fixed”.',
              'The result describes the problem; it never grades the people who did the work.',
              'Nobody approves rules they proposed themselves.',
            ]} />
          </Card>

          <Card title="Rules in Use" icon={Eye}>
            {!d ? <p className="text-sm text-soft">No rules are approved yet, so finished work waits here without being watched. How long a problem needs to show it has gone is an engineering decision for each organisation.</p> : (
              <>
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <li className="rounded-xl border border-line p-3"><p className="text-xs text-muted">Watch for</p><p className="mt-1 text-lg font-semibold">{span(d.observationWindowSeconds)}</p><p className="text-xs text-muted">after the work</p></li>
                  <li className="rounded-xl border border-line p-3"><p className="text-xs text-muted">Usable checks needed</p><p className="mt-1 text-lg font-semibold">{d.minEvaluations}</p><p className="text-xs text-muted">at least</p></li>
                  <li className="rounded-xl border border-line p-3"><p className="text-xs text-muted">Share usable</p><p className="mt-1 text-lg font-semibold">{Math.round(d.minEvaluableShare * 100)}%</p><p className="text-xs text-muted">at least</p></li>
                  <li className="rounded-xl border border-line p-3"><p className="text-xs text-muted">“Came back” if within</p><p className="mt-1 text-lg font-semibold">{d.recurrenceWindowSeconds ? span(d.recurrenceWindowSeconds) : 'any time'}</p></li>
                </ul>
                {d.byEquipmentType && <p className="mt-3 text-xs text-muted">Some kinds of equipment have their own values: {Object.keys(d.byEquipmentType).join(', ')}.</p>}
                <p className="mt-3 text-xs text-muted">Version {active!.version}, approved <TimeAgo at={active!.decidedAt} /> by {me(active!.decidedBy)}. Reason: {active!.changeNote}</p>
              </>
            )}
          </Card>

          <Card title="Being Watched and Results" icon={RotateCcw}>
            {!sessions.ok ? <ApiError result={sessions} what="results" /> : list.length === 0 ? <Empty>No work has been finished on a problem yet.</Empty> : (
              <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {list.map((s) => {
                  const res = s.outcome ? RESULT[s.outcome] : undefined;
                  const Icon = res?.icon ?? FileClock;
                  return (
                    <li key={s.id} className="rounded-xl border border-line p-4">
                      <div className="flex items-start gap-3">
                        <Icon aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 ${res?.tone ?? 'text-brand'}`} />
                        <div className="min-w-0">
                          <p className={`font-medium ${res?.tone ?? ''}`}>{res?.label ?? STATUS[s.status] ?? s.status}</p>
                          <Link className="text-sm text-brand hover:underline" href={`/condition/anomalies/${s.anomalyId}`}>{s.anomaly ? categoryWords(s.anomaly.category) : 'The problem'}</Link>
                          <p className="text-xs text-muted">Work finished <TimeAgo at={s.maintenanceCompletedAt} />{s.fsmJobNumber && ` · work order ${s.fsmJobNumber}`}</p>
                        </div>
                      </div>
                      {res && <p className="mt-2 text-sm text-soft">{res.text}</p>}
                      {s.status === 'OBSERVING' && s.windowEndsAt && <p className="mt-2 text-sm text-soft">Watching until <TimeAgo at={s.windowEndsAt} /></p>}
                      {s.counts && <p className="mt-2 text-xs text-muted">{s.counts.evaluable} usable check{s.counts.evaluable === 1 ? '' : 's'} of {s.counts.total}{s.counts.triggered ? `, problem seen ${s.counts.triggered} time${s.counts.triggered === 1 ? '' : 's'}` : ''}</p>}
                      {s.verificationStatus && <p className="text-xs text-muted">Supervisor check: {s.verificationStatus.replaceAll('_', ' ').toLowerCase()}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title="Rule Changes" icon={FileClock}>
            {pol.data.versions.length === 0 ? <Empty>No changes proposed yet.{engineer ? ' Use “Propose New Rules” above.' : ' HVAC engineers propose and approve the rules.'}</Empty> : (
              <ul className="divide-y divide-line">
                {pol.data.versions.map((v) => (
                  <li key={v.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">Version {v.version}: watch for {span(v.document.observationWindowSeconds)}, at least {v.document.minEvaluations} usable checks ({Math.round(v.document.minEvaluableShare * 100)}%)</p>
                      <Badge status={v.status} label={VSTATUS[v.status] ?? v.status} />
                    </div>
                    <p className="text-xs text-muted">Proposed by {me(v.proposedBy)} <TimeAgo at={v.proposedAt} />: {v.changeNote}</p>
                    {v.decisionComment && <p className="text-xs text-soft">Decision: {v.decisionComment}</p>}
                    {v.status === 'PROPOSED' && engineer && v.proposedBy !== session.userId && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <ModalForm triggerLabel="Approve" plusIcon={false} triggerClassName={smallButtonCls} title={`Approve Version ${v.version}`} action={decidePostMaintenancePolicy.bind(null, v.id)} submitLabel="Approve">
                          <input type="hidden" name="decision" value="APPROVED" />
                          <Field label="Note" hint="Optional"><input name="comment" className={inputCls} /></Field>
                        </ModalForm>
                        <ModalForm triggerLabel="Turn down" plusIcon={false} triggerClassName={smallGhostCls} title={`Turn Down Version ${v.version}`} action={decidePostMaintenancePolicy.bind(null, v.id)} submitLabel="Turn down">
                          <input type="hidden" name="decision" value="REJECTED" />
                          <Field label="Why?"><textarea name="comment" required rows={3} className={inputCls} /></Field>
                        </ModalForm>
                      </div>
                    )}
                    {v.status === 'PROPOSED' && engineer && v.proposedBy === session.userId && <p className="mt-1 text-xs text-muted">Another HVAC engineer approves it.</p>}
                    <TechnicalDetails value={v.document} />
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
