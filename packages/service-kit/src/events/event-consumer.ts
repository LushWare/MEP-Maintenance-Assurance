import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import { Worker } from 'bullmq';
import { SERVICE_CONFIG, type DomainServiceName, type ServiceConfig } from '../config';
import { queueNameFor, type EventType } from './event-routes';
import type { DomainEvent } from './outbox';
import { redisConnection } from './redis';

export type EventHandler = (event: DomainEvent) => Promise<void>;
export const EVENT_HANDLERS = Symbol('EVENT_HANDLERS');
export type EventHandlerMap = Partial<Record<EventType, EventHandler>>;

/**
 * Consumes this service's queue (`assurance-events.<service>`). Handlers must be idempotent on
 * event.id: BullMQ delivers at least once. A throwing handler is retried with backoff.
 */
@Injectable()
export class EventConsumer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('EventConsumer');
  private worker: Worker | null = null;

  constructor(
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
    @Optional() @Inject(EVENT_HANDLERS) private readonly handlers: EventHandlerMap | null,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.handlers || Object.keys(this.handlers).length === 0) return;
    if (!this.cfg.redisUrl) {
      this.log.warn('REDIS_URL not set: event consumer disabled');
      return;
    }
    const queue = queueNameFor(this.cfg.serviceName as DomainServiceName);
    this.worker = new Worker(
      queue,
      async (job) => {
        const event = job.data as DomainEvent;
        const handler = this.handlers?.[event.type];
        if (!handler) return;
        await handler(event);
      },
      { connection: redisConnection(this.cfg.redisUrl), concurrency: 4 },
    );
    this.worker.on('failed', (job, err) => this.log.error(`event ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`));
    this.log.log(`consuming ${queue}: ${Object.keys(this.handlers).join(', ')}`);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
  }
}
