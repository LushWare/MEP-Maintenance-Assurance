import { timingSafeEqual } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { validate, type TelemetryBatch } from '@tscrm/assurance-contracts';
import { assessReading, dedupeReadings, readingKey, type QualityStatus } from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService } from '@tscrm/service-kit';
import type { Gateway } from '@tscrm/assurance-db';
import { hashCredential } from '../gateways/gateways.service';
import { PartitionMaintenance } from './partition-maintenance';

export type IngestTransport = 'HTTPS' | 'MQTT';

export interface IngestResult {
  batchId: string;
  transport: IngestTransport;
  status: 'ACCEPTED' | 'PARTIALLY_ACCEPTED' | 'REJECTED';
  replay: boolean;
  accepted: number;
  rejected: number;
  duplicates: number;
  quality?: Record<QualityStatus, number>;
  rejections?: { index: number; dataPointId: string; reason: string }[];
}

/** Platform ingestion settings (data handling, not equipment limits). Override per deployment. */
const MAX_FUTURE_SKEW_SECONDS = Number(process.env.TELEMETRY_MAX_FUTURE_SKEW_SECONDS ?? 120);
const LATE_ARRIVAL_SECONDS = Number(process.env.TELEMETRY_LATE_ARRIVAL_SECONDS ?? 900);

/**
 * Gateway uplink over HTTPS (ADR-005) and MQTT (ADR-025): both transports authenticate the gateway
 * their own way and then share ingestBatch(). Idempotent on (gateway, batchId) and on (data point, measuredAt).
 * Every reading of a registered data point is stored with its quality (BAD readings are kept
 * for diagnosis and never used for decisions). Readings for unknown data points are rejected.
 */
@Injectable()
export class IngestService {
  private readonly log = new Logger('Ingest');

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly partitions: PartitionMaintenance,
  ) {}

  async authenticate(authorization: string | undefined, serial: string) {
    const m = authorization?.match(/^Gateway\s+(\S+)$/i);
    if (!m?.[1]) throw new UnauthorizedException('Gateway credential required: "Authorization: Gateway <credential>"');
    const gw = await this.prisma.gateway.findUnique({ where: { serialNumber: serial } });
    const presented = Buffer.from(hashCredential(m[1]), 'hex');
    // Compare even when the gateway is unknown, so timing does not reveal registered serials.
    const stored = Buffer.from(gw?.credentialHash ?? '0'.repeat(64), 'hex');
    if (!gw || presented.length !== stored.length || !timingSafeEqual(presented, stored)) throw new UnauthorizedException('Unknown gateway or wrong credential');
    if (gw.status === 'RETIRED') throw new ForbiddenException('Gateway is retired');
    return gw;
  }

