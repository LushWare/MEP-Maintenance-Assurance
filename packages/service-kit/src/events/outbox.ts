import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { validate } from '@tscrm/assurance-contracts';
import { Queue } from 'bullmq';
import type { Prisma } from '@tscrm/assurance-db';
import { SERVICE_CONFIG, type ServiceConfig } from '../config';
import { PrismaService } from '../prisma.service';
import { EVENT_ROUTES, queueNameFor, type EventType } from './event-routes';
import { redisConnection } from './redis';

/** CloudEvents 1.0 envelope (packages/assurance-contracts/schemas/domain-event.schema.json). */
export interface DomainEvent<D = Record<string, unknown>> {
  specversion: '1.0';
  id: string;
  type: EventType;
  source: string;
  time: string;
  companyid: string;
  subject: string;
  correlationid?: string;
  causationid?: string;
  data: D;
}

export interface NewEvent<D = Record<string, unknown>> {
  type: EventType;
  companyId: string;
  subject: string;
  data: D;
  /** Module inside the service, e.g. `condition-monitoring`. */
  module: string;
  correlationId?: string;
  causationId?: string;
}

type Tx = Prisma.TransactionClient | PrismaService;

/**
 * Transactional outbox (ADR-007). Call `add(tx, ...)` inside the same transaction as the state
 * change, so an event exists if and only if the change committed.
 */
@Injectable()
export class OutboxService {
  constructor(@Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig) {}

  build<D extends Record<string, unknown>>(e: NewEvent<D>): DomainEvent<D> {
    const event: DomainEvent<D> = {
      specversion: '1.0',
      id: randomUUID(),
      type: e.type,
      source: `${this.cfg.serviceName}/${e.module}`,
      time: new Date().toISOString(),
      companyid: e.companyId,
      subject: e.subject,
      ...(e.correlationId ? { correlationid: e.correlationId } : {}),
      ...(e.causationId ? { causationid: e.causationId } : {}),
      data: e.data,
    };
    const v = validate('domainEvent', event);
    if (!v.valid) throw new Error(`Invalid ${e.type} event: ${v.errors.join('; ')}`);
    return event;
  }

  async add<D extends Record<string, unknown>>(tx: Tx, e: NewEvent<D>): Promise<DomainEvent<D>> {
    const event = this.build(e);
    await tx.outboxEvent.create({
      data: {
        companyId: event.companyid,
        eventId: event.id,
        eventType: event.type,
        subject: event.subject,
        payload: event as unknown as Prisma.InputJsonValue,
      },
    });
    return event;
  }
}

/**
 * Polls PENDING outbox rows (any service's: SKIP LOCKED makes concurrent relays safe) and copies
 * each into the queue of every subscriber in EVENT_ROUTES. BullMQ jobId = event id, so a relay
 * crash between enqueue and mark-published cannot deliver the same event twice to one queue.
 * Without REDIS_URL the relay is off and events stay PENDING until a relay with Redis runs.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('OutboxRelay');
  private readonly queues = new Map<string, Queue>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
    private readonly prisma: PrismaService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.cfg.redisUrl) {
      this.log.warn('REDIS_URL not set: outbox relay disabled, events stay PENDING');
      return;
    }
    this.timer = setInterval(() => void this.tick(), 1000);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }

  private queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: redisConnection(this.cfg.redisUrl!) });
      this.queues.set(name, q);
    }
    return q;
  }

  /** One relay pass. Public for tests. Returns the number of events published. */
  async tick(batchSize = 50): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string; event_type: string; payload: DomainEvent; attempts: number }[]>`
          SELECT id, event_type, payload, attempts FROM outbox_events
          WHERE status = 'PENDING' AND available_at <= now()
          ORDER BY created_at LIMIT ${batchSize} FOR UPDATE SKIP LOCKED`;
        for (const row of rows) {
          try {
            for (const svc of EVENT_ROUTES[row.event_type as EventType] ?? []) {
              await this.queue(queueNameFor(svc)).add(row.event_type, row.payload, {
                jobId: row.payload.id,
                attempts: 5,
                backoff: { type: 'exponential', delay: 2000 },
                removeOnComplete: 1000,
                removeOnFail: false,
              });
            }
            await tx.outboxEvent.update({ where: { id: row.id }, data: { status: 'PUBLISHED', publishedAt: new Date(), attempts: row.attempts + 1 } });
          } catch (e) {
            const attempts = row.attempts + 1;
            await tx.outboxEvent.update({
              where: { id: row.id },
              data: {
                attempts,
                lastError: (e as Error).message.slice(0, 500),
                availableAt: new Date(Date.now() + Math.min(60_000, 1000 * 2 ** attempts)),
                status: attempts >= 10 ? 'FAILED' : 'PENDING',
              },
            });
          }
        }
        return rows.length;
      });
    } catch (e) {
      this.log.error(`relay pass failed: ${(e as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
