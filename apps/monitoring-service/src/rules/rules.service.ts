import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { validate, type EngineeringRule } from '@tscrm/assurance-contracts';
import type { Prisma as P } from '@tscrm/assurance-db';
import { documentSha256, PrismaService, SERVICE_CONFIG, type Principal, type ServiceConfig } from '@tscrm/service-kit';

export interface EffectiveRule {
  rule: EngineeringRule;
  ruleId: string;
  ruleVersionId: string;
  version: string;
  scope: 'TENANT' | 'PLATFORM';
  /** true = not approved for this tenant: evaluated and logged, never raises anomalies. */
  simulation: boolean;
}

const refKeys = (rule: EngineeringRule): string[] =>
  ((rule as unknown as { sourceReferences?: unknown[] }).sourceReferences ?? [])
    .map((r) => (typeof r === 'string' ? r : (r as { key?: string; referenceKey?: string })?.key ?? (r as { referenceKey?: string })?.referenceKey))
    .filter((k): k is string => typeof k === 'string');

/**
 * Rule governance. Platform rules (content/) are templates; a tenant HVAC engineer ADOPTS one
 * (a tenant copy, IN_REVIEW) and a DIFFERENT engineer approves it. Only a tenant's approved,
 * effective version can raise anomalies; everything else runs in simulation.
 */
@Injectable()
export class RulesService {
  constructor(private readonly prisma: PrismaService, @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig) {}

  async catalogue(companyId: string) {
    const rules = await this.prisma.engineeringRule.findMany({
      where: { OR: [{ companyId: null }, { companyId }] },
      include: { versions: { orderBy: { createdAt: 'desc' }, select: { id: true, version: true, status: true, effectiveFrom: true, effectiveTo: true, documentSha256: true, createdBy: true, createdAt: true, changeNote: true } } },
      orderBy: [{ ruleKey: 'asc' }],
    });
    return rules.map((r) => ({ id: r.id, ruleKey: r.ruleKey, name: r.name, ruleType: r.ruleType, scope: r.companyId ? 'TENANT' : 'PLATFORM', versions: r.versions }));
  }

  /** Latest document of a rule key, tenant copy first. */
  async document(companyId: string, ruleKey: string) {
    const rules = await this.prisma.engineeringRule.findMany({
      where: { ruleKey, OR: [{ companyId }, { companyId: null }] },
      include: { versions: { orderBy: { createdAt: 'desc' }, take: 1 } },
      orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
    });
    const r = rules[0];
    const v = r?.versions[0];
    if (!r || !v) throw new NotFoundException(`Rule ${ruleKey} not found`);
    return { ruleKey, scope: r.companyId ? 'TENANT' : 'PLATFORM', versionId: v.id, version: v.version, status: v.status, document: v.document };
  }

  /** Rules that apply to an equipment type at `at`, one version per rule key. */
  async effectiveRules(companyId: string, equipmentType: string, at: Date): Promise<EffectiveRule[]> {
    const rules = await this.prisma.engineeringRule.findMany({
      where: { OR: [{ companyId: null }, { companyId }] },
      include: { versions: { orderBy: { createdAt: 'desc' } } },
    });
    const byKey = new Map<string, typeof rules>();
    for (const r of rules) byKey.set(r.ruleKey, [...(byKey.get(r.ruleKey) ?? []), r]);

    const out: EffectiveRule[] = [];
    for (const [, group] of byKey) {
      const tenant = group.find((r) => r.companyId === companyId);
      const platform = group.find((r) => r.companyId === null);
      const approved = tenant?.versions.find(
        (v) => v.status === 'APPROVED' && v.effectiveFrom && v.effectiveFrom <= at && (!v.effectiveTo || v.effectiveTo > at),
      );
      let pick: { r: (typeof group)[number]; v: (typeof group)[number]['versions'][number]; simulation: boolean } | null = null;
      if (tenant && approved) pick = { r: tenant, v: approved, simulation: false };
      else if (this.cfg.allowDraftSimulation) {
        const draft = tenant?.versions.find((v) => v.status === 'IN_REVIEW' || v.status === 'DRAFT');
        if (tenant && draft) pick = { r: tenant, v: draft, simulation: true };
        else {
          const p = platform?.versions.find((v) => v.status === 'DRAFT' || v.status === 'IN_REVIEW' || v.status === 'APPROVED');
          if (platform && p) pick = { r: platform, v: p, simulation: true };
        }
      }
      if (!pick) continue;
      const doc = pick.v.document as unknown as EngineeringRule;
      if (!doc.applicability.equipmentTypes.includes(equipmentType)) continue;
      // The row status is the authority; the document's own status field is what the author wrote.
      const rule: EngineeringRule = { ...doc, status: pick.simulation ? doc.status : 'APPROVED' };
      out.push({ rule, ruleId: pick.r.id, ruleVersionId: pick.v.id, version: pick.v.version, scope: pick.r.companyId ? 'TENANT' : 'PLATFORM', simulation: pick.simulation });
    }
    return out.sort((a, b) => a.rule.ruleKey.localeCompare(b.rule.ruleKey));
  }

