import { Injectable } from '@nestjs/common';
import { withDerivedSeries, type BaselineInfo, type DerivedParameterSpec, type Sample } from '@tscrm/assurance-core';
import type { BaselineKind } from '@tscrm/assurance-contracts';
import { PrismaService, ServiceClient } from '@tscrm/service-kit';

export interface AssetParameter { id: string; parameterKey: string; unit?: string; quantity?: string; componentId?: string | null; derivation?: { operator: string; operands: string[] } | null }

/** Platform data-handling setting (not an equipment limit): how fresh run status must be to trust the operating mode. */
export const RUN_STATUS_MAX_AGE_SECONDS = Number(process.env.MONITORING_RUN_STATUS_MAX_AGE_SECONDS ?? 600);
/**
 * Platform data-handling setting (not an equipment limit): how far apart in time two operand readings
 * may be and still form one derived reading (e.g. discharge and suction pressure for pump DP).
 */
export const DERIVATION_ALIGNMENT_SECONDS = Number(process.env.MONITORING_DERIVATION_ALIGNMENT_SECONDS ?? 60);
/** The samples endpoint of telemetry-service accepts at most this look-back. */
export const MAX_LOOKBACK_SECONDS = 90 * 86400;

/**
 * Asset data shared by evaluation, readiness, baselines and the rule history test, read the same
 * way everywhere: baselines (owned here), and samples with derived parameters computed from their
 * operands (telemetry-service stores only measured parameters).
 */
@Injectable()
export class AssetDataService {
  constructor(private readonly prisma: PrismaService, private readonly client: ServiceClient) {}

  parameters(companyId: string, assetId: string): Promise<{ parameters: AssetParameter[] }> {
    return this.client.call<{ parameters: AssetParameter[] }>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/parameters`, { companyId });
  }

  /** Run-status and command parameters, as found by key suffix (unchanged since Phase 1). */
  stateKeys(params: AssetParameter[]): { runKey?: string; cmdKey?: string } {
    return {
      runKey: params.find((x) => x.parameterKey.endsWith('run_status'))?.parameterKey,
      cmdKey: params.find((x) => x.parameterKey.endsWith('.command'))?.parameterKey,
    };
  }

  /** Baselines in review or approved (rules use only APPROVED; readiness reports the rest). */
  async baselines(companyId: string, assetId: string): Promise<BaselineInfo[]> {
    const rows = await this.prisma.equipmentBaseline.findMany({ where: { companyId, assetId, status: { in: ['IN_REVIEW', 'APPROVED'] } } });
    return rows.map((b) => ({
      baselineId: b.id,
      parameterKey: b.parameterKey,
      version: b.version,
      status: b.status,
      kind: b.kind as BaselineKind,
      unit: b.unit,
      operatingMode: b.operatingMode,
      periodFrom: b.periodFrom.toISOString(),
      periodTo: b.periodTo.toISOString(),
      statistics: b.statistics as unknown as BaselineInfo['statistics'],
    }));
  }

  derivedSpecs(params: AssetParameter[]): DerivedParameterSpec[] {
    return params
      .filter((p) => p.derivation && ['difference', 'sum', 'ratio'].includes(p.derivation.operator) && p.derivation.operands.length === 2)
      .map((p) => ({ parameterKey: p.parameterKey, operator: p.derivation!.operator as DerivedParameterSpec['operator'], operands: [p.derivation!.operands[0]!, p.derivation!.operands[1]!] }));
  }

  /**
   * Samples per parameter key for `needs` (key -> look-back seconds) ending at `at`. A derived key is
   * fetched as its operands and computed here; a key that is neither measured nor derivable is empty.
   */
  async samples(companyId: string, assetId: string, needs: Map<string, number>, at: Date, params: AssetParameter[]): Promise<Record<string, Sample[]>> {
    if (!needs.size) return {};
    const derived = this.derivedSpecs(params);
    const byKey = new Map(derived.map((d) => [d.parameterKey, d]));
    const fetch = new Map<string, number>();
    const add = (k: string, s: number, depth = 0): void => {
      const d = byKey.get(k);
      if (d && depth < 3) { for (const o of d.operands) add(o, s, depth + 1); return; }
      fetch.set(k, Math.max(fetch.get(k) ?? 0, s));
    };
    for (const [k, s] of needs) add(k, s);
    const lookback = Math.min(MAX_LOOKBACK_SECONDS, Math.max(60, ...fetch.values()));
    const raw = await this.client.call<Record<string, Sample[]>>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/samples`, {
      companyId,
      query: { keys: [...fetch.keys()].join(','), lookbackSeconds: lookback, at: at.toISOString() },
      timeoutMs: 30_000,
    });
    const used = derived.filter((d) => needs.has(d.parameterKey) || [...needs.keys()].some((k) => byKey.get(k)?.operands.includes(d.parameterKey)));
    // Derived-of-derived: compute inner ones first.
    const ordered = [...used].sort((a, b) => (a.operands.includes(b.parameterKey) ? 1 : b.operands.includes(a.parameterKey) ? -1 : 0));
    return withDerivedSeries(raw, ordered, DERIVATION_ALIGNMENT_SECONDS);
  }
}
