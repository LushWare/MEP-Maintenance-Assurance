import { Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ANOMALY_CATEGORIES, DETECTION_METHODS, INSTRUMENTATION_CATEGORIES } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { appendAnomalyEvent, historyIntegrity } from './anomaly-history';

class AcknowledgeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

const STATUSES = ['ACTIVE', 'ACKNOWLEDGED', 'CLEARED', 'RESOLVED_BY_MAINTENANCE', 'DISMISSED'] as const;
const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
const pick = <T extends string>(all: readonly T[], v?: string): T | undefined => all.find((x) => x === v);

@ApiTags('anomalies')
@ApiBearerAuth()
@Controller('v1/anomalies')
export class AnomaliesController {
  constructor(private readonly prisma: PrismaService) {}

  /** Open anomalies by default (ACTIVE, ACKNOWLEDGED). `kind=equipment|instrumentation` separates equipment conditions from sensor and communication faults. */
  @Get()
  @ApiQuery({ name: 'status', required: false, enum: STATUSES })
  @ApiQuery({ name: 'assetId', required: false })
  @ApiQuery({ name: 'category', required: false, enum: ANOMALY_CATEGORIES })
  @ApiQuery({ name: 'detectionMethod', required: false, enum: DETECTION_METHODS })
  @ApiQuery({ name: 'severity', required: false, enum: SEVERITIES })
  @ApiQuery({ name: 'kind', required: false, enum: ['equipment', 'instrumentation'] })
  list(
    @CurrentPrincipal() p: Principal,
    @Query('status') status?: string,
    @Query('assetId') assetId?: string,
    @Query('category') category?: string,
    @Query('detectionMethod') detectionMethod?: string,
    @Query('severity') severity?: string,
    @Query('kind') kind?: string,
  ) {
    const s = pick(STATUSES, status);
    const c = pick(ANOMALY_CATEGORIES, category);
    const m = pick(DETECTION_METHODS, detectionMethod);
    const v = pick(SEVERITIES, severity);
    return this.prisma.anomaly.findMany({
      where: {
        companyId: p.companyId,
        ...(assetId ? { assetId } : {}),
        status: s ?? { in: ['ACTIVE', 'ACKNOWLEDGED'] },
        ...(c ? { category: c } : kind === 'instrumentation' ? { category: { in: [...INSTRUMENTATION_CATEGORIES] } } : kind === 'equipment' ? { category: { notIn: [...INSTRUMENTATION_CATEGORIES] } } : {}),
        ...(m ? { detectionMethod: m } : {}),
        ...(v ? { severity: v } : {}),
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
    return { ...a, ruleVersion, historyIntegrity: historyIntegrity(a.events) };
  }

  /** Acknowledging records that someone is on it. It does not clear the anomaly: only the rule or verified maintenance does. */
  @Post(':id/acknowledge')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  async acknowledge(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AcknowledgeDto) {
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.anomaly.findFirst({ where: { id, companyId: p.companyId }, include: { alerts: true } });
      if (!a) throw new NotFoundException('Anomaly not found');
      if (a.status !== 'ACTIVE') throw new ConflictException(`Anomaly is ${a.status}`);
      for (const alert of a.alerts) {
        if (alert.status === 'RESOLVED') continue;
        await tx.alertAcknowledgement.create({ data: { companyId: p.companyId, alertId: alert.id, userId: p.id, comment: dto.comment ?? null } });
        await tx.alert.update({ where: { id: alert.id }, data: { status: 'ACKNOWLEDGED' } });
      }
      await appendAnomalyEvent(tx, p.companyId, id, { eventType: 'ACKNOWLEDGED', fromStatus: 'ACTIVE', toStatus: 'ACKNOWLEDGED', actorId: p.id, payload: { comment: dto.comment ?? null, roles: [...p.roles] } });
      return tx.anomaly.update({ where: { id }, data: { status: 'ACKNOWLEDGED' } });
    });
  }
}
