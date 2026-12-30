import { Injectable } from '@nestjs/common';
import { PrismaService, type DomainEvent } from '@tscrm/service-kit';
import { appendAlertEvent } from '../alerts/alert-history';
import { appendAnomalyEvent } from '../anomalies/anomaly-history';

/** The FSM work-order workflow, as recorded in anomaly and alert histories. */
export const FSM_ACTOR = 'system:fsm-integration';

interface Created {
  recommendationId: string; assuranceRecordId: string; fsmJobId: string; fsmJobNumber?: string | null; requestId?: string; linkId?: string;
  anomalyId?: string | null; kind?: string; coverReason?: string | null; workflow?: string; fsmStatus?: string; fsmPriority?: string | null;
}
interface StatusChanged {
  linkId: string; anomalyId: string | null; coveredAnomalyIds?: string[]; fsmJobId: string; fsmJobNumber: string | null; fsmStatus: string; phase: string;
  changes: { kind: string; from?: unknown; to?: unknown }[]; source: string; observedAt: string; followUpRequired: boolean; recommendationId: string | null; assuranceRecordId: string;
  record?: { executionStatus?: string; verificationStatus?: string; assuranceStatus?: string } | null;
}

/**
 * Brief §14.1: "Anomaly records the associated work order", and the condition is identified as
 * undergoing maintenance while the FSM has the job on site. Only history is written: the anomaly's
 * own status never follows the work order (completion does not clear or resolve it). Each event
 * is recorded once even when the queue delivers it twice.
 */
@Injectable()
export class WorkOrderEventsService {
  constructor(private readonly prisma: PrismaService) {}

  async onCreated(e: DomainEvent): Promise<void> {
    const d = e.data as unknown as Created;
    if (!d.anomalyId) return;
    await this.record(e, [d.anomalyId], 'WORK_ORDER_LINKED', {
      fsmJobId: d.fsmJobId, fsmJobNumber: d.fsmJobNumber ?? null, kind: d.kind ?? 'CREATED', coverReason: d.coverReason ?? null, workflow: d.workflow ?? null,
      fsmStatus: d.fsmStatus ?? null, fsmPriority: d.fsmPriority ?? null, recommendationId: d.recommendationId, assuranceRecordId: d.assuranceRecordId, linkId: d.linkId ?? null, requestId: d.requestId ?? null,
    });
  }

  async onStatusChanged(e: DomainEvent): Promise<void> {
    const d = e.data as unknown as StatusChanged;
    const ids = [...new Set([d.anomalyId, ...(d.coveredAnomalyIds ?? [])].filter((x): x is string => !!x))];
    if (!ids.length) return;
    await this.record(e, ids, 'WORK_ORDER_UPDATED', {
      fsmJobId: d.fsmJobId, fsmJobNumber: d.fsmJobNumber, fsmStatus: d.fsmStatus, phase: d.phase, changes: d.changes, source: d.source,
      observedAt: d.observedAt, followUpRequired: d.followUpRequired, recommendationId: d.recommendationId, assuranceRecordId: d.assuranceRecordId, linkId: d.linkId,
      record: d.record ?? null,
      ...(d.phase === 'WORK_COMPLETED' ? { note: 'The FSM reports the work completed. The condition is judged from the inspection, its verification and later monitoring, not from the job.' } : {}),
      ...(d.phase === 'CANCELLED' ? { note: 'The FSM cancelled the job. The anomaly is unchanged; a follow-up decision is required.' } : {}),
    });
  }

  private async record(e: DomainEvent, anomalyIds: string[], eventType: 'WORK_ORDER_LINKED' | 'WORK_ORDER_UPDATED', payload: Record<string, unknown>) {
    for (const anomalyId of anomalyIds) {
      await this.prisma.$transaction(async (tx) => {
        const anomaly = await tx.anomaly.findFirst({ where: { id: anomalyId, companyId: e.companyid }, select: { id: true, status: true } });
        if (!anomaly) return;
        const seen = await tx.anomalyEvent.findFirst({ where: { anomalyId, eventType, payload: { path: ['eventId'], equals: e.id } }, select: { id: true } });
        if (seen) return;
        const body = { ...payload, eventId: e.id };
        await appendAnomalyEvent(tx, e.companyid, anomalyId, { eventType, actorId: FSM_ACTOR, payload: body });
        const alert = await tx.alert.findFirst({ where: { anomalyId, companyId: e.companyid }, select: { id: true } });
        if (alert) await appendAlertEvent(tx, e.companyid, alert.id, { eventType, actorId: FSM_ACTOR, payload: body });
      });
    }
  }
}
