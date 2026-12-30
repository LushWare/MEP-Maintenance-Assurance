import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ANOMALY_CATEGORIES, ANOMALY_REVIEW_OUTCOMES, CONFIDENCE_LEVELS, DETECTION_METHODS, INSTRUMENTATION_CATEGORIES, type AnomalyReviewOutcome } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, EVENT_TYPES, OutboxService, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { AlertsService } from '../alerts/alerts.service';
import { appendAnomalyEvent, historyIntegrity } from './anomaly-history';

class AcknowledgeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

class ReviewDto {
  @ApiProperty({ enum: ANOMALY_REVIEW_OUTCOMES }) @IsIn([...ANOMALY_REVIEW_OUTCOMES]) outcome!: AnomalyReviewOutcome;
  @ApiPropertyOptional({ description: 'Required (10 characters or more) for FALSE_POSITIVE and INCONCLUSIVE.' })
  @IsOptional() @IsString() @MinLength(1) @MaxLength(4000) notes?: string;
}

const STATUSES = ['ACTIVE', 'ACKNOWLEDGED', 'CLEARED', 'RESOLVED_BY_MAINTENANCE', 'DISMISSED'] as const;
const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
const pick = <T extends string>(all: readonly T[], v?: string): T | undefined => all.find((x) => x === v);

/** `assetId` is one id or a comma-separated list (e.g. a facility's equipment, at most 500). */
const assetIdFilter = (v?: string) => {
  const ids = [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 500);
  return ids.length === 0 ? {} : ids.length === 1 ? { assetId: ids[0]! } : { assetId: { in: ids } };
};

@ApiTags('anomalies')
@ApiBearerAuth()
@Controller('v1/anomalies')
export class AnomaliesController {
  constructor(private readonly prisma: PrismaService, private readonly outbox: OutboxService, private readonly alerts: AlertsService) {}

  /** Open anomalies by default (ACTIVE, ACKNOWLEDGED). `kind=equipment|instrumentation` separates equipment conditions from sensor and communication faults. */
  @Get()
  @ApiQuery({ name: 'status', required: false, enum: STATUSES })
  @ApiQuery({ name: 'assetId', required: false, description: 'One asset id or a comma-separated list' })
  @ApiQuery({ name: 'category', required: false, enum: ANOMALY_CATEGORIES })
  @ApiQuery({ name: 'detectionMethod', required: false, enum: DETECTION_METHODS })
  @ApiQuery({ name: 'severity', required: false, enum: SEVERITIES })
  @ApiQuery({ name: 'kind', required: false, enum: ['equipment', 'instrumentation'] })
  @ApiQuery({ name: 'confidence', required: false, enum: CONFIDENCE_LEVELS })
  @ApiQuery({ name: 'review', required: false, enum: [...ANOMALY_REVIEW_OUTCOMES, 'UNREVIEWED'] })
  list(
    @CurrentPrincipal() p: Principal,
    @Query('status') status?: string,
    @Query('assetId') assetId?: string,
    @Query('category') category?: string,
    @Query('detectionMethod') detectionMethod?: string,
    @Query('severity') severity?: string,
    @Query('kind') kind?: string,
    @Query('confidence') confidence?: string,
    @Query('review') review?: string,
  ) {
    const conf = pick(CONFIDENCE_LEVELS, confidence);
    const rev = pick(ANOMALY_REVIEW_OUTCOMES, review);
    const s = pick(STATUSES, status);
    const c = pick(ANOMALY_CATEGORIES, category);
    const m = pick(DETECTION_METHODS, detectionMethod);
    const v = pick(SEVERITIES, severity);
    return this.prisma.anomaly.findMany({
      where: {
        companyId: p.companyId,
        ...assetIdFilter(assetId),
        status: s ?? { in: ['ACTIVE', 'ACKNOWLEDGED'] },
        ...(c ? { category: c } : kind === 'instrumentation' ? { category: { in: [...INSTRUMENTATION_CATEGORIES] } } : kind === 'equipment' ? { category: { notIn: [...INSTRUMENTATION_CATEGORIES] } } : {}),
        ...(m ? { detectionMethod: m } : {}),
        ...(v ? { severity: v } : {}),
        ...(conf ? { confidence: conf } : {}),
        ...(rev ? { reviewOutcome: rev } : review === 'UNREVIEWED' ? { reviewOutcome: null } : {}),
      },
      include: { rule: { select: { ruleKey: true, name: true } } },
      orderBy: { raisedAt: 'desc' },
      take: 200,
    });
  }

