import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma as P } from '@tscrm/assurance-db';
import { EVENT_TYPES, OutboxService, PrismaService, type Principal } from '@tscrm/service-kit';
import { AuditService } from '../audit.service';
import { approvalProblems, isEditable, knowledgeDigest, submissionProblems, type SourceState, type Status } from './governance';
import type { AddLinkDto, AddSourceDto, CreateKnowledgeItemDto, ListKnowledgeQuery, UpdateKnowledgeItemDto } from './knowledge.dto';
import { VocabularyService } from './vocabulary.service';

type Tx = P.TransactionClient;
const FULL = {
  sources: { include: { reference: { select: { id: true, referenceKey: true, title: true, kind: true, status: true, publisher: true, documentNumber: true, edition: true } }, documentVersion: { select: { id: true, versionNo: true, status: true, fileName: true } } }, orderBy: { createdAt: 'asc' } },
  links: { orderBy: { createdAt: 'asc' } },
} as const satisfies P.KnowledgeItemInclude;

/** Fields an author edits; everything else is workflow bookkeeping. */
const CONTENT_FIELDS = ['category', 'kind', 'title', 'summary', 'body', 'equipmentTypeKeys', 'componentTypes', 'parameterKeys', 'manufacturer', 'modelPattern'] as const;

/**
 * Engineering knowledge items (doc 22). Engineers (HVAC_ENGINEER) author and approve; every
 * other role reads. Rules:
 *  - an item changes only while DRAFT or REJECTED; editing a rejected item makes it a draft again;
 *  - submission needs a summary and at least one cited source document;
 *  - approval needs a different engineer than the author and the submitter, and approved sources;
 *  - approval freezes the item, its sources and links (database triggers), supersedes the
 *    previous approved version of the key, and records the digest of what was approved;
 *  - platform content (company_id NULL) is read-only here: a tenant adopts it as its own draft.
 * Code never makes anything APPROVED without a person's decision.
 */
