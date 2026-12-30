import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Card, Empty, fmtDate, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { saveReviewPolicy } from '../actions';

export const metadata = { title: 'Outcome review policy' };

interface PolicyVersion { id: string; version: number; document: Record<string, unknown>; changeNote: string; createdBy: string; createdAt: string }

const DEFAULTS: [string, string][] = [
  ['default', 'SUPERVISOR: a maintenance supervisor approves'],
  ['byOutcome', 'anything other than SUCCESSFUL needs at least an HVAC engineer (never lower)'],
  ['byCriticality', 'none: HIGH or CRITICAL equipment or served area can require ENGINEER or DUAL'],
  ['autoFinalizeSuccessful', 'false: a person always finalizes (only SUCCESSFUL on LOW/MEDIUM criticality may be automatic)'],
  ['followUpOnShortfall', 'true: a partially successful or unsuccessful final outcome raises a follow-up recommendation'],
];

export default async function ReviewPolicyPage() {
  const session = await requireSession();
  const r = await api<PolicyVersion[]>('/api/assurance/v1/outcome-assurance/review-policy');
  const active = r.ok ? r.data[0] ?? null : null;
  const canEdit = hasRole(session, 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR');
  return (
    <>
      <PageHeader
        title="Outcome review policy"
        subtitle="Who approves a maintenance outcome before the record is final: AUTO, SUPERVISOR, ENGINEER or DUAL (engineer plus a second person). The strictest applicable rule wins. These are organisational choices, not engineering values."
        action={<Link href="/assurance" className="text-sm text-brand hover:underline">Maintenance assurance</Link>}
      />
      {!r.ok ? <ApiError result={r} what="review policy" /> : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title={active ? `In force: version ${active.version}` : 'No policy set: defaults apply'}>
            {active && <pre className="overflow-x-auto rounded bg-inset p-2 text-xs">{JSON.stringify(active.document, null, 2)}</pre>}
            <div className="mt-3 text-sm font-medium">Defaults</div>
            <ul className="mt-1 space-y-1 text-sm text-soft">{DEFAULTS.map(([k, v]) => <li key={k}><span className="font-mono text-xs">{k}</span>: {v}</li>)}</ul>
          </Card>
          {canEdit ? (
            <Card title="Save a new version">
              <p className="mb-2 text-xs text-muted">{'Example: {"byCriticality":{"CRITICAL":"DUAL","HIGH":"ENGINEER"},"autoFinalizeSuccessful":false}'}</p>
              <ActionForm action={saveReviewPolicy} submitLabel="Save policy version" className="space-y-2">
                <textarea name="document" rows={10} defaultValue={JSON.stringify(active?.document ?? {}, null, 2)} className={`${inputCls} w-full font-mono text-xs`} />
                <input name="changeNote" required minLength={10} placeholder="Why this change (10 characters or more)" className={`${inputCls} w-full`} />
              </ActionForm>
            </Card>
          ) : <Card title="Changes"><Empty>A facility manager or maintenance supervisor sets the review policy.</Empty></Card>}
          <Card title="Versions" className="xl:col-span-2">
            {r.data.length === 0 ? <Empty>No versions yet.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {r.data.map((v) => <li key={v.id} className="py-2"><span className="font-medium">Version {v.version}</span> <span className="text-xs text-muted">{fmtDate(v.createdAt)}</span><p className="text-soft">{v.changeNote}</p></li>)}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
