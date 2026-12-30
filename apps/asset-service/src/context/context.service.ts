import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { ContextPriorityPolicyDocument, Severity } from '@tscrm/assurance-contracts';

const SEVERITIES: Severity[] = ['INFO', 'WARNING', 'CRITICAL'];
import {
  affectedAreas, areaCompliance, checkContextPriorityPolicy, checkEnvironmentalRequirement, contextPriority, downstreamAssets, occupancyAt,
  operationalImpact, requirementInForce, wouldCreateCycle,
  type AreaComplianceCheck, type AreaNode, type ContextGraph, type EnvironmentalRequirementView, type Occupancy, type ScheduleInput,
} from '@tscrm/assurance-core';
import { Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import { AuditService } from '../audit.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

const ROLES = ['PRIMARY', 'BACKUP', 'SHARED', 'SUPPLEMENTARY'];
const SCHEDULE_KINDS = ['OPERATING', 'SHIFT', 'SEASONAL', 'MAINTENANCE_WINDOW'];
const EXCEPTION_KINDS = ['HOLIDAY', 'SHUTDOWN', 'SPECIAL_EVENT', 'EXTENDED_HOURS', 'OTHER'];
const OCCUPANCY = ['OCCUPIED', 'UNOCCUPIED', 'SETBACK', 'HOLIDAY'];
const CRIT = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface FacilityProfileInput { industry?: string | null; description?: string | null; operatingModel?: string | null; criticality?: string | null; facilityType?: string | null; profile?: Record<string, unknown> | null; reason?: string }
export interface AreaInput {
  code?: string; name?: string; areaType?: string; parentAreaId?: string | null; floor?: string | null; operationalPurpose?: string | null; description?: string | null;
  activities?: string[]; products?: string[]; materials?: string[]; occupancyType?: string | null; typicalOccupancy?: number | null; maxOccupancy?: number | null;
  responsibleDepartment?: string | null; responsiblePersons?: string[]; complianceCritical?: boolean; status?: string; contextProfileId?: string | null;
  contextAttributes?: Record<string, unknown> | null; reason?: string;
}
export interface RequirementInput {
  parameterKey: string; unit: string; minValue?: number | null; maxValue?: number | null; targetValue?: number | null; tolerance?: number | null;
  occupancyState?: string | null; rationale?: string | null; sourceReferenceIds: string[]; effectiveFrom?: string | null; effectiveTo?: string | null;
  monitoredAssetId?: string | null; monitoredParameterKey?: string | null;
}
export interface LinkInput { areaId: string; serviceType: string; role?: string | null; coverage?: string | null; effectiveFrom?: string | null; effectiveTo?: string | null; responsibleEngineer?: string | null; notes?: string | null }
export interface DependencyInput { downstreamAssetId: string; dependencyType: string; description?: string | null; effectiveFrom?: string | null; effectiveTo?: string | null }
export interface ScheduleRuleInput { daysOfWeek: number[]; startTime: string; endTime: string; occupancyState: string }
export interface ScheduleExceptionInput { date: string; endDate?: string | null; kind?: string | null; startTime?: string | null; endTime?: string | null; occupancyState: string; reason?: string | null }
export interface ScheduleInputDto {
  facilityId?: string; buildingId?: string; areaId?: string; assetId?: string; name: string; timezone?: string; scheduleKind?: string;
  effectiveFrom?: string | null; effectiveTo?: string | null; rules: ScheduleRuleInput[]; exceptions?: ScheduleExceptionInput[];
}
export interface AreaMeasurementInput { parameterKey: string; value: number; unit: string; quality?: string; source?: string; measuredAt: string; assuranceRecordId?: string | null; instrumentRef?: string | null; note?: string | null; clientMutationId: string }

const validTz = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
const date = (s: string | null | undefined, field: string): Date | null => {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`${field} is not a date`);
  return d;
};
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const day = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;
const live = (r: { status: string; effectiveFrom: Date | null; effectiveTo: Date | null }, at: Date) =>
  r.status === 'ACTIVE' && (!r.effectiveFrom || r.effectiveFrom <= at) && (!r.effectiveTo || r.effectiveTo > at);

type ScheduleRow = Prisma.OperatingScheduleGetPayload<{ include: { rules: true; exceptions: true } }>;
type RequirementRow = Prisma.EnvironmentalRequirementGetPayload<object>;

export const toSchedule = (s: ScheduleRow, fallbackTz: string): ScheduleInput => ({
  timezone: s.timezone || fallbackTz,
  effectiveFrom: day(s.effectiveFrom), effectiveTo: day(s.effectiveTo),
  rules: s.rules.map((r) => ({ daysOfWeek: r.daysOfWeek, startTime: r.startTime, endTime: r.endTime, occupancyState: r.occupancyState as Occupancy })),
  exceptions: s.exceptions.map((e) => ({ date: day(e.date)!, endDate: day(e.endDate), startTime: e.startTime, endTime: e.endTime, occupancyState: e.occupancyState as Occupancy })),
});

const reqView = (r: RequirementRow): EnvironmentalRequirementView => ({
  id: r.id, areaId: r.areaId, parameterKey: r.parameterKey, unit: r.unit, minValue: r.minValue, maxValue: r.maxValue, targetValue: r.targetValue,
  tolerance: r.tolerance, occupancyState: (r.occupancyState ?? null) as Occupancy | null, version: r.version, status: r.status,
  effectiveFrom: iso(r.effectiveFrom), effectiveTo: iso(r.effectiveTo),
});

/** One graph of a tenant: what the context engine (assurance-core) reasons over. */
interface LoadedGraph extends ContextGraph {
  scheduleSource: Map<string, string>;
  timezone: Map<string, string>;
}

/**
 * Context awareness (Phase 5, Engine B, brief §15-§16): facility and area profiles, environmental
 * requirements (four eyes), which equipment serves which area, dependencies, operating schedules,
 * area readings, and the context evaluation of an asset. Everything here is stated by people;
 * the engine (assurance-core) only combines it. Nothing is inferred or invented.
 */
