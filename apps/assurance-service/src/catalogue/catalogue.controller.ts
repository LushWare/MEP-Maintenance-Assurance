import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, type Principal } from '@tscrm/service-kit';

@ApiTags('catalogue')
@ApiBearerAuth()
@Controller('v1')
export class CatalogueController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('procedures')
  async procedures(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.maintenanceProcedure.findMany({
      where: { OR: [{ companyId: null }, { companyId: p.companyId }] },
      include: { versions: { orderBy: { createdAt: 'desc' }, select: { id: true, version: true, status: true, documentSha256: true } } },
      orderBy: { procedureKey: 'asc' },
    });
    return rows.map((r) => ({ id: r.id, procedureKey: r.procedureKey, title: r.title, equipmentTypes: r.equipmentTypeKeys, scope: r.companyId ? 'TENANT' : 'PLATFORM', versions: r.versions }));
  }

  @Get('procedures/:key')
  async procedure(@CurrentPrincipal() p: Principal, @Param('key') key: string) {
    const r = await this.prisma.maintenanceProcedure.findFirst({
      where: { procedureKey: key, OR: [{ companyId: p.companyId }, { companyId: null }] },
      orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
      include: { versions: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    const v = r?.versions[0];
    if (!r || !v) throw new NotFoundException(`Procedure ${key} not found`);
    return { procedureKey: key, versionId: v.id, version: v.version, status: v.status, documentSha256: v.documentSha256, document: v.document };
  }

  @Get('requirements')
  async requirements(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.maintenanceRequirement.findMany({
      where: { OR: [{ companyId: null }, { companyId: p.companyId }] },
      include: { versions: { orderBy: { createdAt: 'desc' }, select: { id: true, version: true, status: true } } },
      orderBy: { requirementKey: 'asc' },
    });
    return rows.map((r) => ({ id: r.id, requirementKey: r.requirementKey, title: r.title, equipmentType: r.equipmentTypeKey, scope: r.companyId ? 'TENANT' : 'PLATFORM', versions: r.versions }));
  }
}