  /**
   * Every rule that could apply to an equipment type, for detection readiness: the tenant's
   * approved, effective version when there is one (approved = true), otherwise the newest tenant
   * or platform version (approved = false). Independent of ALLOW_DRAFT_SIMULATION.
   */
  async readinessRules(companyId: string, equipmentType: string, at: Date): Promise<{ rule: EngineeringRule; ruleKey: string; version: string; versionStatus: string; scope: 'TENANT' | 'PLATFORM'; approved: boolean }[]> {
    const rules = await this.prisma.engineeringRule.findMany({
      where: { OR: [{ companyId: null }, { companyId }] },
      include: { versions: { orderBy: { createdAt: 'desc' } } },
    });
    const byKey = new Map<string, typeof rules>();
    for (const r of rules) byKey.set(r.ruleKey, [...(byKey.get(r.ruleKey) ?? []), r]);
    const out = [];
    for (const [ruleKey, group] of byKey) {
      const tenant = group.find((r) => r.companyId === companyId);
      const platform = group.find((r) => r.companyId === null);
      const approved = tenant?.versions.find((v) => v.status === 'APPROVED' && v.effectiveFrom && v.effectiveFrom <= at && (!v.effectiveTo || v.effectiveTo > at));
      const pick = approved ? { r: tenant!, v: approved } : tenant?.versions[0] ? { r: tenant, v: tenant.versions[0] } : platform?.versions[0] ? { r: platform, v: platform.versions[0] } : null;
      if (!pick) continue;
      const doc = pick.v.document as unknown as EngineeringRule;
      if (!doc.applicability.equipmentTypes.includes(equipmentType)) continue;
      out.push({ rule: doc, ruleKey, version: pick.v.version, versionStatus: pick.v.status, scope: pick.r.companyId ? ('TENANT' as const) : ('PLATFORM' as const), approved: !!approved });
    }
    return out.sort((a, b) => a.ruleKey.localeCompare(b.ruleKey));
  }

  /** Tenant copy of the latest platform version, IN_REVIEW, authored by the caller. */
  async adopt(p: Principal, ruleKey: string) {
    const platform = await this.prisma.engineeringRule.findFirst({ where: { companyId: null, ruleKey }, include: { versions: { orderBy: { createdAt: 'desc' }, take: 1 } } });
    const src = platform?.versions[0];
    if (!platform || !src) throw new NotFoundException(`Platform rule ${ruleKey} not found`);
    return this.prisma.$transaction(async (tx) => {
      const tenant =
        (await tx.engineeringRule.findFirst({ where: { companyId: p.companyId, ruleKey } })) ??
        (await tx.engineeringRule.create({ data: { companyId: p.companyId, ruleKey, name: platform.name, ruleType: platform.ruleType } }));
      const exists = await tx.engineeringRuleVersion.findUnique({ where: { ruleId_version: { ruleId: tenant.id, version: src.version } } });
      if (exists) throw new ConflictException(`Version ${src.version} of ${ruleKey} already adopted (${exists.status})`);
      return tx.engineeringRuleVersion.create({
        data: { ruleId: tenant.id, version: src.version, status: 'IN_REVIEW', document: src.document as P.InputJsonValue, documentSha256: src.documentSha256, createdBy: p.id },
      });
    });
  }

