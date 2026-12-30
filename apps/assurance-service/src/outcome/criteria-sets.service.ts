import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { canonicalJson, validate, type AcceptanceCriteriaSetDocument, type MaintenanceProcedure } from '@tscrm/assurance-contracts';
import { checkCriteriaSet, resolveSetCriteria, selectCriteriaVersions, sha256Hex, type CriteriaSetVersion, type CriteriaTarget } from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, type Principal } from '@tscrm/service-kit';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

export interface CriteriaVersionInput {
  document: unknown;
  changeNote: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

const isEngineer = (p: Principal) => p.kind === 'user' && p.roles.includes('HVAC_ENGINEER');

/**
 * Acceptance criteria sets (Phase 5, brief §10.4): what "successful" means for equipment and work,
 * as a tenant's HVAC engineers define it. A set holds no numbers: every criterion refers to an
 * approved limit or setting of the asset (resolved at evaluation), so nothing is invented here.
 * Versions are written by one engineer and approved by another (four eyes, DB-enforced); approved
 * versions are immutable and pinned on records issued while they are in force.
 */
@Injectable()
export class CriteriaSetsService {
  constructor(private readonly prisma: PrismaService, private readonly outbox: OutboxService) {}

  /** Schema + semantic checks. Returns the problems (empty when acceptable). */
  check(doc: unknown): string[] {
    const v = validate('acceptanceCriteriaSet', doc);
    if (!v.valid) return v.errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e)));
    return checkCriteriaSet(doc as AcceptanceCriteriaSetDocument);
  }

  private assertEngineer(p: Principal) {
    if (!isEngineer(p)) throw new ForbiddenException('Only an HVAC engineer writes or approves acceptance criteria');
  }

  private dates(i: Pick<CriteriaVersionInput, 'effectiveFrom' | 'effectiveTo'>) {
    const from = i.effectiveFrom ? new Date(i.effectiveFrom) : null;
    const to = i.effectiveTo ? new Date(i.effectiveTo) : null;
    if (from && to && to <= from) throw new BadRequestException('effectiveTo must be after effectiveFrom');
    return { effectiveFrom: from, effectiveTo: to };
  }

  private prepare(doc: unknown, setKey: string | null) {
    const problems = this.check(doc);
    if (problems.length) throw new BadRequestException({ message: 'The acceptance criteria set is not valid', problems });
    const d = doc as AcceptanceCriteriaSetDocument;
    if (setKey && d.setKey !== setKey) throw new BadRequestException(`The document is for set ${d.setKey}, not ${setKey}`);
    return { doc: d, sha: sha256Hex(canonicalJson(d as unknown as Record<string, unknown>)) };
  }

  list(p: Principal) {
    return this.prisma.acceptanceCriteriaSet.findMany({
      where: { companyId: p.companyId },
      include: { versions: { select: { id: true, version: true, status: true, equipmentTypes: true, effectiveFrom: true, effectiveTo: true, createdBy: true, approvedBy: true, approvedAt: true, changeNote: true, createdAt: true }, orderBy: { version: 'desc' } } },
      orderBy: { setKey: 'asc' },
    });
  }

  async get(p: Principal, setId: string) {
    const s = await this.prisma.acceptanceCriteriaSet.findFirst({ where: { id: setId, companyId: p.companyId }, include: { versions: { orderBy: { version: 'desc' } } } });
    if (!s) throw new NotFoundException('Criteria set not found');
    const records = await this.prisma.assuranceRecord.findMany({
      where: { companyId: p.companyId, acceptanceCriteriaVersionIds: { hasSome: s.versions.map((v) => v.id) } },
      select: { id: true, recordNumber: true, acceptanceCriteriaVersionIds: true, assuranceStatus: true },
      take: 100, orderBy: { createdAt: 'desc' },
    });
    return { ...s, versions: s.versions.map((v) => ({ ...v, problems: this.check(v.document), pinnedOn: records.filter((r) => r.acceptanceCriteriaVersionIds.includes(v.id)).map((r) => ({ id: r.id, recordNumber: r.recordNumber, assuranceStatus: r.assuranceStatus })) })) };
  }

  /** A new set with its first DRAFT version. */
  async create(p: Principal, input: CriteriaVersionInput) {
    this.assertEngineer(p);
    const { doc, sha } = this.prepare(input.document, null);
    const exists = await this.prisma.acceptanceCriteriaSet.findFirst({ where: { companyId: p.companyId, setKey: doc.setKey } });
    if (exists) throw new ConflictException(`Set ${doc.setKey} exists; draft a new version of it`);
    return this.prisma.$transaction(async (tx) => {
      const set = await tx.acceptanceCriteriaSet.create({ data: { companyId: p.companyId, setKey: doc.setKey, title: doc.title, createdBy: p.id } });
      const version = await tx.acceptanceCriteriaSetVersion.create({
        data: { companyId: p.companyId, setId: set.id, version: 1, document: doc as unknown as Prisma.InputJsonValue, documentSha256: sha, changeNote: input.changeNote, equipmentTypes: doc.applicability.equipmentTypes, createdBy: p.id, ...this.dates(input) },
      });
      return { set, version };
    });
  }

  /** The next DRAFT version of a set (one open draft or review at a time). */
  async draft(p: Principal, setId: string, input: CriteriaVersionInput) {
    this.assertEngineer(p);
    const set = await this.prisma.acceptanceCriteriaSet.findFirst({ where: { id: setId, companyId: p.companyId }, include: { versions: { orderBy: { version: 'desc' } } } });
    if (!set) throw new NotFoundException('Criteria set not found');
    const open = set.versions.find((v) => v.status === 'DRAFT' || v.status === 'IN_REVIEW');
    if (open) throw new ConflictException(`Version ${open.version} is ${open.status}; finish it first`);
    const { doc, sha } = this.prepare(input.document, set.setKey);
    return this.prisma.acceptanceCriteriaSetVersion.create({
      data: { companyId: p.companyId, setId: set.id, version: (set.versions[0]?.version ?? 0) + 1, document: doc as unknown as Prisma.InputJsonValue, documentSha256: sha, changeNote: input.changeNote, equipmentTypes: doc.applicability.equipmentTypes, createdBy: p.id, ...this.dates(input) },
    });
  }

  private async version(db: Db, p: Principal, id: string) {
    const v = await db.acceptanceCriteriaSetVersion.findFirst({ where: { id, companyId: p.companyId }, include: { set: true } });
    if (!v) throw new NotFoundException('Criteria set version not found');
    return v;
  }

  async update(p: Principal, versionId: string, input: CriteriaVersionInput) {
    this.assertEngineer(p);
    const v = await this.version(this.prisma, p, versionId);
    if (v.status !== 'DRAFT') throw new ConflictException(`Version ${v.version} is ${v.status}; only a draft is edited`);
    if (v.createdBy !== p.id) throw new ForbiddenException('Only the author edits a draft');
    const { doc, sha } = this.prepare(input.document, v.set.setKey);
    return this.prisma.acceptanceCriteriaSetVersion.update({
      where: { id: v.id },
      data: { document: doc as unknown as Prisma.InputJsonValue, documentSha256: sha, changeNote: input.changeNote, equipmentTypes: doc.applicability.equipmentTypes, ...this.dates(input) },
    });
  }

  async submit(p: Principal, versionId: string) {
    this.assertEngineer(p);
    const v = await this.version(this.prisma, p, versionId);
    if (v.status !== 'DRAFT') throw new ConflictException(`Version ${v.version} is ${v.status}`);
    const problems = this.check(v.document);
    if (problems.length) throw new ConflictException({ message: 'The version cannot be submitted', problems });
    return this.prisma.acceptanceCriteriaSetVersion.update({ where: { id: v.id }, data: { status: 'IN_REVIEW', submittedBy: p.id, submittedAt: new Date() } });
  }

  /**
   * Approve or reject a version under review. The approver is another HVAC engineer than its author
   * and submitter. Approving supersedes the set's previous approved version; records already
   * issued keep the version they pinned.
   */
  async decide(p: Principal, versionId: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    this.assertEngineer(p);
    const v = await this.version(this.prisma, p, versionId);
    if (v.status !== 'IN_REVIEW') throw new ConflictException(`Version ${v.version} is ${v.status}`);
    if (p.id === v.createdBy || p.id === v.submittedBy) throw new ForbiddenException('You wrote or submitted this version: another engineer must review it');
    if (decision === 'REJECTED' && (!comment || comment.trim().length < 10)) throw new BadRequestException('Say why the version is rejected (10 characters or more)');
    const doc = v.document as unknown as AcceptanceCriteriaSetDocument;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acceptance_criteria_set:${v.setId}`}))`;
      const approval = await tx.approval.create({
        data: {
          companyId: p.companyId, subjectType: 'ACCEPTANCE_CRITERIA', subjectId: v.id, decision, decidedBy: p.id, decidedRole: 'HVAC_ENGINEER',
          comment: comment?.trim() || null, sourceReferenceIds: doc.sourceReferenceKeys ?? [], authoredBy: v.createdBy, subjectSha256: v.documentSha256,
        },
      });
      if (decision === 'REJECTED') {
        const r = await tx.acceptanceCriteriaSetVersion.updateMany({ where: { id: v.id, status: 'IN_REVIEW', documentSha256: v.documentSha256 }, data: { status: 'REJECTED' } });
        if (r.count !== 1) throw new ConflictException('The version changed during review');
        return { id: v.id, status: 'REJECTED', approvalId: approval.id };
      }
      const previous = await tx.acceptanceCriteriaSetVersion.findFirst({ where: { setId: v.setId, status: 'APPROVED' }, select: { id: true } });
      if (previous) await tx.acceptanceCriteriaSetVersion.update({ where: { id: previous.id }, data: { status: 'SUPERSEDED' } });
      const r = await tx.acceptanceCriteriaSetVersion.updateMany({
        where: { id: v.id, status: 'IN_REVIEW', documentSha256: v.documentSha256 },
        data: { status: 'APPROVED', approvalId: approval.id, approvedBy: p.id, approvedAt: new Date() },
      });
      if (r.count !== 1) throw new ConflictException('The version changed during review');
      await tx.acceptanceCriteriaSet.update({ where: { id: v.setId }, data: { title: doc.title } });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.AcceptanceCriteriaSetApproved, module: 'assurance-acceptance-criteria', companyId: p.companyId, subject: v.id,
        data: { setId: v.setId, setKey: v.set.setKey, versionId: v.id, version: v.version, equipmentTypes: v.equipmentTypes, approvedBy: p.id, supersededVersionId: previous?.id ?? null },
      });
      return { id: v.id, status: 'APPROVED', approvalId: approval.id, supersededVersionId: previous?.id ?? null };
    });
  }

  /** Retire an approved version: records issued from now on no longer pin it. */
  async retire(p: Principal, versionId: string, reason: string) {
    this.assertEngineer(p);
    if (!reason || reason.trim().length < 10) throw new BadRequestException('Say why the version is retired (10 characters or more)');
    const v = await this.version(this.prisma, p, versionId);
    if (v.status !== 'APPROVED' && v.status !== 'SUPERSEDED') throw new ConflictException(`Version ${v.version} is ${v.status}`);
    // The approved content stays as it was (guard trigger); only the status moves to RETIRED.
    await this.prisma.acceptanceCriteriaSetVersion.update({ where: { id: v.id }, data: { status: 'RETIRED', effectiveTo: v.effectiveTo ?? new Date() } });
    return { id: v.id, status: 'RETIRED', reason: reason.trim(), retiredBy: p.id };
  }

  /**
   * What a version would contribute to a procedure: its criteria as the engine will evaluate them,
   * and those that cannot be resolved against the procedure's steps (shown, never guessed).
   */
  async preview(p: Principal, versionId: string, procedureVersionId: string, configuration: Record<string, string>) {
    const v = await this.version(this.prisma, p, versionId);
    const pv = await this.prisma.maintenanceProcedureVersion.findUnique({ where: { id: procedureVersionId } });
    if (!pv) throw new NotFoundException('Procedure version not found');
    return resolveSetCriteria(asVersion(v), pv.document as unknown as MaintenanceProcedure, configuration, null);
  }

  /** The versions to pin on a record issued now (inside the issuing transaction). */
  async pinFor(tx: Tx, companyId: string, target: CriteriaTarget, at: Date) {
    const rows = await tx.acceptanceCriteriaSetVersion.findMany({ where: { companyId, status: 'APPROVED', equipmentTypes: { has: target.equipmentType } }, include: { set: true } });
    return selectCriteriaVersions(rows.map(asVersion), target, at.toISOString());
  }
}

export function asVersion(v: { id: string; version: number; status: string; effectiveFrom: Date | null; effectiveTo: Date | null; document: unknown; set: { setKey: string } }): CriteriaSetVersion {
  return { id: v.id, setKey: v.set.setKey, version: v.version, status: v.status, effectiveFrom: v.effectiveFrom?.toISOString() ?? null, effectiveTo: v.effectiveTo?.toISOString() ?? null, document: v.document as AcceptanceCriteriaSetDocument };
}
