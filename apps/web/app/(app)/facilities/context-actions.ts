'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
const opt = (form: FormData, k: string) => text(form, k) || undefined;
const num = (form: FormData, k: string) => (text(form, k) === '' ? undefined : Number(text(form, k)));
const list = (form: FormData, k: string) => text(form, k).split(',').map((x) => x.trim()).filter(Boolean);
const problems = (r: { message: string; details?: unknown }) => {
  const p = (r.details as { problems?: string[] } | undefined)?.problems;
  return p?.length ? `${r.message}: ${p.join('; ')}` : r.message;
};
const ok = (paths: string[], message: string): ActionState => {
  for (const p of paths) revalidatePath(p);
  return { ok: true, message };
};

export async function saveFacilityProfile(facilityId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/facilities/${encodeURIComponent(facilityId)}/profile`, {
    method: 'POST',
    body: { industry: opt(form, 'industry'), description: opt(form, 'description'), operatingModel: opt(form, 'operatingModel'), criticality: opt(form, 'criticality'), facilityType: opt(form, 'facilityType'), reason: opt(form, 'reason') },
  });
  return r.ok ? ok([`/facilities/${facilityId}`], 'Profile saved') : { ok: false, message: r.message };
}

export async function createArea(facilityId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ id: string }>(`/api/asset/v1/buildings/${encodeURIComponent(text(form, 'buildingId'))}/areas`, {
    method: 'POST',
    body: {
      code: text(form, 'code'), name: text(form, 'name'), areaType: text(form, 'areaType'), parentAreaId: opt(form, 'parentAreaId'), floor: opt(form, 'floor'),
      operationalPurpose: opt(form, 'operationalPurpose'), contextProfileId: opt(form, 'contextProfileId'), complianceCritical: form.get('complianceCritical') === 'on',
      occupancyType: opt(form, 'occupancyType'), activities: list(form, 'activities'), products: list(form, 'products'),
    },
  });
  return r.ok ? ok([`/facilities/${facilityId}`], 'Area created') : { ok: false, message: r.message };
}

export async function updateArea(areaId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/areas/${encodeURIComponent(areaId)}`, {
    method: 'POST',
    body: {
      name: opt(form, 'name'), operationalPurpose: opt(form, 'operationalPurpose'), description: opt(form, 'description'), occupancyType: opt(form, 'occupancyType'),
      typicalOccupancy: num(form, 'typicalOccupancy'), maxOccupancy: num(form, 'maxOccupancy'), responsibleDepartment: opt(form, 'responsibleDepartment'),
      activities: list(form, 'activities'), products: list(form, 'products'), materials: list(form, 'materials'),
      complianceCritical: form.get('complianceCritical') === 'on', status: opt(form, 'status'), reason: opt(form, 'reason'),
    },
  });
  return r.ok ? ok([`/areas/${areaId}`], 'Area saved') : { ok: false, message: r.message };
}

export async function assessCriticality(areaId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/areas/${encodeURIComponent(areaId)}/criticality`, { method: 'POST', body: { criticality: text(form, 'criticality'), rationale: text(form, 'rationale') } });
  return r.ok ? ok([`/areas/${areaId}`], 'Criticality recorded') : { ok: false, message: r.message };
}

export async function proposeRequirement(areaId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/areas/${encodeURIComponent(areaId)}/environmental-requirements`, {
    method: 'POST',
    body: {
      parameterKey: text(form, 'parameterKey'), unit: text(form, 'unit'), minValue: num(form, 'minValue'), maxValue: num(form, 'maxValue'), targetValue: num(form, 'targetValue'),
      tolerance: num(form, 'tolerance'), occupancyState: opt(form, 'occupancyState'), rationale: opt(form, 'rationale'), sourceReferenceIds: list(form, 'sourceReferenceIds'),
      monitoredAssetId: opt(form, 'monitoredAssetId'), monitoredParameterKey: opt(form, 'monitoredParameterKey'),
    },
  });
  return r.ok ? ok([`/areas/${areaId}`], 'Draft requirement saved') : { ok: false, message: problems(r) };
}

export async function requirementAction(areaId: string, id: string, action: 'submit' | 'APPROVED' | 'REJECTED' | 'retire', _: ActionState, form: FormData): Promise<ActionState> {
  const e = encodeURIComponent(id);
  const r = action === 'submit' ? await api(`/api/asset/v1/environmental-requirements/${e}/submit`, { method: 'POST' })
    : action === 'retire' ? await api(`/api/asset/v1/environmental-requirements/${e}/retire`, { method: 'POST', body: { reason: text(form, 'reason') } })
      : await api(`/api/asset/v1/environmental-requirements/${e}/decision`, { method: 'POST', body: { decision: action, comment: opt(form, 'comment') } });
  return r.ok ? ok([`/areas/${areaId}`], { submit: 'Submitted', APPROVED: 'Approved', REJECTED: 'Rejected', retire: 'Retired' }[action]) : { ok: false, message: r.message };
}

