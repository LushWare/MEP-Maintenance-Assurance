import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  gatewayTopic, MQTT_QOS,
  type GatewayStatusMessage, type TelemetryAck, type TelemetryBatch, type TelemetryReading,
} from '@tscrm/assurance-contracts';
import mqtt, { type IClientOptions, type MqttClient } from 'mqtt';
import { sample, type PointSpec } from './signals';

export const AGENT_VERSION = 'hvactor-gateway-sim/0.1.0';

export interface GatewayOptions {
  brokerUrl: string;
  /** CA that signed the broker certificate (PEM). */
  ca?: Buffer;
  companyId: string;
  serial: string;
  credential: string;
  points: PointSpec[];
  /** One reading per point every sampleIntervalMs. */
  sampleIntervalMs?: number;
  /** Samples per point collected into one batch. */
  samplesPerBatch?: number;
  /** Overrides for negative tests (default: the serial, as the broker requires). */
  clientId?: string;
  username?: string;
  reconnectPeriodMs?: number;
  publishTimeoutMs?: number;
  /** A published batch with no application ack after this long is sent again (default 20 s). */
  ackTimeoutMs?: number;
  log?: (msg: string) => void;
}

export interface GatewayStats {
  samples: number;
  batchesCreated: number;
  batchesCreatedOffline: number;
  published: number;
  publishFailures: number;
  acks: number;
  /** Batches sent again because no application ack arrived in time. */
  resends: number;
  /** PUBACKs with a non-zero success code (16 = no matching subscribers). */
  pubackWarnings: number;
  maxBuffered: number;
  connects: number;
  disconnects: number;
}

/**
 * A simulated field gateway on the MQTT uplink (doc 20 §6).
 *
 *  - connects with TLS, username = serial, password = credential, client id = serial;
 *  - registers its will: retained OFFLINE/CONNECTION_LOST on its status topic, and publishes a
 *    retained ONLINE after connecting;
 *  - samples its points, groups readings into hvactor.telemetry.batch/v1 batches and keeps them in
 *    a store-and-forward buffer; batches made while disconnected are marked buffered=true;
 *  - end-to-end delivery: a batch leaves the gateway's custody only when HVACtor's application
 *    acknowledgement (hvactor.telemetry.ack/v1) arrives, not at the broker's PUBACK, which only
 *    means the broker has it. With no ack within ackTimeoutMs it is sent again under the same
 *    batchId; the ingestion service answers a repeat with replay=true and stores nothing twice.
 *
 * Events: 'connect', 'close', 'ack' (TelemetryAck), 'published' (batch).
 */
export class SimulatedGateway extends EventEmitter {
  client: MqttClient | null = null;
  /** Not yet accepted by the broker. */
  readonly buffer: TelemetryBatch[] = [];
  /** Accepted by the broker (PUBACK), waiting for HVACtor's application ack. */
  readonly inflight = new Map<string, { batch: TelemetryBatch; sentAt: number }>();
  readonly acks = new Map<string, TelemetryAck>();
  readonly batches: TelemetryBatch[] = [];
  readonly stats: GatewayStats = { samples: 0, batchesCreated: 0, batchesCreatedOffline: 0, published: 0, publishFailures: 0, acks: 0, resends: 0, pubackWarnings: 0, maxBuffered: 0, connects: 0, disconnects: 0 };
  private pending: TelemetryReading[] = [];
  private seq = 0;
  private timer: NodeJS.Timeout | null = null;
  private resendTimer: NodeJS.Timeout | null = null;
  private flushing = false;
  private readonly startedAt = new Date();
  private readonly log: (msg: string) => void;

  constructor(readonly opts: GatewayOptions) {
    super();
    this.log = opts.log ?? (() => undefined);
  }

  topic(channel: 'telemetry' | 'status' | 'ack' | 'config'): string {
    return gatewayTopic(this.opts.companyId, this.opts.serial, channel);
  }

  get connected(): boolean {
    return !!this.client?.connected;
  }

  private statusMessage(state: 'ONLINE' | 'OFFLINE', reason: GatewayStatusMessage['reason'], at = true): GatewayStatusMessage {
    return { schema: 'hvactor.gateway.status/v1', gatewayId: this.opts.serial, state, reason, ...(at ? { at: new Date().toISOString() } : {}), agentVersion: AGENT_VERSION };
  }

  clientOptions(): IClientOptions {
    return {
      protocolVersion: 5,
      clientId: this.opts.clientId ?? this.opts.serial,
      username: this.opts.username ?? this.opts.serial,
      password: this.opts.credential,
      ca: this.opts.ca,
      rejectUnauthorized: true,
      clean: false,
      properties: { sessionExpiryInterval: 3600 },
      reconnectPeriod: this.opts.reconnectPeriodMs ?? 1000,
      connectTimeout: 5000,
      keepalive: 15,
      will: { topic: this.topic('status'), payload: Buffer.from(JSON.stringify(this.statusMessage('OFFLINE', 'CONNECTION_LOST', false))), qos: MQTT_QOS, retain: true },
    };
  }

