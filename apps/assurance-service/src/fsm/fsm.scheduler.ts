import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { WorkOrdersService } from './work-orders.service';

/**
 * Retries queued work-order creations that are due and polls open FSM jobs for changes (the FSM
 * has no webhook yet). Interval: FSM_SCHEDULER_SECONDS (platform setting, default 30; 0 disables).
 * Each link's own next-sync time (FSM_SYNC_SECONDS) decides when it is read again. Telemetry and
 * detection never wait on this: when the FSM is down, only work-order creation and sync wait.
 */
@Injectable()
export class FsmScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('FsmScheduler');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly intervalMs = Number(process.env.FSM_SCHEDULER_SECONDS ?? 30) * 1000;

  constructor(private readonly wo: WorkOrdersService) {}

  onApplicationBootstrap(): void {
    if (!(this.intervalMs > 0)) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.wo.processDue();
      await this.wo.syncDue();
    } catch (e) {
      this.log.error((e as Error).message);
    } finally {
      this.running = false;
    }
  }
}