export async function recordAreaReading(areaId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/areas/${encodeURIComponent(areaId)}/measurements`, {
    method: 'POST',
    body: {
      parameterKey: text(form, 'parameterKey'), value: Number(text(form, 'value')), unit: text(form, 'unit'), quality: opt(form, 'quality'),
      measuredAt: text(form, 'measuredAt') ? new Date(text(form, 'measuredAt')).toISOString() : new Date().toISOString(),
      assuranceRecordId: opt(form, 'assuranceRecordId'), instrumentRef: opt(form, 'instrumentRef'), note: opt(form, 'note'), clientMutationId: crypto.randomUUID(),
    },
  });
  return r.ok ? ok([`/areas/${areaId}`], 'Reading recorded') : { ok: false, message: r.message };
}

export async function createSchedule(owner: { kind: 'facilityId' | 'buildingId' | 'areaId' | 'assetId'; id: string }, back: string, _: ActionState, form: FormData): Promise<ActionState> {
  const picked = form.getAll('day').map(Number).filter(Boolean);
  const days = picked.length ? picked : list(form, 'days').map(Number);
  const r = await api('/api/asset/v1/schedules', {
    method: 'POST',
    body: {
      [owner.kind]: owner.id, name: text(form, 'name'), scheduleKind: opt(form, 'scheduleKind'), effectiveFrom: opt(form, 'effectiveFrom'), effectiveTo: opt(form, 'effectiveTo'),
      rules: [{ daysOfWeek: days, startTime: text(form, 'startTime'), endTime: text(form, 'endTime'), occupancyState: text(form, 'occupancyState') || 'OCCUPIED' }],
    },
  });
  return r.ok ? ok([back], 'Schedule created') : { ok: false, message: r.message };
}

/** A schedule whose owner is picked in the form ("Applies to"): `facilityId:<id>` or `buildingId:<id>`. */
export async function createScheduleFor(back: string, prev: ActionState, form: FormData): Promise<ActionState> {
  const [kind, id] = text(form, 'owner').split(':');
  if ((kind !== 'facilityId' && kind !== 'buildingId') || !id) return { ok: false, message: 'Choose what the schedule applies to' };
  return createSchedule({ kind, id }, back, prev, form);
}

export async function addScheduleException(scheduleId: string, back: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/schedules/${encodeURIComponent(scheduleId)}/exceptions`, {
    method: 'POST',
    body: { date: text(form, 'date'), endDate: opt(form, 'endDate'), kind: opt(form, 'kind'), occupancyState: text(form, 'occupancyState') || 'UNOCCUPIED', reason: opt(form, 'reason') },
  });
  return r.ok ? ok([back], 'Exception added') : { ok: false, message: r.message };
}

export async function linkArea(assetId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/assets/${encodeURIComponent(assetId)}/areas`, {
    method: 'POST',
    body: { areaId: text(form, 'areaId'), serviceType: text(form, 'serviceType'), role: opt(form, 'role'), coverage: opt(form, 'coverage'), notes: opt(form, 'notes') },
  });
  return r.ok ? ok([`/assets/${assetId}/context`], 'Area linked') : { ok: false, message: r.message };
}

export async function endLink(assetId: string, linkId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/area-links/${encodeURIComponent(linkId)}/end`, { method: 'POST', body: { reason: text(form, 'reason') } });
  return r.ok ? ok([`/assets/${assetId}/context`], 'Link ended') : { ok: false, message: r.message };
}

export async function addDependency(assetId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/assets/${encodeURIComponent(assetId)}/dependencies`, {
    method: 'POST', body: { downstreamAssetId: text(form, 'downstreamAssetId'), dependencyType: text(form, 'dependencyType'), description: opt(form, 'description') },
  });
  return r.ok ? ok([`/assets/${assetId}/context`], 'Dependency added') : { ok: false, message: r.message };
}

export async function endDependency(assetId: string, id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/asset/v1/dependencies/${encodeURIComponent(id)}/end`, { method: 'POST', body: { reason: text(form, 'reason') } });
  return r.ok ? ok([`/assets/${assetId}/context`], 'Dependency ended') : { ok: false, message: r.message };
}
