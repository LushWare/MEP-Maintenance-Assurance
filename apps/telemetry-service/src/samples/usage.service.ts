import { BadRequestException, Injectable } from '@nestjs/common';
import type { UsageResult } from '@tscrm/assurance-core';
import { PrismaService } from '@tscrm/service-kit';
import { AssetDirectory } from '../asset-directory';

interface Agg {
  n: number;
  first_at: Date | null;
  last_at: Date | null;
  runtime: number | null;
  gap_missing: number | null;
  starts: number;
  first_gap: number | null;
  last_gap: number | null;
  last_v: boolean | null;
}

/** Longest period counted, so a missing assurance date cannot turn into an unbounded scan. */
const MAX_PERIOD_DAYS = 3 * 366;

/**
 * Running time and starts of a boolean run-status parameter, computed in the database.
 *
 * The semantics are those of `usageFromSamples` in @tscrm/assurance-core (the reference): only
 * GOOD boolean readings count; the earlier reading holds until the next one for at most the
 * data point's `stale_after_seconds`; longer gaps, and any lead-in or tail beyond that allowance,
 * are missing, so the totals are lower bounds and `complete` is false. Readings are attributed
 * through the sensor mapping valid when they were measured.
 */
@Injectable()
export class UsageService {
  constructor(private readonly prisma: PrismaService, private readonly assets: AssetDirectory) {}

  async usage(companyId: string, assetId: string, parameterKey: string, since: Date, at: Date): Promise<UsageResult & { parameterKey: string; since: string; at: string; mapped: boolean }> {
    if (Number.isNaN(since.getTime()) || Number.isNaN(at.getTime())) throw new BadRequestException('since and at must be ISO date-times');
    if (since > at) throw new BadRequestException('since must not be after at');
    if (at.getTime() - since.getTime() > MAX_PERIOD_DAYS * 86400_000) throw new BadRequestException(`the period may not exceed ${MAX_PERIOD_DAYS} days`);
    const dir = await this.assets.parameters(companyId, assetId);
    const prm = dir.parameters.find((p) => p.parameterKey === parameterKey);
    const span = (at.getTime() - since.getTime()) / 1000;
    const base = { parameterKey, since: since.toISOString(), at: at.toISOString() };
    if (!prm) return { ...base, mapped: false, runtimeSeconds: 0, starts: 0, missingSeconds: span, complete: span === 0, firstSampleAt: null, lastSampleAt: null, sampleCount: 0 };

    const [r] = await this.prisma.$queryRaw<Agg[]>`
      WITH s AS (
        SELECT t.measured_at, t.value_bool AS v, d.stale_after_seconds::float8 AS gap
        FROM telemetry t
        JOIN sensor_mappings m ON m.data_point_id = t.data_point_id
          AND t.measured_at >= m.valid_from AND (m.valid_to IS NULL OR t.measured_at < m.valid_to)
        JOIN data_points d ON d.id = t.data_point_id
        WHERE t.company_id = ${companyId} AND m.company_id = ${companyId} AND m.asset_id = ${assetId}
          AND m.parameter_id = ${prm.id}
          AND t.quality = 'GOOD' AND t.value_bool IS NOT NULL
          AND t.measured_at >= ${since} AND t.measured_at <= ${at}
      ), o AS (
        SELECT measured_at, v, gap,
               lag(measured_at) OVER w AS pt, lag(v) OVER w AS pv, lag(gap) OVER w AS pg
        FROM s WINDOW w AS (ORDER BY measured_at)
      )
      SELECT count(*)::int AS n,
             min(measured_at) AS first_at,
             max(measured_at) AS last_at,
             sum(CASE WHEN pv THEN least(extract(epoch FROM measured_at - pt), pg) ELSE 0 END)::float8 AS runtime,
             sum(greatest(0, extract(epoch FROM measured_at - pt) - pg)) FILTER (WHERE pt IS NOT NULL)::float8 AS gap_missing,
             (count(*) FILTER (WHERE pv = false AND v = true))::int AS starts,
             (array_agg(gap ORDER BY measured_at ASC))[1] AS first_gap,
             (array_agg(gap ORDER BY measured_at DESC))[1] AS last_gap,
             (array_agg(v ORDER BY measured_at DESC))[1] AS last_v
      FROM o`;

    if (!r || r.n === 0 || !r.first_at || !r.last_at) {
      return { ...base, mapped: true, runtimeSeconds: 0, starts: 0, missingSeconds: span, complete: span === 0, firstSampleAt: null, lastSampleAt: null, sampleCount: 0 };
    }
    const lead = (r.first_at.getTime() - since.getTime()) / 1000;
    const tail = (at.getTime() - r.last_at.getTime()) / 1000;
    const lastGap = r.last_gap ?? 0;
    const missing = Math.max(0, lead - (r.first_gap ?? 0)) + (r.gap_missing ?? 0) + Math.max(0, tail - lastGap);
    const runtime = (r.runtime ?? 0) + (r.last_v ? Math.min(tail, lastGap) : 0);
    return {
      ...base,
      mapped: true,
      runtimeSeconds: runtime,
      starts: r.starts,
      missingSeconds: missing,
      complete: missing === 0,
      firstSampleAt: r.first_at.toISOString(),
      lastSampleAt: r.last_at.toISOString(),
      sampleCount: r.n,
    };
  }
}
