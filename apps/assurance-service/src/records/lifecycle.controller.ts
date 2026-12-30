import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, type Principal } from '@tscrm/service-kit';

/**
 * The assurance part of an anomaly's maintenance lifecycle (Phase 4 M6, brief §16): its
 * recommendations, work-order requests and FSM work orders, and the assurance records with their
 * procedure, inspections and verification. Read from the histories each module already keeps;
 * nothing is copied. The condition-monitoring part (anomaly, alerts, monitoring after maintenance)
 * is GET /api/monitoring/v1/anomalies/:id/lifecycle.
 */
@ApiTags('lifecycle')
@ApiBearerAuth()
@Controller('v1/lifecycle')
export class LifecycleController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiQuery({ name: 'anomalyId', required: true })
  async get(@CurrentPrincipal() p: Principal, @Query('anomalyId') anomalyId?: string) {
    if (!anomalyId) throw new BadRequestException('anomalyId is required');
    const companyId = p.companyId;
    // A recommendation for the anomaly, or a request of another recommendation covering it.
    const direct = await this.prisma.maintenanceRecommendation.findMany({ where: { companyId, anomalyId }, select: { id: true } });
    const viaRequest = await this.prisma.workOrderRequest.findMany({ where: { companyId, anomalyId }, select: { recommendationId: true } });
    const recIds = [...new Set([...direct.map((r) => r.id), ...viaRequest.map((r) => r.recommendationId)])];

    const [recommendations, requests, links, records] = await Promise.all([
      this.prisma.maintenanceRecommendation.findMany({
        where: { companyId, id: { in: recIds } },
        select: { id: true, title: true, status: true, outcome: true, priority: true, anomalyId: true, proposedAt: true, decidedAt: true, events: { orderBy: { seq: 'asc' }, select: { seq: true, eventType: true, fromStatus: true, toStatus: true, actorId: true, occurredAt: true, payload: true } } },
      }),
      this.prisma.workOrderRequest.findMany({
        where: { companyId, OR: [{ recommendationId: { in: recIds } }, { anomalyId }] },
        select: { id: true, recommendationId: true, anomalyId: true, status: true, workflow: true, coveredByLinkId: true, events: { orderBy: { seq: 'asc' }, select: { seq: true, eventType: true, fromStatus: true, toStatus: true, actorId: true, source: true, linkId: true, occurredAt: true, payload: true } } },
      }),
      this.prisma.fsmWorkOrderLink.findMany({
        where: { companyId, OR: [{ recommendationId: { in: recIds } }, { anomalyId }, { coveredRequests: { some: { anomalyId } } }] },
        select: { id: true, fsmJobId: true, fsmJobNumber: true, fsmStatus: true, assignedToId: true, assuranceRecordId: true, recommendationId: true, anomalyId: true, createdAt: true, lastSyncedAt: true },
      }),
      this.prisma.assuranceRecord.findMany({
        where: { companyId, recommendationId: { in: recIds } },
        select: { id: true },
      }),
    ]);
    const recordIds = [...new Set([...records.map((r) => r.id), ...links.map((l) => l.assuranceRecordId)])];
    const fullRecords = await this.prisma.assuranceRecord.findMany({
      where: { companyId, id: { in: recordIds } },
      select: {
        id: true, recordNumber: true, recommendationId: true, executionStatus: true, verificationStatus: true, outcomeStatus: true, assuranceStatus: true,
        procedureVersion: { select: { id: true, version: true, status: true, documentSha256: true, procedure: { select: { procedureKey: true, title: true } } } },
        inspections: { select: { id: true, status: true, procedureVersionId: true, startedAt: true, startedBy: true, submittedAt: true, submittedBy: true } },
        events: { orderBy: { seq: 'asc' }, select: { seq: true, eventType: true, statusKind: true, fromStatus: true, toStatus: true, actorId: true, occurredAt: true, payload: true } },
      },
    });

    const entries = [
      ...recommendations.flatMap((r) => r.events.map((e) => ({ source: 'recommendation' as const, sourceId: r.id, ...e }))),
      ...requests.flatMap((r) => r.events.map(({ source: origin, ...e }) => ({ source: 'work-order' as const, sourceId: r.id, origin, ...e }))),
      ...fullRecords.flatMap((r) => r.events.map((e) => ({ source: 'assurance-record' as const, sourceId: r.id, ...e }))),
    ].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());

    return {
      anomalyId,
      recommendations: recommendations.map(({ events: _e, ...r }) => r),
      requests: requests.map(({ events: _e, ...r }) => r),
      links,
      records: fullRecords.map(({ events: _e, ...r }) => r),
      entries,
    };
  }
}
