import { Injectable } from '@nestjs/common';
import { ServiceClient } from '@tscrm/service-kit';

export interface AssetParameters {
  assetId: string;
  facilityId: string;
  parameters: { id: string; parameterKey: string; unit: string; quantity: string; componentId?: string | null }[];
}

/**
 * Read-through cache of asset-service's parameter list. Parameters belong to asset-service; this
 * service only stores the parameter id on a sensor mapping and asks the owner for the key.
 * Parameter keys never change once instantiated, so a short TTL is safe.
 */
@Injectable()
export class AssetDirectory {
  private readonly cache = new Map<string, { at: number; value: AssetParameters }>();
  private readonly ttlMs = 60_000;

  constructor(private readonly client: ServiceClient) {}

  async parameters(companyId: string, assetId: string): Promise<AssetParameters> {
    const key = `${companyId}:${assetId}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    const value = await this.client.call<AssetParameters>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/parameters`, { companyId });
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }
}
