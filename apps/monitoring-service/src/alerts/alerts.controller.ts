import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { alertStage, checkAlertPolicy, correlateAlerts, policyFor, resolutionMeaning } from '@tscrm/assurance-core';
import { ALERT_ASSIGNABLE_ROLES, ALERT_KINDS, ALERT_STAGES, ALERT_STATUSES, type AlertPolicyDocument, type AlertRole } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, Prisma, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { alertHistoryIntegrity } from './alert-history';
import { AlertContextService } from './alert-context.service';
import { AlertsService } from './alerts.service';

const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
const NOTIFY_ROLES = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER'] as const;
const pick = <T extends string>(all: readonly T[], v?: string): T | undefined => all.find((x) => x === v);

/** `assetId` is one id or a comma-separated list (e.g. a facility's equipment, at most 500). */
const assetIdFilter = (v?: string) => {
  const ids = [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 500);
  return ids.length === 0 ? {} : ids.length === 1 ? { assetId: ids[0]! } : { assetId: { in: ids } };
};

class AcknowledgeAlertDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
class AssignAlertDto {
  @ApiPropertyOptional({ description: 'A person from GET /v1/alert-responders' }) @IsOptional() @IsString() userId?: string;
  @ApiPropertyOptional({ enum: ALERT_ASSIGNABLE_ROLES, description: 'A role queue instead of a person' }) @IsOptional() @IsIn([...ALERT_ASSIGNABLE_ROLES]) role?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
class CommentDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(2000) text!: string;
}
class EscalateDto {
  @ApiProperty() @IsString() @MaxLength(2000) reason!: string;
  @ApiProperty({ enum: NOTIFY_ROLES, isArray: true }) @IsArray() @ArrayMinSize(1) @IsIn([...NOTIFY_ROLES], { each: true }) notifyRoles!: AlertRole[];
}
class CloseDto {
  @ApiProperty() @IsString() @MaxLength(2000) note!: string;
}
class PolicyDto {
  @ApiProperty({ description: 'AlertPolicyDocument: { severities: { WARNING: { notifyRoles, reminderIntervalSeconds?, suppressRepeatWithinSeconds?, escalation? } } }' })
  @IsObject() document!: AlertPolicyDocument;
  @ApiProperty() @IsString() @MaxLength(2000) changeNote!: string;
}

const anomalySummary = { select: { id: true, status: true, severity: true, category: true, detectionMethod: true, parameterKeys: true, confidence: true, occurrence: true, reviewOutcome: true, raisedAt: true, clearedAt: true, clearedBy: true } } as const;

@ApiTags('alerts')
@ApiBearerAuth()
@Controller('v1/alerts')
export class AlertsController {
  constructor(private readonly prisma: PrismaService, private readonly alerts: AlertsService, private readonly context: AlertContextService) {}

  /** Unresolved alerts by default (OPEN, ACKNOWLEDGED). */
  @Get()
  @ApiQuery({ name: 'status', required: false, enum: [...ALERT_STATUSES, 'unresolved', 'all'] })
  @ApiQuery({ name: 'stage', required: false, enum: ALERT_STAGES })
  @ApiQuery({ name: 'severity', required: false, enum: SEVERITIES })
  @ApiQuery({ name: 'kind', required: false, enum: ALERT_KINDS })
  @ApiQuery({ name: 'assetId', required: false, description: 'One asset id or a comma-separated list' })
  @ApiQuery({ name: 'groupKey', required: false })
  @ApiQuery({ name: 'assigned', required: false, enum: ['me', 'unassigned'] })
  async list(
    @CurrentPrincipal() p: Principal,
    @Query('status') status?: string,
    @Query('stage') stage?: string,
    @Query('severity') severity?: string,
    @Query('kind') kind?: string,
    @Query('assetId') assetId?: string,
    @Query('groupKey') groupKey?: string,
    @Query('assigned') assigned?: string,
  ) {
    await this.alerts.touchResponder(p);
    const st = pick(ALERT_STATUSES, status);
    const where: Prisma.AlertWhereInput = {
      companyId: p.companyId,
      ...(st ? { status: st } : status === 'all' ? {} : { status: { in: ['OPEN', 'ACKNOWLEDGED'] } }),
      ...(pick(SEVERITIES, severity) ? { severity: severity as (typeof SEVERITIES)[number] } : {}),
      ...(pick(ALERT_KINDS, kind) ? { kind: kind as (typeof ALERT_KINDS)[number] } : {}),
      ...assetIdFilter(assetId),
      ...(groupKey ? { groupKey } : {}),
      ...(assigned === 'me' ? { OR: [{ assignedTo: p.id }, { assignedRole: { in: p.roles.filter((r) => r !== 'SYSTEM_ADMIN') } }] } : assigned === 'unassigned' ? { assignedTo: null, assignedRole: null } : {}),
    };
    const rows = await this.prisma.alert.findMany({ where, include: { anomaly: anomalySummary }, orderBy: [{ createdAt: 'desc' }], take: 200 });
    const out = rows.map((a) => ({ ...a, stage: alertStage(a) }));
    const sg = pick(ALERT_STAGES, stage);
    return sg ? out.filter((a) => a.stage === sg) : out;
  }

