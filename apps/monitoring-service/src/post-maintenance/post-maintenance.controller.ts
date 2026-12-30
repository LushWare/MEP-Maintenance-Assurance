import { Body, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { POST_MAINTENANCE_SESSION_STATUSES } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { PostMaintenanceService } from './post-maintenance.service';

class PostMaintenancePolicyDto {
  @ApiProperty({ description: 'PostMaintenancePolicyDocument: { observationWindowSeconds, minEvaluations, minEvaluableShare, recurrenceWindowSeconds, byEquipmentType? }. No defaults: every value is the engineers\' decision.' })
  @IsObject() document!: Record<string, unknown>;
  @ApiProperty({ description: 'Why, with the engineering basis for the window (10 characters or more)' }) @IsString() @MinLength(10) @MaxLength(2000) changeNote!: string;
}
class PostMaintenancePolicyDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ description: 'Required (10 characters or more) for REJECTED' }) @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
class ResolveByMaintenanceDto {
  @ApiProperty({ description: 'The post-maintenance session whose observation and verification support the resolution' }) @IsString() sessionId!: string;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) note!: string;
}

/**
 * Monitoring after maintenance (Phase 4 M6): sessions, the tenant's observation policy (proposed by
 * one HVAC engineer, approved by another) and observations. Nothing here decides that maintenance
 * succeeded: a session concludes with an observation of the condition.
 */
@ApiTags('post-maintenance')
@ApiBearerAuth()
@Controller('v1/post-maintenance')
export class PostMaintenanceController {
  constructor(private readonly svc: PostMaintenanceService) {}

  @Get('sessions')
  @ApiQuery({ name: 'assetId', required: false })
  @ApiQuery({ name: 'anomalyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: POST_MAINTENANCE_SESSION_STATUSES })
  list(@CurrentPrincipal() p: Principal, @Query('assetId') assetId?: string, @Query('anomalyId') anomalyId?: string, @Query('status') status?: string) {
    return this.svc.list(p, { assetId, anomalyId, status });
  }

  @Get('sessions/:id')
  session(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.svc.session(p, id);
  }

  /** Look at a session now instead of waiting for the scheduler. */
  @Post('sessions/:id/check')
  @Roles('HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR')
  async check(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    await this.svc.session(p, id);
    await this.svc.check(id);
    return this.svc.session(p, id);
  }

  @Get('policy')
  policy(@CurrentPrincipal() p: Principal) {
    return this.svc.policies(p);
  }

  @Post('policy')
  @Roles('HVAC_ENGINEER')
  propose(@CurrentPrincipal() p: Principal, @Body() dto: PostMaintenancePolicyDto) {
    return this.svc.proposePolicy(p, dto.document, dto.changeNote);
  }

  @Post('policy/:id/decision')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: PostMaintenancePolicyDecisionDto) {
    return this.svc.decidePolicy(p, id, dto.decision, dto.comment);
  }
}

/** Anomaly-side views of the lifecycle (Phase 4 M6). */
@ApiTags('anomalies')
@ApiBearerAuth()
@Controller('v1/anomalies')
export class AnomalyLifecycleController {
  constructor(private readonly prisma: PrismaService, private readonly svc: PostMaintenanceService) {}

  /**
   * A person resolves the anomaly by maintenance: only when monitoring observed apparent recovery
   * and the supervisor verified the assurance record. The rule's state is not reset.
   */
  @Post(':id/resolve-by-maintenance')
  @Roles('HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR')
  resolve(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ResolveByMaintenanceDto) {
    return this.svc.resolveByMaintenance(p, id, dto.sessionId, dto.note);
  }

  /**
   * The condition-monitoring part of the maintenance lifecycle: the anomaly's history, its alerts'
   * histories, post-maintenance sessions and recurrences. The assurance part (recommendation,
   * work order, inspection, verification) is GET /api/assurance/v1/lifecycle?anomalyId=.
   */
  @Get(':id/lifecycle')
  async lifecycle(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const a = await this.prisma.anomaly.findFirst({
      where: { id, companyId: p.companyId },
      select: { id: true, assetId: true, status: true, severity: true, category: true, anomalyType: true, raisedAt: true, clearedAt: true, clearedBy: true, occurrence: true, previousOccurrenceId: true, dedupeKey: true },
    });
    if (!a) throw new NotFoundException('Anomaly not found');
    const [events, alerts, sessions, recurrences] = await Promise.all([
      this.prisma.anomalyEvent.findMany({ where: { anomalyId: a.id }, orderBy: { seq: 'asc' }, select: { seq: true, eventType: true, fromStatus: true, toStatus: true, actorId: true, occurredAt: true, payload: true } }),
      this.prisma.alert.findMany({ where: { companyId: p.companyId, anomalyId: a.id }, select: { id: true, status: true, events: { orderBy: { seq: 'asc' }, select: { seq: true, eventType: true, fromStatus: true, toStatus: true, actorId: true, occurredAt: true, payload: true } } } }),
      this.prisma.postMaintenanceSession.findMany({ where: { companyId: p.companyId, anomalyId: a.id }, include: { policy: { select: { version: true } } }, orderBy: { maintenanceCompletedAt: 'asc' } }),
      this.prisma.maintenanceRecurrence.findMany({ where: { companyId: p.companyId, OR: [{ anomalyId: a.id }, { maintainedAnomalyId: a.id }] }, orderBy: { detectedAt: 'asc' } }),
    ]);
    const entries = [
      ...events.map((e) => ({ source: 'anomaly' as const, sourceId: a.id, ...e })),
      ...alerts.flatMap((al) => al.events.map((e) => ({ source: 'alert' as const, sourceId: al.id, ...e }))),
    ].sort((x, y) => x.occurredAt.getTime() - y.occurredAt.getTime());
    return { anomaly: a, entries, sessions, recurrences, alerts: alerts.map((al) => ({ id: al.id, status: al.status })) };
  }
}
