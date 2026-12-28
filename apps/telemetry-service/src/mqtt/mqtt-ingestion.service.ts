import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import { INGEST_TOPIC_FILTERS, MQTT_QOS, sharedSubscription } from '@tscrm/assurance-contracts';
import mqtt, { type IPublishPacket, type MqttClient } from 'mqtt';
import { MQTT_CONFIG, redactUrl, type MqttConfig } from './mqtt.config';
import { TelemetryMessageHandler } from './telemetry-message.handler';

export type MqttConnectionState = 'disabled' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'stopped';

export interface MqttIngestionStatus {
  enabled: boolean;
  state: MqttConnectionState;
  broker: string | null;
  clientId: string | null;
  subscriptions: string[];
  sessionPresent: boolean | null;
  connectedSince: string | null;
  lastDisconnectAt: string | null;
  lastError: string | null;
  reconnects: number;
  lastMessageAt: string | null;
  counters: {
    received: number;
    accepted: number;
    partiallyAccepted: number;
    rejectedBatches: number;
    replays: number;
    rejectedMessages: number;
    statusTransitions: number;
    acksPublished: number;
    transientRetries: number;
  };
}

const RETRY_DELAYS_MS = [500, 1000, 2000, 5000, 10_000, 30_000];
/** Attempts before a message failing for a non-infrastructure reason is given up as PROCESSING_FAILED. */
export const MAX_ATTEMPTS_NON_INFRA = 5;

/**
 * True for failures of the infrastructure (database unreachable, pool exhausted, connection
 * reset): those are retried until they recover, and the message stays unacknowledged meanwhile.
 * Anything else is a property of the message or a bug, and must not block the queue for ever.
 */
