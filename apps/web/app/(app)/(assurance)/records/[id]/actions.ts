'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';
import type { SyncItemResult } from '@/lib/inspection-types';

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

export type SyncResult =
  | { ok: true; applied: number; replayed: number; rejected: number; results: SyncItemResult[] }
  | { ok: false; message: string };

/** Sends what the device captured (offline or not) to the assurance service in one batch. */
export async function syncInspection(
  id: string,
  batch: { clientBatchId: string; deviceId: string; items: { type: string; clientMutationId: string; capturedAt: string; payload: Record<string, unknown> }[] },
): Promise<SyncResult> {
  const r = await api<{ applied: number; replayed: number; rejected: number; results: SyncItemResult[] }>(`${base(id)}/inspection/sync`, { method: 'POST', body: batch });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(id);
  return { ok: true, applied: r.data.applied, replayed: r.data.replayed, rejected: r.data.rejected, results: r.data.results };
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

export async function requestClarification(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const stepKey = str(form, 'stepKey').trim();
  return post(id, '/clarifications', { question: str(form, 'question').trim(), stepKey: stepKey || undefined }, 'Question sent to the technician');
}

export async function answerClarification(id: string, clarificationId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return post(id, `/clarifications/${encodeURIComponent(clarificationId)}/answer`, { answer: str(form, 'answer').trim() }, 'Answer recorded');
}

export async function issueReport(id: string): Promise<ActionState> {
  const r = await api<{ id: string; sha256: string }>(`/api/assurance/v1/records/${encodeURIComponent(id)}/verification-report`, { method: 'POST', body: {} });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/records/${id}`);
  revalidatePath(`/records/${id}/report`);
  return { ok: true, message: `Issued, sha256 ${r.data.sha256.slice(0, 16)}…` };
}