  /** Unresolved alerts grouped per asset and component, worst first. */
  @Get('groups')
  async groups(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.alert.findMany({
      where: { companyId: p.companyId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      select: { id: true, groupKey: true, assetId: true, componentId: true, severity: true, kind: true, status: true, createdAt: true, escalationLevel: true, assignedTo: true, assignedRole: true },
      take: 2000,
    });
    const rank = { INFO: 0, WARNING: 1, CRITICAL: 2 } as const;
    const groups = new Map<string, { groupKey: string; assetId: string; componentId: string | null; count: number; bySeverity: Record<string, number>; highest: keyof typeof rank; kinds: string[]; unacknowledged: number; escalated: number; oldestAt: Date; alertIds: string[] }>();
    for (const a of rows) {
      const k = a.groupKey ?? `${a.assetId}:asset`;
      const g = groups.get(k) ?? { groupKey: k, assetId: a.assetId, componentId: a.componentId, count: 0, bySeverity: {}, highest: 'INFO' as const, kinds: [], unacknowledged: 0, escalated: 0, oldestAt: a.createdAt, alertIds: [] };
      g.count++;
      g.bySeverity[a.severity] = (g.bySeverity[a.severity] ?? 0) + 1;
      if (rank[a.severity] > rank[g.highest]) g.highest = a.severity;
      if (!g.kinds.includes(a.kind)) g.kinds.push(a.kind);
      if (a.status === 'OPEN') g.unacknowledged++;
      if (a.escalationLevel > 0) g.escalated++;
      if (a.createdAt < g.oldestAt) g.oldestAt = a.createdAt;
      g.alertIds.push(a.id);
      groups.set(k, g);
    }
    return [...groups.values()].sort((x, y) => rank[y.highest] - rank[x.highest] || y.count - x.count || x.oldestAt.getTime() - y.oldestAt.getTime());
  }

  @Get(':id')
  async detail(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    await this.alerts.touchResponder(p);
    const a = await this.prisma.alert.findFirst({
      where: { id, companyId: p.companyId },
      include: {
        anomaly: {
          select: {
            id: true, status: true, severity: true, category: true, detectionMethod: true, parameterKeys: true, confidence: true, confidenceFactors: true,
            occurrence: true, previousOccurrenceId: true, reviewOutcome: true, raisedAt: true, clearedAt: true, clearedBy: true, conditionSince: true,
            operatingMode: true, operatingState: true, observed: true, latestObserved: true, limitsUsed: true, explanation: true, interpretation: true,
            recommendedAction: true, ruleVersionId: true, rule: { select: { ruleKey: true, name: true } },
          },
        },
        events: { orderBy: { seq: 'asc' } },
        notifications: { orderBy: { createdAt: 'asc' } },
        assignments: { orderBy: { createdAt: 'asc' } },
        acknowledgements: { orderBy: { acknowledgedAt: 'asc' } },
        repeatOf: { select: { id: true, createdAt: true, resolvedAt: true, status: true } },
        policy: { select: { version: true } },
      },
    });
    if (!a) throw new NotFoundException('Alert not found');
    const [others, condition, pol] = await Promise.all([
      this.prisma.alert.findMany({ where: { companyId: p.companyId, assetId: a.assetId, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, id: { not: a.id } }, include: { anomaly: { select: { parameterKeys: true } } }, take: 100 }),
      this.prisma.assetConditionState.findUnique({ where: { assetId: a.assetId }, select: { operatingMode: true, operatingState: true, modeReason: true, evaluatedAt: true } }),
      this.alerts.activePolicy(this.prisma, p.companyId),
    ]);
    const byId = new Map(others.map((o) => [o.id, o]));
    const correlations = correlateAlerts(
      { id: a.id, assetId: a.assetId, componentId: a.componentId, parameterKeys: a.anomaly?.parameterKeys ?? [], kind: a.kind },
      others.map((o) => ({ id: o.id, assetId: o.assetId, componentId: o.componentId, parameterKeys: o.anomaly?.parameterKeys ?? [], kind: o.kind })),
    ).map((c) => ({ ...c, alert: (({ id: i, title, severity, kind, status, createdAt }) => ({ id: i, title, severity, kind, status, createdAt }))(byId.get(c.alertId)!) }));
    const eff = policyFor(pol?.document, a.severity);
    return {
      ...a,
      stage: alertStage(a),
      resolutionMeaning: a.resolution ? resolutionMeaning(a.resolution) : null,
      historyIntegrity: alertHistoryIntegrity(a.events),
      correlations,
      condition,
      effectivePolicy: { version: pol?.version ?? null, configured: eff.configured, ...eff.policy },
    };
  }

  @Get(':id/history')
  async history(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const a = await this.prisma.alert.findFirst({ where: { id, companyId: p.companyId }, include: { events: { orderBy: { seq: 'asc' } }, notifications: { orderBy: { createdAt: 'asc' } }, assignments: { orderBy: { createdAt: 'asc' } } } });
    if (!a) throw new NotFoundException('Alert not found');
    return { alertId: a.id, events: a.events, notifications: a.notifications, assignments: a.assignments, historyIntegrity: alertHistoryIntegrity(a.events) };
  }

  @Post(':id/acknowledge')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  async acknowledge(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AcknowledgeAlertDto) {
    await this.alerts.touchResponder(p);
    return this.alerts.acknowledge(p, id, dto.comment);
  }

  /** Supervisors, engineers and managers assign to a person or a role queue; a technician can take an alert. */
  @Post(':id/assign')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  async assign(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AssignAlertDto) {
    await this.alerts.touchResponder(p);
    return this.alerts.assign(p, id, dto);
  }

  @Post(':id/comments')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  async comment(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CommentDto) {
    await this.alerts.touchResponder(p);
    return this.alerts.comment(p, id, dto.text);
  }

  /** Phase 5: assess the contextual priority now (areas affected, their use, the approved policy). */
  @Post(':id/context')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  async assessContext(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return (await this.context.assessFor(p, id)) ?? { alertId: id, assessed: false, reason: 'The context could not be read; the alert keeps its technical severity' };
  }

  @Post(':id/escalate')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  async escalate(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: EscalateDto) {
    await this.alerts.touchResponder(p);
    return this.alerts.escalate(p, id, dto);
  }

  /** Refused while the condition is still detected (409): the alert follows its anomaly. */
  @Post(':id/resolve')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  resolve(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.alerts.resolve(p, id);
  }

  @Post(':id/close')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  close(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CloseDto) {
    return this.alerts.close(p, id, dto.note);
  }
}

@ApiTags('alerts')
@ApiBearerAuth()
@Controller('v1')
export class AlertCentreController {
  constructor(private readonly prisma: PrismaService, private readonly alerts: AlertsService) {}

