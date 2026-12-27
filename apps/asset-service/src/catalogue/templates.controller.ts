import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { EquipmentTemplate } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, PrismaService, type Principal } from '@tscrm/service-kit';

@ApiTags('templates')
@ApiBearerAuth()
@Controller('v1/templates')
export class TemplatesController {
  constructor(private readonly prisma: PrismaService) {}

  /** Platform templates plus the tenant's own. */
  @Get()
  async list(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.equipmentTemplate.findMany({
      where: { OR: [{ companyId: null }, { companyId: p.companyId }] },
      include: { equipmentType: true, versions: { orderBy: { createdAt: 'desc' } } },
      orderBy: { templateKey: 'asc' },
    });
    return rows.map((t) => ({
      id: t.id,
      templateKey: t.templateKey,
      name: t.name,
      equipmentType: t.equipmentType.key,
      scope: t.companyId ? 'TENANT' : 'PLATFORM',
      versions: t.versions.map((v) => {
        const d = v.document as unknown as EquipmentTemplate;
        return { id: v.id, version: v.version, status: v.status, documentSha256: v.documentSha256, illustrative: d.illustrative, configurationOptions: d.configurationOptions ?? [] };
      }),
    }));
  }

  @Get(':templateKey/versions/:version')
  async get(@CurrentPrincipal() p: Principal, @Param('templateKey') key: string, @Param('version') version: string) {
    const t = await this.prisma.equipmentTemplate.findFirst({
      where: { templateKey: key, OR: [{ companyId: p.companyId }, { companyId: null }] },
      orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
      include: { versions: { where: { version } } },
    });
    const v = t?.versions[0];
    if (!v) throw new NotFoundException(`Template ${key} v${version} not found`);
    return { id: v.id, status: v.status, documentSha256: v.documentSha256, document: v.document };
  }
}
