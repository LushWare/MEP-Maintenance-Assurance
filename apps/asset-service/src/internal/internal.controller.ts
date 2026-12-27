import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, ServiceOnly, type Principal } from '@tscrm/service-kit';
import { AssetsService } from '../assets/assets.service';

/** Service-to-service reads. The gateway refuses /v1/internal/* from outside. */
@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly assets: AssetsService, private readonly prisma: PrismaService) {}

  @Get('assets/:id/engineering-context')
  context(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.assets.engineeringContext(p.companyId, id);
  }

  /** Parameters of an asset, so telemetry-service can validate a sensor mapping. */
  @Get('assets/:id/parameters')
  async parameters(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const asset = await this.prisma.asset.findFirst({ where: { id, companyId: p.companyId }, select: { id: true, facilityId: true } });
    if (!asset) throw new NotFoundException('Asset not found');
    const params = await this.prisma.parameter.findMany({ where: { assetId: id }, select: { id: true, parameterKey: true, unit: true, quantity: true } });
    return { assetId: asset.id, facilityId: asset.facilityId, parameters: params };
  }

  /** Monitored assets of a tenant (monitoring-service schedules its periodic evaluation from this). */
  @Get('monitored-assets')
  async monitored(@CurrentPrincipal() p: Principal) {
    return this.prisma.asset.findMany({ where: { companyId: p.companyId, monitoringEnabled: true, status: 'ACTIVE' }, select: { id: true } });
  }
}
