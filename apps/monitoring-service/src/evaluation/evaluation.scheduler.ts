import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '@tscrm/service-kit';
import { EvaluationService } from './evaluation.service';

/**
 * Periodic re-evaluation, so that time-based rules fire and active anomalies notice that data
 * stopped, even when no telemetry arrives. Covers every (tenant, asset) monitoring has evaluated
 * before; an asset's first evaluation comes from its first telemetry batch or a manual run.
 */
@Injectable()
export class EvaluationScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('EvaluationScheduler');
  private timer: NodeJS.Timeout | null = null;
  private readonly intervalMs = Number(process.env.MONITORING_EVALUATION_INTERVAL_SECONDS ?? 300) * 1000;

  constructor(private readonly prisma: PrismaService, private readonly evaluation: EvaluationService) {}

  onApplicationBootstrap(): void {
    if (this.intervalMs <= 0) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    const targets = await this.prisma.ruleState.findMany({ distinct: ['companyId', 'assetId'], select: { companyId: true, assetId: true } });
    for (const t of targets) {
      try {
        await this.evaluation.evaluateAsset(t.companyId, t.assetId, new Date(), { trigger: 'SCHEDULE' });
      } catch (e) {
        this.log.warn(`asset ${t.assetId}: ${(e as Error).message}`);
      }
    }
  }
}
