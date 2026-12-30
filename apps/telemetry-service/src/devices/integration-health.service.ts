import { Injectable } from '@nestjs/common';
import type { IntegrationFacts, KpiFacts } from '@tscrm/assurance-core';
import { PrismaService } from '@tscrm/service-kit';
import { MqttIngestionService } from '../mqtt/mqtt-ingestion.service';

/** telemetry-service's part of integration health (Phase 6): facts only, judged in assurance-core. */
@Injectable()
export class TelemetryHealthService {
  constructor(private readonly prisma: PrismaService, private readonly mqtt: MqttIngestionService) {}

  async facts(companyId: string, sinceSeconds = 3600): Promise<NonNullable<IntegrationFacts['telemetry']>> {
    const now = new Date();
    const since = new Date(now.getTime() - sinceSeconds * 1000);
    const [gateways, points, batches, rejections] = await Promise.all([
      this.prisma.gateway.findMany({ where: { companyId }, select: { id: true, serialNumber: true, status: true, lastSeenAt: true, dataPoints: { where: { status: 'ACTIVE' }, select: { staleAfterSeconds: true } } } }),
      this.prisma.dataPoint.findMany({ where: { companyId, status: 'ACTIVE', mappings: { some: { validTo: null } } }, select: { id: true, externalRef: true, lastMeasuredAt: true, staleAfterSeconds: true } }),
      this.prisma.telemetryIngestBatch.findMany({ where: { companyId, receivedAt: { gte: since } }, select: { status: true, accepted: true, rejected: true, duplicates: true } }),
      this.prisma.telemetryMessageRejection.count({ where: { companyId, receivedAt: { gte: since } } }),
    ]);
    const stale = points.filter((d) => !d.lastMeasuredAt || now.getTime() - d.lastMeasuredAt.getTime() > d.staleAfterSeconds * 1000);
    const st = this.mqtt.status();
    return {
      gateways: gateways.map((g) => ({
        id: g.id, serialNumber: g.serialNumber, status: g.status, lastSeenAt: g.lastSeenAt?.toISOString() ?? null,
        maxStaleAfterSeconds: g.dataPoints.length ? Math.max(...g.dataPoints.map((d) => d.staleAfterSeconds)) : null, activePoints: g.dataPoints.length,
      })),
      dataPoints: { active: points.length, stale: stale.map((d) => ({ id: d.id, externalRef: d.externalRef, lastMeasuredAt: d.lastMeasuredAt?.toISOString() ?? null, staleAfterSeconds: d.staleAfterSeconds })) },
      ingestion: {
        since: since.toISOString(), batches: batches.length,
        rejectedBatches: batches.filter((b) => b.status === 'REJECTED').length, partialBatches: batches.filter((b) => b.status === 'PARTIALLY_ACCEPTED').length,
        acceptedReadings: batches.reduce((n, b) => n + b.accepted, 0), rejectedReadings: batches.reduce((n, b) => n + b.rejected, 0), duplicateReadings: batches.reduce((n, b) => n + b.duplicates, 0),
        messageRejections: rejections,
      },
      mqtt: { configured: st.enabled, state: st.state, lastError: st.lastError, reconnects: st.reconnects, lastMessageAt: st.lastMessageAt },
    };
  }
}

/** telemetry-service's KPI facts for a pilot window (Phase 6): counts only, judged in assurance-core computePilotKpis. */
@Injectable()
export class TelemetryKpiService {
  constructor(private readonly prisma: PrismaService) {}

