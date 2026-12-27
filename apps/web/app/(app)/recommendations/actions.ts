'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

export async function decide(id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/recommendations/${id}/decision`, { method: 'POST', body: { decision, comment: String(form.get('comment') ?? '') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/recommendations');
  return { ok: true, message: decision === 'APPROVED' ? 'Approved' : 'Rejected' };
}

export async function issue(recommendationId: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ record: { recordNumber: string }; simulation: boolean }>('/api/assurance/v1/records', { method: 'POST', body: { recommendationId } });
  if (!r.ok) {
    const gaps = (r.details as { gaps?: { key: string }[] } | undefined)?.gaps;
    return { ok: false, message: gaps?.length ? `${r.message}: ${gaps.map((g) => g.key).join(', ')}` : r.message };
  }
  revalidatePath('/records');
  revalidatePath('/recommendations');
  return { ok: true, message: `Record ${r.data.record.recordNumber} opened${r.data.simulation ? ' (simulation: procedure not approved)' : ''}` };
}
