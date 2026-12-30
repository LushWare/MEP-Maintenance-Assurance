'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
const done = (id: string, message: string): ActionState => {
  revalidatePath(`/records/${id}`);
  revalidatePath(`/records/${id}/outcome`);
  revalidatePath('/assurance');
  return { ok: true, message };
};
const base = (id: string) => `/api/assurance/v1/outcome-assurance/records/${encodeURIComponent(id)}`;

export async function decideOutcome(id: string, kind: 'APPROVE' | 'REJECT' | 'OVERRIDE' | 'REQUEST_MEASUREMENTS' | 'AMEND', _: ActionState, form: FormData): Promise<ActionState> {
  const measurements = text(form, 'measurements').split(',').map((k) => k.trim()).filter(Boolean).map((measurementKey) => ({ measurementKey }));
  const body = {
    kind,
    reason: text(form, 'reason') || undefined,
    explanation: text(form, 'explanation') || undefined,
    finalOutcome: text(form, 'finalOutcome') || undefined,
    measurements: kind === 'REQUEST_MEASUREMENTS' ? measurements : undefined,
    note: text(form, 'note') || undefined,
  };
  const r = await api(`${base(id)}/decisions`, { method: 'POST', body });
  const label = { APPROVE: 'Approved', REJECT: 'Rejected', OVERRIDE: 'Override recorded (the automated result is kept beside it)', REQUEST_MEASUREMENTS: 'Measurements requested', AMEND: 'Amendment added' }[kind];
  return r.ok ? done(id, label) : { ok: false, message: r.message };
}

export async function finalizeOutcome(id: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ finalOutcome: string | null; assuranceStatus: string; followUpRecommendationId: string | null }>(`${base(id)}/finalize`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  return done(id, `Finalized: ${r.data.finalOutcome ?? 'cancelled'} (${r.data.assuranceStatus})${r.data.followUpRecommendationId ? '; follow-up recommendation raised' : ''}`);
}

export async function reopenOutcome(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ followUpRecommendationId: string | null }>(`${base(id)}/reopen`, { method: 'POST', body: { reason: text(form, 'reason') } });
  return r.ok ? done(id, `Reopened${r.data.followUpRecommendationId ? '; follow-up recommendation raised' : ''}`) : { ok: false, message: r.message };
}

export async function areaCheck(id: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ restoration: { status: string } }>(`${base(id)}/area-check`, { method: 'POST' });
  return r.ok ? done(id, `Area condition: ${r.data.restoration.status.replaceAll('_', ' ').toLowerCase()}`) : { ok: false, message: r.message };
}

export async function closeException(recordId: string, exceptionId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/outcome-assurance/exceptions/${encodeURIComponent(exceptionId)}/close`, { method: 'POST', body: { status: text(form, 'status'), resolution: text(form, 'resolution') } });
  return r.ok ? done(recordId, 'Exception closed') : { ok: false, message: r.message };
}

export async function followUpMeasurement(recordId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const value = Number(text(form, 'value'));
  const r = await api('/api/assurance/v1/records/' + encodeURIComponent(recordId) + '/inspection/follow-up-measurements', {
    method: 'POST',
    body: {
      stepKey: text(form, 'stepKey'), value, unit: text(form, 'unit'), method: text(form, 'method') || 'MANUAL_INSTRUMENT',
      measuredAt: text(form, 'measuredAt') ? new Date(text(form, 'measuredAt')).toISOString() : new Date().toISOString(),
      requestDecisionId: text(form, 'requestDecisionId') || undefined, clientMutationId: crypto.randomUUID(),
    },
  });
  return r.ok ? done(recordId, 'Follow-up measurement recorded; the outcome was re-evaluated') : { ok: false, message: r.message };
}
