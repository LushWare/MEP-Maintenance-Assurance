'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, CloudOff, FileText, PenLine, RefreshCw, ScanLine, ShieldAlert, Wifi } from 'lucide-react';
import { ActionForm } from '@/components/action-form';
import { Badge, Card, fmtDate, inputCls, smallButtonCls, smallGhostCls } from '@/components/ui';
import { formActivity } from '@/lib/form-activity';
import type { Activity, AnswerValue, InspectionView, ProcedureStep, Section, SyncItemResult } from '@/lib/inspection-types';
import { base64, deviceId, dequeue, enqueue, QUEUE_EVENT, queued, uuid, type QueuedItem, type QueuedType } from '@/lib/offline-queue';
import { captureTelemetry, signOff, syncInspection } from '../actions';

type Inputs = NonNullable<InspectionView['inputs']>;
type Evidence = InspectionView['evidence'];

const PHASE_LABEL: Record<string, string> = {
  PREPARATION: 'Preparation', PRE_MEASUREMENT: 'Measure before', INSPECTION: 'Inspect', EXECUTION: 'Do the work', POST_MEASUREMENT: 'Measure after', CLOSE_OUT: 'Close out',
};
const METHOD_LABEL: Record<string, string> = { MANUAL_INSTRUMENT: 'Hand-held instrument', BMS_READING: 'BMS reading', VFD_READING: 'VFD display', TELEMETRY_WINDOW: 'Telemetry' };
const OFFLINE_KEY = 'mep-assurance-work-offline';
const MAX_FILE = 10 * 1024 * 1024;
const UPLOAD_TYPES = { PHOTO: 'image/jpeg,image/png,image/webp', DOCUMENT: 'application/pdf,image/jpeg,image/png' } as const;

type Capture = (type: QueuedType, stepKey: string, payload: Record<string, unknown>, file?: Blob) => Promise<void>;

interface Props {
  recordId: string;
  inspectionId: string;
  sections: Section[];
  inputs: Inputs;
  evidence: Evidence;
  editable: boolean;
  signOffStatement: string;
  email: string | null;
}

/**
 * The inspection form. Every answer, measurement and file goes to the device outbox first
 * (lib/offline-queue) and is sent at once when there is a connection, or later when it
 * returns; steps that depend on earlier answers show and hide as the technician answers.
 */
