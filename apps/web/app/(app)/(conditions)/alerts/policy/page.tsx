import { AlertOctagon, AlertTriangle, BellRing, History, Info, type LucideIcon } from 'lucide-react';
import { TimeAgo } from '@/components/condition-ui';
import { TechnicalDetails } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Empty, Field, ghostButtonCls, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { roleWords } from '@/lib/condition-words';
import { hasRole, requireSession } from '@/lib/session';
import type { AlertPolicyVersion } from '@/lib/types';
import { saveAlertPolicyFromForm, savePolicy } from '../actions';

export const metadata = { title: 'Who Gets Told' };

interface SeverityPolicy { notifyRoles: string[]; reminderIntervalSeconds?: number | null; suppressRepeatWithinSeconds?: number | null; escalation?: { afterSeconds: number; notifyRoles: string[] }[] }

const ROLES = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER'];
const LEVELS: { key: 'CRITICAL' | 'WARNING' | 'INFO'; label: string; icon: LucideIcon; tone: string }[] = [
  { key: 'CRITICAL', label: 'Urgent alerts', icon: AlertOctagon, tone: 'bg-bad/15 text-bad' },
  { key: 'WARNING', label: 'Warnings', icon: AlertTriangle, tone: 'bg-warn/15 text-warn' },
  { key: 'INFO', label: 'For information', icon: Info, tone: 'bg-info/15 text-info' },
];
const span = (s: number | null | undefined) => (!s ? null : s < 3600 ? `${Math.round(s / 60)} minutes` : `${+(s / 3600).toFixed(1)} hours`);
const toMin = (s: number | null | undefined) => (s ? String(Math.round(s / 60)) : '');
const list = (roles: string[]) => roles.map((r) => roleWords(r).toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1');

function Roles({ name, checked }: { name: string; checked: string[] }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 text-sm">
      {ROLES.map((r) => <label key={r} className="flex items-center gap-2"><input type="checkbox" name={name} value={r} defaultChecked={checked.includes(r)} />{roleWords(r)}</label>)}
    </div>
  );
}

