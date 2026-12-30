'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

export async function createPilot(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ id: string }>('/api/assurance/v1/pilots', {
    method: 'POST',
    body: {
      code: s(form, 'code'), name: s(form, 'name'), kind: s(form, 'kind'), dataClassification: s(form, 'dataClassification'), facilityId: s(form, 'facilityId'),
      assetIds: form.getAll('assetIds').map(String).filter(Boolean), objectives: s(form, 'objectives') || undefined,
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  redirect(`/pilots/${r.data.id}`);
}

export async function prepareReview(pilotId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ blockingGaps: number }>(`/api/assurance/v1/pilots/${encodeURIComponent(pilotId)}/commissioning-reviews`, { method: 'POST', body: { note: s(form, 'note') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/pilots/${pilotId}`);
  return { ok: true, message: `Review prepared (${r.data.blockingGaps} blocking gap(s)); another HVAC engineer decides it` };
}

export async function decideReview(pilotId: string, reviewId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/commissioning-reviews/${encodeURIComponent(reviewId)}/decision`, { method: 'POST', body: { decision: s(form, 'decision'), comment: s(form, 'comment') } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/pilots/${pilotId}`);
  return { ok: true, message: `Review ${s(form, 'decision').toLowerCase()}` };
}

export async function activatePilot(pilotId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/pilots/${encodeURIComponent(pilotId)}/activate`, { method: 'POST', body: { status: 'ACTIVE', reason: s(form, 'reason') } });
  if (!r.ok) {
    const changed = (r.details as { changed?: string[] } | undefined)?.changed;
    return { ok: false, message: changed?.length ? `${r.message}: ${changed.join('; ')}` : r.message };
  }
  revalidatePath(`/pilots/${pilotId}`);
  return { ok: true, message: 'Pilot active' };
}

export async function setPilotStatus(pilotId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/assurance/v1/pilots/${encodeURIComponent(pilotId)}/status`, { method: 'POST', body: { status: s(form, 'status'), reason: s(form, 'reason') } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/pilots/${pilotId}`);
  return { ok: true, message: `Pilot ${s(form, 'status').toLowerCase()}` };
}

export async function snapshotKpis(pilotId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ sha256: string }>(`/api/assurance/v1/pilots/${encodeURIComponent(pilotId)}/kpi-snapshots`, { method: 'POST', body: { from: new Date(s(form, 'from')).toISOString(), to: new Date(s(form, 'to')).toISOString() } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/pilots/${pilotId}`);
  return { ok: true, message: `Snapshot stored (SHA-256 ${r.data.sha256.slice(0, 16)}…)` };
}
