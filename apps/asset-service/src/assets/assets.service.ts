import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { EquipmentTemplate, LimitLevel } from '@tscrm/assurance-contracts';
import { instantiateTemplate, TemplateInstantiationError, type EngineeringContext, type InstantiationResult } from '@tscrm/assurance-core';
import { Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import { AuditService } from '../audit.service';
import type { CreateAssetDto } from './assets.dto';

const LIMIT_COLUMNS: Record<LimitLevel, 'designValue' | 'expectedMin' | 'expectedMax' | 'warningLow' | 'warningHigh' | 'criticalLow' | 'criticalHigh'> = {
  design: 'designValue',
  expected_min: 'expectedMin',
  expected_max: 'expectedMax',
  warning_low: 'warningLow',
  warning_high: 'warningHigh',
  critical_low: 'criticalLow',
  critical_high: 'criticalHigh',
};

@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async findOwned(p: Principal, id: string) {
    const a = await this.prisma.asset.findFirst({
      where: { id, companyId: p.companyId },
      include: { equipmentType: true, templateVersion: { include: { template: true } }, components: true, facility: true, building: true },
    });
    if (!a) throw new NotFoundException('Asset not found');
    return a;
  }

  /** Template + stored configuration -> the same instantiation the asset was created with (exclusions recovered from its components). */
  instantiationOf(asset: Awaited<ReturnType<AssetsService['findOwned']>>): InstantiationResult {
    const doc = asset.templateVersion.document as unknown as EquipmentTemplate;
    const present = new Set(asset.components.map((c) => c.templateComponentKey));
    return instantiateTemplate(doc, asset.configuration as Record<string, string>, {
      excludeComponents: doc.components.map((c) => c.key).filter((k) => !present.has(k)),
    });
  }

  async create(p: Principal, dto: CreateAssetDto) {
    const facility = await this.prisma.facility.findFirst({ where: { id: dto.facilityId, companyId: p.companyId } });
    if (!facility) throw new BadRequestException('facilityId does not belong to your company');
    if (dto.buildingId) {
      const b = await this.prisma.building.findFirst({ where: { id: dto.buildingId, facilityId: facility.id } });
      if (!b) throw new BadRequestException('buildingId is not a building of this facility');
    }
    const template = await this.prisma.equipmentTemplate.findFirst({
      where: { templateKey: dto.templateKey, OR: [{ companyId: p.companyId }, { companyId: null }] },
      orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
      include: { equipmentType: true, versions: { where: { version: dto.templateVersion } } },
    });
    const version = template?.versions[0];
    if (!template || !version) throw new BadRequestException(`Template ${dto.templateKey} v${dto.templateVersion} not found`);
    if (version.status === 'RETIRED' || version.status === 'REJECTED') throw new BadRequestException(`Template version is ${version.status}`);

    let inst: InstantiationResult;
    try {
      inst = instantiateTemplate(version.document as unknown as EquipmentTemplate, dto.configuration ?? {}, {
        excludeComponents: dto.excludeComponents,
        componentLabels: dto.componentLabels,
      });
    } catch (e) {
      if (e instanceof TemplateInstantiationError) throw new BadRequestException({ message: 'Template instantiation failed', problems: e.problems });
      throw e;
    }

    return this.prisma.$transaction(async (tx) => {
      const asset = await tx.asset.create({
        data: {
          companyId: p.companyId,
          fsmEquipmentId: dto.fsmEquipmentId,
          facilityId: facility.id,
          buildingId: dto.buildingId ?? null,
          equipmentTypeId: template.equipmentTypeId,
          templateVersionId: version.id,
          assetTag: dto.assetTag,
          name: dto.name,
          configuration: inst.configuration,
          criticality: dto.criticality ?? null,
          commissionedAt: dto.commissionedAt ? new Date(dto.commissionedAt) : null,
          createdBy: p.id,
        },
      });
      const componentIds = new Map<string, string>();
      for (const c of inst.components) {
        const row = await tx.assetComponent.create({
          data: {
            companyId: p.companyId,
            assetId: asset.id,
            templateComponentKey: c.key,
            componentType: c.componentType,
            label: c.label,
            parentComponentId: c.parentKey ? (componentIds.get(c.parentKey) ?? null) : null,
          },
        });
        componentIds.set(c.key, row.id);
      }
      await tx.parameter.createMany({
        data: inst.parameters.map((prm) => ({
          companyId: p.companyId,
          assetId: asset.id,
          componentId: prm.componentKey ? (componentIds.get(prm.componentKey) ?? null) : null,
          parameterKey: prm.key,
          quantity: prm.quantity,
          unit: prm.unit,
          derivation: prm.derivation ? (prm.derivation as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
          limitsPolicy: prm.limitsPolicy,
        })),
      });
      await this.audit.record(tx, p, {
        entityType: 'asset',
        entityId: asset.id,
        action: 'CREATE_FROM_TEMPLATE',
        after: { assetTag: asset.assetTag, template: `${dto.templateKey}@${dto.templateVersion}`, configuration: inst.configuration, components: inst.components.length, parameters: inst.parameters.length },
      });
      return { asset, instantiation: { components: inst.components.length, parameters: inst.parameters.length, settings: inst.settings.length, mandatorySensorSlots: inst.mandatorySlotKeys } };
    });
  }

  /** Asset with what still blocks monitoring: unconfigured limits, settings and OEM values. */
  async detail(p: Principal, id: string) {
    const asset = await this.findOwned(p, id);
    const inst = this.instantiationOf(asset);
    const [parameters, settings, specs] = await Promise.all([
      this.prisma.parameter.findMany({ where: { assetId: id }, include: { limitSets: { orderBy: { version: 'desc' } } }, orderBy: { parameterKey: 'asc' } }),
      this.prisma.assetSetting.findMany({ where: { assetId: id }, orderBy: { version: 'desc' } }),
      this.prisma.assetSpecification.findMany({ where: { assetId: id }, orderBy: { version: 'desc' } }),
    ]);
    const latest = <T extends { status: string }>(rows: T[]) => ({
      approved: rows.find((r) => r.status === 'APPROVED') ?? null,
      inReview: rows.find((r) => r.status === 'IN_REVIEW') ?? null,
    });
    const doc = asset.templateVersion.document as unknown as EquipmentTemplate;
    return {
      id: asset.id,
      assetTag: asset.assetTag,
      name: asset.name,
      status: asset.status,
      criticality: asset.criticality,
      monitoringEnabled: asset.monitoringEnabled,
      fsmEquipmentId: asset.fsmEquipmentId,
      equipmentType: asset.equipmentType.key,
      facility: { id: asset.facility.id, code: asset.facility.code, name: asset.facility.name },
      building: asset.building ? { id: asset.building.id, code: asset.building.code, name: asset.building.name } : null,
      template: { key: asset.templateVersion.template.templateKey, version: asset.templateVersion.version, status: asset.templateVersion.status, illustrative: doc.illustrative },
      configuration: asset.configuration,
      components: asset.components.map((c) => ({ id: c.id, key: c.templateComponentKey, type: c.componentType, label: c.label, parentId: c.parentComponentId })),
      parameters: parameters.map((prm) => {
        const l = latest(prm.limitSets);
        return {
          id: prm.id,
          key: prm.parameterKey,
          quantity: prm.quantity,
          unit: prm.unit,
          limitsPolicy: prm.limitsPolicy,
          limitStatus: prm.limitsPolicy === 'NONE' ? 'NOT_REQUIRED' : l.approved ? 'APPROVED' : l.inReview ? 'IN_REVIEW' : 'UNCONFIGURED',
          approvedLimitSet: l.approved,
          pendingLimitSet: l.inReview,
        };
      }),
      settings: inst.settings.map((s) => {
        const l = latest(settings.filter((r) => r.settingKey === s.key));
        return { key: s.key, label: s.label, unit: s.unit, purpose: s.purpose, status: l.approved ? 'APPROVED' : l.inReview ? 'IN_REVIEW' : 'UNCONFIGURED', approved: l.approved, pending: l.inReview };
      }),
      specifications: inst.specificationFields.map((f) => {
        const row = specs.find((s) => s.fieldKey === f.key) ?? null;
        return { key: f.key, label: f.label, group: f.group, dataType: f.dataType, unit: f.unit ?? null, value: row ? (row.valueNumber ?? row.valueText ?? row.valueBool) : null, verified: row?.verified ?? false, specificationId: row?.id ?? null };
      }),
      sensorSlots: inst.sensorSlots.map((s) => ({ key: s.key, parameterKey: s.parameterKey, classification: s.classification, measurementPoint: s.measurementPoint })),
    };
  }

  /** The approved engineering configuration consumed by assurance-core (internal API). */
  async engineeringContext(companyId: string, id: string): Promise<EngineeringContext & { monitoringEnabled: boolean; commissionedAt: string | null; status: string }> {
    const asset = await this.prisma.asset.findFirst({ where: { id, companyId }, include: { equipmentType: true } });
    if (!asset) throw new NotFoundException('Asset not found');
    const [limitSets, settings, specs] = await Promise.all([
      this.prisma.parameterLimitSet.findMany({ where: { parameter: { assetId: id }, status: { in: ['APPROVED', 'IN_REVIEW', 'DRAFT'] } }, include: { parameter: true } }),
      this.prisma.assetSetting.findMany({ where: { assetId: id, status: { in: ['APPROVED', 'IN_REVIEW', 'DRAFT'] } } }),
      this.prisma.assetSpecification.findMany({ where: { assetId: id }, orderBy: { version: 'desc' }, include: { sourceReference: true } }),
    ]);
    const refIds = [...new Set([...limitSets.flatMap((l) => l.sourceReferenceIds), ...settings.flatMap((s) => s.sourceReferenceIds)])];
    const refs = new Map((await this.prisma.engineeringReference.findMany({ where: { id: { in: refIds } } })).map((r) => [r.id, r.referenceKey]));
    const keys = (ids: string[]) => ids.map((i) => refs.get(i) ?? i);
    const latestSpec = new Map<string, (typeof specs)[number]>();
    for (const s of specs) if (!latestSpec.has(s.fieldKey)) latestSpec.set(s.fieldKey, s);

    return {
      assetId: asset.id,
      equipmentType: asset.equipmentType.key,
      configuration: asset.configuration as Record<string, string>,
      criticality: asset.criticality,
      monitoringEnabled: asset.monitoringEnabled,
      commissionedAt: asset.commissionedAt?.toISOString() ?? null,
      status: asset.status,
      limitSets: limitSets.map((l) => ({
        limitSetId: l.id,
        parameterKey: l.parameter.parameterKey,
        version: l.version,
        status: l.status,
        unit: l.unit,
        operatingMode: l.operatingMode,
        validFrom: l.validFrom?.toISOString() ?? null,
        validTo: l.validTo?.toISOString() ?? null,
        values: Object.fromEntries(Object.entries(LIMIT_COLUMNS).map(([level, col]) => [level, l[col]])) as Partial<Record<LimitLevel, number | null>>,
        sourceReferenceKeys: keys(l.sourceReferenceIds),
      })),
      settings: settings.map((s) => ({ settingId: s.id, key: s.settingKey, version: s.version, status: s.status, value: s.valueNumber, unit: s.unit, sourceReferenceKeys: keys(s.sourceReferenceIds) })),
      specifications: [...latestSpec.values()].map((s) => ({
        key: s.fieldKey,
        value: s.valueNumber ?? s.valueText ?? s.valueBool ?? null,
        unit: s.unit,
        verified: s.verified,
        sourceReferenceKey: s.sourceReference?.referenceKey ?? null,
      })),
      contextAttributes: {},
    };
  }

  async setMonitoring(p: Principal, id: string, enabled: boolean) {
    await this.findOwned(p, id);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.asset.findUniqueOrThrow({ where: { id } });
      const after = await tx.asset.update({ where: { id }, data: { monitoringEnabled: enabled } });
      await this.audit.record(tx, p, { entityType: 'asset', entityId: id, action: enabled ? 'MONITORING_ENABLED' : 'MONITORING_DISABLED', before: { monitoringEnabled: before.monitoringEnabled }, after: { monitoringEnabled: enabled } });
      return after;
    });
  }
}

export { LIMIT_COLUMNS };
