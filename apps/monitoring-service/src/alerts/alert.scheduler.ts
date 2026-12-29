import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AlertsService } from './alerts.service';

/**
 * Applies the tenants' alert policies: reminders for unresolved alerts and automatic escalation of
 * unacknowledged ones. It acts only where a tenant's policy sets a time; with no policy, nothing is
 * repeated or escalated. Runs on every monitoring instance; a per-alert lock makes that safe.
 * MONITORING_ALERT_TICK_SECONDS (0 disables) is how often due work is looked for, not a policy time.
 */
@Injectable()
export class AlertScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('AlertScheduler');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly intervalMs = Number(process.env.MONITORING_ALERT_TICK_SECONDS ?? 60) * 1000;

  constructor(private readonly alerts: AlertsService) {}

  onApplicationBootstrap(): void {
    if (this.intervalMs <= 0) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const n = await this.alerts.runDue(now);
      if (n) this.log.log(`${n} alert(s): reminder or escalation applied`);
      return n;
    } catch (e) {
      this.log.warn(`alert policy run failed: ${(e as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
