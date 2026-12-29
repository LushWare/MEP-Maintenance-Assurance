import { Injectable } from '@nestjs/common';
import {
  assessSensorHealth,
  classifyRule,
  detectionReadiness,
  instrumentationFindings,
  type AssetParameterInfo,
  type EngineeringContext,
  type SensorPointInput,
} from '@tscrm/assurance-core';
import { ServiceClient } from '@tscrm/service-kit';
import { RulesService } from '../rules/rules.service';
import { AssetDataService } from './asset-data.service';
import type { AssetParameter } from './evaluation.service';

type Ctx = EngineeringContext & { monitoringEnabled: boolean; status: string };

/**
 * Read-only condition views that do not need an evaluation run: what each rule still needs on an
 * asset before it can decide anything, and the live health of the asset's sensors.
 */
@Injectable()
export class ConditionService {
  constructor(private readonly client: ServiceClient, private readonly rules: RulesService, private readonly data: AssetDataService) {}

  private async inputs(companyId: string, assetId: string, at: Date) {
    const id = encodeURIComponent(assetId);
    const [ctx, params, health, baselines] = await Promise.all([
      this.client.call<Ctx>('asset-service', `/v1/internal/assets/${id}/engineering-context`, { companyId }),
      this.client.call<{ parameters: AssetParameter[] }>('asset-service', `/v1/internal/assets/${id}/parameters`, { companyId }),
      this.client.call<{ points: SensorPointInput[] }>('telemetry-service', `/v1/internal/assets/${id}/sensor-health`, { companyId, query: { at: at.toISOString() }, timeoutMs: 20_000 }),
      this.data.baselines(companyId, assetId),
    ]);
    ctx.baselines = baselines;
    return { ctx, params: params.parameters, points: health.points };
  }

  /** Per rule that could apply to the asset: READY, NOT_APPROVED, REQUIRES_ENGINEERING_CONFIGURATION, ... with the gaps. */
  async readiness(companyId: string, assetId: string) {
    const at = new Date();
    const { ctx, params, points } = await this.inputs(companyId, assetId, at);
    const mapped = new Set(points.filter((p) => p.dataPointStatus === 'ACTIVE').map((p) => p.parameterKey));
    const info: AssetParameterInfo[] = params.map((p) => ({
      parameterKey: p.parameterKey,
      quantity: p.quantity,
      mapped: mapped.has(p.parameterKey),
      derivedFrom: p.derivation?.operands ?? null,
    }));
    const quantities = Object.fromEntries(params.map((p) => [p.parameterKey, p.quantity]));
    const candidates = await this.rules.readinessRules(companyId, ctx.equipmentType, at);
    const rules = candidates.map((c) => {
      const r = detectionReadiness(c.rule, ctx, info, { now: at.toISOString(), approved: c.approved });
      const cls = classifyRule(c.rule, quantities);
      return {
        ruleKey: c.ruleKey, name: c.rule.name, version: c.version, versionStatus: c.versionStatus, scope: c.scope, approved: c.approved,
        ruleType: c.rule.ruleType, severity: c.rule.severity, escalation: (c.rule.escalation ?? []).map((e) => e.severity),
        category: cls.category, detectionMethod: cls.detectionMethod, ...r,
      };
    });
    // Parameters that some rule needs a limit or setting for and does not have: the engineer's to-do list.
    const engineering = [...new Map(rules.flatMap((r) => r.gaps.filter((g) => g.kind === 'LIMIT' || g.kind === 'SETTING' || g.kind === 'BASELINE').map((g) => [`${g.kind}|${g.key}`, { kind: g.kind, key: g.key, rules: rules.filter((x) => x.gaps.some((y) => y.kind === g.kind && y.key === g.key)).map((x) => x.ruleKey) }] as const))).values()];
    const count = (s: string) => rules.filter((r) => r.status === s).length;
    return {
      assetId, equipmentType: ctx.equipmentType, at: at.toISOString(),
      summary: { rules: rules.length, ready: count('READY'), notApproved: count('NOT_APPROVED'), requiresEngineeringConfiguration: count('REQUIRES_ENGINEERING_CONFIGURATION'), requiresInstrumentation: count('REQUIRES_INSTRUMENTATION'), notApplicable: count('NOT_APPLICABLE') },
      requiresEngineeringConfiguration: engineering,
      rules,
    };
  }

  /** Live sensor and communication health (not stored; the stored view is the last evaluation's condition state). */
  async sensorHealth(companyId: string, assetId: string) {
    const at = new Date();
    const { points } = await this.inputs(companyId, assetId, at);
    const findings = points.map((p) => assessSensorHealth(p, at.toISOString()));
    return { assetId, at: at.toISOString(), points: points.map((p, i) => ({ ...p, finding: findings[i] })), instrumentation: instrumentationFindings(findings) };
  }
}
