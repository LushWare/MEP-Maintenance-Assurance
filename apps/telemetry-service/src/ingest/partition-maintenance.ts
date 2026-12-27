import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '@tscrm/service-kit';

const monthStart = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

/**
 * Keeps monthly telemetry partitions ahead of time (ADR-004/017): current month + 3 on start and
 * daily, plus on demand for buffered batches that reach back into a month with no partition.
 * Retention (dropping partitions) is NOT automatic: it needs an approved retention period.
 */
@Injectable()
export class PartitionMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Partitions');
  private readonly known = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureMonths(monthStart(new Date()), 4);
    this.timer = setInterval(() => void this.ensureMonths(monthStart(new Date()), 4).catch((e) => this.log.error((e as Error).message)), 24 * 3600 * 1000);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async ensureFor(dates: Date[]): Promise<void> {
    const months = [...new Set(dates.map((d) => monthStart(d).toISOString().slice(0, 10)))].filter((m) => !this.known.has(m));
    for (const m of months) await this.ensureMonths(new Date(m), 1);
  }

  private async ensureMonths(from: Date, count: number): Promise<void> {
    const day = from.toISOString().slice(0, 10);
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.prisma.$queryRaw<{ n: number }[]>`SELECT assurance_ensure_telemetry_partitions(${day}::date, ${count}::int) AS n`;
        if (Number(r[0]?.n ?? 0) > 0) this.log.log(`created ${r[0]!.n} telemetry partition(s) from ${day}`);
        break;
      } catch (e) {
        // Two ingesters creating the same partition at once: the loser retries and finds it.
        if (attempt >= 2) throw e;
      }
    }
    for (let i = 0; i < count; i++) this.known.add(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1)).toISOString().slice(0, 10));
  }
}
