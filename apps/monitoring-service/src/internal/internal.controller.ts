import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, ServiceClient, ServiceOnly, type Principal } from '@tscrm/service-kit';

const OPEN = ['ACTIVE', 'ACKNOWLEDGED'] as const;

/** Service-to-service reads (Phase 4 M4: recommendation engine). The gateway refuses /v1/internal/* from outside. */
@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly prisma: PrismaService, private readonly client: ServiceClient) {}

  /**
   * Condition-evaluation facts for integration health (Phase 6): which monitored assets were
   * evaluated and when. An asset lags when its last evaluation is older than
   * INTEGRATION_HEALTH_EVALUATION_LAG_FACTOR scheduler intervals (platform setting, default 3).
   */
  /** ?assetIds=a,b&from=ISO&to=ISO  ->  detection, review, alert and recurrence counts for pilot KPIs (Phase 6). */
  @Get('kpi-facts')
  async kpiFacts(@CurrentPrincipal() p: Principal, @Query('assetIds') assetIds: string, @Query('from') from: string, @Query('to') to: string) {
    const ids = (assetIds ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const f = new Date(from); const t = new Date(to);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || t <= f) throw new BadRequestException('from and to must be ISO date-times, to after from');
    const inWindow = { gte: f, lt: t };
    const [anomalies, alerts, recurrences, sessions] = await Promise.all([
      this.prisma.anomaly.findMany({ where: { companyId: p.companyId, assetId: { in: ids }, raisedAt: inWindow }, select: { category: true, detectionMethod: true, reviewOutcome: true, raisedAt: true, conditionSince: true } }),
      this.prisma.alert.findMany({ where: { companyId: p.companyId, assetId: { in: ids }, createdAt: inWindow }, select: { id: true, createdAt: true, acknowledgements: { orderBy: { acknowledgedAt: 'asc' }, take: 1, select: { acknowledgedAt: true } } } }),
      this.prisma.maintenanceRecurrence.count({ where: { companyId: p.companyId, assetId: { in: ids }, detectedAt: inWindow } }),
      this.prisma.postMaintenanceSession.count({ where: { companyId: p.companyId, assetId: { in: ids }, maintenanceCompletedAt: inWindow } }),
    ]);
    const instrumentation = (a: { category: string; detectionMethod: string }) => a.detectionMethod === 'SENSOR_HEALTH' || ['SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY'].includes(a.category);
    const reviewed = anomalies.filter((a) => a.reviewOutcome);
    const acked = alerts.filter((a) => a.acknowledgements.length);
    return {
      anomalies: {
        equipment: anomalies.filter((a) => !instrumentation(a)).length, instrumentation: anomalies.filter(instrumentation).length,
        reviewed: reviewed.length, confirmed: reviewed.filter((a) => a.reviewOutcome === 'CONFIRMED').length, falsePositives: reviewed.filter((a) => a.reviewOutcome === 'FALSE_POSITIVE').length,
      },
      detectionLatencySeconds: anomalies.map((a) => Math.max(0, (a.raisedAt.getTime() - a.conditionSince.getTime()) / 1000)),
      alerts: { raised: alerts.length, acknowledged: acked.length, ackSeconds: acked.map((a) => Math.max(0, (a.acknowledgements[0]!.acknowledgedAt.getTime() - a.createdAt.getTime()) / 1000)) },
      recurrences,
      maintainedAnomalies: sessions,
    };
  }

  @Get('integration-health')
  async integrationHealth(@CurrentPrincipal() p: Principal) {
    const intervalSeconds = Number(process.env.MONITORING_EVALUATION_INTERVAL_SECONDS ?? 300);
    const factor = Number(process.env.INTEGRATION_HEALTH_EVALUATION_LAG_FACTOR ?? 3);
    const monitored = await this.client.call<{ id: string }[]>('asset-service', '/v1/internal/monitored-assets', { companyId: p.companyId });
    const ids = monitored.map((a) => a.id);
    const [states, instrumentation] = await Promise.all([
      this.prisma.assetConditionState.findMany({ where: { companyId: p.companyId, assetId: { in: ids } }, select: { assetId: true, evaluatedAt: true } }),
      this.prisma.anomaly.count({ where: { companyId: p.companyId, status: { in: [...OPEN] }, OR: [{ detectionMethod: 'SENSOR_HEALTH' }, { category: { in: ['SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY'] } }] } }),
    ]);
    const now = Date.now();
    const byAsset = new Map(states.map((s) => [s.assetId, s.evaluatedAt]));
    const lagging = intervalSeconds > 0
      ? ids.filter((id) => { const at = byAsset.get(id); return !at || now - at.getTime() > factor * intervalSeconds * 1000; }).map((id) => ({ assetId: id, evaluatedAt: byAsset.get(id)?.toISOString() ?? null }))
      : [];
    const last = states.reduce<Date | null>((m, s) => (!m || s.evaluatedAt > m ? s.evaluatedAt : m), null);
    return { intervalSeconds, monitoredAssets: ids.length, evaluatedAssets: states.length, lastEvaluatedAt: last?.toISOString() ?? null, lagging, openInstrumentationAnomalies: instrumentation };
  }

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
