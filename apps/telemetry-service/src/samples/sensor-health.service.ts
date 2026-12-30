import { Injectable } from '@nestjs/common';
import type { SensorPointInput } from '@tscrm/assurance-core';
import { PrismaService } from '@tscrm/service-kit';
import { AssetDirectory } from '../asset-directory';
import { DevicesService } from '../devices/devices.service';

/**
 * The raw facts sensor-health detection needs for one asset, per currently mapped parameter:
 * the data point's own configuration (status, stale-after time), its newest reading of any
 * quality, the quality counts and flags of its readings within the stale-after window, its
 * gateway's status and last contact, and the calibration due date. telemetry-service owns all of
 * these; monitoring-service turns them into findings (assurance-core assessSensorHealth).
 */
@Injectable()
export class SensorHealthService {
  constructor(private readonly prisma: PrismaService, private readonly assets: AssetDirectory, private readonly devices: DevicesService) {}

  async inputs(companyId: string, assetId: string, at: Date): Promise<{ assetId: string; at: string; points: SensorPointInput[] }> {
    const dir = await this.assets.parameters(companyId, assetId);
    const keyById = new Map(dir.parameters.map((p) => [p.id, p.parameterKey]));
    const mappings = await this.prisma.sensorMapping.findMany({
      where: { companyId, assetId, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] },
      include: { dataPoint: { include: { gateway: true, calibrations: { orderBy: { calibratedAt: 'desc' }, take: 1 } } } },
    });
    const points: SensorPointInput[] = [];
    for (const m of mappings) {
      const dp = m.dataPoint;
      const since = new Date(Math.max(at.getTime() - dp.staleAfterSeconds * 1000, m.validFrom.getTime()));
      const [counts, flags] = await Promise.all([
        this.prisma.$queryRaw<{ quality: 'GOOD' | 'UNCERTAIN' | 'BAD'; n: number }[]>`
          SELECT quality, count(*)::int AS n FROM telemetry
          WHERE company_id = ${companyId} AND data_point_id = ${dp.id} AND measured_at > ${since} AND measured_at <= ${at}
          GROUP BY quality`,
        this.prisma.$queryRaw<{ flag: string; n: number }[]>`
          SELECT f AS flag, count(*)::int AS n FROM telemetry, unnest(quality_flags) AS f
          WHERE company_id = ${companyId} AND data_point_id = ${dp.id} AND measured_at > ${since} AND measured_at <= ${at} AND quality = 'BAD'
          GROUP BY f`,
      ]);
      const n = (q: string) => counts.find((c) => c.quality === q)?.n ?? 0;
      // A reading from before this mapping belongs to another parameter: it does not count here.
      const last = dp.lastMeasuredAt && dp.lastMeasuredAt >= m.validFrom ? (dp.lastMeasuredAt > at ? at : dp.lastMeasuredAt) : null;
      points.push({
        parameterKey: keyById.get(m.parameterId) ?? m.parameterId,
        dataPointId: dp.id,
        externalRef: dp.externalRef,
        dataPointStatus: dp.status,
        staleAfterSeconds: dp.staleAfterSeconds,
        lastMeasuredAt: last?.toISOString() ?? null,
        window: { good: n('GOOD'), uncertain: n('UNCERTAIN'), bad: n('BAD'), flags: Object.fromEntries(flags.map((f) => [f.flag, f.n])) },
        gateway: dp.gateway ? { id: dp.gateway.id, serialNumber: dp.gateway.serialNumber, status: dp.gateway.status, lastSeenAt: dp.gateway.lastSeenAt?.toISOString() ?? null } : null,
        calibrationDueAt: dp.calibrations[0]?.dueAt?.toISOString() ?? null,
      });
    }
    // Commissioning status rides along for people to see; it changes no finding (ADR-094).
    const commissioning = await this.devices.statusOf(companyId, points.map((x) => x.dataPointId));
    for (const x of points) {
      const c = commissioning.get(x.dataPointId);
      x.commissioning = c ? { status: c.status, reason: c.reason, recordId: c.recordId } : null;
    }
    return { assetId, at: at.toISOString(), points: points.sort((a, b) => a.parameterKey.localeCompare(b.parameterKey) || a.dataPointId.localeCompare(b.dataPointId)) };
  }
}
