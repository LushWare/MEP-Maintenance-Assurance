import { BadRequestException, Injectable } from '@nestjs/common';
import { isStale, type Sample } from '@tscrm/assurance-core';
import { Prisma, PrismaService } from '@tscrm/service-kit';
import { AssetDirectory } from '../asset-directory';

interface Row {
  parameter_id: string;
  measured_at: Date;
  value_num: number | null;
  value_bool: boolean | null;
  value_text: string | null;
  quality: 'GOOD' | 'UNCERTAIN' | 'BAD';
  quality_flags?: string[];
}

const valueOf = (r: Row): number | boolean | string | null => r.value_num ?? r.value_bool ?? r.value_text;

@Injectable()
export class SamplesService {
  constructor(private readonly prisma: PrismaService, private readonly assets: AssetDirectory) {}

  /**
   * Samples per parameter key in [at - lookback, at], attributed through the sensor mapping that
   * was valid when each reading was measured (re-mapping a sensor never re-attributes history).
   */
  async samples(companyId: string, assetId: string, keys: string[], lookbackSeconds: number, at: Date): Promise<Record<string, Sample[]>> {
    if (!Number.isFinite(lookbackSeconds) || lookbackSeconds <= 0 || lookbackSeconds > 90 * 86400) throw new BadRequestException('lookbackSeconds must be 1..7776000');
    const dir = await this.assets.parameters(companyId, assetId);
    const wanted = dir.parameters.filter((p) => keys.includes(p.parameterKey));
    const out: Record<string, Sample[]> = Object.fromEntries(keys.map((k) => [k, []]));
    if (!wanted.length) return out;
    const keyById = new Map(wanted.map((p) => [p.id, p.parameterKey]));
    const from = new Date(at.getTime() - lookbackSeconds * 1000);
    const rows = await this.prisma.$queryRaw<Row[]>`
      SELECT m.parameter_id, t.measured_at, t.value_num, t.value_bool, t.value_text, t.quality
      FROM telemetry t
      JOIN sensor_mappings m ON m.data_point_id = t.data_point_id
        AND t.measured_at >= m.valid_from AND (m.valid_to IS NULL OR t.measured_at < m.valid_to)
      WHERE t.company_id = ${companyId} AND m.company_id = ${companyId} AND m.asset_id = ${assetId}
        AND m.parameter_id IN (${Prisma.join([...keyById.keys()])})
        AND t.measured_at > ${from} AND t.measured_at <= ${at}
      ORDER BY t.measured_at ASC
      LIMIT 200000`;
    for (const r of rows) out[keyById.get(r.parameter_id)!]!.push({ measuredAt: r.measured_at.toISOString(), value: valueOf(r), quality: r.quality });
    return out;
  }

  /** Latest reading of every currently mapped parameter, with staleness. */
  async latest(companyId: string, assetId: string) {
    const dir = await this.assets.parameters(companyId, assetId);
    const keyById = new Map(dir.parameters.map((p) => [p.id, p]));
    const mappings = await this.prisma.sensorMapping.findMany({ where: { companyId, assetId, validTo: null }, include: { dataPoint: true } });
    const now = new Date();
    const result = [];
    for (const m of mappings) {
      const [r] = await this.prisma.$queryRaw<(Row & { quality_flags: string[] })[]>`
        SELECT ${m.parameterId} AS parameter_id, measured_at, value_num, value_bool, value_text, quality, quality_flags
        FROM telemetry WHERE data_point_id = ${m.dataPointId} AND measured_at >= ${m.validFrom}
        ORDER BY measured_at DESC LIMIT 1`;
      const prm = keyById.get(m.parameterId);
      result.push({
        parameterKey: prm?.parameterKey ?? null,
        unit: prm?.unit ?? m.dataPoint.unit,
        dataPoint: { id: m.dataPointId, externalRef: m.dataPoint.externalRef, source: m.dataPoint.source },
        sensorSlotKey: m.sensorSlotKey,
        latest: r ? { measuredAt: r.measured_at.toISOString(), value: valueOf(r), quality: r.quality, flags: r.quality_flags } : null,
        stale: isStale(r?.measured_at.toISOString() ?? null, now.toISOString(), m.dataPoint.staleAfterSeconds),
      });
    }
    return { assetId, at: now.toISOString(), parameters: result.sort((a, b) => String(a.parameterKey).localeCompare(String(b.parameterKey))) };
  }

  async series(companyId: string, assetId: string, parameterKey: string, hours: number) {
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 31) throw new BadRequestException('hours must be 1..744');
    const s = await this.samples(companyId, assetId, [parameterKey], hours * 3600, new Date());
    return { assetId, parameterKey, hours, samples: (s[parameterKey] ?? []).slice(-5000) };
  }
}