export function InspectionForm(props: Props) {
  const { recordId, inspectionId, sections, inputs, editable } = props;
  const router = useRouter();
  const [queue, setQueue] = useState<QueuedItem[]>([]);
  const [workOffline, setWorkOffline] = useState(false);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [problems, setProblems] = useState<SyncItemResult[]>([]);
  const flushing = useRef(false);

  const reload = useCallback(async () => setQueue(await queued(inspectionId)), [inspectionId]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    if (localStorage.getItem(OFFLINE_KEY) === '1' || !navigator.onLine) return;
    const items = await queued(inspectionId);
    if (!items.length) return;
    flushing.current = true;
    setSyncing(true);
    // Answers and measurements in one batch (in capture order), then each file on its own.
    const groups: QueuedItem[][] = [items.filter((i) => i.type !== 'EVIDENCE'), ...items.filter((i) => i.type === 'EVIDENCE').map((i) => [i])].filter((g) => g.length);
    const found: SyncItemResult[] = [];
    const notes: string[] = [];
    let sent = 0;
    try {
      for (const group of groups) {
        const batch = {
          clientBatchId: uuid(),
          deviceId: deviceId(),
          items: await Promise.all(group.map(async (i) => ({
            type: i.type, clientMutationId: i.clientMutationId, capturedAt: i.capturedAt,
            payload: i.file ? { ...i.payload, contentBase64: await base64(i.file) } : i.payload,
          }))),
        };
        let r: Awaited<ReturnType<typeof syncInspection>>;
        try {
          r = await syncInspection(recordId, batch);
        } catch {
          setNotice({ ok: false, text: 'No connection to the server: the remaining items are kept on this device and sent when the connection returns.' });
          return;
        }
        if (!r.ok) {
          setNotice({ ok: false, text: `Not sent: ${r.message}. The items are kept on this device.` });
          return;
        }
        // Every item now has a result on the server (applied, or kept in the sync batch).
        await dequeue(inspectionId, group.map((i) => i.clientMutationId));
        sent += group.length;
        found.push(...r.results.filter((x) => x.status === 'REJECTED' || x.status === 'CONFLICT'));
        notes.push(...r.results.filter((x) => x.status === 'APPLIED' && x.message).map((x) => `${x.stepKey}: ${x.message}`));
      }
      setProblems((p) => [...found, ...p].slice(0, 20));
      setNotice(found.length
        ? { ok: false, text: `${sent - found.length} of ${sent} saved; ${found.length} not applied (see below).${notes.length ? ` ${notes.join('; ')}` : ''}` }
        : { ok: !notes.some((n) => /escalate/.test(n)), text: notes.length ? `Saved. ${notes.join('; ')}` : 'Saved' });
    } finally {
      flushing.current = false;
      setSyncing(false);
      await reload();
      router.refresh();
    }
  }, [inspectionId, recordId, reload, router]);

  useEffect(() => {
    setWorkOffline(localStorage.getItem(OFFLINE_KEY) === '1');
    setOnline(navigator.onLine);
    void reload().then(() => flush());
    const onQueue = () => void reload();
    const onOnline = () => { setOnline(true); void flush(); };
    const onOffline = () => setOnline(false);
    window.addEventListener(QUEUE_EVENT, onQueue);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener(QUEUE_EVENT, onQueue);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [reload, flush]);

  const capture: Capture = useCallback(async (type, stepKey, payload, file) => {
    await enqueue({ clientMutationId: uuid(), inspectionId, recordId, type, stepKey, capturedAt: new Date().toISOString(), payload: { stepKey, ...payload }, file });
    await reload();
    await flush();
  }, [inspectionId, recordId, reload, flush]);

  const setOffline = (v: boolean) => {
    localStorage.setItem(OFFLINE_KEY, v ? '1' : '0');
    setWorkOffline(v);
    if (!v) void flush();
  };

  // What the form shows: the server's answers with this device's unsent ones on top.
  const answers = useMemo(() => {
    const out: Record<string, { completed: boolean; value: AnswerValue; queued: boolean }> = {};
    for (const [k, r] of Object.entries(inputs.responses)) out[k] = { completed: r.completed, value: r.value, queued: false };
    for (const q of queue.filter((i) => i.type === 'RESPONSE')) {
      const p = q.payload as { completed?: boolean; value?: string; values?: string[] };
      out[q.stepKey] = { completed: p.completed === true, value: p.values ?? p.value ?? null, queued: true };
    }
    for (const q of queue.filter((i) => i.type === 'MEASUREMENT')) out[q.stepKey] = { ...(out[q.stepKey] ?? { value: null }), completed: true, queued: true };
    return out;
  }, [inputs.responses, queue]);
  const activity = useMemo(() => formActivity(sections, answers), [sections, answers]);
  const offline = workOffline || !online;

  return (
    <div className="space-y-6">
      <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm ${offline ? 'border-warn/40 bg-warn/10' : 'border-line'}`}>
        <span className="flex items-center gap-2">
          {offline ? <CloudOff className="h-4 w-4 text-warn" aria-hidden /> : <Wifi className="h-4 w-4 text-ok" aria-hidden />}
          {offline ? (workOffline ? 'Working offline' : 'No connection') : syncing ? 'Sending…' : 'Online'}
          {' · '}
          {queue.length ? <strong>{queue.length} item{queue.length === 1 ? '' : 's'} saved on this device, not yet sent</strong> : 'everything is sent'}
        </span>
        {editable && (
          <span className="flex items-center gap-2">
            {queue.length > 0 && !offline && <button type="button" className={smallGhostCls} onClick={() => void flush()} disabled={syncing}><RefreshCw className="h-3.5 w-3.5" aria-hidden /> Send now</button>}
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={workOffline} onChange={(e) => setOffline(e.target.checked)} /> Work offline</label>
          </span>
        )}
      </div>
      {offline && editable && (
        <p className="-mt-4 text-xs text-soft">
          Answers, measurements, photos and files are kept on this device and sent when you are back online. Keep this page open (or come back to it) on this device.
          Telemetry capture and sign-off need a connection.
        </p>
      )}
      {notice && <p role="status" className={`-mt-3 text-sm ${notice.ok ? 'text-ok' : 'text-bad'}`}>{notice.text}</p>}
      {problems.length > 0 && (
        <Card title="Not applied">
          <ul className="space-y-1 text-sm">
            {problems.map((x) => (
              <li key={x.clientMutationId}><Badge status={x.status === 'CONFLICT' ? 'WARNING' : 'CRITICAL'} label={x.status.toLowerCase()} /> <span className="font-medium">{x.stepKey}</span> ({fmtDate(x.capturedAt)}): {x.message}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">These items are kept in the record&apos;s sync history but did not change the inspection. Enter them again if they are still right.</p>
        </Card>
      )}

      {sections.map((section) => {
        const sa = activity.sections[section.key];
        return (
          <Card key={section.key} title={<>{section.title} <span className="ml-2 text-xs font-normal text-muted">{PHASE_LABEL[section.phase] ?? section.phase}</span></>}>
            {sa && !sa.active ? <NotApplicable activity={sa} /> : (
              <ol className="space-y-4">
                {section.steps.map((step) => {
                  const a = activity.steps[step.key];
                  if (a && !a.active) return <li key={step.key} id={`step-${step.key}`} className="rounded-lg border border-dashed border-line px-4 py-2 text-sm text-muted"><span className="font-medium text-soft">{step.title}</span> · <NotApplicable activity={a} inline /></li>;
                  return (
                    <StepCard key={step.key} {...props} step={step} capture={capture} offline={offline}
                      queue={queue.filter((q) => q.stepKey === step.key)} answer={answers[step.key]} evidence={props.evidence.filter((e) => e.stepKey === step.key)} />
                  );
                })}
              </ol>
            )}
          </Card>
        );
      })}
    </div>
  );
}

function NotApplicable({ activity, inline = false }: { activity: Extract<Activity, { active: false }>; inline?: boolean }) {
  const text = activity.undetermined ? activity.reason : `Does not apply: ${activity.reason}`;
  return inline ? <span>{text}</span> : <p className="text-sm text-muted">{text}</p>;
}

/** Hides its children while this device still has unsent input for the inspection. */
export function SentGuard({ inspectionId, children, what }: { inspectionId: string; children: ReactNode; what: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () => void queued(inspectionId).then((q) => setN(q.length));
    load();
    window.addEventListener(QUEUE_EVENT, load);
    return () => window.removeEventListener(QUEUE_EVENT, load);
  }, [inspectionId]);
  if (n > 0) return <p className="text-sm text-warn">{n} item{n === 1 ? '' : 's'} on this device not yet sent: send them before you {what}.</p>;
  return <>{children}</>;
}

function StepCard({
  recordId, inspectionId, step, inputs, evidence, editable, signOffStatement, email, capture, offline, queue, answer,
}: Props & { step: ProcedureStep; capture: Capture; offline: boolean; queue: QueuedItem[]; answer?: { completed: boolean; value: AnswerValue; queued: boolean }; evidence: Evidence }) {
  const resp = inputs.responses[step.key];
  const completed = answer?.completed === true;
  const findings = inputs.findings.filter((f) => f.stepKey === step.key);
  const uploadKinds = (step.evidence ?? []).filter((e) => e.kind !== 'SIGNATURE');
  if (step.stepType === 'PHOTO' && !uploadKinds.some((e) => e.kind === 'PHOTO')) uploadKinds.push({ kind: 'PHOTO', minCount: 0, label: 'Photo' });
  if (step.stepType === 'FILE' && !uploadKinds.some((e) => e.kind === 'DOCUMENT')) uploadKinds.push({ kind: 'DOCUMENT', minCount: 1, label: 'File' });
  const safety = step.safetyCritical || step.stepType === 'SAFETY_GATE';
  const answerText = answer?.value !== null && answer?.value !== undefined ? display(step, answer.value) : null;

  return (
    <li id={`step-${step.key}`} className={`scroll-mt-6 rounded-lg border p-4 ${safety ? 'border-warn/40 bg-warn/10' : 'border-line'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            {safety && <ShieldAlert className="h-4 w-4 text-warn" aria-label="Safety-critical" />}
            {step.title}
          </h3>
          <p className="mt-1 whitespace-pre-line text-sm text-soft">{step.instruction}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!step.required && <Badge status="NEUTRAL" label="optional" />}
          {answer?.queued && <Badge status="WARNING" label="on this device" title="Saved on this device; not yet sent" />}
          <Badge status={completed ? 'APPROVED' : 'NEUTRAL'} label={completed ? 'done' : 'not done'} />
        </div>
      </div>
      {(answerText || (resp && resp.revision > 0)) && (
        <p className="mt-1 text-xs text-muted">
          {answerText && <>Answer: <span className="font-medium text-soft">{answerText}</span>{resp && resp.revision > 0 && !answer?.queued ? ' · ' : ''}</>}
          {resp && resp.revision > 0 && !answer?.queued && <>revision {resp.revision} · {fmtDate(resp.respondedAt)}{resp.notes ? ` · ${resp.notes}` : ''}</>}
        </p>
      )}

      <div className="mt-3 space-y-3">
        {step.stepType === 'MEASUREMENT' && step.measurement && (
          <MeasurementBlock recordId={recordId} step={step} current={inputs.measurements[step.measurement.measurementKey]} queued={queue.filter((q) => q.type === 'MEASUREMENT')} editable={editable} offline={offline} capture={capture} />
        )}
        {editable && <AnswerInput step={step} answer={answer} notes={resp?.notes ?? ''} capture={capture} />}
        {uploadKinds.length > 0 && (
          <EvidenceBlock step={step} kinds={uploadKinds} evidence={evidence} queued={queue.filter((q) => q.type === 'EVIDENCE')} editable={editable} capture={capture} />
        )}
        {step.stepType === 'SIGNOFF' && (
          <div className="space-y-2">
            {evidence.filter((e) => e.kind === 'SIGNATURE').map((e) => (
              <p key={e.id} className="flex items-center gap-1.5 text-xs text-soft"><PenLine className="h-3.5 w-3.5" aria-hidden /> Signed {fmtDate(e.capturedAt)} · <a className="underline" href={`/evidence/${e.id}`}>attestation</a> · <span className="font-mono">{e.sha256.slice(0, 12)}…</span></p>
            ))}
            {editable && !completed && (offline ? <p className="text-xs text-warn">Signing needs a connection: it binds your signature to everything recorded on the server.</p> : (
              <SentGuard inspectionId={inspectionId} what="sign">
                <ActionForm action={signOff.bind(null, recordId, step.key)} submitLabel={`Sign as ${email ?? 'me'}`} submitClassName={smallButtonCls} className="space-y-2">
                  <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" required className="mt-1" /> <span>{signOffStatement}</span></label>
                </ActionForm>
              </SentGuard>
            ))}
          </div>
        )}
        {findings.length > 0 && (
          <ul className="space-y-1">
            {findings.map((f) => (
              <li key={f.id} className="flex items-center gap-2 text-xs">
                <Badge status={f.resolved ? 'APPROVED' : f.defect === 'MINOR' ? 'WARNING' : 'CRITICAL'} label={f.resolved ? `${f.defect} resolved` : `${f.defect} finding`} />
                <span>{f.description}</span>
              </li>
            ))}
            {step.onDefect === 'STOP_AND_ESCALATE' && findings.some((f) => !f.resolved) && <li className="text-xs font-medium text-bad">Stop work and escalate to the maintenance supervisor.</li>}
          </ul>
        )}
      </div>
    </li>
  );
}

