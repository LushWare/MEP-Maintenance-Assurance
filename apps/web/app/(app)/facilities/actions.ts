'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

export async function createFacility(_: ActionState, form: FormData): Promise<ActionState> {
  const body = {
    organizationId: String(form.get('organizationId') ?? ''),
    code: String(form.get('code') ?? '').trim().toUpperCase(),
    name: String(form.get('name') ?? '').trim(),
    timezone: String(form.get('timezone') ?? '').trim(),
    facilityType: String(form.get('facilityType') ?? '').trim() || undefined,
  };
  const r = await api('/api/asset/v1/facilities', { method: 'POST', body });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/facilities');
  return { ok: true, message: `Facility ${body.code} created` };
}
