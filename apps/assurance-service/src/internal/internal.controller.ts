import { Controller, Get, Param } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { MaintenanceHistoryEntry } from '@tscrm/assurance-core';
import { CurrentPrincipal, PrismaService, ServiceOnly, type Principal } from '@tscrm/service-kit';

@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * What condition monitoring needs from maintenance: is the asset under maintenance right now
   * (open inspection = maintenance mode, rules suppressed), and when was each requirement last
   * assured (time-based rules).
   */
  @Get('assets/:assetId/maintenance-context')
  async context(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string): Promise<{ maintenanceOverride: boolean; history: Record<string, MaintenanceHistoryEntry> }> {
    const [open, assured] = await Promise.all([
      this.prisma.inspectionInstance.count({ where: { companyId: p.companyId, status: 'IN_PROGRESS', record: { assetId } } }),
      this.prisma.assuranceRecord.findMany({
        where: { companyId: p.companyId, assetId, sealedAt: { not: null }, assuranceStatus: { in: ['ASSURED', 'PARTIALLY_ASSURED'] } },
        select: { sealedAt: true, requirementVersion: { select: { requirement: { select: { requirementKey: true } } } } },
      }),
    ]);
    const history: Record<string, MaintenanceHistoryEntry> = {};
    for (const r of assured) {
      const key = r.requirementVersion.requirement.requirementKey;
      const at = r.sealedAt!.toISOString();
      if (!history[key]?.lastAssuredAt || history[key]!.lastAssuredAt! < at) history[key] = { lastAssuredAt: at }; // running hours since then: monitoring-service, from telemetry usage
    }
    return { maintenanceOverride: open > 0, history };
  }
}
