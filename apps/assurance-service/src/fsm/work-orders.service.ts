import type { MaintenanceProcedure } from '@tscrm/assurance-contracts';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  FSM_JOB_STATUSES,
  WORK_ORDER_REQUEST_STATUSES,
  canonicalJson,
  type FsmIntegrationSettingsDocument,
  type MaintenancePriority,
  type RecommendationOutcome,
  type WorkOrderFollowUp,
  type WorkOrderRequestStatus,
} from '@tscrm/assurance-contracts';
import {
  checkFsmSettings,
  coveringWorkOrder,
  fsmJobOpen,
  fsmPriority,
  fsmPriorityRaise,
  fsmWorkPhase,
  idempotencyTag,
  requestTransitionAllowed,
  retryDelaySeconds,
  sha256Hex,
  statusConsequence,
  syncChanges,
  workAllowed,
  workflowFor,
  workOrderContent,
  type CoverReason,
  type OpenWork,
  type SyncChange,
  type SyncedJob,
  type WorkOrderContent,
} from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient, type DomainEvent, type Principal } from '@tscrm/service-kit';
import { appendRecommendationEvent } from '../recommendations/recommendation-history';
import { RecordStatusService, systemPrincipal } from '../records/record-status';
import { RecordsService } from '../records/records.service';
import { FsmAdapter, FsmError, type FsmJob } from './fsm.adapter';
import { verifyFsmToken } from './fsm-token';
import { appendWorkOrderEvent, FSM_SYNC_ACTOR, FSM_WORKFLOW_ACTOR, workOrderHistoryIntegrity, type WorkOrderEventSource, type WorkOrderEventType } from './work-order-history';

type Tx = Prisma.TransactionClient;

/** Who may start, approve, retry and cancel work-order creation, and decide a follow-up (brief §12.2: supervisor or facility manager). */
export const WORK_ORDER_ROLES = ['MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER'] as const;

/** Platform settings (not engineering values): how often and how persistently the FSM is called. */
const num = (k: string, d: number) => {
  const v = Number(process.env[k]);
  return Number.isFinite(v) && v >= 0 ? v : d;
};
export const FSM_TIMING = {
  syncSeconds: num('FSM_SYNC_SECONDS', 120),
  retryBaseSeconds: num('FSM_RETRY_BASE_SECONDS', 30),
  retryMaxSeconds: num('FSM_RETRY_MAX_SECONDS', 1800),
  maxAttempts: num('FSM_MAX_ATTEMPTS', 8),
  /** A claimed attempt holds the request this long, so two workers never call the FSM for it at once. */
  leaseSeconds: num('FSM_ATTEMPT_LEASE_SECONDS', 300),
};

interface WorkOrderCtx {
  asset: { id: string; tag: string; name: string; fsmEquipmentId: string; status: string; equipmentType: string; equipmentTypeName: string };
  facility: { id: string; code: string; name: string; customerId: string | null; addressId: string | null };
  component: { id: string; name: string; type: string } | null;
}
interface AnomalyCtx {
  id: string; severity: string | null; anomalyType: string | null; explanation: string | null; observed: unknown; raisedAt: string | null; recommendedAction: string | null;
}
type Basis = {
  condition?: { recommendedAction?: string | null };
  requirement?: { key: string; title: string; version: string | number; requiredEvidence?: string[] } | null;
  sources?: { referenceKey: string; title: string | null; status: string }[];
} | null;

const LINK_SELECT = {
  id: true, fsm: true, fsmJobId: true, fsmJobNumber: true, fsmStatus: true, fsmPriority: true, assignedToId: true, assignedToName: true, crewUserIds: true,
  scheduledStart: true, scheduledEnd: true, fsmCompletedAt: true, lastSyncedAt: true, closedAt: true, followUpRequired: true, followUpDecision: true,
  followUpBy: true, followUpAt: true, followUpComment: true, syncFailures: true, lastSyncError: true, kind: true, recommendationId: true, anomalyId: true,
  requestId: true, assuranceRecordId: true, createdAt: true,
} satisfies Prisma.FsmWorkOrderLinkSelect;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

