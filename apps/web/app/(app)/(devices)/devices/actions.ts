'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const n = (f: FormData, k: string) => (s(f, k) === '' ? undefined : Number(s(f, k)));

export async function provisionGateway(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ credential: string; gateway: { serialNumber: string }; mqtt?: { url?: string; error?: string } }>('/api/telemetry/v1/gateways', {
    method: 'POST',
    body: { facilityId: s(form, 'facilityId'), serialNumber: s(form, 'serialNumber'), name: s(form, 'name'), mqtt: form.get('mqtt') === 'on' },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/devices', 'layout');
  const mqtt = r.data.mqtt ? (r.data.mqtt.error ? ` MQTT NOT enabled: ${r.data.mqtt.error}` : ` MQTT enabled (${r.data.mqtt.url}, username = serial).`) : '';
  return { ok: true, message: `Gateway ${r.data.gateway.serialNumber} provisioned.${mqtt} Credential (shown once, store it on the gateway now): ${r.data.credential}` };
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
  revalidatePath('/devices', 'layout');
  return { ok: true, message: 'Data point added' };
}

export async function mapDataPoint(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/telemetry/v1/data-points/${s(form, 'dataPointId')}/mappings`, { method: 'POST', body: { assetId: s(form, 'assetId'), parameterKey: s(form, 'parameterKey') } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/devices', 'layout');
  return { ok: true, message: 'Mapped' };
}

export async function enableMqtt(gatewayId: string, _: ActionState, _form: FormData): Promise<ActionState> {
  const r = await api<{ credential: string; mqtt: { url: string; topics: { telemetry: string } } }>(`/api/telemetry/v1/gateways/${gatewayId}/mqtt/enable`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/devices', 'layout');
  return { ok: true, message: `MQTT enabled (${r.data.mqtt.url}, publish to ${r.data.mqtt.topics.telemetry}). NEW credential for HTTPS and MQTT, shown once: ${r.data.credential}` };
}

export async function disableMqtt(gatewayId: string, _: ActionState, _form: FormData): Promise<ActionState> {
  const r = await api<{ brokerSynced: boolean; brokerError?: string }>(`/api/telemetry/v1/gateways/${gatewayId}/mqtt/disable`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/devices', 'layout');
  return r.data.brokerSynced
    ? { ok: true, message: 'MQTT disabled; the broker refuses the gateway' }
    : { ok: false, message: `Disabled here (ingestion refuses it), but the broker was not updated: ${r.data.brokerError}` };
}
