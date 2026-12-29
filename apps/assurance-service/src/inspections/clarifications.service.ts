import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { RenderedSection } from '@tscrm/assurance-core';
import { Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import { RecordStatusService } from '../records/record-status';
import { RecordsService } from '../records/records.service';
import type { AnswerClarificationDto, ClarificationDto } from './inspections.dto';

type Tx = Prisma.TransactionClient;
const TX = { timeout: 20_000 };
const REVIEWER_ROLES = ['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'];

/**
 * Clarification requests (doc 26 §2): a reviewer asks the people who performed the work a
 * question about a submitted inspection, without returning it for rework. The question and its
 * single answer are kept (the table refuses changes) and both are written to the record's
 * hash-chained history. While a question is open the procedure cannot be verified and the
 * engineering review cannot be recorded.
 */
@Injectable()
export class ClarificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: RecordsService,
    private readonly status: RecordStatusService,
  ) {}

  async list(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId }, select: { id: true } });
    if (!record) throw new NotFoundException('Record not found');
    return this.prisma.clarificationRequest.findMany({ where: { assuranceRecordId: record.id }, orderBy: { requestedAt: 'asc' } });
  }

  /** Open questions on a record; used by the review steps that must wait for answers. */
  static async open(tx: Tx, recordId: string): Promise<number> {
    return tx.clarificationRequest.count({ where: { assuranceRecordId: recordId, answer: null } });
  }

  async request(p: Principal, recordId: string, dto: ClarificationDto) {
    if (!p.roles.some((r) => REVIEWER_ROLES.includes(r))) throw new ForbiddenException('Only a maintenance supervisor or HVAC engineer asks for clarification');
    return this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      if (record.sealedAt) throw new ConflictException('Record is sealed');
      if (record.performedBy.includes(p.id)) throw new ForbiddenException('Segregation of duties: the person who performed the work cannot review it');
      const inspection = await tx.inspectionInstance.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' } });
      if (!inspection || (inspection.status !== 'SUBMITTED' && inspection.status !== 'LOCKED')) {
        throw new ConflictException('Clarification is asked about a submitted inspection; to have work redone, return it instead');
      }
      const stepKey = dto.stepKey?.trim() || null;
      if (stepKey && !((inspection.renderedForm as unknown as RenderedSection[]) ?? []).some((s) => s.steps.some((st) => st.key === stepKey))) {
        throw new BadRequestException(`Step ${stepKey} is not part of this inspection`);
      }
      const question = dto.question.trim();
      const c = await tx.clarificationRequest.create({
        data: { companyId: p.companyId, assuranceRecordId: record.id, inspectionId: inspection.id, stepKey, question, requestedBy: p.id },
      });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'CLARIFICATION_REQUESTED', payload: { clarificationId: c.id, inspectionId: inspection.id, stepKey, question } });
      return c;
    }, TX);
  }

  async answer(p: Principal, recordId: string, clarificationId: string, dto: AnswerClarificationDto) {
    return this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      if (record.sealedAt) throw new ConflictException('Record is sealed');
      const c = await tx.clarificationRequest.findFirst({ where: { id: clarificationId, assuranceRecordId: record.id } });
      if (!c) throw new NotFoundException('Clarification request not found');
      if (c.answer !== null) throw new ConflictException('This question is already answered');
      if (!record.performedBy.includes(p.id)) throw new ForbiddenException('Only someone who performed the work answers a clarification');
      const answer = dto.answer.trim();
      const updated = await tx.clarificationRequest.update({ where: { id: c.id }, data: { answer, answeredBy: p.id, answeredAt: new Date(Math.max(Date.now(), c.requestedAt.getTime())) } });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'CLARIFICATION_ANSWERED', payload: { clarificationId: c.id, stepKey: c.stepKey, answer } });
      return updated;
    }, TX);
  }
}
