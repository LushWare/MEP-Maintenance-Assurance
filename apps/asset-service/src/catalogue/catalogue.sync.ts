import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { Prisma as P } from '@tscrm/assurance-db';
import { documentSha256, loadContent, PrismaService, SERVICE_CONFIG, type ServiceConfig } from '@tscrm/service-kit';

/**
 * Syncs the platform equipment templates from content/ into the catalogue (company_id NULL).
 * A version is written once; a DRAFT version whose file changed is updated in place; an
 * APPROVED version is never touched (the database refuses anyway) and a changed file for it is
 * reported, because approved content changes only through a new version.
 */
@Injectable()
export class CatalogueSync implements OnApplicationBootstrap {
  private readonly log = new Logger('CatalogueSync');

  constructor(
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
    private readonly prisma: PrismaService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const { templates } = loadContent(this.cfg.contentDir);
    for (const t of templates) {
      const sha = documentSha256(t);
      const type = await this.prisma.equipmentType.upsert({
        where: { key: t.equipmentType },
        create: { key: t.equipmentType, name: t.equipmentType },
        update: {},
      });
      const template =
        (await this.prisma.equipmentTemplate.findFirst({ where: { companyId: null, templateKey: t.templateKey } })) ??
        (await this.prisma.equipmentTemplate.create({ data: { companyId: null, templateKey: t.templateKey, name: t.title, equipmentTypeId: type.id } }));
      const existing = await this.prisma.equipmentTemplateVersion.findUnique({ where: { templateId_version: { templateId: template.id, version: t.version } } });
      if (!existing) {
        await this.prisma.equipmentTemplateVersion.create({
          data: { templateId: template.id, version: t.version, status: t.status === 'APPROVED' ? 'DRAFT' : t.status, document: t as unknown as P.InputJsonValue, documentSha256: sha },
        });
        this.log.log(`template ${t.templateKey} v${t.version} added (${t.status === 'APPROVED' ? 'DRAFT: approval happens in-app' : t.status})`);
      } else if (existing.documentSha256 !== sha) {
        if (existing.status === 'DRAFT' || existing.status === 'IN_REVIEW') {
          await this.prisma.equipmentTemplateVersion.update({ where: { id: existing.id }, data: { document: t as unknown as P.InputJsonValue, documentSha256: sha } });
          this.log.log(`template ${t.templateKey} v${t.version} (${existing.status}) updated from content`);
        } else {
          this.log.warn(`template ${t.templateKey} v${t.version} is ${existing.status} but its content file changed: bump the version`);
        }
      }
    }
    this.log.log(`${templates.length} equipment templates in catalogue`);
  }
}
