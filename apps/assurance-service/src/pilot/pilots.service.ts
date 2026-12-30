import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  assessIntegrationHealth, assessPilotCommissioning, checkProcedureReadiness, computePilotKpis,
  type EngineeringContext, type IntegrationFacts, type KpiFacts, type KpiTargets, type PilotAssetFacts, type PilotTenantFacts,
} from '@tscrm/assurance-core';
import { canonicalJson, storableJson } from '@tscrm/assurance-contracts';
import { Prisma, PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { createHash } from 'node:crypto';
import { ContentResolver } from '../content-resolver';
import type { CreatePilotDto, PilotStatusDto, UpdatePilotDto } from './pilot.dto';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const sha = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex');
const errText = (e: unknown) => ((e as Error).message ?? String(e)).slice(0, 300);

/** Allowed status moves. ACTIVE only through activate(), which checks the approved checklist. */
const MOVES: Record<string, string[]> = {
  PLANNING: ['COMMISSIONING', 'CLOSED'],
  COMMISSIONING: ['PLANNING', 'CLOSED'],
  ACTIVE: ['SUSPENDED', 'CLOSED'],
  SUSPENDED: ['CLOSED'],
  CLOSED: [],
};

/**
 * Pilot deployments, engineering commissioning sign-off, integration health and KPIs (Phase 6,
 * ADR-096/097). Everything here is read from the services that own it; nothing is assumed:
 * a source that does not answer is reported UNAVAILABLE and counts as not ready.
 */
@Injectable()
export class PilotsService {
  private readonly log = new Logger('Pilots');

  constructor(private readonly prisma: PrismaService, private readonly client: ServiceClient, private readonly content: ContentResolver) {}

  // ---------------------------------------------------------------- deployments

  async create(p: Principal, dto: CreatePilotDto) {
    if (dto.kind === 'DEMONSTRATION' && dto.dataClassification !== 'SIMULATED') throw new BadRequestException('A demonstration deployment uses SIMULATED data only');
    await this.client.call('asset-service', `/v1/facilities/${encodeURIComponent(dto.facilityId)}`, { principal: p });
    await this.checkAssets(p, dto.facilityId, dto.assetIds);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const pilot = await tx.pilotDeployment.create({
          data: {
            companyId: p.companyId, code: dto.code, name: dto.name, kind: dto.kind, dataClassification: dto.dataClassification, facilityId: dto.facilityId,
            assetIds: [...new Set(dto.assetIds)], objectives: dto.objectives ?? null, startsOn: dto.startsOn ? new Date(dto.startsOn) : null, endsOn: dto.endsOn ? new Date(dto.endsOn) : null, createdBy: p.id,
          },
        });
        await tx.pilotEvent.create({ data: { companyId: p.companyId, pilotId: pilot.id, kind: 'CREATED', toStatus: pilot.status, actorId: p.id, actorRoles: p.roles, payload: json({ assetIds: pilot.assetIds, kind: pilot.kind, dataClassification: pilot.dataClassification }) } });
        return pilot;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(`Pilot code ${dto.code} is already used`);
      throw e;
    }
  }

  list(p: Principal) {
    return this.prisma.pilotDeployment.findMany({ where: { companyId: p.companyId }, orderBy: { createdAt: 'desc' }, include: { reviews: { orderBy: { preparedAt: 'desc' }, take: 1 } } });
  }

  async get(p: Principal, id: string) {
    const pilot = await this.prisma.pilotDeployment.findFirst({
      where: { id, companyId: p.companyId },
      include: { events: { orderBy: { occurredAt: 'asc' } }, reviews: { orderBy: { preparedAt: 'desc' } }, kpiSnapshots: { orderBy: { computedAt: 'desc' }, take: 10, select: { id: true, windowFrom: true, windowTo: true, dataClassification: true, computedAt: true, computedBy: true, sha256: true } } },
    });
    if (!pilot) throw new NotFoundException('Pilot not found');
    return pilot;
  }

  async update(p: Principal, id: string, dto: UpdatePilotDto) {
    const pilot = await this.get(p, id);
    if (pilot.status === 'CLOSED') throw new ConflictException('The pilot is closed');
    if (dto.assetIds && (pilot.status === 'ACTIVE' || pilot.status === 'SUSPENDED')) throw new ConflictException('The scope is fixed once the pilot is active; open a new deployment');
    if (dto.assetIds) await this.checkAssets(p, pilot.facilityId, dto.assetIds);
    if (dto.kpiTargets) checkTargets(dto.kpiTargets);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.pilotDeployment.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name } : {}), ...(dto.assetIds ? { assetIds: [...new Set(dto.assetIds)] } : {}), ...(dto.objectives !== undefined ? { objectives: dto.objectives } : {}),
          ...(dto.startsOn ? { startsOn: new Date(dto.startsOn) } : {}), ...(dto.endsOn ? { endsOn: new Date(dto.endsOn) } : {}), ...(dto.kpiTargets ? { kpiTargets: json(dto.kpiTargets) } : {}),
        },
      });
      await tx.pilotEvent.create({ data: { companyId: p.companyId, pilotId: id, kind: 'UPDATED', actorId: p.id, actorRoles: p.roles, reason: dto.reason, payload: json({ before: { name: pilot.name, assetIds: pilot.assetIds, kpiTargets: pilot.kpiTargets }, changes: dto }) } });
      return updated;
    });
  }

  async setStatus(p: Principal, id: string, dto: PilotStatusDto) {
    const pilot = await this.get(p, id);
    if (dto.status === 'ACTIVE') throw new BadRequestException('Use POST /pilots/:id/activate: activation checks the approved commissioning review');
    if (!MOVES[pilot.status]?.includes(dto.status)) throw new ConflictException(`A pilot cannot move from ${pilot.status} to ${dto.status}`);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.pilotDeployment.update({ where: { id }, data: { status: dto.status } });
      await tx.pilotEvent.create({ data: { companyId: p.companyId, pilotId: id, kind: 'STATUS_CHANGED', fromStatus: pilot.status, toStatus: dto.status, actorId: p.id, actorRoles: p.roles, reason: dto.reason } });
      return updated;
    });
  }

  private async checkAssets(p: Principal, facilityId: string, assetIds: string[]) {
    for (const assetId of new Set(assetIds)) {
      const a = await this.client.call<{ id: string; facility: { id: string } }>('asset-service', `/v1/assets/${encodeURIComponent(assetId)}`, { principal: p });
      if (a.facility.id !== facilityId) throw new BadRequestException(`Asset ${assetId} is not in the pilot facility`);
    }
  }

  // ---------------------------------------------------------------- engineering commissioning checklist

  /** Reads every readiness source for the pilot's assets and computes the checklist. */
  async checklist(p: Principal, id: string) {
    const pilot = await this.get(p, id);
    const assets = await Promise.all(pilot.assetIds.map((a) => this.assetFacts(p, a)));
    const tenant = await this.tenantFacts(p);
    const c = assessPilotCommissioning({ facilityId: pilot.facilityId, assetIds: pilot.assetIds }, assets, tenant);
    return { pilotId: pilot.id, code: pilot.code, status: pilot.status, at: new Date().toISOString(), ...c };
  }

  private async assetFacts(p: Principal, assetId: string): Promise<PilotAssetFacts> {
    const unavailable: Record<string, string> = {};
    const tryRead = async <T>(src: string, fn: () => Promise<T>): Promise<T | null> => {
      try { return await fn(); } catch (e) { unavailable[src] = errText(e); return null; }
    };
    type AssetDetail = { id: string; assetTag: string; status: string; criticality: string | null; monitoringEnabled: boolean; equipmentType: string; facility: { id: string }; specifications: { key: string; label: string; value: unknown; verified: boolean }[]; parameters: { key: string; limitsPolicy: string; limitStatus: string }[] };
    const [asset, detection, sensors, context, ctx] = await Promise.all([
      tryRead('asset', () => this.client.call<AssetDetail>('asset-service', `/v1/assets/${encodeURIComponent(assetId)}`, { principal: p })),
      tryRead('detection', () => this.client.call<{ summary: { ready: number }; rules: { ruleKey: string; status: string; approved: boolean }[]; requiresEngineeringConfiguration: { kind: string; key: string; rules: string[] }[] }>('monitoring-service', `/v1/assets/${encodeURIComponent(assetId)}/detection-readiness`, { principal: p })),
      tryRead('sensors', () => this.client.call<{ points: { dataPointId: string; externalRef: string; parameterKey: string | null; status: string }[] }>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/commissioning`, { companyId: p.companyId })),
      tryRead('context', () => this.client.call<{ serves: { areaId: string; live: boolean; area: { code: string; criticality: string | null } }[]; schedules: unknown[] }>('asset-service', `/v1/assets/${encodeURIComponent(assetId)}/context`, { principal: p })),
      tryRead('procedures', () => this.client.call<EngineeringContext & { schedules?: unknown[] }>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/engineering-context`, { companyId: p.companyId })),
    ]);
    let procedures: PilotAssetFacts['procedures'] = null;
    if (asset && ctx) {
      procedures = await tryRead('procedures', async () => {
        const reqs = await this.prisma.maintenanceRequirement.findMany({ where: { equipmentTypeKey: asset.equipmentType, OR: [{ companyId: null }, { companyId: p.companyId }] }, select: { requirementKey: true } });
        const out: NonNullable<PilotAssetFacts['procedures']> = [];
        for (const key of [...new Set(reqs.map((r) => r.requirementKey))].sort()) {
          const req = await this.content.requirement(p.companyId, key).catch(() => null);
          const procedureKey = (req?.document as { procedureKey?: string } | undefined)?.procedureKey;
          if (!req || !procedureKey) continue;
          const proc = await this.content.procedure(p.companyId, procedureKey).catch(() => null);
          if (!proc) { out.push({ requirementKey: key, requirementStatus: req.status, procedureKey, procedureStatus: null, issuable: false, gaps: ['procedure not found'] }); continue; }
          const r = checkProcedureReadiness(proc.document, ctx, new Date().toISOString());
          const gaps = r.gaps.filter((g) => g.blocking).map((g) => g.detail);
          if (req.status !== 'APPROVED') gaps.unshift(`requirement ${key} is ${req.status}`);
          out.push({ requirementKey: key, requirementStatus: req.status, procedureKey, procedureStatus: proc.status, issuable: r.issuable && req.status === 'APPROVED', gaps });
        }
        return out;
      });
    }
    const areaSchedules = Array.isArray(ctx?.schedules) ? ctx!.schedules.length : 0;
    return {
      assetId,
      assetTag: asset?.assetTag ?? null, equipmentType: asset?.equipmentType ?? null, facilityId: asset?.facility.id ?? null, status: asset?.status ?? null,
      monitoringEnabled: asset ? asset.monitoringEnabled : null, criticality: asset?.criticality ?? null,
      specifications: asset?.specifications ?? null, parameters: asset?.parameters ?? null,
      detection: detection ? { ready: detection.summary.ready, rules: detection.rules.map((r) => ({ ruleKey: r.ruleKey, status: r.status, approved: r.approved })), engineering: detection.requiresEngineeringConfiguration } : null,
      sensors: sensors ? { points: sensors.points.map((x) => ({ dataPointId: x.dataPointId, externalRef: x.externalRef, parameterKey: x.parameterKey, status: x.status })) } : null,
      procedures,
      context: context ? { areasServed: context.serves.map((s) => ({ areaId: s.areaId, code: s.area?.code ?? null, criticality: s.area?.criticality ?? null, live: s.live })), schedules: (context.schedules?.length ?? 0) + areaSchedules } : null,
      unavailable,
    };
  }

  private async tenantFacts(p: Principal): Promise<PilotTenantFacts> {
    const [review, fsm, pm, ctxPolicies] = await Promise.all([
      this.prisma.assuranceReviewPolicy.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' } }).then((x) => !!x, () => null),
      this.prisma.fsmIntegrationSettings.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' } }).then((x) => !!(x?.document as { enabled?: boolean } | undefined)?.enabled, () => null),
      this.client.call<{ status: string }[] | { versions?: { status: string }[] }>('monitoring-service', '/v1/post-maintenance/policy', { principal: p }).then((x) => (Array.isArray(x) ? x : x.versions ?? []).some((v) => v.status === 'APPROVED'), () => null),
      this.client.call<{ status: string }[]>('asset-service', '/v1/context-priority-policies', { principal: p }).then((x) => x.some((v) => v.status === 'APPROVED'), () => null),
    ]);
    return { reviewPolicyApproved: review, fsmEnabled: fsm, postMaintenancePolicyApproved: pm, contextPriorityPolicyApproved: ctxPolicies };
  }

  async prepareReview(p: Principal, id: string, note?: string) {
    if (p.kind !== 'user') throw new ForbiddenException('A commissioning review is prepared by a person');
    const c = await this.checklist(p, id);
    if (c.status === 'CLOSED' || c.status === 'ACTIVE') throw new ConflictException(`The pilot is ${c.status}`);
    return this.prisma.$transaction(async (tx) => {
      const review = await tx.pilotCommissioningReview.create({
        data: { companyId: p.companyId, pilotId: id, checklist: json({ items: c.items, at: c.at }), checklistSha256: c.sha256, blockingGaps: c.blockingGaps, warnings: c.warnings, preparedBy: p.id, note: note ?? null },
      });
      if (c.status === 'PLANNING') await tx.pilotDeployment.update({ where: { id }, data: { status: 'COMMISSIONING' } });
      await tx.pilotEvent.create({ data: { companyId: p.companyId, pilotId: id, kind: 'COMMISSIONING_REVIEW_PREPARED', fromStatus: c.status, toStatus: c.status === 'PLANNING' ? 'COMMISSIONING' : c.status, actorId: p.id, actorRoles: p.roles, payload: json({ reviewId: review.id, checklistSha256: c.sha256, blockingGaps: c.blockingGaps, warnings: c.warnings }) } });
      return review;
    });
  }

  /** Four-eyes decision by an HVAC engineer. A checklist with a blocking gap is never approved (also a CHECK). */
  async decideReview(p: Principal, reviewId: string, decision: 'APPROVED' | 'REJECTED', comment: string) {
    if (p.kind !== 'user') throw new ForbiddenException('Decided by people');
    const r = await this.prisma.pilotCommissioningReview.findFirst({ where: { id: reviewId, companyId: p.companyId } });
    if (!r) throw new NotFoundException('Commissioning review not found');
    if (r.decision) throw new ConflictException(`Already ${r.decision}`);
    if (r.preparedBy === p.id) throw new ForbiddenException('The engineer who prepared the review cannot decide it (four eyes)');
    if (decision === 'APPROVED' && !p.roles.includes('HVAC_ENGINEER')) throw new ForbiddenException('Only an HVAC engineer approves an engineering commissioning review');
    if (decision === 'APPROVED' && r.blockingGaps > 0) throw new ConflictException(`The checklist has ${r.blockingGaps} blocking gap(s); it cannot be approved`);
    const newer = await this.prisma.pilotCommissioningReview.findFirst({ where: { pilotId: r.pilotId, preparedAt: { gt: r.preparedAt } } });
    if (newer) throw new ConflictException('A newer review has been prepared; decide that one');
    if (decision === 'APPROVED') {
      const now = await this.checklist(p, r.pilotId);
      if (now.sha256 !== r.checklistSha256) throw new ConflictException('The configuration changed since this review was prepared; prepare a new review');
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.pilotCommissioningReview.update({ where: { id: r.id }, data: { decision, decidedBy: p.id, decidedRole: decision === 'APPROVED' ? 'HVAC_ENGINEER' : (p.roles[0] ?? null), decidedAt: new Date(), decisionComment: comment } });
      await tx.pilotEvent.create({ data: { companyId: p.companyId, pilotId: r.pilotId, kind: `COMMISSIONING_REVIEW_${decision}`, actorId: p.id, actorRoles: p.roles, reason: comment, payload: json({ reviewId: r.id, checklistSha256: r.checklistSha256 }) } });
      return updated;
    });
  }

  /** ACTIVE only with an approved review whose checklist still matches the configuration now. */
  async activate(p: Principal, id: string, reason: string) {
    const pilot = await this.get(p, id);
    if (pilot.status !== 'COMMISSIONING') throw new ConflictException(`Only a pilot in COMMISSIONING can be activated (it is ${pilot.status})`);
    const latest = pilot.reviews[0];
    if (!latest || latest.decision !== 'APPROVED') throw new ConflictException('The newest commissioning review is not approved');
    const now = await this.checklist(p, id);
    if (now.sha256 !== latest.checklistSha256) {
      const before = new Map(((latest.checklist as { items: { key: string; assetId: string | null; status: string }[] }).items ?? []).map((i) => [`${i.assetId}|${i.key}`, i.status]));
      const changed = now.items.filter((i) => before.get(`${i.assetId}|${i.key}`) !== i.status).map((i) => `${i.assetId ?? 'tenant'} ${i.key}: ${before.get(`${i.assetId}|${i.key}`) ?? 'new'} -> ${i.status}`);
      throw new ConflictException({ message: 'The configuration changed after the commissioning review was approved; prepare and approve a new review', changed });
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.pilotDeployment.update({ where: { id }, data: { status: 'ACTIVE', startsOn: pilot.startsOn ?? new Date() } });
      await tx.pilotEvent.create({ data: { companyId: p.companyId, pilotId: id, kind: 'ACTIVATED', fromStatus: pilot.status, toStatus: 'ACTIVE', actorId: p.id, actorRoles: p.roles, reason, payload: json({ reviewId: latest.id, checklistSha256: latest.checklistSha256 }) } });
      return updated;
    });
  }

  // ---------------------------------------------------------------- integration health

  async integrationHealth(p: Principal) {
    const services: IntegrationFacts['services'] = { 'assurance-service': { reachable: true } };
    const probe = async <T>(svc: 'asset-service' | 'telemetry-service' | 'monitoring-service', path: string): Promise<T | null> => {
      try {
        const v = await this.client.call<T>(svc, path, { companyId: p.companyId, timeoutMs: 5000 });
        services[svc] = { reachable: true };
        return v;
      } catch (e) {
        services[svc] = services[svc]?.reachable ? services[svc]! : { reachable: false, error: errText(e) };
        return null;
      }
    };
    const [telemetry, monitoring] = await Promise.all([
      probe<NonNullable<IntegrationFacts['telemetry']>>('telemetry-service', '/v1/internal/integration-health'),
      probe<NonNullable<IntegrationFacts['monitoring']>>('monitoring-service', '/v1/internal/integration-health'),
    ]);
    if (!services['asset-service']) await probe('asset-service', '/v1/internal/monitored-assets');
    const outbox = await this.prisma.$queryRaw<{ source: string; pending: number; failed: number; oldest: Date | null }[]>`
      SELECT split_part(COALESCE(payload->>'source', 'unknown'), '/', 1) AS source,
             count(*) FILTER (WHERE status = 'PENDING')::int AS pending,
             count(*) FILTER (WHERE status = 'FAILED')::int AS failed,
             min(created_at) FILTER (WHERE status = 'PENDING') AS oldest
      FROM outbox_events WHERE company_id = ${p.companyId} AND status IN ('PENDING', 'FAILED')
      GROUP BY 1`;
    const [failed, retrying, pendingApproval, syncFailing, lastSync, settings] = await Promise.all([
      this.prisma.workOrderRequest.count({ where: { companyId: p.companyId, status: 'FAILED' } }),
      this.prisma.workOrderRequest.count({ where: { companyId: p.companyId, status: 'QUEUED', attempts: { gt: 0 } } }),
      this.prisma.workOrderRequest.count({ where: { companyId: p.companyId, status: 'PENDING_APPROVAL' } }),
      this.prisma.fsmWorkOrderLink.count({ where: { companyId: p.companyId, closedAt: null, syncFailures: { gt: 0 } } }),
      this.prisma.fsmWorkOrderLink.findFirst({ where: { companyId: p.companyId, lastSyncedAt: { not: null } }, orderBy: { lastSyncedAt: 'desc' }, select: { lastSyncedAt: true } }),
      this.prisma.fsmIntegrationSettings.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' } }),
    ]);
    const facts: IntegrationFacts = {
      at: new Date().toISOString(), services,
      outbox: outbox.map((o) => ({ source: o.source, pending: o.pending, failed: o.failed, oldestPendingAt: o.oldest?.toISOString() ?? null })),
      telemetry, monitoring,
      fsm: { enabled: !!(settings?.document as { enabled?: boolean } | undefined)?.enabled, failedRequests: failed, retryingRequests: retrying, pendingApproval, linksWithSyncFailures: syncFailing, lastSyncedAt: lastSync?.lastSyncedAt?.toISOString() ?? null },
    };
    return { ...assessIntegrationHealth(facts, { outboxLagSeconds: Number(process.env.INTEGRATION_HEALTH_OUTBOX_LAG_SECONDS ?? 300) }), facts };
  }

  // ---------------------------------------------------------------- KPIs

  async kpis(p: Principal, id: string, from: Date, to: Date) {
    if (!(to > from)) throw new BadRequestException('to must be after from');
    const pilot = await this.get(p, id);
    const q = { assetIds: pilot.assetIds.join(','), from: from.toISOString(), to: to.toISOString() };
    const [telemetry, monitoring, assurance] = await Promise.all([
      pilot.assetIds.length ? this.client.call<NonNullable<KpiFacts['telemetry']>>('telemetry-service', '/v1/internal/kpi-facts', { companyId: p.companyId, query: q }).catch(() => null) : Promise.resolve({ points: [], latencyMs: [], gateways: [] }),
      pilot.assetIds.length ? this.client.call<NonNullable<KpiFacts['monitoring']>>('monitoring-service', '/v1/internal/kpi-facts', { companyId: p.companyId, query: q }).catch(() => null) : Promise.resolve(null),
      this.assuranceFacts(p.companyId, pilot.assetIds, from, to).catch((e) => { this.log.warn(`KPI facts: ${errText(e)}`); return null; }),
    ]);
    const facts: KpiFacts = { window: { from: q.from, to: q.to }, classification: pilot.dataClassification as KpiFacts['classification'], telemetry, monitoring, assurance };
    const kpis = computePilotKpis(facts, (pilot.kpiTargets as KpiTargets | null) ?? {});
    return { pilotId: pilot.id, code: pilot.code, window: facts.window, dataClassification: pilot.dataClassification, kpis, sources: { telemetry: !!telemetry, monitoring: !!monitoring, assurance: !!assurance } };
  }

  async snapshotKpis(p: Principal, id: string, from: Date, to: Date) {
    const k = await this.kpis(p, id, from, to);
    return this.prisma.pilotKpiSnapshot.create({
      data: { companyId: p.companyId, pilotId: id, windowFrom: from, windowTo: to, dataClassification: k.dataClassification, kpis: json(storableJson(k.kpis)), sha256: sha(storableJson(k.kpis)), computedBy: p.id },
    });
  }

  snapshots(p: Principal, id: string) {
    return this.prisma.pilotKpiSnapshot.findMany({ where: { companyId: p.companyId, pilotId: id }, orderBy: { computedAt: 'desc' }, take: 50 });
  }

  /** assurance-service's own KPI facts for the window. */
  private async assuranceFacts(companyId: string, assetIds: string[], from: Date, to: Date): Promise<NonNullable<KpiFacts['assurance']>> {
    const inWindow = { gte: from, lt: to };
    const recs = await this.prisma.maintenanceRecommendation.findMany({
      where: { companyId, assetId: { in: assetIds }, proposedAt: inWindow },
      select: { id: true, status: true, anomalyId: true, workOrderRequests: { select: { status: true, workflow: true } }, workOrderLinks: { select: { id: true, anomalyId: true } } },
    });
    const approved = recs.filter((r) => ['APPROVED', 'WORK_ORDER_CREATED'].includes(r.status));
    const withWo = approved.filter((r) => r.workOrderLinks.length > 0 || r.workOrderRequests.some((w) => w.status === 'CREATED' || w.status === 'LINKED'));
    const links = await this.prisma.fsmWorkOrderLink.findMany({ where: { companyId, recommendationId: { in: recs.map((r) => r.id) }, kind: 'CREATED' }, select: { anomalyId: true, recommendationId: true } });
    const byCondition = new Map<string, number>();
    for (const l of links) { const k = l.anomalyId ?? `rec:${l.recommendationId}`; byCondition.set(k, (byCondition.get(k) ?? 0) + 1); }
    const duplicateWorkOrders = [...byCondition.values()].reduce((n, c) => n + Math.max(0, c - 1), 0);
    const auto = recs.flatMap((r) => r.workOrderRequests).filter((w) => w.workflow === 'AUTOMATIC');

    const rows = await this.prisma.assuranceRecord.findMany({
      where: { companyId, assetId: { in: assetIds }, createdAt: inWindow },
      select: {
        id: true, executionStatus: true, sealedAt: true,
        inspections: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, submittedAt: true, syncBatches: { select: { itemCount: true, applied: true, replayed: true, rejected: true, results: true } } } },
        assessments: { orderBy: { createdAt: 'desc' }, select: { classification: true, createdAt: true } },
        exceptions: { where: { status: 'OPEN' }, select: { category: true } },
      },
    });
    const records = rows.map((r) => ({ ...r, inspection: r.inspections[0] ?? null }));
    const ids = records.map((r) => r.id);
    const inspectionOf = new Map(records.filter((r) => r.inspection).map((r) => [r.id, r.inspection!.id]));
    const phases = inspectionOf.size ? await this.prisma.inspectionMeasurement.groupBy({ by: ['inspectionId', 'phase'], where: { companyId, inspectionId: { in: [...inspectionOf.values()] } }, _count: { _all: true } }) : [];
    const hasPhase = (rid: string, ph: string) => phases.some((x) => x.inspectionId === inspectionOf.get(rid) && x.phase === ph);
    const evals = ids.length ? await this.prisma.verificationEvaluation.findMany({ where: { companyId, assuranceRecordId: { in: ids }, trigger: 'SUBMISSION' }, orderBy: { evaluatedAt: 'desc' }, select: { assuranceRecordId: true, criteria: true } }) : [];
    const latestEval = new Map<string, unknown>();
    for (const e of evals) if (!latestEval.has(e.assuranceRecordId)) latestEval.set(e.assuranceRecordId, e.criteria);
    const evidenceOk = (rid: string) => {
      const c = latestEval.get(rid) as { kind: string; result: string }[] | undefined;
      return !!c && !c.some((x) => x.kind === 'EVIDENCE_PRESENT' && x.result === 'FAIL');
    };
    const inspections = records.filter((r) => r.inspection);
    const submitted = inspections.filter((r) => r.inspection!.submittedAt);
    const batches = inspections.flatMap((r) => r.inspection!.syncBatches);
    const conflicts = batches.reduce((n, b) => n + ((b.results as { status: string }[] | null) ?? []).filter((x) => x.status === 'CONFLICT').length, 0);
    const completed = records.filter((r) => r.executionStatus === 'COMPLETED');
    const decisive = new Set(['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL']);
    const outcomes: Record<string, number> = {};
    for (const r of records) { const c = r.assessments[0]?.classification; if (c) outcomes[c] = (outcomes[c] ?? 0) + 1; }
    const verificationSeconds = submitted.flatMap((r) => {
      const first = [...r.assessments].reverse().find((a) => a.createdAt >= r.inspection!.submittedAt!);
      return first ? [Math.max(0, (first.createdAt.getTime() - r.inspection!.submittedAt!.getTime()) / 1000)] : [];
    });
    const finalized = records.filter((r) => r.sealedAt);
    return {
      recommendations: { approved: approved.length, withWorkOrder: withWo.length, duplicateWorkOrders },
      automaticRequests: { created: auto.filter((w) => w.status === 'CREATED' || w.status === 'LINKED').length, failed: auto.filter((w) => w.status === 'FAILED').length },
      inspections: { issued: inspections.length, submitted: submitted.length, evidenceComplete: submitted.filter((r) => evidenceOk(r.id)).length },
      sync: { batches: batches.length, items: batches.reduce((n, b) => n + b.itemCount, 0), applied: batches.reduce((n, b) => n + b.applied, 0), replayed: batches.reduce((n, b) => n + b.replayed, 0), rejected: batches.reduce((n, b) => n + b.rejected, 0) - conflicts, conflicts },
      records: {
        workCompleted: completed.length,
        withPrePost: completed.filter((r) => hasPhase(r.id, 'PRE') && hasPhase(r.id, 'POST')).length,
        withSufficientEvidence: completed.filter((r) => decisive.has(r.assessments[0]?.classification ?? '')).length,
        finalized: finalized.length,
        finalizedWithCompleteEvidence: finalized.filter((r) => evidenceOk(r.id) && !r.exceptions.some((x) => x.category === 'MISSING_EVIDENCE' || x.category === 'MISSING_MEASUREMENT')).length,
      },
      outcomes,
      verificationSeconds,
    };
  }
}

function checkTargets(t: Record<string, unknown>) {
  for (const [k, v] of Object.entries(t)) {
    const x = v as { target?: unknown; comparator?: unknown; agreedBy?: unknown };
    if (typeof x?.target !== 'number' || !Number.isFinite(x.target) || (x.comparator !== 'GTE' && x.comparator !== 'LTE') || typeof x.agreedBy !== 'string' || x.agreedBy.trim().length < 3) {
      throw new BadRequestException(`KPI target ${k}: needs {target: number, comparator: GTE|LTE, agreedBy: who agreed it}`);
    }
  }
}
