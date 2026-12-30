'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
const json = (form: FormData, k: string): { ok: true; value: Record<string, unknown> } | { ok: false; message: string } => {
  try {
    const v = JSON.parse(text(form, k) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? { ok: true, value: v } : { ok: false, message: 'The document must be a JSON object' };
  } catch (e) {
    return { ok: false, message: `Not valid JSON: ${(e as Error).message}` };
  }
};
const problems = (r: { message: string; details?: unknown }) => {
  const p = (r.details as { problems?: string[] } | undefined)?.problems;
  return p?.length ? `${r.message}: ${p.join('; ')}` : r.message;
};

export async function saveReviewPolicy(_: ActionState, form: FormData): Promise<ActionState> {
  const doc = json(form, 'document');
  if (!doc.ok) return doc;
  const r = await api('/api/assurance/v1/outcome-assurance/review-policy', { method: 'POST', body: { document: doc.value, changeNote: text(form, 'changeNote') } });
  if (!r.ok) return { ok: false, message: problems(r) };
  revalidatePath('/assurance/review-policy');
  return { ok: true, message: 'Saved: applies to outcomes reviewed from now on' };
}

// ------------------------------------------------------------------ acceptance criteria

const criteriaDone = (message: string): ActionState => {
  revalidatePath('/acceptance-criteria');
  return { ok: true, message };
};

export async function createCriteriaSet(setId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const doc = json(form, 'document');
  if (!doc.ok) return doc;
  const body = { document: doc.value, changeNote: text(form, 'changeNote'), effectiveFrom: text(form, 'effectiveFrom') || undefined, effectiveTo: text(form, 'effectiveTo') || undefined };
  const r = await api(setId ? `/api/assurance/v1/acceptance-criteria-sets/${encodeURIComponent(setId)}/versions` : '/api/assurance/v1/acceptance-criteria-sets', { method: 'POST', body });
  return r.ok ? criteriaDone('Draft saved') : { ok: false, message: problems(r) };
}

export async function criteriaAction(versionId: string, action: 'submit' | 'APPROVED' | 'REJECTED' | 'retire', _: ActionState, form: FormData): Promise<ActionState> {
  const v = encodeURIComponent(versionId);
  const r = action === 'submit'
    ? await api(`/api/assurance/v1/acceptance-criteria-sets/versions/${v}/submit`, { method: 'POST' })
    : action === 'retire'
      ? await api(`/api/assurance/v1/acceptance-criteria-sets/versions/${v}/retire`, { method: 'POST', body: { reason: text(form, 'reason') } })
      : await api(`/api/assurance/v1/acceptance-criteria-sets/versions/${v}/decision`, { method: 'POST', body: { decision: action, comment: text(form, 'comment') || undefined } });
  return r.ok ? criteriaDone({ submit: 'Submitted for review', APPROVED: 'Approved', REJECTED: 'Rejected', retire: 'Retired' }[action]) : { ok: false, message: problems(r) };
}

// ------------------------------------------------------------------ context priority policy

export async function proposeContextPolicy(_: ActionState, form: FormData): Promise<ActionState> {
  const doc = json(form, 'document');
  if (!doc.ok) return doc;
  const r = await api('/api/asset/v1/context-priority-policies', { method: 'POST', body: { document: doc.value, changeNote: text(form, 'changeNote') } });
  if (!r.ok) return { ok: false, message: problems(r) };
  revalidatePath('/context-policy');
  return { ok: true, message: 'Proposed: another person decides it' };
}

export async function decideContextPolicy(id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/context-priority-policies/${encodeURIComponent(id)}/decision`, { method: 'POST', body: { decision, comment: text(form, 'comment') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/context-policy');
  return { ok: true, message: decision === 'APPROVED' ? 'Approved: in force now' : 'Rejected' };
}
