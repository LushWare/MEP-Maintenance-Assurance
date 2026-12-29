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
