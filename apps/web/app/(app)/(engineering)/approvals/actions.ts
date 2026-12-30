'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

export async function decide(subjectType: string, subjectId: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api('/api/asset/v1/approvals', { method: 'POST', body: { subjectType, subjectId, decision, comment: String(form.get('comment') ?? '') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/approvals');
  return { ok: true, message: decision };
}

export async function createReference(_: ActionState, form: FormData): Promise<ActionState> {
  const s = (k: string) => String(form.get(k) ?? '').trim() || undefined;
  const r = await api<{ id: string }>('/api/asset/v1/references', {
    method: 'POST',
    body: { referenceKey: s('referenceKey'), kind: s('kind'), title: s('title'), publisher: s('publisher'), documentNumber: s('documentNumber'), edition: s('edition'), section: s('section') },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/approvals');
  return { ok: true, message: `Reference created (id ${r.data.id})` };
}