@Injectable()
export class WorkOrdersService {
  private readonly log = new Logger('WorkOrders');

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly client: ServiceClient,
    private readonly records: RecordsService,
    private readonly status: RecordStatusService,
    private readonly fsm: FsmAdapter,
  ) {}

  // ================================================================== settings

  async activeSettings(companyId: string): Promise<{ id: string; version: number; document: FsmIntegrationSettingsDocument } | null> {
    const s = await this.prisma.fsmIntegrationSettings.findFirst({ where: { companyId }, orderBy: { version: 'desc' } });
    return s ? { id: s.id, version: s.version, document: s.document as unknown as FsmIntegrationSettingsDocument } : null;
  }

  async settingsVersions(p: Principal) {
    const versions = await this.prisma.fsmIntegrationSettings.findMany({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, take: 50 });
    return { active: versions[0] ?? null, versions, connection: this.fsm.configured() };
  }

  async setSettings(p: Principal, document: unknown, changeNote: string) {
    const issues = checkFsmSettings(document);
    if (issues.length) throw new UnprocessableEntityException({ message: 'The FSM integration settings are not valid', issues });
    if (!changeNote || changeNote.trim().length < 10) throw new BadRequestException('A settings change needs a note (10 characters or more) saying why');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fsm_integration_settings:${p.companyId}`}))`;
      const last = await tx.fsmIntegrationSettings.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, select: { version: true } });
      return tx.fsmIntegrationSettings.create({
        data: { companyId: p.companyId, version: (last?.version ?? 0) + 1, document: document as Prisma.InputJsonValue, changeNote: changeNote.trim(), createdBy: p.id },
      });
    });
  }

  // ================================================================== workflow start

  /**
   * An approved recommendation starts the tenant's workflow (brief §12.2): AUTOMATIC creates the
   * work order now, APPROVAL asks a supervisor or facility manager, MANUAL waits for a person.
   * Redelivery of the event is harmless: a recommendation that already has a request is skipped.
   */
  async onRecommendationDecided(e: DomainEvent): Promise<void> {
    const d = e.data as { recommendationId: string; decision: string };
    if (d.decision !== 'APPROVED') return;
    const companyId = e.companyid;
    const settings = await this.activeSettings(companyId);
    const rec = await this.prisma.maintenanceRecommendation.findFirst({ where: { id: d.recommendationId, companyId } });
    if (!rec) return;
    const wf = workflowFor(settings?.document ?? null, rec.outcome as RecommendationOutcome);
    if (!wf || wf.workflow === 'MANUAL') return;
    if (!workAllowed({ status: rec.status, outcome: rec.outcome as RecommendationOutcome, requirementVersionId: rec.requirementVersionId }).ok) return;
    if (await this.prisma.workOrderRequest.findFirst({ where: { recommendationId: rec.id }, select: { id: true } })) return;
    const request = await this.prisma.$transaction((tx) =>
      this.createRequest(tx, companyId, rec, { workflow: wf.workflow, status: wf.workflow === 'AUTOMATIC' ? 'QUEUED' : 'PENDING_APPROVAL', settingsId: settings!.id, actorId: FSM_WORKFLOW_ACTOR, source: 'SYSTEM', reason: wf.reason, causationId: e.id }),
    );
    if (request.status === 'QUEUED') await this.attemptSafely(companyId, request.id);
  }

  /** A person starts work-order creation from an approved recommendation (Workflow C, or B awaiting a second person). */
  async requestCreation(p: Principal, recommendationId: string, comment?: string) {
    const settings = await this.activeSettings(p.companyId);
    if (!settings?.document.enabled) throw new ConflictException('The FSM integration is off for this organisation: a facility manager turns it on in the FSM settings');
    const rec = await this.prisma.maintenanceRecommendation.findFirst({ where: { id: recommendationId, companyId: p.companyId } });
    if (!rec) throw new NotFoundException('Recommendation not found');
    await this.assertEligible(rec);
    const wf = workflowFor(settings.document, rec.outcome as RecommendationOutcome);
    if (!wf) throw new ConflictException('This recommendation needs no work order');
    const status: WorkOrderRequestStatus = wf.workflow === 'APPROVAL' ? 'PENDING_APPROVAL' : 'QUEUED';
    const request = await this.prisma.$transaction(async (tx) => {
      const inFlight = await tx.workOrderRequest.findFirst({ where: { recommendationId: rec.id, status: { in: ['PENDING_APPROVAL', 'QUEUED', 'FAILED'] } } });
      if (inFlight) throw new ConflictException(`A work-order request is already ${inFlight.status} for this recommendation`);
      return this.createRequest(tx, p.companyId, rec, { workflow: wf.workflow, status, settingsId: settings.id, actorId: p.id, source: 'USER', reason: wf.reason, comment, roles: [...p.roles] });
    });
    if (request.status === 'QUEUED') await this.attemptSafely(p.companyId, request.id);
    return this.request(p, request.id);
  }

  /** Workflow B: a supervisor or facility manager, not the requester, approves or rejects the creation. */
  async decideRequest(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    if (decision === 'REJECTED' && (!comment || comment.trim().length < 10)) throw new BadRequestException('A rejection needs a comment (10 characters or more) saying why');
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await this.lockRequest(tx, p.companyId, id);
      if (r.status !== 'PENDING_APPROVAL') throw new ConflictException(`Request is ${r.status}`);
      if (r.requestedBy === p.id) throw new ForbiddenException('The person who asked for the work order may not approve it');
      const to: WorkOrderRequestStatus = decision === 'APPROVED' ? 'QUEUED' : 'REJECTED';
      const now = new Date();
      const updated = await tx.workOrderRequest.update({ where: { id }, data: { status: to, decidedBy: p.id, decidedAt: now, decisionComment: comment?.trim() || null, nextAttemptAt: null } });
      await appendWorkOrderEvent(tx, p.companyId, id, { eventType: decision === 'APPROVED' ? 'APPROVED' : 'REJECTED', source: 'USER', actorId: p.id, fromStatus: r.status, toStatus: to, payload: { comment: comment?.trim() || null, roles: [...p.roles] } });
      return updated;
    });
    if (out.status === 'QUEUED') await this.attemptSafely(p.companyId, id);
    return this.request(p, id);
  }

  /** A failed creation is tried again with the same idempotency key, record and frozen content. */
  async retry(p: Principal, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lockRequest(tx, p.companyId, id);
      if (!requestTransitionAllowed(r.status as WorkOrderRequestStatus, 'QUEUED') || r.status !== 'FAILED') throw new ConflictException(`Request is ${r.status}: only a failed creation is retried`);
      await tx.workOrderRequest.update({ where: { id }, data: { status: 'QUEUED', nextAttemptAt: null } });
      await appendWorkOrderEvent(tx, p.companyId, id, { eventType: 'RETRY_REQUESTED', source: 'USER', actorId: p.id, fromStatus: 'FAILED', toStatus: 'QUEUED', payload: { roles: [...p.roles] } });
    });
    await this.attemptSafely(p.companyId, id);
    return this.request(p, id);
  }

  async cancel(p: Principal, id: string, comment: string) {
    if (!comment || comment.trim().length < 10) throw new BadRequestException('Say why the creation is cancelled (10 characters or more)');
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lockRequest(tx, p.companyId, id);
      if (!requestTransitionAllowed(r.status as WorkOrderRequestStatus, 'CANCELLED')) throw new ConflictException(`Request is ${r.status}`);
      if (r.status === 'QUEUED' && r.nextAttemptAt && r.nextAttemptAt > new Date() && r.attempts === 0) {
        // A first attempt may be calling the FSM right now; cancelling then could leave a job behind.
        throw new ConflictException('A creation attempt is in progress: wait for its result');
      }
      await tx.workOrderRequest.update({ where: { id }, data: { status: 'CANCELLED', nextAttemptAt: null } });
      await appendWorkOrderEvent(tx, p.companyId, id, { eventType: 'CANCELLED', source: 'USER', actorId: p.id, fromStatus: r.status, toStatus: 'CANCELLED', payload: { comment: comment.trim(), roles: [...p.roles] } });
    });
    return this.request(p, id);
  }

  // ================================================================== creation attempt

  /** Runs one attempt and never throws: the request records the failure and the scheduler retries. */
  async attemptSafely(companyId: string, requestId: string): Promise<void> {
    // Without a configured connection a request stays QUEUED, unattempted, until the FSM is configured.
    if (!this.fsm.configured().ok) return;
    try {
      await this.attempt(companyId, requestId);
    } catch (e) {
      this.log.error(`work-order request ${requestId}: ${(e as Error).message}`);
    }
  }

  /** Queued requests whose next attempt is due (the scheduler). */
  async processDue(limit = 20): Promise<number> {
    if (!this.fsm.configured().ok) return 0;
    const due = await this.prisma.workOrderRequest.findMany({
      where: { status: 'QUEUED', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, companyId: true },
    });
    for (const r of due) await this.attemptSafely(r.companyId, r.id);
    return due.length;
  }

  /**
   * One creation attempt (brief §12.3): claim the request; if an open work order already covers
   * the condition, link to it; otherwise issue the assurance record and freeze the job content
   * (first attempt only), look for a job the FSM already has with the request's tag, and create
   * one if there is none. A failure the FSM may accept later is retried with back-off; any other
   * failure waits for a person.
   */
  async attempt(companyId: string, requestId: string): Promise<'CREATED' | 'LINKED' | 'RETRY' | 'FAILED' | 'SKIPPED' | 'DEFERRED'> {
    const claim = await this.prisma.$transaction(async (tx) => {
      const r = await this.lockRequest(tx, companyId, requestId);
      const now = new Date();
      if (r.status !== 'QUEUED' || (r.nextAttemptAt && r.nextAttemptAt > now)) return { kind: 'SKIPPED' as const };
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work-order:${companyId}:${r.assetId}`}))`;
      const rec = await tx.maintenanceRecommendation.findFirstOrThrow({ where: { id: r.recommendationId }, include: { requirementVersion: { select: { requirementId: true } } } });
      const requirementId = rec.requirementVersion?.requirementId ?? null;
      const cover = coveringWorkOrder({ recommendationId: rec.id, anomalyId: r.anomalyId, assetId: r.assetId, requirementId }, await this.openWork(tx, companyId, r.assetId));
      if (cover) {
        await this.markCovered(tx, r, rec, cover.link.linkId, cover.reason, now);
        return { kind: 'LINKED' as const, linkId: cover.link.linkId, priority: rec.priority as MaintenancePriority };
      }
      // An earlier request for the same condition goes first; this one then links to its work order.
      const earlier = requirementId
        ? await tx.workOrderRequest.findFirst({
            where: { companyId, assetId: r.assetId, id: { not: r.id }, status: { in: ['QUEUED', 'FAILED'] }, createdAt: { lt: r.createdAt }, recommendation: { requirementVersion: { requirementId } } },
            select: { id: true },
          })
        : null;
      if (earlier) {
        await tx.workOrderRequest.update({ where: { id: r.id }, data: { nextAttemptAt: new Date(now.getTime() + FSM_TIMING.retryBaseSeconds * 1000) } });
        return { kind: 'DEFERRED' as const };
      }
      await tx.workOrderRequest.update({ where: { id: r.id }, data: { nextAttemptAt: new Date(now.getTime() + FSM_TIMING.leaseSeconds * 1000) } });
      return { kind: 'CLAIMED' as const, request: r, rec };
    });
    if (claim.kind === 'SKIPPED' || claim.kind === 'DEFERRED') return claim.kind;
    if (claim.kind === 'LINKED') {
      await this.raiseCoveringPriority(companyId, claim.linkId, claim.priority, requestId);
      return 'LINKED';
    }

    const { request, rec } = claim;
    const settings = await this.activeSettings(companyId);
    try {
      if (!settings?.document.enabled) throw new FsmError('The FSM integration is off for this organisation', false);
      const prepared = await this.prepare(companyId, request, rec);
      const ctx = prepared.ctx;
      if (!ctx.facility.customerId) {
        throw new FsmError(`Facility ${ctx.facility.code} names no FSM customer: set the facility's FSM customer before work orders can be created`, false);
      }
      const fsmCompanyId = settings.document.fsmCompanyId;
      const tag = idempotencyTag(request.idempotencyKey);
      let job = await this.fsm.findJobByTag(fsmCompanyId, ctx.asset.fsmEquipmentId, tag);
      const found = !!job;
      if (!job) {
        const loc = await this.fsm.location(fsmCompanyId, ctx.facility.customerId, ctx.facility.addressId);
        job = await this.fsm.createJob(fsmCompanyId, {
          customerId: ctx.facility.customerId,
          customerName: loc.customerName,
          serviceAddress: loc.serviceAddress,
          ...(loc.serviceCity ? { serviceCity: loc.serviceCity } : {}),
          ...(loc.serviceState ? { serviceState: loc.serviceState } : {}),
          ...(loc.serviceZip ? { serviceZip: loc.serviceZip } : {}),
          ...(settings.document.jobTypeId ? { jobTypeId: settings.document.jobTypeId } : {}),
          title: prepared.content.title,
          description: prepared.content.description,
          priority: prepared.content.priority,
          equipmentId: ctx.asset.fsmEquipmentId,
          tags: prepared.content.tags,
          internalNotes: `Created by HVACtor Maintenance Assurance for record ${prepared.recordNumber} (request ${request.id}). Assignment and scheduling are done here in the FSM.`,
        });
      }
      await this.created(companyId, request.id, prepared.recordId, job, found);
      return 'CREATED';
    } catch (e) {
      return this.failed(companyId, request.id, e);
    }
  }

  /** Record and frozen content for the attempt: issued and frozen on the first attempt, reused after. */
  private async prepare(companyId: string, request: Prisma.WorkOrderRequestGetPayload<object>, rec: Prisma.MaintenanceRecommendationGetPayload<object>) {
    const ctx = await this.client.call<WorkOrderCtx>('asset-service', `/v1/internal/assets/${encodeURIComponent(rec.assetId)}/work-order-context`, {
      companyId, query: { componentId: rec.componentId ?? undefined },
    });
    if (request.assuranceRecordId && request.content) {
      const record = await this.prisma.assuranceRecord.findUniqueOrThrow({ where: { id: request.assuranceRecordId }, select: { id: true, recordNumber: true } });
      return { ctx, recordId: record.id, recordNumber: record.recordNumber, content: request.content as unknown as WorkOrderContent };
    }
    const requirementVersion = rec.requirementVersionId ? await this.prisma.maintenanceRequirementVersion.findUnique({ where: { id: rec.requirementVersionId } }) : null;
    if (!requirementVersion) throw new FsmError('No maintenance requirement says what the work is', false);
    // A record of this recommendation that no work order uses yet, and work has not started on, is reused.
    const reusable = request.assuranceRecordId
      ? null
      : await this.prisma.assuranceRecord.findFirst({
          where: { recommendationId: rec.id, executionStatus: 'NOT_STARTED', assuranceStatus: { not: 'CANCELLED' }, workOrderLinks: { none: {} } },
          orderBy: { createdAt: 'desc' },
        });
    let ready: Awaited<ReturnType<RecordsService['readiness']>> | null = null;
    if (!request.assuranceRecordId && !reusable) {
      try {
        ready = await this.records.readiness(companyId, { assetId: rec.assetId, requirementVersion });
      } catch (e) {
        if (e instanceof ConflictException) {
          const body = e.getResponse() as { message?: string; gaps?: { message?: string }[] };
          throw new FsmError(`${body.message ?? e.message}${body.gaps?.length ? `: ${body.gaps.map((g) => g.message).filter(Boolean).join('; ')}` : ''}`, false);
        }
        throw e;
      }
    }
    const anomaly = rec.anomalyId ? await this.client.call<AnomalyCtx>('monitoring-service', `/v1/internal/anomalies/${encodeURIComponent(rec.anomalyId)}`, { companyId }) : null;
    const basis = rec.basis as Basis;

    return this.prisma.$transaction(async (tx) => {
      const r = await this.lockRequest(tx, companyId, request.id);
      let recordId = r.assuranceRecordId ?? reusable?.id ?? null;
      let issued = false;
      if (!recordId) {
        const sys = systemPrincipal(companyId);
        const record = await this.records.openRecord(tx, sys, { id: rec.id, assetId: rec.assetId, triggerKind: rec.triggerKind, requirementVersionId: requirementVersion.id }, ready!, { workOrderRequestId: r.id });
        recordId = record.id;
        issued = true;
      }
      const record = await tx.assuranceRecord.findUniqueOrThrow({
        where: { id: recordId },
        include: { procedureVersion: { include: { procedure: true } }, requirementVersion: { include: { requirement: true } } },
      });
      const procDoc = record.procedureVersion.document as { title?: string; procedureKey?: string } | null;
      const reqDoc = record.requirementVersion.document as { title?: string; requiredEvidence?: string[] } | null;
      const content = workOrderContent({
        idempotencyKey: r.idempotencyKey,
        recordNumber: record.recordNumber,
        recordUrl: assuranceRecordUrl(record.id),
        recommendation: { id: rec.id, title: rec.title, outcome: rec.outcome as RecommendationOutcome, priority: rec.priority as MaintenancePriority, dueBy: iso(rec.dueBy), explanation: rec.explanation },
        anomaly: anomaly ? { id: anomaly.id, severity: anomaly.severity, anomalyType: anomaly.anomalyType, explanation: anomaly.explanation, observed: anomaly.observed, detectedAt: anomaly.raisedAt } : null,
        facility: { code: ctx.facility.code, name: ctx.facility.name },
        asset: { tag: ctx.asset.tag, name: ctx.asset.name, equipmentType: ctx.asset.equipmentTypeName || ctx.asset.equipmentType },
        component: ctx.component ? { name: ctx.component.name, type: ctx.component.type } : null,
        recommendedAction: basis?.condition?.recommendedAction ?? anomaly?.recommendedAction ?? null,
        requirement: { key: record.requirementVersion.requirement.requirementKey, title: reqDoc?.title ?? record.requirementVersion.requirement.title, version: record.requirementVersion.version },
        procedure: { key: record.procedureVersion.procedure.procedureKey, title: procDoc?.title ?? record.procedureVersion.procedure.title, version: record.procedureVersion.version, status: record.procedureVersion.status },
        requiredEvidence: reqDoc?.requiredEvidence ?? basis?.requirement?.requiredEvidence ?? [],
        knowledgeReferences: (basis?.sources ?? []).map((s) => ({ referenceKey: s.referenceKey, title: s.title, status: s.status })),
      });
      const frozen = r.content ? (r.content as unknown as WorkOrderContent) : content;
      if (!r.content || !r.assuranceRecordId) {
        await tx.workOrderRequest.update({
          where: { id: r.id },
          data: {
            assuranceRecordId: recordId,
            ...(r.content ? {} : { content: content as unknown as Prisma.InputJsonValue, contentSha256: sha256Hex(canonicalJson(content)) }),
          },
        });
        await appendWorkOrderEvent(tx, companyId, r.id, {
          eventType: 'RECORD_ISSUED', source: 'SYSTEM', actorId: FSM_WORKFLOW_ACTOR,
          payload: { recordId, recordNumber: record.recordNumber, issued, procedureKey: record.procedureVersion.procedure.procedureKey, procedureVersion: record.procedureVersion.version, contentSha256: sha256Hex(canonicalJson(frozen)) },
        });
      }
      return { ctx, recordId, recordNumber: record.recordNumber, content: frozen };
    });
  }

  private async created(companyId: string, requestId: string, recordId: string, job: FsmJob, found: boolean) {
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lockRequest(tx, companyId, requestId);
      if (r.status !== 'QUEUED') throw new ConflictException(`Request became ${r.status} during the attempt`);
      const rec = await tx.maintenanceRecommendation.findFirstOrThrow({ where: { id: r.recommendationId } });
      const now = new Date();
      const status = (FSM_JOB_STATUSES as readonly string[]).includes(job.status) ? job.status : null;
      const link = await tx.fsmWorkOrderLink.create({
        data: {
          companyId, assuranceRecordId: recordId, fsm: 'HVACTOR', fsmJobId: job.id, fsmJobNumber: job.jobNumber, fsmStatus: status, lastSyncedAt: now,
          idempotencyKey: r.idempotencyKey, recommendationId: rec.id, anomalyId: rec.anomalyId, requestId: r.id, kind: 'CREATED',
          fsmPriority: job.priority, assignedToId: job.assignedToId, assignedToName: job.assignedToName, crewUserIds: job.crewUserIds,
          scheduledStart: job.scheduledStart ? new Date(job.scheduledStart) : null, scheduledEnd: job.scheduledEnd ? new Date(job.scheduledEnd) : null,
          fsmCompletedAt: job.completedAt ? new Date(job.completedAt) : null,
          nextSyncAt: new Date(now.getTime() + FSM_TIMING.syncSeconds * 1000),
        },
      });
      await tx.workOrderRequest.update({ where: { id: r.id }, data: { status: 'CREATED', attempts: r.attempts + 1, nextAttemptAt: null, lastError: null } });
      await appendWorkOrderEvent(tx, companyId, r.id, {
        eventType: found ? 'FOUND_EXISTING' : 'CREATED', source: 'CREATE', actorId: FSM_WORKFLOW_ACTOR, linkId: link.id, fromStatus: 'QUEUED', toStatus: 'CREATED',
        payload: { fsmJobId: job.id, fsmJobNumber: job.jobNumber, fsmStatus: job.status, fsmPriority: job.priority, attempt: r.attempts + 1, foundByTag: found },
      });
      await this.recommendationCovered(tx, rec, { linkId: link.id, fsmJobNumber: job.jobNumber, kind: 'CREATED', requestId: r.id });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.WorkOrderCreated, module: 'fsm-integration', companyId, subject: recordId, correlationId: recordId,
        data: {
          recommendationId: rec.id, assuranceRecordId: recordId, fsm: 'HVACTOR', fsmJobId: job.id, fsmJobNumber: job.jobNumber, fsmWorkOrderId: null,
          requestId: r.id, linkId: link.id, assetId: rec.assetId, anomalyId: rec.anomalyId, kind: 'CREATED', coverReason: null, workflow: r.workflow,
          ...(status ? { fsmStatus: status } : {}), fsmPriority: job.priority,
        },
      });
    });
  }

  private async failed(companyId: string, requestId: string, e: unknown): Promise<'RETRY' | 'FAILED'> {
    const retryable = e instanceof FsmError ? e.retryable : !(e instanceof HttpException && e.getStatus() < 500);
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
    return this.prisma.$transaction(async (tx) => {
      const r = await this.lockRequest(tx, companyId, requestId);
      if (r.status !== 'QUEUED') return 'FAILED' as const;
      const attempts = r.attempts + 1;
      const giveUp = !retryable || attempts >= FSM_TIMING.maxAttempts;
      const next = giveUp ? null : new Date(Date.now() + retryDelaySeconds(attempts, FSM_TIMING.retryBaseSeconds, FSM_TIMING.retryMaxSeconds) * 1000);
      await tx.workOrderRequest.update({ where: { id: r.id }, data: { attempts, lastError: message, nextAttemptAt: next, ...(giveUp ? { status: 'FAILED' } : {}) } });
      await appendWorkOrderEvent(tx, companyId, r.id, {
        eventType: giveUp ? 'FAILED' : 'ATTEMPT_FAILED', source: 'CREATE', actorId: FSM_WORKFLOW_ACTOR, fromStatus: 'QUEUED', toStatus: giveUp ? 'FAILED' : 'QUEUED',
        payload: { attempt: attempts, retryable, error: message, nextAttemptAt: iso(next), status: e instanceof FsmError ? e.status : null },
      });
      return giveUp ? ('FAILED' as const) : ('RETRY' as const);
    });
  }

  /** The request links to the open work order already covering the condition: no second job is made. */
  private async markCovered(tx: Tx, r: Prisma.WorkOrderRequestGetPayload<object>, rec: Prisma.MaintenanceRecommendationGetPayload<object>, linkId: string, reason: CoverReason, at: Date) {
    const link = await tx.fsmWorkOrderLink.findUniqueOrThrow({ where: { id: linkId } });
    await tx.workOrderRequest.update({ where: { id: r.id }, data: { status: 'LINKED', coveredByLinkId: linkId, coverReason: reason, nextAttemptAt: null } });
    await appendWorkOrderEvent(tx, r.companyId, r.id, {
      eventType: 'COVERED_BY_EXISTING', source: 'SYSTEM', actorId: FSM_WORKFLOW_ACTOR, linkId, fromStatus: r.status, toStatus: 'LINKED', occurredAt: at,
      payload: { reason, fsmJobId: link.fsmJobId, fsmJobNumber: link.fsmJobNumber, fsmStatus: link.fsmStatus, coveringRecommendationId: link.recommendationId },
    });
    await this.recommendationCovered(tx, rec, { linkId, fsmJobNumber: link.fsmJobNumber, kind: 'COVERED', requestId: r.id, reason });
    await this.outbox.add(tx, {
      type: EVENT_TYPES.WorkOrderCreated, module: 'fsm-integration', companyId: r.companyId, subject: link.assuranceRecordId, correlationId: link.assuranceRecordId,
      data: {
        recommendationId: rec.id, assuranceRecordId: link.assuranceRecordId, fsm: link.fsm, fsmJobId: link.fsmJobId, fsmJobNumber: link.fsmJobNumber, fsmWorkOrderId: link.fsmWorkOrderId,
        requestId: r.id, linkId, assetId: rec.assetId, anomalyId: rec.anomalyId, kind: 'COVERED', coverReason: reason, workflow: r.workflow,
        ...(link.fsmStatus ? { fsmStatus: link.fsmStatus } : {}), fsmPriority: link.fsmPriority,
      },
    });
  }

  /** A later, more urgent recommendation may raise the covering job's priority in the FSM, never lower it. */
  private async raiseCoveringPriority(companyId: string, linkId: string, priority: MaintenancePriority, requestId: string) {
    const link = await this.prisma.fsmWorkOrderLink.findUnique({ where: { id: linkId } });
    if (!link) return;
    const to = fsmPriorityRaise(link.fsmPriority, fsmPriority(priority));
    if (!to) return;
    const settings = await this.activeSettings(companyId);
    if (!settings?.document.enabled) return;
    try {
      await this.fsm.updatePriority(settings.document.fsmCompanyId, link.fsmJobId, to);
      await this.prisma.$transaction(async (tx) => {
        await tx.fsmWorkOrderLink.update({ where: { id: linkId }, data: { fsmPriority: to } });
        await appendWorkOrderEvent(tx, companyId, requestId, { eventType: 'PRIORITY_RAISED', source: 'SYSTEM', actorId: FSM_WORKFLOW_ACTOR, linkId, payload: { from: link.fsmPriority, to, fsmJobNumber: link.fsmJobNumber } });
      });
    } catch (e) {
      await this.prisma.$transaction((tx) =>
        appendWorkOrderEvent(tx, companyId, requestId, { eventType: 'SYNC_FAILED', source: 'SYSTEM', actorId: FSM_WORKFLOW_ACTOR, linkId, payload: { action: 'raise priority', to, error: (e as Error).message.slice(0, 500) } }),
      );
    }
  }

  /** The recommendation is now addressed by a work order (brief §14.1 "Work order created"). */
  private async recommendationCovered(tx: Tx, rec: Prisma.MaintenanceRecommendationGetPayload<object>, o: { linkId: string; fsmJobNumber: string | null; kind: string; requestId: string; reason?: string }) {
    const toCreated = rec.status === 'APPROVED';
    if (toCreated) await tx.maintenanceRecommendation.update({ where: { id: rec.id }, data: { status: 'WORK_ORDER_CREATED' } });
    await appendRecommendationEvent(tx, rec.companyId, rec.id, {
      eventType: 'WORK_ORDER_CREATED', fromStatus: rec.status, toStatus: toCreated ? 'WORK_ORDER_CREATED' : rec.status, actorId: FSM_WORKFLOW_ACTOR,
      payload: { linkId: o.linkId, fsmJobNumber: o.fsmJobNumber, kind: o.kind, requestId: o.requestId, reason: o.reason ?? null },
    });
  }

  // ================================================================== link an existing FSM job

  /** A person links a job already made in the FSM: checked to be for the same equipment and still open. */
  async linkExisting(p: Principal, recommendationId: string, fsmJobId: string, comment: string) {
    if (!comment || comment.trim().length < 10) throw new BadRequestException('Say why this FSM job is the work for the recommendation (10 characters or more)');
    const settings = await this.activeSettings(p.companyId);
    if (!settings?.document.enabled) throw new ConflictException('The FSM integration is off for this organisation');
    const rec = await this.prisma.maintenanceRecommendation.findFirst({ where: { id: recommendationId, companyId: p.companyId } });
    if (!rec) throw new NotFoundException('Recommendation not found');
    await this.assertEligible(rec);
    if (await this.prisma.fsmWorkOrderLink.findFirst({ where: { companyId: p.companyId, fsm: 'HVACTOR', fsmJobId } })) throw new ConflictException('That FSM job is already linked');
    const ctx = await this.client.call<WorkOrderCtx>('asset-service', `/v1/internal/assets/${encodeURIComponent(rec.assetId)}/work-order-context`, { companyId: p.companyId });
    let job: FsmJob | null;
    try {
      job = await this.fsm.getJob(settings.document.fsmCompanyId, fsmJobId);
    } catch (e) {
      throw new HttpException({ message: (e as Error).message, code: 'FSM_UNAVAILABLE' }, 502);
    }
    if (!job) throw new NotFoundException('The FSM has no such job');
    if (job.equipmentId !== ctx.asset.fsmEquipmentId) throw new UnprocessableEntityException(`FSM job ${job.jobNumber ?? job.id} is for other equipment, not ${ctx.asset.tag}`);
    if (!fsmJobOpen(job.status)) throw new ConflictException(`FSM job ${job.jobNumber ?? job.id} is ${job.status}: link an open job`);
    const requirementVersion = rec.requirementVersionId ? await this.prisma.maintenanceRequirementVersion.findUnique({ where: { id: rec.requirementVersionId } }) : null;
    if (!requirementVersion) throw new ConflictException('No maintenance requirement says what the work is');
    const reusable = await this.prisma.assuranceRecord.findFirst({ where: { recommendationId: rec.id, executionStatus: 'NOT_STARTED', assuranceStatus: { not: 'CANCELLED' }, workOrderLinks: { none: {} } } });
    const ready = reusable ? null : await this.records.readiness(p.companyId, { assetId: rec.assetId, requirementVersion });

    const linkId = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work-order:${p.companyId}:${rec.assetId}`}))`;
      const inFlight = await tx.workOrderRequest.findFirst({ where: { recommendationId: rec.id, status: { in: ['PENDING_APPROVAL', 'QUEUED', 'FAILED'] } } });
      if (inFlight) throw new ConflictException(`A work-order request is already ${inFlight.status} for this recommendation: cancel it first`);
      const recordId = reusable?.id ?? (await this.records.openRecord(tx, p, { id: rec.id, assetId: rec.assetId, triggerKind: rec.triggerKind, requirementVersionId: requirementVersion.id }, ready!, { linkedFsmJobId: job.id })).id;
      const content = { linkedExisting: { fsmJobId: job.id, fsmJobNumber: job.jobNumber, title: job.title }, comment: comment.trim() };
      const now = new Date();
      const request = await tx.workOrderRequest.create({
        data: {
          companyId: p.companyId, recommendationId: rec.id, assetId: rec.assetId, anomalyId: rec.anomalyId, workflow: 'MANUAL', status: 'CREATED', settingsId: settings.id,
          requestedBy: p.id, requestedAt: now, idempotencyKey: `link:${p.companyId}:${job.id}`, attempts: 0, assuranceRecordId: recordId,
          content: content as unknown as Prisma.InputJsonValue, contentSha256: sha256Hex(canonicalJson(content)),
        },
      });
      const status = (FSM_JOB_STATUSES as readonly string[]).includes(job.status) ? job.status : null;
      const link = await tx.fsmWorkOrderLink.create({
        data: {
          companyId: p.companyId, assuranceRecordId: recordId, fsm: 'HVACTOR', fsmJobId: job.id, fsmJobNumber: job.jobNumber, fsmStatus: status, lastSyncedAt: now,
          idempotencyKey: request.idempotencyKey, recommendationId: rec.id, anomalyId: rec.anomalyId, requestId: request.id, kind: 'LINKED_EXISTING',
          fsmPriority: job.priority, assignedToId: job.assignedToId, assignedToName: job.assignedToName, crewUserIds: job.crewUserIds,
          scheduledStart: job.scheduledStart ? new Date(job.scheduledStart) : null, scheduledEnd: job.scheduledEnd ? new Date(job.scheduledEnd) : null,
          nextSyncAt: new Date(now.getTime() + FSM_TIMING.syncSeconds * 1000),
        },
      });
      await appendWorkOrderEvent(tx, p.companyId, request.id, {
        eventType: 'LINKED_EXISTING', source: 'USER', actorId: p.id, linkId: link.id, toStatus: 'CREATED',
        payload: { fsmJobId: job.id, fsmJobNumber: job.jobNumber, fsmStatus: job.status, comment: comment.trim(), roles: [...p.roles] },
      });
      await this.recommendationCovered(tx, rec, { linkId: link.id, fsmJobNumber: job.jobNumber, kind: 'LINKED_EXISTING', requestId: request.id });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.WorkOrderCreated, module: 'fsm-integration', companyId: p.companyId, subject: recordId, correlationId: recordId,
        data: {
          recommendationId: rec.id, assuranceRecordId: recordId, fsm: 'HVACTOR', fsmJobId: job.id, fsmJobNumber: job.jobNumber, fsmWorkOrderId: null,
          requestId: request.id, linkId: link.id, assetId: rec.assetId, anomalyId: rec.anomalyId, kind: 'LINKED_EXISTING', coverReason: null, workflow: 'MANUAL',
          ...(status ? { fsmStatus: status } : {}), fsmPriority: job.priority,
        },
      });
      return link.id;
    });
    return this.link(p, linkId);
  }

  // ================================================================== status synchronisation

  /** Open links whose next synchronisation is due (the scheduler). FSM is the authority; this keeps a copy. */
  async syncDue(limit = 50): Promise<number> {
    if (!this.fsm.configured().ok) return 0;
    const due = await this.prisma.fsmWorkOrderLink.findMany({
      where: { closedAt: null, fsm: 'HVACTOR', OR: [{ nextSyncAt: null }, { nextSyncAt: { lte: new Date() } }] },
      orderBy: { nextSyncAt: { sort: 'asc', nulls: 'first' } },
      take: limit,
      select: { id: true, companyId: true },
    });
    for (const l of due) {
      try {
        await this.syncLink(l.companyId, l.id, 'POLL');
      } catch (e) {
        this.log.error(`sync link ${l.id}: ${(e as Error).message}`);
      }
    }
    return due.length;
  }

  /**
   * Reads the job from the FSM and records what changed (brief §14.1): status, assignment,
   * schedule, priority, completion. A cancellation asks for a follow-up decision and keeps the
   * anomaly as it is; completion is recorded with the record's own inspection and verification
   * statuses and never resolves the condition. PAID ends synchronisation.
   */
  async syncLink(companyId: string, linkId: string, source: 'POLL' | 'PUSH'): Promise<{ changes: number; error?: string }> {
    const link = await this.prisma.fsmWorkOrderLink.findFirst({ where: { id: linkId, companyId } });
    if (!link || link.closedAt) return { changes: 0 };
    const settings = await this.activeSettings(companyId);
    if (!settings?.document.enabled) return { changes: 0, error: 'FSM integration is off' };
    let job: FsmJob | null;
    try {
      job = await this.fsm.getJob(settings.document.fsmCompanyId, link.fsmJobId);
    } catch (e) {
      const message = (e as Error).message.slice(0, 500);
      await this.prisma.$transaction(async (tx) => {
        const failures = link.syncFailures + 1;
        await tx.fsmWorkOrderLink.update({ where: { id: link.id }, data: { syncFailures: failures, lastSyncError: message, nextSyncAt: new Date(Date.now() + retryDelaySeconds(failures, Math.max(FSM_TIMING.syncSeconds, 30), 3600) * 1000) } });
        // Recorded once per run of failures, not on every poll.
        if (link.syncFailures === 0 && link.requestId) await appendWorkOrderEvent(tx, companyId, link.requestId, { eventType: 'SYNC_FAILED', source, actorId: FSM_SYNC_ACTOR, linkId: link.id, payload: { error: message } });
      });
      return { changes: 0, error: message };
    }

    const now = new Date();
    if (!job) {
      if (link.followUpRequired) return { changes: 0 };
      await this.prisma.$transaction(async (tx) => {
        await tx.fsmWorkOrderLink.update({ where: { id: link.id }, data: { followUpRequired: true, lastSyncedAt: now, syncFailures: 0, lastSyncError: 'The FSM no longer has this job', nextSyncAt: new Date(now.getTime() + FSM_TIMING.syncSeconds * 1000) } });
        if (link.requestId) await appendWorkOrderEvent(tx, companyId, link.requestId, { eventType: 'JOB_MISSING', source, actorId: FSM_SYNC_ACTOR, linkId: link.id, payload: { fsmJobId: link.fsmJobId, fsmJobNumber: link.fsmJobNumber } });
        await this.emitStatusChanged(tx, link, { ...link, followUpRequired: true }, [{ kind: 'JOB_MISSING' }], source, now, null);
      });
      return { changes: 1 };
    }

    const prev: SyncedJob = {
      status: link.fsmStatus ?? '', priority: link.fsmPriority, assignedToId: link.assignedToId, assignedToName: link.assignedToName, crewUserIds: link.crewUserIds,
      scheduledStart: iso(link.scheduledStart), scheduledEnd: iso(link.scheduledEnd), completedAt: iso(link.fsmCompletedAt),
    };
    const next: SyncedJob = {
      status: job.status, priority: job.priority, assignedToId: job.assignedToId, assignedToName: job.assignedToName, crewUserIds: job.crewUserIds,
      scheduledStart: job.scheduledStart, scheduledEnd: job.scheduledEnd, completedAt: job.completedAt,
    };
    let changes: SyncChange[];
    try {
      changes = syncChanges(prev, next);
    } catch (e) {
      // A status the FSM contract does not have: recorded, never guessed at.
      const message = `${(e as Error).message}: the FSM contract changed`;
      await this.prisma.fsmWorkOrderLink.update({ where: { id: link.id }, data: { lastSyncError: message, syncFailures: link.syncFailures + 1, nextSyncAt: new Date(now.getTime() + 3600 * 1000) } });
      return { changes: 0, error: message };
    }
    const nextSyncAt = new Date(now.getTime() + FSM_TIMING.syncSeconds * 1000);
    if (!changes.length) {
      await this.prisma.fsmWorkOrderLink.update({ where: { id: link.id }, data: { lastSyncedAt: now, syncFailures: 0, lastSyncError: null, nextSyncAt } });
      return { changes: 0 };
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "fsm_work_order_links" WHERE "id" = ${link.id} FOR UPDATE`;
      const statusChange = changes.find((c): c is Extract<SyncChange, { kind: 'STATUS' }> => c.kind === 'STATUS');
      const cons = statusChange ? statusConsequence(statusChange.from, statusChange.to) : { close: false };
      const updated = await tx.fsmWorkOrderLink.update({
        where: { id: link.id },
        data: {
          fsmStatus: job.status, fsmPriority: job.priority, assignedToId: job.assignedToId, assignedToName: job.assignedToName, crewUserIds: job.crewUserIds,
          scheduledStart: job.scheduledStart ? new Date(job.scheduledStart) : null, scheduledEnd: job.scheduledEnd ? new Date(job.scheduledEnd) : null,
          fsmCompletedAt: job.completedAt ? new Date(job.completedAt) : null, lastSyncedAt: now, syncFailures: 0, lastSyncError: null, nextSyncAt,
          ...(cons.followUpRequired !== undefined ? { followUpRequired: cons.followUpRequired } : {}),
          ...(cons.close ? { closedAt: now } : {}),
        },
      });
      const EVENT: Record<SyncChange['kind'], WorkOrderEventType> = {
        STATUS: 'STATUS_CHANGED', ASSIGNMENT: 'ASSIGNMENT_CHANGED', SCHEDULE: 'SCHEDULE_CHANGED', PRIORITY: 'PRIORITY_CHANGED', COMPLETED_AT: 'COMPLETED_AT_CHANGED',
      };
      if (link.requestId) {
        for (const c of changes) {
          await appendWorkOrderEvent(tx, companyId, link.requestId, {
            eventType: EVENT[c.kind], source, actorId: FSM_SYNC_ACTOR, linkId: link.id,
            fromStatus: c.kind === 'STATUS' ? c.from : null, toStatus: c.kind === 'STATUS' ? c.to : null,
            occurredAt: c.kind === 'STATUS' && job.statusChangedAt ? new Date(job.statusChangedAt) : now,
            payload: { ...c, observedAt: now.toISOString(), fsmStatusChangedAt: c.kind === 'STATUS' ? job.statusChangedAt : null, ...(c.kind === 'STATUS' && cons.followUpRequired !== undefined ? { followUpRequired: cons.followUpRequired } : {}) },
          });
        }
      }
      const record = fsmWorkPhase(job.status) === 'WORK_COMPLETED'
        ? await tx.assuranceRecord.findUnique({ where: { id: link.assuranceRecordId }, select: { executionStatus: true, verificationStatus: true, assuranceStatus: true } })
        : null;
      await this.emitStatusChanged(tx, link, updated, changes, source, now, record);
    });
    return { changes: changes.length };
  }

  private async emitStatusChanged(
    tx: Tx,
    link: Prisma.FsmWorkOrderLinkGetPayload<object>,
    now: { fsmStatus: string | null; followUpRequired: boolean },
    changes: ({ kind: string; from?: unknown; to?: unknown })[],
    source: 'POLL' | 'PUSH',
    at: Date,
    record: { executionStatus: string; verificationStatus: string; assuranceStatus: string } | null,
  ) {
    if (!now.fsmStatus) return;
    const rec = link.recommendationId ? await tx.maintenanceRecommendation.findUnique({ where: { id: link.recommendationId }, select: { assetId: true } }) : null;
    const assetId = rec?.assetId ?? (await tx.assuranceRecord.findUniqueOrThrow({ where: { id: link.assuranceRecordId }, select: { assetId: true } })).assetId;
    const covered = await tx.workOrderRequest.findMany({ where: { coveredByLinkId: link.id, anomalyId: { not: null } }, select: { anomalyId: true } });
    const coveredAnomalyIds = [...new Set(covered.map((c) => c.anomalyId!).filter((a) => a !== link.anomalyId))];
    await this.outbox.add(tx, {
      type: EVENT_TYPES.WorkOrderStatusChanged, module: 'fsm-integration', companyId: link.companyId, subject: link.id, correlationId: link.assuranceRecordId,
      data: {
        linkId: link.id, requestId: link.requestId, recommendationId: link.recommendationId, anomalyId: link.anomalyId, assetId, coveredAnomalyIds, assuranceRecordId: link.assuranceRecordId,
        fsm: link.fsm, fsmJobId: link.fsmJobId, fsmJobNumber: link.fsmJobNumber, fsmStatus: now.fsmStatus, phase: fsmWorkPhase(now.fsmStatus),
        changes: changes.map((c) => ({ kind: c.kind, ...(c.from !== undefined ? { from: c.from } : {}), ...(c.to !== undefined ? { to: c.to } : {}) })),
        source, observedAt: at.toISOString(), followUpRequired: now.followUpRequired, record,
      },
    });
  }

  /**
   * A push from the FSM (job-service, when it emits status events): a hint only. The job is read
   * back from the FSM and synchronised as if polled; the payload itself is never trusted.
   */
  async onFsmPush(authorization: string | undefined, jobId: string) {
    const secret = this.fsm.cfg.secret;
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
    const claims = secret && token ? verifyFsmToken(secret, token, this.fsm.cfg.issuer) : null;
    if (!claims) throw new ForbiddenException('A push must carry a valid FSM service token');
    if (!jobId) throw new BadRequestException('jobId is required');
    const links = await this.prisma.fsmWorkOrderLink.findMany({ where: { fsm: 'HVACTOR', fsmJobId: jobId, closedAt: null } });
    let synced = 0;
    for (const l of links) {
      const s = await this.activeSettings(l.companyId);
      if (s?.document.fsmCompanyId !== claims.company_id) continue;
      await this.syncLink(l.companyId, l.id, 'PUSH');
      synced++;
    }
    return { synced };
  }

  async syncNow(p: Principal, linkId: string) {
    const link = await this.prisma.fsmWorkOrderLink.findFirst({ where: { id: linkId, companyId: p.companyId }, select: { id: true } });
    if (!link) throw new NotFoundException('Work order not found');
    const conn = this.fsm.configured();
    if (!conn.ok) throw new ServiceUnavailableException(`The FSM connection is not configured on this server (${conn.missing.join(', ')})`);
    const r = await this.syncLink(p.companyId, linkId, 'POLL');
    return { ...r, link: await this.link(p, linkId) };
  }

  // ================================================================== follow-up after a cancellation

  /**
   * After the FSM cancelled (or lost) a job, a supervisor or facility manager decides: a new work
   * order, or no further work. Either way the original anomaly stays as it is, and the record of
   * the cancelled work is cancelled when no work had been completed on it.
   */
  async decideFollowUp(p: Principal, linkId: string, decision: WorkOrderFollowUp, comment: string) {
    if (!comment || comment.trim().length < 10) throw new BadRequestException('Say why (10 characters or more)');
    const settings = await this.activeSettings(p.companyId);
    const newRequestId = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "fsm_work_order_links" WHERE "id" = ${linkId} FOR UPDATE`;
      const link = await tx.fsmWorkOrderLink.findFirst({ where: { id: linkId, companyId: p.companyId } });
      if (!link) throw new NotFoundException('Work order not found');
      if (!link.followUpRequired || link.followUpDecision || link.closedAt) throw new ConflictException('No follow-up decision is waiting on this work order');
      const now = new Date();
      await tx.fsmWorkOrderLink.update({ where: { id: linkId }, data: { followUpDecision: decision, followUpBy: p.id, followUpAt: now, followUpComment: comment.trim(), closedAt: now } });
      const record = await this.status.lock(tx, p.companyId, link.assuranceRecordId);
      let recordCancelled = false;
      if (!record.sealedAt && (record.executionStatus === 'NOT_STARTED' || record.executionStatus === 'IN_PROGRESS')) {
        await this.status.apply(tx, p, record, { execution: 'CANCELLED' }, { justification: `FSM job ${link.fsmJobNumber ?? link.fsmJobId} ${link.fsmStatus === 'CANCELLED' ? 'was cancelled in the FSM' : 'is no longer in the FSM'}: ${comment.trim()}` });
        recordCancelled = true;
      }
      if (link.requestId) {
        await appendWorkOrderEvent(tx, p.companyId, link.requestId, {
          eventType: 'FOLLOW_UP_DECIDED', source: 'USER', actorId: p.id, linkId,
          payload: { decision, comment: comment.trim(), recordCancelled, fsmStatus: link.fsmStatus, roles: [...p.roles] },
        });
      }
      if (decision !== 'NEW_WORK_ORDER' || !link.recommendationId) return null;
      const rec = await tx.maintenanceRecommendation.findFirstOrThrow({ where: { id: link.recommendationId } });
      const wf = workflowFor(settings?.document ?? null, rec.outcome as RecommendationOutcome);
      if (!wf || !settings) throw new ConflictException('The FSM integration is off: a new work order cannot be created');
      const status: WorkOrderRequestStatus = wf.workflow === 'APPROVAL' ? 'PENDING_APPROVAL' : 'QUEUED';
      const r = await this.createRequest(tx, p.companyId, rec, { workflow: wf.workflow, status, settingsId: settings.id, actorId: p.id, source: 'USER', reason: `Follow-up to cancelled FSM job ${link.fsmJobNumber ?? link.fsmJobId}`, comment, roles: [...p.roles] });
      return r.status === 'QUEUED' ? r.id : null;
    });
    if (newRequestId) await this.attemptSafely(p.companyId, newRequestId);
    return this.link(p, linkId);
  }

  // ================================================================== reads

  async list(p: Principal, q: { view?: string; recommendationId?: string; anomalyId?: string; assetId?: string }) {
    const view = q.view ?? 'OPEN';
    const scope = {
      companyId: p.companyId,
      ...(q.recommendationId ? { recommendationId: q.recommendationId } : {}),
      ...(q.anomalyId ? { anomalyId: q.anomalyId } : {}),
      ...(q.assetId ? { assetId: q.assetId } : {}),
    };
    const requestWhere: Prisma.WorkOrderRequestWhereInput = view === 'ALL' || q.recommendationId || q.anomalyId
      ? scope
      : { ...scope, status: { in: view === 'ATTENTION' ? ['PENDING_APPROVAL', 'FAILED'] : ['PENDING_APPROVAL', 'QUEUED', 'FAILED'] } };
    const linkScope: Prisma.FsmWorkOrderLinkWhereInput = {
      companyId: p.companyId,
      ...(q.recommendationId ? { OR: [{ recommendationId: q.recommendationId }, { coveredRequests: { some: { recommendationId: q.recommendationId } } }] } : {}),
      ...(q.anomalyId ? { OR: [{ anomalyId: q.anomalyId }, { coveredRequests: { some: { anomalyId: q.anomalyId } } }] } : {}),
      ...(q.assetId ? { record: { assetId: q.assetId } } : {}),
    };
    const linkWhere: Prisma.FsmWorkOrderLinkWhereInput = view === 'ALL' || q.recommendationId || q.anomalyId
      ? linkScope
      : view === 'ATTENTION'
        ? { ...linkScope, closedAt: null, OR: [{ followUpRequired: true }, { syncFailures: { gt: 0 } }] }
        : { ...linkScope, closedAt: null };
    const [requests, links] = await Promise.all([
      this.prisma.workOrderRequest.findMany({
        where: requestWhere, orderBy: { createdAt: 'desc' }, take: 200,
        select: {
          id: true, status: true, workflow: true, requestedBy: true, requestedAt: true, decidedBy: true, decidedAt: true, attempts: true, nextAttemptAt: true, lastError: true,
          coverReason: true, coveredByLinkId: true, assetId: true, anomalyId: true, createdAt: true,
          recommendation: { select: { id: true, title: true, outcome: true, priority: true, status: true } },
          record: { select: { id: true, recordNumber: true } },
          link: { select: { id: true, fsmJobNumber: true, fsmStatus: true } },
          coveredBy: { select: { id: true, fsmJobNumber: true, fsmStatus: true } },
        },
      }),
      this.prisma.fsmWorkOrderLink.findMany({
        where: linkWhere, orderBy: { createdAt: 'desc' }, take: 200,
        select: {
          ...LINK_SELECT,
          recommendation: { select: { id: true, title: true, outcome: true, priority: true, status: true } },
          record: { select: { id: true, recordNumber: true, assetId: true, executionStatus: true, verificationStatus: true, assuranceStatus: true } },
          coveredRequests: { select: { id: true, recommendationId: true, coverReason: true } },
        },
      }),
    ]);
    return {
      requests,
      workOrders: links.map((l) => ({ ...l, phase: l.fsmStatus ? fsmWorkPhase(l.fsmStatus) : 'AWAITING_DISPATCH' })),
      connection: this.fsm.configured(),
      statuses: { requests: WORK_ORDER_REQUEST_STATUSES, fsm: FSM_JOB_STATUSES },
    };
  }

  async request(p: Principal, id: string) {
    const r = await this.prisma.workOrderRequest.findFirst({
      where: { id, companyId: p.companyId },
      include: {
        recommendation: { select: { id: true, title: true, outcome: true, priority: true, status: true, assetId: true, anomalyId: true } },
        record: { select: { id: true, recordNumber: true, executionStatus: true, verificationStatus: true, assuranceStatus: true } },
        link: { select: LINK_SELECT },
        coveredBy: { select: LINK_SELECT },
        settings: { select: { version: true } },
        events: { orderBy: { seq: 'asc' } },
      },
    });
    if (!r) throw new NotFoundException('Work-order request not found');
    const decide = r.status === 'PENDING_APPROVAL' && (p.roles as readonly string[]).some((x) => (WORK_ORDER_ROLES as readonly string[]).includes(x)) && r.requestedBy !== p.id;
    const withPhase = <T extends { fsmStatus: string | null }>(l: T | null) => (l ? { ...l, phase: l.fsmStatus ? fsmWorkPhase(l.fsmStatus) : 'AWAITING_DISPATCH' } : null);
    return { ...r, link: withPhase(r.link), coveredBy: withPhase(r.coveredBy), integrity: workOrderHistoryIntegrity(r.events), canDecide: decide };
  }

  async link(p: Principal, id: string) {
    const l = await this.prisma.fsmWorkOrderLink.findFirst({
      where: { id, companyId: p.companyId },
      select: {
        ...LINK_SELECT,
        recommendation: { select: { id: true, title: true, outcome: true, priority: true, status: true, assetId: true, basis: true } },
        record: {
          select: {
            id: true, recordNumber: true, assetId: true, executionStatus: true, verificationStatus: true, outcomeStatus: true, assuranceStatus: true, triggerRuleKey: true,
            // Phase 4 M6: the exact procedure version the work is done to, pinned on the record when it was created.
            procedureVersion: { select: { id: true, version: true, status: true, documentSha256: true, document: true, procedure: { select: { procedureKey: true, title: true } } } },
            requirementVersion: { select: { id: true, version: true, status: true, documentSha256: true, requirement: { select: { requirementKey: true, title: true } } } },
            inspections: { select: { id: true, status: true, procedureVersionId: true, startedAt: true, submittedAt: true, submittedBy: true }, orderBy: { createdAt: 'asc' } },
          },
        },
        request: { select: { id: true, workflow: true, status: true, content: true, contentSha256: true } },
        coveredRequests: { select: { id: true, recommendationId: true, coverReason: true, createdAt: true } },
      },
    });
    if (!l) throw new NotFoundException('Work order not found');
    const events = l.requestId ? await this.prisma.workOrderEvent.findMany({ where: { requestId: l.requestId }, orderBy: { seq: 'asc' } }) : [];
    const { record, recommendation, ...rest } = l;
    const { basis, ...rec } = recommendation ?? { basis: null };
    // The rule that triggered the work: the record's, else the recommendation's stored basis.
    const basisRule = (basis as { trigger?: { ruleKey?: string | null } } | null)?.trigger?.ruleKey ?? null;
    return { ...rest, recommendation: recommendation ? rec : null, record: record ? withProcedureLinkage({ ...record, triggerRuleKey: record.triggerRuleKey ?? basisRule }) : null, phase: l.fsmStatus ? fsmWorkPhase(l.fsmStatus) : 'AWAITING_DISPATCH', events, integrity: workOrderHistoryIntegrity(events) };
  }

  // ================================================================== internals

  private async lockRequest(tx: Tx, companyId: string, id: string) {
    await tx.$executeRaw`SELECT 1 FROM "work_order_requests" WHERE "id" = ${id} FOR UPDATE`;
    const r = await tx.workOrderRequest.findFirst({ where: { id, companyId } });
    if (!r) throw new NotFoundException('Work-order request not found');
    return r;
  }

  private async createRequest(
    tx: Tx,
    companyId: string,
    rec: Prisma.MaintenanceRecommendationGetPayload<object>,
    o: { workflow: 'AUTOMATIC' | 'APPROVAL' | 'MANUAL'; status: WorkOrderRequestStatus; settingsId: string; actorId: string; source: WorkOrderEventSource; reason: string; comment?: string; roles?: string[]; causationId?: string },
  ) {
    const now = new Date();
    const request = await tx.workOrderRequest.create({
      data: {
        companyId, recommendationId: rec.id, assetId: rec.assetId, anomalyId: rec.anomalyId, workflow: o.workflow, status: o.status, settingsId: o.settingsId,
        requestedBy: o.actorId, requestedAt: now, idempotencyKey: `mar-wo-${crypto.randomUUID()}`,
      },
    });
    await appendWorkOrderEvent(tx, companyId, request.id, {
      eventType: 'REQUESTED', source: o.source, actorId: o.actorId, toStatus: o.status, occurredAt: now,
      payload: { workflow: o.workflow, reason: o.reason, comment: o.comment?.trim() || null, roles: o.roles ?? [], recommendationStatus: rec.status, causationId: o.causationId ?? null },
    });
    return request;
  }

  /** Open links on the asset, as assurance-core duplicate prevention reads them. */
  private async openWork(tx: Tx, companyId: string, assetId: string): Promise<OpenWork[]> {
    const links = await tx.fsmWorkOrderLink.findMany({
      where: { companyId, closedAt: null, record: { assetId } },
      select: { id: true, recommendationId: true, anomalyId: true, fsmStatus: true, fsmJobNumber: true, closedAt: true, followUpRequired: true, record: { select: { assetId: true, requirementVersion: { select: { requirementId: true } } } } },
    });
    return links.map((l) => ({
      linkId: l.id, recommendationId: l.recommendationId, anomalyId: l.anomalyId, assetId: l.record.assetId, requirementId: l.record.requirementVersion.requirementId,
      fsmStatus: l.fsmStatus, fsmJobNumber: l.fsmJobNumber, closed: !!l.closedAt, followUpRequired: l.followUpRequired,
    }));
  }

  /**
   * A recommendation may get a work order when it is approved with a requirement, or when the work
   * order it had was cancelled and a person decided a new one is needed. Nothing else.
   */
  private async assertEligible(rec: Prisma.MaintenanceRecommendationGetPayload<object>) {
    if (rec.status === 'APPROVED') {
      const w = workAllowed({ status: rec.status, outcome: rec.outcome as RecommendationOutcome, requirementVersionId: rec.requirementVersionId });
      if (!w.ok) throw new ConflictException(w.reason);
      return;
    }
    if (rec.status !== 'WORK_ORDER_CREATED') throw new ConflictException(`Recommendation is ${rec.status}: it must be approved first`);
    if (!rec.requirementVersionId) throw new ConflictException('No maintenance requirement says what the work is');
    const [own, covering] = await Promise.all([
      this.prisma.fsmWorkOrderLink.findMany({ where: { recommendationId: rec.id }, select: { closedAt: true, followUpDecision: true, fsmJobNumber: true } }),
      this.prisma.workOrderRequest.findMany({ where: { recommendationId: rec.id, status: 'LINKED' }, select: { coveredBy: { select: { closedAt: true, fsmJobNumber: true } } } }),
    ]);
    const live = own.find((l) => !l.closedAt) ?? covering.map((c) => c.coveredBy).find((l) => l && !l.closedAt);
    if (live) throw new ConflictException(`FSM work order ${live.fsmJobNumber ?? ''} already addresses this recommendation`.replace('  ', ' '));
    if (own.some((l) => l.followUpDecision === 'NO_FURTHER_WORK')) throw new ConflictException('A follow-up decided that no further work is needed for this recommendation');
  }
}

