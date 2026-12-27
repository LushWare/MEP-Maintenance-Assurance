import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { Prisma as P } from '@tscrm/assurance-db';
import { documentSha256, loadContent, PrismaService, SERVICE_CONFIG, type ServiceConfig } from '@tscrm/service-kit';

/** Platform maintenance requirements and procedures from content/ (company_id NULL, never APPROVED by code). */
@Injectable()
export class CatalogueSync implements OnApplicationBootstrap {
  private readonly log = new Logger('CatalogueSync');

  constructor(@Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig, private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    const { procedures, requirements } = loadContent(this.cfg.contentDir);
    for (const doc of procedures) {
      const parent =
        (await this.prisma.maintenanceProcedure.findFirst({ where: { companyId: null, procedureKey: doc.procedureKey } })) ??
        (await this.prisma.maintenanceProcedure.create({ data: { companyId: null, procedureKey: doc.procedureKey, title: doc.title, equipmentTypeKeys: doc.equipmentTypes } }));
      await this.syncVersion('procedure', doc.procedureKey, doc.version, doc.status, doc, {
        find: () => this.prisma.maintenanceProcedureVersion.findUnique({ where: { procedureId_version: { procedureId: parent.id, version: doc.version } } }),
        create: (data) => this.prisma.maintenanceProcedureVersion.create({ data: { ...data, procedureId: parent.id } }),
        update: (id, data) => this.prisma.maintenanceProcedureVersion.update({ where: { id }, data }),
      });
    }
    for (const doc of requirements) {
      const parent =
        (await this.prisma.maintenanceRequirement.findFirst({ where: { companyId: null, requirementKey: doc.requirementKey } })) ??
        (await this.prisma.maintenanceRequirement.create({ data: { companyId: null, requirementKey: doc.requirementKey, title: doc.title, equipmentTypeKey: doc.equipmentTypes[0] ?? 'UNKNOWN' } }));
      await this.syncVersion('requirement', doc.requirementKey, doc.version, doc.status, doc, {
        find: () => this.prisma.maintenanceRequirementVersion.findUnique({ where: { requirementId_version: { requirementId: parent.id, version: doc.version } } }),
        create: (data) => this.prisma.maintenanceRequirementVersion.create({ data: { ...data, requirementId: parent.id } }),
        update: (id, data) => this.prisma.maintenanceRequirementVersion.update({ where: { id }, data }),
      });
    }
    this.log.log(`${procedures.length} procedures, ${requirements.length} requirements in catalogue`);
  }

  private async syncVersion(
    kind: string,
    key: string,
    version: string,
    status: string,
    doc: unknown,
    db: {
      find: () => Promise<{ id: string; status: string; documentSha256: string } | null>;
      create: (d: { version: string; status: 'DRAFT' | 'IN_REVIEW'; document: P.InputJsonValue; documentSha256: string }) => Promise<unknown>;
      update: (id: string, d: { document: P.InputJsonValue; documentSha256: string }) => Promise<unknown>;
    },
  ): Promise<void> {
    const sha = documentSha256(doc);
    const existing = await db.find();
    if (!existing) await db.create({ version, status: status === 'IN_REVIEW' ? 'IN_REVIEW' : 'DRAFT', document: doc as P.InputJsonValue, documentSha256: sha });
    else if (existing.documentSha256 !== sha) {
      if (existing.status === 'DRAFT' || existing.status === 'IN_REVIEW') await db.update(existing.id, { document: doc as P.InputJsonValue, documentSha256: sha });
      else this.log.warn(`${kind} ${key} v${version} is ${existing.status} but its content changed: bump the version`);
    }
  }
}
