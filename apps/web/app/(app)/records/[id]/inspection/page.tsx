import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { ArrowLeft, Camera, FileText, PenLine, ShieldAlert } from 'lucide-react';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { InspectionView, ProcedureStep } from '@/lib/inspection-types';
import { hasRole, requireSession } from '@/lib/session';
import {
  addFinding, captureTelemetry, measure, resolveFinding, respond, signOff, startInspection, submitInspection, uploadEvidence,
} from '../actions';

const PHASE_LABEL: Record<string, string> = {
  PREPARATION: 'Preparation', PRE_MEASUREMENT: 'Measure before', INSPECTION: 'Inspect', EXECUTION: 'Do the work', POST_MEASUREMENT: 'Measure after', CLOSE_OUT: 'Close out',
};
const METHOD_LABEL: Record<string, string> = { MANUAL_INSTRUMENT: 'Hand-held instrument', BMS_READING: 'BMS reading', VFD_READING: 'VFD display', TELEMETRY_WINDOW: 'Telemetry' };
const smallBtn = 'inline-flex items-center gap-1.5 rounded-md bg-brand px-2.5 py-1.5 text-xs font-medium text-white hover:bg-brand/90 disabled:opacity-50';
const smallGhost = 'inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-side disabled:opacity-50';

type Inputs = NonNullable<InspectionView['inputs']>;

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
              <p className="text-sm text-slate-600">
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
  const required = allSteps.filter((s) => s.required);
  const done = required.filter((s) => inputs.responses[s.key]?.completed).length;
  const proc = v.preview?.procedural;
  const openFindings = inputs.findings.filter((f) => !f.resolved);

  return (
    <>
      {header}
      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <Card><p className="text-xs uppercase tracking-wide text-slate-500">Inspection</p><div className="mt-2"><Badge status={ins.status === 'SUBMITTED' || ins.status === 'LOCKED' ? 'APPROVED' : ins.status === 'RETURNED' ? 'WARNING' : 'OPEN'} label={ins.status.replaceAll('_', ' ')} /></div></Card>
        <Card><p className="text-xs uppercase tracking-wide text-slate-500">Required steps</p><p className="mt-1 text-lg font-semibold">{done} / {required.length}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-slate-500">Open findings</p><p className="mt-1 text-lg font-semibold">{openFindings.length}</p></Card>
        <Card><p className="text-xs uppercase tracking-wide text-slate-500">Execution</p><div className="mt-2"><Badge status={rec.executionStatus} /></div></Card>
      </div>

      {ins.status === 'RETURNED' && (
        <div role="status" className="mb-6 rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm text-warn">
          Returned for rework. See the reviewer&apos;s note in the record history, correct the affected steps, and submit again.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {ins.sections.map((section) => (
            <Card key={section.key} title={<>{section.title} <span className="ml-2 text-xs font-normal text-slate-500">{PHASE_LABEL[section.phase] ?? section.phase}</span></>}>
              <ol className="space-y-4">
                {section.steps.map((step) => (
                  <StepCard key={step.key} recordId={id} step={step} inputs={inputs} evidence={v.evidence.filter((e) => e.stepKey === step.key)} editable={editable} signOffStatement={v.signOffStatement} email={session.email} />
                ))}
              </ol>
            </Card>
          ))}
        </div>

        <aside className="space-y-6">
          <Card title="Before you submit">
            {proc && (proc.missingSteps.length || proc.missingEvidence.length) ? (
              <div className="space-y-3 text-sm">
                {proc.missingSteps.length > 0 && (
                  <div><p className="font-medium">Required steps not done</p><ul className="mt-1 list-disc pl-5 text-slate-600">{proc.missingSteps.map((k) => <li key={k}><a className="hover:underline" href={`#step-${k}`}>{titleOf(allSteps, k)}</a></li>)}</ul></div>
                )}
                {proc.missingEvidence.length > 0 && (
                  <div><p className="font-medium">Evidence missing</p><ul className="mt-1 list-disc pl-5 text-slate-600">{proc.missingEvidence.map((k) => { const [s, kind] = k.split(':'); return <li key={k}><a className="hover:underline" href={`#step-${s}`}>{titleOf(allSteps, s!)}</a>: {kind?.toLowerCase()}</li>; })}</ul></div>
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
                <ActionForm action={submitInspection.bind(null, id)} submitLabel="Submit for verification" className="space-y-2">
                  <p className="text-xs text-slate-500">Execution becomes COMPLETED and the verification engine evaluates the record. Answers cannot be changed after submitting unless a reviewer returns the inspection.</p>
                </ActionForm>
              </div>
            )}
            {ins.submittedAt && <p className="mt-3 text-xs text-slate-500">Submitted {fmtDate(ins.submittedAt)}</p>}
          </Card>

          <Card title="Findings">
            {inputs.findings.length === 0 ? <Empty>No findings</Empty> : (
              <ul className="space-y-3 text-sm">
                {inputs.findings.map((f) => (
                  <li key={f.id} className="rounded-md border border-line p-2">
                    <div className="flex items-center gap-2"><Badge status={f.resolved ? 'APPROVED' : f.defect === 'MINOR' ? 'WARNING' : 'CRITICAL'} label={f.resolved ? `${f.defect} · resolved` : f.defect} /><span className="text-xs text-slate-500">{titleOf(allSteps, f.stepKey)}</span></div>
                    {f.description && <p className="mt-1">{f.description}</p>}
                    {f.resolved && f.resolutionNote && <p className="mt-1 text-xs text-slate-600">Resolution: {f.resolutionNote}</p>}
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
              {Object.entries(ins.configuration).map(([k, val]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd>{val}</dd></div>)}
            </dl>
            <p className="mt-2 text-xs text-slate-500">The form shows only the steps that apply to this configuration, fixed when the inspection started.</p>
          </Card>
        </aside>
      </div>
    </>
  );
}

function titleOf(steps: ProcedureStep[], key: string): string {
  return steps.find((s) => s.key === key)?.title ?? key;
}

function StepCard({
  recordId, step, inputs, evidence, editable, signOffStatement, email,
}: {
  recordId: string;
  step: ProcedureStep;
  inputs: Inputs;
  evidence: InspectionView['evidence'];
  editable: boolean;
  signOffStatement: string;
  email: string | null;
}) {
  const resp = inputs.responses[step.key];
  const completed = resp?.completed === true;
  const findings = inputs.findings.filter((f) => f.stepKey === step.key);
  const m = step.measurement ? inputs.measurements[step.measurement.measurementKey] : undefined;
  const uploadKinds = (step.evidence ?? []).filter((e) => e.kind !== 'SIGNATURE');
  if (step.stepType === 'PHOTO' && !uploadKinds.some((e) => e.kind === 'PHOTO')) uploadKinds.push({ kind: 'PHOTO', minCount: 0, label: 'Photo' });

  return (
    <li id={`step-${step.key}`} className={`scroll-mt-6 rounded-lg border p-4 ${step.safetyCritical || step.stepType === 'SAFETY_GATE' ? 'border-warn/40 bg-warn/5' : 'border-line'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            {(step.safetyCritical || step.stepType === 'SAFETY_GATE') && <ShieldAlert className="h-4 w-4 text-warn" aria-label="Safety-critical" />}
            {step.title}
          </h3>
          <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{step.instruction}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!step.required && <Badge status="NEUTRAL" label="optional" />}
          <Badge status={completed ? 'APPROVED' : 'NEUTRAL'} label={completed ? 'done' : 'not done'} />
        </div>
      </div>
      {resp && resp.revision > 0 && (
        <p className="mt-1 text-xs text-slate-500">
          {resp.value !== null && resp.value !== undefined && <>Answer: <span className="font-medium text-slate-700">{labelOf(step, resp.value)}</span> · </>}
          revision {resp.revision} · {fmtDate(resp.respondedAt)}{resp.notes ? ` · ${resp.notes}` : ''}
        </p>
      )}

      <div className="mt-3 space-y-3">
        {step.stepType === 'MEASUREMENT' && step.measurement && (
          <MeasurementBlock recordId={recordId} step={step} current={m} editable={editable} />
        )}

        {editable && step.stepType === 'SELECTION' && step.options && (
          <ActionForm action={respond.bind(null, recordId, step.key)} submitLabel="Save answer" submitClassName={smallBtn} className="space-y-2">
            <input type="hidden" name="cmid" value={randomUUID()} />
            <input type="hidden" name="completed" value="true" />
            <fieldset className="space-y-1">
              <legend className="sr-only">{step.title}</legend>
              {step.options.map((o) => (
                <label key={o.value} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="value" value={o.value} required defaultChecked={resp?.value === o.value} />
                  {o.label}
                  {o.defect && o.defect !== 'NONE' && <Badge status={o.defect === 'MINOR' ? 'WARNING' : 'CRITICAL'} label={`${o.defect.toLowerCase()} defect`} />}
                </label>
              ))}
            </fieldset>
            <input name="notes" placeholder="Notes (optional)" className={inputCls} defaultValue={resp?.notes ?? ''} />
          </ActionForm>
        )}

        {editable && step.stepType === 'TEXT' && (
          <ActionForm action={respond.bind(null, recordId, step.key)} submitLabel="Save" submitClassName={smallBtn} className="space-y-2">
            <input type="hidden" name="cmid" value={randomUUID()} />
            <input type="hidden" name="completed" value="true" />
            <textarea name="value" rows={2} className={inputCls} defaultValue={typeof resp?.value === 'string' ? resp.value : ''} required={step.required} />
          </ActionForm>
        )}

        {uploadKinds.length > 0 && (
          <EvidenceBlock recordId={recordId} step={step} kinds={uploadKinds} evidence={evidence} editable={editable} />
        )}

        {step.stepType === 'SIGNOFF' && (
          <div className="space-y-2">
            {evidence.filter((e) => e.kind === 'SIGNATURE').map((e) => (
              <p key={e.id} className="flex items-center gap-1.5 text-xs text-slate-600"><PenLine className="h-3.5 w-3.5" aria-hidden /> Signed {fmtDate(e.capturedAt)} · <a className="underline" href={`/evidence/${e.id}`}>attestation</a> · <span className="font-mono">{e.sha256.slice(0, 12)}…</span></p>
            ))}
            {editable && !completed && (
              <ActionForm action={signOff.bind(null, recordId, step.key)} submitLabel={`Sign as ${email ?? 'me'}`} submitClassName={smallBtn} className="space-y-2">
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" required className="mt-1" /> <span>{signOffStatement}</span></label>
              </ActionForm>
            )}
          </div>
        )}

        {editable && ['SAFETY_GATE', 'INSTRUCTION', 'CHECK', 'PHOTO'].includes(step.stepType) && (
          completed ? (
            <ActionForm action={respond.bind(null, recordId, step.key)} submitLabel="Mark not done" submitClassName={smallGhost}>
              <input type="hidden" name="cmid" value={randomUUID()} />
              <input type="hidden" name="completed" value="false" />
            </ActionForm>
          ) : (
            <ActionForm action={respond.bind(null, recordId, step.key)} submitLabel={step.stepType === 'SAFETY_GATE' ? 'Confirm in place' : 'Mark done'} submitClassName={smallBtn} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="cmid" value={randomUUID()} />
              <input type="hidden" name="completed" value="true" />
              <input name="notes" placeholder="Notes (optional)" className={`${inputCls} max-w-sm`} />
            </ActionForm>
          )
        )}

        {findings.length > 0 && (
          <ul className="space-y-1">
            {findings.map((f) => (
              <li key={f.id} className="flex items-center gap-2 text-xs">
                <Badge status={f.resolved ? 'APPROVED' : f.defect === 'MINOR' ? 'WARNING' : 'CRITICAL'} label={f.resolved ? `${f.defect} resolved` : `${f.defect} finding`} />
                <span>{f.description}</span>
              </li>
            ))}
            {step.onDefect === 'STOP_AND_ESCALATE' && findings.some((f) => !f.resolved) && (
              <li className="text-xs font-medium text-bad">Stop work and escalate to the maintenance supervisor.</li>
            )}
          </ul>
        )}
      </div>
    </li>
  );
}

function labelOf(step: ProcedureStep, value: unknown): string {
  return step.options?.find((o) => o.value === value)?.label ?? String(value);
}

function MeasurementBlock({ recordId, step, current, editable }: { recordId: string; step: ProcedureStep; current: Inputs['measurements'][string] | undefined; editable: boolean }) {
  const m = step.measurement!;
  const manual = m.methods.filter((x) => x !== 'TELEMETRY_WINDOW');
  const telemetry = m.methods.includes('TELEMETRY_WINDOW') && m.parameterKey && m.telemetryWindowSeconds;
  return (
    <div className="space-y-3">
      <div className="rounded-md bg-side px-3 py-2 text-sm">
        {current ? (
          <>
            <span className="text-lg font-semibold">{+current.value.toFixed(4)}</span> {current.unit}
            {current.uncertainty != null && <span className="text-slate-500"> ± {current.uncertainty}</span>}
            <span className="ml-2 text-xs text-slate-500">
              {METHOD_LABEL[current.method ?? ''] ?? current.method} · {fmtDate(current.measuredAt)}
              {current.sampleCount != null && ` · mean of ${current.sampleCount} samples`} · revision {current.revision}
            </span>
          </>
        ) : (
          <span className="text-slate-500">Not measured · {m.quantity.replaceAll('_', ' ').toLowerCase()} in {m.unit} ({m.phase === 'PRE' ? 'before the work' : m.phase === 'POST' ? 'after the work' : 'during the work'})</span>
        )}
      </div>
      {m.operatingCondition && <p className="text-xs text-slate-600">Measure under: <span className="font-medium">{m.operatingCondition}</span></p>}
      {editable && (
        <div className="grid gap-3 md:grid-cols-2">
          {manual.length > 0 && (
            <ActionForm action={measure.bind(null, recordId, step.key, m.unit)} submitLabel={current ? 'Record new value' : 'Record value'} submitClassName={smallBtn} className="space-y-2 rounded-md border border-line p-3">
              <input type="hidden" name="cmid" value={randomUUID()} />
              <div className="flex items-center gap-2">
                <input name="value" type="number" step="any" required inputMode="decimal" aria-label={`Value in ${m.unit}`} className={inputCls} />
                <span className="text-sm font-medium">{m.unit}</span>
              </div>
              <select name="method" required className={inputCls} aria-label="Method">{manual.map((x) => <option key={x} value={x}>{METHOD_LABEL[x] ?? x}</option>)}</select>
              <input name="uncertainty" type="number" step="any" min={0} placeholder={`Uncertainty ± ${m.unit} (instrument, optional)`} className={inputCls} />
              <input name="measuredAt" type="datetime-local" aria-label="Measured at (default now)" className={inputCls} />
              {m.operatingCondition && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="operatingConditionConfirmed" required /> Operating condition confirmed</label>}
            </ActionForm>
          )}
          {telemetry && (
            <ActionForm action={captureTelemetry.bind(null, recordId, step.key)} submitLabel="Capture from telemetry" submitClassName={smallGhost} className="space-y-2 rounded-md border border-line p-3">
              <input type="hidden" name="cmid" value={randomUUID()} />
              <p className="text-xs text-slate-600">Mean of good-quality samples of <span className="font-mono">{m.parameterKey}</span> over the last {m.telemetryWindowSeconds} s.</p>
              {m.operatingCondition && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="operatingConditionConfirmed" required /> Operating condition confirmed</label>}
            </ActionForm>
          )}
        </div>
      )}
    </div>
  );
}

function EvidenceBlock({ recordId, step, kinds, evidence, editable }: { recordId: string; step: ProcedureStep; kinds: NonNullable<ProcedureStep['evidence']>; evidence: InspectionView['evidence']; editable: boolean }) {
  return (
    <div className="space-y-2">
      {kinds.map((req) => {
        const have = evidence.filter((e) => e.kind === req.kind);
        return (
          <div key={req.kind} className="space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              {req.kind === 'PHOTO' ? <Camera className="h-3.5 w-3.5" aria-hidden /> : <FileText className="h-3.5 w-3.5" aria-hidden />}
              {req.label} {req.minCount > 0 && <span className={have.length >= req.minCount ? 'text-ok' : 'text-slate-500'}>({have.length}/{req.minCount})</span>}
            </p>
            {have.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {have.map((e) =>
                  e.mimeType.startsWith('image/') ? (
                    <a key={e.id} href={`/evidence/${e.id}`} target="_blank" rel="noreferrer" title={`SHA-256 ${e.sha256}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- evidence served through the authenticated route, not the image optimiser */}
                      <img src={`/evidence/${e.id}`} alt={`${req.label} (${fmtDate(e.capturedAt)})`} className="h-20 w-20 rounded-md border border-line object-cover" />
                    </a>
                  ) : (
                    <a key={e.id} href={`/evidence/${e.id}`} className="rounded-md border border-line px-2 py-1 text-xs underline" title={`SHA-256 ${e.sha256}`}>{e.mimeType} · {(e.sizeBytes / 1024).toFixed(0)} kB</a>
                  ),
                )}
              </div>
            )}
            {editable && (
              <ActionForm action={uploadEvidence.bind(null, recordId, step.key, req.kind as 'PHOTO' | 'DOCUMENT')} submitLabel="Upload" submitClassName={smallGhost} className="flex flex-wrap items-center gap-2">
                <input
                  type="file"
                  name="file"
                  required
                  accept={req.kind === 'PHOTO' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,image/jpeg,image/png'}
                  capture={req.kind === 'PHOTO' ? 'environment' : undefined}
                  className="text-xs"
                />
              </ActionForm>
            )}
          </div>
        );
      })}
    </div>
  );
}
