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
  revalidatePath('/assets');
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
