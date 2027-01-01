'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

export async function reportDefect(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ number: number }>('/api/assurance/v1/defects', {
    method: 'POST',
    body: {
      title: s(form, 'title'), description: s(form, 'description'), severity: s(form, 'severity'), category: s(form, 'category'),
      affectedArea: s(form, 'affectedArea') || undefined, reproduction: s(form, 'reproduction') || undefined, foundIn: s(form, 'foundIn') || undefined, foundInRunId: s(form, 'foundInRunId') || undefined,
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/validation');
  return { ok: true, message: `Thanks, reported as defect #${r.data.number}` };
}

/** VERIFIED needs a PASSED validation run recorded after the defect was RESOLVED. */
export async function moveDefect(defectId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/defects/${encodeURIComponent(defectId)}/transition`, {
    method: 'POST',
    body: { status: s(form, 'status'), comment: s(form, 'comment'), resolution: s(form, 'resolution') || undefined, retestRunId: s(form, 'retestRunId') || undefined },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/validation');
  const words: Record<string, string> = { OPEN: 'Back on the list', IN_PROGRESS: 'Marked as being worked on', RESOLVED: 'Marked as fixed; it now needs a retest', VERIFIED: 'Confirmed fixed', WONT_FIX: "Closed as won't fix", DUPLICATE: 'Closed as a duplicate' };
  return { ok: true, message: words[s(form, 'status')] ?? 'Updated' };
}
