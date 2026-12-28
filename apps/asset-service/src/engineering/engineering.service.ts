import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { configurationMatches } from '@tscrm/assurance-core';
import { PrismaService, type Principal } from '@tscrm/service-kit';
import { AssetsService, LIMIT_COLUMNS } from '../assets/assets.service';
import { AuditService } from '../audit.service';
import { LIMIT_LEVELS, type CreateReferenceDto, type DecideApprovalDto, type ProposeLimitSetDto, type ProposeSettingDto, type RecordSpecificationDto } from './engineering.dto';

/**
 * Engineering values: the only place limits, settings and OEM values enter the system.
 * Rules (enforced here AND by database constraints):
 *  - values are proposed by an HVAC engineer with a rationale and at least one source reference;
 *  - a proposal becomes effective only when a DIFFERENT HVAC engineer approves it (four eyes);
 *  - approved rows are immutable; a change is a new version that supersedes the old one;
 *  - nothing is ever defaulted, and AI never proposes or approves (no code path exists).
 */
@Injectable()
export class EngineeringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly audit: AuditService,
  ) {}

  async createReference(p: Principal, dto: CreateReferenceDto) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.engineeringReference.create({ data: { ...dto, companyId: p.companyId, createdBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'engineering_reference', entityId: r.id, action: 'CREATE', after: r });
      return r;
    });
  }

  listReferences(p: Principal) {
    return this.prisma.engineeringReference.findMany({ where: { OR: [{ companyId: p.companyId }, { companyId: null }] }, orderBy: { referenceKey: 'asc' } });
  }

  private async checkReferences(p: Principal, ids: string[]): Promise<void> {
    const found = await this.prisma.engineeringReference.count({ where: { id: { in: ids }, OR: [{ companyId: p.companyId }, { companyId: null }] } });
    if (found !== new Set(ids).size) throw new BadRequestException('sourceReferenceIds contains an unknown reference');
  }

  async proposeLimitSet(p: Principal, assetId: string, dto: ProposeLimitSetDto) {
    const asset = await this.assets.findOwned(p, assetId);
    const parameter = await this.prisma.parameter.findUnique({ where: { assetId_parameterKey: { assetId, parameterKey: dto.parameterKey } } });
    if (!parameter) throw new NotFoundException(`Asset has no parameter ${dto.parameterKey}`);
    if (parameter.limitsPolicy !== 'REQUIRES_APPROVAL') throw new BadRequestException(`${dto.parameterKey} takes no limits`);
    if (dto.unit !== parameter.unit) throw new BadRequestException(`Unit must be ${parameter.unit} (canonical unit of ${dto.parameterKey})`);
    const levels = Object.keys(dto.values);
    const unknown = levels.filter((l) => !(LIMIT_LEVELS as readonly string[]).includes(l));
    if (unknown.length) throw new BadRequestException(`Unknown limit level(s): ${unknown.join(', ')}`);
    if (!levels.length) throw new BadRequestException('At least one limit level is required');
    for (const [k, v] of Object.entries(dto.values)) if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(`${k} must be a finite number`);
    if (dto.operatingMode) {
      const doc = asset.templateVersion.document as { operatingModes?: { key: string }[] };
      if (!doc.operatingModes?.some((m) => m.key === dto.operatingMode)) throw new BadRequestException(`Unknown operating mode ${dto.operatingMode}`);
    }
    await this.checkReferences(p, dto.sourceReferenceIds);

    return this.prisma.$transaction(async (tx) => {
      const last = await tx.parameterLimitSet.findFirst({ where: { parameterId: parameter.id, operatingMode: dto.operatingMode ?? null }, orderBy: { version: 'desc' } });
      const columns = Object.fromEntries(Object.entries(dto.values).map(([level, v]) => [LIMIT_COLUMNS[level as keyof typeof LIMIT_COLUMNS], v]));
      const row = await tx.parameterLimitSet.create({
        data: {
          companyId: p.companyId,
          parameterId: parameter.id,
          operatingMode: dto.operatingMode ?? null,
          version: (last?.version ?? 0) + 1,
          status: 'IN_REVIEW',
          unit: dto.unit,
          ...columns,
          validFrom: dto.validFrom ? new Date(dto.validFrom) : null,
          validTo: dto.validTo ? new Date(dto.validTo) : null,
          rationale: dto.rationale,
          sourceReferenceIds: dto.sourceReferenceIds,
          createdBy: p.id,
        },
      });
      await this.audit.record(tx, p, { entityType: 'parameter_limit_set', entityId: row.id, action: 'PROPOSE', after: row });
      return row;
    });
  }

  async proposeSetting(p: Principal, assetId: string, dto: ProposeSettingDto) {
    const asset = await this.assets.findOwned(p, assetId);
    const def = this.assets.instantiationOf(asset).settings.find((s) => s.key === dto.settingKey);
    if (!def) throw new BadRequestException(`Setting ${dto.settingKey} does not apply to this asset`);
    if (dto.unit !== def.unit) throw new BadRequestException(`Unit must be ${def.unit}`);
    if (!Number.isFinite(dto.value)) throw new BadRequestException('value must be a finite number');
    await this.checkReferences(p, dto.sourceReferenceIds);
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.assetSetting.findFirst({ where: { assetId, settingKey: dto.settingKey }, orderBy: { version: 'desc' } });
      const row = await tx.assetSetting.create({
        data: {
          companyId: p.companyId,
          assetId,
          settingKey: dto.settingKey,
          version: (last?.version ?? 0) + 1,
          status: 'IN_REVIEW',
          valueNumber: dto.value,
          unit: dto.unit,
          rationale: dto.rationale,
          sourceReferenceIds: dto.sourceReferenceIds,
          createdBy: p.id,
        },
      });
      await this.audit.record(tx, p, { entityType: 'asset_setting', entityId: row.id, action: 'PROPOSE', after: row });
      return row;
    });
  }

  async recordSpecification(p: Principal, assetId: string, dto: RecordSpecificationDto) {
    const asset = await this.assets.findOwned(p, assetId);
    const field = this.assets.instantiationOf(asset).specificationFields.find((f) => f.key === dto.fieldKey);
    if (!field) throw new BadRequestException(`Specification field ${dto.fieldKey} does not apply to this asset`);
    const v = dto.value;
    const typed =
      field.dataType === 'number' ? (typeof v === 'number' && Number.isFinite(v) ? { valueNumber: v } : null)
      : field.dataType === 'boolean' ? (typeof v === 'boolean' ? { valueBool: v } : null)
      : field.dataType === 'enum' ? (typeof v === 'string' && (field.enumValues ?? []).includes(v) ? { valueText: v } : null)
      : typeof v === 'string' && v.length > 0 ? { valueText: v } : null;
    if (!typed) throw new BadRequestException(`${dto.fieldKey} expects a ${field.dataType}${field.enumValues ? ` (${field.enumValues.join(', ')})` : ''}`);
    if (field.unit && dto.unit !== field.unit) throw new BadRequestException(`Unit must be ${field.unit}`);
    if (dto.sourceReferenceId) await this.checkReferences(p, [dto.sourceReferenceId]);
    if (!configurationMatches(asset.configuration as Record<string, string>, field.condition)) throw new BadRequestException('Field does not apply to this configuration');
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.assetSpecification.findFirst({ where: { assetId, fieldKey: dto.fieldKey }, orderBy: { version: 'desc' } });
      const row = await tx.assetSpecification.create({
        data: {
          companyId: p.companyId,
          assetId,
          fieldKey: dto.fieldKey,
          version: (last?.version ?? 0) + 1,
          status: 'IN_REVIEW',
          ...typed,
          unit: field.unit ?? null,
          sourceReferenceId: dto.sourceReferenceId ?? null,
          createdBy: p.id,
        },
      });
      await this.audit.record(tx, p, { entityType: 'asset_specification', entityId: row.id, action: 'RECORD', after: row });
      return row;
    });
  }

  /** Everything waiting for a second engineer in this tenant. */
  async pending(p: Principal) {
    const [limitSets, settings, specifications] = await Promise.all([
      this.prisma.parameterLimitSet.findMany({ where: { companyId: p.companyId, status: 'IN_REVIEW' }, include: { parameter: { select: { parameterKey: true, assetId: true } } }, orderBy: { createdAt: 'asc' } }),
      this.prisma.assetSetting.findMany({ where: { companyId: p.companyId, status: 'IN_REVIEW' }, orderBy: { createdAt: 'asc' } }),
      this.prisma.assetSpecification.findMany({ where: { companyId: p.companyId, status: 'IN_REVIEW' }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { limitSets, settings, specifications };
  }

  async decide(p: Principal, dto: DecideApprovalDto) {
    return this.prisma.$transaction(async (tx) => {
      const subject =
        dto.subjectType === 'LIMIT_SET' ? await tx.parameterLimitSet.findFirst({ where: { id: dto.subjectId, companyId: p.companyId } })
        : dto.subjectType === 'SETTING' ? await tx.assetSetting.findFirst({ where: { id: dto.subjectId, companyId: p.companyId } })
        : await tx.assetSpecification.findFirst({ where: { id: dto.subjectId, companyId: p.companyId } });
      if (!subject) throw new NotFoundException(`${dto.subjectType} ${dto.subjectId} not found`);
      if (subject.status !== 'IN_REVIEW') throw new ConflictException(`${dto.subjectType} is ${subject.status}, not IN_REVIEW`);
      const authoredBy = subject.createdBy;
      if (!authoredBy) throw new ConflictException('Subject has no recorded author');
      if (authoredBy === p.id) throw new ConflictException('An engineering value must be approved by a different engineer than the one who proposed it');

      let sourceReferenceIds: string[] = [];
      if ('sourceReferenceIds' in subject) sourceReferenceIds = subject.sourceReferenceIds;
      else if ('sourceReferenceId' in subject && subject.sourceReferenceId) sourceReferenceIds = [subject.sourceReferenceId];
      if (dto.decision === 'APPROVED' && sourceReferenceIds.length === 0) throw new ConflictException('Cannot approve a value without a source reference');

      const approval = await tx.approval.create({
        data: {
          companyId: p.companyId,
          subjectType: dto.subjectType === 'SPECIFICATION' ? 'SPECIFICATION' : dto.subjectType,
          subjectId: subject.id,
          decision: dto.decision,
          decidedBy: p.id,
          decidedRole: 'HVAC_ENGINEER',
          comment: dto.comment ?? null,
          sourceReferenceIds,
          authoredBy,
        },
      });
      const status = dto.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
      const now = new Date();

      if (dto.subjectType === 'LIMIT_SET') {
        const s = subject as Awaited<ReturnType<typeof tx.parameterLimitSet.findFirst>> & object;
        if (status === 'APPROVED') {
          await tx.parameterLimitSet.updateMany({ where: { parameterId: s.parameterId, operatingMode: s.operatingMode, status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
        }
        await tx.parameterLimitSet.update({ where: { id: s.id }, data: { status, approvalId: status === 'APPROVED' ? approval.id : null } });
      } else if (dto.subjectType === 'SETTING') {
        const s = subject as Awaited<ReturnType<typeof tx.assetSetting.findFirst>> & object;
        if (status === 'APPROVED') {
          await tx.assetSetting.updateMany({ where: { assetId: s.assetId, settingKey: s.settingKey, status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
        }
        await tx.assetSetting.update({ where: { id: s.id }, data: { status, approvalId: status === 'APPROVED' ? approval.id : null } });
      } else {
        const s = subject as Awaited<ReturnType<typeof tx.assetSpecification.findFirst>> & object;
        if (status === 'APPROVED') {
          await tx.assetSpecification.updateMany({ where: { assetId: s.assetId, fieldKey: s.fieldKey, status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
        }
        await tx.assetSpecification.update({
          where: { id: s.id },
          data: status === 'APPROVED' ? { status, verified: true, verifiedBy: p.id, verifiedAt: now } : { status },
        });
      }
      await this.audit.record(tx, p, { entityType: dto.subjectType.toLowerCase(), entityId: subject.id, action: dto.decision, after: { approvalId: approval.id, status }, reason: dto.comment });
      return { approval, status };
    });
  }
}
