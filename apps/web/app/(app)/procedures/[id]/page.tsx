import { Eye, GitCompare, History, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { NotApprovedBanner } from '@/components/knowledge';
import { ProcedureEditor } from '@/components/procedure-editor';
import { ProcedureDocumentView, ProcedureStatus } from '@/components/procedure-view';
import { ApiError, Badge, Card, dangerButtonCls, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { ProcedureVersionDetail } from '@/lib/procedure-types';
import { hasRole, requireSession } from '@/lib/session';
import { adoptProcedure, decideProcedure, deleteProcedureVersion, newProcedureVersion, saveProcedure, submitProcedure, withdrawProcedure } from '../actions';

export const metadata = { title: 'Procedure' };

interface Template { equipmentType: string; versions: { status: string; configurationOptions: { key: string; values: string[] }[] }[] }

export default async function ProcedureVersionPage(props: PageProps<'/procedures/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const r = await api<ProcedureVersionDetail>(`/api/assurance/v1/procedure-versions/${encodeURIComponent(id)}`);
  if (!r.ok) return <ApiError result={r} what="procedure version" />;
  const v = r.data;
  const w = v.workflow;
  const doc = v.document;
  const who = (u: string | null) => (!u ? '—' : u === session.userId ? 'you' : u.startsWith('system') ? u : `${u.slice(0, 8)}…`);
  const canEdit = engineer && w.editable;
  let options: { key: string; values: string[] }[] = [];
  if (canEdit) {
    const t = await api<Template[]>('/api/asset/v1/templates');
    if (t.ok) {
      const types = Array.isArray(doc.equipmentTypes) ? doc.equipmentTypes : [];
      const all = t.data.filter((x) => types.includes(x.equipmentType)).flatMap((x) => (x.versions.find((y) => y.status === 'APPROVED') ?? x.versions[0])?.configurationOptions ?? []);
      options = [...new Map(all.map((o) => [o.key, o])).values()];
    }
  }
  const canDecide = engineer && v.status === 'IN_REVIEW' && !w.excludedApprovers.includes(session.userId);
  const published = v.versions.find((x) => x.status === 'APPROVED');
  const compareWith = v.basedOn?.id ?? (published && published.id !== v.id ? published.id : null);
  const errors = v.issues.filter((i) => i.level === 'ERROR');

  return (
    <>
      <PageHeader hideTitle title={doc.title ?? v.procedure.title} />
      <div className="mb-4 text-sm"><Link href="/procedures" className="text-brand">← Procedures</Link></div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <ProcedureStatus status={v.status} />
            {doc.illustrative && <Badge status="UNKNOWN" label="illustrative" />}
            <span className="text-xs text-muted">{v.scope === 'PLATFORM' ? 'platform content' : 'your organisation'}</span>
          </div>
          <h1 className="text-xl font-semibold">{doc.title ?? v.procedure.title}</h1>
          <div className="font-mono text-xs text-muted">{v.procedure.procedureKey} · version {v.version}{v.basedOn ? ` · from ${v.basedOn.scope === 'PLATFORM' ? 'platform ' : ''}v${v.basedOn.version}` : ''}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/procedures/${v.id}/preview`} className={ghostButtonCls}><Eye aria-hidden className="h-4 w-4" /> Preview form</Link>
          {compareWith && <Link href={`/procedures/compare?from=${compareWith}&to=${v.id}`} className={ghostButtonCls}><GitCompare aria-hidden className="h-4 w-4" /> Compare with v{v.versions.find((x) => x.id === compareWith)?.version ?? v.basedOn?.version}</Link>}
          {engineer && w.canAdopt && <ActionForm action={adoptProcedure.bind(null, v.procedure.procedureKey)} submitLabel="Adopt into my organisation" />}
          {engineer && w.canCreateVersion && <ActionForm action={newProcedureVersion.bind(null, v.procedure.procedureKey)} submitLabel="New version" submitClassName={ghostButtonCls} />}
          {engineer && w.openVersionId && w.openVersionId !== v.id && <Link href={`/procedures/${w.openVersionId}`} className={ghostButtonCls}>Open the version in progress</Link>}
        </div>
      </div>

      {v.status !== 'APPROVED' && (
        <NotApprovedBanner>
          {v.scope === 'PLATFORM'
            ? <><strong>Example content.</strong> Platform procedures are illustrative and never used for work as they are. Adopt this one, adapt it to your equipment and sources, and have another engineer approve it.</>
            : v.status === 'SUPERSEDED' ? <><strong>Superseded.</strong> A newer published version replaces this one; work already issued keeps the version it was issued with.</>
            : v.status === 'IN_REVIEW' ? <><strong>Under review.</strong> Frozen until another HVAC engineer, who did not write or edit it, approves or rejects it.</>
            : v.status === 'REJECTED' ? <><strong>Rejected.</strong> Edit it to address the review comments and submit it again.</>
            : <><strong>Draft.</strong> Not used for work until it is submitted and approved by another engineer.</>}
        </NotApprovedBanner>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {canEdit ? (
            <Card title="Editor">
              <ProcedureEditor versionId={v.id} initial={doc} initialIssues={v.issues} initialChangeNote={v.changeNote ?? ''} save={saveProcedure} configurationOptions={options} />
            </Card>
          ) : (
            <Card title="Procedure">
              {doc.sections ? <ProcedureDocumentView doc={doc} /> : <Empty>The document is incomplete.</Empty>}
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {engineer && w.editable && (
            <Card title="Submit for review">
              {w.submitProblems.length > 0 && <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-warn">{w.submitProblems.map((p) => <li key={p}>{p}</li>)}</ul>}
              <ActionForm action={submitProcedure.bind(null, v.id)} submitLabel="Submit" className="space-y-2">
                <Field label="Change note" hint="Saved with the version; leave empty to keep the one in the editor (save first)"><textarea name="changeNote" rows={2} className={inputCls} /></Field>
              </ActionForm>
              {w.canDelete && <div className="mt-4 border-t border-line pt-3"><ActionForm action={deleteProcedureVersion.bind(null, v.id)} submitLabel="Delete this draft" submitClassName={dangerButtonCls} /></div>}
            </Card>
          )}

          {v.status === 'IN_REVIEW' && (
            <Card title="Review" icon={ShieldCheck}>
              {v.changeNote && <p className="mb-3 whitespace-pre-line text-sm"><span className="text-xs text-muted">Change note:</span> {v.changeNote}</p>}
              {w.approveProblems.length > 0 && <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-warn">{w.approveProblems.map((p) => <li key={p}>{p}</li>)}</ul>}
              {canDecide ? (
                <div className="space-y-3">
                  <ActionForm action={decideProcedure.bind(null, v.id, 'APPROVED')} submitLabel="Approve and publish" className="space-y-2">
                    <input name="comment" placeholder="Comment (optional)" className={inputCls} />
                  </ActionForm>
                  <ActionForm action={decideProcedure.bind(null, v.id, 'REJECTED')} submitLabel="Reject" submitClassName={ghostButtonCls} className="space-y-2">
                    <input name="comment" required placeholder="What must change" className={inputCls} />
                  </ActionForm>
                </div>
              ) : engineer ? <p className="text-sm text-muted">{w.excludedApprovers.includes(session.userId) ? 'You wrote, edited or submitted this version: another HVAC engineer must review it.' : ''}</p> : <p className="text-sm text-muted">HVAC engineers review procedures.</p>}
              {w.canWithdraw && engineer && (v.submittedBy === session.userId || v.createdBy === session.userId) && (
                <div className="mt-4 border-t border-line pt-3"><ActionForm action={withdrawProcedure.bind(null, v.id)} submitLabel="Withdraw to draft" submitClassName={ghostButtonCls} /></div>
              )}
            </Card>
          )}

          <Card title="Governance" icon={ShieldCheck}>
            <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted">Created</dt><dd>{who(v.createdBy)} · {fmtDate(v.createdAt)}</dd>
              <dt className="text-muted">Last edit</dt><dd>{v.updatedAt ? `${who(v.updatedBy)} · ${fmtDate(v.updatedAt)}` : '—'}</dd>
              <dt className="text-muted">Submitted</dt><dd>{v.submittedAt ? `${who(v.submittedBy)} · ${fmtDate(v.submittedAt)}` : '—'}</dd>
              <dt className="text-muted">Approved</dt><dd>{v.approvedAt ? `${who(v.approvedBy)} · ${fmtDate(v.approvedAt)}` : '—'}</dd>
              <dt className="text-muted">Editors</dt><dd>{v.contributors.map(who).join(', ') || '—'}</dd>
              <dt className="text-muted">Used by</dt><dd>{v.usage.records} record(s), {v.usage.inspections} inspection(s)</dd>
              <dt className="text-muted">SHA-256</dt><dd className="break-all font-mono text-[11px] text-muted">{v.documentSha256}</dd>
            </dl>
            {!canEdit && errors.length > 0 && <p className="mt-3 text-sm text-bad">{errors.length} check error(s) against the current templates and catalogue.</p>}
          </Card>

          <Card title="Sources">
            {v.references.length === 0 ? <Empty>No source cited.</Empty> : (
              <ul className="space-y-1 text-sm">
                {v.references.map((s) => (
                  <li key={s.referenceKey} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{s.referenceKey}</span>
                    <Badge status={s.status === 'NOT_IN_CATALOGUE' ? 'UNKNOWN' : s.status} label={s.status === 'NOT_IN_CATALOGUE' ? 'not in catalogue' : undefined} />
                    {s.title && <span className="text-xs text-muted">{s.title}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Versions" icon={History}>
            <ul className="space-y-2 text-sm">
              {v.versions.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  {x.id === v.id ? <span className="font-medium">v{x.version}</span> : <Link href={`/procedures/${x.id}`} className="text-brand hover:underline">v{x.version}</Link>}
                  <ProcedureStatus status={x.status} />
                  <span className="text-xs text-muted">{fmtDate(x.approvedAt ?? x.submittedAt ?? x.createdAt)}</span>
                  {x.id !== v.id && <Link href={`/procedures/compare?from=${x.id}&to=${v.id}`} className="text-xs text-brand hover:underline">compare</Link>}
                  {x.changeNote && <div className="w-full text-xs text-muted">{x.changeNote}</div>}
                </li>
              ))}
            </ul>
          </Card>

          {v.approvals.length > 0 && (
            <Card title="Decisions">
              <ul className="space-y-2 text-sm">
                {v.approvals.map((a) => (
                  <li key={a.id}><Badge status={a.decision} /> {who(a.decidedBy)} · {fmtDate(a.decidedAt)}{a.comment && <div className="text-xs text-soft">{a.comment}</div>}</li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
