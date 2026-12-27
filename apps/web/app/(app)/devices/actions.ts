'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const n = (f: FormData, k: string) => (s(f, k) === '' ? undefined : Number(s(f, k)));

export async function provisionGateway(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ credential: string; gateway: { serialNumber: string } }>('/api/telemetry/v1/gateways', {
    method: 'POST',
    body: { facilityId: s(form, 'facilityId'), serialNumber: s(form, 'serialNumber'), name: s(form, 'name') },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/devices');
  return { ok: true, message: `Gateway ${r.data.gateway.serialNumber} provisioned. Credential (shown once, store it on the gateway now): ${r.data.credential}` };
}

export async function addDataPoint(gatewayId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/telemetry/v1/gateways/${gatewayId}/data-points`, {
    method: 'POST',
    body: {
      externalRef: s(form, 'externalRef'), source: s(form, 'source'), valueType: s(form, 'valueType'), unit: s(form, 'unit'),
      staleAfterSeconds: n(form, 'staleAfterSeconds'), measurementRangeMin: n(form, 'measurementRangeMin'), measurementRangeMax: n(form, 'measurementRangeMax'),
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/devices');
  return { ok: true, message: 'Data point added' };
}

export async function mapDataPoint(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/telemetry/v1/data-points/${s(form, 'dataPointId')}/mappings`, { method: 'POST', body: { assetId: s(form, 'assetId'), parameterKey: s(form, 'parameterKey') } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/devices');
  return { ok: true, message: 'Mapped' };
}