@Injectable()
export class KnowledgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly vocabulary: VocabularyService,
  ) {}

  // ---------------------------------------------------------------- reads

  async list(p: Principal, q: ListKnowledgeQuery) {
    const rows = await this.prisma.knowledgeItem.findMany({
      where: {
        ...(q.scope === 'TENANT' ? { companyId: p.companyId } : q.scope === 'PLATFORM' ? { companyId: null } : { OR: [{ companyId: p.companyId }, { companyId: null }] }),
        ...(q.category ? { category: q.category } : {}),
        ...(q.status ? { status: q.status as Status } : {}),
        ...(q.equipmentType ? { equipmentTypeKeys: { has: q.equipmentType } } : {}),
        ...(q.componentType ? { componentTypes: { has: q.componentType } } : {}),
        ...(q.parameterKey ? { parameterKeys: { has: q.parameterKey } } : {}),
      },
      select: {
        id: true, companyId: true, knowledgeKey: true, version: true, category: true, title: true, summary: true, status: true,
        equipmentTypeKeys: true, componentTypes: true, parameterKeys: true, illustrative: true, adoptedFromId: true, updatedAt: true, approvedAt: true,
        _count: { select: { sources: true, links: true } },
      },
      orderBy: [{ knowledgeKey: 'asc' }, { version: 'desc' }],
      take: 1000,
    });
    const tenantKeys = new Set(rows.filter((r) => r.companyId).map((r) => r.knowledgeKey));
    const seen = new Set<string>();
    return rows
      .filter((r) => {
        if (q.allVersions) return true;
        const k = `${r.companyId ?? ''}|${r.knowledgeKey}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .map(({ _count, companyId, ...r }) => ({
        ...r,
        scope: companyId ? 'TENANT' : 'PLATFORM',
        sourceCount: _count.sources,
        linkCount: _count.links,
        authoritative: r.status === 'APPROVED',
        /** A platform item the tenant has not adopted yet. */
        adoptable: !companyId && !tenantKeys.has(r.knowledgeKey),
      }));
  }

  /** Counts by category and status for the overview, tenant items only (platform drafts listed apart). */
  async overview(p: Principal) {
    const [tenant, platform, documents, pending] = await Promise.all([
      this.prisma.knowledgeItem.groupBy({ by: ['category', 'status'], where: { companyId: p.companyId }, _count: { _all: true } }),
      this.prisma.knowledgeItem.count({ where: { companyId: null } }),
      this.prisma.engineeringReference.groupBy({ by: ['status'], where: { companyId: p.companyId }, _count: { _all: true } }),
      this.prisma.knowledgeItem.count({ where: { companyId: p.companyId, status: 'IN_REVIEW' } }),
    ]);
    return {
      items: tenant.map((g) => ({ category: g.category, status: g.status, count: g._count._all })),
      platformItems: platform,
      documents: documents.map((g) => ({ status: g.status, count: g._count._all })),
      itemsInReview: pending,
    };
  }

  private async visible(p: Principal, id: string) {
    const item = await this.prisma.knowledgeItem.findFirst({ where: { id, OR: [{ companyId: p.companyId }, { companyId: null }] }, include: FULL });
    if (!item) throw new NotFoundException('Knowledge item not found');
    return item;
  }

  async get(p: Principal, id: string) {
    const item = await this.visible(p, id);
    const [versions, approvals, history, vocab, labels] = await Promise.all([
      this.prisma.knowledgeItem.findMany({
        where: { companyId: item.companyId, knowledgeKey: item.knowledgeKey },
        select: { id: true, version: true, status: true, createdBy: true, createdAt: true, approvedBy: true, approvedAt: true, effectiveTo: true },
        orderBy: { version: 'desc' },
      }),
      this.prisma.approval.findMany({ where: { companyId: p.companyId, subjectType: 'KNOWLEDGE_ITEM', subjectId: id }, orderBy: { decidedAt: 'asc' } }),
      this.prisma.configurationChange.findMany({
        where: { companyId: p.companyId, entityType: 'knowledge_item', entityId: id },
        select: { seq: true, action: true, actorId: true, reason: true, occurredAt: true, entryHash: true },
        orderBy: { seq: 'asc' },
      }),
      this.vocabulary.load(p.companyId),
      this.nodeLabels(p, item.links.flatMap((l) => [l.fromKey, l.toKey])),
    ]);
    const sourceStates = item.sources.map(sourceState);
    const status = item.status as Status;
    const label = (type: string, key: string, given: string | null) =>
      given ?? (type === 'COMPONENT' || type === 'PARAMETER' ? vocab.labels.get(key) : undefined) ?? labels.get(key) ?? null;
    return {
      ...item,
      scope: item.companyId ? 'TENANT' : 'PLATFORM',
      authoritative: status === 'APPROVED',
      links: item.links.map((l) => ({ ...l, fromLabel: label(l.fromType, l.fromKey, l.fromLabel), toLabel: label(l.toType, l.toKey, l.toLabel) })),
      versions,
      approvals,
      history: history.map((h) => ({ ...h, seq: h.seq.toString() })),
      workflow: {
        editable: !!item.companyId && isEditable(status),
        submitProblems: item.companyId ? submissionProblems({ status, summary: item.summary }, sourceStates) : ['Platform content: adopt it into your organisation first'],
        approveProblems: item.companyId ? approvalProblems({ status, createdBy: item.createdBy, submittedBy: item.submittedBy }, sourceStates, p.id) : ['Platform content cannot be approved'],
        canAdopt: !item.companyId && !(await this.prisma.knowledgeItem.count({ where: { companyId: p.companyId, knowledgeKey: item.knowledgeKey } })),
        canCreateVersion: !!item.companyId && (versions[0]?.id === item.id || status === 'APPROVED') && ['APPROVED', 'REJECTED', 'RETIRED'].includes(status) && !versions.some((v) => v.status === 'DRAFT' || v.status === 'IN_REVIEW'),
      },
    };
  }

  /** Knowledge item titles for node keys that are knowledge keys (failure modes, items). */
  async nodeLabels(p: Principal, keys: string[]): Promise<Map<string, string>> {
    if (!keys.length) return new Map();
    const rows = await this.prisma.knowledgeItem.findMany({
      where: { knowledgeKey: { in: [...new Set(keys)] }, OR: [{ companyId: p.companyId }, { companyId: null }] },
      select: { knowledgeKey: true, title: true, companyId: true },
      orderBy: { version: 'desc' },
    });
    const m = new Map<string, string>();
    for (const r of rows.sort((a, b) => Number(!!b.companyId) - Number(!!a.companyId))) if (!m.has(r.knowledgeKey)) m.set(r.knowledgeKey, r.title);
    return m;
  }

  // ---------------------------------------------------------------- authoring

  private async owned(tx: Tx, p: Principal, id: string) {
    const item = await tx.knowledgeItem.findFirst({ where: { id }, include: FULL });
    if (!item) throw new NotFoundException('Knowledge item not found');
    if (item.companyId === null) throw new ForbiddenException('Platform content is read-only: adopt it into your organisation to change it');
    if (item.companyId !== p.companyId) throw new NotFoundException('Knowledge item not found');
    return item;
  }

  private assertEditable(item: { status: string }) {
    if (!isEditable(item.status as Status)) throw new ConflictException(`A ${item.status} item cannot be changed; create a new version`);
  }

  async create(p: Principal, dto: CreateKnowledgeItemDto) {
    const vocab = await this.vocabulary.load(p.companyId);
    this.vocabulary.check(vocab, dto.equipmentTypes, dto.componentTypes, dto.parameterKeys);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.knowledgeItem.findFirst({ where: { companyId: p.companyId, knowledgeKey: dto.knowledgeKey } });
      if (existing) throw new ConflictException(`${dto.knowledgeKey} already exists in your organisation; create a new version of it instead`);
      const item = await tx.knowledgeItem.create({
        data: {
          companyId: p.companyId,
          knowledgeKey: dto.knowledgeKey,
          version: 1,
          status: 'DRAFT',
          category: dto.category,
          kind: dto.kind ?? null,
          title: dto.title.trim(),
          summary: dto.summary?.trim() || null,
          body: dto.body?.trim() || null,
          equipmentTypeKeys: dto.equipmentTypes,
          componentTypes: dto.componentTypes ?? [],
          parameterKeys: dto.parameterKeys ?? [],
          manufacturer: dto.manufacturer?.trim() || null,
          modelPattern: dto.modelPattern?.trim() || null,
          createdBy: p.id,
        },
      });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: item.id, action: 'CREATE', after: item });
      return item;
    });
  }

  async update(p: Principal, id: string, dto: UpdateKnowledgeItemDto) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      this.assertEditable(item);
      const equipmentTypes = dto.equipmentTypes ?? item.equipmentTypeKeys;
      if (!equipmentTypes.length) throw new BadRequestException('At least one equipment type is required');
      this.vocabulary.check(await this.vocabulary.load(p.companyId), equipmentTypes, dto.componentTypes ?? item.componentTypes, dto.parameterKeys ?? item.parameterKeys);
      const text = (v: string | undefined, old: string | null) => (v === undefined ? old : v.trim() || null);
      const data = {
        category: dto.category ?? item.category,
        kind: dto.kind ?? item.kind,
        title: dto.title?.trim() || item.title,
        summary: text(dto.summary, item.summary),
        body: text(dto.body, item.body),
        equipmentTypeKeys: equipmentTypes,
        componentTypes: dto.componentTypes ?? item.componentTypes,
        parameterKeys: dto.parameterKeys ?? item.parameterKeys,
        manufacturer: text(dto.manufacturer, item.manufacturer),
        modelPattern: text(dto.modelPattern, item.modelPattern),
      };
      const before = Object.fromEntries(CONTENT_FIELDS.map((f) => [f, item[f]]));
      const updated = await tx.knowledgeItem.update({ where: { id }, data: { ...data, status: 'DRAFT' } });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: item.status === 'REJECTED' ? 'REVISE_REJECTED' : 'UPDATE', before, after: data });
      return updated;
    });
  }

  async addSource(p: Principal, id: string, dto: AddSourceDto) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      this.assertEditable(item);
      const ref = await tx.engineeringReference.findFirst({
        where: { id: dto.referenceId, OR: [{ companyId: p.companyId }, { companyId: null }] },
        include: { versions: { orderBy: { versionNo: 'desc' }, select: { id: true, versionNo: true, status: true } } },
      });
      if (!ref) throw new BadRequestException('Unknown source document');
      if (ref.status === 'RETIRED' || ref.status === 'REJECTED') throw new ConflictException(`Source ${ref.referenceKey} is ${ref.status === 'RETIRED' ? 'archived' : 'rejected'} and cannot be cited`);
      let versionId: string | null = null;
      if (dto.documentVersionId) {
        const v = ref.versions.find((x) => x.id === dto.documentVersionId);
        if (!v) throw new BadRequestException('That file version does not belong to the document');
        versionId = v.id;
      } else {
        // Cite the newest approved file, else the newest file; none for a citation-only reference.
        versionId = (ref.versions.find((x) => x.status === 'APPROVED') ?? ref.versions[0])?.id ?? null;
      }
      const dup = item.sources.find((s) => s.referenceId === ref.id && s.documentVersionId === versionId && (s.locator ?? '') === (dto.locator?.trim() ?? ''));
      if (dup) throw new ConflictException('This source is already cited with the same location');
      const source = await tx.knowledgeItemSource.create({
        data: { itemId: id, referenceId: ref.id, documentVersionId: versionId, locator: dto.locator?.trim() || null, excerpt: dto.excerpt?.trim() || null, createdBy: p.id },
      });
      await this.touch(tx, item);
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'ADD_SOURCE', after: source });
      return source;
    });
  }

  async removeSource(p: Principal, id: string, sourceId: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      this.assertEditable(item);
      const source = item.sources.find((s) => s.id === sourceId);
      if (!source) throw new NotFoundException('Source not found on this item');
      await tx.knowledgeItemSource.delete({ where: { id: sourceId } });
      await this.touch(tx, item);
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'REMOVE_SOURCE', before: { ...source, reference: undefined, documentVersion: undefined } });
      return { removed: sourceId };
    });
  }

  async addLink(p: Principal, id: string, dto: AddLinkDto) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      this.assertEditable(item);
      if (dto.fromType === dto.toType && dto.fromKey === dto.toKey) throw new BadRequestException('A relationship cannot point at itself');
      const vocab = await this.vocabulary.load(p.companyId);
      for (const [type, key] of [[dto.fromType, dto.fromKey], [dto.toType, dto.toKey]] as const) {
        if (type === 'EQUIPMENT_TYPE') this.vocabulary.check(vocab, [key]);
        if (type === 'COMPONENT') this.vocabulary.check(vocab, item.equipmentTypeKeys, [key]);
        if (type === 'PARAMETER') this.vocabulary.check(vocab, item.equipmentTypeKeys, [], [key]);
      }
      const exists = item.links.find((l) => l.fromType === dto.fromType && l.fromKey === dto.fromKey && l.relation === dto.relation && l.toType === dto.toType && l.toKey === dto.toKey);
      if (exists) throw new ConflictException('This relationship is already on the item');
      const link = await tx.knowledgeLink.create({
        data: {
          itemId: id, fromType: dto.fromType, fromKey: dto.fromKey, fromLabel: dto.fromLabel?.trim() || null,
          relation: dto.relation, toType: dto.toType, toKey: dto.toKey, toLabel: dto.toLabel?.trim() || null, note: dto.note?.trim() || null,
        },
      });
      await this.touch(tx, item);
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'ADD_LINK', after: link });
      return link;
    });
  }

  async removeLink(p: Principal, id: string, linkId: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      this.assertEditable(item);
      const link = item.links.find((l) => l.id === linkId);
      if (!link) throw new NotFoundException('Relationship not found on this item');
      await tx.knowledgeLink.delete({ where: { id: linkId } });
      await this.touch(tx, item);
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'REMOVE_LINK', before: link });
      return { removed: linkId };
    });
  }

  /** A change to a rejected item's sources or links makes it a draft again. */
  private async touch(tx: Tx, item: { id: string; status: string }) {
    await tx.knowledgeItem.update({ where: { id: item.id }, data: { status: 'DRAFT' } });
  }

  // ---------------------------------------------------------------- workflow

  async submit(p: Principal, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      const problems = submissionProblems({ status: item.status as Status, summary: item.summary }, item.sources.map(sourceState));
      if (problems.length) throw new ConflictException({ message: `Cannot submit: ${problems.join('; ')}`, problems });
      const now = new Date();
      const updated = await tx.knowledgeItem.update({ where: { id }, data: { status: 'IN_REVIEW', submittedBy: p.id, submittedAt: now } });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'SUBMIT', after: { status: 'IN_REVIEW', submittedAt: now } });
      return updated;
    });
  }

  /** The submitter takes an item back out of review to change it. */
  async withdraw(p: Principal, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      if (item.status !== 'IN_REVIEW') throw new ConflictException(`The item is ${item.status}, not under review`);
      if (item.submittedBy !== p.id && item.createdBy !== p.id) throw new ForbiddenException('Only the author or the submitter can withdraw an item from review');
      const updated = await tx.knowledgeItem.update({ where: { id }, data: { status: 'DRAFT' } });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'WITHDRAW', after: { status: 'DRAFT' } });
      return updated;
    });
  }

  async decide(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    if (decision === 'REJECTED' && !comment?.trim()) throw new BadRequestException('Say why the item is rejected (comment required)');
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      const sources = item.sources.map(sourceState);
      const problems = approvalProblems({ status: item.status as Status, createdBy: item.createdBy, submittedBy: item.submittedBy }, sources, p.id);
      // Rejection needs only the four-eyes and status checks; approval needs every check.
      const blocking = decision === 'APPROVED' ? problems : problems.filter((x) => !x.startsWith('Source') && x !== 'The item cites no source');
      if (blocking.length) throw new ConflictException({ message: `Cannot ${decision === 'APPROVED' ? 'approve' : 'reject'}: ${blocking.join('; ')}`, problems: blocking });
      const authoredBy = item.createdBy ?? item.submittedBy;
      if (!authoredBy) throw new ConflictException('The item has no recorded author');

      const digest = knowledgeDigest(item, item.sources, item.links);
      const approval = await tx.approval.create({
        data: {
          companyId: p.companyId,
          subjectType: 'KNOWLEDGE_ITEM',
          subjectId: id,
          decision,
          decidedBy: p.id,
          decidedRole: 'HVAC_ENGINEER',
          comment: comment?.trim() || null,
          sourceReferenceIds: [...new Set(item.sources.map((s) => s.referenceId))],
          authoredBy,
          subjectSha256: digest,
        },
      });
      const now = new Date();
      if (decision === 'REJECTED') {
        await tx.knowledgeItem.update({ where: { id }, data: { status: 'REJECTED', lastReviewedAt: now } });
        await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'REJECTED', after: { approvalId: approval.id }, reason: comment });
        return { status: 'REJECTED', approvalId: approval.id };
      }
      const previous = await tx.knowledgeItem.findMany({ where: { companyId: p.companyId, knowledgeKey: item.knowledgeKey, status: 'APPROVED', id: { not: id } }, select: { id: true } });
      for (const prev of previous) await tx.knowledgeItem.update({ where: { id: prev.id }, data: { status: 'SUPERSEDED', effectiveTo: now } });
      await tx.knowledgeItem.update({
        where: { id },
        data: { status: 'APPROVED', approvalId: approval.id, approvedBy: p.id, approvedAt: now, lastReviewedAt: now, effectiveFrom: now },
      });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'APPROVED', after: { approvalId: approval.id, subjectSha256: digest, superseded: previous.map((x) => x.id) }, reason: comment });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.EngineeringKnowledgeApproved,
        module: 'engineering-knowledge',
        companyId: p.companyId,
        subject: id,
        data: {
          subjectType: 'KNOWLEDGE_ITEM', subjectId: id, key: item.knowledgeKey, version: item.version, category: item.category,
          equipmentTypes: item.equipmentTypeKeys, approvalId: approval.id, approvedBy: p.id, approvedAt: now.toISOString(), supersededIds: previous.map((x) => x.id),
        },
      });
      return { status: 'APPROVED', approvalId: approval.id, subjectSha256: digest, superseded: previous.map((x) => x.id) };
    });
  }

  /** New DRAFT version (numbered after the newest) of an approved, rejected or archived item, copying its content, sources and links. */
  async newVersion(p: Principal, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      const siblings = await tx.knowledgeItem.findMany({ where: { companyId: p.companyId, knowledgeKey: item.knowledgeKey }, select: { id: true, version: true, status: true }, orderBy: { version: 'desc' } });
      // From the newest version, or from the live approved one (after a later draft was archived).
      if (siblings[0]?.id !== id && item.status !== 'APPROVED') throw new ConflictException(`Version ${siblings[0]?.version} is newer: start from it`);
      if (siblings.some((s) => s.status === 'DRAFT' || s.status === 'IN_REVIEW')) throw new ConflictException('A draft or a version under review already exists for this key');
      if (!['APPROVED', 'REJECTED', 'RETIRED'].includes(item.status)) throw new ConflictException(`Edit the ${item.status} item instead of creating a new version`);
      const next = await this.copy(tx, p, item, { version: (siblings[0]?.version ?? item.version) + 1 });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: next.id, action: 'NEW_VERSION', after: { from: id, version: next.version } });
      return next;
    });
  }

  /** Takes a platform item into the tenant as its own v1 DRAFT (links copied; sources must be the tenant's own). */
  async adopt(p: Principal, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.knowledgeItem.findFirst({ where: { id, companyId: null }, include: FULL });
      if (!item) throw new NotFoundException('Platform knowledge item not found');
      if (await tx.knowledgeItem.count({ where: { companyId: p.companyId, knowledgeKey: item.knowledgeKey } })) {
        throw new ConflictException(`${item.knowledgeKey} is already in your organisation`);
      }
      const copy = await this.copy(tx, p, { ...item, sources: [] }, { version: 1, adoptedFromId: item.id });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: copy.id, action: 'ADOPT', after: { platformItemId: id, illustrative: item.illustrative } });
      return copy;
    });
  }

  private async copy(tx: Tx, p: Principal, item: Awaited<ReturnType<KnowledgeService['owned']>>, extra: { version: number; adoptedFromId?: string }) {
    const next = await tx.knowledgeItem.create({
      data: {
        companyId: p.companyId,
        knowledgeKey: item.knowledgeKey,
        version: extra.version,
        status: 'DRAFT',
        category: item.category,
        kind: item.kind,
        title: item.title,
        summary: item.summary,
        body: item.body,
        equipmentTypeKeys: item.equipmentTypeKeys,
        componentTypes: item.componentTypes,
        parameterKeys: item.parameterKeys,
        manufacturer: item.manufacturer,
        modelPattern: item.modelPattern,
        illustrative: item.illustrative,
        adoptedFromId: extra.adoptedFromId ?? item.adoptedFromId,
        createdBy: p.id,
      },
    });
    if (item.sources.length) {
      await tx.knowledgeItemSource.createMany({
        data: item.sources.map((s) => ({ itemId: next.id, referenceId: s.referenceId, documentVersionId: s.documentVersionId, locator: s.locator, excerpt: s.excerpt, createdBy: p.id })),
      });
    }
    if (item.links.length) {
      await tx.knowledgeLink.createMany({
        data: item.links.map((l) => ({ itemId: next.id, fromType: l.fromType, fromKey: l.fromKey, fromLabel: l.fromLabel, relation: l.relation, toType: l.toType, toKey: l.toKey, toLabel: l.toLabel, note: l.note })),
      });
    }
    return next;
  }

  /** Archive (RETIRED): no longer authoritative or offered by retrieval; history is kept. */
  async archive(p: Principal, id: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      if (item.status === 'IN_REVIEW') throw new ConflictException('Withdraw or decide the review first');
      if (item.status === 'RETIRED') throw new ConflictException('Already archived');
      const now = new Date();
      await tx.knowledgeItem.update({ where: { id }, data: { status: 'RETIRED', ...(item.status === 'APPROVED' || item.status === 'SUPERSEDED' ? { effectiveTo: item.effectiveTo ?? now } : {}) } });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'ARCHIVE', before: { status: item.status }, after: { status: 'RETIRED' }, reason });
      return { status: 'RETIRED' };
    });
  }

  /** Periodic review of an approved item: confirms it is still valid without changing it. */
  async confirmReviewed(p: Principal, id: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.owned(tx, p, id);
      if (item.status !== 'APPROVED') throw new ConflictException('Only an approved item can be confirmed as still valid');
      const now = new Date();
      await tx.knowledgeItem.update({ where: { id }, data: { lastReviewedAt: now } });
      await this.audit.record(tx, p, { entityType: 'knowledge_item', entityId: id, action: 'REVIEW_CONFIRMED', after: { lastReviewedAt: now }, reason });
      return { lastReviewedAt: now };
    });
  }
}

function sourceState(s: { reference: { referenceKey: string; status: string }; documentVersion: { versionNo: number; status: string } | null }): SourceState {
  return {
    referenceKey: s.reference.referenceKey,
    referenceStatus: s.reference.status as Status,
    documentVersionNo: s.documentVersion?.versionNo ?? null,
    documentVersionStatus: (s.documentVersion?.status as Status | undefined) ?? null,
  };
}