/** HTTPS uplink: contract check, then the gateway credential in the Authorization header. */
  async ingest(authorization: string | undefined, body: unknown): Promise<IngestResult> {
    const v = validate('telemetryBatch', body);
    if (!v.valid) throw new BadRequestException({ message: 'Invalid telemetry batch', errors: v.errors.slice(0, 20) });
    const batch = body as TelemetryBatch;
    const gw = await this.authenticate(authorization, batch.gatewayId);
    return this.ingestBatch(gw, batch, 'HTTPS');
  }

  /**
   * Stores a contract-valid batch for an authenticated gateway. The caller has already checked
   * that the batch belongs to `gw` (HTTPS: credential; MQTT: broker ACL plus topic/payload match).
   */
  async ingestBatch(gw: Gateway, batch: TelemetryBatch, transport: IngestTransport): Promise<IngestResult> {
    const receivedAt = new Date();

    const previous = await this.prisma.telemetryIngestBatch.findUnique({ where: { gatewayId_batchId: { gatewayId: gw.id, batchId: batch.batchId } } });
    if (previous) {
      return { batchId: batch.batchId, transport, status: previous.status, replay: true, accepted: previous.accepted, rejected: previous.rejected, duplicates: previous.duplicates };
    }

    const refs = [...new Set(batch.readings.map((r) => r.dataPointId))];
    const points = await this.prisma.dataPoint.findMany({
      where: { gatewayId: gw.id, externalRef: { in: refs }, status: 'ACTIVE' },
      include: {
        mappings: { where: { validTo: null } },
        calibrations: { orderBy: { calibratedAt: 'desc' }, take: 1 },
      },
    });
    const byRef = new Map(points.map((p) => [p.externalRef, p]));

    const rejections: NonNullable<IngestResult['rejections']> = [];
    const known = batch.readings
      .map((r, index) => ({ r, index, dp: byRef.get(r.dataPointId) }))
      .filter((x) => {
        if (!x.dp) rejections.push({ index: x.index, dataPointId: x.r.dataPointId, reason: 'UNKNOWN_DATA_POINT' });
        return !!x.dp;
      });

    // Duplicates inside the batch and against what is already stored.
    const times = known.map((k) => Date.parse(k.r.measuredAt));
    const stored = new Set<string>();
    if (known.length) {
      const rows = await this.prisma.$queryRaw<{ data_point_id: string; measured_at: Date }[]>`
        SELECT data_point_id, measured_at FROM telemetry
        WHERE data_point_id IN (${Prisma.join([...new Set(known.map((k) => k.dp!.id))])})
          AND measured_at BETWEEN ${new Date(Math.min(...times))} AND ${new Date(Math.max(...times))}`;
      for (const row of rows) stored.add(readingKey(row.data_point_id, row.measured_at.toISOString()));
    }
    const keyed = known.map((k) => ({ ...k.r, dataPointId: k.dp!.id, src: k }));
    const deduped = dedupeReadings(keyed, stored);
    const fresh = deduped.fresh.map((f) => f.src);
    const duplicates = deduped.duplicates;

    const quality: Record<QualityStatus, number> = { GOOD: 0, UNCERTAIN: 0, BAD: 0 };
    const rows = fresh.map(({ r, dp }) => {
      const a = assessReading(r, {
        dataPointId: dp!.id,
        valueType: dp!.valueType.toLowerCase() as 'number' | 'boolean' | 'string',
        unit: dp!.unit,
        measurementRangeMin: dp!.measurementRangeMin,
        measurementRangeMax: dp!.measurementRangeMax,
        calibrationDueAt: dp!.calibrations[0]?.dueAt?.toISOString() ?? null,
        mapped: dp!.mappings.length > 0,
      }, { receivedAt: receivedAt.toISOString(), maxFutureSkewSeconds: MAX_FUTURE_SKEW_SECONDS, lateArrivalSeconds: LATE_ARRIVAL_SECONDS, clockSynchronized: batch.clockSync?.synchronized });
      quality[a.quality]++;
      const value = a.value;
      return Prisma.sql`(${gw.companyId}::text, ${dp!.id}::text, ${new Date(r.measuredAt)}::timestamptz, ${typeof value === 'number' ? value : null}::double precision,
        ${typeof value === 'boolean' ? value : null}::boolean, ${typeof value === 'string' ? value : null}::text, ${r.unit ?? dp!.unit}::text, ${a.quality}::text,
        ${a.flags}::text[], ${r.sourceQuality ?? null}::text, ${r.sourceStatus ?? null}::text, ${r.seq ?? null}::bigint, ${batch.batchId}::text)`;
    });

    if (fresh.length) await this.partitions.ensureFor(fresh.map((f) => new Date(f.r.measuredAt)));

    const accepted = fresh.length;
    const rejected = rejections.length;
    const status: IngestResult['status'] = rejected === 0 ? 'ACCEPTED' : accepted > 0 || duplicates.length > 0 ? 'PARTIALLY_ACCEPTED' : 'REJECTED';
    const assetIds = [...new Set(fresh.flatMap((f) => f.dp!.mappings.map((m) => m.assetId)))];
    const maxMeasuredAt = fresh.length ? new Date(Math.max(...fresh.map((f) => Date.parse(f.r.measuredAt)))).toISOString() : null;

    let raced = 0;
    await this.prisma.$transaction(async (tx) => {
      // Chunked: Postgres allows 65535 bind parameters per statement (13 per reading).
      for (let i = 0; i < rows.length; i += 1000) {
        const inserted = await tx.$queryRaw<{ n: bigint }[]>`
          WITH ins AS (
            INSERT INTO telemetry (company_id, data_point_id, measured_at, value_num, value_bool, value_text, unit, quality, quality_flags, source_quality, source_status, seq, batch_id)
            VALUES ${Prisma.join(rows.slice(i, i + 1000))}
            ON CONFLICT DO NOTHING RETURNING 1)
          SELECT count(*)::bigint AS n FROM ins`;
        raced += Math.min(1000, rows.length - i) - Number(inserted[0]?.n ?? 0);
      }
      const lastByPoint = new Map<string, number>();
      for (const f of fresh) lastByPoint.set(f.dp!.id, Math.max(lastByPoint.get(f.dp!.id) ?? 0, Date.parse(f.r.measuredAt)));
      for (const [id, t] of lastByPoint) {
        await tx.dataPoint.updateMany({ where: { id, OR: [{ lastMeasuredAt: null }, { lastMeasuredAt: { lt: new Date(t) } }] }, data: { lastMeasuredAt: new Date(t) } });
      }
      await tx.gateway.update({
        where: { id: gw.id },
        data: {
          status: 'ONLINE',
          lastSeenAt: receivedAt,
          ...(batch.gatewayHealth ? { lastHealth: batch.gatewayHealth as Prisma.InputJsonValue } : {}),
          ...(batch.gatewayHealth?.firmwareVersion ? { firmwareVersion: batch.gatewayHealth.firmwareVersion } : {}),
          ...(batch.gatewayHealth?.agentVersion ? { agentVersion: batch.gatewayHealth.agentVersion } : {}),
        },
      });
      await tx.telemetryIngestBatch.create({
        data: {
          companyId: gw.companyId,
          gatewayId: gw.id,
          batchId: batch.batchId,
          sentAt: new Date(batch.sentAt),
          receivedAt,
          buffered: batch.buffered ?? false,
          readingCount: batch.readings.length,
          accepted: accepted - raced,
          rejected,
          duplicates: duplicates.length + raced,
          status,
          rejections: rejections.length ? (rejections as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
          transport,
        },
      });
      if (accepted - raced > 0 && maxMeasuredAt) {
        await this.outbox.add(tx, {
          type: EVENT_TYPES.TelemetryReceived,
          module: 'ingest',
          companyId: gw.companyId,
          subject: gw.id,
          // The TelemetryReceived contract (domain-event.schema.json) is transport-independent: no transport field.
          data: { gatewayId: gw.id, batchId: batch.batchId, accepted: accepted - raced, rejected, duplicates: duplicates.length + raced, assetIds, maxMeasuredAt },
        });
      }
    });
    if (raced) this.log.warn(`batch ${batch.batchId}: ${raced} readings raced with a concurrent batch and were counted as duplicates`);

    return { batchId: batch.batchId, transport, status, replay: false, accepted: accepted - raced, rejected, duplicates: duplicates.length + raced, quality, rejections };
  }
}
