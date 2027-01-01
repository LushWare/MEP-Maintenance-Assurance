'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

export async function adopt(ruleKey: string, _: ActionState): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/rules/${encodeURIComponent(ruleKey)}/adopt`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/rules');
  return { ok: true, message: 'Sent for approval' };
}

export async function decideRule(versionId: string, decision: 'APPROVED' | 'REJECTED', _: ActionState): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/rule-versions/${versionId}/decision`, { method: 'POST', body: { decision } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/rules');
  return { ok: true, message: decision === 'APPROVED' ? 'Approved: the rule is live' : 'Rejected' };
}
