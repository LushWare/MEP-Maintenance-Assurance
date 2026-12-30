'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';
import type { WorkOrderDetail, WorkOrderRequestDetail } from '@/lib/types';

const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
const refresh = (recommendationId?: string | null) => {
  revalidatePath('/work-orders', 'layout');
  revalidatePath('/recommendations');
  if (recommendationId) revalidatePath(`/recommendations/${recommendationId}`);
};
/** What a request ended as after the call, in words: created, waiting for approval, failed and why. */
const requestOutcome = (r: WorkOrderRequestDetail): string => {
  if (r.status === 'CREATED') return `FSM job ${r.link?.fsmJobNumber ?? r.link?.fsmJobId ?? ''} created`;
  if (r.status === 'LINKED') return `Covered by FSM job ${r.coveredBy?.fsmJobNumber ?? r.coveredBy?.fsmJobId ?? ''}: no duplicate created`;
  if (r.status === 'PENDING_APPROVAL') return 'Waiting for a second person to approve the work order';
  if (r.status === 'QUEUED') return r.lastError ? `Queued for retry: ${r.lastError}` : 'Queued';
  if (r.status === 'FAILED') return `Creation failed: ${r.lastError ?? 'see history'}`;
  return r.status.toLowerCase().replaceAll('_', ' ');
};

export async function requestWorkOrder(recommendationId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<WorkOrderRequestDetail>('/api/assurance/v1/work-orders/requests', { method: 'POST', body: { recommendationId, comment: text(form, 'comment') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(recommendationId);
  return { ok: r.data.status !== 'FAILED', message: requestOutcome(r.data) };
}

export async function decideWorkOrderRequest(id: string, decision: 'APPROVED' | 'REJECTED', recommendationId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<WorkOrderRequestDetail>(`/api/assurance/v1/work-orders/requests/${id}/decision`, { method: 'POST', body: { decision, comment: text(form, 'comment') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(recommendationId);
  return { ok: r.data.status !== 'FAILED', message: decision === 'REJECTED' ? 'Work order rejected' : requestOutcome(r.data) };
}

export async function retryWorkOrderRequest(id: string, recommendationId: string | null, _: ActionState): Promise<ActionState> {
  const r = await api<WorkOrderRequestDetail>(`/api/assurance/v1/work-orders/requests/${id}/retry`, { method: 'POST', body: {} });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(recommendationId);
  return { ok: r.data.status !== 'FAILED', message: requestOutcome(r.data) };
}

export async function cancelWorkOrderRequest(id: string, recommendationId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/work-orders/requests/${id}/cancel`, { method: 'POST', body: { comment: text(form, 'comment') } });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(recommendationId);
  return { ok: true, message: 'Request cancelled' };
}

export async function linkExistingJob(recommendationId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<WorkOrderDetail>('/api/assurance/v1/work-orders/link', { method: 'POST', body: { recommendationId, fsmJobId: text(form, 'fsmJobId'), comment: text(form, 'comment') } });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(recommendationId);
  return { ok: true, message: `Linked FSM job ${r.data.fsmJobNumber ?? r.data.fsmJobId} (FSM says ${r.data.fsmStatus ?? 'unknown'})` };
}

export async function syncWorkOrder(linkId: string, recommendationId: string | null, _: ActionState): Promise<ActionState> {
  const r = await api<{ changes: number; error?: string; link: WorkOrderDetail }>(`/api/assurance/v1/work-orders/links/${linkId}/sync`, { method: 'POST', body: {} });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(recommendationId);
  if (r.data.error) return { ok: false, message: `FSM not reached: ${r.data.error}` };
  return { ok: true, message: `FSM says ${r.data.link.fsmStatus ?? 'unknown'}${r.data.changes ? ` (${r.data.changes} change${r.data.changes === 1 ? '' : 's'})` : ', no change'}` };
}

export async function decideFollowUp(linkId: string, recommendationId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const decision = text(form, 'decision');
  const r = await api(`/api/assurance/v1/work-orders/links/${linkId}/follow-up`, { method: 'POST', body: { decision, comment: text(form, 'comment') } });
  if (!r.ok) return { ok: false, message: r.message };
  refresh(recommendationId);
  return { ok: true, message: decision === 'NEW_WORK_ORDER' ? 'Follow-up recorded; a new work order was requested' : 'Follow-up recorded: no further work' };
}

export async function saveFsmSettings(_: ActionState, form: FormData): Promise<ActionState> {
  let document: unknown;
  try { document = JSON.parse(text(form, 'document') || '{}'); } catch { return { ok: false, message: 'The settings are not valid JSON' }; }
  const r = await api('/api/assurance/v1/fsm/settings', { method: 'POST', body: { document, changeNote: text(form, 'changeNote') } });
  if (!r.ok) {
    const issues = (r.details as { issues?: string[] } | undefined)?.issues;
    return { ok: false, message: issues?.length ? `${r.message}: ${issues.join('; ')}` : r.message };
  }
  revalidatePath('/work-orders/settings');
  return { ok: true, message: 'Settings version saved' };
}