  /**
   * A tenant version written by an HVAC engineer: a platform rule adjusted for this site (for
   * example its persistence or windows), or a rule of the tenant's own. The document must be a valid
   * engineering rule for the same key and type, with a new version number and status DRAFT; the
   * row is IN_REVIEW and runs only in simulation until a second engineer approves it. Limits and
   * settings stay references: a rule never carries a number that only an approved value may give.
   */
  async propose(p: Principal, ruleKey: string, document: unknown, changeNote: string) {
    if (!changeNote || changeNote.trim().length < 10) throw new BadRequestException('Say why (10 characters or more), with the engineering basis');
    const r = validate('engineeringRule', document);
    if (!r.valid) throw new UnprocessableEntityException({ message: 'Not a valid engineering rule', issues: r.errors.slice(0, 20) });
    const doc = document as EngineeringRule;
    if (doc.ruleKey !== ruleKey) throw new BadRequestException(`The document is for ${doc.ruleKey}, not ${ruleKey}`);
    if (doc.status !== 'DRAFT') throw new BadRequestException('Write the document as DRAFT: approval is recorded on the version, not in the document');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`engineering_rules:${p.companyId}:${ruleKey}`}))`;
      const platform = await tx.engineeringRule.findFirst({ where: { companyId: null, ruleKey } });
      const existing = await tx.engineeringRule.findFirst({ where: { companyId: p.companyId, ruleKey } });
      const known = existing ?? platform;
      if (known && known.ruleType !== doc.ruleType) throw new BadRequestException(`${ruleKey} is a ${known.ruleType} rule; a ${doc.ruleType} rule needs its own key`);
      const tenant = existing ?? (await tx.engineeringRule.create({ data: { companyId: p.companyId, ruleKey, name: doc.name, ruleType: doc.ruleType } }));
      if (await tx.engineeringRuleVersion.findUnique({ where: { ruleId_version: { ruleId: tenant.id, version: doc.version } } })) {
        throw new ConflictException(`Version ${doc.version} of ${ruleKey} already exists for this tenant`);
      }
      const open = await tx.engineeringRuleVersion.findFirst({ where: { ruleId: tenant.id, status: { in: ['IN_REVIEW', 'DRAFT'] } }, select: { version: true } });
      if (open) throw new ConflictException(`Version ${open.version} of ${ruleKey} is still in review: decide it first`);
      return tx.engineeringRuleVersion.create({
        data: { ruleId: tenant.id, version: doc.version, status: 'IN_REVIEW', document: doc as unknown as P.InputJsonValue, documentSha256: documentSha256(doc), createdBy: p.id, changeNote: changeNote.trim() },
      });
    });
  }

  async decide(p: Principal, versionId: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    return this.prisma.$transaction(async (tx) => {
      const v = await tx.engineeringRuleVersion.findFirst({ where: { id: versionId, rule: { companyId: p.companyId } }, include: { rule: true } });
      if (!v) throw new NotFoundException('Rule version not found (only tenant versions can be approved)');
      if (v.status !== 'IN_REVIEW') throw new ConflictException(`Rule version is ${v.status}`);
      if (!v.createdBy || v.createdBy === p.id) throw new ConflictException('A rule must be approved by a different engineer than the one who adopted or authored it');
      const now = new Date();
      const approval = await tx.approval.create({
        data: {
          companyId: p.companyId,
          subjectType: 'RULE_VERSION',
          subjectId: v.id,
          decision,
          decidedBy: p.id,
          decidedRole: 'HVAC_ENGINEER',
          comment: comment ?? null,
          sourceReferenceIds: refKeys(v.document as unknown as EngineeringRule),
          authoredBy: v.createdBy,
          subjectSha256: v.documentSha256,
        },
      });
      if (decision === 'APPROVED') {
        await tx.engineeringRuleVersion.updateMany({ where: { ruleId: v.ruleId, status: 'APPROVED' }, data: { status: 'SUPERSEDED', effectiveTo: now } });
        await tx.engineeringRuleVersion.update({ where: { id: v.id }, data: { status: 'APPROVED', approvalId: approval.id, effectiveFrom: now } });
      } else {
        await tx.engineeringRuleVersion.update({ where: { id: v.id }, data: { status: 'REJECTED' } });
      }
      return { approval, status: decision };
    });
  }
}
