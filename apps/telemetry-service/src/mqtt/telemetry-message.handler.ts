import { createHash } from 'node:crypto';
import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  gatewayTopic, parseGatewayTopic, validate,
  type GatewayStatusMessage, type ParsedGatewayTopic, type TelemetryAck, type TelemetryBatch, type TelemetryRejectionCode,
} from '@tscrm/assurance-contracts';
import { Prisma, PrismaService } from '@tscrm/service-kit';
import { IngestService } from '../ingest/ingest.service';
import { MQTT_CONFIG, type MqttConfig } from './mqtt.config';

/** A message refused as a whole. Permanent: redelivery would be refused again, so it is acknowledged. */
export class MessageRejected extends Error {
  constructor(
    readonly code: TelemetryRejectionCode,
    message: string,
    readonly details: string[] = [],
    readonly gateway: { id: string; companyId: string } | null = null,
    readonly batchId: string | null = null,
  ) {
    super(message);
  }
}

export type HandleOutcome =
  | { kind: 'telemetry'; status: TelemetryAck['status']; replay: boolean; batchId: string; gatewayId: string }
  | { kind: 'status'; transition: boolean; gatewayId: string; state: GatewayStatusMessage['state'] }
  | { kind: 'rejected'; code: TelemetryRejectionCode; message: string }
  | { kind: 'ignored'; reason: string };

export interface HandleResult {
  outcome: HandleOutcome;
  /** Acknowledgement to publish to the sending gateway, if any. */
  ack?: { topic: string; message: TelemetryAck };
}

type GatewayWithAccount = Prisma.GatewayGetPayload<{ include: { mqttAccount: true } }>;

/**
 * Decides what to do with one MQTT message (doc 20 §5). Pure apart from the database: it never
 * touches the connection, so it can be tested without a broker. Infrastructure failures (database
 * down) are thrown as-is; the caller retries them and does not acknowledge the message meanwhile.
 */
