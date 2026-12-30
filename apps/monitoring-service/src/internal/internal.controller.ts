import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, ServiceOnly, type Principal } from '@tscrm/service-kit';

const OPEN = ['ACTIVE', 'ACKNOWLEDGED'] as const;

/** Service-to-service reads (Phase 4 M4: recommendation engine). The gateway refuses /v1/internal/* from outside. */
@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Facts for judging whether standby equipment could take the duty: whether condition monitoring
   * evaluated each asset, its operating state, and its open condition (WARNING/CRITICAL) and
   * instrumentation anomalies. The judgement itself is assurance-core assessRedundancy.
   */
  @Get('asset-availability')
  async availability(@CurrentPrincipal() p: Principal, @Query('assetIds') ids?: string) {
    const assetIds = [...new Set((ids ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
    if (!assetIds.length || assetIds.length > 50) throw new BadRequestException('assetIds: 1 to 50 comma-separated ids');
    const [states, open] = await Promise.all([
      this.prisma.assetConditionState.findMany({ where: { companyId: p.companyId, assetId: { in: assetIds } }, select: { assetId: true, operatingState: true } }),
      this.prisma.anomaly.findMany({ where: { companyId: p.companyId, assetId: { in: assetIds }, status: { in: [...OPEN] } }, select: { assetId: true, severity: true, detectionMethod: true } }),
    ]);
    return assetIds.map((assetId) => {
      const s = states.find((x) => x.assetId === assetId);
      const mine = open.filter((a) => a.assetId === assetId);
      return {
        assetId,
        evaluated: !!s,
        operatingState: s?.operatingState ?? null,
        openConditions: mine.filter((a) => a.detectionMethod !== 'SENSOR_HEALTH' && a.severity !== 'INFO').length,
        openInstrumentation: mine.filter((a) => a.detectionMethod === 'SENSOR_HEALTH').length,
      };
    });
  }

  /**
   * Phase 5 (outcome verification): open instrumentation anomalies of an asset (a sensor fault
   * makes the readings it affects unusable for the outcome) and its current operating state.
   */
  @Get('assets/:id/measurement-health')
  async measurementHealth(@CurrentPrincipal() p: Principal, @Param('id') assetId: string) {
    const [state, faults] = await Promise.all([
      this.prisma.assetConditionState.findFirst({ where: { companyId: p.companyId, assetId }, select: { operatingState: true, updatedAt: true } }),
      this.prisma.anomaly.findMany({
        where: { companyId: p.companyId, assetId, status: { in: [...OPEN] }, detectionMethod: 'SENSOR_HEALTH' },
        select: { id: true, parameterKeys: true, anomalyType: true, explanation: true, raisedAt: true },
        orderBy: { raisedAt: 'asc' },
      }),
    ]);
    return {
      assetId,
      operatingState: state?.operatingState ?? null,
      operatingStateAt: state?.updatedAt ?? null,
      sensorFaults: faults.map((f) => ({ anomalyId: f.id, parameterKeys: f.parameterKeys, detail: `${f.anomalyType}: ${f.explanation ?? 'instrumentation anomaly'} (open since ${f.raisedAt.toISOString()})` })),
    };
  }

  /** An anomaly as the recommendation engine needs it (manual recommendations, inspection requests). */
  @Get('anomalies/:id')
  async anomaly(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const a = await this.prisma.anomaly.findFirst({
      where: { id, companyId: p.companyId },
      select: {
        id: true, assetId: true, componentId: true, status: true, severity: true, anomalyType: true, category: true, detectionMethod: true,
        parameterKeys: true, confidence: true, occurrence: true, previousOccurrenceId: true, explanation: true, observed: true,
        interpretation: true, recommendedAction: true, raisedAt: true, rule: { select: { ruleKey: true, name: true } },
      },
    });
    if (!a) throw new NotFoundException('Anomaly not found');
    return a;
  }
}
