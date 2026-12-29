import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ASSET_EVENT_TYPES, type AssetEventType } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, EVENT_TYPES, OutboxService, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { AuditService } from '../audit.service';

/** Clock skew allowed when an event is dated after the moment it is recorded (matches the CHECK). */
const FUTURE_SKEW_MS = 3600_000;

export class RecordAssetEventDto {
  @ApiProperty({ enum: ASSET_EVENT_TYPES }) @IsIn(ASSET_EVENT_TYPES) eventType!: AssetEventType;
  @ApiProperty({ description: 'When it happened (not when it is recorded)' }) @IsISO8601() occurredAt!: string;
  @ApiPropertyOptional({ description: 'The asset component concerned' }) @IsOptional() @IsUUID() componentId?: string;
  @ApiPropertyOptional({ description: 'Component type, when no component record exists' }) @IsOptional() @Matches(/^[A-Z][A-Z0-9_]*$/) componentType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @ApiPropertyOptional({ description: 'BMS alarm id, work order number, commissioning report' }) @IsOptional() @IsString() @MaxLength(200) externalRef?: string;
}

export class VoidAssetEventDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(2000) reason!: string;
}

export interface AssetEventView {
  id: string; eventType: AssetEventType; occurredAt: string; componentType: string | null;
}

/**
 * Recorded equipment events (doc 23 §2): faults, abnormal shutdowns, component replacements,
 * commissioning. Append-only: a wrong record is voided with a reason (trigger-enforced), never
 * edited. Recording or voiding emits AssetEventRecorded, on which monitoring re-evaluates the
 * asset, so an event-based rule reacts at once.
 */
@Injectable()
export class AssetEventsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService) {}

  private async asset(companyId: string, id: string) {
    const a = await this.prisma.asset.findFirst({ where: { id, companyId }, include: { components: { select: { id: true, componentType: true, label: true } }, templateVersion: { select: { document: true } } } });
    if (!a) throw new NotFoundException('Asset not found');
    return a;
  }

  async list(p: Principal, assetId: string, includeVoided: boolean) {
    await this.asset(p.companyId, assetId);
    const rows = await this.prisma.assetEvent.findMany({
      where: { companyId: p.companyId, assetId, ...(includeVoided ? {} : { voidedAt: null }) },
      include: { component: { select: { id: true, label: true, componentType: true } } },
      orderBy: { occurredAt: 'desc' },
      take: 500,
    });
    return rows;
  }

  async record(p: Principal, assetId: string, dto: RecordAssetEventDto) {
    const a = await this.asset(p.companyId, assetId);
    const occurredAt = new Date(dto.occurredAt);
    if (occurredAt.getTime() > Date.now() + FUTURE_SKEW_MS) throw new BadRequestException('occurredAt is in the future');
    let componentType: string | null = dto.componentType ?? null;
    if (dto.componentId) {
      const c = a.components.find((x) => x.id === dto.componentId);
      if (!c) throw new BadRequestException('Component does not belong to this asset');
      if (componentType && componentType !== c.componentType) throw new BadRequestException(`Component is a ${c.componentType}, not a ${componentType}`);
      componentType = c.componentType;
    } else if (componentType) {
      const known = new Set(((a.templateVersion.document as { components?: { componentType: string }[] }).components ?? []).map((c) => c.componentType));
      if (!known.has(componentType)) throw new BadRequestException(`Component type ${componentType} is not part of this equipment template`);
    }
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.assetEvent.create({
        data: {
          companyId: p.companyId, assetId, componentId: dto.componentId ?? null, componentType, eventType: dto.eventType, occurredAt,
          source: 'MANUAL', description: dto.description?.trim() || null, externalRef: dto.externalRef?.trim() || null, recordedBy: p.id,
        },
      });
      await this.audit.record(tx, p, { entityType: 'asset_event', entityId: e.id, action: 'RECORD', after: { assetId, eventType: e.eventType, occurredAt: e.occurredAt, componentType } });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.AssetEventRecorded, module: 'asset-registry', companyId: p.companyId, subject: e.id,
        data: { eventId: e.id, assetId, componentId: e.componentId, componentType, eventType: e.eventType, occurredAt: e.occurredAt.toISOString(), source: 'MANUAL' },
      });
      return e;
    });
  }

  async void(p: Principal, assetId: string, eventId: string, reason: string) {
    if (reason.trim().length < 3) throw new BadRequestException('A reason of at least 3 characters is required to void an event');
    await this.asset(p.companyId, assetId);
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.assetEvent.findFirst({ where: { id: eventId, assetId, companyId: p.companyId } });
      if (!e) throw new NotFoundException('Event not found');
      if (e.voidedAt) throw new ConflictException('Event already voided');
      const voided = await tx.assetEvent.update({ where: { id: eventId }, data: { voidedAt: new Date(), voidedBy: p.id, voidReason: reason.trim() } });
      await this.audit.record(tx, p, { entityType: 'asset_event', entityId: e.id, action: 'VOID', before: { voided: false }, after: { voided: true }, reason: reason.trim() });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.AssetEventRecorded, module: 'asset-registry', companyId: p.companyId, subject: e.id,
        data: { eventId: e.id, assetId, componentId: e.componentId, componentType: e.componentType, eventType: e.eventType, occurredAt: e.occurredAt.toISOString(), source: e.source, voided: true },
      });
      return voided;
    });
  }

  /** Valid (not voided) events for rule evaluation, oldest first. */
  async forEvaluation(companyId: string, assetId: string): Promise<AssetEventView[]> {
    const rows = await this.prisma.assetEvent.findMany({
      where: { companyId, assetId, voidedAt: null },
      select: { id: true, eventType: true, occurredAt: true, componentType: true },
      orderBy: { occurredAt: 'desc' },
      take: 1000,
    });
    return rows.reverse().map((r) => ({ id: r.id, eventType: r.eventType, occurredAt: r.occurredAt.toISOString(), componentType: r.componentType }));
  }
}

@ApiTags('assets')
@ApiBearerAuth()
@Controller('v1/assets/:assetId/events')
export class AssetEventsController {
  constructor(private readonly events: AssetEventsService) {}

  @Get()
  list(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Query('includeVoided') includeVoided?: string) {
    return this.events.list(p, assetId, includeVoided === 'true');
  }

  /** Technicians, supervisors and engineers record what happened to the equipment. */
  @Post()
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  record(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Body() dto: RecordAssetEventDto) {
    return this.events.record(p, assetId, dto);
  }

  @Post(':eventId/void')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  void(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Param('eventId') eventId: string, @Body() dto: VoidAssetEventDto) {
    return this.events.void(p, assetId, eventId, dto.reason);
  }
}
