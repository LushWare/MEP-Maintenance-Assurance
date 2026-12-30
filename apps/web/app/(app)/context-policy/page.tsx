import { ArrowDown, ArrowUp, CircleCheck, CircleSlash, Clock, Gauge, ShieldCheck, SlidersHorizontal, Target } from 'lucide-react';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { Guarantees, Step, TechnicalDetails, TimelineItem } from '@/components/explainer';
import { ApiError, Badge, buttonCls, Card, dangerButtonCls, Empty, fmtDate, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { decideContextPolicy, proposeContextPolicyFromForm } from '@/app/(app)/(assurance)/assurance/actions';

export const metadata = { title: 'Context Priority' };

interface PolicyDoc {
  matrix?: Partial<Record<Severity, Partial<Record<Impact, string>>>>;
  raiseWhenNoBackup?: boolean;
  lowerWhenInactive?: boolean;
  complianceMinimum?: string;
  unknownScheduleIsOperational?: boolean;
}
interface Policy { id: string; version: number; document: PolicyDoc; changeNote: string; status: string; proposedBy: string; proposedAt: string; decidedBy: string | null; decidedAt: string | null; decisionComment: string | null }

type Severity = 'INFO' | 'WARNING' | 'CRITICAL';
type Impact = 'NONE' | 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE';

const SEVERITIES: { key: Severity; label: string; start: string }[] = [
  { key: 'INFO', label: 'Info', start: 'LOW' },
  { key: 'WARNING', label: 'Warning', start: 'MEDIUM' },
  { key: 'CRITICAL', label: 'Critical', start: 'HIGH' },
];
/** Impact comes from the assessed criticality of the areas the equipment serves. */
const IMPACTS: { key: Impact; label: string; hint: string }[] = [
  { key: 'NONE', label: 'No area', hint: 'serves no recorded area' },
  { key: 'LOW', label: 'Low', hint: 'low-criticality area' },
  { key: 'MODERATE', label: 'Moderate', hint: 'medium-criticality area' },
  { key: 'HIGH', label: 'High', hint: 'high-criticality area' },
  { key: 'SEVERE', label: 'Severe', hint: 'critical area' },
];
const PRIORITIES = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'EMERGENCY'];
const PRIORITY_CLS: Record<string, string> = {
  ROUTINE: 'bg-raised text-muted', LOW: 'bg-info/10 text-info', MEDIUM: 'bg-brand/10 text-brand',
  HIGH: 'bg-warn/15 text-warn', CRITICAL: 'bg-bad/15 text-bad', EMERGENCY: 'bg-bad text-on-brand',
};
const word = (p: string) => p.charAt(0) + p.slice(1).toLowerCase();

function PriorityPill({ p, muted = false }: { p: string; muted?: boolean }) {
  return <span className={`inline-flex min-w-[5.5rem] justify-center rounded-md px-2 py-1 text-xs font-semibold ${PRIORITY_CLS[p] ?? 'bg-raised'} ${muted ? 'opacity-60' : ''}`}>{word(p)}</span>;
}

