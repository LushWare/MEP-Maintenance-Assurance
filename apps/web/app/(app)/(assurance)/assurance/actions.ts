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

/**
 * The outcome review policy from the plain form on /assurance/review-policy: `default`, then
 * `crit.<LEVEL>` and `outcome.<RESULT>` (blank adds no rule), and two switches. The assurance
 * service still checks the document.
 */
export async function saveReviewPolicyFromForm(_: ActionState, form: FormData): Promise<ActionState> {
  const pick = (prefix: string, keys: string[]) => {
    const out: Record<string, string> = {};
    for (const k of keys) { const v = text(form, `${prefix}.${k}`); if (v) out[k] = v; }
    return out;
  };
  const document: Record<string, unknown> = {
    default: text(form, 'default') || 'SUPERVISOR',
    byCriticality: pick('crit', ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
    byOutcome: pick('outcome', ['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE']),
    autoFinalizeSuccessful: form.get('autoFinalizeSuccessful') === 'on',
    followUpOnShortfall: form.get('followUpOnShortfall') === 'on',
  };
  const r = await api('/api/assurance/v1/outcome-assurance/review-policy', { method: 'POST', body: { document, changeNote: text(form, 'changeNote') } });
  if (!r.ok) return { ok: false, message: problems(r) };
  revalidatePath('/assurance/review-policy');
  return { ok: true, message: 'Saved: applies to results reviewed from now on' };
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

/**
 * A new DRAFT set that starts as a copy of an existing set's criteria (its latest approved version,
 * else its newest), under a new title and key. The engineer then edits and submits it as usual.
 */
export async function copyCriteriaSet(_: ActionState, form: FormData): Promise<ActionState> {
  const title = text(form, 'title');
  if (title.length < 3) return { ok: false, message: 'Give the new set a name (3 characters or more)' };
  const setKey = text(form, 'setKey').toUpperCase() || title.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'SET_$1');
  const src = await api<{ versions: { status: string; document: Record<string, unknown> }[] }>(`/api/assurance/v1/acceptance-criteria-sets/${encodeURIComponent(text(form, 'from'))}`);
  if (!src.ok) return { ok: false, message: src.message };
  const base = src.data.versions.find((v) => v.status === 'APPROVED') ?? src.data.versions[0];
  if (!base) return { ok: false, message: 'That set has no version to copy' };
  const document: Record<string, unknown> = { ...base.document, setKey, title };
  const types = text(form, 'equipmentTypes').toUpperCase().split(/[\s,]+/).filter(Boolean);
  if (types.length) document.applicability = { ...(base.document.applicability as Record<string, unknown>), equipmentTypes: types };
  const r = await api('/api/assurance/v1/acceptance-criteria-sets', { method: 'POST', body: { document, changeNote: text(form, 'changeNote'), effectiveFrom: text(form, 'effectiveFrom') || undefined, effectiveTo: text(form, 'effectiveTo') || undefined } });
  return r.ok ? criteriaDone(`Draft ${setKey} saved`) : { ok: false, message: problems(r) };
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

/**
 * The context priority policy from the plain form on /context-policy: matrix cells are named
 * `m.<SEVERITY>.<IMPACT>` (blank keeps the starting priority), switches and choices are the rest.
 * The asset service still checks the document (e.g. a CRITICAL condition never below HIGH).
 */
export async function proposeContextPolicyFromForm(_: ActionState, form: FormData): Promise<ActionState> {
  const matrix: Record<string, Record<string, string>> = {};
  for (const [k, v] of form.entries()) {
    const m = /^m\.(INFO|WARNING|CRITICAL)\.(NONE|LOW|MODERATE|HIGH|SEVERE)$/.exec(k);
    if (m && String(v)) (matrix[m[1]!] ??= {})[m[2]!] = String(v);
  }
  const document: Record<string, unknown> = {
    matrix,
    raiseWhenNoBackup: form.get('raiseWhenNoBackup') === 'on',
    lowerWhenInactive: form.get('lowerWhenInactive') === 'on',
    unknownScheduleIsOperational: text(form, 'unknownSchedule') !== 'not-in-use',
  };
  if (text(form, 'complianceMinimum')) document.complianceMinimum = text(form, 'complianceMinimum');
  const r = await api('/api/asset/v1/context-priority-policies', { method: 'POST', body: { document, changeNote: text(form, 'changeNote') } });
  if (!r.ok) return { ok: false, message: problems(r) };
  revalidatePath('/context-policy');
  return { ok: true, message: 'Proposed: another person approves or rejects it' };
}

export async function decideContextPolicy(id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/context-priority-policies/${encodeURIComponent(id)}/decision`, { method: 'POST', body: { decision, comment: text(form, 'comment') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/context-policy');
  return { ok: true, message: decision === 'APPROVED' ? 'Approved: in force now' : 'Rejected' };
}
