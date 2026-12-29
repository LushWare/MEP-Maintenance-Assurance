import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import path from 'node:path';
import { canonicalJson } from '@tscrm/assurance-contracts';
import { formActivity, sha256Hex, verifyAuditChain, type RenderedSection } from '@tscrm/assurance-core';
import { FileStore, FileStoreError, findUp, PrismaService, type Principal } from '@tscrm/service-kit';
import { EvidenceStore } from '../inspections/evidence.store';
import { VerificationService } from '../inspections/verification.service';
import { entryOf, RecordsService } from './records.service';

export const REPORT_SCHEMA = 'hvactor.assurance.verification-report/v1';
const ISSUER_ROLES = ['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER'];
const TX = { timeout: 20_000 };

/** Issued reports: content-addressed JSON files (REPORTS_DIR, default <repo>/.data/reports). */
@Injectable()
export class ReportStore {
  readonly files: FileStore;
  constructor() {
    const root = findUp('pnpm-workspace.yaml') ?? process.cwd();
    this.files = new FileStore(path.resolve(process.env.REPORTS_DIR?.trim() || path.join(root, '.data', 'reports')));
    new Logger('ReportStore').log(`reports directory ${this.files.dir}`);
  }
}

/**
 * The verification report of one assurance record (doc 26 §3): everything a reviewer or an
 * auditor needs in one document. It shows what was asked and answered, measured, evidenced,
 * signed, evaluated and decided, with every hash. Built from the stored records only (nothing is
 * recomputed except integrity checks). It can be previewed at any time; issuing stores the exact
 * bytes as an immutable file whose SHA-256 is recorded in assurance_reports and in the record's
 * hash-chained history.
 */
