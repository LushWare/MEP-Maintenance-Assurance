import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { KnowledgeItemDoc } from '@tscrm/assurance-contracts';
import { loadContent, PrismaService, SERVICE_CONFIG, type ServiceConfig } from '@tscrm/service-kit';
import { knowledgeDigest } from './governance';

const toRow = (k: KnowledgeItemDoc) => ({
  knowledgeKey: k.knowledgeKey,
  version: k.version,
  category: k.category,
  kind: (k.kind ?? null) as never,
  title: k.title,
  summary: k.summary,
  body: k.body ?? null,
  equipmentTypeKeys: k.equipmentTypes,
  componentTypes: k.componentTypes ?? [],
  parameterKeys: k.parameterKeys ?? [],
  manufacturer: null,
  modelPattern: null,
});
const toLinks = (k: KnowledgeItemDoc) =>
  (k.links ?? []).map((l) => ({ fromType: l.from.type, fromKey: l.from.key, fromLabel: l.from.label ?? null, relation: l.relation, toType: l.to.type, toKey: l.to.key, toLabel: l.to.label ?? null, note: l.note ?? null }));

/**
 * Syncs platform engineering knowledge from content/knowledge as catalogue rows (company_id
 * NULL). Platform knowledge is always a DRAFT without sources: a tenant adopts it, cites its own
 * documents and approves it. A changed file updates its DRAFT row (and replaces its links) in
 * place; anything else is reported, never overwritten.
 */
@Injectable()
export class KnowledgeCatalogueSync implements OnApplicationBootstrap {
  private readonly log = new Logger('KnowledgeCatalogueSync');

  constructor(
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
    private readonly prisma: PrismaService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const { knowledge } = loadContent(this.cfg.contentDir);
    let added = 0;
    let updated = 0;
    for (const k of knowledge) {
      const row = toRow(k);
      const links = toLinks(k);
      const digest = knowledgeDigest(row, [], links);
      const existing = await this.prisma.knowledgeItem.findFirst({ where: { companyId: null, knowledgeKey: k.knowledgeKey, version: k.version }, include: { links: true } });
      if (!existing) {
        await this.prisma.$transaction(async (tx) => {
          const item = await tx.knowledgeItem.create({ data: { ...row, companyId: null, status: 'DRAFT', illustrative: k.illustrative, createdBy: null } });
          if (links.length) await tx.knowledgeLink.createMany({ data: links.map((l) => ({ ...l, itemId: item.id })) });
        });
        added++;
        continue;
      }
      if (knowledgeDigest(existing, [], existing.links) === digest) continue;
      if (existing.status !== 'DRAFT') {
        this.log.warn(`knowledge ${k.knowledgeKey} v${k.version} is ${existing.status} but its content file changed: bump the version`);
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.knowledgeLink.deleteMany({ where: { itemId: existing.id } });
        await tx.knowledgeItem.update({ where: { id: existing.id }, data: { ...row, illustrative: k.illustrative } });
        if (links.length) await tx.knowledgeLink.createMany({ data: links.map((l) => ({ ...l, itemId: existing.id })) });
      });
      updated++;
    }
    this.log.log(`${knowledge.length} platform knowledge items in catalogue (${added} added, ${updated} updated from content)`);
  }
}
