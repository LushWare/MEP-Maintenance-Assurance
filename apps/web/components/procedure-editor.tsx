'use client';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type ReactNode } from 'react';
import type { SaveResult } from '@/app/(app)/(engineering)/procedures/actions';
import {
  DEFECTS, ENGINEERING_REVIEW, EVIDENCE_KINDS, MEASUREMENT_PHASES, METHODS, ON_DEFECT, PHASES, QUANTITIES, STEP_TYPES,
  CHOICE_TYPES, type AnswerCondition, type Condition, type Issue, type ProcDoc, type ProcSection, type ProcStep,
} from '@/lib/procedure-types';
import { buttonCls, ghostButtonCls, inputCls, smallGhostCls } from './styles';

type Tab = 'general' | 'safety' | 'steps' | 'criteria' | 'references' | 'json';
const TABS: { key: Tab; label: string }[] = [
  { key: 'general', label: 'General' },
  { key: 'safety', label: 'Safety and tools' },
  { key: 'steps', label: 'Sections and steps' },
  { key: 'criteria', label: 'Acceptance and verification' },
  { key: 'references', label: 'Sources' },
  { key: 'json', label: 'JSON' },
];

const lines = (v: string[] | undefined) => (v ?? []).join('\n');
const toLines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
const csv = (v: string[] | undefined) => (v ?? []).join(', ');
const toCsv = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const move = <T,>(arr: T[], i: number, d: -1 | 1): T[] => {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const out = [...arr];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
};
const nextKey = (base: string, taken: string[]) => {
  let i = 1;
  while (taken.includes(`${base}_${i}`)) i++;
  return `${base}_${i}`;
};

/**
 * Structured editor for a draft procedure version. It edits the document in the browser and
 * saves it whole; the assurance service checks every save against the schema, the equipment
 * templates and the catalogue, and the issues are shown here.
 */
