'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);

export async function createAsset(_: ActionState, form: FormData): Promise<ActionState> {
  const [templateKey, templateVersion] = s(form, 'template').split('@');
  const configuration: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (k.startsWith('cfg.') && String(v)) configuration[k.slice(4)] = String(v);
  const r = await api<{ asset: { id: string; assetTag: string } }>('/api/asset/v1/assets', {
    method: 'POST',
    body: {
      facilityId: s(form, 'facilityId'),
      fsmEquipmentId: s(form, 'fsmEquipmentId'),
      assetTag: s(form, 'assetTag'),
      name: s(form, 'name'),
      templateKey,
      templateVersion,
      configuration,
      criticality: s(form, 'criticality') || undefined,
    },
  });
  if (!r.ok) {
    const problems = (r.details as { problems?: string[] } | undefined)?.problems;
    return { ok: false, message: problems ? `${r.message}: ${problems.join('; ')}` : r.message };
  }
  revalidatePath('/facilities');
  revalidatePath(`/facilities/${s(form, 'facilityId')}`);
  return { ok: true, message: `Asset ${r.data.asset.assetTag} created from template` };
}

export async function setMonitoring(assetId: string, enabled: boolean, _: ActionState): Promise<ActionState> {
  const r = await api(`/api/asset/v1/assets/${assetId}/monitoring`, { method: 'PATCH', body: { enabled } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: enabled ? 'Monitoring enabled' : 'Monitoring disabled' };
}

export async function proposeLimitSet(assetId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const values: Record<string, number> = {};
  for (const level of ['design', 'expected_min', 'expected_max', 'warning_low', 'warning_high', 'critical_low', 'critical_high']) {
    const v = s(form, level);
    if (v !== '') values[level] = Number(v);
  }
  const r = await api(`/api/asset/v1/assets/${assetId}/limit-sets`, {
    method: 'POST',
    body: { parameterKey: s(form, 'parameterKey'), unit: s(form, 'unit'), values, rationale: s(form, 'rationale'), sourceReferenceIds: list(s(form, 'sourceReferenceIds')), operatingMode: s(form, 'operatingMode') || undefined },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: 'Limits proposed: waiting for a second engineer' };
}

export async function proposeSetting(assetId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/assets/${assetId}/settings`, {
    method: 'POST',
    body: { settingKey: s(form, 'settingKey'), value: Number(s(form, 'value')), unit: s(form, 'unit'), rationale: s(form, 'rationale'), sourceReferenceIds: list(s(form, 'sourceReferenceIds')) },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: 'Setting proposed: waiting for a second engineer' };
}

export async function recordSpecification(assetId: string, dataType: string, _: ActionState, form: FormData): Promise<ActionState> {
  const raw = s(form, 'value');
  const value = dataType === 'number' ? Number(raw) : dataType === 'boolean' ? raw === 'true' : raw;
  const r = await api(`/api/asset/v1/assets/${assetId}/specifications`, {
    method: 'POST',
    body: { fieldKey: s(form, 'fieldKey'), value, unit: s(form, 'unit') || undefined, sourceReferenceId: s(form, 'sourceReferenceId') || undefined },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: 'Value recorded: waiting for verification by a second engineer' };
}

export async function evaluateNow(assetId: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ skipped?: string; rules: unknown[] }>(`/api/monitoring/v1/assets/${assetId}/evaluate`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: r.data.skipped ? `Skipped: ${r.data.skipped}` : `${r.data.rules.length} rules evaluated` };
}

/** occurredAt comes from a datetime-local input and is entered in UTC (the form says so). */
export async function recordAssetEvent(assetId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const at = s(form, 'occurredAt');
  const occurredAt = at ? new Date(`${at.length === 16 ? `${at}:00` : at}Z`) : new Date();
  if (Number.isNaN(occurredAt.getTime())) return { ok: false, message: 'Enter when the event happened' };
  const component = s(form, 'component');
  const r = await api(`/api/asset/v1/assets/${assetId}/events`, {
    method: 'POST',
    body: {
      eventType: s(form, 'eventType'),
      occurredAt: occurredAt.toISOString(),
      ...(component.startsWith('id:') ? { componentId: component.slice(3) } : component.startsWith('type:') ? { componentType: component.slice(5) } : {}),
      description: s(form, 'description') || undefined,
      externalRef: s(form, 'externalRef') || undefined,
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: 'Event recorded: event-based rules are re-evaluated' };
}

export async function voidAssetEvent(assetId: string, eventId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/assets/${assetId}/events/${eventId}/void`, { method: 'POST', body: { reason: s(form, 'reason') } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: 'Event voided' };
}

export async function calculateBaseline(assetId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const local = (k: string) => { const v = s(form, k); return v ? new Date(v).toISOString() : ''; };
  const r = await api<{ version: number; parameterKey: string }>(`/api/monitoring/v1/assets/${assetId}/baselines`, {
    method: 'POST',
    body: {
      parameterKey: s(form, 'parameterKey'),
      kind: s(form, 'kind'),
      operatingMode: s(form, 'operatingMode') || undefined,
      from: local('from'),
      to: local('to'),
      runningOnly: form.get('runningOnly') === 'on',
      rationale: s(form, 'rationale'),
      assuranceRecordId: s(form, 'assuranceRecordId') || undefined,
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}/baselines`);
  return { ok: true, message: `Baseline v${r.data.version} for ${r.data.parameterKey} calculated; a second engineer must approve it before rules use it` };
}

export async function decideBaseline(assetId: string, id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/baselines/${id}/decision`, { method: 'POST', body: { decision, comment: s(form, 'comment') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/assets/${assetId}/baselines`);
  revalidatePath(`/assets/${assetId}`);
  return { ok: true, message: decision === 'APPROVED' ? 'Approved' : 'Rejected' };
}
