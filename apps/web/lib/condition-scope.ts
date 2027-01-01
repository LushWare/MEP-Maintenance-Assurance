import 'server-only';
import { api, type ApiResult } from './api';
import { activeOrganization } from './org';
import type { AlertRow, Anomaly, AssetRow, Recommendation } from './types';

/**
 * Scope of the Conditions lists: one piece of equipment (`?assetId=`), every asset of a
 * facility (`?facilityId=`), or otherwise every asset of the organisation the portal shows
 * (ADR-101). The APIs take `assetId` as one id or a comma-separated list.
 */
export interface ConditionScope {
  kind: 'asset' | 'facility' | 'organization';
  id: string;
  label: string;
  /** The profile page the banner links back to. */
  href: string;
  /** Asset ids for the API; empty for a facility without equipment (nothing can match). */
  assetIds: string[];
  /** Search params that keep this scope on links within the Conditions section. */
  params: Record<string, string>;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export async function resolveScope(sp: Record<string, string | string[] | undefined>, assets: ApiResult<AssetRow[]>): Promise<ConditionScope | null> {
  const assetId = one(sp.assetId);
  if (assetId) {
    const a = assets.ok ? assets.data.find((x) => x.id === assetId) : undefined;
    return { kind: 'asset', id: assetId, label: a ? `${a.assetTag} · ${a.name}` : 'one asset', href: `/assets/${assetId}`, assetIds: [assetId], params: { assetId } };
  }
  const facilityId = one(sp.facilityId);
  if (facilityId) {
    const [f, own] = await Promise.all([
      api<{ code: string; name: string }>(`/api/asset/v1/facilities/${encodeURIComponent(facilityId)}`),
      api<AssetRow[]>(`/api/asset/v1/assets?facilityId=${encodeURIComponent(facilityId)}`),
    ]);
    return {
      kind: 'facility', id: facilityId, label: f.ok ? `${f.data.code} · ${f.data.name}` : 'one facility', href: `/facilities/${facilityId}`,
      assetIds: own.ok ? own.data.map((a) => a.id) : [], params: { facilityId },
    };
  }
  // No narrower choice: the organisation's equipment (`assets` is the organisation's list).
  const org = await activeOrganization();
  if (!org) return null;
  return { kind: 'organization', id: org.id, label: org.name, href: '/facilities', assetIds: assets.ok ? assets.data.map((a) => a.id) : [], params: {} };
}

/** The `assetId` query value for a scope; null when the scope has no equipment (skip the call). */
export const scopeAssetParam = (s: ConditionScope | null): string | null | undefined => (s ? (s.assetIds.length ? s.assetIds.join(',') : null) : undefined);

/** A list call that returns nothing, without asking the API, when the scope has no equipment. */
export async function scopedList<T>(path: string, query: Record<string, string>, scope: ConditionScope | null): Promise<ApiResult<T[]>> {
  const asset = scopeAssetParam(scope);
  if (asset === null) return { ok: true, data: [] };
  const q = new URLSearchParams(Object.entries({ ...query, ...(asset ? { assetId: asset } : {}) }).filter(([, v]) => v)).toString();
  return api<T[]>(`${path}${q ? `?${q}` : ''}`);
}

export interface RelatedConditions {
  alerts: ApiResult<AlertRow[]>;
  anomalies: ApiResult<Anomaly[]>;
  recommendations: ApiResult<Recommendation[]>;
}

/** Unresolved alerts, open anomalies and recommendations awaiting decision for some equipment. */
export async function relatedConditions(assetIds: string[]): Promise<RelatedConditions> {
  if (!assetIds.length) return { alerts: { ok: true, data: [] }, anomalies: { ok: true, data: [] }, recommendations: { ok: true, data: [] } };
  const assetId = assetIds.join(',');
  const [alerts, anomalies, recommendations] = await Promise.all([
    api<AlertRow[]>(`/api/monitoring/v1/alerts?${new URLSearchParams({ assetId })}`),
    api<Anomaly[]>(`/api/monitoring/v1/anomalies?${new URLSearchParams({ assetId })}`),
    api<Recommendation[]>(`/api/assurance/v1/recommendations?${new URLSearchParams({ status: 'OPEN', assetId })}`),
  ]);
  return { alerts, anomalies, recommendations };
}