  /** Anomaly with its rule version, alerts and hash-chained history (and a check of that chain). */
  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const a = await this.prisma.anomaly.findFirst({
      where: { id, companyId: p.companyId },
      include: { rule: true, alerts: { include: { acknowledgements: true } }, events: { orderBy: { seq: 'asc' } } },
    });
    if (!a) throw new NotFoundException('Anomaly not found');
    const ruleVersion = a.ruleVersionId
      ? await this.prisma.engineeringRuleVersion.findFirst({ where: { id: a.ruleVersionId }, select: { id: true, version: true, status: true, documentSha256: true, effectiveFrom: true, effectiveTo: true, approvalId: true, document: true } })
      : null;
    // Recurrence: earlier anomalies with the same dedupe key, newest first.
    const occurrences = await this.prisma.anomaly.findMany({
      where: { companyId: p.companyId, dedupeKey: a.dedupeKey, id: { not: a.id } },
      select: { id: true, occurrence: true, status: true, severity: true, raisedAt: true, clearedAt: true, clearedBy: true, reviewOutcome: true },
      orderBy: { raisedAt: 'desc' },
      take: 20,
    });
    return { ...a, ruleVersion, historyIntegrity: historyIntegrity(a.events), occurrences };
  }

  /**
   * A person's judgement of the anomaly. CONFIRMED and INCONCLUSIVE keep it as it is; FALSE_POSITIVE on an
   * open anomaly dismisses it and resolves its alerts. The rule's state is not reset: the same episode
   * does not raise again, but the condition clearing and returning raises a new occurrence. A review of a
   * closed anomaly is recorded without changing its status. Notes are required except for CONFIRMED.
   */
  @Post(':id/review')
  @Roles('HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR')
  async review(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReviewDto) {
    const notes = dto.notes?.trim() ?? null;
    if (dto.outcome !== 'CONFIRMED' && (!notes || notes.length < 10)) throw new BadRequestException(`A ${dto.outcome} review needs notes (10 characters or more) saying why`);
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.anomaly.findFirst({ where: { id, companyId: p.companyId } });
      if (!a) throw new NotFoundException('Anomaly not found');
      if (a.status === 'DISMISSED') throw new ConflictException('Anomaly is already dismissed as a false positive');
      const now = new Date();
      const open = a.status === 'ACTIVE' || a.status === 'ACKNOWLEDGED';
      const dismiss = dto.outcome === 'FALSE_POSITIVE' && open;
      const reviewedAt = a.reviewedAt && a.reviewedAt > now ? a.reviewedAt : now;
      await appendAnomalyEvent(tx, p.companyId, id, {
        eventType: 'REVIEWED', actorId: p.id, occurredAt: reviewedAt,
        payload: { outcome: dto.outcome, notes, previous: a.reviewOutcome, roles: [...p.roles], statusAtReview: a.status },
      });
      const updated = await tx.anomaly.update({
        where: { id },
        data: { reviewOutcome: dto.outcome, reviewedBy: p.id, reviewedAt, reviewNotes: notes, ...(dismiss ? { status: 'DISMISSED', clearedAt: now, clearedBy: 'USER' } : {}) },
      });
      if (dismiss) {
        await appendAnomalyEvent(tx, p.companyId, id, { eventType: 'DISMISSED', fromStatus: a.status, toStatus: 'DISMISSED', actorId: p.id, occurredAt: reviewedAt, payload: { reason: 'FALSE_POSITIVE', notes } });
        await this.outbox.add(tx, { type: EVENT_TYPES.AnomalyCleared, module: 'condition-monitoring', companyId: p.companyId, subject: id, data: { anomalyId: id, assetId: a.assetId, clearedAt: now.toISOString(), clearedBy: 'USER' } });
        await this.alerts.resolveForAnomaly(tx, p.companyId, id, 'USER', now, p.id);
      }
      return updated;
    });
  }

  /** Acknowledging records that someone is on it. It does not clear the anomaly: only the rule or verified maintenance does. */
  @Post(':id/acknowledge')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  async acknowledge(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AcknowledgeDto) {
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.anomaly.findFirst({ where: { id, companyId: p.companyId }, include: { alerts: true } });
      if (!a) throw new NotFoundException('Anomaly not found');
      if (a.status !== 'ACTIVE') throw new ConflictException(`Anomaly is ${a.status}`);
      // Through the alert centre, so each alert's history records it; the first one acknowledges the anomaly.
      const comment = dto.comment?.trim() || null;
      for (const alert of a.alerts) if (alert.status === 'OPEN') await this.alerts.acknowledgeInTx(tx, p, alert, comment);
      const after = await tx.anomaly.findUniqueOrThrow({ where: { id } });
      if (after.status === 'ACTIVE') {
        await appendAnomalyEvent(tx, p.companyId, id, { eventType: 'ACKNOWLEDGED', fromStatus: 'ACTIVE', toStatus: 'ACKNOWLEDGED', actorId: p.id, payload: { comment, roles: [...p.roles] } });
        return tx.anomaly.update({ where: { id }, data: { status: 'ACKNOWLEDGED' } });
      }
      return after;
    });
  }
}
