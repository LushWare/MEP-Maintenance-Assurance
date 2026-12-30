'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

export async function decide(subjectType: string, subjectId: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api('/api/asset/v1/approvals', { method: 'POST', body: { subjectType, subjectId, decision, comment: String(form.get('comment') ?? '') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/approvals');
  return { ok: true, message: decision === 'APPROVED' ? 'Approved' : 'Rejected' };
}

/** A reference key from a title: "Acme AHU manual 2024" → "ACME_AHU_MANUAL_2024". */
const keyFrom = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'REFERENCE';

export async function createReference(_: ActionState, form: FormData): Promise<ActionState> {
  const s = (k: string) => String(form.get(k) ?? '').trim() || undefined;
  const r = await api<{ id: string }>('/api/asset/v1/references', {
    method: 'POST',
    body: { referenceKey: s('referenceKey') ?? keyFrom(s('title') ?? ''), kind: s('kind'), title: s('title'), publisher: s('publisher'), documentNumber: s('documentNumber'), edition: s('edition'), section: s('section') },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/approvals');
  return { ok: true, message: 'Source added' };
}
