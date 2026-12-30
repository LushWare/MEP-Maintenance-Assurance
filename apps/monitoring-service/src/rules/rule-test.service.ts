import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { EngineeringRule } from '@tscrm/assurance-contracts';
import {
  replayBlockers,
  replayLookbackSeconds,
  replayRule,
  requiredData,
  resolveSetting,
  REPLAY_MAX_STEPS,
  type EngineeringContext,
  type ScheduleInput,
} from '@tscrm/assurance-core';
import { PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { AssetDataService, MAX_LOOKBACK_SECONDS, RUN_STATUS_MAX_AGE_SECONDS } from '../evaluation/asset-data.service';

type Ctx = EngineeringContext & { schedules?: ScheduleInput[] };

/**
 * Rule test against history: replays one rule version (tenant or platform, any status) over a past
 * period of one asset's telemetry and reports what it would have raised (assurance-core replay.ts).
 * Read-only: nothing is persisted, and an unapproved rule can be tested before it is approved.
 */
@Injectable()
export class RuleTestService {
  constructor(private readonly prisma: PrismaService, private readonly client: ServiceClient, private readonly data: AssetDataService) {}

  async test(p: Principal, versionId: string, input: { assetId: string; from: string; to: string; stepSeconds: number }) {
    const v = await this.prisma.engineeringRuleVersion.findFirst({
      where: { id: versionId, OR: [{ rule: { companyId: p.companyId } }, { rule: { companyId: null } }] },
      include: { rule: { select: { companyId: true, ruleKey: true } } },
    });
    if (!v) throw new NotFoundException('Rule version not found');
    const rule = v.document as unknown as EngineeringRule;
    const blockers = replayBlockers(rule);
    if (blockers.length) throw new UnprocessableEntityException(`${rule.ruleKey} uses ${blockers.join(', ')}: maintenance and event history cannot be replayed, so it cannot be tested against telemetry`);

    const from = new Date(input.from);
    const to = new Date(input.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw new BadRequestException('from and to must be ISO date-times, to after from');
    if (to.getTime() > Date.now() + 60_000) throw new BadRequestException('the period cannot end in the future');
    const steps = Math.floor((to.getTime() - from.getTime()) / (input.stepSeconds * 1000)) + 1;
    if (steps > REPLAY_MAX_STEPS) throw new BadRequestException(`${steps} steps requested; at most ${REPLAY_MAX_STEPS} (increase stepSeconds or shorten the period)`);

    const id = encodeURIComponent(input.assetId);
    const [ctx, params, baselines] = await Promise.all([
      this.client.call<Ctx>('asset-service', `/v1/internal/assets/${id}/engineering-context`, { companyId: p.companyId }),
      this.data.parameters(p.companyId, input.assetId),
      this.data.baselines(p.companyId, input.assetId),
    ]);
    if (!rule.applicability.equipmentTypes.includes(ctx.equipmentType)) throw new BadRequestException(`${rule.ruleKey} applies to ${rule.applicability.equipmentTypes.join(', ')}, not ${ctx.equipmentType}`);
    ctx.baselines = baselines;
    const { runKey, cmdKey } = this.data.stateKeys(params.parameters);
    const settle = resolveSetting(ctx, 'assessment.start_up_settle_seconds');
    const settleSeconds = settle.ok ? settle.value : null;
    const opts = { from: from.toISOString(), to: to.toISOString(), stepSeconds: input.stepSeconds, runKey, cmdKey, runStatusMaxAgeSeconds: RUN_STATUS_MAX_AGE_SECONDS, settleSeconds, schedules: ctx.schedules ?? [] };

    const span = Math.ceil((to.getTime() - from.getTime()) / 1000) + replayLookbackSeconds(rule, opts);
    if (span > MAX_LOOKBACK_SECONDS) throw new BadRequestException('the period plus the rule look-back exceeds 90 days of telemetry');
    const needs = new Map<string, number>();
    for (const d of requiredData(rule)) needs.set(d.parameterKey, span);
    for (const k of [runKey, cmdKey]) if (k) needs.set(k, span);
    const samples = await this.data.samples(p.companyId, input.assetId, needs, to, params.parameters);

    try {
      const result = replayRule(rule, ctx, samples, opts);
      return { assetId: input.assetId, ruleVersionId: v.id, scope: v.rule.companyId ? 'TENANT' : 'PLATFORM', versionStatus: v.status, ...result };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
