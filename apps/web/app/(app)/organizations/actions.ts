'use server';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';
import { ORG_COOKIE } from '@/lib/org';

/** Shows another organisation across the portal (header dropdown). A view choice, kept for a year. */
export async function chooseOrganization(organizationId: string): Promise<void> {
  (await cookies()).set(ORG_COOKIE, organizationId, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 });
  revalidatePath('/', 'layout');
}

export async function createOrganization(_: ActionState, form: FormData): Promise<ActionState> {
  const body = {
    code: String(form.get('code') ?? '').trim().toUpperCase(),
    name: String(form.get('name') ?? '').trim(),
    sector: String(form.get('sector') ?? '').trim() || undefined,
    description: String(form.get('description') ?? '').trim() || undefined,
  };
  const r = await api<{ id: string }>('/api/asset/v1/organizations', { method: 'POST', body });
  if (!r.ok) return { ok: false, message: r.status === 409 ? `An organization with code ${body.code} already exists` : r.message };
  if (form.get('switch') === 'on') (await cookies()).set(ORG_COOKIE, r.data.id, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 });
  revalidatePath('/', 'layout');
  return { ok: true, message: `${body.name} created` };
}

export async function moveFacility(facilityId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const organizationId = String(form.get('organizationId') ?? '');
  const r = await api(`/api/asset/v1/facilities/${encodeURIComponent(facilityId)}/organization`, { method: 'POST', body: { organizationId } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Site moved' };
}
