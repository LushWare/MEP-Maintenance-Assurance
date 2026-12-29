import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { ConditionService } from './condition.service';
import { EvaluationService } from './evaluation.service';

@ApiTags('condition')
@ApiBearerAuth()
@Controller('v1/assets/:assetId')
export class EvaluationController {
  constructor(private readonly evaluation: EvaluationService, private readonly prisma: PrismaService, private readonly conditionSvc: ConditionService) {}

  /** Run every applicable rule now and return the explained results. */
  @Post('evaluate')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  evaluate(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    return this.evaluation.evaluateAsset(p.companyId, assetId, new Date(), { trigger: 'MANUAL' });
  }

  /** What each rule still needs on this asset (approved limits, settings, sensors) before it can decide anything. */
  @Get('detection-readiness')
  readiness(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    return this.conditionSvc.readiness(p.companyId, assetId);
  }

  /** Live sensor and communication health of the asset's mapped parameters. */
  @Get('sensor-health')
  sensorHealth(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    return this.conditionSvc.sensorHealth(p.companyId, assetId);
  }

  /** Current state per rule and its latest logged evaluation. */
  @Get('condition')
  async condition(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    const [states, anomalies, conditionState] = await Promise.all([
      this.prisma.ruleState.findMany({ where: { companyId: p.companyId, assetId }, include: { rule: true } }),
      this.prisma.anomaly.findMany({ where: { companyId: p.companyId, assetId, status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } }, orderBy: { raisedAt: 'desc' } }),
      this.prisma.assetConditionState.findFirst({ where: { companyId: p.companyId, assetId } }),
    ]);
    const rules = await Promise.all(
      states.map(async (s) => {
        const last = await this.prisma.ruleEvaluation.findFirst({
          where: { assetId, ruleVersion: { ruleId: s.ruleId } },
          orderBy: { evaluatedAt: 'desc' },
          include: { ruleVersion: { select: { version: true, status: true } } },
        });
        return {
          ruleKey: s.rule.ruleKey,
          name: s.rule.name,
          scope: s.rule.companyId ? 'TENANT' : 'PLATFORM',
          phase: s.phase,
          conditionSince: s.conditionSince,
          unknownSince: s.unknownSince,
          lastOutcome: s.lastOutcome,
          lastEvaluation: last,
        };
      }),
    );
    const order = { CRITICAL: 0, WARNING: 1, INFO: 2 } as const;
    // Equipment condition comes from equipment anomalies only; instrumentation anomalies make it UNKNOWN, never worse or better.
    const equipment = anomalies.filter((a) => a.detectionMethod !== 'SENSOR_HEALTH');
    const instrumentation = anomalies.filter((a) => a.detectionMethod === 'SENSOR_HEALTH');
    const worstEq = equipment.map((a) => a.severity).sort((a, b) => order[a] - order[b])[0];
    const condition = equipment.length === 0
      ? (rules.some((r) => r.lastOutcome === 'NOT_EVALUABLE') || rules.length === 0 || instrumentation.length > 0 ? 'UNKNOWN' : 'NORMAL')
      : worstEq === 'CRITICAL' ? 'CRITICAL' : worstEq === 'WARNING' ? 'WARNING' : 'WATCH';
    return {
      assetId, condition,
      operatingState: conditionState ? { mode: conditionState.operatingMode, state: conditionState.operatingState, reason: conditionState.modeReason, evaluatedAt: conditionState.evaluatedAt } : null,
      sensorHealth: conditionState?.sensorHealth ?? null,
      instrumentationIssues: instrumentation.length,
      anomalies, rules: rules.sort((a, b) => a.ruleKey.localeCompare(b.ruleKey)),
    };
  }
}