@Injectable()
export class ContextService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  // ------------------------------------------------------------------ loading

  /** Schedules that apply to an area: its own, else the nearest parent's, building's, facility's. */
  private resolveSchedules(
    area: { id: string; parentAreaId: string | null; buildingId: string; building: { facilityId: string; facility: { timezone: string } } },
    byOwner: Map<string, ScheduleRow[]>, parents: Map<string, { id: string; parentAreaId: string | null }>,
  ): { schedules: ScheduleInput[]; source: string } {
    const tz = area.building.facility.timezone;
    const seen = new Set<string>();
    let cur: { id: string; parentAreaId: string | null } | undefined = area;
    let depth = 0;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const own = byOwner.get(`area:${cur.id}`);
      if (own?.length) return { schedules: own.map((s) => toSchedule(s, tz)), source: depth === 0 ? 'AREA' : 'PARENT_AREA' };
      cur = cur.parentAreaId ? parents.get(cur.parentAreaId) : undefined;
      depth++;
    }
    const b = byOwner.get(`building:${area.buildingId}`);
    if (b?.length) return { schedules: b.map((s) => toSchedule(s, tz)), source: 'BUILDING' };
    const f = byOwner.get(`facility:${area.building.facilityId}`);
    if (f?.length) return { schedules: f.map((s) => toSchedule(s, tz)), source: 'FACILITY' };
    return { schedules: [], source: 'NONE' };
  }

  async graph(db: Db, companyId: string): Promise<LoadedGraph> {
    const [assets, areas, services, deps, schedules] = await Promise.all([
      db.asset.findMany({ where: { companyId }, select: { id: true, assetTag: true, status: true, criticality: true, equipmentType: { select: { key: true } } } }),
      db.operationalArea.findMany({ where: { companyId }, include: { building: { select: { facilityId: true, facility: { select: { timezone: true } } } } } }),
      db.assetAreaService.findMany({ where: { companyId } }),
      db.assetDependency.findMany({ where: { companyId } }),
      db.operatingSchedule.findMany({ where: { companyId, status: 'ACTIVE' }, include: { rules: true, exceptions: true } }),
    ]);
    const byOwner = new Map<string, ScheduleRow[]>();
    for (const s of schedules) {
      const key = s.areaId ? `area:${s.areaId}` : s.buildingId ? `building:${s.buildingId}` : s.facilityId ? `facility:${s.facilityId}` : s.assetId ? `asset:${s.assetId}` : null;
      if (key) byOwner.set(key, [...(byOwner.get(key) ?? []), s]);
    }
    const parents = new Map(areas.map((a) => [a.id, { id: a.id, parentAreaId: a.parentAreaId }]));
    const scheduleSource = new Map<string, string>();
    const timezone = new Map<string, string>();
    const areaNodes: AreaNode[] = areas.map((a) => {
      const r = this.resolveSchedules(a, byOwner, parents);
      scheduleSource.set(a.id, r.source);
      timezone.set(a.id, a.building.facility.timezone);
      return { areaId: a.id, code: a.code, name: a.name, areaType: a.areaType, criticality: a.criticality, complianceCritical: a.complianceCritical, status: a.status, schedules: r.schedules };
    });
    return {
      assets: assets.map((a) => ({ assetId: a.id, assetTag: a.assetTag, equipmentType: a.equipmentType.key, status: a.status, criticality: a.criticality })),
      // An area out of use is not affected by anything.
      areas: areaNodes.filter((a) => a.status === 'ACTIVE'),
      services: services.map((s) => ({ assetId: s.assetId, areaId: s.areaId, serviceType: s.serviceType, role: s.role, coverage: s.coverage, status: s.status, effectiveFrom: iso(s.effectiveFrom), effectiveTo: iso(s.effectiveTo) })),
      dependencies: deps.map((d) => ({ upstreamAssetId: d.upstreamAssetId, downstreamAssetId: d.downstreamAssetId, dependencyType: d.dependencyType, status: d.status, effectiveFrom: iso(d.effectiveFrom), effectiveTo: iso(d.effectiveTo) })),
      scheduleSource,
      timezone,
    };
  }

  private async ownedAsset(db: Db, p: Principal, id: string) {
    const a = await db.asset.findFirst({ where: { id, companyId: p.companyId }, select: { id: true, assetTag: true, name: true, facilityId: true, buildingId: true, status: true, criticality: true, equipmentType: { select: { key: true, name: true } } } });
    if (!a) throw new NotFoundException('Asset not found');
    return a;
  }

  private async ownedArea(db: Db, p: Principal, id: string) {
    const a = await db.operationalArea.findFirst({ where: { id, companyId: p.companyId }, include: { building: { select: { id: true, code: true, name: true, facilityId: true, facility: { select: { id: true, code: true, name: true, timezone: true } } } } } });
    if (!a) throw new NotFoundException('Area not found');
    return a;
  }

  // ------------------------------------------------------------------ templates and facility profile

  /** Area profile templates (platform and tenant): a starting point, never a requirement. */
  profiles(p: Principal) {
    return this.prisma.contextProfile.findMany({ where: { OR: [{ companyId: null }, { companyId: p.companyId }] }, orderBy: [{ profileType: 'asc' }, { name: 'asc' }] });
  }

  async facilityContext(p: Principal, facilityId: string) {
    const f = await this.prisma.facility.findFirst({
      where: { id: facilityId, companyId: p.companyId },
      include: { buildings: { orderBy: { code: 'asc' }, include: { areas: { orderBy: { code: 'asc' }, include: { _count: { select: { servedBy: true, environmental: true } } } } } } },
    });
    if (!f) throw new NotFoundException('Facility not found');
    const g = await this.graph(this.prisma, p.companyId);
    const now = new Date().toISOString();
    const schedules = await this.prisma.operatingSchedule.findMany({ where: { companyId: p.companyId, OR: [{ facilityId }, { buildingId: { in: f.buildings.map((b) => b.id) } }] }, include: { rules: true, exceptions: true }, orderBy: { name: 'asc' } });
    const areaIds = f.buildings.flatMap((b) => b.areas.map((a) => a.id));
    const compliance = await this.areasCompliance(this.prisma, p.companyId, areaIds, new Date());
    return {
      facility: { ...f, buildings: undefined },
      buildings: f.buildings.map((b) => ({
        id: b.id, code: b.code, name: b.name, buildingType: b.buildingType,
        areas: b.areas.map((a) => {
          const node = g.areas.find((x) => x.areaId === a.id);
          return {
            id: a.id, code: a.code, name: a.name, areaType: a.areaType, criticality: a.criticality, complianceCritical: a.complianceCritical, status: a.status, parentAreaId: a.parentAreaId,
            servedBy: a._count.servedBy, requirements: a._count.environmental,
            occupancyNow: node ? occupancyAt(node.schedules, now) : null, scheduleSource: g.scheduleSource.get(a.id) ?? 'NONE',
            compliance: compliance.get(a.id) ?? [],
          };
        }),
      })),
      schedules: schedules.map((s) => ({ ...s, owner: s.facilityId ? 'FACILITY' : 'BUILDING' })),
    };
  }

  async updateFacilityProfile(p: Principal, facilityId: string, dto: FacilityProfileInput) {
    if (dto.criticality && !CRIT.includes(dto.criticality)) throw new BadRequestException(`criticality must be one of ${CRIT.join(', ')}`);
    const before = await this.prisma.facility.findFirst({ where: { id: facilityId, companyId: p.companyId } });
    if (!before) throw new NotFoundException('Facility not found');
    const data: Prisma.FacilityUpdateInput = {};
    if (dto.industry !== undefined) data.industry = dto.industry;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.operatingModel !== undefined) data.operatingModel = dto.operatingModel;
    if (dto.facilityType !== undefined) data.facilityType = dto.facilityType;
    if (dto.criticality !== undefined) data.criticality = dto.criticality as Prisma.FacilityUpdateInput['criticality'];
    if (dto.profile !== undefined) data.profile = dto.profile === null ? Prisma.JsonNull : (dto.profile as Prisma.InputJsonValue);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.facility.update({ where: { id: facilityId }, data });
      await this.audit.record(tx, p, { entityType: 'facility', entityId: facilityId, action: 'PROFILE_UPDATED', before, after, reason: dto.reason });
      return after;
    });
  }

  // ------------------------------------------------------------------ areas

  listAreas(p: Principal, q: { facilityId?: string; buildingId?: string }) {
    return this.prisma.operationalArea.findMany({
      where: { companyId: p.companyId, ...(q.buildingId ? { buildingId: q.buildingId } : {}), ...(q.facilityId ? { building: { facilityId: q.facilityId } } : {}) },
      include: { building: { select: { code: true, name: true, facilityId: true } }, _count: { select: { servedBy: true, environmental: true } } },
      orderBy: [{ buildingId: 'asc' }, { code: 'asc' }],
    });
  }

  private checkArea(dto: AreaInput) {
    if (dto.status && !['ACTIVE', 'INACTIVE', 'DECOMMISSIONED'].includes(dto.status)) throw new BadRequestException('status must be ACTIVE, INACTIVE or DECOMMISSIONED');
    if (dto.typicalOccupancy != null && dto.maxOccupancy != null && dto.typicalOccupancy > dto.maxOccupancy) throw new BadRequestException('typical occupancy is above the maximum');
  }

  private areaData(dto: AreaInput) {
    const keys = ['name', 'areaType', 'floor', 'operationalPurpose', 'description', 'activities', 'products', 'materials', 'occupancyType', 'typicalOccupancy', 'maxOccupancy', 'responsibleDepartment', 'responsiblePersons', 'complianceCritical', 'status'] as const;
    const data: Record<string, unknown> = {};
    for (const k of keys) if (dto[k] !== undefined) data[k] = dto[k];
    if (dto.contextAttributes !== undefined) data.contextAttributes = dto.contextAttributes === null ? Prisma.JsonNull : dto.contextAttributes;
    return data;
  }

  private async checkParent(db: Db, p: Principal, buildingId: string, areaId: string | null, parentId: string | null | undefined) {
    if (!parentId) return;
    const parent = await db.operationalArea.findFirst({ where: { id: parentId, companyId: p.companyId } });
    if (!parent) throw new BadRequestException('Parent area not found');
    if (parent.buildingId !== buildingId) throw new BadRequestException('The parent area is in another building');
    // No loop in the area tree.
    let cur: string | null = parent.id;
    for (let i = 0; cur && i < 50; i++) {
      if (cur === areaId) throw new BadRequestException('An area cannot be inside itself');
      cur = (await db.operationalArea.findUnique({ where: { id: cur }, select: { parentAreaId: true } }))?.parentAreaId ?? null;
    }
  }

  async createArea(p: Principal, buildingId: string, dto: AreaInput) {
    if (!dto.code || !/^[A-Z0-9][A-Z0-9_.-]{0,39}$/.test(dto.code)) throw new BadRequestException('code: capitals, digits, _ . - (up to 40)');
    if (!dto.name?.trim() || !dto.areaType?.trim()) throw new BadRequestException('name and areaType are required');
    this.checkArea(dto);
    const b = await this.prisma.building.findFirst({ where: { id: buildingId, companyId: p.companyId } });
    if (!b) throw new NotFoundException('Building not found');
    await this.checkParent(this.prisma, p, buildingId, null, dto.parentAreaId);
    let template: { id: string; attributes: Prisma.JsonValue } | null = null;
    if (dto.contextProfileId) {
      template = await this.prisma.contextProfile.findFirst({ where: { id: dto.contextProfileId, OR: [{ companyId: null }, { companyId: p.companyId }] }, select: { id: true, attributes: true } });
      if (!template) throw new BadRequestException('Area profile template not found');
    }
    return this.prisma.$transaction(async (tx) => {
      const area = await tx.operationalArea.create({
        data: {
          ...(this.areaData(dto) as Prisma.OperationalAreaUncheckedCreateInput),
          companyId: p.companyId, buildingId, code: dto.code!, name: dto.name!.trim(), areaType: dto.areaType!.trim(),
          parentAreaId: dto.parentAreaId ?? null, contextProfileId: template?.id ?? null,
        },
      });
      await this.audit.record(tx, p, { entityType: 'operational_area', entityId: area.id, action: 'CREATE', after: area });
      return area;
    });
  }

  async updateArea(p: Principal, areaId: string, dto: AreaInput) {
    this.checkArea(dto);
    const before = await this.ownedArea(this.prisma, p, areaId);
    if (dto.parentAreaId !== undefined) await this.checkParent(this.prisma, p, before.buildingId, areaId, dto.parentAreaId);
    if (dto.contextProfileId) {
      const t = await this.prisma.contextProfile.findFirst({ where: { id: dto.contextProfileId, OR: [{ companyId: null }, { companyId: p.companyId }] }, select: { id: true } });
      if (!t) throw new BadRequestException('Area profile template not found');
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.operationalArea.update({
        where: { id: areaId },
        data: {
          ...(this.areaData(dto) as Prisma.OperationalAreaUncheckedUpdateInput),
          ...(dto.parentAreaId !== undefined ? { parentAreaId: dto.parentAreaId } : {}),
          ...(dto.contextProfileId !== undefined ? { contextProfileId: dto.contextProfileId } : {}),
        },
      });
      await this.audit.record(tx, p, { entityType: 'operational_area', entityId: areaId, action: 'UPDATE', before: { ...before, building: undefined }, after, reason: dto.reason });
      return after;
    });
  }

  /** A person assesses the area's criticality (append-only history with rationale). */
  async assessAreaCriticality(p: Principal, areaId: string, dto: { criticality: string; rationale: string; factors?: Record<string, unknown> }) {
    if (!CRIT.includes(dto.criticality)) throw new BadRequestException(`criticality must be one of ${CRIT.join(', ')}`);
    if (!dto.rationale || dto.rationale.trim().length < 10) throw new BadRequestException('Give the rationale (10 characters or more)');
    const area = await this.ownedArea(this.prisma, p, areaId);
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.criticalityAssessment.create({ data: { companyId: p.companyId, areaId, criticality: dto.criticality as 'LOW', rationale: dto.rationale.trim(), factors: (dto.factors ?? Prisma.JsonNull) as Prisma.InputJsonValue, assessedBy: p.id } });
      await tx.operationalArea.update({ where: { id: areaId }, data: { criticality: dto.criticality as 'LOW' } });
      await this.audit.record(tx, p, { entityType: 'operational_area', entityId: areaId, action: 'CRITICALITY_ASSESSED', before: { criticality: area.criticality }, after: { criticality: dto.criticality, assessmentId: a.id }, reason: dto.rationale });
      return a;
    });
  }

  async area(p: Principal, areaId: string) {
    const area = await this.ownedArea(this.prisma, p, areaId);
    const [detail, g, readings] = await Promise.all([
      this.prisma.operationalArea.findUniqueOrThrow({
        where: { id: areaId },
        include: {
          parent: { select: { id: true, code: true, name: true } }, children: { select: { id: true, code: true, name: true, status: true } },
          contextProfile: true,
          servedBy: { include: { asset: { select: { id: true, assetTag: true, name: true, status: true, criticality: true, equipmentType: { select: { key: true } } } } }, orderBy: { createdAt: 'asc' } },
          environmental: { orderBy: [{ parameterKey: 'asc' }, { version: 'desc' }] },
          schedules: { include: { rules: true, exceptions: true } },
          criticalityHistory: { orderBy: { assessedAt: 'desc' }, take: 20 },
        },
      }),
      this.graph(this.prisma, p.companyId),
      this.prisma.areaMeasurement.findMany({ where: { areaId }, orderBy: { measuredAt: 'desc' }, take: 100 }),
    ]);
    const now = new Date();
    const node = g.areas.find((a) => a.areaId === areaId);
    // Assets upstream of the ones serving the area (e.g. the chiller behind the AHU).
    const servers = detail.servedBy.filter((s) => live(s, now)).map((s) => s.assetId);
    const upstream = new Map<string, string[]>();
    for (const asset of g.assets) {
      if (servers.includes(asset.assetId)) continue;
      const hit = downstreamAssets(g, asset.assetId, now.toISOString()).find((d) => servers.includes(d.asset.assetId));
      if (hit) upstream.set(asset.assetId, hit.path);
    }
    const compliance = (await this.areasCompliance(this.prisma, p.companyId, [areaId], now)).get(areaId) ?? [];
    return {
      area: { ...detail, building: area.building },
      occupancyNow: node ? occupancyAt(node.schedules, now.toISOString()) : null,
      scheduleSource: g.scheduleSource.get(areaId) ?? 'NONE',
      effectiveSchedules: node?.schedules ?? [],
      indirectlyServedBy: [...upstream.entries()].map(([assetId, path]) => ({ assetId, assetTag: g.assets.find((a) => a.assetId === assetId)?.assetTag ?? assetId, path })),
      compliance,
      readings,
    };
  }

  // ------------------------------------------------------------------ environmental requirements (four eyes)

  private async checkRefs(db: Db, p: Principal, ids: string[]) {
    const n = await db.engineeringReference.count({ where: { id: { in: ids }, OR: [{ companyId: p.companyId }, { companyId: null }] } });
    if (n !== new Set(ids).size) throw new BadRequestException('Unknown source reference');
  }

  async proposeRequirement(p: Principal, areaId: string, dto: RequirementInput) {
    const values = { minValue: dto.minValue ?? null, maxValue: dto.maxValue ?? null, targetValue: dto.targetValue ?? null, tolerance: dto.tolerance ?? null };
    const problems = checkEnvironmentalRequirement({ ...values, unit: dto.unit, parameterKey: dto.parameterKey, sourceReferenceIds: dto.sourceReferenceIds, rationale: dto.rationale });
    if (problems.length) throw new BadRequestException({ message: 'The environmental requirement is not valid', problems });
    if (dto.occupancyState && !OCCUPANCY.includes(dto.occupancyState)) throw new BadRequestException(`occupancyState must be one of ${OCCUPANCY.join(', ')}`);
    if (!!dto.monitoredAssetId !== !!dto.monitoredParameterKey) throw new BadRequestException('Give both the monitored asset and its parameter key, or neither');
    await this.ownedArea(this.prisma, p, areaId);
    await this.checkRefs(this.prisma, p, dto.sourceReferenceIds);
    if (dto.monitoredAssetId) {
      const param = await this.prisma.parameter.findFirst({ where: { assetId: dto.monitoredAssetId, parameterKey: dto.monitoredParameterKey!, asset: { companyId: p.companyId } } });
      if (!param) throw new BadRequestException('The monitored asset has no such parameter');
    }
    const effectiveFrom = date(dto.effectiveFrom, 'effectiveFrom');
    const effectiveTo = date(dto.effectiveTo, 'effectiveTo');
    if (effectiveFrom && effectiveTo && effectiveTo <= effectiveFrom) throw new BadRequestException('effectiveTo must be after effectiveFrom');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`env_req:${areaId}:${dto.parameterKey}`}))`;
      const last = await tx.environmentalRequirement.findFirst({ where: { areaId, parameterKey: dto.parameterKey, occupancyState: (dto.occupancyState ?? null) as Occupancy | null }, orderBy: { version: 'desc' } });
      const r = await tx.environmentalRequirement.create({
        data: {
          companyId: p.companyId, areaId, parameterKey: dto.parameterKey.trim(), unit: dto.unit.trim(), ...values, occupancyState: (dto.occupancyState ?? null) as Occupancy | null,
          version: (last?.version ?? 0) + 1, status: 'DRAFT', sourceReferenceIds: [...new Set(dto.sourceReferenceIds)], rationale: dto.rationale?.trim() || null,
          effectiveFrom, effectiveTo, monitoredAssetId: dto.monitoredAssetId ?? null, monitoredParameterKey: dto.monitoredParameterKey ?? null, createdBy: p.id,
        },
      });
      await this.audit.record(tx, p, { entityType: 'environmental_requirement', entityId: r.id, action: 'PROPOSE', after: r });
      return r;
    });
  }

  private async ownedRequirement(db: Db, p: Principal, id: string) {
    const r = await db.environmentalRequirement.findFirst({ where: { id, companyId: p.companyId } });
    if (!r) throw new NotFoundException('Environmental requirement not found');
    return r;
  }

  async submitRequirement(p: Principal, id: string) {
    const r = await this.ownedRequirement(this.prisma, p, id);
    if (r.status !== 'DRAFT') throw new ConflictException(`The requirement is ${r.status}`);
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.environmentalRequirement.update({ where: { id }, data: { status: 'IN_REVIEW', submittedBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'environmental_requirement', entityId: id, action: 'SUBMIT', after: { status: 'IN_REVIEW' } });
      return u;
    });
  }

  /** A second HVAC engineer approves or rejects. Approving supersedes the version in force. */
  async decideRequirement(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    const r = await this.ownedRequirement(this.prisma, p, id);
    if (r.status !== 'IN_REVIEW') throw new ConflictException(`The requirement is ${r.status}, not IN_REVIEW`);
    if (r.createdBy === p.id) throw new ForbiddenException('A requirement is approved by another engineer than the one who proposed it');
    if (decision === 'REJECTED' && (!comment || comment.trim().length < 10)) throw new BadRequestException('Say why it is rejected (10 characters or more)');
    if (decision === 'APPROVED' && !r.sourceReferenceIds.length) throw new ConflictException('Cannot approve a requirement without a source reference');
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approval.create({
        data: { companyId: p.companyId, subjectType: 'ENVIRONMENTAL_REQUIREMENT', subjectId: id, decision, decidedBy: p.id, decidedRole: 'HVAC_ENGINEER', comment: comment?.trim() || null, sourceReferenceIds: r.sourceReferenceIds, authoredBy: r.createdBy ?? r.submittedBy ?? 'unknown' },
      });
      let superseded: string[] = [];
      if (decision === 'APPROVED') {
        const prev = await tx.environmentalRequirement.findMany({ where: { areaId: r.areaId, parameterKey: r.parameterKey, occupancyState: r.occupancyState, status: 'APPROVED' }, select: { id: true } });
        superseded = prev.map((x) => x.id);
        if (superseded.length) await tx.environmentalRequirement.updateMany({ where: { id: { in: superseded } }, data: { status: 'SUPERSEDED' } });
      }
      const u = await tx.environmentalRequirement.update({
        where: { id },
        data: decision === 'APPROVED' ? { status: 'APPROVED', approvalId: approval.id, approvedBy: p.id, approvedAt: new Date() } : { status: 'REJECTED' },
      });
      await this.audit.record(tx, p, { entityType: 'environmental_requirement', entityId: id, action: decision, after: { status: u.status, approvalId: approval.id, superseded }, reason: comment });
      return { requirement: u, approvalId: approval.id, superseded };
    });
  }

  async retireRequirement(p: Principal, id: string, reason: string) {
    if (!reason || reason.trim().length < 10) throw new BadRequestException('Say why the requirement is retired (10 characters or more)');
    const r = await this.ownedRequirement(this.prisma, p, id);
    if (r.status !== 'APPROVED') throw new ConflictException('Only an approved requirement is retired');
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.environmentalRequirement.update({ where: { id }, data: { status: 'RETIRED' } });
      await this.audit.record(tx, p, { entityType: 'environmental_requirement', entityId: id, action: 'RETIRE', after: { status: 'RETIRED' }, reason });
      return u;
    });
  }

  // ------------------------------------------------------------------ equipment-area links and dependencies

  async linkArea(p: Principal, assetId: string, dto: LinkInput) {
    if (dto.role && !ROLES.includes(dto.role)) throw new BadRequestException(`role must be one of ${ROLES.join(', ')}`);
    if (dto.coverage && !['FULL', 'PARTIAL'].includes(dto.coverage)) throw new BadRequestException('coverage must be FULL or PARTIAL');
    if (!dto.serviceType?.trim()) throw new BadRequestException('serviceType is required (e.g. COOLING, VENTILATION)');
    const asset = await this.ownedAsset(this.prisma, p, assetId);
    const area = await this.ownedArea(this.prisma, p, dto.areaId);
    if (area.building.facilityId !== asset.facilityId) throw new BadRequestException('The area is in another facility than the asset');
    const effectiveFrom = date(dto.effectiveFrom, 'effectiveFrom');
    const effectiveTo = date(dto.effectiveTo, 'effectiveTo');
    if (effectiveFrom && effectiveTo && effectiveTo <= effectiveFrom) throw new BadRequestException('effectiveTo must be after effectiveFrom');
    const data = { role: dto.role ?? null, coverage: dto.coverage ?? null, effectiveFrom, effectiveTo, responsibleEngineer: dto.responsibleEngineer ?? null, notes: dto.notes ?? null, status: 'ACTIVE' };
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.assetAreaService.findUnique({ where: { assetId_areaId_serviceType: { assetId, areaId: dto.areaId, serviceType: dto.serviceType.trim() } } });
      if (existing?.status === 'ACTIVE') throw new ConflictException(`${asset.assetTag} already serves ${area.code} with ${dto.serviceType}`);
      const link = existing
        ? await tx.assetAreaService.update({ where: { id: existing.id }, data })
        : await tx.assetAreaService.create({ data: { ...data, companyId: p.companyId, assetId, areaId: dto.areaId, serviceType: dto.serviceType.trim(), createdBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'asset_area_service', entityId: link.id, action: existing ? 'REACTIVATE' : 'CREATE', before: existing, after: link });
      return link;
    });
  }

  async endLink(p: Principal, linkId: string, reason: string) {
    if (!reason || reason.trim().length < 10) throw new BadRequestException('Say why the link ends (10 characters or more)');
    const l = await this.prisma.assetAreaService.findFirst({ where: { id: linkId, companyId: p.companyId } });
    if (!l) throw new NotFoundException('Link not found');
    if (l.status !== 'ACTIVE') throw new ConflictException('The link is not active');
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const u = await tx.assetAreaService.update({ where: { id: linkId }, data: { status: 'INACTIVE', effectiveTo: l.effectiveFrom && l.effectiveFrom >= now ? null : now } });
      await this.audit.record(tx, p, { entityType: 'asset_area_service', entityId: linkId, action: 'END', before: l, after: u, reason });
      return u;
    });
  }

  async addDependency(p: Principal, upstreamAssetId: string, dto: DependencyInput) {
    if (!dto.dependencyType?.trim()) throw new BadRequestException('dependencyType is required (e.g. CHILLED_WATER, CONDENSER_WATER, POWER)');
    const up = await this.ownedAsset(this.prisma, p, upstreamAssetId);
    const down = await this.ownedAsset(this.prisma, p, dto.downstreamAssetId);
    const effectiveFrom = date(dto.effectiveFrom, 'effectiveFrom');
    const effectiveTo = date(dto.effectiveTo, 'effectiveTo');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`asset_dependencies:${p.companyId}`}))`;
      const deps = await tx.assetDependency.findMany({ where: { companyId: p.companyId, status: 'ACTIVE' }, select: { upstreamAssetId: true, downstreamAssetId: true } });
      if (wouldCreateCycle(deps, up.id, down.id)) throw new ConflictException(`${up.assetTag} → ${down.assetTag} would create a dependency loop`);
      const existing = await tx.assetDependency.findUnique({ where: { upstreamAssetId_downstreamAssetId_dependencyType: { upstreamAssetId: up.id, downstreamAssetId: down.id, dependencyType: dto.dependencyType.trim() } } });
      if (existing?.status === 'ACTIVE') throw new ConflictException('This dependency already exists');
      const data = { description: dto.description ?? null, status: 'ACTIVE', effectiveFrom, effectiveTo };
      const d = existing
        ? await tx.assetDependency.update({ where: { id: existing.id }, data })
        : await tx.assetDependency.create({ data: { ...data, companyId: p.companyId, upstreamAssetId: up.id, downstreamAssetId: down.id, dependencyType: dto.dependencyType.trim(), createdBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'asset_dependency', entityId: d.id, action: existing ? 'REACTIVATE' : 'CREATE', after: d });
      return d;
    });
  }

  async endDependency(p: Principal, id: string, reason: string) {
    if (!reason || reason.trim().length < 10) throw new BadRequestException('Say why the dependency ends (10 characters or more)');
    const d = await this.prisma.assetDependency.findFirst({ where: { id, companyId: p.companyId } });
    if (!d) throw new NotFoundException('Dependency not found');
    if (d.status !== 'ACTIVE') throw new ConflictException('The dependency is not active');
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const u = await tx.assetDependency.update({ where: { id }, data: { status: 'INACTIVE', effectiveTo: d.effectiveFrom && d.effectiveFrom >= now ? null : now } });
      await this.audit.record(tx, p, { entityType: 'asset_dependency', entityId: id, action: 'END', before: d, after: u, reason });
      return u;
    });
  }

  // ------------------------------------------------------------------ schedules

  private checkRules(rules: ScheduleRuleInput[]) {
    for (const r of rules) {
      if (!r.daysOfWeek?.length || r.daysOfWeek.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) throw new BadRequestException('daysOfWeek: ISO weekdays 1 (Mon) to 7 (Sun)');
      if (!HHMM.test(r.startTime) || !HHMM.test(r.endTime)) throw new BadRequestException('startTime and endTime are HH:MM');
      if (r.startTime === r.endTime) throw new BadRequestException('A rule must not start and end at the same time');
      if (!OCCUPANCY.includes(r.occupancyState)) throw new BadRequestException(`occupancyState must be one of ${OCCUPANCY.join(', ')}`);
    }
  }

  private checkException(e: ScheduleExceptionInput) {
    if (!DATE.test(e.date) || (e.endDate && !DATE.test(e.endDate))) throw new BadRequestException('date and endDate are YYYY-MM-DD');
    if (e.endDate && e.endDate < e.date) throw new BadRequestException('endDate is before date');
    if (e.kind && !EXCEPTION_KINDS.includes(e.kind)) throw new BadRequestException(`kind must be one of ${EXCEPTION_KINDS.join(', ')}`);
    if (!!e.startTime !== !!e.endTime || (e.startTime && (!HHMM.test(e.startTime) || !HHMM.test(e.endTime!)))) throw new BadRequestException('Give both startTime and endTime (HH:MM), or neither (whole day)');
    if (!OCCUPANCY.includes(e.occupancyState)) throw new BadRequestException(`occupancyState must be one of ${OCCUPANCY.join(', ')}`);
  }

  schedules(p: Principal, q: { facilityId?: string; buildingId?: string; areaId?: string; assetId?: string }) {
    return this.prisma.operatingSchedule.findMany({
      where: { companyId: p.companyId, ...(q.facilityId ? { facilityId: q.facilityId } : {}), ...(q.buildingId ? { buildingId: q.buildingId } : {}), ...(q.areaId ? { areaId: q.areaId } : {}), ...(q.assetId ? { assetId: q.assetId } : {}) },
      include: { rules: true, exceptions: { orderBy: { date: 'asc' } } },
      orderBy: { name: 'asc' },
    });
  }

  async createSchedule(p: Principal, dto: ScheduleInputDto) {
    const owners = [dto.facilityId, dto.buildingId, dto.areaId, dto.assetId].filter(Boolean);
    if (owners.length !== 1) throw new BadRequestException('A schedule belongs to exactly one facility, building, area or asset');
    if (!dto.name?.trim()) throw new BadRequestException('name is required');
    const kind = dto.scheduleKind ?? 'OPERATING';
    if (!SCHEDULE_KINDS.includes(kind)) throw new BadRequestException(`scheduleKind must be one of ${SCHEDULE_KINDS.join(', ')}`);
    if ((dto.effectiveFrom && !DATE.test(dto.effectiveFrom)) || (dto.effectiveTo && !DATE.test(dto.effectiveTo))) throw new BadRequestException('effectiveFrom/To are YYYY-MM-DD');
    if (dto.effectiveFrom && dto.effectiveTo && dto.effectiveTo < dto.effectiveFrom) throw new BadRequestException('effectiveTo is before effectiveFrom');
    if (kind === 'SEASONAL' && (!dto.effectiveFrom || !dto.effectiveTo)) throw new BadRequestException('A seasonal schedule has effectiveFrom and effectiveTo');
    if (!dto.rules?.length) throw new BadRequestException('Give at least one rule');
    this.checkRules(dto.rules);
    for (const e of dto.exceptions ?? []) this.checkException(e);
    // The owner's facility time zone is the default.
    let tz: string;
    if (dto.facilityId) tz = (await this.prisma.facility.findFirst({ where: { id: dto.facilityId, companyId: p.companyId } }))?.timezone ?? '';
    else if (dto.buildingId) tz = (await this.prisma.building.findFirst({ where: { id: dto.buildingId, companyId: p.companyId }, include: { facility: true } }))?.facility.timezone ?? '';
    else if (dto.areaId) tz = (await this.ownedArea(this.prisma, p, dto.areaId)).building.facility.timezone;
    else tz = (await this.prisma.asset.findFirst({ where: { id: dto.assetId, companyId: p.companyId }, include: { facility: true } }))?.facility.timezone ?? '';
    if (!tz) throw new NotFoundException('Schedule owner not found');
    const timezone = dto.timezone ?? tz;
    if (!validTz(timezone)) throw new BadRequestException(`Unknown time zone ${timezone}`);
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.operatingSchedule.create({
        data: {
          companyId: p.companyId, facilityId: dto.facilityId ?? null, buildingId: dto.buildingId ?? null, areaId: dto.areaId ?? null, assetId: dto.assetId ?? null,
          name: dto.name.trim(), timezone, scheduleKind: kind, effectiveFrom: dto.effectiveFrom ? new Date(`${dto.effectiveFrom}T00:00:00Z`) : null, effectiveTo: dto.effectiveTo ? new Date(`${dto.effectiveTo}T00:00:00Z`) : null,
          rules: { create: dto.rules.map((r) => ({ daysOfWeek: [...new Set(r.daysOfWeek)].sort(), startTime: r.startTime, endTime: r.endTime, occupancyState: r.occupancyState as Occupancy })) },
          exceptions: { create: (dto.exceptions ?? []).map((e) => this.exceptionRow(e)) },
        },
        include: { rules: true, exceptions: true },
      });
      await this.audit.record(tx, p, { entityType: 'operating_schedule', entityId: s.id, action: 'CREATE', after: s });
      return s;
    });
  }

  private exceptionRow(e: ScheduleExceptionInput) {
    return {
      date: new Date(`${e.date}T00:00:00Z`), endDate: e.endDate ? new Date(`${e.endDate}T00:00:00Z`) : null, kind: e.kind ?? null,
      startTime: e.startTime ?? null, endTime: e.endTime ?? null, occupancyState: e.occupancyState as Occupancy, reason: e.reason ?? null,
    };
  }

  async addScheduleException(p: Principal, scheduleId: string, dto: ScheduleExceptionInput) {
    this.checkException(dto);
    const s = await this.prisma.operatingSchedule.findFirst({ where: { id: scheduleId, companyId: p.companyId } });
    if (!s) throw new NotFoundException('Schedule not found');
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.operatingScheduleException.create({ data: { ...this.exceptionRow(dto), scheduleId } });
      await this.audit.record(tx, p, { entityType: 'operating_schedule', entityId: scheduleId, action: 'EXCEPTION_ADDED', after: e, reason: dto.reason ?? undefined });
      return e;
    });
  }

  async setScheduleStatus(p: Principal, scheduleId: string, status: 'ACTIVE' | 'INACTIVE', reason: string) {
    if (!reason || reason.trim().length < 10) throw new BadRequestException('Say why (10 characters or more)');
    const s = await this.prisma.operatingSchedule.findFirst({ where: { id: scheduleId, companyId: p.companyId } });
    if (!s) throw new NotFoundException('Schedule not found');
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.operatingSchedule.update({ where: { id: scheduleId }, data: { status } });
      await this.audit.record(tx, p, { entityType: 'operating_schedule', entityId: scheduleId, action: status === 'ACTIVE' ? 'ACTIVATE' : 'DEACTIVATE', before: { status: s.status }, after: { status }, reason });
      return u;
    });
  }

  // ------------------------------------------------------------------ area readings and compliance

  async recordAreaMeasurement(p: Principal, areaId: string, dto: AreaMeasurementInput) {
    if (!Number.isFinite(dto.value)) throw new BadRequestException('value must be a finite number');
    if (dto.quality && !['GOOD', 'UNCERTAIN', 'BAD'].includes(dto.quality)) throw new BadRequestException('quality must be GOOD, UNCERTAIN or BAD');
    if (dto.source && !['MANUAL', 'TELEMETRY'].includes(dto.source)) throw new BadRequestException('source must be MANUAL or TELEMETRY');
    const measuredAt = date(dto.measuredAt, 'measuredAt')!;
    if (measuredAt.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('measuredAt is in the future');
    await this.ownedArea(this.prisma, p, areaId);
    const existing = await this.prisma.areaMeasurement.findUnique({ where: { clientMutationId: dto.clientMutationId } });
    if (existing) {
      if (existing.areaId !== areaId || existing.companyId !== p.companyId) throw new ConflictException('clientMutationId was used for another reading');
      return existing;
    }
    return this.prisma.areaMeasurement.create({
      data: {
        companyId: p.companyId, areaId, parameterKey: dto.parameterKey.trim(), value: dto.value, unit: dto.unit.trim(), quality: dto.quality ?? 'GOOD', source: dto.source ?? 'MANUAL',
        measuredAt, assuranceRecordId: dto.assuranceRecordId ?? null, instrumentRef: dto.instrumentRef ?? null, note: dto.note ?? null, recordedBy: p.id, clientMutationId: dto.clientMutationId,
      },
    });
  }

  /**
   * Each area's approved requirements against its latest reading of the parameter (since `since`,
   * preferring readings tied to `recordId`). The requirement in force is the one for the
   * occupancy at the reading's time.
   */
  async areasCompliance(db: Db, companyId: string, areaIds: string[], at: Date, opts: { since?: Date | null; recordId?: string | null } = {}): Promise<Map<string, AreaComplianceCheck[]>> {
    const out = new Map<string, AreaComplianceCheck[]>();
    if (!areaIds.length) return out;
    const [reqs, readings, g] = await Promise.all([
      db.environmentalRequirement.findMany({ where: { companyId, areaId: { in: areaIds }, status: 'APPROVED' } }),
      db.areaMeasurement.findMany({ where: { companyId, areaId: { in: areaIds }, measuredAt: { lte: at, ...(opts.since ? { gte: opts.since } : {}) } }, orderBy: { measuredAt: 'desc' }, take: 2000 }),
      this.graph(db, companyId),
    ]);
    for (const areaId of areaIds) {
      const mine = reqs.filter((r) => r.areaId === areaId).map(reqView);
      const node = g.areas.find((a) => a.areaId === areaId);
      const params = [...new Set(mine.map((r) => r.parameterKey))];
      out.set(areaId, params.map((k) => {
        const rs = readings.filter((r) => r.areaId === areaId && r.parameterKey === k);
        const reading = (opts.recordId ? rs.find((r) => r.assuranceRecordId === opts.recordId) : undefined) ?? rs[0] ?? null;
        const when = (reading?.measuredAt ?? at).toISOString();
        const occ = node ? occupancyAt(node.schedules, when) : null;
        const req = requirementInForce(mine, k, occ, when);
        return areaCompliance(req, reading ? { parameterKey: k, value: reading.value, unit: reading.unit, quality: reading.quality } : null);
      }));
    }
    return out;
  }

  // ------------------------------------------------------------------ context profile and evaluation

  private async policyInForce(db: Db, companyId: string) {
    const row = await db.contextPriorityPolicy.findFirst({ where: { companyId, status: 'APPROVED' }, orderBy: { version: 'desc' } });
    return row ? { id: row.id, version: row.version, document: row.document as unknown as ContextPriorityPolicyDocument } : null;
  }

  /**
   * Context evaluation of a condition on an asset (brief §16.8): affected areas, their use now,
   * operational impact and the contextual priority, each with its reasons. Severity is the
   * technical severity of the condition; it is never changed here.
   */
  async evaluate(companyId: string, assetId: string, severity: Severity | null, at: Date = new Date()) {
    if (severity && !SEVERITIES.includes(severity)) throw new BadRequestException(`severity must be one of ${SEVERITIES.join(', ')}`);
    const [g, policy] = await Promise.all([this.graph(this.prisma, companyId), this.policyInForce(this.prisma, companyId)]);
    if (!g.assets.some((a) => a.assetId === assetId)) throw new NotFoundException('Asset not found');
    const when = at.toISOString();
    const affected = affectedAreas(g, assetId, when);
    const impact = operationalImpact(affected, when, { unknownScheduleIsOperational: policy?.document.unknownScheduleIsOperational });
    const priority = severity ? contextPriority(severity, impact, policy?.document ?? null) : null;
    return {
      assetId, at: when, severity,
      affectedAreas: affected.map((a) => ({
        areaId: a.area.areaId, code: a.area.code, name: a.area.name, areaType: a.area.areaType, criticality: a.area.criticality, complianceCritical: a.area.complianceCritical,
        relation: a.relation, path: a.path, serviceTypes: a.serviceTypes, alternativeServers: a.alternativeServers, scheduleSource: g.scheduleSource.get(a.area.areaId) ?? 'NONE',
      })),
      impact,
      priority,
      policy: policy ? { id: policy.id, version: policy.version } : null,
    };
  }

  /** Contextual equipment profile (brief §16.6): what the asset serves, depends on, and affects. */
  async assetContext(p: Principal, assetId: string, at?: string) {
    const asset = await this.ownedAsset(this.prisma, p, assetId);
    const when = at ? date(at, 'at')! : new Date();
    const [links, ups, downs, ownSchedules, evaluation] = await Promise.all([
      this.prisma.assetAreaService.findMany({ where: { assetId }, include: { area: { select: { id: true, code: true, name: true, areaType: true, criticality: true, complianceCritical: true, status: true } } }, orderBy: { createdAt: 'asc' } }),
      this.prisma.assetDependency.findMany({ where: { downstreamAssetId: assetId }, include: { upstream: { select: { id: true, assetTag: true, name: true, status: true } } } }),
      this.prisma.assetDependency.findMany({ where: { upstreamAssetId: assetId }, include: { downstream: { select: { id: true, assetTag: true, name: true, status: true } } } }),
      this.prisma.operatingSchedule.findMany({ where: { assetId }, include: { rules: true, exceptions: true } }),
      this.evaluate(p.companyId, assetId, null, when),
    ]);
    const direct = evaluation.affectedAreas.filter((a) => a.relation === 'DIRECT').map((a) => a.areaId);
    const compliance = await this.areasCompliance(this.prisma, p.companyId, direct, when);
    return {
      asset,
      serves: links.map((l) => ({ ...l, live: live(l, when) })),
      dependsOn: ups.map((d) => ({ ...d, live: live(d, when) })),
      supplies: downs.map((d) => ({ ...d, live: live(d, when) })),
      schedules: ownSchedules,
      affectedAreas: evaluation.affectedAreas,
      impact: evaluation.impact,
      policy: evaluation.policy,
      areaCompliance: direct.map((id) => ({ areaId: id, code: evaluation.affectedAreas.find((a) => a.areaId === id)?.code, checks: compliance.get(id) ?? [] })),
    };
  }

  /** Condition of the areas an asset serves directly, after maintenance (assurance scenario 7). */
  async assetAreaCompliance(companyId: string, assetId: string, opts: { since?: Date | null; recordId?: string | null }) {
    const at = new Date();
    const g = await this.graph(this.prisma, companyId);
    const direct = affectedAreas(g, assetId, at.toISOString()).filter((a) => a.relation === 'DIRECT');
    const checks = await this.areasCompliance(this.prisma, companyId, direct.map((a) => a.area.areaId), at, opts);
    return direct.map((a) => ({ areaId: a.area.areaId, code: a.area.code, name: a.area.name, checks: checks.get(a.area.areaId) ?? [] }));
  }

  // ------------------------------------------------------------------ context priority policy (four eyes)

  policies(p: Principal) {
    return this.prisma.contextPriorityPolicy.findMany({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, take: 50 });
  }

  async proposePolicy(p: Principal, document: unknown, changeNote: string) {
    const problems = checkContextPriorityPolicy(document);
    if (problems.length) throw new BadRequestException({ message: 'The context priority policy is not valid', problems });
    if (!changeNote || changeNote.trim().length < 10) throw new BadRequestException('Say what changes and why (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`context_priority_policy:${p.companyId}`}))`;
      const open = await tx.contextPriorityPolicy.findFirst({ where: { companyId: p.companyId, status: 'PROPOSED' } });
      if (open) throw new ConflictException(`Version ${open.version} is waiting for a decision`);
      const last = await tx.contextPriorityPolicy.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' } });
      const row = await tx.contextPriorityPolicy.create({ data: { companyId: p.companyId, version: (last?.version ?? 0) + 1, document: document as Prisma.InputJsonValue, changeNote: changeNote.trim(), proposedBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'context_priority_policy', entityId: row.id, action: 'PROPOSE', after: row });
      return row;
    });
  }

  async decidePolicy(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    const row = await this.prisma.contextPriorityPolicy.findFirst({ where: { id, companyId: p.companyId } });
    if (!row) throw new NotFoundException('Policy version not found');
    if (row.status !== 'PROPOSED') throw new ConflictException(`Version ${row.version} is ${row.status}`);
    if (row.proposedBy === p.id) throw new ForbiddenException('Another person decides the policy you proposed');
    if (decision === 'REJECTED' && (!comment || comment.trim().length < 10)) throw new BadRequestException('Say why it is rejected (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.contextPriorityPolicy.update({ where: { id }, data: { status: decision, decidedBy: p.id, decidedAt: new Date(), decisionComment: comment?.trim() || null } });
      await this.audit.record(tx, p, { entityType: 'context_priority_policy', entityId: id, action: decision, after: { status: decision }, reason: comment });
      return u;
    });
  }

  // ------------------------------------------------------------------ summaries for other services

  async assetSummaries(companyId: string, ids: string[]) {
    const rows = await this.prisma.asset.findMany({
      where: { companyId, id: { in: ids } },
      select: { id: true, assetTag: true, name: true, criticality: true, facilityId: true, facility: { select: { name: true } }, equipmentType: { select: { key: true } } },
    });
    return rows.map((r) => ({ id: r.id, assetTag: r.assetTag, name: r.name, equipmentType: r.equipmentType.key, facilityId: r.facilityId, facilityName: r.facility.name, criticality: r.criticality }));
  }
}
