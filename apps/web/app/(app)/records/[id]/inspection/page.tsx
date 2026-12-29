import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import type { InspectionView, ProcedureStep } from '@/lib/inspection-types';
import { hasRole, requireSession } from '@/lib/session';
import { addFinding, resolveFinding, startInspection, submitInspection } from '../actions';
import { InspectionForm, SentGuard } from './inspection-form';

const smallBtn = smallButtonCls;
const smallGhost = smallGhostCls;

export default async function InspectionPage(props: PageProps<'/records/[id]/inspection'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const r = await api<InspectionView>(`/api/assurance/v1/records/${encodeURIComponent(id)}/inspection`);
  if (!r.ok) return <ApiError result={r} what="inspection" />;
  const v = r.data;
  const rec = v.record;
  const fieldRole = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR');
  const reviewer = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const back = (
    <Link href={`/records/${id}`} className={ghostButtonCls}>
      <ArrowLeft className="h-4 w-4" aria-hidden /> Record
    </Link>
  );
  const header = (
    <PageHeader
      title={`Inspection · ${rec.recordNumber}`}
      subtitle={<>{rec.procedure.procedure.title} v{rec.procedure.version} {rec.procedure.status !== 'APPROVED' && <Badge status="SIMULATION" label={`procedure ${rec.procedure.status}`} />}</>}
      action={back}
    />
  );

  if (!v.inspection || !v.inputs) {
    return (
      <>
        {header}
        <Card title="Not started">
          {rec.executionStatus === 'NOT_STARTED' && fieldRole ? (
            <ActionForm action={startInspection.bind(null, id)} submitLabel="Start inspection" className="space-y-3">
              <p className="text-sm text-soft">
                Starting opens the inspection form for this asset&apos;s configuration and sets execution to IN PROGRESS. You will be recorded as a person who performed the work, so you cannot verify it later.
              </p>
            </ActionForm>
          ) : (
            <Empty>{fieldRole ? `Execution is ${rec.executionStatus.replaceAll('_', ' ')}.` : 'A technician or maintenance supervisor starts the inspection.'}</Empty>
          )}
        </Card>
      </>
    );
  }

  const ins = v.inspection;
  const inputs = v.inputs;
  const editable = fieldRole && (ins.status === 'IN_PROGRESS' || ins.status === 'RETURNED') && rec.executionStatus === 'IN_PROGRESS';
  const allSteps = ins.sections.flatMap((s) => s.steps);
  // Required steps that apply given the answers recorded on the server (answer-based conditions).
  const required = allSteps.filter((s) => s.required && v.activity?.steps[s.key]?.active !== false);
  const done = required.filter((s) => inputs.responses[s.key]?.completed).length;
  const proc = v.preview?.procedural;
  const openFindings = inputs.findings.filter((f) => !f.resolved);

  return (
    <>
      {header}
      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <Card><p className="text-xs uppercase tracking-wide text-muted">Inspection</p><div className="mt-2"><Badge status={ins.status === 'SUBMITTED' || ins.status === 'LOCKED' ? 'APPROVED' : ins.status === 'RETURNED' ? 'WARNING' : 'OPEN'} label={ins.status.replaceAll('_', ' ')} /></div></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Required steps</p><p className="mt-1 text-lg font-semibold">{done} / {required.length}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Open findings</p><p className="mt-1 text-lg font-semibold">{openFindings.length}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-muted">Execution</p><div className="mt-2"><Badge status={rec.executionStatus} /></div></Card>
      </div>

      {ins.status === 'RETURNED' && (
        <div role="status" className="mb-6 rounded-lg border border-warn/30 bg-warn/10 p-3 text-sm text-warn">
          Returned for rework. See the reviewer&apos;s note in the record history, correct the affected steps, and submit again.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <InspectionForm
          recordId={id}
          inspectionId={ins.id}
          sections={ins.sections}
          inputs={inputs}
          evidence={v.evidence}
          editable={editable}
          signOffStatement={v.signOffStatement}
          email={session.email}
        />

        <aside className="space-y-6">
          <Card title="Before you submit">
            {proc && (proc.missingSteps.length || proc.missingEvidence.length) ? (
              <div className="space-y-3 text-sm">
                {proc.missingSteps.length > 0 && (
                  <div><p className="font-medium">Required steps not done</p><ul className="mt-1 list-disc pl-5 text-soft">{proc.missingSteps.map((k) => <li key={k}><a className="hover:underline" href={`#step-${k}`}>{titleOf(allSteps, k)}</a></li>)}</ul></div>
                )}
                {proc.missingEvidence.length > 0 && (
                  <div><p className="font-medium">Evidence missing</p><ul className="mt-1 list-disc pl-5 text-soft">{proc.missingEvidence.map((k) => { const [s, kind] = k.split(':'); return <li key={k}><a className="hover:underline" href={`#step-${s}`}>{titleOf(allSteps, s!)}</a>: {kind?.toLowerCase()}</li>; })}</ul></div>
                )}
              </div>
            ) : (
              <p className="text-sm text-ok">All required steps and evidence are recorded.</p>
            )}
            {proc && proc.openDefects.length > 0 && (
              <p className="mt-3 text-sm text-bad">{proc.openDefects.length} unresolved major or critical finding(s): the procedure cannot pass verification until a supervisor resolves them.</p>
            )}
            {editable && (
              <div className="mt-4 border-t border-line pt-4">
                <SentGuard inspectionId={ins.id} what="submit">
                  <ActionForm action={submitInspection.bind(null, id)} submitLabel="Submit for verification" className="space-y-2">
                    <p className="text-xs text-muted">Execution becomes COMPLETED and the verification engine evaluates the record. Answers cannot be changed after submitting unless a reviewer returns the inspection.</p>
                  </ActionForm>
                </SentGuard>
              </div>
            )}
            {ins.submittedAt && <p className="mt-3 text-xs text-muted">Submitted {fmtDate(ins.submittedAt)}</p>}
          </Card>

          <Card title="Findings">
            {inputs.findings.length === 0 ? <Empty>No findings</Empty> : (
              <ul className="space-y-3 text-sm">
                {inputs.findings.map((f) => (
                  <li key={f.id} className="rounded-lg border border-line p-2">
                    <div className="flex items-center gap-2"><Badge status={f.resolved ? 'APPROVED' : f.defect === 'MINOR' ? 'WARNING' : 'CRITICAL'} label={f.resolved ? `${f.defect} · resolved` : f.defect} /><span className="text-xs text-muted">{titleOf(allSteps, f.stepKey)}</span></div>
                    {f.description && <p className="mt-1">{f.description}</p>}
                    {f.resolved && f.resolutionNote && <p className="mt-1 text-xs text-soft">Resolution: {f.resolutionNote}</p>}
                    {!f.resolved && reviewer && !rec.sealedAt && rec.verificationStatus !== 'VERIFIED' && (
                      <ActionForm action={resolveFinding.bind(null, id, f.id)} submitLabel="Resolve" submitClassName={smallGhost} className="mt-2 space-y-2">
                        <textarea name="note" required minLength={10} rows={2} placeholder="What was done about it (min 10 characters)" className={inputCls} />
                      </ActionForm>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <details className="mt-4 border-t border-line pt-3">
                <summary className="cursor-pointer text-sm font-medium">Raise a finding</summary>
                <ActionForm action={addFinding.bind(null, id)} submitLabel="Raise finding" submitClassName={smallBtn} className="mt-3 space-y-3">
                  <Field label="Step">
                    <select name="stepKey" required className={inputCls}>{allSteps.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}</select>
                  </Field>
                  <Field label="Severity">
                    <select name="defect" required className={inputCls}><option value="MINOR">Minor</option><option value="MAJOR">Major</option><option value="CRITICAL">Critical</option></select>
                  </Field>
                  <Field label="Description"><textarea name="description" required minLength={3} rows={2} className={inputCls} /></Field>
                </ActionForm>
              </details>
            )}
          </Card>

          <Card title="Asset configuration">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {Object.entries(ins.configuration).map(([k, val]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd>{val}</dd></div>)}
            </dl>
            <p className="mt-2 text-xs text-muted">The form shows only the steps that apply to this configuration, fixed when the inspection started. Some steps also depend on earlier answers.</p>
          </Card>
        </aside>
      </div>
    </>
  );
}

function titleOf(steps: ProcedureStep[], key: string): string {
  return steps.find((s) => s.key === key)?.title ?? key;
}