@Injectable()
export class TelemetryMessageHandler {
  private readonly log = new Logger('MqttIngest');
  private readonly maxPayloadBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: IngestService,
    @Optional() @Inject(MQTT_CONFIG) cfg: MqttConfig | null,
  ) {
    this.maxPayloadBytes = cfg?.maxPayloadBytes ?? 5 * 1024 * 1024;
  }

  async handle(topic: string, payload: Buffer): Promise<HandleResult> {
    const parsed = parseGatewayTopic(topic);
    try {
      if (!parsed || (parsed.channel !== 'telemetry' && parsed.channel !== 'status')) {
        throw new MessageRejected('INVALID_TOPIC', `Not a gateway uplink topic: ${topic}`);
      }
      return parsed.channel === 'telemetry' ? await this.telemetry(parsed, payload) : await this.status(parsed, payload);
    } catch (e) {
      if (!(e instanceof MessageRejected)) throw e;
      return this.reject(topic, parsed, payload, e);
    }
  }

  /**
   * Gives up on a message that keeps failing for a reason that is not an infrastructure outage
   * (a "poison" message), so it cannot block the messages queued behind it. Recorded as
   * PROCESSING_FAILED and acknowledged REJECTED; the gateway may resend it under the same batchId.
   */
  async failed(topic: string, payload: Buffer, error: Error): Promise<HandleResult> {
    const parsed = parseGatewayTopic(topic);
    let gateway: { id: string; companyId: string } | null = null;
    if (parsed) {
      const gw = await this.prisma.gateway.findUnique({ where: { serialNumber: parsed.gatewaySerial } });
      if (gw && gw.companyId === parsed.companyId) gateway = { id: gw.id, companyId: gw.companyId };
    }
    let batchId: string | null = null;
    try {
      const b = JSON.parse(payload.toString('utf8')) as { batchId?: unknown };
      if (typeof b.batchId === 'string' && /^[0-9a-f-]{36}$/i.test(b.batchId)) batchId = b.batchId;
    } catch { /* unreadable: no batch id */ }
    this.log.error(`giving up on ${topic}: ${error.message}`);
    return this.reject(topic, parsed, payload, new MessageRejected('PROCESSING_FAILED', `Processing failed: ${error.message}`, [], gateway, batchId));
  }

  private async reject(topic: string, parsed: ParsedGatewayTopic | null, payload: Buffer, e: MessageRejected): Promise<HandleResult> {
    // Refusals found before the gateway lookup (bad JSON, contract, mismatch) are still attributed to
    // the topic's gateway when it exists in the topic's company: the broker ACL has authenticated the
    // sender as that gateway, so its tenant can see what it sent.
    if (!e.gateway && parsed) {
      const gw = await this.prisma.gateway.findUnique({ where: { serialNumber: parsed.gatewaySerial } });
      if (gw && gw.companyId === parsed.companyId) e = new MessageRejected(e.code, e.message, e.details, { id: gw.id, companyId: gw.companyId }, e.batchId);
    }
    await this.recordRejection(topic, payload, e);
    this.log.warn(`rejected ${topic}: ${e.code} ${e.message}`);
    const result: HandleResult = { outcome: { kind: 'rejected', code: e.code, message: e.message } };
    // Only telemetry gets an ack, and only on the sender's own ack topic (the broker ACL guarantees the sender owns the topic).
    if (parsed?.channel === 'telemetry') {
      result.ack = {
        topic: gatewayTopic(parsed.companyId, parsed.gatewaySerial, 'ack'),
        message: {
          schema: 'hvactor.telemetry.ack/v1', gatewayId: parsed.gatewaySerial, batchId: e.batchId, status: 'REJECTED', receivedAt: new Date().toISOString(),
          error: { code: e.code, message: e.message.slice(0, 500), ...(e.details.length ? { details: e.details.slice(0, 20).map((d) => d.slice(0, 500)) } : {}) },
        },
      };
    }
    return result;
  }

  /** JSON + contract + the payload names the gateway of the topic. */
  private parse<T extends { gatewayId: string }>(t: ParsedGatewayTopic, payload: Buffer, schema: 'telemetryBatch' | 'gatewayStatus'): T {
    if (payload.length > this.maxPayloadBytes) throw new MessageRejected('PAYLOAD_TOO_LARGE', `Payload is ${payload.length} bytes; the limit is ${this.maxPayloadBytes}`);
    let body: unknown;
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch (e) {
      throw new MessageRejected('INVALID_JSON', `Payload is not JSON: ${(e as Error).message}`);
    }
    const batchId = typeof (body as { batchId?: unknown })?.batchId === 'string' && /^[0-9a-f-]{36}$/i.test((body as { batchId: string }).batchId) ? (body as { batchId: string }).batchId : null;
    const v = validate(schema, body);
    if (!v.valid) throw new MessageRejected('SCHEMA_INVALID', `Payload does not match ${schema === 'telemetryBatch' ? 'hvactor.telemetry.batch/v1' : 'hvactor.gateway.status/v1'}`, v.errors, null, batchId);
    const doc = body as T;
    if (doc.gatewayId !== t.gatewaySerial) {
      throw new MessageRejected('GATEWAY_MISMATCH', `Payload gatewayId "${doc.gatewayId}" does not match the topic's gateway "${t.gatewaySerial}"`, [], null, batchId);
    }
    return doc;
  }

  /** The gateway named by the topic exists, belongs to the topic's company, and may use MQTT. */
  private async gateway(t: ParsedGatewayTopic, batchId: string | null): Promise<GatewayWithAccount> {
    const gw = await this.prisma.gateway.findUnique({ where: { serialNumber: t.gatewaySerial }, include: { mqttAccount: true } });
    if (!gw) throw new MessageRejected('UNKNOWN_GATEWAY', `No gateway with serial ${t.gatewaySerial}`, [], null, batchId);
    const ref = { id: gw.id, companyId: gw.companyId };
    if (gw.companyId !== t.companyId) throw new MessageRejected('TENANT_MISMATCH', `Gateway ${t.gatewaySerial} does not belong to company ${t.companyId}`, [], ref, batchId);
    if (gw.status === 'RETIRED') throw new MessageRejected('GATEWAY_RETIRED', `Gateway ${t.gatewaySerial} is retired`, [], ref, batchId);
    if (gw.mqttAccount?.status !== 'ACTIVE') throw new MessageRejected('MQTT_NOT_ENABLED', `MQTT is not enabled for gateway ${t.gatewaySerial}`, [], ref, batchId);
    return gw;
  }

  private async telemetry(t: ParsedGatewayTopic, payload: Buffer): Promise<HandleResult> {
    const batch = this.parse<TelemetryBatch>(t, payload, 'telemetryBatch');
    const gw = await this.gateway(t, batch.batchId);
    let r;
    try {
      r = await this.ingest.ingestBatch(gw, batch, 'MQTT');
    } catch (e) {
      // A 4xx from the shared ingestion core is a property of the message, not of the infrastructure.
      if (e instanceof HttpException && e.getStatus() < 500) {
        throw new MessageRejected('SCHEMA_INVALID', e.message, [], { id: gw.id, companyId: gw.companyId }, batch.batchId);
      }
      throw e;
    }
    this.log.log(`batch ${batch.batchId} from ${t.gatewaySerial}: ${r.status}${r.replay ? ' (replay)' : ''} accepted=${r.accepted} rejected=${r.rejected} duplicates=${r.duplicates}${batch.buffered ? ' buffered' : ''}`);
    return {
      outcome: { kind: 'telemetry', status: r.status, replay: r.replay, batchId: batch.batchId, gatewayId: gw.id },
      ack: {
        topic: gatewayTopic(t.companyId, t.gatewaySerial, 'ack'),
        message: {
          schema: 'hvactor.telemetry.ack/v1', gatewayId: t.gatewaySerial, batchId: batch.batchId, status: r.status, replay: r.replay,
          accepted: r.accepted, rejected: r.rejected, duplicates: r.duplicates, receivedAt: new Date().toISOString(),
          ...(r.rejections?.length ? { rejections: r.rejections.slice(0, 50) } : {}),
        },
      },
    };
  }

  /**
   * Status topic: records ONLINE/OFFLINE transitions in device_status_events and gateways.status.
   * Retained messages are redelivered on every (re)subscription, so only a change of state is recorded.
   */
  private async status(t: ParsedGatewayTopic, payload: Buffer): Promise<HandleResult> {
    if (payload.length === 0) return { outcome: { kind: 'ignored', reason: 'retained status cleared' } };
    const msg = this.parse<GatewayStatusMessage>(t, payload, 'gatewayStatus');
    const gw = await this.gateway(t, null);
    if (gw.status === msg.state) return { outcome: { kind: 'status', transition: false, gatewayId: gw.id, state: msg.state } };
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.gateway.update({
        where: { id: gw.id },
        data: {
          status: msg.state,
          ...(msg.state === 'ONLINE' ? { lastSeenAt: now } : {}),
          ...(msg.agentVersion ? { agentVersion: msg.agentVersion } : {}),
          ...(msg.firmwareVersion ? { firmwareVersion: msg.firmwareVersion } : {}),
        },
      });
      await tx.deviceStatusEvent.create({
        data: {
          companyId: gw.companyId, gatewayId: gw.id, status: `GATEWAY_${msg.state}`, reason: msg.reason ?? null, occurredAt: now,
          payload: { transport: 'MQTT', topic: gatewayTopic(t.companyId, t.gatewaySerial, 'status'), previous: gw.status, message: msg } as unknown as Prisma.InputJsonValue,
        },
      });
    });
    this.log.log(`gateway ${t.gatewaySerial}: ${gw.status} -> ${msg.state}${msg.reason ? ` (${msg.reason})` : ''}`);
    return { outcome: { kind: 'status', transition: true, gatewayId: gw.id, state: msg.state } };
  }

  private async recordRejection(topic: string, payload: Buffer, e: MessageRejected): Promise<void> {
    await this.prisma.telemetryMessageRejection.create({
      data: {
        companyId: e.gateway?.companyId ?? null,
        gatewayId: e.gateway?.id ?? null,
        transport: 'MQTT',
        topic: topic.slice(0, 512),
        reasonCode: e.code,
        message: e.message.slice(0, 1000),
        details: e.details.length ? (e.details.slice(0, 20) as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        batchId: e.batchId,
        payloadSha256: createHash('sha256').update(payload).digest('hex'),
        payloadBytes: payload.length,
      },
    });
  }
}