export function ProcedureEditor({
  versionId, initial, initialIssues, initialChangeNote, save, configurationOptions,
}: {
  versionId: string;
  initial: ProcDoc;
  initialIssues: Issue[];
  initialChangeNote: string;
  save: (id: string, json: string, changeNote: string) => Promise<SaveResult>;
  configurationOptions: { key: string; values: string[] }[];
}) {
  const router = useRouter();
  const [doc, setDoc] = useState<ProcDoc>(() => clone(initial));
  const [saved, setSaved] = useState(() => JSON.stringify(initial));
  const [note, setNote] = useState(initialChangeNote);
  const [savedNote, setSavedNote] = useState(initialChangeNote);
  const [issues, setIssues] = useState<Issue[]>(initialIssues);
  const [tab, setTab] = useState<Tab>('general');
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const json = useMemo(() => JSON.stringify(doc), [doc]);
  const dirty = json !== saved || note !== savedNote;

  const update = (fn: (d: ProcDoc) => void) => setDoc((d) => { const n = clone(d); fn(n); return n; });
  const onSave = () => start(async () => {
    const r = await save(versionId, json, note);
    setStatus({ ok: r.ok, message: r.message });
    if (r.ok) {
      setSaved(json);
      setSavedNote(note);
      if (r.issues) setIssues(r.issues);
      router.refresh();
    }
  });

  const errors = issues.filter((i) => i.level === 'ERROR');
  const warnings = issues.filter((i) => i.level === 'WARNING');
  const stepKeys = doc.sections.flatMap((s) => s.steps.map((st) => st.key));

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface/95 px-3 py-2 backdrop-blur">
        <button type="button" onClick={onSave} disabled={pending || !dirty} className={buttonCls}>{pending ? 'Saving…' : 'Save draft'}</button>
        <span className="text-xs text-muted">{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
        <span className={`text-xs ${errors.length ? 'text-bad' : 'text-ok'}`}>{errors.length} error(s)</span>
        <span className="text-xs text-warn">{warnings.length} warning(s)</span>
        {status && <span role="status" className={`text-sm ${status.ok ? 'text-ok' : 'text-bad'}`}>{status.message}</span>}
      </div>

      {issues.length > 0 && (
        <details className="rounded-xl border border-line p-3 text-sm" open={errors.length > 0}>
          <summary className="cursor-pointer font-medium">Checks ({errors.length} errors, {warnings.length} warnings, as of the last save)</summary>
          <ul className="mt-2 space-y-1">
            {issues.map((i, n) => (
              <li key={n} className={i.level === 'ERROR' ? 'text-bad' : 'text-warn'}><span className="font-mono text-xs">{i.path || '/'}</span> {i.message}</li>
            ))}
          </ul>
        </details>
      )}

      <nav className="flex flex-wrap gap-1 border-b border-line" aria-label="Editor sections">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-current={tab === t.key ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.key ? 'border-brand font-medium text-brand' : 'border-transparent text-soft hover:text-ink'}`}>
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'general' && (
        <div className="grid gap-4 md:grid-cols-2">
          <F label="Title"><input className={inputCls} value={doc.title} onChange={(e) => update((d) => { d.title = e.target.value; })} /></F>
          <F label="Estimated duration (minutes)" hint="Planning estimate; leave empty if unknown">
            <input className={inputCls} type="number" min={1} value={doc.estimatedDurationMinutes ?? ''} onChange={(e) => update((d) => { d.estimatedDurationMinutes = e.target.value ? Number(e.target.value) : null; })} />
          </F>
          <div className="md:col-span-2"><F label="Objective"><textarea className={inputCls} rows={3} value={doc.objective} onChange={(e) => update((d) => { d.objective = e.target.value; })} /></F></div>
          <F label="Equipment types" hint="Comma separated, e.g. AHU"><input className={inputCls} value={csv(doc.equipmentTypes)} onChange={(e) => update((d) => { d.equipmentTypes = toCsv(e.target.value); })} /></F>
          <F label="Component types" hint="Comma separated, from the template"><input className={inputCls} value={csv(doc.componentTypes)} onChange={(e) => update((d) => { d.componentTypes = toCsv(e.target.value); if (!d.componentTypes.length) delete d.componentTypes; })} /></F>
          <F label="Requirements fulfilled" hint="Requirement keys, comma separated"><input className={inputCls} value={csv(doc.requirementKeys)} onChange={(e) => update((d) => { d.requirementKeys = toCsv(e.target.value); })} /></F>
          <F label="Competency" hint="One per line"><textarea className={inputCls} rows={3} value={lines(doc.competency)} onChange={(e) => update((d) => { d.competency = toLines(e.target.value); })} /></F>
          <label className="flex items-start gap-2 text-sm md:col-span-2">
            <input type="checkbox" className="mt-1" checked={doc.illustrative} onChange={(e) => update((d) => { d.illustrative = e.target.checked; })} />
            <span><strong>Illustrative.</strong> Platform content is an example. Clear this only when the procedure is your organisation&apos;s engineering content, written or checked against the cited sources. A version cannot be submitted while it is illustrative.</span>
          </label>
        </div>
      )}

      {tab === 'safety' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <Check label="Isolation required" checked={doc.safety.isolationRequired} onChange={(v) => update((d) => { d.safety.isolationRequired = v; })} />
            <Check label="Lockout/tagout required" checked={!!doc.safety.lockoutTagoutRequired} onChange={(v) => update((d) => { d.safety.lockoutTagoutRequired = v; })} />
            <Check label="Site rules apply" checked={!!doc.safety.siteRulesApply} onChange={(v) => update((d) => { d.safety.siteRulesApply = v; })} />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <F label="Hazards" hint="One per line"><textarea className={inputCls} rows={4} value={lines(doc.safety.hazards)} onChange={(e) => update((d) => { d.safety.hazards = toLines(e.target.value); })} /></F>
            <F label="Precautions" hint="One per line"><textarea className={inputCls} rows={4} value={lines(doc.safety.precautions)} onChange={(e) => update((d) => { d.safety.precautions = toLines(e.target.value); })} /></F>
            <F label="PPE" hint="One per line"><textarea className={inputCls} rows={3} value={lines(doc.safety.ppe)} onChange={(e) => update((d) => { d.safety.ppe = toLines(e.target.value); })} /></F>
            <F label="Permits required" hint="One per line"><textarea className={inputCls} rows={3} value={lines(doc.safety.permitsRequired)} onChange={(e) => update((d) => { d.safety.permitsRequired = toLines(e.target.value); })} /></F>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">Tools and Instruments</h3>
              <button type="button" className={smallGhostCls} onClick={() => update((d) => { d.tools.push({ key: nextKey('tool', d.tools.map((t) => t.key)), label: '', calibrationRequired: false }); })}><Plus className="h-3.5 w-3.5" /> Tool</button></div>
            <div className="space-y-2">
              {doc.tools.map((t, i) => (
                <div key={i} className="grid items-center gap-2 md:grid-cols-[10rem,1fr,auto,auto]">
                  <input className={inputCls} value={t.key} placeholder="key" onChange={(e) => update((d) => { d.tools[i]!.key = e.target.value; })} />
                  <input className={inputCls} value={t.label} placeholder="Label" onChange={(e) => update((d) => { d.tools[i]!.label = e.target.value; })} />
                  <Check label="Calibrated" checked={t.calibrationRequired} onChange={(v) => update((d) => { d.tools[i]!.calibrationRequired = v; })} />
                  <IconBtn label="Remove tool" onClick={() => update((d) => { d.tools.splice(i, 1); })}><Trash2 className="h-4 w-4" /></IconBtn>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'steps' && (
        <div className="space-y-4">
          {doc.sections.map((sec, si) => (
            <SectionEditor key={si} sec={sec} index={si} count={doc.sections.length} options={configurationOptions} toolKeys={doc.tools.map((t) => t.key)} allStepKeys={stepKeys}
              choices={choiceSteps(doc)} firstPos={doc.sections.slice(0, si).reduce((n, s) => n + s.steps.length, 0)}
              onChange={(fn) => update((d) => fn(d.sections[si]!))}
              onMove={(dir) => update((d) => { d.sections = move(d.sections, si, dir); })}
              onRemove={() => update((d) => { d.sections.splice(si, 1); })} />
          ))}
          <button type="button" className={ghostButtonCls} onClick={() => update((d) => {
            const key = nextKey('section', d.sections.map((s) => s.key));
            d.sections.push({ key, title: 'New section', phase: 'INSPECTION', steps: [{ key: nextKey('step', stepKeys), title: 'New step', instruction: '', stepType: 'CHECK', required: true }] });
          })}><Plus className="h-4 w-4" /> Section</button>
        </div>
      )}

      {tab === 'criteria' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <Check label="Supervisor review required" checked={doc.verification.supervisorReviewRequired} onChange={(v) => update((d) => { d.verification.supervisorReviewRequired = v; })} />
            <F label="Engineering review">
              <select className={inputCls} value={doc.verification.engineeringReview} onChange={(e) => update((d) => { d.verification.engineeringReview = e.target.value; })}>{ENGINEERING_REVIEW.map((x) => <option key={x}>{x}</option>)}</select>
            </F>
            <F label="Post-maintenance telemetry window setting" hint="Setting key from the template, optional">
              <input className={inputCls} value={doc.verification.postTelemetryWindowSetting ?? ''} onChange={(e) => update((d) => { if (e.target.value) d.verification.postTelemetryWindowSetting = e.target.value; else delete d.verification.postTelemetryWindowSetting; })} />
            </F>
          </div>
          <JsonPart label="Acceptance criteria" hint="Each criterion names measurements, steps, limit levels or settings by key, never a number. See doc 06 for the kinds." value={doc.acceptanceCriteria}
            onApply={(v) => update((d) => { d.acceptanceCriteria = v as ProcDoc['acceptanceCriteria']; })} />
          <JsonPart label="OEM values required" hint="Specification fields that must be recorded and verified for the asset before the procedure is issued." value={doc.oemValuesRequired ?? []}
            onApply={(v) => update((d) => { if ((v as unknown[]).length) d.oemValuesRequired = v as unknown[]; else delete d.oemValuesRequired; })} />
          <JsonPart label="Materials" value={doc.materials ?? []} onApply={(v) => update((d) => { if ((v as unknown[]).length) d.materials = v as unknown[]; else delete d.materials; })} />
          <JsonPart label="Triggers" hint="When the procedure is used: kind and rule key." value={doc.triggers ?? []} onApply={(v) => update((d) => { if ((v as unknown[]).length) d.triggers = v as unknown[]; else delete d.triggers; })} />
        </div>
      )}

      {tab === 'references' && (
        <div className="space-y-3">
          <p className="text-sm text-muted">Cite the documents this procedure rests on by their reference key (Engineering knowledge → Documents). Every cited document must be APPROVED before the version can be approved.</p>
          {doc.references.map((r, i) => (
            <div key={i} className="grid items-center gap-2 md:grid-cols-[1fr,1fr,1fr,auto]">
              <input className={inputCls} placeholder="Reference key" value={r.referenceKey} onChange={(e) => update((d) => { d.references[i]!.referenceKey = e.target.value; })} />
              <input className={inputCls} placeholder="Section / page" value={r.section ?? ''} onChange={(e) => update((d) => { if (e.target.value) d.references[i]!.section = e.target.value; else delete d.references[i]!.section; })} />
              <input className={inputCls} placeholder="Note" value={r.note ?? ''} onChange={(e) => update((d) => { if (e.target.value) d.references[i]!.note = e.target.value; else delete d.references[i]!.note; })} />
              <IconBtn label="Remove source" onClick={() => update((d) => { d.references.splice(i, 1); })}><Trash2 className="h-4 w-4" /></IconBtn>
            </div>
          ))}
          <button type="button" className={smallGhostCls} onClick={() => update((d) => { d.references.push({ referenceKey: '' }); })}><Plus className="h-3.5 w-3.5" /> Source</button>
        </div>
      )}

      {tab === 'json' && <JsonPart label="Whole document" hint="Edit anything the forms do not cover. Key, version and status are set by the server." value={doc} rows={30} onApply={(v) => setDoc(v as ProcDoc)} />}

      <F label="Change note" hint="What changed and why. Required to submit.">
        <textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </F>
    </div>
  );
}

/** Choice steps (SELECTION, MULTI_SELECT) in document order: what answer conditions can refer to. */
type Choice = { key: string; title: string; values: string[]; pos: number };
function choiceSteps(doc: ProcDoc): Choice[] {
  return doc.sections.flatMap((s) => s.steps).map((s, pos) => ({ s, pos }))
    .filter(({ s }) => CHOICE_TYPES.includes(s.stepType))
    .map(({ s, pos }) => ({ key: s.key, title: s.title, values: (s.options ?? []).map((o) => o.value).filter(Boolean), pos }));
}

function SectionEditor({
  sec, index, count, options, toolKeys, allStepKeys, choices, firstPos, onChange, onMove, onRemove,
}: {
  sec: ProcSection; index: number; count: number; options: { key: string; values: string[] }[]; toolKeys: string[]; allStepKeys: string[]; choices: Choice[]; firstPos: number;
  onChange: (fn: (s: ProcSection) => void) => void; onMove: (d: -1 | 1) => void; onRemove: () => void;
}) {
  return (
    <section className="rounded-xl border border-line p-4">
      <div className="mb-3 grid items-end gap-2 md:grid-cols-[10rem,1fr,12rem,auto]">
        <F label="Section key"><input className={inputCls} value={sec.key} onChange={(e) => onChange((s) => { s.key = e.target.value; })} /></F>
        <F label="Title"><input className={inputCls} value={sec.title} onChange={(e) => onChange((s) => { s.title = e.target.value; })} /></F>
        <F label="Phase"><select className={inputCls} value={sec.phase} onChange={(e) => onChange((s) => { s.phase = e.target.value; })}>{PHASES.map((x) => <option key={x}>{x}</option>)}</select></F>
        <div className="flex gap-1">
          <IconBtn label="Move section up" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp className="h-4 w-4" /></IconBtn>
          <IconBtn label="Move section down" disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown className="h-4 w-4" /></IconBtn>
          <IconBtn label="Remove section" onClick={onRemove}><Trash2 className="h-4 w-4" /></IconBtn>
        </div>
      </div>
      <ConditionEditor value={sec.condition} options={options} onChange={(c) => onChange((s) => { if (c) s.condition = c; else delete s.condition; })} />
      <AnswerConditionEditor value={sec.showWhen} choices={choices.filter((c) => c.pos < firstPos)} onChange={(c) => onChange((s) => { if (c) s.showWhen = c; else delete s.showWhen; })} />
      <div className="mt-3 space-y-2">
        {sec.steps.map((st, i) => (
          <StepEditor key={i} step={st} index={i} count={sec.steps.length} options={options} toolKeys={toolKeys} choices={choices.filter((c) => c.pos < firstPos + i)}
            onChange={(fn) => onChange((s) => fn(s.steps[i]!))}
            onMove={(d) => onChange((s) => { s.steps = move(s.steps, i, d); })}
            onRemove={() => onChange((s) => { s.steps.splice(i, 1); })} />
        ))}
        <button type="button" className={smallGhostCls} onClick={() => onChange((s) => { s.steps.push({ key: nextKey('step', allStepKeys), title: 'New step', instruction: '', stepType: 'CHECK', required: true }); })}>
          <Plus className="h-3.5 w-3.5" /> Step
        </button>
      </div>
    </section>
  );
}

function StepEditor({
  step, index, count, options, toolKeys, choices, onChange, onMove, onRemove,
}: {
  step: ProcStep; index: number; count: number; options: { key: string; values: string[] }[]; toolKeys: string[]; choices: Choice[];
  onChange: (fn: (s: ProcStep) => void) => void; onMove: (d: -1 | 1) => void; onRemove: () => void;
}) {
  const m = step.measurement;
  return (
    <details className="rounded-lg border border-line bg-inset/40 p-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
        <span className="font-mono text-xs text-muted">{step.key}</span>
        <span className="font-medium">{step.title || '(untitled)'}</span>
        <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-soft">{step.stepType}</span>
        {step.required && <span className="text-[11px] text-muted">required</span>}
        {step.condition && <span className="text-[11px] text-muted">when {step.condition.option} ∈ {step.condition.in.join('/')}</span>}
        {step.showWhen && <span className="text-[11px] text-muted">if {step.showWhen.stepKey} = {step.showWhen.in.join('/')}</span>}
      </summary>
      <div className="mt-3 space-y-3">
        <div className="grid gap-2 md:grid-cols-[10rem,1fr,12rem]">
          <F label="Step key"><input className={inputCls} value={step.key} onChange={(e) => onChange((s) => { s.key = e.target.value; })} /></F>
          <F label="Title"><input className={inputCls} value={step.title} onChange={(e) => onChange((s) => { s.title = e.target.value; })} /></F>
          <F label="Type">
            <select className={inputCls} value={step.stepType} onChange={(e) => onChange((s) => {
              s.stepType = e.target.value;
              if (CHOICE_TYPES.includes(s.stepType) && !s.options) s.options = [{ value: 'ok', label: 'OK', defect: 'NONE' }, { value: 'defect', label: 'Defect found', defect: 'MINOR' }];
              if (!CHOICE_TYPES.includes(s.stepType)) delete s.options;
              if (s.stepType !== 'MULTI_SELECT') delete s.minSelections;
              if (s.stepType !== 'DATE') delete s.dateMode;
              if (s.stepType !== 'SCAN') delete s.scan;
              if (s.stepType === 'MEASUREMENT' && !s.measurement) s.measurement = { measurementKey: s.key, quantity: 'dimensionless', unit: '', phase: 'DURING', methods: ['MANUAL_INSTRUMENT'] };
            })}>{STEP_TYPES.map((x) => <option key={x}>{x}</option>)}</select>
          </F>
        </div>
        <F label="Instruction"><textarea className={inputCls} rows={3} value={step.instruction} onChange={(e) => onChange((s) => { s.instruction = e.target.value; })} /></F>
        <div className="flex flex-wrap items-center gap-4">
          <Check label="Required" checked={step.required} onChange={(v) => onChange((s) => { s.required = v; })} />
          <Check label="Safety critical" checked={!!step.safetyCritical} onChange={(v) => onChange((s) => { if (v) s.safetyCritical = true; else delete s.safetyCritical; })} />
          <label className="flex items-center gap-2 text-sm">On defect
            <select className={`${inputCls} w-auto`} value={step.onDefect ?? ''} onChange={(e) => onChange((s) => { if (e.target.value) s.onDefect = e.target.value; else delete s.onDefect; })}>
              <option value="">—</option>{ON_DEFECT.map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
          <div className="ml-auto flex gap-1">
            <IconBtn label="Move step up" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp className="h-4 w-4" /></IconBtn>
            <IconBtn label="Move step down" disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown className="h-4 w-4" /></IconBtn>
            <IconBtn label="Remove step" onClick={onRemove}><Trash2 className="h-4 w-4" /></IconBtn>
          </div>
        </div>
        <ConditionEditor value={step.condition} options={options} onChange={(c) => onChange((s) => { if (c) s.condition = c; else delete s.condition; })} />
        <AnswerConditionEditor value={step.showWhen} choices={choices} onChange={(c) => onChange((s) => { if (c) s.showWhen = c; else delete s.showWhen; })} />

        {step.stepType === 'DATE' && (
          <label className="flex items-center gap-2 text-sm">Answer
            <select className={`${inputCls} w-auto`} value={step.dateMode ?? 'DATE'} onChange={(e) => onChange((s) => { if (e.target.value === 'DATETIME') s.dateMode = 'DATETIME'; else delete s.dateMode; })}>
              <option value="DATE">a date</option><option value="DATETIME">a date and time</option>
            </select>
          </label>
        )}
        {step.stepType === 'SCAN' && (
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2">Code
              <select className={`${inputCls} w-auto`} value={step.scan?.format ?? 'ANY'} onChange={(e) => onChange((s) => { s.scan = { ...(s.scan ?? {}), format: e.target.value }; })}>
                <option value="ANY">QR code or barcode</option><option value="QR">QR code</option><option value="BARCODE">barcode</option>
              </select>
            </label>
            <Check label="Must identify the asset (its tag)" checked={step.scan?.mustMatch === 'ASSET_TAG'} onChange={(v) => onChange((s) => {
              s.scan = { ...(s.scan ?? {}) };
              if (v) s.scan.mustMatch = 'ASSET_TAG'; else delete s.scan.mustMatch;
            })} />
          </div>
        )}
        {step.stepType === 'MULTI_SELECT' && (
          <label className="flex items-center gap-2 text-sm">At least
            <input type="number" min={1} className={`${inputCls} w-20`} value={step.minSelections ?? 1} onChange={(e) => onChange((s) => { const n = Math.max(1, Number(e.target.value) || 1); if (n === 1) delete s.minSelections; else s.minSelections = n; })} />
            option(s) chosen to complete the step
          </label>
        )}

        {CHOICE_TYPES.includes(step.stepType) && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">Options</div>
            {(step.options ?? []).map((o, i) => (
              <div key={i} className="grid items-center gap-2 md:grid-cols-[10rem,1fr,9rem,auto]">
                <input className={inputCls} value={o.value} placeholder="value" onChange={(e) => onChange((s) => { s.options![i]!.value = e.target.value; })} />
                <input className={inputCls} value={o.label} placeholder="Label" onChange={(e) => onChange((s) => { s.options![i]!.label = e.target.value; })} />
                <select className={inputCls} value={o.defect ?? ''} onChange={(e) => onChange((s) => { if (e.target.value) s.options![i]!.defect = e.target.value; else delete s.options![i]!.defect; })}>
                  <option value="">no defect level</option>{DEFECTS.map((x) => <option key={x}>{x}</option>)}
                </select>
                <IconBtn label="Remove option" onClick={() => onChange((s) => { s.options!.splice(i, 1); })}><Trash2 className="h-4 w-4" /></IconBtn>
              </div>
            ))}
            <button type="button" className={smallGhostCls} onClick={() => onChange((s) => { (s.options ??= []).push({ value: '', label: '' }); })}><Plus className="h-3.5 w-3.5" /> Option</button>
          </div>
        )}

        {m && (
          <div className="grid gap-2 rounded-lg border border-line p-3 md:grid-cols-3">
            <F label="Measurement key"><input className={inputCls} value={m.measurementKey} onChange={(e) => onChange((s) => { s.measurement!.measurementKey = e.target.value; })} /></F>
            <F label="Parameter" hint="Template parameter key; the unit must match"><input className={inputCls} value={m.parameterKey ?? ''} onChange={(e) => onChange((s) => { if (e.target.value) s.measurement!.parameterKey = e.target.value; else delete s.measurement!.parameterKey; })} /></F>
            <F label="Unit"><input className={inputCls} value={m.unit} onChange={(e) => onChange((s) => { s.measurement!.unit = e.target.value; })} /></F>
            <F label="Quantity"><select className={inputCls} value={m.quantity} onChange={(e) => onChange((s) => { s.measurement!.quantity = e.target.value; })}>{QUANTITIES.map((x) => <option key={x}>{x}</option>)}</select></F>
            <F label="Phase"><select className={inputCls} value={m.phase} onChange={(e) => onChange((s) => { s.measurement!.phase = e.target.value; })}>{MEASUREMENT_PHASES.map((x) => <option key={x}>{x}</option>)}</select></F>
            <F label="Instrument">
              <select className={inputCls} value={m.instrumentToolKey ?? ''} onChange={(e) => onChange((s) => { if (e.target.value) s.measurement!.instrumentToolKey = e.target.value; else delete s.measurement!.instrumentToolKey; })}>
                <option value="">—</option>{toolKeys.map((k) => <option key={k}>{k}</option>)}
              </select>
            </F>
            <div className="md:col-span-2">
              <div className="mb-1 text-xs font-medium text-muted">Methods</div>
              <div className="flex flex-wrap gap-3">
                {METHODS.map((x) => (
                  <Check key={x} label={x} checked={m.methods.includes(x)} onChange={(v) => onChange((s) => {
                    const set = new Set(s.measurement!.methods);
                    if (v) set.add(x); else set.delete(x);
                    s.measurement!.methods = METHODS.filter((k) => set.has(k));
                  })} />
                ))}
              </div>
            </div>
            <F label="Operating condition" hint="Text, e.g. 'fan at normal operating speed'"><input className={inputCls} value={m.operatingCondition ?? ''} onChange={(e) => onChange((s) => { if (e.target.value) s.measurement!.operatingCondition = e.target.value; else delete s.measurement!.operatingCondition; })} /></F>
          </div>
        )}

        <div className="space-y-2">
          <div className="text-xs font-medium text-muted">Evidence</div>
          {(step.evidence ?? []).map((ev, i) => (
            <div key={i} className="grid items-center gap-2 md:grid-cols-[9rem,6rem,1fr,auto]">
              <select className={inputCls} value={ev.kind} onChange={(e) => onChange((s) => { s.evidence![i]!.kind = e.target.value; })}>{EVIDENCE_KINDS.map((x) => <option key={x}>{x}</option>)}</select>
              <input className={inputCls} type="number" min={1} value={ev.minCount} onChange={(e) => onChange((s) => { s.evidence![i]!.minCount = Math.max(1, Number(e.target.value) || 1); })} />
              <input className={inputCls} value={ev.label} placeholder="What it shows" onChange={(e) => onChange((s) => { s.evidence![i]!.label = e.target.value; })} />
              <IconBtn label="Remove evidence" onClick={() => onChange((s) => { s.evidence!.splice(i, 1); if (!s.evidence!.length) delete s.evidence; })}><Trash2 className="h-4 w-4" /></IconBtn>
            </div>
          ))}
          <button type="button" className={smallGhostCls} onClick={() => onChange((s) => { (s.evidence ??= []).push({ kind: 'PHOTO', minCount: 1, label: '' }); })}><Plus className="h-3.5 w-3.5" /> Evidence</button>
        </div>
      </div>
    </details>
  );
}

/** showWhen: the step or section applies only when an earlier choice step is answered so. */
function AnswerConditionEditor({ value, choices, onChange }: { value?: AnswerCondition; choices: Choice[]; onChange: (c: AnswerCondition | undefined) => void }) {
  const ctl = choices.find((c) => c.key === value?.stepKey);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-xs text-muted">Only if the answer to</span>
      <select className={`${inputCls} w-auto max-w-xs`} value={value?.stepKey ?? ''} onChange={(e) => {
        const c = choices.find((x) => x.key === e.target.value);
        onChange(c && c.values.length ? { stepKey: c.key, in: [c.values[0]!] } : undefined);
      }}>
        <option value="">(any answer: always shown)</option>
        {choices.map((c) => <option key={c.key} value={c.key}>{c.title} ({c.key})</option>)}
        {value && !ctl && <option value={value.stepKey}>{value.stepKey} (not an earlier choice step)</option>}
      </select>
      {value && <span className="text-xs text-muted">is</span>}
      {value && (ctl?.values ?? value.in).map((v) => (
        <label key={v} className="flex items-center gap-1">
          <input type="checkbox" checked={value.in.includes(v)} onChange={(e) => {
            const set = new Set(value.in);
            if (e.target.checked) set.add(v); else set.delete(v);
            onChange(set.size ? { stepKey: value.stepKey, in: [...set] } : undefined);
          }} /> {v}
        </label>
      ))}
    </div>
  );
}

function ConditionEditor({ value, options, onChange }: { value?: Condition; options: { key: string; values: string[] }[]; onChange: (c: Condition | undefined) => void }) {
  const opt = options.find((o) => o.key === value?.option);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-xs text-muted">Only when</span>
      <select className={`${inputCls} w-auto`} value={value?.option ?? ''} onChange={(e) => {
        const o = options.find((x) => x.key === e.target.value);
        onChange(o ? { option: o.key, in: [o.values[0]!] } : undefined);
      }}>
        <option value="">always</option>
        {options.map((o) => <option key={o.key} value={o.key}>{o.key}</option>)}
        {value && !opt && <option value={value.option}>{value.option} (unknown)</option>}
      </select>
      {value && (opt?.values ?? value.in).map((v) => (
        <label key={v} className="flex items-center gap-1">
          <input type="checkbox" checked={value.in.includes(v)} onChange={(e) => {
            const set = new Set(value.in);
            if (e.target.checked) set.add(v); else set.delete(v);
            onChange(set.size ? { option: value.option, in: [...set] } : undefined);
          }} /> {v}
        </label>
      ))}
    </div>
  );
}

function JsonPart({ label, hint, value, onApply, rows = 12 }: { label: string; hint?: string; value: unknown; onApply: (v: unknown) => void; rows?: number }) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [error, setError] = useState<string | null>(null);
  const current = JSON.stringify(value, null, 2);
  const changed = text !== current;
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold">{label}</h3>
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </div>
      <textarea className={`${inputCls} font-mono text-xs`} rows={rows} value={text} spellCheck={false} onChange={(e) => { setText(e.target.value); setError(null); }} />
      <div className="mt-1 flex items-center gap-2">
        <button type="button" className={smallGhostCls} disabled={!changed} onClick={() => {
          try { const v: unknown = JSON.parse(text); onApply(v); setText(JSON.stringify(v, null, 2)); setError(null); } catch (e) { setError((e as Error).message); }
        }}>Apply</button>
        <button type="button" className={smallGhostCls} disabled={!changed} onClick={() => { setText(current); setError(null); }}>Reset</button>
        {error && <span className="text-xs text-bad">{error}</span>}
        {changed && !error && <span className="text-xs text-warn">Not applied</span>}
      </div>
    </div>
  );
}

function F({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line text-soft hover:bg-inset hover:text-ink disabled:opacity-40">
      {children}
    </button>
  );
}