export function isInfrastructureError(e: unknown): boolean {
  const err = e as { name?: string; code?: string; message?: string };
  if (err?.name === 'PrismaClientInitializationError' || err?.name === 'PrismaClientRustPanicError') return true;
  if (err?.code && ['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(err.code)) return true;
  return /ECONNREFUSED|ECONNRESET|ETIMEDOUT|Can't reach database|Connection terminated|server closed the connection|Timed out fetching a new connection/i.test(err?.message ?? '');
}

/**
 * Subscribes to every gateway's telemetry and status topics (doc 20 §4).
 *
 * Delivery: QoS 1 with a persistent session (clean=false, session expiry) and, by default, a plain
 * subscription, so the broker queues messages while this service is down. (A shared subscription,
 * MQTT_SHARE_GROUP, is not queued by Mosquitto while no group member is connected: see MqttConfig.) The PUBACK for an inbound message is sent only after the
 * handler has finished, i.e. after the database commit (mqtt.js sends it from the handleMessage
 * callback). A crash before that makes the broker redeliver; batchId idempotency absorbs it.
 * A database outage is retried with back-off without acknowledging, which also stops further
 * delivery (back-pressure) until the database is back.
 */
@Injectable()
export class MqttIngestionService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('MqttIngest');
  private client: MqttClient | null = null;
  private stopping = false;
  private readonly st: MqttIngestionStatus;

  constructor(
    @Optional() @Inject(MQTT_CONFIG) private readonly cfg: MqttConfig | null,
    private readonly handler: TelemetryMessageHandler,
  ) {
    this.st = {
      enabled: !!cfg, state: cfg ? 'offline' : 'disabled', broker: cfg ? redactUrl(cfg.url) : null, clientId: cfg?.clientId ?? null,
      subscriptions: cfg ? this.filters(cfg) : [], sessionPresent: null, connectedSince: null, lastDisconnectAt: null, lastError: null,
      reconnects: 0, lastMessageAt: null,
      counters: { received: 0, accepted: 0, partiallyAccepted: 0, rejectedBatches: 0, replays: 0, rejectedMessages: 0, statusTransitions: 0, acksPublished: 0, transientRetries: 0 },
    };
  }

  private filters(cfg: MqttConfig): string[] {
    const plain = [INGEST_TOPIC_FILTERS.telemetry, INGEST_TOPIC_FILTERS.status];
    return cfg.shareGroup ? plain.map((f) => sharedSubscription(cfg.shareGroup!, f)) : plain;
  }

  /** Filters of the other subscription mode, removed on connect so a resumed session never receives a message twice. */
  private staleFilters(cfg: MqttConfig): string[] {
    const plain = [INGEST_TOPIC_FILTERS.telemetry, INGEST_TOPIC_FILTERS.status];
    const group = cfg.shareGroup ?? 'telemetry-ingest';
    return cfg.shareGroup ? plain : plain.map((f) => sharedSubscription(group, f));
  }

  /** Broker URL handed to gateways at provisioning. */
  get publicUrl(): string | null {
    return this.cfg?.publicUrl ?? null;
  }

  status(): MqttIngestionStatus {
    return JSON.parse(JSON.stringify(this.st)) as MqttIngestionStatus;
  }

  onApplicationBootstrap(): void {
    if (!this.cfg) {
      this.log.log('MQTT uplink disabled (MQTT_URL not set); HTTPS uplink only');
      return;
    }
    this.start(this.cfg);
  }

  private start(cfg: MqttConfig): void {
    this.st.state = 'connecting';
    this.log.log(`connecting to ${redactUrl(cfg.url)} as ${cfg.ingestUsername} (client ${cfg.clientId}, persistent session ${cfg.sessionExpirySeconds}s, ${cfg.shareGroup ? `shared group ${cfg.shareGroup}` : 'plain subscription'})`);
    const client = mqtt.connect(cfg.url, {
      protocolVersion: 5,
      clientId: cfg.clientId,
      username: cfg.ingestUsername,
      password: cfg.ingestPassword,
      ca: cfg.ca ?? undefined,
      rejectUnauthorized: true,
      clean: false,
      properties: { sessionExpiryInterval: cfg.sessionExpirySeconds },
      reconnectPeriod: cfg.reconnectPeriodMs,
      connectTimeout: 10_000,
      keepalive: 30,
      resubscribe: false, // subscribe explicitly on every connect below
    });
    this.client = client;

    // Acknowledge (PUBACK) only when the message has been handled and committed.
    client.handleMessage = (packet: IPublishPacket, done: (err?: Error) => void) => {
      void this.process(packet).then(() => done(), (e: Error) => {
        // Only reached while shutting down: leave it unacknowledged so the broker redelivers it.
        this.log.warn(`not acknowledging ${packet.topic}: ${e.message}`);
      });
    };

    client.on('connect', (connack) => {
      this.st.state = 'connected';
      this.st.connectedSince = new Date().toISOString();
      this.st.sessionPresent = connack.sessionPresent;
      this.st.lastError = null;
      this.log.log(`connected (session ${connack.sessionPresent ? 'resumed: queued messages follow' : 'new'})`);
      if (connack.sessionPresent) client.unsubscribe(this.staleFilters(cfg), () => undefined);
      client.subscribe(this.filters(cfg), { qos: MQTT_QOS }, (err, granted) => {
        if (err) {
          this.st.lastError = `subscribe failed: ${err.message}`;
          this.log.error(this.st.lastError);
          return;
        }
        const refused = (granted ?? []).filter((g) => g.qos > 2);
        if (refused.length) this.log.error(`subscription refused by the broker: ${refused.map((g) => g.topic).join(', ')}`);
        else this.log.log(`subscribed: ${(granted ?? []).map((g) => g.topic).join(', ')}`);
      });
    });
    client.on('reconnect', () => {
      this.st.state = 'reconnecting';
      this.st.reconnects++;
    });
    client.on('close', () => {
      // 'close' fires once per lost connection (and per failed reconnect attempt); record only the first.
      if (this.st.connectedSince && (!this.st.lastDisconnectAt || this.st.lastDisconnectAt < this.st.connectedSince)) {
        this.st.lastDisconnectAt = new Date().toISOString();
        if (!this.stopping) this.log.warn('connection to the broker lost; reconnecting');
      }
      if (!this.stopping) this.st.state = 'reconnecting';
    });
    client.on('offline', () => { if (!this.stopping) this.st.state = 'offline'; });
    client.on('error', (e) => {
      this.st.lastError = e.message;
      this.log.warn(`broker connection error: ${e.message}`);
    });
  }

  /**
   * Handles one message. Infrastructure failures are retried until they recover or the service
   * stops (the message stays unacknowledged). Other failures are retried MAX_ATTEMPTS_NON_INFRA
   * times, then the message is given up as PROCESSING_FAILED so it cannot block the queue.
   */
  private async process(packet: IPublishPacket): Promise<void> {
    this.st.counters.received++;
    this.st.lastMessageAt = new Date().toISOString();
    const payload = Buffer.isBuffer(packet.payload) ? packet.payload : Buffer.from(packet.payload);
    let failures = 0;
    let lastFailure: Error | null = null;
    for (let attempt = 0; ; attempt++) {
      if (this.stopping) throw new Error('service stopping');
      try {
        const result = lastFailure && failures >= MAX_ATTEMPTS_NON_INFRA
          ? await this.handler.failed(packet.topic, payload, lastFailure)
          : await this.handler.handle(packet.topic, payload);
        const o = result.outcome;
        if (o.kind === 'telemetry') {
          if (o.replay) this.st.counters.replays++;
          else if (o.status === 'ACCEPTED') this.st.counters.accepted++;
          else if (o.status === 'PARTIALLY_ACCEPTED') this.st.counters.partiallyAccepted++;
          else this.st.counters.rejectedBatches++;
        } else if (o.kind === 'rejected') this.st.counters.rejectedMessages++;
        else if (o.kind === 'status' && o.transition) this.st.counters.statusTransitions++;
        if (result.ack) this.publishAck(result.ack.topic, result.ack.message);
        return;
      } catch (e) {
        // Only non-infrastructure failures count towards giving up; an outage retries for as long as it lasts.
        if (!isInfrastructureError(e)) {
          failures++;
          lastFailure = e as Error;
        }
        this.st.counters.transientRetries++;
        const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]!;
        this.st.lastError = `processing ${packet.topic} failed (attempt ${attempt + 1}, retrying in ${delay} ms): ${(e as Error).message}`;
        this.log.error(this.st.lastError);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  private publishAck(topic: string, message: unknown): void {
    this.client?.publish(topic, JSON.stringify(message), { qos: MQTT_QOS, properties: { contentType: 'application/json' } }, (err) => {
      if (err) this.log.warn(`ack to ${topic} not delivered: ${err.message}`);
      else this.st.counters.acksPublished++;
    });
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    this.st.state = this.cfg ? 'stopped' : 'disabled';
    if (this.client) await this.client.endAsync(false).catch(() => undefined);
  }
}
