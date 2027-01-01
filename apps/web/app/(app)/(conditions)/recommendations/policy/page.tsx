import { CalendarClock, CheckCircle2, CircleSlash, Gauge, History, ListChecks, Settings2 } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { TimeAgo } from '@/components/condition-ui';
import { TechnicalDetails } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Empty, Field, ghostButtonCls, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { outcomeWords, priorityWords } from '@/lib/condition-words';
import { hasRole, requireSession } from '@/lib/session';
import type { RecommendationPolicyVersion } from '@/lib/types';
import { saveRecommendationPolicy, saveRecommendationPolicyFromForm } from '../actions';

export const metadata = { title: 'How Suggestions Are Made' };

interface Doc {
  outcomeBySeverity?: Record<string, string>; lowConfidenceOutcome?: string; escalateCriticalOnCriticalEquipment?: boolean; inspectRecurringConditions?: boolean;
  instrumentation?: string; priority?: { raiseOnDeterioration?: boolean; raiseOnRecurrence?: boolean; redundancyLowersPriority?: boolean };
  timeframes?: Record<string, number>; autoApprove?: string[];
}
const OUTCOMES = ['CONTINUE_MONITORING', 'MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW'];
const PRIORITIES = ['EMERGENCY', 'HIGH', 'MEDIUM', 'LOW', 'ROUTINE'];
const SEV: [string, string][] = [['INFO', 'A minor issue'], ['WARNING', 'A warning'], ['CRITICAL', 'An urgent problem']];
const DEFAULT_OUTCOME: Record<string, string> = { INFO: 'CONTINUE_MONITORING', WARNING: 'PLANNED_MAINTENANCE', CRITICAL: 'URGENT_MAINTENANCE' };
const LOW_CONF: Record<string, string> = { MANUAL_INSPECTION: 'Inspect it first', ENGINEERING_REVIEW: 'Ask an engineer to review', NONE: 'Go ahead as usual' };
const hours = (s: number) => (s < 86400 ? `${+(s / 3600).toFixed(1)} hours` : `${+(s / 86400).toFixed(1)} days`);

/** The policy with the documented defaults filled in. */
function effective(d: Doc) {
  return {
    outcome: (s: string) => d.outcomeBySeverity?.[s] ?? DEFAULT_OUTCOME[s]!,
    lowConfidence: d.lowConfidenceOutcome ?? 'MANUAL_INSPECTION',
    escalate: d.escalateCriticalOnCriticalEquipment ?? true,
    inspectRecurring: d.inspectRecurringConditions ?? true,
    instrumentation: (d.instrumentation ?? 'PROPOSE') === 'PROPOSE',
    raiseOnDeterioration: d.priority?.raiseOnDeterioration ?? true,
    raiseOnRecurrence: d.priority?.raiseOnRecurrence ?? true,
    redundancyLowers: d.priority?.redundancyLowersPriority ?? false,
    timeframes: d.timeframes ?? {},
    autoEscalation: (d.autoApprove ?? []).includes('CRITICAL_ESCALATION'),
  };
}

function Rule({ on, children }: { on: boolean; children: ReactNode }) {
  return <li className="flex gap-2 text-sm">{on ? <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <CircleSlash aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />}<span className={on ? '' : 'text-muted'}>{children}</span></li>;
}
const Check = ({ name, on, children }: { name: string; on: boolean; children: ReactNode }) => <label className="flex items-start gap-2 text-sm"><input type="checkbox" name={name} defaultChecked={on} className="mt-0.5" /><span>{children}</span></label>;

