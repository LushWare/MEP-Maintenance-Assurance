import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService, ServiceClient } from '@tscrm/service-kit';
import { EvaluationService } from './evaluation.service';

/**
 * Periodic re-evaluation, so that time-based rules fire, active anomalies notice that data
 * stopped, and silent sensors are found even when no telemetry arrives. Covers every asset
 * monitoring has evaluated before, plus every monitored asset of each tenant it knows (asset-service),
 * so a newly enabled asset whose sensors never report is still evaluated. A tenant's first
 * evaluation comes from its first telemetry batch or a manual run.
 */
@Injectable()
export class EvaluationScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('EvaluationScheduler');
  private timer: NodeJS.Timeout | null = null;
  private readonly intervalMs = Number(process.env.MONITORING_EVALUATION_INTERVAL_SECONDS ?? 300) * 1000;

  constructor(private readonly prisma: PrismaService, private readonly evaluation: EvaluationService, private readonly client: ServiceClient) {}

  onApplicationBootstrap(): void {
    if (this.intervalMs <= 0) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    const [states, conditions] = await Promise.all([
      this.prisma.ruleState.findMany({ distinct: ['companyId', 'assetId'], select: { companyId: true, assetId: true } }),
      this.prisma.assetConditionState.findMany({ select: { companyId: true, assetId: true } }),
    ]);
    const targets = new Map<string, { companyId: string; assetId: string }>();
    for (const t of [...states, ...conditions]) targets.set(`${t.companyId}:${t.assetId}`, t);
    for (const companyId of new Set([...targets.values()].map((t) => t.companyId))) {
      try {
        const monitored = await this.client.call<{ id: string }[]>('asset-service', '/v1/internal/monitored-assets', { companyId });
        for (const a of monitored) targets.set(`${companyId}:${a.id}`, { companyId, assetId: a.id });
      } catch (e) {
        this.log.warn(`tenant ${companyId}: monitored assets unavailable: ${(e as Error).message}`);
      }
    }
    for (const t of targets.values()) {
      try {
        await this.evaluation.evaluateAsset(t.companyId, t.assetId, new Date(), { trigger: 'SCHEDULE' });
      } catch (e) {
        this.log.warn(`asset ${t.assetId}: ${(e as Error).message}`);
      }
    }
  }
}
