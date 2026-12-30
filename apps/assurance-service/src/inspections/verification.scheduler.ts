import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OutcomeAssuranceService } from '../outcome/outcome-assurance.service';
import { VerificationService } from './verification.service';

/**
 * Completes post-maintenance observation windows: once a record's window has ended, the engine
 * evaluates telemetry stability and the outcome is set. Interval: VERIFICATION_WINDOW_CHECK_SECONDS
 * (platform setting, default 300; 0 disables). Also finalizes outcomes whose review requirement is
 * AUTO (Phase 5).
 */
@Injectable()
export class VerificationScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly intervalMs = Number(process.env.VERIFICATION_WINDOW_CHECK_SECONDS ?? 300) * 1000;

  private readonly log = new Logger('VerificationScheduler');

  constructor(private readonly verification: VerificationService, private readonly moduleRef: ModuleRef) {}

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
      // Phase 5: records whose review requirement is AUTO are finalized by the system.
      await this.moduleRef.get(OutcomeAssuranceService, { strict: false }).autoFinalizeDue().catch((e: Error) => this.log.warn(`auto-finalize: ${e.message}`));
    } finally {
      this.running = false;
    }
  }
}
