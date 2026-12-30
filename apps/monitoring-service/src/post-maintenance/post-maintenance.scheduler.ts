import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PostMaintenanceService } from './post-maintenance.service';

/**
 * Looks at post-maintenance sessions that are waiting for a policy or observing, and concludes those
 * whose window has ended. POST_MAINTENANCE_SCHEDULER_SECONDS (0 disables) is how often due work is
 * looked for, not an observation window: windows come from the tenant's approved policy. A row lock
 * per session makes running on every monitoring instance safe.
 */
@Injectable()
export class PostMaintenanceScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('PostMaintenanceScheduler');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly intervalMs = Number(process.env.POST_MAINTENANCE_SCHEDULER_SECONDS ?? 60) * 1000;

  constructor(private readonly svc: PostMaintenanceService) {}

  onApplicationBootstrap(): void {
    if (this.intervalMs <= 0) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.svc.checkDue();
    } catch (e) {
      this.log.warn(`post-maintenance run failed: ${(e as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
