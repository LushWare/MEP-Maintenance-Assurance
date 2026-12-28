import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { VerificationService } from './verification.service';

/**
 * Completes post-maintenance observation windows: once a record's window has ended, the engine
 * evaluates telemetry stability and the outcome is set. Interval: VERIFICATION_WINDOW_CHECK_SECONDS
 * (platform setting, default 300; 0 disables).
 */
@Injectable()
export class VerificationScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly intervalMs = Number(process.env.VERIFICATION_WINDOW_CHECK_SECONDS ?? 300) * 1000;

  constructor(private readonly verification: VerificationService) {}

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
      await this.verification.completeDueWindows();
    } finally {
      this.running = false;
    }
  }
}
