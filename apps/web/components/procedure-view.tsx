import { AlertTriangle, CalendarDays, Camera, ClipboardCheck, FileText, Gauge, ListChecks, ListTodo, PenLine, ScanLine, ShieldAlert, Type } from 'lucide-react';
import type { ReactNode } from 'react';
import { STATUS_LABEL, type ProcDoc, type ProcStep } from '@/lib/procedure-types';
import { Badge } from './ui';

export function ProcedureStatus({ status }: { status: string }) {
  return <Badge status={status} label={STATUS_LABEL[status] ?? status} />;
}

const STEP_ICON: Record<string, ReactNode> = {
  SAFETY_GATE: <ShieldAlert aria-hidden className="h-4 w-4 text-bad" />,
  MEASUREMENT: <Gauge aria-hidden className="h-4 w-4 text-brand" />,
  PHOTO: <Camera aria-hidden className="h-4 w-4 text-soft" />,
  SIGNOFF: <PenLine aria-hidden className="h-4 w-4 text-soft" />,
  SELECTION: <ListChecks aria-hidden className="h-4 w-4 text-soft" />,
  TEXT: <Type aria-hidden className="h-4 w-4 text-soft" />,
  MULTI_SELECT: <ListTodo aria-hidden className="h-4 w-4 text-soft" />,
  DATE: <CalendarDays aria-hidden className="h-4 w-4 text-soft" />,
  SCAN: <ScanLine aria-hidden className="h-4 w-4 text-soft" />,
  FILE: <FileText aria-hidden className="h-4 w-4 text-soft" />,
};

function fieldHint(step: ProcStep): string | null {
  switch (step.stepType) {
    case 'DATE': return step.dateMode === 'DATETIME' ? 'Answer: a date and time' : 'Answer: a date';
    case 'SCAN': return `Scan a ${step.scan?.format === 'QR' ? 'QR code' : step.scan?.format === 'BARCODE' ? 'barcode' : 'QR code or barcode'}${step.scan?.mustMatch === 'ASSET_TAG' ? ' that must identify this asset' : ''}`;
    case 'FILE': return 'Attach a file (PDF or image)';
    case 'MULTI_SELECT': return `Choose all that apply${step.minSelections && step.minSelections > 1 ? ` (at least ${step.minSelections})` : ''}`;
    default: return null;
  }
}

/** One step as a technician would see it in the inspection form. */
export function StepView({ step, showCondition = true }: { step: ProcStep; showCondition?: boolean }) {
  return (
    <li className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {STEP_ICON[step.stepType] ?? <ClipboardCheck aria-hidden className="h-4 w-4 text-soft" />}
        <span className="font-medium">{step.title}</span>
        <span className="font-mono text-[11px] text-muted">{step.key}</span>
        {step.required ? <span className="text-[11px] text-muted">required</span> : <span className="text-[11px] text-muted">optional</span>}
        {step.safetyCritical && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-bad"><AlertTriangle aria-hidden className="h-3 w-3" /> safety critical</span>}
        {showCondition && step.condition && <span className="text-[11px] text-muted">only when {step.condition.option} is {step.condition.in.join(' or ')}</span>}
        {step.showWhen && <span className="text-[11px] text-muted">only if {step.showWhen.stepKey} is answered {step.showWhen.in.join(' or ')}</span>}
      </div>
      {step.instruction && <p className="mt-1 whitespace-pre-line text-sm text-soft">{step.instruction}</p>}
      {fieldHint(step) && <p className="mt-1 text-xs text-muted">{fieldHint(step)}</p>}
      {step.options && <p className="mt-1 text-xs text-muted">Choose: {step.options.map((o) => `${o.label}${o.defect && o.defect !== 'NONE' ? ` (${o.defect.toLowerCase()} defect)` : ''}`).join(' · ')}</p>}
      {step.measurement && (
        <p className="mt-1 text-xs text-muted">
          Measure <span className="font-mono">{step.measurement.measurementKey}</span> in {step.measurement.unit} ({step.measurement.phase}, {step.measurement.methods.join(' / ')})
          {step.measurement.parameterKey ? <> · parameter <span className="font-mono">{step.measurement.parameterKey}</span></> : null}
          {step.measurement.operatingCondition ? <> · {step.measurement.operatingCondition}</> : null}
        </p>
      )}
      {step.evidence?.length ? <p className="mt-1 text-xs text-muted">Evidence: {step.evidence.map((e) => `${e.label || e.kind} (${e.kind.toLowerCase()} × ${e.minCount})`).join(' · ')}</p> : null}
      {step.onDefect && <p className="mt-1 text-xs text-muted">On defect: {step.onDefect.replaceAll('_', ' ').toLowerCase()}</p>}
    </li>
  );
}

export function ProcedureDocumentView({ doc }: { doc: ProcDoc }) {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-soft">{doc.objective}</p>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <Meta label="Equipment" value={doc.equipmentTypes.join(', ')} />
          <Meta label="Components" value={(doc.componentTypes ?? []).join(', ')} />
          <Meta label="Requirements" value={doc.requirementKeys.join(', ')} />
          <Meta label="Competency" value={doc.competency.join('; ')} />
          <Meta label="Tools" value={doc.tools.map((t) => `${t.label}${t.calibrationRequired ? ' (calibrated)' : ''}`).join('; ')} />
          <Meta label="Duration" value={doc.estimatedDurationMinutes ? `${doc.estimatedDurationMinutes} min` : ''} />
        </dl>
      </div>
      <div className="rounded-lg border border-bad/30 bg-bad/5 p-3 text-sm">
        <div className="font-medium">Safety</div>
        <p className="text-soft">Isolation {doc.safety.isolationRequired ? 'required' : 'not required'} · LOTO {doc.safety.lockoutTagoutRequired ? 'required' : 'not required'}{doc.safety.permitsRequired?.length ? ` · permits: ${doc.safety.permitsRequired.join(', ')}` : ''}</p>
        <p className="text-soft">Hazards: {doc.safety.hazards.join('; ')}</p>
        <p className="text-soft">PPE: {doc.safety.ppe.join('; ')}</p>
      </div>
      {doc.sections.map((s) => (
        <section key={s.key}>
          <h3 className="mb-2 text-sm font-semibold">{s.title} <span className="text-xs font-normal text-muted">{s.phase}{s.condition ? ` · only when ${s.condition.option} is ${s.condition.in.join(' or ')}` : ''}{s.showWhen ? ` · only if ${s.showWhen.stepKey} is answered ${s.showWhen.in.join(' or ')}` : ''}</span></h3>
          <ol className="space-y-2">{s.steps.map((st) => <StepView key={st.key} step={st} />)}</ol>
        </section>
      ))}
      <section>
        <h3 className="mb-2 text-sm font-semibold">Acceptance Criteria</h3>
        <ul className="space-y-1 text-sm">
          {doc.acceptanceCriteria.map((c) => <li key={c.criterionKey}><span className="font-mono text-xs text-muted">{c.criterionKey}</span> {c.label} <span className="text-xs text-muted">{c.kind} · {c.significance}</span></li>)}
        </ul>
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Verification</h3>
        <p className="text-sm text-soft">Supervisor review {doc.verification.supervisorReviewRequired ? 'required' : 'not required'} · engineering review {doc.verification.engineeringReview.replaceAll('_', ' ').toLowerCase()}</p>
      </section>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd>{value || '—'}</dd>
    </div>
  );
}
