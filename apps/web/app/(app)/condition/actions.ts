'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

export async function acknowledge(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/anomalies/${id}/acknowledge`, { method: 'POST', body: { comment: String(form.get('comment') ?? '') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/condition');
  revalidatePath(`/condition/anomalies/${id}`);
  return { ok: true, message: 'Acknowledged' };
}

export async function review(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const outcome = String(form.get('outcome') ?? '');
  const notes = String(form.get('notes') ?? '').trim();
  const r = await api(`/api/monitoring/v1/anomalies/${id}/review`, { method: 'POST', body: { outcome, notes: notes || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/condition');
  revalidatePath(`/condition/anomalies/${id}`);
  return { ok: true, message: outcome === 'FALSE_POSITIVE' ? 'Recorded as a false positive' : 'Review recorded' };
}

// Phase 4 M6: a person resolves the anomaly by maintenance, after observed recovery and verification.
export async function resolveByMaintenance(id: string, sessionId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const note = String(form.get('note') ?? '').trim();
  const r = await api(`/api/monitoring/v1/anomalies/${id}/resolve-by-maintenance`, { method: 'POST', body: { sessionId, note } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/condition');
  revalidatePath(`/condition/anomalies/${id}`);
  return { ok: true, message: 'Resolved by maintenance' };
}

const num = (form: FormData, k: string) => {
  const v = String(form.get(k) ?? '').trim();
  return v === '' ? undefined : Number(v);
};

/** A new version of the post-maintenance monitoring policy. Every value is entered by an engineer. */
export async function proposePostMaintenancePolicy(_: ActionState, form: FormData): Promise<ActionState> {
  let byEquipmentType: unknown;
  const raw = String(form.get('byEquipmentType') ?? '').trim();
  if (raw) {
    try { byEquipmentType = JSON.parse(raw); } catch { return { ok: false, message: 'Equipment-type overrides must be JSON' }; }
  }
  const minutes = (k: string) => { const v = num(form, k); return v === undefined ? undefined : Math.round(v * 60); };
  const share = num(form, 'minEvaluablePercent');
  const document = {
    observationWindowSeconds: minutes('observationWindowMinutes'),
    minEvaluations: num(form, 'minEvaluations'),
    minEvaluableShare: share === undefined ? undefined : share / 100,
    recurrenceWindowSeconds: minutes('recurrenceWindowMinutes'),
    ...(byEquipmentType ? { byEquipmentType } : {}),
  };
  const r = await api('/api/monitoring/v1/post-maintenance/policy', { method: 'POST', body: { document, changeNote: String(form.get('changeNote') ?? '') } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/condition/post-maintenance');
  return { ok: true, message: 'Proposed: a second HVAC engineer approves it' };
}

export async function decidePostMaintenancePolicy(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const decision = String(form.get('decision') ?? '');
  const comment = String(form.get('comment') ?? '').trim();
  const r = await api(`/api/monitoring/v1/post-maintenance/policy/${id}/decision`, { method: 'POST', body: { decision, comment: comment || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/condition/post-maintenance');
  return { ok: true, message: decision === 'APPROVED' ? 'Approved' : 'Rejected' };
}