export default async function RecommendationPolicyPage() {
  const session = await requireSession();
  const r = await api<{ active: RecommendationPolicyVersion | null; versions: RecommendationPolicyVersion[] }>('/api/assurance/v1/recommendation-policy');
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  const active = r.ok ? r.data.active : null;
  const e = effective((active?.document ?? {}) as Doc);

  return (
    <>
      <PageHeader
        title="How Suggestions Are Made"
        subtitle="How a problem turns into suggested work, how urgent it is, and when it is due. These are your organisation's choices. Limits and engineering values are never set here."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/recommendations" className={ghostButtonCls}>Suggested Work</Link>
            {canEdit && r.ok && (
              <>
                <ModalForm wide triggerLabel="Change" plusIcon={false} title="Change How Suggestions Are Made" description="Applies to suggestions made from now on." action={saveRecommendationPolicyFromForm} submitLabel="Save">
                  <fieldset className="rounded-xl border border-line p-4">
                    <legend className="px-1 text-sm font-semibold">What to suggest</legend>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {SEV.map(([s, label]) => <Field key={s} label={`For ${label.toLowerCase()}`}><select name={`outcome.${s}`} defaultValue={e.outcome(s)} className={inputCls}>{OUTCOMES.map((o) => <option key={o} value={o}>{outcomeWords(o)}</option>)}</select></Field>)}
                    </div>
                    <div className="mt-3"><Field label="When the evidence is weak"><select name="lowConfidenceOutcome" defaultValue={e.lowConfidence} className={inputCls}>{Object.entries(LOW_CONF).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
                    <div className="mt-3 space-y-2">
                      <Check name="escalateCriticalOnCriticalEquipment" on={e.escalate}>Escalate at once when an urgent problem hits critical equipment or a critical area</Check>
                      <Check name="inspectRecurringConditions" on={e.inspectRecurring}>Inspect a minor problem that keeps coming back, rather than just watching it</Check>
                      <Check name="instrumentation" on={e.instrumentation}>Suggest a sensor check when a sensor or its connection fails</Check>
                    </div>
                  </fieldset>
                  <fieldset className="rounded-xl border border-line p-4">
                    <legend className="px-1 text-sm font-semibold">Urgency</legend>
                    <div className="space-y-2">
                      <Check name="raiseOnDeterioration" on={e.raiseOnDeterioration}>Raise the priority one step when the problem is getting worse</Check>
                      <Check name="raiseOnRecurrence" on={e.raiseOnRecurrence}>Raise the priority one step when the problem has happened before</Check>
                      <Check name="redundancyLowersPriority" on={e.redundancyLowers}>Lower the priority one step when a working backup is available</Check>
                    </div>
                  </fieldset>
                  <fieldset className="rounded-xl border border-line p-4">
                    <legend className="px-1 text-sm font-semibold">Due dates</legend>
                    <p className="mb-2 text-xs text-muted">How many hours to get it done, by priority. Leave empty for no due date. A more urgent priority can&apos;t have longer.</p>
                    <div className="grid gap-3 sm:grid-cols-5">
                      {PRIORITIES.map((p) => <Field key={p} label={priorityWords(p)}><input name={`due.${p}`} type="number" min={0.02} step="any" defaultValue={e.timeframes[p] ? String(+(e.timeframes[p]! / 3600).toFixed(2)) : ''} className={inputCls} /></Field>)}
                    </div>
                  </fieldset>
                  <fieldset className="rounded-xl border border-line p-4">
                    <legend className="px-1 text-sm font-semibold">Automatic approval</legend>
                    <Check name="autoApproveEscalation" on={e.autoEscalation}>Approve “escalate now” suggestions automatically, but only when everything behind them is approved. Everything else always waits for a person.</Check>
                  </fieldset>
                  <Field label="Why the change?"><input name="changeNote" required minLength={10} className={inputCls} /></Field>
                </ModalForm>
                <ModalForm wide triggerLabel="Edit as Text" plusIcon={false} triggerClassName={ghostButtonCls} title="Edit as Text (Advanced)" description="The same settings as a JSON document. Times are in seconds." action={saveRecommendationPolicy} submitLabel="Save">
                  <textarea name="document" rows={14} defaultValue={JSON.stringify(active?.document ?? {}, null, 2)} className={`${inputCls} w-full font-mono text-xs`} />
                  <Field label="Why the change?"><input name="changeNote" required minLength={10} className={inputCls} /></Field>
                </ModalForm>
              </>
            )}
          </div>
        }
      />
      {!r.ok ? <ApiError result={r} what="settings" /> : (
        <div className="space-y-6">
          {!active && <p className="rounded-xl border border-line bg-inset p-3 text-sm text-soft">Nothing has been changed yet, so the standard settings below apply.</p>}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="What Gets Suggested" icon={ListChecks}>
              <ul className="space-y-2 text-sm">
                {SEV.map(([s, label]) => <li key={s} className="flex items-center justify-between gap-3 rounded-lg bg-inset px-3 py-2"><span>{label}</span><b>{outcomeWords(e.outcome(s))}</b></li>)}
                <li className="flex items-center justify-between gap-3 rounded-lg bg-inset px-3 py-2"><span>Weak evidence</span><b>{LOW_CONF[e.lowConfidence] ?? e.lowConfidence}</b></li>
              </ul>
              <ul className="mt-4 space-y-1.5">
                <Rule on={e.escalate}>Urgent problems on critical equipment or areas are escalated at once</Rule>
                <Rule on={e.inspectRecurring}>Minor problems that keep coming back are inspected</Rule>
                <Rule on={e.instrumentation}>Sensor problems get a sensor check, never equipment maintenance</Rule>
              </ul>
              <p className="mt-3 text-xs text-muted">Time-based checks always plan maintenance, and checks after equipment events always ask for an inspection.</p>
            </Card>
            <Card title="How Urgent" icon={Gauge}>
              <ul className="space-y-1.5">
                <Rule on={e.raiseOnDeterioration}>One step more urgent when it is getting worse</Rule>
                <Rule on={e.raiseOnRecurrence}>One step more urgent when it has happened before</Rule>
                <Rule on={e.redundancyLowers}>One step less urgent when a working backup is available</Rule>
              </ul>
              <p className="mt-3 text-xs text-muted">Raising never goes above High on its own.</p>
            </Card>
            <Card title="Due Dates" icon={CalendarClock}>
              {Object.keys(e.timeframes).length === 0 ? <p className="text-sm text-soft">No due dates are set, so suggestions have no deadline.</p> : (
                <ul className="space-y-1.5 text-sm">{PRIORITIES.filter((p) => e.timeframes[p]).map((p) => <li key={p} className="flex justify-between"><span>{priorityWords(p)}</span><b>within {hours(e.timeframes[p]!)}</b></li>)}</ul>
              )}
            </Card>
            <Card title="Approval" icon={Settings2}>
              <ul className="space-y-1.5">
                <Rule on>Every suggestion waits for a person to approve it{e.autoEscalation ? ', except the one below' : ''}</Rule>
                <Rule on={e.autoEscalation}>“Escalate now” is approved automatically when everything behind it is approved</Rule>
              </ul>
            </Card>
          </div>

          <Card title="Changes" icon={History}>
            {r.data.versions.length === 0 ? <Empty>No changes yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.versions.map((v) => (
                  <li key={v.id} className="py-3">
                    <p className="font-medium">Version {v.version}{active?.id === v.id && <span className="ml-2 text-xs font-normal text-ok">in use</span>}</p>
                    <p className="text-xs text-muted">{v.createdBy === session.userId ? 'You' : 'A colleague'} · <TimeAgo at={v.createdAt} /></p>
                    <p className="mt-0.5 text-soft">{v.changeNote}</p>
                    <TechnicalDetails value={v.document} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {!canEdit && <p className="text-sm text-muted">A facility manager or maintenance supervisor can change these.</p>}
        </div>
      )}
    </>
  );
}
