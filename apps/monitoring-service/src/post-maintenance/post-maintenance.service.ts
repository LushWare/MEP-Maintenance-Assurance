import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { AnomalyCategory, PostMaintenancePolicyDocument, PostMaintenanceTrigger } from '@tscrm/assurance-contracts';
import {
  checkPostMaintenancePolicy,
  effectivePostMaintenanceWindow,
  NOT_OBSERVABLE_CATEGORIES,
  observeRecovery,
  recurrenceAfterMaintenance,
  resolutionByMaintenanceAllowed,
  tallyEvaluation,
  type EvaluationOutcome,
  type RecoveryCounts,
} from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient, type DomainEvent, type Principal } from '@tscrm/service-kit';
import { AlertsService } from '../alerts/alerts.service';
import { appendAnomalyEvent } from '../anomalies/anomaly-history';

type Tx = Prisma.TransactionClient;

/** Actor of post-maintenance monitoring in anomaly histories. */
export const POST_MAINTENANCE_ACTOR = 'system:post-maintenance-monitoring';
const INSTRUMENTATION: readonly string[] = ['SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY'];

interface StartInput {
  anomalyId: string; assuranceRecordId: string; recommendationId?: string | null; workOrderLinkId?: string | null; fsmJobNumber?: string | null;
  trigger: PostMaintenanceTrigger; completedAt: Date; causationId?: string;
}
type SessionRow = Prisma.PostMaintenanceSessionGetPayload<object>;

/**
 * Post-maintenance monitoring (Phase 4 M6, brief §15). After maintenance, the original condition
 * is observed for the window of the tenant's approved policy, from the rule evaluations that
 * continue as before. The conclusion is an observation (apparently recovered, persists, recurring,
 * insufficient data, not observable), never a judgement of the maintenance: nothing here closes an
 * anomaly. A person may resolve it by maintenance once recovery was observed and the record verified.
 */