@Injectable()
export class ReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: RecordsService,
    private readonly verification: VerificationService,
    private readonly evidence: EvidenceStore,
    private readonly store: ReportStore,
  ) {}

  async build(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({
      where: { id: recordId, companyId: p.companyId },
      include: {
        events: { orderBy: { seq: 'asc' } },
        procedureVersion: { select: { id: true, version: true, status: true, documentSha256: true, procedure: { select: { procedureKey: true, title: true } } } },
        requirementVersion: { select: { version: true, status: true, requirement: { select: { requirementKey: true, title: true } } } },
        workOrderLinks: { select: { fsm: true, fsmJobId: true, fsmJobNumber: true, fsmWorkOrderId: true } },
      },
    });
    if (!record) throw new NotFoundException('Record not found');
    const inspection = await this.prisma.inspectionInstance.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' } });

    let asset: Record<string, unknown> = { id: record.assetId };
    try {
      const ctx = await this.verification.context(p.companyId, record.assetId);
      asset = { id: record.assetId, assetTag: ctx.assetTag ?? null, equipmentType: ctx.equipmentType, configuration: ctx.configuration, criticality: ctx.criticality ?? null };
    } catch {
      asset = { id: record.assetId, note: 'Asset details were unavailable when the report was generated' };
    }

    const integrity = verifyAuditChain(record.events.map((e) => ({ entry: entryOf(e), entryHash: e.entryHash })));
    const events = record.events.map((e) => ({
      seq: e.seq, eventType: e.eventType, statusKind: e.statusKind, fromStatus: e.fromStatus, toStatus: e.toStatus,
      actorId: e.actorId, actorRoles: e.actorRoles, justification: e.justification, occurredAt: e.occurredAt.toISOString(), entryHash: e.entryHash,
    }));
    const decisions = record.events
      .filter((e) => e.statusKind === 'VERIFICATION' || e.statusKind === 'OUTCOME' || e.eventType === 'ENGINEERING_REVIEW' || e.eventType === 'INSPECTION_RETURNED')
      .map((e) => ({ seq: e.seq, eventType: e.eventType, statusKind: e.statusKind, fromStatus: e.fromStatus, toStatus: e.toStatus, actorId: e.actorId, actorRoles: e.actorRoles, justification: e.justification, occurredAt: e.occurredAt.toISOString() }));
    const signOffs = record.events
      .filter((e) => e.eventType === 'SIGNED_OFF')
      .map((e) => ({ seq: e.seq, actorId: e.actorId, occurredAt: e.occurredAt.toISOString(), ...(e.payload as Record<string, unknown>) }));

    const clarifications = (await this.prisma.clarificationRequest.findMany({ where: { assuranceRecordId: record.id }, orderBy: { requestedAt: 'asc' } }))
      .map((c) => ({ id: c.id, stepKey: c.stepKey, question: c.question, requestedBy: c.requestedBy, requestedAt: c.requestedAt.toISOString(), answer: c.answer, answeredBy: c.answeredBy, answeredAt: c.answeredAt?.toISOString() ?? null }));

    const evaluations = await this.prisma.verificationEvaluation.findMany({ where: { assuranceRecordId: record.id }, orderBy: { evaluatedAt: 'desc' } });
    const latest = evaluations[0] ?? null;

    let inspectionPart: Record<string, unknown> | null = null;
    if (inspection) {
      const [responses, measurements, evidence, findings, batches] = await Promise.all([
        this.prisma.inspectionResponse.findMany({ where: { inspectionId: inspection.id }, orderBy: [{ stepKey: 'asc' }, { revision: 'asc' }] }),
        this.prisma.inspectionMeasurement.findMany({ where: { inspectionId: inspection.id }, orderBy: [{ measurementKey: 'asc' }, { revision: 'asc' }] }),
        this.prisma.evidenceItem.findMany({ where: { inspectionId: inspection.id }, orderBy: { capturedAt: 'asc' } }),
        this.prisma.inspectionFinding.findMany({ where: { inspectionId: inspection.id }, orderBy: { createdAt: 'asc' } }),
        this.prisma.inspectionSyncBatch.findMany({ where: { inspectionId: inspection.id }, orderBy: { receivedAt: 'asc' } }),
      ]);
      const sections = (inspection.renderedForm as unknown as RenderedSection[]) ?? [];
      const inputs = await this.verification.inputs(this.prisma, inspection.id);
      const activity = formActivity(sections, inputs.responses);
      // The current revision of each answer and measurement, with every earlier one kept beside it:
      // a correction never hides what was recorded first (rows are ordered by revision).
      const latestBy = <T extends { revision: number }>(rows: T[], key: (r: T) => string) => {
        const m = new Map<string, { row: T; revisions: number; earlier: T[] }>();
        for (const r of rows) {
          const k = key(r);
          const prev = m.get(k);
          m.set(k, { row: r, revisions: (prev?.revisions ?? 0) + 1, earlier: prev ? [...prev.earlier, prev.row] : [] });
        }
        return m;
      };
      const answers = latestBy(responses, (r) => r.stepKey);
      const values = latestBy(measurements, (r) => r.measurementKey);

      // Evidence files are re-read and re-hashed: the report states whether each still matches.
      const evidenceRows = [];
      for (const e of evidence) {
        let fileIntegrity = 'VERIFIED';
        try { await this.evidence.read(e.storageKey, e.sha256); } catch (err) { fileIntegrity = (err as Error).message.includes('missing') ? 'MISSING' : (err as Error).message.includes('match') ? 'HASH_MISMATCH' : 'NOT_FOUND'; }
        evidenceRows.push({ id: e.id, stepKey: e.stepKey, kind: e.kind, mimeType: e.mimeType, sizeBytes: e.sizeBytes, sha256: e.sha256, capturedAt: e.capturedAt.toISOString(), capturedBy: e.capturedBy, offline: e.syncBatchId !== null, fileIntegrity });
      }

      inspectionPart = {
        id: inspection.id, status: inspection.status, configuration: inspection.configuration,
        startedAt: inspection.startedAt?.toISOString() ?? null, startedBy: inspection.startedBy,
        submittedAt: inspection.submittedAt?.toISOString() ?? null, submittedBy: inspection.submittedBy,
        sections: sections.map((s) => ({
          key: s.key, title: s.title,
          steps: s.steps.map((st) => {
            const a = answers.get(st.key);
            const act = activity.steps[st.key];
            return {
              key: st.key, title: st.title, stepType: st.stepType, required: st.required ?? false,
              applies: act ? (act.active ? 'YES' : act.undetermined ? 'UNDETERMINED' : 'NO') : 'YES',
              notApplicableReason: act && !act.active ? act.reason : null,
              answer: a ? {
                completed: a.row.completed, value: a.row.value, notes: a.row.notes, respondedBy: a.row.respondedBy, respondedAt: a.row.respondedAt.toISOString(), revision: a.row.revision, revisions: a.revisions, offline: a.row.syncBatchId !== null,
                earlier: a.earlier.map((e) => ({ revision: e.revision, completed: e.completed, value: e.value, notes: e.notes, respondedBy: e.respondedBy, respondedAt: e.respondedAt.toISOString() })),
              } : null,
            };
          }),
        })),
        measurements: [...values.values()].map(({ row: m, revisions, earlier }) => ({
          key: m.measurementKey, phase: m.phase, value: m.value, unit: m.unit, uncertainty: m.uncertainty, method: m.method, instrumentId: m.instrumentId,
          measuredAt: m.measuredAt.toISOString(), recordedBy: m.recordedBy, revision: m.revision, revisions,
          earlier: earlier.map((e) => ({ revision: e.revision, value: e.value, unit: e.unit, method: e.method, measuredAt: e.measuredAt.toISOString(), recordedBy: e.recordedBy })),
          telemetryWindow: m.telemetryWindowStart ? { start: m.telemetryWindowStart.toISOString(), end: m.telemetryWindowEnd?.toISOString() ?? null, samples: m.sampleCount } : null,
          operatingConditionConfirmed: m.operatingConditionConfirmed, offline: m.syncBatchId !== null,
        })),
        evidence: evidenceRows,
        findings: findings.map((f) => ({ id: f.id, stepKey: f.stepKey, defect: f.defect, description: f.description, resolved: f.resolved, resolvedBy: f.resolvedBy, resolvedAt: f.resolvedAt?.toISOString() ?? null, resolutionNote: f.resolutionNote })),
        offlineSync: batches.map((b) => ({ id: b.id, deviceId: b.deviceId, submittedBy: b.submittedBy, receivedAt: b.receivedAt.toISOString(), itemCount: b.itemCount, applied: b.applied, replayed: b.replayed, rejected: b.rejected })),
      };
    }

    const content = {
      schema: REPORT_SCHEMA,
      generatedAt: new Date().toISOString(),
      generatedBy: { id: p.id, roles: [...p.roles] },
      simulation: record.procedureVersion.status !== 'APPROVED',
      record: {
        id: record.id, recordNumber: record.recordNumber, triggerKind: record.triggerKind, triggerRuleKey: record.triggerRuleKey,
        executionStatus: record.executionStatus, verificationStatus: record.verificationStatus, outcomeStatus: record.outcomeStatus, assuranceStatus: record.assuranceStatus,
        engineeringReviewRequired: record.engineeringReviewRequired, engineeringReviewedBy: record.engineeringReviewedBy, engineeringReviewedAt: record.engineeringReviewedAt?.toISOString() ?? null,
        performedBy: record.performedBy, createdAt: record.createdAt.toISOString(), sealedAt: record.sealedAt?.toISOString() ?? null, snapshotSha256: record.snapshotSha256,
        workOrders: record.workOrderLinks.map((w) => ({ fsm: w.fsm, jobId: w.fsmJobId, jobNumber: w.fsmJobNumber, workOrderId: w.fsmWorkOrderId })),
      },
      asset,
      requirement: { key: record.requirementVersion.requirement.requirementKey, title: record.requirementVersion.requirement.title, version: record.requirementVersion.version, status: record.requirementVersion.status },
      procedure: {
        key: record.procedureVersion.procedure.procedureKey, title: record.procedureVersion.procedure.title, versionId: record.procedureVersion.id,
        version: record.procedureVersion.version, status: record.procedureVersion.status, documentSha256: record.procedureVersion.documentSha256,
      },
      inspection: inspectionPart,
      signOffs,
      clarifications,
      verification: latest ? {
        evaluationId: latest.id, trigger: latest.trigger, evaluatedAt: latest.evaluatedAt.toISOString(), outcome: latest.outcome, outcomeExplanation: latest.outcomeExplanation,
        suggestedVerificationStatus: latest.suggestedVerificationStatus, engineeringReviewRequired: latest.engineeringReviewRequired, caveats: latest.caveats,
        criteria: latest.criteria, inputsSha256: latest.inputsSha256, engineVersion: latest.engineVersion, evaluationCount: evaluations.length,
      } : null,
      decisions,
      history: { integrity, head: events.at(-1)?.entryHash ?? null, events },
    };
    const bytes = Buffer.from(canonicalJson(content), 'utf8');
    return { content, bytes, sha256: sha256Hex(bytes), record };
  }

  /** The report as it would be issued now (not stored). */
  async preview(p: Principal, recordId: string) {
    const { content, sha256 } = await this.build(p, recordId);
    return { ...content, contentSha256: sha256 };
  }

  /** Stores the report as an immutable, content-addressed file and records it on the record. */
  async issue(p: Principal, recordId: string) {
    if (!p.roles.some((r) => ISSUER_ROLES.includes(r))) throw new ForbiddenException('A maintenance supervisor, HVAC engineer or facility manager issues verification reports');
    const { content, bytes, sha256, record } = await this.build(p, recordId);
    const inspection = content.inspection as { status?: string } | null;
    if (!inspection || (inspection.status !== 'SUBMITTED' && inspection.status !== 'LOCKED')) {
      throw new ConflictException('A verification report is issued once the inspection has been submitted');
    }
    const stored = await this.store.files.put(bytes);
    if (stored.sha256 !== sha256) throw new BadRequestException('Report hash mismatch');
    return this.prisma.$transaction(async (tx) => {
      const report = await tx.assuranceReport.create({
        data: {
          companyId: p.companyId, scope: 'RECORD', scopeId: record.id,
          periodStart: record.createdAt, periodEnd: new Date(content.generatedAt),
          parameters: { kind: 'VERIFICATION_REPORT', schema: REPORT_SCHEMA, recordNumber: record.recordNumber, simulation: content.simulation, historyHead: content.history.head, sizeBytes: stored.sizeBytes },
          storageKey: stored.storageKey, sha256, generatedBy: p.id,
        },
      });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'REPORT_ISSUED', payload: { reportId: report.id, schema: REPORT_SCHEMA, sha256, historyHead: content.history.head } });
      return report;
    }, TX);
  }

  async list(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId }, select: { id: true } });
    if (!record) throw new NotFoundException('Record not found');
    return this.prisma.assuranceReport.findMany({ where: { companyId: p.companyId, scope: 'RECORD', scopeId: record.id }, orderBy: { generatedAt: 'desc' } });
  }

  /** An issued report's exact bytes, re-hashed on every read. */
  async content(p: Principal, reportId: string) {
    const report = await this.prisma.assuranceReport.findFirst({ where: { id: reportId, companyId: p.companyId } });
    if (!report) throw new NotFoundException('Report not found');
    try {
      return { report, bytes: await this.store.files.read(report.storageKey, report.sha256) };
    } catch (e) {
      if (e instanceof FileStoreError) throw new NotFoundException(e.code === 'HASH_MISMATCH' ? 'Report file does not match its recorded hash' : 'Report file missing from storage');
      throw e;
    }
  }
}