function display(step: ProcedureStep, value: AnswerValue): string {
  const label = (v: string) => step.options?.find((o) => o.value === v)?.label ?? v;
  if (Array.isArray(value)) return value.map(label).join(', ');
  if (step.stepType === 'DATE' && step.dateMode === 'DATETIME' && typeof value === 'string') return new Date(value).toLocaleString();
  return label(String(value));
}

/** "2026-05-01T14:30" (local) for a datetime-local input, from an ISO instant. */
function localInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function useSubmit(capture: Capture) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (fn: (f: FormData) => { type: QueuedType; stepKey: string; payload: Record<string, unknown>; file?: Blob } | string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const r = fn(new FormData(form));
    if (typeof r === 'string') return setError(r);
    setError(null);
    setBusy(true);
    try { await capture(r.type, r.stepKey, r.payload, r.file); form.reset(); } finally { setBusy(false); }
  };
  return { busy, error, submit };
}

const str = (f: FormData, k: string) => { const v = f.get(k); return typeof v === 'string' ? v.trim() : ''; };

function AnswerInput({ step, answer, notes, capture }: { step: ProcedureStep; answer?: { completed: boolean; value: AnswerValue }; notes: string; capture: Capture }) {
  const { busy, error, submit } = useSubmit(capture);
  const [code, setCode] = useState(typeof answer?.value === 'string' && step.stepType === 'SCAN' ? answer.value : '');
  const [scanNote, setScanNote] = useState<string | null>(null);
  const k = step.key;
  const respond = (payload: Record<string, unknown>) => ({ type: 'RESPONSE' as const, stepKey: k, payload });
  const button = (label: string, cls = smallButtonCls) => <button type="submit" disabled={busy} className={cls}>{busy ? 'Saving…' : label}</button>;
  const foot = (label: string) => <div className="flex items-center gap-3">{button(label)}{error && <span role="alert" className="text-sm text-bad">{error}</span>}</div>;
  const notesInput = <input name="notes" placeholder="Notes (optional)" className={inputCls} defaultValue={notes} />;

  switch (step.stepType) {
    case 'SELECTION':
      return (
        <form onSubmit={submit((f) => (str(f, 'value') ? respond({ completed: true, value: str(f, 'value'), notes: str(f, 'notes') || undefined }) : 'Choose one of the options'))} className="space-y-2">
          <fieldset className="space-y-1">
            <legend className="sr-only">{step.title}</legend>
            {step.options?.map((o) => (
              <label key={o.value} className="flex items-center gap-2 text-sm">
                <input type="radio" name="value" value={o.value} defaultChecked={answer?.value === o.value} /> {o.label}
                {o.defect && o.defect !== 'NONE' && <Badge status={o.defect === 'MINOR' ? 'WARNING' : 'CRITICAL'} label={`${o.defect.toLowerCase()} defect`} />}
              </label>
            ))}
          </fieldset>
          {notesInput}
          {foot('Save answer')}
        </form>
      );
    case 'MULTI_SELECT': {
      const chosen = Array.isArray(answer?.value) ? answer.value : [];
      const min = step.minSelections ?? 1;
      return (
        <form onSubmit={submit((f) => {
          const values = f.getAll('values').filter((v): v is string => typeof v === 'string');
          return values.length < min ? `Choose at least ${min}` : respond({ completed: true, values, notes: str(f, 'notes') || undefined });
        })} className="space-y-2">
          <fieldset className="space-y-1">
            <legend className="text-xs text-muted">Choose all that apply{min > 1 ? ` (at least ${min})` : ''}</legend>
            {step.options?.map((o) => (
              <label key={o.value} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="values" value={o.value} defaultChecked={chosen.includes(o.value)} /> {o.label}
                {o.defect && o.defect !== 'NONE' && <Badge status={o.defect === 'MINOR' ? 'WARNING' : 'CRITICAL'} label={`${o.defect.toLowerCase()} defect`} />}
              </label>
            ))}
          </fieldset>
          {notesInput}
          {foot('Save answer')}
        </form>
      );
    }
    case 'TEXT':
      return (
        <form onSubmit={submit((f) => (step.required && !str(f, 'value') ? 'Enter the text' : respond({ completed: true, value: str(f, 'value') || undefined })))} className="space-y-2">
          <textarea name="value" rows={2} className={inputCls} defaultValue={typeof answer?.value === 'string' ? answer.value : ''} />
          {foot('Save')}
        </form>
      );
    case 'DATE': {
      const dt = step.dateMode === 'DATETIME';
      const current = typeof answer?.value === 'string' ? (dt ? localInput(answer.value) : answer.value) : '';
      return (
        <form onSubmit={submit((f) => {
          const v = str(f, 'value');
          if (!v) return dt ? 'Enter the date and time' : 'Enter the date';
          return respond({ completed: true, value: dt ? new Date(v).toISOString() : v, notes: str(f, 'notes') || undefined });
        })} className="space-y-2">
          <input name="value" type={dt ? 'datetime-local' : 'date'} className={`${inputCls} max-w-xs`} defaultValue={current} aria-label={step.title} />
          {foot('Save')}
        </form>
      );
    }
    case 'SCAN':
      return (
        <form onSubmit={submit(() => (code.trim() ? respond({ completed: true, value: code.trim() }) : 'Scan or type the code'))} className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={step.scan?.mustMatch === 'ASSET_TAG' ? 'Asset tag or label code' : 'Code'} className={`${inputCls} max-w-sm font-mono`} aria-label="Scanned code" />
            <label className={`${smallGhostCls} cursor-pointer`}>
              <ScanLine className="h-3.5 w-3.5" aria-hidden /> Scan with camera
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const read = await readCode(file);
                if (read.ok) { setCode(read.code); setScanNote(null); } else setScanNote(read.message);
              }} />
            </label>
          </div>
          {scanNote && <p className="text-xs text-warn">{scanNote}</p>}
          {step.scan?.mustMatch === 'ASSET_TAG' && <p className="text-xs text-muted">The code must identify this asset; a code of another unit is refused.</p>}
          {foot('Save')}
        </form>
      );
    case 'SAFETY_GATE':
    case 'INSTRUCTION':
    case 'CHECK':
    case 'PHOTO':
    case 'FILE':
      return answer?.completed ? (
        <form onSubmit={submit(() => respond({ completed: false }))}>{button('Mark not done', smallGhostCls)}</form>
      ) : (
        <form onSubmit={submit((f) => respond({ completed: true, notes: str(f, 'notes') || undefined }))} className="flex flex-wrap items-center gap-2">
          <input name="notes" placeholder="Notes (optional)" className={`${inputCls} max-w-sm`} />
          {button(step.stepType === 'SAFETY_GATE' ? 'Confirm in place' : 'Mark done')}
          {error && <span role="alert" className="text-sm text-bad">{error}</span>}
        </form>
      );
    default:
      return null;
  }
}

