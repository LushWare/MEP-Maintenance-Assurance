import { storableJson } from '@tscrm/assurance-contracts';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { chainAuditEntry, checkProcedureReadiness, selectCriteriaVersions, verifyAuditChain, workAllowed, type EngineeringContext } from '@tscrm/assurance-core';
import { Prisma, PrismaService, SERVICE_CONFIG, ServiceClient, type Principal, type ServiceConfig } from '@tscrm/service-kit';
import { ContentResolver } from '../content-resolver';
import { asVersion } from '../outcome/criteria-sets.service';

type Tx = Prisma.TransactionClient;

interface EventInput {
  eventType: string;
  statusKind?: string;
  fromStatus?: string;
  toStatus?: string;
  justification?: string;
  payload?: Record<string, unknown>;
}

export const entryOf = (r: {
  assuranceRecordId: string; seq: number; eventType: string; statusKind: string | null; fromStatus: string | null; toStatus: string | null;
  actorId: string; actorRoles: readonly string[]; justification: string | null; payload: unknown; occurredAt: Date;
}) => ({
  assuranceRecordId: r.assuranceRecordId,
  seq: r.seq,
  eventType: r.eventType,
  statusKind: r.statusKind,
  fromStatus: r.fromStatus,
  toStatus: r.toStatus,
  actorId: r.actorId,
  actorRoles: r.actorRoles,
  justification: r.justification,
  payload: r.payload ?? null,
  occurredAt: r.occurredAt.toISOString(),
});