@Injectable()
export class PostMaintenanceService {
  private readonly log = new Logger('PostMaintenance');

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly client: ServiceClient,
    private readonly alerts: AlertsService,
  ) {}

  // ================================================================== policy (four-eyes, engineers)

  async activePolicy(db: Tx | PrismaService, companyId: string) {
    const p = await db.postMaintenancePolicy.findFirst({ where: { companyId, status: 'APPROVED' }, orderBy: { version: 'desc' } });
    return p ? { ...p, document: p.document as unknown as PostMaintenancePolicyDocument } : null;
  }

  async policies(p: Principal) {
    const versions = await this.prisma.postMaintenancePolicy.findMany({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, take: 50 });
    return { active: versions.find((v) => v.status === 'APPROVED') ?? null, versions };
  }

  async proposePolicy(p: Principal, document: unknown, changeNote: string) {
    const issues = checkPostMaintenancePolicy(document);
    if (issues.length) throw new UnprocessableEntityException({ message: 'The post-maintenance monitoring policy is not valid', issues });
    if (!changeNote || changeNote.trim().length < 10) throw new BadRequestException('Say why (10 characters or more), with the engineering basis for the window');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`post_maintenance_policies:${p.companyId}`}))`;
      const last = await tx.postMaintenancePolicy.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, select: { version: true } });
      return tx.postMaintenancePolicy.create({
        data: { companyId: p.companyId, version: (last?.version ?? 0) + 1, document: document as Prisma.InputJsonValue, changeNote: changeNote.trim(), proposedBy: p.id },
      });
    });
  }

  async decidePolicy(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    if (decision === 'REJECTED' && (!comment || comment.trim().length < 10)) throw new BadRequestException('A rejection needs a comment (10 characters or more)');
    const out = await this.prisma.$transaction(async (tx) => {
      const pol = await tx.postMaintenancePolicy.findFirst({ where: { id, companyId: p.companyId } });
      if (!pol) throw new NotFoundException('Policy version not found');
      if (pol.status !== 'PROPOSED') throw new ConflictException(`Policy version ${pol.version} is ${pol.status}`);
      if (pol.proposedBy === p.id) throw new ForbiddenException('A second engineer approves the policy, not the one who proposed it');
      return tx.postMaintenancePolicy.update({ where: { id }, data: { status: decision, decidedBy: p.id, decidedAt: new Date(), decisionComment: comment?.trim() || null } });
    });
    if (out.status === 'APPROVED') await this.checkDue(p.companyId);
    return out;
  }

  // ================================================================== starting a session

  /** Phase 4 M5 event: the FSM reports the work completed. */
  async onWorkOrderStatusChanged(e: DomainEvent): Promise<void> {
    const d = e.data as { phase: string; anomalyId: string | null; coveredAnomalyIds?: string[]; assuranceRecordId: string; recommendationId: string | null; linkId: string; fsmJobNumber: string | null; observedAt: string; changes: { kind: string; to?: unknown }[] };
    if (d.phase !== 'WORK_COMPLETED') return;
    const completed = d.changes.find((c) => c.kind === 'COMPLETED_AT' && typeof c.to === 'string')?.to as string | undefined;
    const at = new Date(completed ?? d.observedAt);
    for (const anomalyId of uniq([d.anomalyId, ...(d.coveredAnomalyIds ?? [])])) {
      await this.start(e.companyid, { anomalyId, assuranceRecordId: d.assuranceRecordId, recommendationId: d.recommendationId, workOrderLinkId: d.linkId, fsmJobNumber: d.fsmJobNumber, trigger: 'FSM_COMPLETED', completedAt: at, causationId: e.id });
    }
  }

  /** Phase 3 event, emitted since M6: the technician submitted the inspection. */
  async onInspectionCompleted(e: DomainEvent): Promise<void> {
    const d = e.data as { assuranceRecordId: string; inspectionId: string; submittedBy: string; submittedAt: string; recordNumber?: string; recommendationId?: string | null; anomalyIds?: string[]; workOrderLinkId?: string | null; fsmJobNumber?: string | null };
    for (const anomalyId of uniq(d.anomalyIds ?? [])) {
      await this.history(e, anomalyId, 'INSPECTION_SUBMITTED', d.submittedBy, new Date(d.submittedAt), { assuranceRecordId: d.assuranceRecordId, recordNumber: d.recordNumber ?? null, inspectionId: d.inspectionId });
      await this.start(e.companyid, { anomalyId, assuranceRecordId: d.assuranceRecordId, recommendationId: d.recommendationId, workOrderLinkId: d.workOrderLinkId, fsmJobNumber: d.fsmJobNumber, trigger: 'INSPECTION_SUBMITTED', completedAt: new Date(d.submittedAt), causationId: e.id });
    }
  }

  /** Phase 3 event, emitted since M6: a supervisor verified (or rejected) the maintenance. */
  async onMaintenanceVerified(e: DomainEvent): Promise<void> {
    const d = e.data as { assuranceRecordId: string; verificationStatus: string; reviewedBy: string; reviewedAt: string; comment?: string | null; recordNumber?: string; anomalyIds?: string[] };
    for (const anomalyId of uniq(d.anomalyIds ?? [])) {
      await this.history(e, anomalyId, d.verificationStatus === 'VERIFIED' ? 'MAINTENANCE_VERIFIED' : 'VERIFICATION_REJECTED', d.reviewedBy, new Date(d.reviewedAt), {
        assuranceRecordId: d.assuranceRecordId, recordNumber: d.recordNumber ?? null, verificationStatus: d.verificationStatus, comment: d.comment ?? null,
        note: 'Verification of the work, from the inspection. The condition itself is judged from monitoring after the maintenance.',
      });
      await this.prisma.postMaintenanceSession.updateMany({
        where: { companyId: e.companyid, anomalyId, assuranceRecordId: d.assuranceRecordId },
        data: { verificationStatus: d.verificationStatus, verificationAt: new Date(d.reviewedAt) },
      });
    }
  }

  /** One session per (anomaly, record): the first completion (FSM or inspection) starts it. */
  async start(companyId: string, s: StartInput): Promise<SessionRow | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`post_maintenance:${s.anomalyId}:${s.assuranceRecordId}`}))`;
        const existing = await tx.postMaintenanceSession.findFirst({ where: { anomalyId: s.anomalyId, assuranceRecordId: s.assuranceRecordId } });
        if (existing) return existing;
        const anomaly = await tx.anomaly.findFirst({ where: { id: s.anomalyId, companyId } });
        if (!anomaly) return null;
        const session = await tx.postMaintenanceSession.create({
          data: {
            companyId, assetId: anomaly.assetId, anomalyId: anomaly.id, assuranceRecordId: s.assuranceRecordId, recommendationId: s.recommendationId ?? null,
            workOrderLinkId: s.workOrderLinkId ?? null, fsmJobNumber: s.fsmJobNumber ?? null, trigger: s.trigger, maintenanceCompletedAt: s.completedAt,
          },
        });
        const notObservable = NOT_OBSERVABLE_CATEGORIES.includes(anomaly.category as AnomalyCategory);
        const applied = notObservable ? null : await this.applyPolicy(tx, session, anomaly.assetId);
        const current = applied ?? session;
        await appendAnomalyEvent(tx, companyId, anomaly.id, {
          eventType: 'MAINTENANCE_MONITORING_STARTED', actorId: POST_MAINTENANCE_ACTOR, occurredAt: new Date(),
          payload: {
            sessionId: session.id, trigger: s.trigger, maintenanceCompletedAt: s.completedAt.toISOString(), assuranceRecordId: s.assuranceRecordId, fsmJobNumber: s.fsmJobNumber ?? null,
            windowEndsAt: current.windowEndsAt?.toISOString() ?? null, status: current.status,
            note: current.status === 'AWAITING_POLICY' && !notObservable ? 'No approved post-maintenance monitoring policy: observation waits for one.' : null,
            causationId: s.causationId ?? null,
          },
        });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.PostMaintenanceMonitoringStarted, module: 'condition-monitoring', companyId, subject: session.id, causationId: s.causationId,
          data: {
            sessionId: session.id, anomalyId: anomaly.id, assetId: anomaly.assetId, assuranceRecordId: s.assuranceRecordId, recommendationId: s.recommendationId ?? null,
            workOrderLinkId: s.workOrderLinkId ?? null, trigger: s.trigger, maintenanceCompletedAt: s.completedAt.toISOString(), status: current.status,
            windowEndsAt: current.windowEndsAt?.toISOString() ?? null, policyVersion: applied ? (await tx.postMaintenancePolicy.findUnique({ where: { id: applied.policyId! }, select: { version: true } }))?.version ?? null : null,
          },
        });
        if (notObservable) await this.conclude(tx, current, anomaly, observeRecovery({
          now: new Date(), completedAt: s.completedAt, windowEndsAt: s.completedAt, window: { observationWindowSeconds: 60, minEvaluations: 1, minEvaluableShare: 0, recurrenceWindowSeconds: 0 },
          category: anomaly.category as AnomalyCategory, instrumentation: false, anomaly: { status: anomaly.status, clearedAt: anomaly.clearedAt }, laterOccurrences: [], evaluations: [],
        }), null);
        return tx.postMaintenanceSession.findUniqueOrThrow({ where: { id: session.id } });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return this.prisma.postMaintenanceSession.findFirst({ where: { anomalyId: s.anomalyId, assuranceRecordId: s.assuranceRecordId } });
      }
      throw err;
    }
  }

  /** The approved policy's window, for the asset's equipment type, applied once. */
  private async applyPolicy(tx: Tx, session: SessionRow, assetId: string): Promise<SessionRow | null> {
    const pol = await this.activePolicy(tx, session.companyId);
    if (!pol) return null;
    const w = effectivePostMaintenanceWindow(pol.document, await this.equipmentType(session.companyId, assetId));
    return tx.postMaintenanceSession.update({
      where: { id: session.id },
      data: {
        status: 'OBSERVING', policyId: pol.id, windowSeconds: w.observationWindowSeconds, minEvaluations: w.minEvaluations, minEvaluableShare: w.minEvaluableShare,
        windowEndsAt: new Date(session.maintenanceCompletedAt.getTime() + w.observationWindowSeconds * 1000),
      },
    });
  }

  private async equipmentType(companyId: string, assetId: string): Promise<string | null> {
    try {
      const ctx = await this.client.call<{ asset: { equipmentType: string | null } }>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/work-order-context`, { companyId });
      return ctx.asset.equipmentType ?? null;
    } catch (e) {
      this.log.warn(`equipment type of ${assetId} unavailable (${(e as Error).message}); the policy's base window applies`);
      return null;
    }
  }

  // ================================================================== observing

  /** Sessions due a look (the scheduler, and after a policy approval). */
  async checkDue(companyId?: string, limit = 100): Promise<number> {
    const due = await this.prisma.postMaintenanceSession.findMany({
      where: { ...(companyId ? { companyId } : {}), status: { in: ['AWAITING_POLICY', 'OBSERVING'] } },
      orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: limit,
      select: { id: true },
    });
    for (const s of due) {
      try {
        await this.check(s.id);
      } catch (e) {
        this.log.error(`post-maintenance session ${s.id}: ${(e as Error).message}`);
      }
    }
    return due.length;
  }

  async check(sessionId: string): Promise<SessionRow> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "post_maintenance_sessions" WHERE "id" = ${sessionId} FOR UPDATE`;
      let s = await tx.postMaintenanceSession.findUniqueOrThrow({ where: { id: sessionId } });
      if (s.status === 'CONCLUDED') return s;
      const anomaly = await tx.anomaly.findUniqueOrThrow({ where: { id: s.anomalyId } });
      if (s.status === 'AWAITING_POLICY') {
        const applied = await this.applyPolicy(tx, s, s.assetId);
        if (!applied) return tx.postMaintenanceSession.update({ where: { id: s.id }, data: { lastCheckedAt: new Date() } });
        s = applied;
        await appendAnomalyEvent(tx, s.companyId, anomaly.id, { eventType: 'MAINTENANCE_MONITORING_STARTED', actorId: POST_MAINTENANCE_ACTOR, payload: { sessionId: s.id, windowEndsAt: s.windowEndsAt!.toISOString(), status: 'OBSERVING', note: 'An approved policy now gives the observation window.' } });
      }
      const instrumentation = INSTRUMENTATION.includes(anomaly.category);
      const later = await tx.anomaly.findMany({
        where: { companyId: s.companyId, dedupeKey: anomaly.dedupeKey, id: { not: anomaly.id }, raisedAt: { gt: s.maintenanceCompletedAt } },
        select: { id: true, raisedAt: true },
      });
      const obs = observeRecovery({
        now: new Date(), completedAt: s.maintenanceCompletedAt, windowEndsAt: s.windowEndsAt!,
        window: { observationWindowSeconds: s.windowSeconds!, minEvaluations: s.minEvaluations!, minEvaluableShare: s.minEvaluableShare!, recurrenceWindowSeconds: 0 },
        category: anomaly.category as AnomalyCategory, instrumentation,
        anomaly: { status: anomaly.status, clearedAt: anomaly.clearedAt }, laterOccurrences: later,
        // Counted as each evaluation ran (recordEvaluation): stored rule evaluations are change points and heartbeats only.
        tally: s.counts as unknown as RecoveryCounts | null,
      });
      if (!obs.concluded) {
        return tx.postMaintenanceSession.update({ where: { id: s.id }, data: { lastCheckedAt: new Date(), counts: obs.counts as unknown as Prisma.InputJsonValue, reasons: obs.reasons } });
      }
      return this.conclude(tx, s, anomaly, obs, s.policyId);
    });
  }

  private async conclude(tx: Tx, s: SessionRow, anomaly: { id: string; assetId: string }, obs: ReturnType<typeof observeRecovery>, policyId: string | null): Promise<SessionRow> {
    const now = new Date();
    const done = await tx.postMaintenanceSession.update({
      where: { id: s.id },
      data: {
        status: 'CONCLUDED', outcome: obs.outcome!, concludedAt: now, reasons: obs.reasons, counts: obs.counts as unknown as Prisma.InputJsonValue,
        recurrenceAnomalyId: obs.recurrenceAnomalyId, lastCheckedAt: now,
      },
    });
    await appendAnomalyEvent(tx, s.companyId, anomaly.id, {
      eventType: 'RECOVERY_OBSERVED', actorId: POST_MAINTENANCE_ACTOR, occurredAt: now,
      payload: { sessionId: s.id, outcome: obs.outcome, reasons: obs.reasons, counts: obs.counts, recurrenceAnomalyId: obs.recurrenceAnomalyId, assuranceRecordId: s.assuranceRecordId, note: 'An observation of the condition after maintenance, not a maintenance outcome.' },
    });
    const version = policyId ? (await tx.postMaintenancePolicy.findUnique({ where: { id: policyId }, select: { version: true } }))?.version ?? null : null;
    await this.outbox.add(tx, {
      type: EVENT_TYPES.PostMaintenanceObservationCompleted, module: 'condition-monitoring', companyId: s.companyId, subject: s.id,
      data: {
        sessionId: s.id, anomalyId: anomaly.id, assetId: anomaly.assetId, assuranceRecordId: s.assuranceRecordId, outcome: obs.outcome, concludedAt: now.toISOString(),
        reasons: obs.reasons, counts: obs.counts as unknown as Record<string, unknown>, recurrenceAnomalyId: obs.recurrenceAnomalyId, policyVersion: version,
      },
    });
    return done;
  }

  /**
   * One evaluation run of the asset, counted for each session observing it: for a rule anomaly the
   * outcome of its rule (absent from the run: missing data); for an instrumentation anomaly the run
   * is evaluable when any rule could be evaluated (data was being judged). Simulations never count.
   * Runs while a session waits for a policy are not counted: its window is not known yet.
   */
  async recordEvaluation(companyId: string, assetId: string, at: Date, outcomes: { ruleId: string; outcome: EvaluationOutcome; simulation: boolean }[]): Promise<void> {
    const observing = await this.prisma.postMaintenanceSession.findMany({
      where: { companyId, assetId, status: 'OBSERVING', maintenanceCompletedAt: { lt: at }, windowEndsAt: { gte: at } },
      select: { id: true, anomaly: { select: { ruleId: true, category: true } } },
    });
    if (!observing.length) return;
    const real = outcomes.filter((o) => !o.simulation);
    for (const o of observing) {
      const outcome: EvaluationOutcome = INSTRUMENTATION.includes(o.anomaly.category)
        ? (real.some((x) => x.outcome === 'TRIGGERED' || x.outcome === 'NOT_TRIGGERED') ? 'NOT_TRIGGERED' : 'NOT_EVALUABLE')
        : (real.find((x) => x.ruleId === o.anomaly.ruleId)?.outcome ?? 'NOT_EVALUABLE');
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "post_maintenance_sessions" WHERE "id" = ${o.id} FOR UPDATE`;
        const s = await tx.postMaintenanceSession.findUniqueOrThrow({ where: { id: o.id } });
        if (s.status !== 'OBSERVING' || !s.windowEndsAt) return;
        const counts = tallyEvaluation(s.counts as unknown as RecoveryCounts | null, { completedAt: s.maintenanceCompletedAt, windowEndsAt: s.windowEndsAt }, at, outcome);
        await tx.postMaintenanceSession.update({ where: { id: s.id }, data: { counts: counts as unknown as Prisma.InputJsonValue } });
      });
    }
  }

  // ================================================================== recurrence (called inside the evaluation transaction)

  /**
   * A new occurrence of a condition that was maintained before: recorded as a recurrence after
   * maintenance, measured against the policy's recurrence window. A session still observing the
   * maintained occurrence concludes RECURRING.
   */
  async onOccurrenceRaised(tx: Tx, companyId: string, a: { id: string; assetId: string; dedupeKey: string; raisedAt: Date; occurrence: number }, causationId?: string): Promise<void> {
    const session = await tx.postMaintenanceSession.findFirst({
      where: { companyId, assetId: a.assetId, anomaly: { dedupeKey: a.dedupeKey }, anomalyId: { not: a.id }, maintenanceCompletedAt: { lt: a.raisedAt } },
      orderBy: { maintenanceCompletedAt: 'desc' },
    });
    if (!session) return;
    const pol = await this.activePolicy(tx, companyId);
    const w = pol ? effectivePostMaintenanceWindow(pol.document, await this.equipmentType(companyId, a.assetId)) : null;
    const r = recurrenceAfterMaintenance(session.maintenanceCompletedAt, a.raisedAt, w?.recurrenceWindowSeconds ?? null);
    if (!r.after) return;
    const rec = await tx.maintenanceRecurrence.create({
      data: {
        companyId, assetId: a.assetId, sessionId: session.id, maintainedAnomalyId: session.anomalyId, anomalyId: a.id, assuranceRecordId: session.assuranceRecordId,
        maintenanceCompletedAt: session.maintenanceCompletedAt, detectedAt: a.raisedAt, intervalSeconds: r.intervalSeconds, withinWindow: r.withinWindow, policyId: pol?.id ?? null,
      },
    });
    const payload = { recurrenceId: rec.id, maintainedAnomalyId: session.anomalyId, anomalyId: a.id, assuranceRecordId: session.assuranceRecordId, maintenanceCompletedAt: session.maintenanceCompletedAt.toISOString(), intervalSeconds: r.intervalSeconds, withinWindow: r.withinWindow, occurrence: a.occurrence };
    await appendAnomalyEvent(tx, companyId, a.id, { eventType: 'RECURRED_AFTER_MAINTENANCE', actorId: POST_MAINTENANCE_ACTOR, occurredAt: a.raisedAt, payload });
    await appendAnomalyEvent(tx, companyId, session.anomalyId, { eventType: 'RECURRED_AFTER_MAINTENANCE', actorId: POST_MAINTENANCE_ACTOR, occurredAt: a.raisedAt, payload });
    await this.outbox.add(tx, {
      type: EVENT_TYPES.AnomalyRecurrenceDetected, module: 'condition-monitoring', companyId, subject: a.id, causationId,
      data: { ...payload, assetId: a.assetId, sessionId: session.id, detectedAt: a.raisedAt.toISOString() },
    });
    if (session.status === 'OBSERVING' && session.windowEndsAt && a.raisedAt <= session.windowEndsAt) {
      const maintained = await tx.anomaly.findUniqueOrThrow({ where: { id: session.anomalyId }, select: { id: true, assetId: true } });
      await this.conclude(tx, session, maintained, {
        concluded: true, outcome: 'RECURRING', recurrenceAnomalyId: a.id,
        counts: (session.counts as unknown as ReturnType<typeof observeRecovery>['counts']) ?? { total: 0, evaluable: 0, triggered: 0, lastEvaluableAt: null, lastTriggeredAt: null },
        reasons: [`The condition was raised again at ${a.raisedAt.toISOString()}, ${Math.round(r.intervalSeconds / 60)} min after the maintenance, within the observation window.`],
      }, session.policyId);
    }
  }

  // ================================================================== resolution by a person

  async resolveByMaintenance(p: Principal, anomalyId: string, sessionId: string, note: string) {
    if (!note || note.trim().length < 10) throw new BadRequestException('Say why (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.anomaly.findFirst({ where: { id: anomalyId, companyId: p.companyId } });
      if (!a) throw new NotFoundException('Anomaly not found');
      const s = await tx.postMaintenanceSession.findFirst({ where: { id: sessionId, anomalyId, companyId: p.companyId } });
      if (!s) throw new NotFoundException('Post-maintenance session not found for this anomaly');
      const ok = resolutionByMaintenanceAllowed({ outcome: s.outcome, verificationStatus: s.verificationStatus, anomalyStatus: a.status });
      if (!ok.ok) throw new ConflictException(`Not resolvable by maintenance: ${ok.reason}`);
      const now = new Date();
      const updated = await tx.anomaly.update({ where: { id: a.id }, data: { status: 'RESOLVED_BY_MAINTENANCE', clearedAt: now, clearedBy: 'MAINTENANCE_VERIFIED' } });
      await appendAnomalyEvent(tx, p.companyId, a.id, {
        eventType: 'RESOLVED_BY_MAINTENANCE', fromStatus: a.status, toStatus: 'RESOLVED_BY_MAINTENANCE', actorId: p.id, occurredAt: now,
        payload: { sessionId: s.id, assuranceRecordId: s.assuranceRecordId, outcome: s.outcome, verificationStatus: s.verificationStatus, note: note.trim(), roles: [...p.roles] },
      });
      await this.alerts.resolveForAnomaly(tx, p.companyId, a.id, 'MAINTENANCE_VERIFIED', now, p.id);
      await this.outbox.add(tx, { type: EVENT_TYPES.AnomalyCleared, module: 'condition-monitoring', companyId: p.companyId, subject: a.id, data: { anomalyId: a.id, assetId: a.assetId, clearedAt: now.toISOString(), clearedBy: 'MAINTENANCE_VERIFIED' } });
      return updated;
    });
  }

  // ================================================================== reads

  async list(p: Principal, q: { assetId?: string; anomalyId?: string; status?: string }) {
    const status = ['AWAITING_POLICY', 'OBSERVING', 'CONCLUDED'].find((x) => x === q.status) as 'AWAITING_POLICY' | 'OBSERVING' | 'CONCLUDED' | undefined;
    return this.prisma.postMaintenanceSession.findMany({
      where: { companyId: p.companyId, ...(q.assetId ? { assetId: q.assetId } : {}), ...(q.anomalyId ? { anomalyId: q.anomalyId } : {}), ...(status ? { status } : {}) },
      include: { anomaly: { select: { id: true, status: true, severity: true, category: true, anomalyType: true, raisedAt: true, ruleId: true } }, policy: { select: { version: true } }, recurrences: true },
      orderBy: { maintenanceCompletedAt: 'desc' },
      take: 200,
    });
  }

  async session(p: Principal, id: string) {
    const s = await this.prisma.postMaintenanceSession.findFirst({
      where: { id, companyId: p.companyId },
      include: { anomaly: { select: { id: true, status: true, severity: true, category: true, anomalyType: true, raisedAt: true, dedupeKey: true } }, policy: true, recurrences: true },
    });
    if (!s) throw new NotFoundException('Post-maintenance session not found');
    return { ...s, resolution: resolutionByMaintenanceAllowed({ outcome: s.outcome, verificationStatus: s.verificationStatus, anomalyStatus: s.anomaly.status }) };
  }

  // ================================================================== helpers

  /** A history entry from an event, once per event id. */
  private async history(e: DomainEvent, anomalyId: string, eventType: 'INSPECTION_SUBMITTED' | 'MAINTENANCE_VERIFIED' | 'VERIFICATION_REJECTED', actorId: string, at: Date, payload: Record<string, unknown>) {
    await this.prisma.$transaction(async (tx) => {
      const a = await tx.anomaly.findFirst({ where: { id: anomalyId, companyId: e.companyid }, select: { id: true } });
      if (!a) return;
      const seen = await tx.anomalyEvent.findFirst({ where: { anomalyId, eventType, payload: { path: ['eventId'], equals: e.id } }, select: { id: true } });
      if (seen) return;
      await appendAnomalyEvent(tx, e.companyid, anomalyId, { eventType, actorId, occurredAt: at, payload: { ...payload, eventId: e.id } });
    });
  }
}

const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
