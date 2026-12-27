import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { CreateAssetDto, SetMonitoringDto } from './assets.dto';
import { AssetsService } from './assets.service';

@ApiTags('assets')
@ApiBearerAuth()
@Controller('v1/assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService, private readonly prisma: PrismaService) {}

  @Get()
  @ApiQuery({ name: 'facilityId', required: false })
  async list(@CurrentPrincipal() p: Principal, @Query('facilityId') facilityId?: string) {
    const rows = await this.prisma.asset.findMany({
      where: { companyId: p.companyId, ...(facilityId ? { facilityId } : {}) },
      include: { equipmentType: true, facility: { select: { code: true, name: true } }, templateVersion: { select: { version: true, status: true, template: { select: { templateKey: true } } } } },
      orderBy: { assetTag: 'asc' },
    });
    return rows.map((a) => ({
      id: a.id,
      assetTag: a.assetTag,
      name: a.name,
      equipmentType: a.equipmentType.key,
      status: a.status,
      criticality: a.criticality,
      monitoringEnabled: a.monitoringEnabled,
      facility: a.facility,
      template: { key: a.templateVersion.template.templateKey, version: a.templateVersion.version, status: a.templateVersion.status },
    }));
  }

  @Post()
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreateAssetDto) {
    return this.assets.create(p, dto);
  }

  @Get(':id')
  detail(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.assets.detail(p, id);
  }

  /** Monitoring on/off. Turning it on does not make anything evaluable: rules still need approved limits. */
  @Patch(':id/monitoring')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  setMonitoring(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: SetMonitoringDto) {
    return this.assets.setMonitoring(p, id, dto.enabled);
  }
}