@Injectable()
export class RecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly content: ContentResolver,
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
  ) {}

  /** Appends one hash-chained event to a record's history (append-only table). */
  async appendEvent(tx: Tx, p: Principal, recordId: string, e: EventInput): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assurance_record_events:${recordId}`}))`;
    const last = await tx.assuranceRecordEvent.findFirst({ where: { assuranceRecordId: recordId }, orderBy: { seq: 'desc' } });
    const row = {
      assuranceRecordId: recordId,
      seq: (last?.seq ?? 0) + 1,
      eventType: e.eventType,
      statusKind: e.statusKind ?? null,
      fromStatus: e.fromStatus ?? null,
      toStatus: e.toStatus ?? null,
      actorId: p.id,
      actorRoles: p.kind === 'service' ? ['SYSTEM'] : [...p.roles],
      justification: e.justification ?? null,
      payload: e.payload == null ? null : storableJson(e.payload),
      occurredAt: new Date(),
    };
    const prevHash = last?.entryHash ?? null;
    await tx.assuranceRecordEvent.create({
      data: { ...row, companyId: p.companyId, payload: (row.payload ?? Prisma.JsonNull) as Prisma.InputJsonValue, prevHash, entryHash: chainAuditEntry(prevHash, entryOf(row)) },
    });
  }

  private async nextRecordNumber(tx: Tx, companyId: string): Promise<string> {
    const year = new Date().getUTCFullYear();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assurance_record_number:${companyId}:${year}`}))`;
    const n = await tx.assuranceRecord.count({ where: { companyId, recordNumber: { startsWith: `MAR-${year}-` } } });
    return `MAR-${year}-${String(n + 1).padStart(5, '0')}`;
  }

  /**
   * Opens an assurance record for an APPROVED recommendation, if its procedure can be issued for
   * the asset. Work-order creation in the FSM (FsmAdapter) follows in the next phase.
   */
  async issue(p: Principal, recommendationId: string) {
    const rec = await this.prisma.maintenanceRecommendation.findFirst({
      where: { id: recommendationId, companyId: p.companyId },
      include: { requirementVersion: true, records: { where: { assuranceStatus: { not: 'CANCELLED' } } } },
    });
    if (!rec) throw new NotFoundException('Recommendation not found');
    // Phase 4 M4: approved, not continue-monitoring, and with a requirement saying what the work is.
    const allowed = workAllowed({ status: rec.status, outcome: rec.outcome, requirementVersionId: rec.requirementVersionId });
    const requirementVersion = rec.requirementVersion;
    if (!allowed.ok || !requirementVersion) throw new ConflictException(allowed.reason);
    if (rec.records.length) throw new ConflictException(`Record ${rec.records[0]!.recordNumber} already exists for this recommendation`);

    const ready = await this.readiness(p.companyId, { assetId: rec.assetId, requirementVersion });
    return this.prisma.$transaction(async (tx) => {
      const record = await this.openRecord(tx, p, { id: rec.id, assetId: rec.assetId, triggerKind: rec.triggerKind, requirementVersionId: requirementVersion.id }, ready);
      return { record, simulation: ready.simulation, gaps: ready.gaps };
    });
  }

  /**
   * Checks that the requirement's procedure can be issued for the asset now, and returns the
   * procedure version to freeze. Throws 409 with the blocking gaps otherwise. Outside a transaction
   * (it reads content and calls asset-service).
   */
  async readiness(companyId: string, rec: { assetId: string; requirementVersion: { document: unknown } }) {
    const procedureKey = (rec.requirementVersion.document as { procedureKey?: string }).procedureKey;
    if (!procedureKey) throw new ConflictException('Requirement names no procedure');
    const proc = await this.content.procedure(companyId, procedureKey);
    const ctx = await this.client.call<EngineeringContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(rec.assetId)}/engineering-context`, { companyId });
    const simulation = proc.status !== 'APPROVED';
    const readiness = checkProcedureReadiness(proc.document, ctx, new Date().toISOString(), { allowUnapprovedProcedure: simulation && this.cfg.allowDraftSimulation });
    if (!readiness.issuable) throw new ConflictException({ message: `Procedure ${procedureKey} v${proc.version} cannot be issued for this asset`, gaps: readiness.gaps.filter((g) => g.blocking) });
    return { procedureKey, proc, simulation, gaps: readiness.gaps, equipmentType: ctx.equipmentType };
  }

  /** Opens an assurance record with the procedure version frozen (inside the caller's transaction). */
  async openRecord(
    tx: Tx,
    p: Principal,
    rec: { id: string; assetId: string; triggerKind: Prisma.AssuranceRecordCreateInput['triggerKind']; requirementVersionId: string },
    ready: Awaited<ReturnType<RecordsService['readiness']>>,
    extra: Record<string, unknown> = {},
  ) {
    const { proc, procedureKey, simulation } = ready;
    // Phase 5: the acceptance criteria sets in force at issue are pinned on the record (ADR-086).
    const requirement = await tx.maintenanceRequirementVersion.findUnique({ where: { id: rec.requirementVersionId }, select: { requirement: { select: { requirementKey: true } } } });
    const candidates = ready.equipmentType
      ? await tx.acceptanceCriteriaSetVersion.findMany({ where: { companyId: p.companyId, status: 'APPROVED', equipmentTypes: { has: ready.equipmentType } }, include: { set: { select: { setKey: true } } } })
      : [];
    const criteria = selectCriteriaVersions(candidates.map(asVersion), { equipmentType: ready.equipmentType ?? '', procedureKey, requirementKey: requirement?.requirement.requirementKey ?? null }, new Date().toISOString());
    // A follow-up of a shortfall or a reopened record (FOLLOW_UP_RAISED names the recommendation).
    const origin = await tx.assuranceRecordEvent.findFirst({
      where: { companyId: p.companyId, eventType: 'FOLLOW_UP_RAISED', payload: { path: ['recommendationId'], equals: rec.id } },
      select: { assuranceRecordId: true },
    });
    const record = await tx.assuranceRecord.create({
      data: {
        companyId: p.companyId,
        recordNumber: await this.nextRecordNumber(tx, p.companyId),
        assetId: rec.assetId,
        recommendationId: rec.id,
        requirementVersionId: rec.requirementVersionId,
        procedureVersionId: proc.id,
        triggerKind: rec.triggerKind,
        acceptanceCriteriaVersionIds: criteria.pinned.map((v) => v.id).sort(),
        followUpOfRecordId: origin?.assuranceRecordId ?? null,
      },
    });
    await this.appendEvent(tx, p, record.id, {
      eventType: 'RECORD_OPENED',
      payload: {
        recommendationId: rec.id, procedureKey, procedureVersion: proc.version, procedureStatus: proc.status, procedureSha256: proc.documentSha256, simulation,
        acceptanceCriteria: criteria.pinned.map((v) => ({ versionId: v.id, setKey: v.setKey, version: v.version })), acceptanceCriteriaSkipped: criteria.skipped,
        ...(origin ? { followUpOfRecordId: origin.assuranceRecordId } : {}), ...extra,
      },
    });
    return record;
  }

  list(p: Principal, assetId?: string) {
    return this.prisma.assuranceRecord.findMany({
      where: { companyId: p.companyId, ...(assetId ? { assetId } : {}) },
      select: {
        id: true, recordNumber: true, assetId: true, triggerKind: true, executionStatus: true, verificationStatus: true,
        outcomeStatus: true, assuranceStatus: true, engineeringReviewRequired: true, createdAt: true, sealedAt: true,
        procedureVersion: { select: { version: true, status: true, procedure: { select: { procedureKey: true, title: true } } } },
        // Phase 4: lets the alert centre follow anomaly -> recommendation -> record -> work order.
        recommendationId: true,
        workOrderLinks: { select: { fsm: true, fsmJobId: true, fsmJobNumber: true, fsmStatus: true, lastSyncedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async detail(p: Principal, id: string) {
    const r = await this.prisma.assuranceRecord.findFirst({
      where: { id, companyId: p.companyId },
      include: {
        events: { orderBy: { seq: 'asc' } },
        procedureVersion: { select: { version: true, status: true, procedure: { select: { procedureKey: true, title: true } } } },
        requirementVersion: { select: { version: true, status: true, requirement: { select: { requirementKey: true, title: true } } } },
        recommendation: true,
        workOrderLinks: true,
      },
    });
    if (!r) throw new NotFoundException('Record not found');
    const chain = verifyAuditChain(r.events.map((e) => ({ entry: entryOf(e), entryHash: e.entryHash })));
    return { ...r, historyIntegrity: chain };
  }
}
