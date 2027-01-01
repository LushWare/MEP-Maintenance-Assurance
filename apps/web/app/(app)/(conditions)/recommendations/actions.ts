'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
const done = (id: string, message: string): ActionState => {
  revalidatePath('/recommendations');
  revalidatePath(`/recommendations/${id}`);
  return { ok: true, message };
};

export async function decide(id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/recommendations/${id}/decision`, { method: 'POST', body: { decision, comment: text(form, 'comment') || undefined } });
  return r.ok ? done(id, decision === 'APPROVED' ? 'Approved' : 'Rejected') : { ok: false, message: r.message };
}

export async function requestInspection(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ inspection: { id: string }; work: { ok: boolean; reason: string } }>(`/api/assurance/v1/recommendations/${id}/inspection-request`, {
    method: 'POST', body: { comment: text(form, 'comment'), requirementKey: text(form, 'requirementKey') || undefined },
  });
  if (!r.ok) return { ok: false, message: r.message };
  return done(id, `Inspection requested${r.data.work.ok ? '' : ` (${r.data.work.reason})`}`);
}

export async function setPriority(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/recommendations/${id}/priority`, { method: 'POST', body: { priority: text(form, 'priority'), reason: text(form, 'reason') } });
  return r.ok ? done(id, 'Priority set') : { ok: false, message: r.message };
}

export async function linkRequirement(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/recommendations/${id}/requirement`, { method: 'POST', body: { requirementKey: text(form, 'requirementKey') } });
  return r.ok ? done(id, 'Requirement linked') : { ok: false, message: r.message };
}

export async function issue(recommendationId: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ record: { recordNumber: string }; simulation: boolean }>('/api/assurance/v1/records', { method: 'POST', body: { recommendationId } });
  if (!r.ok) {
    const gaps = (r.details as { gaps?: { key: string }[] } | undefined)?.gaps;
    return { ok: false, message: gaps?.length ? `${r.message}: ${gaps.map((g) => g.key).join(', ')}` : r.message };
  }
  revalidatePath('/records');
  return done(recommendationId, `Record ${r.data.record.recordNumber} opened${r.data.simulation ? ' (simulation: procedure not approved)' : ''}`);
}

export async function raiseRecommendation(_: ActionState, form: FormData): Promise<ActionState> {
  const body = {
    assetId: text(form, 'assetId'),
    anomalyId: text(form, 'anomalyId') || undefined,
    componentId: text(form, 'componentId') || undefined,
    outcome: text(form, 'outcome'),
    requirementKey: text(form, 'requirementKey') || undefined,
    title: text(form, 'title'),
    explanation: text(form, 'explanation'),
    priority: text(form, 'priority') || undefined,
    priorityReason: text(form, 'priorityReason') || undefined,
    knowledgeAnswerId: text(form, 'knowledgeAnswerId') || undefined,
  };
  const r = await api<{ id: string }>('/api/assurance/v1/recommendations', { method: 'POST', body });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/recommendations');
  redirect(`/recommendations/${r.data.id}`);
}

export async function saveRecommendationPolicy(_: ActionState, form: FormData): Promise<ActionState> {
  let document: unknown;
  try { document = JSON.parse(text(form, 'document') || '{}'); } catch { return { ok: false, message: 'The policy is not valid JSON' }; }
  const r = await api('/api/assurance/v1/recommendation-policy', { method: 'POST', body: { document, changeNote: text(form, 'changeNote') } });
  if (!r.ok) {
    const issues = (r.details as { issues?: string[] } | undefined)?.issues;
    return { ok: false, message: issues?.length ? `${r.message}: ${issues.join('; ')}` : r.message };
  }
  revalidatePath('/recommendations/policy');
  return { ok: true, message: 'Policy version saved' };
}

/** Builds the recommendation policy document from the plain form on the policy page. */
export async function saveRecommendationPolicyFromForm(_: ActionState, form: FormData): Promise<ActionState> {
  const on = (k: string) => form.get(k) === 'on';
  const timeframes: Record<string, number> = {};
  for (const p of ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY']) {
    const h = Number(text(form, `due.${p}`));
    if (text(form, `due.${p}`) && Number.isFinite(h) && h > 0) timeframes[p] = Math.round(h * 3600);
  }
  const document = {
    outcomeBySeverity: { INFO: text(form, 'outcome.INFO'), WARNING: text(form, 'outcome.WARNING'), CRITICAL: text(form, 'outcome.CRITICAL') },
    lowConfidenceOutcome: text(form, 'lowConfidenceOutcome'),
    escalateCriticalOnCriticalEquipment: on('escalateCriticalOnCriticalEquipment'),
    inspectRecurringConditions: on('inspectRecurringConditions'),
    instrumentation: on('instrumentation') ? 'PROPOSE' : 'NONE',
    priority: { raiseOnDeterioration: on('raiseOnDeterioration'), raiseOnRecurrence: on('raiseOnRecurrence'), redundancyLowersPriority: on('redundancyLowersPriority') },
    ...(Object.keys(timeframes).length ? { timeframes } : {}),
    ...(on('autoApproveEscalation') ? { autoApprove: ['CRITICAL_ESCALATION'] } : {}),
  };
  const r = await api<{ version?: number }>('/api/assurance/v1/recommendation-policy', { method: 'POST', body: { document, changeNote: text(form, 'changeNote') } });
  if (!r.ok) {
    const issues = (r.details as { issues?: string[] } | undefined)?.issues;
    return { ok: false, message: issues?.length ? `${r.message}: ${issues.join('; ')}` : r.message };
  }
  revalidatePath('/recommendations/policy');
  return { ok: true, message: 'Saved. It applies to suggestions made from now on.' };
}
