import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { Prisma as P } from '@tscrm/assurance-db';
import { documentSha256, loadContent, PrismaService, SERVICE_CONFIG, type ServiceConfig } from '@tscrm/service-kit';

/** Platform rules from content/ (company_id NULL). Never APPROVED by code: a tenant adopts and approves. */
@Injectable()
export class RuleCatalogueSync implements OnApplicationBootstrap {
  private readonly log = new Logger('RuleCatalogueSync');

  constructor(@Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig, private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    const { rules } = loadContent(this.cfg.contentDir);
    for (const r of rules) {
      const sha = documentSha256(r);
      const rule =
        (await this.prisma.engineeringRule.findFirst({ where: { companyId: null, ruleKey: r.ruleKey } })) ??
        (await this.prisma.engineeringRule.create({ data: { companyId: null, ruleKey: r.ruleKey, name: r.name, ruleType: r.ruleType } }));
      const existing = await this.prisma.engineeringRuleVersion.findUnique({ where: { ruleId_version: { ruleId: rule.id, version: r.version } } });
      const status = r.status === 'APPROVED' ? 'DRAFT' : r.status;
      if (!existing) {
        await this.prisma.engineeringRuleVersion.create({ data: { ruleId: rule.id, version: r.version, status, document: r as unknown as P.InputJsonValue, documentSha256: sha } });
      } else if (existing.documentSha256 !== sha) {
        if (existing.status === 'DRAFT' || existing.status === 'IN_REVIEW') {
          await this.prisma.engineeringRuleVersion.update({ where: { id: existing.id }, data: { document: r as unknown as P.InputJsonValue, documentSha256: sha } });
        } else {
          this.log.warn(`rule ${r.ruleKey} v${r.version} is ${existing.status} but its content changed: bump the version`);
        }
      }
    }
    this.log.log(`${rules.length} platform rules in catalogue`);
  }
}
