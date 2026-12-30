import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { OutcomeStatus } from '@tscrm/assurance-contracts';
import { PrismaService, type Principal } from '@tscrm/service-kit';
import { RecordStatusService, systemPrincipal } from '../records/record-status';
import { LifecycleEventsService } from '../records/lifecycle-events';
import { RecordsService } from '../records/records.service';
import { ClarificationsService } from './clarifications.service';
import type { EngineeringReviewDto, ReviewDto } from './inspections.dto';

const TX = { timeout: 20_000 };

/**
 * Human decisions on a submitted inspection. The status model enforces who may decide and that
 * nobody verifies or resolves their own work; this service sequences the transitions.
 */
@Injectable()
export class ReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: RecordsService,
    private readonly status: RecordStatusService,
    private readonly lifecycle: LifecycleEventsService,
  ) {}

  /** Supervisor (or engineer) review of the procedure: VERIFY, REJECT, or RETURN for rework. */
  async review(p: Principal, recordId: string, dto: ReviewDto) {
    return this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      const inspection = await tx.inspectionInstance.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' } });
      if (!inspection || inspection.status !== 'SUBMITTED') throw new ConflictException('There is no submitted inspection to review');
      const note = dto.note?.trim();

      if (dto.decision === 'VERIFY') {
        const open = await ClarificationsService.open(tx, record.id);
        if (open) throw new ConflictException(`${open} clarification request(s) are still unanswered; the procedure cannot be verified until they are answered`);
        const r = await this.status.apply(tx, p, record, { verification: 'VERIFIED' }, { justification: note, payload: { inspectionId: inspection.id } });
        await tx.inspectionInstance.update({ where: { id: inspection.id }, data: { status: 'LOCKED' } });
        await this.lifecycle.maintenanceVerified(tx, record, { verificationStatus: 'VERIFIED', reviewedBy: p.id, reviewedAt: new Date(), comment: note ?? null });
        return r;
      }
      if (dto.decision === 'REJECT') {
        const r = await this.status.apply(tx, p, record, { verification: 'REJECTED' }, { justification: note, payload: { inspectionId: inspection.id } });
        await this.lifecycle.maintenanceVerified(tx, record, { verificationStatus: 'REJECTED', reviewedBy: p.id, reviewedAt: new Date(), comment: note ?? null });
        return r;
      }

      // RETURN: send the inspection back to the technician. Verification goes back to
      // NOT_SUBMITTED, execution to IN_PROGRESS, and the outcome waits for new measurements.
      const path =
        record.verificationStatus === 'PENDING_REVIEW' ? (['INCOMPLETE', 'NOT_SUBMITTED'] as const)
        : record.verificationStatus === 'INCOMPLETE' || record.verificationStatus === 'REJECTED' ? (['NOT_SUBMITTED'] as const)
        : null;
      if (!path) throw new ConflictException(`Verification is ${record.verificationStatus}; it cannot be returned`);
      if (!p.roles.some((r) => r === 'MAINTENANCE_SUPERVISOR' || r === 'HVAC_ENGINEER')) throw new ForbiddenException('Only a maintenance supervisor or HVAC engineer can return work');
      if (record.performedBy.includes(p.id)) throw new ForbiddenException('Segregation of duties: the person who performed the work cannot review it');

      let r = await this.status.apply(tx, p, record, { verification: [...path] }, { justification: note, payload: { inspectionId: inspection.id, decision: 'RETURN' } });
      r = await this.status.apply(tx, p, r, { execution: 'IN_PROGRESS', data: { telemetryWindowEndsAt: null } }, { justification: note });
      if (r.outcomeStatus !== 'PENDING_MEASUREMENT') {
        r = await this.status.apply(tx, systemPrincipal(p.companyId), r, { outcome: 'PENDING_MEASUREMENT', data: { engineeringReviewRequired: false } }, { payload: { reason: 'Inspection returned for rework' } });
      }
      await tx.inspectionInstance.update({ where: { id: inspection.id }, data: { status: 'RETURNED' } });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'INSPECTION_RETURNED', justification: note, payload: { inspectionId: inspection.id } });
      return r;
    }, TX);
  }

  /**
   * HVAC engineer review. CONFIRM accepts the engine's result; for an INCONCLUSIVE outcome the
   * engineer resolves it with a written justification (the status model forbids anything else,
   * and never lets a person turn UNSUCCESSFUL into SUCCESSFUL).
   */
  async engineeringReview(p: Principal, recordId: string, dto: EngineeringReviewDto) {
    return this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      if (!record.engineeringReviewRequired) throw new ConflictException('This record does not require engineering review');
      if (record.engineeringReviewedBy) throw new ConflictException('Engineering review is already recorded');
      if (record.verificationStatus !== 'VERIFIED') throw new ConflictException('The procedure must be verified before engineering review');
      if (record.outcomeStatus === 'PENDING_MEASUREMENT') throw new ConflictException('The outcome is still being measured');
      if (record.performedBy.includes(p.id)) throw new ForbiddenException('Segregation of duties: the person who performed the work cannot review it');
      const open = await ClarificationsService.open(tx, record.id);
      if (open) throw new ConflictException(`${open} clarification request(s) are still unanswered`);

      const justification = dto.justification.trim();
      const data = { engineeringReviewedBy: p.id, engineeringReviewedAt: new Date() };
      let outcome: OutcomeStatus | undefined;
      if (dto.resolution === 'CONFIRM') {
        if (record.outcomeStatus === 'INCONCLUSIVE') throw new ConflictException('An INCONCLUSIVE outcome must be resolved to a result, not confirmed');
      } else {
        if (record.outcomeStatus !== 'INCONCLUSIVE') throw new ConflictException('Outcome results are set by the verification engine; only an INCONCLUSIVE outcome can be resolved');
        outcome = dto.resolution;
      }
      const r = await this.status.apply(tx, p, record, { outcome, data }, { justification, payload: { resolution: dto.resolution } });
      await this.records.appendEvent(tx, p, record.id, {
        eventType: 'ENGINEERING_REVIEW',
        justification,
        payload: { resolution: dto.resolution, outcomeBefore: record.outcomeStatus, outcomeAfter: r.outcomeStatus },
      });
      return r;
    }, TX);
  }
}