/** The priority table: rows are technical severity, columns the importance of the affected areas. */
function PriorityTable({ doc, edit = false }: { doc: PolicyDoc | null; edit?: boolean }) {
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm">
        <thead>
          <tr className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            <th className="px-5 py-2 text-left font-semibold">Severity ↓ / Area →</th>
            {IMPACTS.map((i) => <th key={i.key} className="px-2 py-2 text-center font-semibold" title={i.hint}>{i.label}<span className="block text-[10px] font-normal normal-case tracking-normal text-subtle">{i.hint}</span></th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {SEVERITIES.map((s) => (
            <tr key={s.key}>
              <th className="whitespace-nowrap px-5 py-2.5 text-left font-medium"><Badge status={s.key} label={s.label} /></th>
              {IMPACTS.map((i) => {
                const cell = doc?.matrix?.[s.key]?.[i.key];
                return (
                  <td key={i.key} className="px-2 py-2.5 text-center">
                    {edit ? (
                      <select name={`m.${s.key}.${i.key}`} defaultValue={cell ?? ''} aria-label={`${s.label} condition, ${i.label.toLowerCase()} area`} className={`${inputCls} px-2 py-1 text-xs`}>
                        <option value="">Keep {word(s.start)}</option>
                        {PRIORITIES.filter((p) => s.key !== 'CRITICAL' || PRIORITIES.indexOf(p) >= PRIORITIES.indexOf('HIGH')).map((p) => <option key={p} value={p}>{word(p)}</option>)}
                      </select>
                    ) : <PriorityPill p={cell ?? s.start} muted={!cell} />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Rule({ on, icon: Icon, children }: { on: boolean; icon: typeof ArrowUp; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-ok/15 text-ok' : 'bg-raised text-muted'}`}><Icon aria-hidden className="h-3.5 w-3.5" /></span>
      <span className={`text-sm ${on ? 'text-ink' : 'text-muted'}`}>{children}{!on && <span className="ml-1 text-xs">(off)</span>}</span>
    </li>
  );
}

function RulesSummary({ doc }: { doc: PolicyDoc }) {
  const unknownInUse = doc.unknownScheduleIsOperational !== false;
  return (
    <ul className="space-y-3">
      <Rule on={!!doc.raiseWhenNoBackup} icon={ArrowUp}>Raise one level when a high- or critical-importance area has no backup equipment.</Rule>
      <Rule on={!!doc.lowerWhenInactive} icon={ArrowDown}>Lower one level when every affected area is out of use right now (by its schedule).</Rule>
      <Rule on={!!doc.complianceMinimum} icon={ShieldCheck}>{doc.complianceMinimum ? <>Safety- or compliance-critical areas get at least <b>{word(doc.complianceMinimum)}</b> priority.</> : 'No minimum priority for safety- or compliance-critical areas.'}</Rule>
      <Rule on icon={Clock}>An area without a schedule is treated as <b>{unknownInUse ? 'in use' : 'not in use'}</b>.</Rule>
    </ul>
  );
}

/** What a version changes compared with the one before it, in words. */
function changeSummary(doc: PolicyDoc, prev: PolicyDoc | null): string {
  const cells = (d: PolicyDoc | null) => new Map(SEVERITIES.flatMap((s) => IMPACTS.map((i) => [`${s.key}.${i.key}`, d?.matrix?.[s.key]?.[i.key] ?? ''] as const)));
  const a = cells(prev), b = cells(doc);
  const changed = [...b].filter(([k, v]) => a.get(k) !== v).length;
  const out: string[] = [];
  if (changed) out.push(`${changed} priority cell${changed === 1 ? '' : 's'} changed`);
  const flag = (k: 'raiseWhenNoBackup' | 'lowerWhenInactive', name: string) => { if (!!doc[k] !== !!prev?.[k]) out.push(`${name} turned ${doc[k] ? 'on' : 'off'}`); };
  flag('raiseWhenNoBackup', '"raise without backup"');
  flag('lowerWhenInactive', '"lower when out of use"');
  if ((doc.complianceMinimum ?? '') !== (prev?.complianceMinimum ?? '')) out.push(doc.complianceMinimum ? `compliance minimum set to ${word(doc.complianceMinimum)}` : 'compliance minimum removed');
  if ((doc.unknownScheduleIsOperational !== false) !== (prev ? prev.unknownScheduleIsOperational !== false : true)) out.push(`unscheduled areas treated as ${doc.unknownScheduleIsOperational === false ? 'not in use' : 'in use'}`);
  return out.length ? out.join(' · ') : prev ? 'No change to the rules' : 'First policy';
}

export default async function ContextPolicyPage() {
  const session = await requireSession();
  const r = await api<Policy[]>('/api/asset/v1/context-priority-policies');
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const who = (id: string) => (id === session.userId ? 'you' : `user ${id.slice(0, 8)}`);

  return (
    <>
      <PageHeader
        hideTitle
        title="Context Priority"
        subtitle="Decide how urgently alerts and work are handled, depending on where a problem is. The same fault matters more in an operating theatre than in a store room. The equipment's technical severity is never changed: only the priority of the response."
      />
      {!r.ok ? <ApiError result={r} what="context priority policy" /> : (() => {
        const sorted = [...r.data].sort((a, b) => a.version - b.version);
        const active = r.data.find((p) => p.status === 'APPROVED') ?? null;
        const pending = r.data.filter((p) => p.status === 'PROPOSED');
        const prevOf = (p: Policy) => [...sorted].reverse().find((x) => x.version < p.version && x.status === 'APPROVED')?.document ?? null;
        return (
          <div className="space-y-6">
            <Card title="How It Works" icon={Target}>
              <ol className="grid gap-5 lg:grid-cols-3">
                <Step n={1} title="Severity sets a starting priority">
                  <span className="flex flex-wrap items-center gap-1.5">Info → <PriorityPill p="LOW" /> Warning → <PriorityPill p="MEDIUM" /> Critical → <PriorityPill p="HIGH" /></span>
                </Step>
                <Step n={2} title="The areas affected adjust it">
                  Each area&apos;s assessed criticality gives the impact. Your table below says what priority each combination gets. A blank cell keeps the starting priority.
                </Step>
                <Step n={3} title="Your extra rules apply">
                  Optionally raise priority when there is no backup, lower it when areas are empty, and set a minimum for safety- or compliance-critical areas.
                </Step>
              </ol>
              <Guarantees items={[
                'A critical condition is never below High.',
                'A critical condition is never lowered because an area is empty.',
                'Safety- and compliance-critical areas are never lowered.',
                "Where an area's criticality is not assessed, the starting priority is kept.",
              ]} />
            </Card>

            {pending.map((p) => (
              <Card key={p.id} title={<>Proposed Change: Version {p.version} <Badge status="PENDING_APPROVAL" label="awaiting decision" /></>} icon={SlidersHorizontal} className="border-warn/40">
                <p className="text-sm"><b>{changeSummary(p.document, active?.document ?? null)}</b></p>
                <p className="mt-1 text-sm text-soft">&ldquo;{p.changeNote}&rdquo; · proposed {fmtDate(p.proposedAt)} by {who(p.proposedBy)}</p>
                <div className="mt-4"><PriorityTable doc={p.document} /></div>
                <div className="mt-4"><RulesSummary doc={p.document} /></div>
                {canEdit && p.proposedBy !== session.userId ? (
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <ActionForm action={decideContextPolicy.bind(null, p.id, 'APPROVED')} submitLabel="Approve and put in force" submitClassName={buttonCls} className="flex flex-col gap-2 rounded-xl border border-ok/30 bg-ok/5 p-3">
                      <input name="comment" placeholder="Comment (optional)" className={inputCls} />
                    </ActionForm>
                    <ActionForm action={decideContextPolicy.bind(null, p.id, 'REJECTED')} submitLabel="Reject" submitClassName={dangerButtonCls} className="flex flex-col gap-2 rounded-xl border border-bad/30 bg-bad/5 p-3">
                      <input name="comment" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} />
                    </ActionForm>
                  </div>
                ) : <p className="mt-4 text-xs text-muted">{p.proposedBy === session.userId ? 'You proposed this; another facility manager, maintenance supervisor or HVAC engineer decides.' : 'A facility manager, maintenance supervisor or HVAC engineer decides.'}</p>}
              </Card>
            ))}

            <Card title={active ? `In Force Now: Version ${active.version}` : 'In Force Now: Starting Priorities Only'} icon={Gauge} action={active ? <span className="text-xs text-muted">approved {fmtDate(active.decidedAt)}</span> : undefined}>
              {!active && <p className="mb-4 text-sm text-soft">No policy has been approved, so every alert keeps the starting priority of its severity. The table shows what that means.</p>}
              <PriorityTable doc={active?.document ?? null} />
              <p className="mt-2 text-xs text-muted">Faded cells keep the starting priority.</p>
              {active && <div className="mt-5 border-t border-line pt-4"><RulesSummary doc={active.document} /></div>}
            </Card>

            {canEdit ? (
              <Card title="Propose a Change" icon={SlidersHorizontal}>
                <ActionForm action={proposeContextPolicyFromForm} submitLabel="Propose for approval" className="space-y-6">
                  <div>
                    <p className="mb-3 text-sm text-soft">Choose the priority for each combination. Leave &ldquo;Keep&rdquo; to use the starting priority. Critical conditions can only be High or above.</p>
                    <PriorityTable doc={active?.document ?? null} edit />
                  </div>
                  <fieldset className="space-y-3">
                    <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Extra rules</legend>
                    <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="raiseWhenNoBackup" defaultChecked={!!active?.document.raiseWhenNoBackup} className="mt-1" /><span><b>Raise one level without backup</b><span className="block text-xs text-muted">When a high- or critical-importance area is affected and no alternative equipment is declared.</span></span></label>
                    <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="lowerWhenInactive" defaultChecked={!!active?.document.lowerWhenInactive} className="mt-1" /><span><b>Lower one level when areas are out of use</b><span className="block text-xs text-muted">Only when every affected area is out of use by its schedule. Never for critical conditions or safety- and compliance-critical areas.</span></span></label>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="block text-sm">
                        <span className="font-medium">Minimum for safety- or compliance-critical areas</span>
                        <select name="complianceMinimum" defaultValue={active?.document.complianceMinimum ?? ''} className={`${inputCls} mt-1.5`}>
                          <option value="">No minimum</option>
                          {PRIORITIES.map((p) => <option key={p} value={p}>At least {word(p)}</option>)}
                        </select>
                      </label>
                      <label className="block text-sm">
                        <span className="font-medium">An area with no schedule is</span>
                        <select name="unknownSchedule" defaultValue={active?.document.unknownScheduleIsOperational === false ? 'not-in-use' : 'in-use'} className={`${inputCls} mt-1.5`}>
                          <option value="in-use">Treated as in use (safer)</option>
                          <option value="not-in-use">Treated as not in use</option>
                        </select>
                      </label>
                    </div>
                  </fieldset>
                  <label className="block text-sm">
                    <span className="font-medium">Why this change?</span>
                    <input name="changeNote" required minLength={10} placeholder="For example: theatres need faster response at night" className={`${inputCls} mt-1.5`} />
                    <span className="mt-1 block text-xs text-muted">At least 10 characters. Another person approves or rejects the proposal before it applies.</span>
                  </label>
                </ActionForm>
              </Card>
            ) : (
              <Card title="Changes"><Empty>A facility manager, maintenance supervisor or HVAC engineer proposes a change; another of them approves it.</Empty></Card>
            )}

            <Card title="History">
              {r.data.length === 0 ? <Empty>No versions yet.</Empty> : (
                <ol className="relative ml-2 border-l border-line">
                  {[...sorted].reverse().map((p) => (
                    <TimelineItem key={p.id} tone={p.status === 'APPROVED' ? 'ok' : p.status === 'PROPOSED' ? 'warn' : 'muted'}>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">Version {p.version}</span>
                        <Badge status={p.status} label={p.status === 'APPROVED' ? (p.id === active?.id ? 'in force' : 'approved') : undefined} />
                        <span className="text-xs text-muted">{changeSummary(p.document, prevOf(p))}</span>
                      </div>
                      <p className="mt-0.5 text-sm text-soft">{p.changeNote}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        Proposed {fmtDate(p.proposedAt)} by {who(p.proposedBy)}
                        {p.decidedAt && <> · {p.status === 'REJECTED' ? 'rejected' : 'decided'} {fmtDate(p.decidedAt)}{p.decidedBy ? ` by ${who(p.decidedBy)}` : ''}</>}
                        {p.decisionComment && <>: &ldquo;{p.decisionComment}&rdquo;</>}
                      </p>
                      <TechnicalDetails value={p.document} />
                    </TimelineItem>
                  ))}
                </ol>
              )}
              <p className="mt-4 flex items-center gap-2 text-xs text-muted"><CircleCheck aria-hidden className="h-3.5 w-3.5 text-ok" />Approved versions apply from approval. <CircleSlash aria-hidden className="h-3.5 w-3.5" />Rejected ones never applied.</p>
            </Card>
          </div>
        );
      })()}
    </>
  );
}
