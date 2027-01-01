import 'server-only';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { api, type ApiResult } from './api';
import type { AssetRow, Facility, Organization, OrganizationList } from './types';

/**
 * The organisation the portal is showing (ADR-101). Every page shows one organisation at a time:
 * its facilities, their equipment, and the alerts, problems, work and records of that equipment.
 * The choice is a view preference kept in a cookie, not a security boundary (the tenant is).
 */
export const ORG_COOKIE = 'mep_org';

export const organizations = cache(async (): Promise<ApiResult<OrganizationList>> => api<OrganizationList>('/api/asset/v1/organizations'));

/** The chosen organisation, or the first one when none is chosen or the choice no longer exists. */
export const activeOrganization = cache(async (): Promise<Organization | null> => {
  const list = await organizations();
  if (!list.ok || !list.data.organizations.length) return null;
  const chosen = (await cookies()).get(ORG_COOKIE)?.value;
  return list.data.organizations.find((o) => o.id === chosen) ?? list.data.organizations[0]!;
});

const withOrg = async (path: string) => {
  const org = await activeOrganization();
  return org ? `${path}?organizationId=${encodeURIComponent(org.id)}` : null;
};

/** The active organisation's facilities (none when the tenant has no organisation yet). */
export const orgFacilities = cache(async (): Promise<ApiResult<Facility[]>> => {
  const path = await withOrg('/api/asset/v1/facilities');
  return path ? api<Facility[]>(path) : { ok: true, data: [] };
});

/** The equipment of the active organisation's facilities. */
export const orgAssets = cache(async (): Promise<ApiResult<AssetRow[]>> => {
  const path = await withOrg('/api/asset/v1/assets');
  return path ? api<AssetRow[]>(path) : { ok: true, data: [] };
});

/** Ids of the active organisation's equipment and facilities, to keep other services' lists to it. */
export const orgScope = cache(async () => {
  const [assets, facilities] = await Promise.all([orgAssets(), orgFacilities()]);
  const assetIds = new Set(assets.ok ? assets.data.map((a) => a.id) : []);
  const facilityIds = new Set(facilities.ok ? facilities.data.map((f) => f.id) : []);
  return {
    assetIds,
    facilityIds,
    /** The rows of a list that belong to the organisation's equipment. */
    byAsset<T>(r: ApiResult<T[]>, idOf: (row: T) => string | null | undefined): ApiResult<T[]> {
      return r.ok ? { ok: true, data: r.data.filter((x) => { const id = idOf(x); return !!id && assetIds.has(id); }) } : r;
    },
    /** The rows of a list that belong to the organisation's facilities. */
    byFacility<T>(r: ApiResult<T[]>, idOf: (row: T) => string | null | undefined): ApiResult<T[]> {
      return r.ok ? { ok: true, data: r.data.filter((x) => { const id = idOf(x); return !!id && facilityIds.has(id); }) } : r;
    },
  };
});