  async facts(companyId: string, assetIds: string[], from: Date, to: Date): Promise<NonNullable<KpiFacts['telemetry']>> {
    const mappings = await this.prisma.sensorMapping.findMany({
      where: { companyId, assetId: { in: assetIds }, validFrom: { lt: to }, OR: [{ validTo: null }, { validTo: { gt: from } }] },
      include: { dataPoint: { select: { id: true, externalRef: true, samplingIntervalSeconds: true, gatewayId: true } } },
    });
    const byPoint = new Map<string, { dp: (typeof mappings)[number]['dataPoint']; seconds: number; ranges: [Date, Date][] }>();
    for (const m of mappings) {
      const s = m.validFrom > from ? m.validFrom : from;
      const e = m.validTo && m.validTo < to ? m.validTo : to;
      if (e <= s) continue;
      const cur = byPoint.get(m.dataPointId) ?? { dp: m.dataPoint, seconds: 0, ranges: [] };
      cur.seconds += (e.getTime() - s.getTime()) / 1000;
      cur.ranges.push([s, e]);
      byPoint.set(m.dataPointId, cur);
    }
    const ids = [...byPoint.keys()];
    const counts = ids.length ? await this.prisma.$queryRaw<{ data_point_id: string; quality: string; n: number }[]>`
      SELECT data_point_id, quality, count(*)::int AS n FROM telemetry
      WHERE company_id = ${companyId} AND data_point_id = ANY(${ids}) AND measured_at >= ${from} AND measured_at < ${to}
      GROUP BY data_point_id, quality` : [];
    const latency = ids.length ? await this.prisma.$queryRaw<{ ms: number }[]>`
      SELECT (extract(epoch FROM (received_at - measured_at)) * 1000)::float8 AS ms FROM telemetry
      WHERE company_id = ${companyId} AND data_point_id = ANY(${ids}) AND measured_at >= ${from} AND measured_at < ${to}
      ORDER BY measured_at DESC LIMIT 20000` : [];
    const n = (id: string, q: string) => counts.find((c) => c.data_point_id === id && c.quality === q)?.n ?? 0;
    const points = [...byPoint.entries()].map(([id, x]) => {
      const good = n(id, 'GOOD'); const uncertain = n(id, 'UNCERTAIN'); const bad = n(id, 'BAD');
      return { dataPointId: id, externalRef: x.dp.externalRef, samplingIntervalSeconds: x.dp.samplingIntervalSeconds, mappedSeconds: Math.round(x.seconds), received: good + uncertain + bad, good, uncertain, bad };
    });

    // Gateway presence is known only from MQTT status messages (retained presence and the last will).
    const gatewayIds = [...new Set(mappings.map((m) => m.dataPoint.gatewayId).filter((g): g is string => !!g))];
    const gateways = await this.prisma.gateway.findMany({ where: { companyId, id: { in: gatewayIds } }, select: { id: true, serialNumber: true, mqttAccount: { select: { status: true } } } });
    const windowSeconds = (to.getTime() - from.getTime()) / 1000;
    const out: NonNullable<KpiFacts['telemetry']>['gateways'] = [];
    for (const g of gateways) {
      const mqtt = !!g.mqttAccount;
      if (!mqtt) { out.push({ id: g.id, serialNumber: g.serialNumber, mqtt, onlineSeconds: null, observedSeconds: windowSeconds, disconnections: 0 }); continue; }
      const [before, events] = await Promise.all([
        this.prisma.deviceStatusEvent.findFirst({ where: { companyId, gatewayId: g.id, deviceId: null, dataPointId: null, occurredAt: { lt: from } }, orderBy: { occurredAt: 'desc' } }),
        this.prisma.deviceStatusEvent.findMany({ where: { companyId, gatewayId: g.id, deviceId: null, dataPointId: null, occurredAt: { gte: from, lt: to } }, orderBy: { occurredAt: 'asc' } }),
      ]);
      if (!before && events.length === 0) { out.push({ id: g.id, serialNumber: g.serialNumber, mqtt, onlineSeconds: null, observedSeconds: windowSeconds, disconnections: 0 }); continue; }
      // Observed from the first known state: before the window, or the first event inside it.
      let state = before?.status ?? null;
      let cursor = before ? from : events[0]!.occurredAt;
      let online = 0;
      for (const e of events) {
        if (state === 'GATEWAY_ONLINE') online += (e.occurredAt.getTime() - cursor.getTime()) / 1000;
        state = e.status; cursor = e.occurredAt;
      }
      if (state === 'GATEWAY_ONLINE') online += (to.getTime() - cursor.getTime()) / 1000;
      const observed = (to.getTime() - (before ? from : events[0]!.occurredAt).getTime()) / 1000;
      out.push({ id: g.id, serialNumber: g.serialNumber, mqtt, onlineSeconds: Math.round(online), observedSeconds: Math.round(observed), disconnections: events.filter((e) => e.status !== 'GATEWAY_ONLINE').length });
    }
    return { points, latencyMs: latency.map((l) => l.ms), gateways: out };
  }
}