  /** Notifications addressed to the caller, by person or by role, newest first. */
  @Get('alert-notifications/mine')
  async mine(@CurrentPrincipal() p: Principal) {
    await this.alerts.touchResponder(p);
    return this.prisma.alertNotification.findMany({
      where: { companyId: p.companyId, status: 'SENT', OR: [{ recipientUserIds: { has: p.id } }, { recipientRoles: { hasSome: p.roles } }] },
      include: { alert: { select: { id: true, title: true, severity: true, status: true, kind: true, assetId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /** People who can be assigned alerts (they have used the alert centre with an assignable role). */
  @Get('alert-responders')
  responders(@CurrentPrincipal() p: Principal) {
    return this.alerts.responders(p.companyId);
  }

  @Get('alert-policy')
  async policy(@CurrentPrincipal() p: Principal) {
    const versions = await this.prisma.alertPolicy.findMany({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, take: 20 });
    return { current: versions[0] ?? null, versions };
  }

  /** A new policy version applies at once to every unresolved alert of the tenant. */
  @Post('alert-policy')
  @Roles('FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR')
  async setPolicy(@CurrentPrincipal() p: Principal, @Body() dto: PolicyDto) {
    const issues = checkAlertPolicy(dto.document);
    if (issues.length) throw new BadRequestException({ message: 'The policy is not valid', issues });
    const note = dto.changeNote.trim();
    if (note.length < 10) throw new BadRequestException('A policy change needs a note (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`alert_policy:${p.companyId}`}))`;
      const last = await tx.alertPolicy.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, select: { version: true } });
      const created = await tx.alertPolicy.create({ data: { companyId: p.companyId, version: (last?.version ?? 0) + 1, document: dto.document as unknown as Prisma.InputJsonValue, changeNote: note, createdBy: p.id } });
      const rescheduled = await this.alerts.reschedule(tx, p.companyId);
      return { ...created, rescheduled };
    });
  }
}
