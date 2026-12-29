import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, ServiceOnly, type Principal } from '@tscrm/service-kit';
import { AssetsService } from '../assets/assets.service';
import { AssetEventsService } from '../events/asset-events';

/** Service-to-service reads. The gateway refuses /v1/internal/* from outside. */
@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly assets: AssetsService, private readonly events: AssetEventsService, private readonly prisma: PrismaService) {}

  /** Valid (not voided) asset events, for event-based rules. */
  @Get('assets/:id/events')
  async assetEvents(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const asset = await this.prisma.asset.findFirst({ where: { id, companyId: p.companyId }, select: { id: true } });
    if (!asset) throw new NotFoundException('Asset not found');
    return this.events.forEvaluation(p.companyId, id);
  }

  /**
   * APPROVED knowledge of the tenant that is about any of the given keys (its own key, or a
   * relationship from or to the key), with its cited sources. Used to put the engineering basis
   * on a maintenance recommendation. Drafts and platform content are never returned.
   * `refs` (optional) are reference keys cited by the content: their catalogue status is
   * returned so the basis can show which citations are not yet approved.
   */
  @Get('knowledge/approved')
  async approvedKnowledge(@CurrentPrincipal() p: Principal, @Query('keys') keys?: string, @Query('refs') refs?: string) {
    const list = [...new Set((keys ?? '').split(',').map((k) => k.trim()).filter(Boolean))];
    if (!list.length || list.length > 50) throw new BadRequestException('keys: 1 to 50 comma-separated keys');
    const refList = [...new Set((refs ?? '').split(',').map((k) => k.trim()).filter(Boolean))];
    if (refList.length > 100) throw new BadRequestException('refs: at most 100 keys');
    const items = await this.prisma.knowledgeItem.findMany({
      where: {
        companyId: p.companyId,
        status: 'APPROVED',
        OR: [{ knowledgeKey: { in: list } }, { links: { some: { OR: [{ fromKey: { in: list } }, { toKey: { in: list } }] } } }],
      },
      include: {
        links: { where: { OR: [{ fromKey: { in: list } }, { toKey: { in: list } }] }, select: { fromType: true, fromKey: true, relation: true, toType: true, toKey: true } },
        sources: { include: { reference: { select: { id: true, referenceKey: true, title: true, status: true } }, documentVersion: { select: { id: true, versionNo: true, sha256: true, status: true } } } },
      },
      orderBy: { knowledgeKey: 'asc' },
      take: 50,
    });
    const refRows = refList.length
      ? await this.prisma.engineeringReference.findMany({
          where: { referenceKey: { in: refList }, OR: [{ companyId: p.companyId }, { companyId: null }] },
          select: { id: true, companyId: true, referenceKey: true, title: true, status: true },
          orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
        })
      : [];
    // The tenant's own entry wins over the platform entry of the same key.
    const references = refList.map((k) => {
      const r = refRows.find((x) => x.referenceKey === k);
      return r ? { referenceKey: k, id: r.id, title: r.title, status: r.status } : { referenceKey: k, id: null, title: null, status: 'NOT_IN_CATALOGUE' };
    });
    const knowledge = items.map((i) => ({
      id: i.id, knowledgeKey: i.knowledgeKey, version: i.version, title: i.title, category: i.category, approvalId: i.approvalId, approvedAt: i.approvedAt,
      links: i.links,
      sources: i.sources.map((s) => ({
        referenceId: s.reference.id, referenceKey: s.reference.referenceKey, title: s.reference.title, status: s.reference.status, locator: s.locator,
        documentVersion: s.documentVersion ? { id: s.documentVersion.id, versionNo: s.documentVersion.versionNo, sha256: s.documentVersion.sha256, status: s.documentVersion.status } : null,
      })),
    }));
    return { knowledge, references };
  }

  /**
   * Equipment templates for the given equipment types: the newest usable version of each
   * template the tenant can see (its own and platform). Used to check procedure documents.
   */
  @Get('templates')
  async templates(@CurrentPrincipal() p: Principal, @Query('equipmentTypes') types?: string) {
    const list = [...new Set((types ?? '').split(',').map((k) => k.trim()).filter(Boolean))];
    if (!list.length || list.length > 20) throw new BadRequestException('equipmentTypes: 1 to 20 comma-separated keys');
    const rows = await this.prisma.equipmentTemplate.findMany({
      where: { OR: [{ companyId: null }, { companyId: p.companyId }], equipmentType: { key: { in: list } } },
      include: { versions: { where: { status: { notIn: ['REJECTED', 'RETIRED'] } }, orderBy: { createdAt: 'desc' } } },
    });
    // An approved version wins over a newer draft.
    return rows.flatMap((t) => {
      const v = t.versions.find((x) => x.status === 'APPROVED') ?? t.versions[0];
      return v ? [v.document] : [];
    });
  }

  /** Catalogue status of reference keys (tenant entry first, then platform). */
  @Get('references/status')
  async referenceStatus(@CurrentPrincipal() p: Principal, @Query('keys') keys?: string) {
    const list = [...new Set((keys ?? '').split(',').map((k) => k.trim()).filter(Boolean))];
    if (list.length > 100) throw new BadRequestException('keys: at most 100');
    if (!list.length) return [];
    const rows = await this.prisma.engineeringReference.findMany({
      where: { referenceKey: { in: list }, OR: [{ companyId: p.companyId }, { companyId: null }] },
      select: { id: true, referenceKey: true, title: true, status: true },
      orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
    });
    return list.map((k) => {
      const r = rows.find((x) => x.referenceKey === k);
      return r ? { referenceKey: k, id: r.id, title: r.title, status: r.status } : { referenceKey: k, id: null, title: null, status: 'NOT_IN_CATALOGUE' };
    });
  }

  @Get('assets/:id/engineering-context')
  context(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.assets.engineeringContext(p.companyId, id);
  }

  /** Parameters of an asset, so telemetry-service can validate a sensor mapping. */
  @Get('assets/:id/parameters')
  async parameters(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const asset = await this.prisma.asset.findFirst({ where: { id, companyId: p.companyId }, select: { id: true, facilityId: true } });
    if (!asset) throw new NotFoundException('Asset not found');
    const params = await this.prisma.parameter.findMany({ where: { assetId: id }, select: { id: true, parameterKey: true, unit: true, quantity: true, componentId: true, derivation: true } });
    return { assetId: asset.id, facilityId: asset.facilityId, parameters: params };
  }

  /** Monitored assets of a tenant (monitoring-service schedules its periodic evaluation from this). */
  @Get('monitored-assets')
  async monitored(@CurrentPrincipal() p: Principal) {
    return this.prisma.asset.findMany({ where: { companyId: p.companyId, monitoringEnabled: true, status: 'ACTIVE' }, select: { id: true } });
  }
}