/**
 * Phase 4 M6: procedure and inspection linkage for a work order, from what the record pinned. The
 * procedure document itself is not repeated; its key, version, hash, acceptance criteria and the
 * rules that trigger it are, so the work order shows exactly what the inspection is checked against.
 */
function withProcedureLinkage<R extends { triggerRuleKey: string | null; procedureVersion: { id: string; version: string; status: string; documentSha256: string; document: unknown; procedure: { procedureKey: string; title: string } }; inspections: { procedureVersionId: string }[] }>(r: R) {
  const { procedureVersion: pv, ...rest } = r;
  const doc = (pv.document ?? {}) as Partial<MaintenanceProcedure>;
  return {
    ...rest,
    procedure: {
      procedureVersionId: pv.id, procedureKey: pv.procedure.procedureKey, title: pv.procedure.title, version: pv.version, status: pv.status, documentSha256: pv.documentSha256,
      illustrative: doc.illustrative ?? null,
      acceptanceCriteria: (doc.acceptanceCriteria ?? []).map((c) => ({ criterionKey: c.criterionKey, label: c.label, kind: c.kind, significance: c.significance })),
      triggerRuleKeys: [...new Set((doc.triggers ?? []).map((t) => t.ruleKey).filter((k): k is string => !!k))],
      triggeredBy: r.triggerRuleKey,
      // Every inspection is issued from the record's pinned version; a mismatch would be a defect.
      inspectionsOnPinnedVersion: r.inspections.every((i) => i.procedureVersionId === pv.id),
    },
  };
}

/** Phase 4 M6: the record's page in the web app, for the FSM job, when ASSURANCE_WEB_URL is set. */
function assuranceRecordUrl(recordId: string): string | null {
  const base = process.env.ASSURANCE_WEB_URL?.trim();
  if (!base || !/^https?:\/\//.test(base)) return null;
  return `${base.replace(/\/+$/, '')}/records/${encodeURIComponent(recordId)}`;
}