export default async function AlertPolicyPage() {
  const session = await requireSession();
  const r = await api<{ current: AlertPolicyVersion | null; versions: AlertPolicyVersion[] }>('/api/monitoring/v1/alert-policy');
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  const current = r.ok ? r.data.current : null;
  const sev = (current?.document.severities ?? {}) as Record<string, SeverityPolicy | undefined>;

  return (
    <>
      <PageHeader
        hideTitle
        title="Who Gets Told"
        subtitle="Who hears about each kind of alert, how often they are reminded, and who else is told if nobody responds. These are your organisation's choices. Where nothing is set, supervisors, engineers and managers are told once."
        action={canEdit && r.ok ? (
          <div className="flex flex-wrap gap-2">
            <ModalForm wide triggerLabel="Change Who Gets Told" plusIcon={false} title="Change Who Gets Told" description="The change applies straight away, to open alerts too." action={saveAlertPolicyFromForm} submitLabel="Save">
              {LEVELS.map(({ key, label }) => {
                const p = sev[key];
                return (
                  <fieldset key={key} className="rounded-xl border border-line p-4">
                    <legend className="px-1 text-sm font-semibold">{label}</legend>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name={`${key}.on`} defaultChecked={!!p} /> Set my own rules for these (otherwise the default applies)</label>
                    <p className="mb-1.5 mt-3 text-sm font-medium">Tell first</p>
                    <Roles name={`${key}.roles`} checked={p?.notifyRoles ?? ['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER']} />
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <Field label="Remind every (minutes)" hint="Until someone marks it as seen. Blank for no reminders"><input name={`${key}.reminder`} type="number" min={1} step={1} defaultValue={toMin(p?.reminderIntervalSeconds)} className={inputCls} /></Field>
                      <Field label="Don't tell again if it comes back within (minutes)" hint="Stops repeat messages when something flickers on and off"><input name={`${key}.repeat`} type="number" min={1} step={1} defaultValue={toMin(p?.suppressRepeatWithinSeconds)} className={inputCls} /></Field>
                    </div>
                    {[1, 2].map((n) => {
                      const step = p?.escalation?.[n - 1];
                      return (
                        <div key={n} className="mt-3 rounded-lg bg-inset p-3">
                          <Field label={n === 1 ? 'If nobody responds within (minutes), also tell' : 'And if still nobody responds within (minutes), tell'} hint="Optional"><input name={`${key}.esc${n}`} type="number" min={1} step={1} defaultValue={toMin(step?.afterSeconds)} className={`${inputCls} max-w-40`} /></Field>
                          <div className="mt-2"><Roles name={`${key}.esc${n}Roles`} checked={step?.notifyRoles ?? []} /></div>
                        </div>
                      );
                    })}
                  </fieldset>
                );
              })}
              <Field label="Why the change?"><input name="changeNote" required minLength={10} className={inputCls} /></Field>
            </ModalForm>
            <ModalForm wide triggerLabel="Edit as Text" plusIcon={false} triggerClassName={ghostButtonCls} title="Edit as Text (Advanced)" description="The same settings as a JSON document. Times are in seconds, at least 60." action={savePolicy} submitLabel="Save">
              <textarea name="document" rows={14} defaultValue={JSON.stringify(current?.document ?? { severities: {} }, null, 2)} className={`${inputCls} w-full font-mono text-xs`} />
              <Field label="Why the change?"><input name="changeNote" required minLength={10} className={inputCls} /></Field>
            </ModalForm>
          </div>
        ) : undefined}
      />
      {!r.ok ? <ApiError result={r} what="settings" /> : (
        <div className="space-y-6">
          <div className="grid gap-4 lg:grid-cols-3">
            {LEVELS.map(({ key, label, icon: Icon, tone }) => {
              const p = sev[key];
              return (
                <section key={key} className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
                  <header className="flex items-center gap-3"><span className={`flex h-9 w-9 items-center justify-center rounded-lg ${tone}`}><Icon aria-hidden className="h-4 w-4" /></span><h2 className="font-semibold">{label}</h2></header>
                  {!p ? <p className="mt-3 text-sm text-soft">Default: supervisors, engineers and managers are told once. No reminders, and nobody else is told automatically.</p> : (
                    <ul className="mt-3 space-y-2 text-sm">
                      <li><span className="text-muted">First, tell </span>{list(p.notifyRoles) || 'nobody'}.</li>
                      <li>{span(p.reminderIntervalSeconds) ? <>Remind them every <b>{span(p.reminderIntervalSeconds)}</b> until someone marks it as seen.</> : <span className="text-muted">No reminders.</span>}</li>
                      {(p.escalation ?? []).map((e, i) => <li key={i}>If nobody responds within <b>{span(e.afterSeconds)}</b>, also tell {list(e.notifyRoles)}.</li>)}
                      {span(p.suppressRepeatWithinSeconds) && <li className="text-muted">If it comes back within {span(p.suppressRepeatWithinSeconds)}, nobody is told again.</li>}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
          {!canEdit && <p className="text-sm text-muted">A facility manager or maintenance supervisor can change these.</p>}
          <p className="flex items-center gap-2 text-xs text-muted"><BellRing aria-hidden className="h-3.5 w-3.5" />Messages are shown in the app. Email and text messages aren’t connected yet.</p>

          <Card title="Changes" icon={History}>
            {r.data.versions.length === 0 ? <Empty>No changes yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.versions.map((v) => (
                  <li key={v.id} className="py-3">
                    <p className="font-medium">Version {v.version}{current?.id === v.id && <span className="ml-2 text-xs font-normal text-ok">in use</span>}</p>
                    <p className="text-xs text-muted">{v.createdBy === session.userId ? 'You' : 'A colleague'} · <TimeAgo at={v.createdAt} /></p>
                    <p className="mt-0.5 text-soft">{v.changeNote}</p>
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