/** Reads a QR code or barcode from a photo with the browser's BarcodeDetector, where it has one. */
async function readCode(file: Blob): Promise<{ ok: true; code: string } | { ok: false; message: string }> {
  const Detector = (window as unknown as { BarcodeDetector?: new () => { detect(src: ImageBitmap): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
  if (!Detector) return { ok: false, message: 'This browser cannot read codes from the camera: type the code printed under it.' };
  try {
    const found = await new Detector().detect(await createImageBitmap(file));
    return found[0]?.rawValue ? { ok: true, code: found[0].rawValue } : { ok: false, message: 'No code found in the photo: try again closer, or type the code.' };
  } catch {
    return { ok: false, message: 'The code could not be read: type it instead.' };
  }
}

function MeasurementBlock({ recordId, step, current, queued: pending, editable, offline, capture }: {
  recordId: string; step: ProcedureStep; current: Inputs['measurements'][string] | undefined; queued: QueuedItem[]; editable: boolean; offline: boolean; capture: Capture;
}) {
  const m = step.measurement!;
  const manual = m.methods.filter((x) => x !== 'TELEMETRY_WINDOW');
  const telemetry = m.methods.includes('TELEMETRY_WINDOW') && m.parameterKey && m.telemetryWindowSeconds;
  const { busy, error, submit } = useSubmit(capture);
  const last = pending[pending.length - 1]?.payload as { value?: number; method?: string } | undefined;
  // A fresh id for the (online-only) telemetry capture each time the recorded value changes.
  const [cmid, setCmid] = useState('');
  useEffect(() => setCmid(uuid()), [current?.revision]);
  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-inset px-3 py-2 text-sm">
        {last ? (
          <><span className="text-lg font-semibold">{last.value}</span> {m.unit} <span className="ml-2 text-xs text-warn">on this device, not yet sent</span></>
        ) : current ? (
          <>
            <span className="text-lg font-semibold">{+current.value.toFixed(4)}</span> {current.unit}
            {current.uncertainty != null && <span className="text-muted"> ± {current.uncertainty}</span>}
            <span className="ml-2 text-xs text-muted">
              {METHOD_LABEL[current.method ?? ''] ?? current.method} · {fmtDate(current.measuredAt)}
              {current.sampleCount != null && ` · mean of ${current.sampleCount} samples`} · revision {current.revision}
            </span>
          </>
        ) : (
          <span className="text-muted">Not measured · {m.quantity.replaceAll('_', ' ').toLowerCase()} in {m.unit} ({m.phase === 'PRE' ? 'before the work' : m.phase === 'POST' ? 'after the work' : 'during the work'})</span>
        )}
      </div>
      {m.operatingCondition && <p className="text-xs text-soft">Measure under: <span className="font-medium">{m.operatingCondition}</span></p>}
      {editable && (
        <div className="grid gap-3 md:grid-cols-2">
          {manual.length > 0 && (
            <form onSubmit={submit((f) => {
              const raw = str(f, 'value');
              const value = Number(raw);
              if (!raw || !Number.isFinite(value)) return 'Enter a number';
              const u = str(f, 'uncertainty');
              const at = str(f, 'measuredAt');
              return {
                type: 'MEASUREMENT', stepKey: step.key,
                payload: { value, unit: m.unit, method: str(f, 'method'), uncertainty: u === '' ? undefined : Number(u), measuredAt: at ? new Date(at).toISOString() : undefined, operatingConditionConfirmed: f.get('operatingConditionConfirmed') === 'on' ? true : undefined },
              };
            })} className="space-y-2 rounded-lg border border-line p-3">
              <div className="flex items-center gap-2">
                <input name="value" type="number" step="any" required inputMode="decimal" aria-label={`Value in ${m.unit}`} className={inputCls} />
                <span className="text-sm font-medium">{m.unit}</span>
              </div>
              <select name="method" required className={inputCls} aria-label="Method">{manual.map((x) => <option key={x} value={x}>{METHOD_LABEL[x] ?? x}</option>)}</select>
              <input name="uncertainty" type="number" step="any" min={0} placeholder={`Uncertainty ± ${m.unit} (instrument, optional)`} className={inputCls} />
              <input name="measuredAt" type="datetime-local" aria-label="Measured at (default now)" className={inputCls} />
              {m.operatingCondition && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="operatingConditionConfirmed" required /> Operating condition confirmed</label>}
              <div className="flex items-center gap-3">
                <button type="submit" disabled={busy} className={smallButtonCls}>{busy ? 'Saving…' : current || last ? 'Record new value' : 'Record value'}</button>
                {error && <span role="alert" className="text-sm text-bad">{error}</span>}
              </div>
            </form>
          )}
          {telemetry && (offline ? (
            <p className="rounded-lg border border-line p-3 text-xs text-muted">Capturing from telemetry needs a connection.</p>
          ) : (
            <ActionForm action={captureTelemetry.bind(null, recordId, step.key)} submitLabel="Capture from telemetry" submitClassName={smallGhostCls} className="space-y-2 rounded-lg border border-line p-3">
              <input type="hidden" name="cmid" value={cmid} />
              <p className="text-xs text-soft">Mean of good-quality samples of <span className="font-mono">{m.parameterKey}</span> over the last {m.telemetryWindowSeconds} s.</p>
              {m.operatingCondition && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="operatingConditionConfirmed" required /> Operating condition confirmed</label>}
            </ActionForm>
          ))}
        </div>
      )}
    </div>
  );
}

function EvidenceBlock({ step, kinds, evidence, queued: pending, editable, capture }: {
  step: ProcedureStep; kinds: NonNullable<ProcedureStep['evidence']>; evidence: Evidence; queued: QueuedItem[]; editable: boolean; capture: Capture;
}) {
  const { busy, error, submit } = useSubmit(capture);
  return (
    <div className="space-y-2">
      {kinds.map((req) => {
        const have = evidence.filter((e) => e.kind === req.kind);
        const waiting = pending.filter((q) => q.payload.kind === req.kind);
        const kind = req.kind as 'PHOTO' | 'DOCUMENT';
        return (
          <div key={req.kind} className="space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              {req.kind === 'PHOTO' ? <Camera className="h-3.5 w-3.5" aria-hidden /> : <FileText className="h-3.5 w-3.5" aria-hidden />}
              {req.label} {req.minCount > 0 && <span className={have.length + waiting.length >= req.minCount ? 'text-ok' : 'text-muted'}>({have.length + waiting.length}/{req.minCount})</span>}
              {waiting.length > 0 && <span className="text-warn">· {waiting.length} on this device</span>}
            </p>
            {have.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {have.map((e) =>
                  e.mimeType.startsWith('image/') ? (
                    <a key={e.id} href={`/evidence/${e.id}`} target="_blank" rel="noreferrer" title={`SHA-256 ${e.sha256}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- evidence served through the authenticated route, not the image optimiser */}
                      <img src={`/evidence/${e.id}`} alt={`${req.label} (${fmtDate(e.capturedAt)})`} className="h-20 w-20 rounded-lg border border-line object-cover" />
                    </a>
                  ) : (
                    <a key={e.id} href={`/evidence/${e.id}`} className="rounded-lg border border-line px-2 py-1 text-xs underline" title={`SHA-256 ${e.sha256}`}>{e.mimeType} · {(e.sizeBytes / 1024).toFixed(0)} kB</a>
                  ),
                )}
              </div>
            )}
            {editable && (
              <form onSubmit={submit((f) => {
                const file = f.get('file');
                if (!(file instanceof File) || file.size === 0) return 'Choose a file';
                if (file.size > MAX_FILE) return 'File larger than 10 MB';
                return { type: 'EVIDENCE', stepKey: step.key, payload: { kind, mimeType: file.type || 'application/octet-stream' }, file };
              })} className="flex flex-wrap items-center gap-2">
                <input type="file" name="file" required accept={UPLOAD_TYPES[kind]} capture={kind === 'PHOTO' ? 'environment' : undefined} className="text-xs" />
                <button type="submit" disabled={busy} className={smallGhostCls}>{busy ? 'Saving…' : 'Add'}</button>
                {error && <span role="alert" className="text-sm text-bad">{error}</span>}
              </form>
            )}
          </div>
        );
      })}
    </div>
  );
}