  /** Connects; resolves on the first CONNACK, rejects if the broker refuses (bad credential, not authorised). */
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const c = mqtt.connect(this.opts.brokerUrl, this.clientOptions());
      this.client = c;
      let settled = false;
      c.on('connect', () => {
        this.stats.connects++;
        this.log(`connected to ${this.opts.brokerUrl} as ${this.opts.serial}`);
        c.publish(this.topic('status'), JSON.stringify(this.statusMessage('ONLINE', 'CONNECTED')), { qos: MQTT_QOS, retain: true });
        c.subscribe(this.topic('ack'), { qos: MQTT_QOS });
        this.emit('connect');
        this.armResend();
        void this.flush();
        if (!settled) { settled = true; resolve(); }
      });
      c.on('message', (topic, payload) => {
        if (topic !== this.topic('ack')) return;
        try {
          const ack = JSON.parse(payload.toString('utf8')) as TelemetryAck;
          if (ack.batchId) {
            this.acks.set(ack.batchId, ack);
            this.inflight.delete(ack.batchId); // any ack, REJECTED included, is final: resending would not change it
          }
          this.stats.acks++;
          this.emit('ack', ack);
        } catch {
          this.log(`unreadable ack: ${payload.toString('utf8').slice(0, 200)}`);
        }
      });
      c.on('close', () => {
        if (this.stats.connects > this.stats.disconnects) {
          this.stats.disconnects++;
          this.log('disconnected; buffering until the broker is back');
          this.emit('close');
        }
      });
      c.on('error', (e) => {
        this.log(`connection error: ${e.message}`);
        if (!settled) { settled = true; c.end(true); reject(e); }
      });
    });
  }

  /** Starts periodic sampling (and publishing whenever connected). */
  startSampling(): void {
    const every = this.opts.sampleIntervalMs ?? 5000;
    this.timer = setInterval(() => this.sampleOnce(), every);
  }

  stopSampling(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One reading per point; closes a batch every samplesPerBatch samples. Returns the batch if one was closed. */
  sampleOnce(at = new Date()): TelemetryBatch | null {
    for (const p of this.opts.points) {
      this.pending.push({ dataPointId: p.ref, measuredAt: at.toISOString(), value: sample(p, at, this.startedAt), ...(p.unit ? { unit: p.unit } : {}), seq: this.seq++, sourceQuality: 'GOOD' });
    }
    this.stats.samples++;
    if (this.stats.samples % (this.opts.samplesPerBatch ?? 1) !== 0) return null;
    const batch = this.makeBatch(this.pending);
    this.pending = [];
    this.enqueue(batch);
    return batch;
  }

  makeBatch(readings: TelemetryReading[], over: Partial<TelemetryBatch> = {}): TelemetryBatch {
    return {
      schema: 'hvactor.telemetry.batch/v1',
      gatewayId: this.opts.serial,
      batchId: randomUUID(),
      sentAt: new Date().toISOString(),
      clockSync: { source: 'NTP', synchronized: true },
      buffered: !this.connected,
      readings,
      gatewayHealth: { uptimeSeconds: Math.floor((Date.now() - this.startedAt.getTime()) / 1000), bufferedReadings: this.buffer.reduce((n, b) => n + b.readings.length, 0), agentVersion: AGENT_VERSION },
      ...over,
    };
  }

  /** Adds a batch to the store-and-forward buffer and tries to send. */
  enqueue(batch: TelemetryBatch): void {
    this.stats.batchesCreated++;
    if (batch.buffered) this.stats.batchesCreatedOffline++;
    this.batches.push(batch);
    this.buffer.push(batch);
    this.stats.maxBuffered = Math.max(this.stats.maxBuffered, this.buffer.length);
    void this.flush();
  }

  /** Sends buffered batches in order. A batch leaves the buffer only when the broker has acknowledged it. */
  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.connected && this.buffer.length) {
        const batch = this.buffer[0]!;
        try {
          const code = await this.publishJson(this.topic('telemetry'), { ...batch, sentAt: new Date().toISOString() });
          if (code) {
            this.stats.pubackWarnings++;
            this.log(`batch ${batch.batchId} PUBACK reason code ${code}${code === 16 ? ' (no matching subscribers): kept until acknowledged' : ''}`);
          }
          this.buffer.shift();
          if (!this.acks.has(batch.batchId)) this.inflight.set(batch.batchId, { batch, sentAt: Date.now() });
          this.stats.published++;
          this.emit('published', batch);
        } catch (e) {
          this.stats.publishFailures++;
          this.log(`batch ${batch.batchId} not acknowledged by the broker (${(e as Error).message}); kept in the buffer`);
          break;
        }
      }
    } finally {
      this.flushing = false;
    }
  }

  /** Every few seconds, batches waiting too long for their application ack go back to the buffer. */
  private armResend(): void {
    if (this.resendTimer) return;
    const timeout = this.opts.ackTimeoutMs ?? 20_000;
    this.resendTimer = setInterval(() => {
      if (!this.connected) return;
      const due = [...this.inflight.values()].filter((x) => Date.now() - x.sentAt > timeout);
      if (!due.length) return;
      for (const x of due) this.inflight.delete(x.batch.batchId);
      this.buffer.unshift(...due.map((x) => x.batch));
      this.stats.resends += due.length;
      this.log(`${due.length} batch(es) not acknowledged by HVACtor within ${timeout} ms: sending again`);
      void this.flush();
    }, Math.min(5000, Math.max(250, Math.floor(timeout / 4))));
    this.resendTimer.unref?.();
  }

  /** Nothing left to deliver: buffer empty and every published batch acknowledged. */
  get drained(): boolean {
    return this.buffer.length === 0 && this.inflight.size === 0;
  }

  /** QoS 1 publish; resolves with the MQTT 5 PUBACK reason code (0 = success, 135 = not authorised). */
  publishRaw(topic: string, payload: string | Buffer, opts: { retain?: boolean } = {}): Promise<number> {
    const c = this.client;
    if (!c) return Promise.reject(new Error('not connected'));
    const timeoutMs = this.opts.publishTimeoutMs ?? 10_000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no PUBACK within ${timeoutMs} ms`)), timeoutMs);
      c.publish(topic, payload, { qos: MQTT_QOS, retain: opts.retain ?? false, properties: { contentType: 'application/json' } }, (err, packet) => {
        clearTimeout(timer);
        const code = (packet as { reasonCode?: number } | undefined)?.reasonCode ?? 0;
        // mqtt.js reports a failing PUBACK reason code as an error carrying the code.
        const errCode = (err as { code?: number } | undefined)?.code;
        if (err && typeof errCode === 'number') return resolve(errCode);
        if (err) return reject(err);
        resolve(code);
      });
    });
  }

  private async publishJson(topic: string, body: unknown): Promise<number> {
    const code = await this.publishRaw(topic, JSON.stringify(body));
    if (code >= 0x80) throw new Error(`broker refused the publish (reason code ${code})`);
    return code;
  }

  waitForAck(batchId: string, timeoutMs = 15_000): Promise<TelemetryAck> {
    const have = this.acks.get(batchId);
    if (have) return Promise.resolve(have);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.off('ack', on); reject(new Error(`no ack for batch ${batchId} within ${timeoutMs} ms`)); }, timeoutMs);
      const on = (ack: TelemetryAck) => {
        if (ack.batchId !== batchId) return;
        clearTimeout(timer);
        this.off('ack', on);
        resolve(ack);
      };
      this.on('ack', on);
    });
  }

  /** Waits for the next ack matching a predicate (acks for unparseable messages carry no batchId). */
  nextAck(match: (a: TelemetryAck) => boolean, timeoutMs = 15_000): Promise<TelemetryAck> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.off('ack', on); reject(new Error(`no matching ack within ${timeoutMs} ms`)); }, timeoutMs);
      const on = (ack: TelemetryAck) => {
        if (!match(ack)) return;
        clearTimeout(timer);
        this.off('ack', on);
        resolve(ack);
      };
      this.on('ack', on);
    });
  }

  /** Orderly stop: retained OFFLINE/SHUTDOWN, then disconnect (the will is not sent). */
  async stop(): Promise<void> {
    this.stopSampling();
    if (this.resendTimer) clearInterval(this.resendTimer);
    this.resendTimer = null;
    const c = this.client;
    if (!c) return;
    if (c.connected) await this.publishRaw(this.topic('status'), JSON.stringify(this.statusMessage('OFFLINE', 'SHUTDOWN')), { retain: true }).catch(() => undefined);
    await c.endAsync(false).catch(() => undefined);
  }

  /** Simulates power loss: drops the socket without DISCONNECT, so the broker publishes the will. */
  kill(): void {
    this.stopSampling();
    if (this.resendTimer) clearInterval(this.resendTimer);
    this.resendTimer = null;
    const c = this.client;
    if (!c) return;
    c.options.reconnectPeriod = 0;
    (c.stream as unknown as { destroy(): void }).destroy();
    c.end(true);
  }
}
