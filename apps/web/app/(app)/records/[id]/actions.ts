'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const base = (id: string) => `/api/assurance/v1/records/${encodeURIComponent(id)}`;
const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === 'string' ? v : '';
};

function refresh(id: string) {
  revalidatePath(`/records/${id}`);
  revalidatePath(`/records/${id}/inspection`);
  revalidatePath('/records');
}

async function post(id: string, path: string, body: unknown, done: string): Promise<ActionState> {
  const r = await api(`${base(id)}${path}`, { method: 'POST', body });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(id);
  return { ok: true, message: done };
}

export async function startInspection(id: string): Promise<ActionState> {
  return post(id, '/inspection/start', {}, 'Inspection started');
}

export async function respond(id: string, stepKey: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ findingRaised: { defect: string; escalate: boolean } | null }>(`${base(id)}/inspection/responses`, {
    method: 'POST',
    body: {
      stepKey,
      completed: str(form, 'completed') === 'true',
      value: str(form, 'value') || undefined,
      notes: str(form, 'notes') || undefined,
      clientMutationId: str(form, 'cmid'),
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(id);
  const f = r.data.findingRaised;
  if (f?.escalate) return { ok: false, message: `${f.defect} finding raised: stop work and escalate to the supervisor` };
  return { ok: true, message: f ? `Saved; ${f.defect} finding raised` : 'Saved' };
}

export async function measure(id: string, stepKey: string, unit: string, _: ActionState, form: FormData): Promise<ActionState> {
  const value = Number(str(form, 'value'));
  if (str(form, 'value').trim() === '' || !Number.isFinite(value)) return { ok: false, message: 'Enter a number' };
  const u = str(form, 'uncertainty').trim();
  const at = str(form, 'measuredAt');
  return post(
    id,
    '/inspection/measurements',
    {
      stepKey,
      value,
      unit,
      uncertainty: u === '' ? undefined : Number(u),
      method: str(form, 'method'),
      measuredAt: at ? new Date(at).toISOString() : undefined,
      operatingConditionConfirmed: form.get('operatingConditionConfirmed') === 'on' ? true : undefined,
      clientMutationId: str(form, 'cmid'),
    },
    'Measurement recorded',
  );
}

export async function captureTelemetry(id: string, stepKey: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ measurement: { value: number; unit: string; sampleCount: number } }>(`${base(id)}/inspection/measurements/telemetry`, {
    method: 'POST',
    body: { stepKey, operatingConditionConfirmed: form.get('operatingConditionConfirmed') === 'on' ? true : undefined, clientMutationId: str(form, 'cmid') },
  });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(id);
  return { ok: true, message: `Captured ${+r.data.measurement.value.toFixed(4)} ${r.data.measurement.unit} from ${r.data.measurement.sampleCount} samples` };
}

export async function addFinding(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return post(id, '/inspection/findings', { stepKey: str(form, 'stepKey'), defect: str(form, 'defect'), description: str(form, 'description') }, 'Finding raised');
}

export async function resolveFinding(id: string, findingId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/findings/${encodeURIComponent(findingId)}/resolve`, { method: 'POST', body: { note: str(form, 'note') } });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(id);
  return { ok: true, message: 'Finding resolved' };
}

export async function uploadEvidence(id: string, stepKey: string, kind: 'PHOTO' | 'DOCUMENT', _: ActionState, form: FormData): Promise<ActionState> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: 'Choose a file' };
  if (file.size > 10 * 1024 * 1024) return { ok: false, message: 'File larger than 10 MB' };
  const contentBase64 = Buffer.from(await file.arrayBuffer()).toString('base64');
  return post(id, '/inspection/evidence', { stepKey, kind, mimeType: file.type || 'application/octet-stream', contentBase64 }, 'Evidence added');
}

export async function signOff(id: string, stepKey: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (form.get('confirm') !== 'on') return { ok: false, message: 'Tick the statement to sign' };
  return post(id, '/inspection/sign-off', { stepKey, confirm: true }, 'Signed');
}

export async function submitInspection(id: string): Promise<ActionState> {
  const r = await api<{ verificationStatus: string; outcomeStatus: string }>(`${base(id)}/inspection/submit`, { method: 'POST', body: {} });
  if (!r.ok) {
    const d = r.details as { missingSteps?: string[]; missingEvidence?: string[] } | undefined;
    const parts = [d?.missingSteps?.length ? `steps: ${d.missingSteps.join(', ')}` : '', d?.missingEvidence?.length ? `evidence: ${d.missingEvidence.join(', ')}` : ''].filter(Boolean);
    return { ok: false, message: parts.length ? `${r.message} (${parts.join('; ')})` : r.message };
  }
  refresh(id);
  return { ok: true, message: `Submitted: verification ${r.data.verificationStatus.replaceAll('_', ' ')}, outcome ${r.data.outcomeStatus.replaceAll('_', ' ')}` };
}

export async function review(id: string, decision: 'VERIFY' | 'REJECT' | 'RETURN', _: ActionState, form: FormData): Promise<ActionState> {
  const note = str(form, 'note').trim();
  return post(id, '/verification/review', { decision, note: note || undefined }, decision === 'VERIFY' ? 'Verified' : decision === 'REJECT' ? 'Rejected' : 'Returned to the technician');
}

export async function reevaluate(id: string): Promise<ActionState> {
  const r = await api<{ evaluated: boolean; outcome?: string; reason?: string }>(`${base(id)}/verification/evaluate`, { method: 'POST', body: {} });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(id);
  return r.data.evaluated ? { ok: true, message: `Re-evaluated: ${r.data.outcome?.replaceAll('_', ' ')}` } : { ok: false, message: r.data.reason ?? 'Not evaluated' };
}

export async function engineeringReview(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return post(id, '/verification/engineering-review', { resolution: str(form, 'resolution'), justification: str(form, 'justification') }, 'Engineering review recorded');
}
