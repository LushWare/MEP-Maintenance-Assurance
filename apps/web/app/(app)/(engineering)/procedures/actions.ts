'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';
import type { Issue } from '@/lib/procedure-types';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const BASE = '/api/assurance/v1';
const problems = (details: unknown): string => {
  const d = details as { problems?: string[]; issues?: string[] } | undefined;
  const list = d?.problems ?? d?.issues;
  return list?.length ? `: ${list.join('; ')}` : '';
};

export async function createProcedure(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ id: string }>(`${BASE}/procedures`, {
    method: 'POST',
    body: {
      procedureKey: (s(form, 'procedureKey') || `${s(form, 'equipmentType')}.PROC.${s(form, 'title').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60)}`).toUpperCase(),
      title: s(form, 'title'),
      objective: s(form, 'objective'),
      equipmentType: s(form, 'equipmentType'),
      requirementKeys: form.getAll('requirementKeys').map(String).filter(Boolean),
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  redirect(`/procedures/${r.data.id}`);
}

export async function adoptProcedure(key: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ id: string }>(`${BASE}/procedures/${encodeURIComponent(key)}/adopt`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  redirect(`/procedures/${r.data.id}`);
}

export async function newProcedureVersion(key: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ id: string }>(`${BASE}/procedures/${encodeURIComponent(key)}/versions`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  redirect(`/procedures/${r.data.id}`);
}

export interface SaveResult { ok: boolean; message: string; issues?: Issue[] }

/** Called by the editor with the whole document. */
export async function saveProcedure(id: string, documentJson: string, changeNote: string): Promise<SaveResult> {
  let document: unknown;
  try { document = JSON.parse(documentJson); } catch { return { ok: false, message: 'The document is not valid JSON' }; }
  const r = await api<{ unchanged: boolean; issues: SaveResult['issues'] }>(`${BASE}/procedure-versions/${id}`, { method: 'PUT', body: { document, changeNote } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/procedures/${id}`);
  const errors = r.data.issues?.filter((i) => i.level === 'ERROR').length ?? 0;
  return { ok: true, message: r.data.unchanged ? 'No changes' : errors ? `Saved, ${errors} error(s) to fix before submitting` : 'Saved', issues: r.data.issues };
}

export async function submitProcedure(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`${BASE}/procedure-versions/${id}/submit`, { method: 'POST', body: { changeNote: s(form, 'changeNote') || undefined } });
  if (!r.ok) return { ok: false, message: r.message + problems(r.details) };
  revalidatePath(`/procedures/${id}`);
  return { ok: true, message: 'Submitted: another engineer must review it' };
}

export async function withdrawProcedure(id: string, _: ActionState): Promise<ActionState> {
  const r = await api(`${BASE}/procedure-versions/${id}/withdraw`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/procedures/${id}`);
  return { ok: true, message: 'Withdrawn to draft' };
}

export async function decideProcedure(id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`${BASE}/procedure-versions/${id}/decision`, { method: 'POST', body: { decision, comment: s(form, 'comment') || undefined } });
  if (!r.ok) return { ok: false, message: r.message + problems(r.details) };
  revalidatePath(`/procedures/${id}`);
  revalidatePath('/procedures');
  return { ok: true, message: decision === 'APPROVED' ? 'Approved and published' : 'Rejected' };
}

export async function deleteProcedureVersion(id: string, _: ActionState): Promise<ActionState> {
  const r = await api(`${BASE}/procedure-versions/${id}`, { method: 'DELETE' });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/procedures');
  redirect('/procedures');
}
