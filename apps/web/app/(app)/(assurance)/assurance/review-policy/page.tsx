import { BellPlus, Bot, ClipboardCheck, SlidersHorizontal, Target, UserCheck, Users, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { Guarantees, Step, TechnicalDetails, TimelineItem } from '@/components/explainer';
import { ApiError, Badge, Card, Empty, fmtDate, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { saveReviewPolicyFromForm } from '@/app/(app)/(assurance)/assurance/actions';

export const metadata = { title: 'Review Policy' };

type Level = 'AUTO' | 'SUPERVISOR' | 'ENGINEER' | 'DUAL';
type Crit = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
type Result = 'SUCCESSFUL' | 'PARTIALLY_SUCCESSFUL' | 'UNSUCCESSFUL' | 'INCONCLUSIVE';
interface PolicyDoc {
  default?: Exclude<Level, 'AUTO'>;
  byCriticality?: Partial<Record<Crit, Exclude<Level, 'AUTO'>>>;
  byOutcome?: Partial<Record<Result, Exclude<Level, 'AUTO'>>>;
  autoFinalizeSuccessful?: boolean;
  followUpOnShortfall?: boolean;
}
interface PolicyVersion { id: string; version: number; document: PolicyDoc; changeNote: string; createdBy: string; createdAt: string }

const LEVELS: Record<Level, { label: string; who: string; icon: typeof Bot; cls: string }> = {
  AUTO: { label: 'Automatic', who: 'Finalized without a person', icon: Bot, cls: 'bg-raised text-muted' },
  SUPERVISOR: { label: 'Supervisor', who: 'A maintenance supervisor approves', icon: UserCheck, cls: 'bg-info/10 text-info' },
  ENGINEER: { label: 'Engineer', who: 'An HVAC engineer approves', icon: Wrench, cls: 'bg-warn/15 text-warn' },
  DUAL: { label: 'Two people', who: 'An HVAC engineer and a second person approve', icon: Users, cls: 'bg-bad/15 text-bad' },
};
const CRITS: { key: Crit | null; label: string }[] = [
  { key: 'LOW', label: 'Low' }, { key: 'MEDIUM', label: 'Medium' }, { key: 'HIGH', label: 'High' }, { key: 'CRITICAL', label: 'Critical' }, { key: null, label: 'Not assessed' },
];
const RESULTS: { key: Result; label: string; hint: string }[] = [
  { key: 'SUCCESSFUL', label: 'Successful', hint: 'met every must-pass check' },
  { key: 'PARTIALLY_SUCCESSFUL', label: 'Partly successful', hint: 'some checks missed' },
  { key: 'UNSUCCESSFUL', label: 'Unsuccessful', hint: 'must-pass checks failed' },
  { key: 'INCONCLUSIVE', label: 'Inconclusive', hint: 'not enough data to judge' },
];
const RANK: Record<Level, number> = { AUTO: 0, SUPERVISOR: 1, ENGINEER: 2, DUAL: 3 };

/** Client copy of reviewRequirement in @tscrm/assurance-core (assurance-review.ts), for the table only: the service decides. */
function requirement(p: PolicyDoc | null, crit: Crit | null, result: Result): Level {
  let r: Level = p?.default ?? 'SUPERVISOR';
  const up = (c: Level | undefined) => { if (c && RANK[c] > RANK[r]) r = c; };
  if (crit) up(p?.byCriticality?.[crit]);
  up(p?.byOutcome?.[result]);
  if (result !== 'SUCCESSFUL') up('ENGINEER');
  if (r === 'SUPERVISOR' && result === 'SUCCESSFUL' && p?.autoFinalizeSuccessful === true && crit !== 'HIGH' && crit !== 'CRITICAL') r = 'AUTO';
  return r;
}

function LevelPill({ l }: { l: Level }) {
  const { label, icon: Icon, cls } = LEVELS[l];
  return <span className={`inline-flex min-w-[7rem] items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ${cls}`}><Icon aria-hidden className="h-3.5 w-3.5" />{label}</span>;
}

/** Who approves, for every kind of equipment and result, under a policy. */
function WhoApprovesTable({ doc }: { doc: PolicyDoc | null }) {
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm">
        <thead>
          <tr className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            <th className="px-5 py-2 text-left font-semibold">Equipment criticality ↓ / Result →</th>
            {RESULTS.map((r) => <th key={r.key} className="px-2 py-2 text-center font-semibold">{r.label}<span className="block text-[10px] font-normal normal-case tracking-normal text-subtle">{r.hint}</span></th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {CRITS.map((c) => (
            <tr key={c.label}>
              <th className="whitespace-nowrap px-5 py-2.5 text-left font-medium">{c.label}</th>
              {RESULTS.map((r) => <td key={r.key} className="px-2 py-2.5 text-center"><LevelPill l={requirement(doc, c.key, r.key)} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Rule({ on, icon: Icon, children }: { on: boolean; icon: typeof Bot; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-ok/15 text-ok' : 'bg-raised text-muted'}`}><Icon aria-hidden className="h-3.5 w-3.5" /></span>
      <span className={`text-sm ${on ? 'text-ink' : 'text-muted'}`}>{children}{!on && <span className="ml-1 text-xs">(off)</span>}</span>
    </li>
  );
}

function RulesSummary({ doc }: { doc: PolicyDoc | null }) {
  return (
    <ul className="space-y-3">
      <Rule on icon={UserCheck}>Unless a rule below asks for more, <b>{LEVELS[doc?.default ?? 'SUPERVISOR'].who.toLowerCase()}</b>.</Rule>
      <Rule on={doc?.autoFinalizeSuccessful === true} icon={Bot}>Successful results on low- or medium-criticality equipment finalize automatically.</Rule>
      <Rule on={doc?.followUpOnShortfall !== false} icon={BellPlus}>A partly successful or unsuccessful final result raises a follow-up recommendation.</Rule>
    </ul>
  );
}

/** What a version changes compared with the one before it, in words. */
function changeSummary(doc: PolicyDoc, prev: PolicyDoc | null): string {
  if (!prev) return 'First policy';
  const out: string[] = [];
  if ((doc.default ?? 'SUPERVISOR') !== (prev.default ?? 'SUPERVISOR')) out.push(`usual approver now ${LEVELS[doc.default ?? 'SUPERVISOR'].label}`);
  const cells = CRITS.flatMap((c) => RESULTS.map((r) => [c.key, r.key] as const));
  const changed = cells.filter(([c, r]) => requirement(doc, c, r) !== requirement(prev, c, r)).length;
  if (changed) out.push(`${changed} combination${changed === 1 ? '' : 's'} changed`);
  if (!!doc.autoFinalizeSuccessful !== !!prev.autoFinalizeSuccessful) out.push(`automatic finalization turned ${doc.autoFinalizeSuccessful ? 'on' : 'off'}`);
  if ((doc.followUpOnShortfall !== false) !== (prev.followUpOnShortfall !== false)) out.push(`follow-ups turned ${doc.followUpOnShortfall !== false ? 'on' : 'off'}`);
  return out.length ? out.join(' · ') : 'No change to the rules';
}

function LevelSelect({ name, value, none, min }: { name: string; value?: string; none?: string; min?: Level }) {
  return (
    <select name={name} defaultValue={value ?? ''} className={`${inputCls} mt-1.5`}>
      {none && <option value="">{none}</option>}
      {(['SUPERVISOR', 'ENGINEER', 'DUAL'] as const).filter((l) => !min || RANK[l] >= RANK[min]).map((l) => <option key={l} value={l}>{LEVELS[l].label}: {LEVELS[l].who.toLowerCase()}</option>)}
    </select>
  );
}

export default async function ReviewPolicyPage() {
  const session = await requireSession();
  const r = await api<PolicyVersion[]>('/api/assurance/v1/outcome-assurance/review-policy');
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  const who = (id: string) => (id === session.userId ? 'you' : `user ${id.slice(0, 8)}`);
  return (
    <>
      <PageHeader
        hideTitle
        title="Review Policy"
        subtitle="Decide who signs off the result of maintenance before its assurance record is final. Routine good results can need less; poor results or important equipment can need more. This is your organisation's choice: it never changes how a result is measured."
      />
      {!r.ok ? <ApiError result={r} what="review policy" /> : (() => {
        const active = r.data[0] ?? null;
        const doc = active?.document ?? null;
        const ordered = [...r.data].sort((a, b) => b.version - a.version);
        return (
          <div className="space-y-6">
            <Card title="How It Works" icon={Target}>
              <ol className="grid gap-5 lg:grid-cols-3">
                <Step n={1} title="The system judges the result">
                  After the visit, readings are compared with the acceptance criteria: successful, partly successful, unsuccessful or inconclusive.
                </Step>
                <Step n={2} title="Your rules pick who signs off">
                  A usual approver for everything, plus extra rules for important equipment or for particular results.
                </Step>
                <Step n={3} title="The strictest rule wins">
                  When several rules apply, the one asking for the most review is used. The record is final once that review is done.
                </Step>
              </ol>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {(Object.keys(LEVELS) as Level[]).map((l) => (
                  <div key={l} className="rounded-xl border border-line p-3">
                    <LevelPill l={l} />
                    <p className="mt-2 text-sm text-soft">{LEVELS[l].who}.</p>
                  </div>
                ))}
              </div>
              <Guarantees items={[
                'Any result other than successful is always reviewed by an HVAC engineer.',
                'Results on high- or critical-criticality equipment are never finalized automatically.',
                'People who did the work never count as its approvers.',
                'Changing a result by hand needs a second person to approve.',
              ]} />
            </Card>

            <Card title={active ? `In Force Now: Version ${active.version}` : 'In Force Now: Standard Rules'} icon={ClipboardCheck} action={active ? <span className="text-xs text-muted">saved {fmtDate(active.createdAt)}</span> : undefined}>
              {!active && <p className="mb-4 text-sm text-soft">No policy has been saved, so the standard rules apply: a supervisor signs off successful results and an HVAC engineer reviews everything else.</p>}
              <p className="mb-3 text-sm text-soft">Who signs off, for each kind of equipment and result:</p>
              <WhoApprovesTable doc={doc} />
              <p className="mt-2 text-xs text-muted">Criticality is the highest of the equipment&apos;s own and the areas it serves.</p>
              <div className="mt-5 border-t border-line pt-4"><RulesSummary doc={doc} /></div>
            </Card>

            {canEdit ? (
              <Card title="Change the Policy" icon={SlidersHorizontal}>
                <ActionForm action={saveReviewPolicyFromForm} submitLabel="Save new version" className="space-y-6">
                  <label className="block max-w-xl text-sm">
                    <span className="font-medium">Usual approver</span>
                    <LevelSelect name="default" value={doc?.default ?? 'SUPERVISOR'} />
                    <span className="mt-1 block text-xs text-muted">Used whenever no rule below asks for more.</span>
                  </label>
                  <fieldset>
                    <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">More review for important equipment</legend>
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                      {CRITS.filter((c) => c.key).map((c) => (
                        <label key={c.key} className="block text-sm">
                          <span className="font-medium">{c.label} criticality</span>
                          <LevelSelect name={`crit.${c.key}`} value={doc?.byCriticality?.[c.key!]} none="No extra rule" />
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset>
                    <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">More review for particular results</legend>
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                      {RESULTS.map((res) => (
                        <label key={res.key} className="block text-sm">
                          <span className="font-medium">{res.label}</span>
                          <LevelSelect name={`outcome.${res.key}`} value={doc?.byOutcome?.[res.key]} none={res.key === 'SUCCESSFUL' ? 'No extra rule' : 'Engineer (always the minimum)'} min={res.key === 'SUCCESSFUL' ? undefined : 'DUAL'} />
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset className="space-y-3">
                    <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Extra rules</legend>
                    <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="autoFinalizeSuccessful" defaultChecked={doc?.autoFinalizeSuccessful === true} className="mt-1" /><span><b>Finalize routine successes automatically</b><span className="block text-xs text-muted">Only successful results on low- or medium-criticality equipment, and only where the supervisor would otherwise sign off.</span></span></label>
                    <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="followUpOnShortfall" defaultChecked={doc?.followUpOnShortfall !== false} className="mt-1" /><span><b>Raise a follow-up when work falls short</b><span className="block text-xs text-muted">A partly successful or unsuccessful final result creates a recommendation so the problem is not forgotten.</span></span></label>
                  </fieldset>
                  <label className="block text-sm">
                    <span className="font-medium">Why this change?</span>
                    <input name="changeNote" required minLength={10} placeholder="For example: critical plant needs two signatures" className={`${inputCls} mt-1.5`} />
                    <span className="mt-1 block text-xs text-muted">At least 10 characters. The new version applies straight away to results reviewed from now on; records already final are not changed.</span>
                  </label>
                </ActionForm>
              </Card>
            ) : <Card title="Changes"><Empty>A facility manager or maintenance supervisor sets the review policy.</Empty></Card>}

            <Card title="History">
              {ordered.length === 0 ? <Empty>No versions yet: the standard rules have always applied.</Empty> : (
                <ol className="relative ml-2 border-l border-line">
                  {ordered.map((v, i) => (
                    <TimelineItem key={v.id} tone={v.id === active?.id ? 'ok' : 'muted'}>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">Version {v.version}</span>
                        {v.id === active?.id && <Badge status="APPROVED" label="in force" />}
                        <span className="text-xs text-muted">{changeSummary(v.document, ordered[i + 1]?.document ?? null)}</span>
                      </div>
                      <p className="mt-0.5 text-sm text-soft">{v.changeNote}</p>
                      <p className="mt-0.5 text-xs text-muted">Saved {fmtDate(v.createdAt)} by {who(v.createdBy)}</p>
                      <TechnicalDetails value={v.document} />
                    </TimelineItem>
                  ))}
                </ol>
              )}
            </Card>
          </div>
        );
      })()}
    </>
  );
}
