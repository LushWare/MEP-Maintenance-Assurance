import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, fmtDate, inputCls, PageHeader } from '@/components/ui';
import { niceLabel } from '@/components/recommendation-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { FsmSettingsVersion } from '@/lib/types';
import { saveFsmSettings } from '../actions';

export const metadata = { title: 'FSM Settings' };

const EXAMPLE = {
  enabled: true,
  fsmCompanyId: 'the company id in the FSM',
  creation: { default: 'APPROVAL', byOutcome: { URGENT_MAINTENANCE: 'AUTOMATIC', ENGINEERING_REVIEW: 'MANUAL' } },
};

const WORKFLOWS: [string, string][] = [
  ['AUTOMATIC', 'the work order is created in the FSM as soon as the recommendation is approved (Workflow A)'],
  ['APPROVAL', 'a supervisor or facility manager other than the requester approves the creation (Workflow B)'],
  ['MANUAL', 'nothing happens until a person asks for the work order (Workflow C)'],
];

export default async function FsmSettingsPage() {
  const session = await requireSession();
  const r = await api<{ active: FsmSettingsVersion | null; versions: FsmSettingsVersion[]; connection: { ok: boolean; missing: string[] } }>('/api/assurance/v1/fsm/settings');
  const canEdit = hasRole(session, 'FACILITY_MANAGER');
  const active = r.ok ? r.data.active : null;
  return (
    <>
      <PageHeader
        title="FSM Integration Settings"
        subtitle="Whether approved recommendations become FSM work orders, and how. These are organisational choices; the FSM's address and service secret are deployment configuration and never stored here."
        action={<Link href="/work-orders" className="text-sm text-brand hover:underline">Work orders</Link>}
      />
      {!r.ok ? <ApiError result={r} what="settings" /> : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title={active ? `In Force: Version ${active.version}` : 'Not Set: The Integration Is Off'}>
            <p className="mb-2 text-sm">
              Connection: {r.data.connection.ok ? <Badge status="ONLINE" label="configured" /> : <Badge status="UNKNOWN" label={`not configured (${r.data.connection.missing.join(', ')})`} />}
            </p>
            {active ? <pre className="overflow-x-auto rounded bg-inset p-2 text-xs">{JSON.stringify(active.document, null, 2)}</pre> : <Empty>No work orders are created until a facility manager turns the integration on.</Empty>}
            <div className="mt-3 text-sm font-medium">Workflows</div>
            <ul className="mt-1 space-y-1 text-sm text-soft">{WORKFLOWS.map(([k, v]) => <li key={k}><span className="font-mono text-xs">{k}</span>: {v}</li>)}</ul>
            <p className="mt-2 text-xs text-muted">
              Continue monitoring never creates a work order; engineering review is always manual. Without byOutcome, every other outcome uses the default.
              Duplicates are prevented whatever the workflow: an open FSM job for the same recommendation, anomaly or condition is linked instead.
            </p>
            {active && <p className="mt-3 text-xs text-muted">Set {fmtDate(active.createdAt)}: {active.changeNote}</p>}
          </Card>
          {canEdit ? (
            <Card title="Save a New Version">
              <p className="mb-2 text-xs text-muted">
                JSON with enabled, fsmCompanyId, creation.default and optionally creation.byOutcome (outcomes: {['MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW', 'CRITICAL_ESCALATION'].map(niceLabel).join(', ')}, upper case with underscores) and jobTypeId. A new version applies to recommendations approved from then on.
              </p>
              <ActionForm action={saveFsmSettings} submitLabel="Save settings version" className="space-y-2">
                <textarea name="document" rows={12} defaultValue={JSON.stringify(active?.document ?? EXAMPLE, null, 2)} className={`${inputCls} w-full font-mono text-xs`} />
                <input name="changeNote" required minLength={10} placeholder="Why this change (10 characters or more)" className={`${inputCls} w-full`} />
              </ActionForm>
            </Card>
          ) : <Card title="Changes"><Empty>A facility manager sets the FSM integration.</Empty></Card>}
          <Card title="Versions" className="xl:col-span-2">
            {r.data.versions.length === 0 ? <Empty>No versions yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.versions.map((v) => (
                  <li key={v.id} className="py-2">
                    <span className="font-medium">v{v.version}</span> {v.document.enabled ? <Badge status="ONLINE" label="on" /> : <Badge status="UNKNOWN" label="off" />} default {niceLabel(v.document.creation.default)}
                    <span className="text-xs text-muted"> · {fmtDate(v.createdAt)} by {v.createdBy === session.userId ? 'you' : v.createdBy}: {v.changeNote}</span>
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
