import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Card, Empty, fmtDate, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AlertPolicyVersion } from '@/lib/types';
import { savePolicy } from '../actions';

export const metadata = { title: 'Alert notification policy' };

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const minutes = (s: unknown) => (typeof s === 'number' ? `${Math.round(s / 60)} min` : 'none');

interface SeverityPolicy { notifyRoles: string[]; reminderIntervalSeconds?: number | null; suppressRepeatWithinSeconds?: number | null; escalation?: { afterSeconds: number; notifyRoles: string[] }[] }

export default async function AlertPolicyPage() {
  const session = await requireSession();
  const r = await api<{ current: AlertPolicyVersion | null; versions: AlertPolicyVersion[] }>('/api/monitoring/v1/alert-policy');
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  const current = r.ok ? r.data.current : null;
  const sev = (current?.document.severities ?? {}) as Record<string, SeverityPolicy | undefined>;
  return (
    <>
      <PageHeader
        title="Alert notification policy"
        subtitle="Who is told about a condition alert, how often they are reminded, when a repeat is not notified again, and when an unacknowledged alert escalates. These are your organisation's operating choices, not engineering values. Where nothing is set, supervisors, engineers and managers are told once and nothing repeats or escalates by itself."
        action={<Link href="/alerts" className="text-sm text-brand hover:underline">Alert centre</Link>}
      />
      {!r.ok ? <ApiError result={r} what="policy" /> : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title={current ? `In force: version ${current.version}` : 'No policy set'}>
            <ul className="space-y-3 text-sm">
              {(['CRITICAL', 'WARNING', 'INFO'] as const).map((s) => {
                const p = sev[s];
                return (
                  <li key={s}>
                    <p className="font-medium">{nice(s)}</p>
                    {!p ? <p className="text-muted">Not set: handlers told once; no reminders, no repeat window, no automatic escalation.</p> : (
                      <p className="text-soft">
                        Told first: {p.notifyRoles.map(nice).join(', ')} · reminder every {minutes(p.reminderIntervalSeconds)} · repeat window {minutes(p.suppressRepeatWithinSeconds)}
                        {(p.escalation ?? []).map((e, i) => <span key={i} className="block">Escalation step {i + 1}: after {minutes(e.afterSeconds)} unacknowledged, tell {e.notifyRoles.map(nice).join(', ')}</span>)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {current && <p className="mt-3 text-xs text-muted">Set {fmtDate(current.createdAt)}: {current.changeNote}</p>}
          </Card>
          {canEdit ? (
            <Card title="Save a new version">
              <p className="mb-2 text-xs text-muted">
                JSON: <code>{'{"severities": {"WARNING": {"notifyRoles": [...], "reminderIntervalSeconds": …, "suppressRepeatWithinSeconds": …, "escalation": [{"afterSeconds": …, "notifyRoles": [...]}]}}}'}</code>.
                Roles: technician, maintenance supervisor, hvac engineer, facility manager (upper case with underscores). Times are whole seconds, at least 60. Leave a field out to switch it off.
                A new version applies at once to every unresolved alert.
              </p>
              <ActionForm action={savePolicy} submitLabel="Save policy version" className="space-y-2">
                <textarea name="document" rows={14} defaultValue={JSON.stringify(current?.document ?? { severities: {} }, null, 2)} className={`${inputCls} w-full font-mono text-xs`} />
                <input name="changeNote" required minLength={10} placeholder="Why this change (10 characters or more)" className={`${inputCls} w-full`} />
              </ActionForm>
            </Card>
          ) : <Card title="Changes"><Empty>A facility manager or maintenance supervisor sets the policy.</Empty></Card>}
          <Card title="Versions" className="xl:col-span-2">
            {r.data.versions.length === 0 ? <Empty>No versions yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.versions.map((v) => (
                  <li key={v.id} className="py-2">
                    <span className="font-medium">Version {v.version}</span> <span className="text-xs text-muted">{fmtDate(v.createdAt)} · {v.createdBy === session.userId ? 'you' : v.createdBy}</span>
                    <p className="text-soft">{v.changeNote}</p>
                    <details className="text-xs text-muted"><summary className="cursor-pointer">document</summary><pre className="mt-1 overflow-x-auto rounded bg-inset p-2">{JSON.stringify(v.document, null, 2)}</pre></details>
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
