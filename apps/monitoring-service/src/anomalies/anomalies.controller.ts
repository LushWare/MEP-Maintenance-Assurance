import { Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';

class AcknowledgeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

const STATUSES = ['ACTIVE', 'ACKNOWLEDGED', 'CLEARED', 'RESOLVED_BY_MAINTENANCE', 'DISMISSED'] as const;

@ApiTags('anomalies')
@ApiBearerAuth()
@Controller('v1/anomalies')
export class AnomaliesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiQuery({ name: 'status', required: false, enum: STATUSES })
  @ApiQuery({ name: 'assetId', required: false })
  list(@CurrentPrincipal() p: Principal, @Query('status') status?: (typeof STATUSES)[number], @Query('assetId') assetId?: string) {
    return this.prisma.anomaly.findMany({
      where: {
        companyId: p.companyId,
        ...(assetId ? { assetId } : {}),
        status: status && STATUSES.includes(status) ? status : { in: ['ACTIVE', 'ACKNOWLEDGED'] },
      },
      include: { rule: { select: { ruleKey: true, name: true } } },
      orderBy: { raisedAt: 'desc' },
      take: 200,
    });
  }

  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const a = await this.prisma.anomaly.findFirst({ where: { id, companyId: p.companyId }, include: { rule: true, alerts: { include: { acknowledgements: true } } } });
    if (!a) throw new NotFoundException('Anomaly not found');
    return a;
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
        await tx.alertAcknowledgement.create({ data: { companyId: p.companyId, alertId: alert.id, userId: p.id, comment: dto.comment ?? null } });
        await tx.alert.update({ where: { id: alert.id }, data: { status: 'ACKNOWLEDGED' } });
      }
      return tx.anomaly.update({ where: { id }, data: { status: 'ACKNOWLEDGED' } });
    });
  }
}
