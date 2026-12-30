import { Injectable } from '@nestjs/common';
import { EVENT_TYPES, OutboxService, type Prisma } from '@tscrm/service-kit';

type Tx = Prisma.TransactionClient;
interface RecordRef { id: string; companyId: string; assetId: string; recordNumber: string; recommendationId: string | null }

/**
 * Phase 4 M6: the Phase 3 inspection and its verification as domain events, so the anomaly
 * history and post-maintenance monitoring (monitoring-service) learn of them. The events name every
 * anomaly the record's work covers: the recommendation's own, and those whose requests were
 * linked to this record's FSM job instead of creating another.
 */
@Injectable()
export class LifecycleEventsService {
  constructor(private readonly outbox: OutboxService) {}

  private async context(tx: Tx, record: RecordRef) {
    const rec = record.recommendationId
      ? await tx.maintenanceRecommendation.findFirst({ where: { id: record.recommendationId }, select: { anomalyId: true } })
      : null;
    const links = await tx.fsmWorkOrderLink.findMany({
      where: { assuranceRecordId: record.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, fsmJobNumber: true, closedAt: true, followUpDecision: true, coveredRequests: { select: { anomalyId: true } } },
    });
    const live = links.find((l) => !l.followUpDecision) ?? null;
    const anomalyIds = [...new Set([rec?.anomalyId, ...links.flatMap((l) => l.coveredRequests.map((c) => c.anomalyId))].filter((x): x is string => !!x))];
    return {
      assetId: record.assetId, recordNumber: record.recordNumber, recommendationId: record.recommendationId,
      anomalyIds, workOrderLinkId: live?.id ?? null, fsmJobNumber: live?.fsmJobNumber ?? null,
    };
  }

  async inspectionCompleted(tx: Tx, record: RecordRef, i: { inspectionId: string; procedureVersionId: string; submittedBy: string; submittedAt: Date }) {
    await this.outbox.add(tx, {
      type: EVENT_TYPES.InspectionCompleted, module: 'assurance-records', companyId: record.companyId, subject: record.id,
      data: {
        inspectionId: i.inspectionId, assuranceRecordId: record.id, procedureVersionId: i.procedureVersionId, submittedBy: i.submittedBy,
        submittedAt: i.submittedAt.toISOString(), missingRequiredSteps: [], ...(await this.context(tx, record)),
      },
    });
  }

  async maintenanceVerified(tx: Tx, record: RecordRef, v: { verificationStatus: 'VERIFIED' | 'REJECTED' | 'INCOMPLETE'; reviewedBy: string; reviewedAt: Date; comment?: string | null }) {
    await this.outbox.add(tx, {
      type: EVENT_TYPES.MaintenanceVerified, module: 'assurance-records', companyId: record.companyId, subject: record.id,
      data: {
        assuranceRecordId: record.id, verificationStatus: v.verificationStatus, reviewedBy: v.reviewedBy, reviewedAt: v.reviewedAt.toISOString(),
        comment: v.comment ?? null, ...(await this.context(tx, record)),
      },
    });
  }
}
