import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { canonicalJson, storableJson, type AssuranceReviewPolicyDocument, type OutcomeClassification, type ProcedureStep, type ReviewRequirement } from '@tscrm/assurance-contracts';
import {
  approvalState, areaRestoration, assuranceStage, canFinalize, canReopen, chainAuditEntry, checkOverride, checkReviewPolicy, deriveAssuranceStatus, effectivenessGroups,
  improvementSummary, outcomeTrend, reviewRequirement, sha256Hex, usableComparability, verifyAuditChain,
  type ApprovalState, type AreaComplianceCheck, type DecisionView, type OutcomeAssessment, type RecordOutcomeRow, type RenderedSection,
} from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { AREA_CATEGORY, VerificationService } from '../inspections/verification.service';
import { RecommendationsService } from '../recommendations/recommendations.service';
import { RecordStatusService, systemPrincipal } from '../records/record-status';
import { RecordsService } from '../records/records.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
type RecordRow = Prisma.AssuranceRecordGetPayload<object>;
type DecisionRow = Prisma.AssuranceDecisionGetPayload<object>;

const TX = { timeout: 20_000 };
const REVIEWER_ROLES = ['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'];
const CRIT_RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
const FINAL = ['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL'] as const;

export interface DecisionInput {
  kind: 'APPROVE' | 'REJECT' | 'OVERRIDE' | 'REQUEST_MEASUREMENTS' | 'AMEND';
  reason?: string;
  explanation?: string;
  finalOutcome?: string;
  /** REQUEST_MEASUREMENTS: what to measure; AMEND: { note }. */
  measurements?: { measurementKey: string; note?: string }[];
  note?: string;
}

export interface AssetSummary { id: string; assetTag: string; name: string; equipmentType: string; facilityId: string | null; facilityName: string | null; criticality: string | null }

const decisionEntry = (d: Pick<DecisionRow, 'assuranceRecordId' | 'seq' | 'kind' | 'assessmentId' | 'automatedOutcome' | 'finalOutcome' | 'reason' | 'explanation' | 'details' | 'decidedBy' | 'decidedRoles' | 'createdAt'>) => ({
  assuranceRecordId: d.assuranceRecordId, seq: d.seq, kind: d.kind, assessmentId: d.assessmentId, automatedOutcome: d.automatedOutcome,
  finalOutcome: d.finalOutcome, reason: d.reason, explanation: d.explanation, details: d.details ?? null, decidedBy: d.decidedBy,
  decidedRoles: d.decidedRoles, createdAt: d.createdAt.toISOString(),
});

const roleList = (p: Principal) => (p.kind === 'service' ? ['SYSTEM'] : [...p.roles]);

/**
 * Outcome assurance (Phase 5, Engine A, brief §10.6-§10.9, §11-§13): who must approve an outcome,
 * the approvals, engineering overrides (the automated result is kept beside them), measurement
 * requests, finalization (the record is sealed and hashed), reopening and amendment (decisions:
 * a sealed record is never edited), exceptions and effectiveness analytics. The classification
 * itself is the deterministic engine's (VerificationService); people decide only what is theirs.
 */
@Injectable()
export class OutcomeAssuranceService {
  private readonly log = new Logger('OutcomeAssuranceService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly records: RecordsService,
    private readonly status: RecordStatusService,
    private readonly verification: VerificationService,
    private readonly recs: RecommendationsService,
    private readonly outbox: OutboxService,
  ) {}

  // ------------------------------------------------------------------ review policy

  async policy(db: Db, companyId: string): Promise<{ version: number; document: AssuranceReviewPolicyDocument } | null> {
    const row = await db.assuranceReviewPolicy.findFirst({ where: { companyId }, orderBy: { version: 'desc' } });
    return row ? { version: row.version, document: row.document as unknown as AssuranceReviewPolicyDocument } : null;
  }

  policyVersions(p: Principal) {
    return this.prisma.assuranceReviewPolicy.findMany({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, take: 50 });
  }

  /** A new review policy version: organisational choices (who approves), no engineering values. */
  async setPolicy(p: Principal, document: unknown, changeNote: string) {
    const problems = checkReviewPolicy(document);
    if (problems.length) throw new BadRequestException({ message: 'The review policy is not valid', problems });
    if (!changeNote || changeNote.trim().length < 10) throw new BadRequestException('Say what changed and why (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assurance_review_policy:${p.companyId}`}))`;
      const last = await tx.assuranceReviewPolicy.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' } });
      return tx.assuranceReviewPolicy.create({ data: { companyId: p.companyId, version: (last?.version ?? 0) + 1, document: document as Prisma.InputJsonValue, changeNote: changeNote.trim(), createdBy: p.id } });
    });
  }

  // ------------------------------------------------------------------ state

  /** Highest of the asset's and its served areas' approved criticality (asset-service context). */
  private async criticality(record: RecordRow): Promise<string | null> {
    try {
      const ctx = await this.verification.context(record.companyId, record.assetId);
      const c = [ctx.criticality ?? null, ctx.contextAttributes?.['area.criticality'] ?? null].filter((x): x is string => !!x && !!CRIT_RANK[x]);
      return c.sort((a, b) => CRIT_RANK[b]! - CRIT_RANK[a]!)[0] ?? null;
    } catch (e) {
      this.log.warn(`criticality of ${record.assetId}: ${(e as Error).message}`);
      return null;
    }
  }

  private async decisions(db: Db, recordId: string) {
    return db.assuranceDecision.findMany({ where: { assuranceRecordId: recordId }, orderBy: { seq: 'asc' } });
  }

  /** Measurement requests not yet answered by a measurement of every key they list. */
  private async openRequests(db: Db, recordId: string, decisions: DecisionRow[]) {
    const reqs = decisions.filter((d) => d.kind === 'REQUEST_MEASUREMENTS');
    if (!reqs.length) return [];
    const inspection = await db.inspectionInstance.findFirst({ where: { assuranceRecordId: recordId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    const ms = inspection ? await db.inspectionMeasurement.findMany({ where: { inspectionId: inspection.id }, select: { measurementKey: true, createdAt: true } }) : [];
    return reqs.flatMap((r) => {
      const items = ((r.details ?? []) as { measurementKey: string; note?: string }[]);
      const missing = items.filter((i) => !ms.some((m) => m.measurementKey === i.measurementKey && m.createdAt > r.createdAt));
      return missing.length ? [{ decisionId: r.id, requestedBy: r.decidedBy, requestedAt: r.createdAt, reason: r.reason, missing }] : [];
    });
  }

  /** Everything finalization and the screens need, from stored facts only. */
  async state(db: Db, record: RecordRow, opts: { criticality?: string | null } = {}) {
    const [assessment, decisions, policy] = await Promise.all([
      db.outcomeAssessment.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' } }),
      this.decisions(db, record.id),
      this.policy(db, record.companyId),
    ]);
    const criticality = opts.criticality !== undefined ? opts.criticality : await this.criticality(record);
    const classification = (assessment?.classification ?? null) as OutcomeClassification | null;
    const req = classification
      ? reviewRequirement(policy?.document ?? null, { criticality, classification })
      : { requirement: 'SUPERVISOR' as ReviewRequirement, reasons: ['No outcome assessment yet'] };
    let requirement = req.requirement;
    const reasons = [...req.reasons];
    if (assessment?.engineeringReviewRequired && (requirement === 'AUTO' || requirement === 'SUPERVISOR')) {
      requirement = 'ENGINEER';
      reasons.push('The assessment requires engineering review');
    }
    const views: DecisionView[] = decisions.map((d) => ({ kind: d.kind, decidedBy: d.decidedBy, roles: d.decidedRoles, assessmentId: d.assessmentId, finalOutcome: d.finalOutcome, createdAt: d.createdAt.toISOString() }));
    const approval = approvalState(requirement, views, { assessmentId: assessment?.id ?? null, performers: record.performedBy });
    const open = await this.openRequests(db, record.id, decisions);
    const reopened = decisions.some((d) => d.kind === 'REOPEN');
    const finalOutcome = record.finalOutcome ?? approval.override?.to ?? null;
    return { assessment, decisions, policy, criticality, classification, requirement, requirementReasons: reasons, approval, openRequests: open, reopened, finalOutcome };
  }

  private finalizeCheck(record: RecordRow, s: Awaited<ReturnType<OutcomeAssuranceService['state']>>) {
    return canFinalize({
      sealed: record.sealedAt !== null, verificationStatus: record.verificationStatus, executionStatus: record.executionStatus,
      classification: s.classification, finalOutcome: s.approval.override?.to ?? null, requirement: s.requirement, approval: s.approval, openRequests: s.openRequests.length,
    });
  }

  // ------------------------------------------------------------------ view

  async view(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId } });
    if (!record) throw new NotFoundException('Record not found');
    const [s, inspection, exceptions, assessments] = await Promise.all([
      this.state(this.prisma, record),
      this.prisma.inspectionInstance.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.assuranceException.findMany({ where: { assuranceRecordId: record.id }, orderBy: [{ status: 'asc' }, { raisedAt: 'asc' }] }),
      this.prisma.outcomeAssessment.findMany({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' }, select: { id: true, classification: true, explanation: true, createdAt: true, evaluationId: true, criteriaVersionIds: true, engineVersion: true }, take: 50 }),
    ]);
    const steps = ((inspection?.renderedForm ?? []) as unknown as RenderedSection[]).flatMap((x) => x.steps as ProcedureStep[]).filter((st) => st.measurement);
    const measured = inspection ? await this.prisma.inspectionMeasurement.findMany({ where: { inspectionId: inspection.id }, select: { measurementKey: true, phase: true } }) : [];
    const keys = (phase: string) => steps.filter((st) => st.measurement!.phase === phase).map((st) => st.measurement!.measurementKey);
    const captured = (phase: string) => [...new Set(measured.filter((m) => m.phase === phase).map((m) => m.measurementKey))];
    const stage = assuranceStage({
      execution: record.executionStatus, verification: record.verificationStatus,
      inspection: inspection ? { status: inspection.status, preRequired: keys('PRE'), preCaptured: captured('PRE'), postRequired: keys('POST'), postCaptured: captured('POST'), workStarted: !!inspection.workStartedAt || captured('POST').length > 0 } : null,
      classification: s.classification, finalOutcome: record.finalOutcome ?? s.approval.override?.to ?? null, sealed: record.sealedAt !== null, reopened: s.reopened,
      requirement: s.requirement, approval: s.approval,
    });
    const a = (s.assessment?.assessment ?? null) as unknown as OutcomeAssessment | null;
    const chain = verifyAuditChain(s.decisions.map((d) => ({ entry: decisionEntry(d), entryHash: d.entryHash })));
    return {
      record: {
        id: record.id, recordNumber: record.recordNumber, assetId: record.assetId, executionStatus: record.executionStatus, verificationStatus: record.verificationStatus,
        outcomeStatus: record.outcomeStatus, assuranceStatus: record.assuranceStatus, finalOutcome: record.finalOutcome, reviewRequirement: record.reviewRequirement,
        sealedAt: record.sealedAt, sealedBy: record.sealedBy, snapshotSha256: record.snapshotSha256, performedBy: record.performedBy,
        acceptanceCriteriaVersionIds: record.acceptanceCriteriaVersionIds, followUpOfRecordId: record.followUpOfRecordId,
      },
      stage,
      assessment: s.assessment ? { id: s.assessment.id, classification: s.assessment.classification, explanation: s.assessment.explanation, createdAt: s.assessment.createdAt, inputsSha256: s.assessment.inputsSha256, engineVersion: s.assessment.engineVersion, detail: a } : null,
      // Before/after of every compared criterion, for the visual.
      pairs: (a?.criteria ?? []).filter((c) => c.comparison).map((c) => ({
        criterionKey: c.criterionKey, label: c.label, mandatory: c.mandatory, result: c.result, preKey: c.preKey, postKey: c.postKey,
        pre: c.comparison!.pre, post: c.comparison!.post, unit: c.comparison!.unit, limitValue: c.limitValue, verdict: c.comparison!.verdict,
        percentChange: c.comparison!.percentChange, comparability: c.comparability?.status ?? null, explanation: c.comparison!.explanation,
      })),
      history: assessments,
      review: {
        criticality: s.criticality, requirement: s.requirement, reasons: s.requirementReasons, policyVersion: s.policy?.version ?? null,
        approval: s.approval, openRequests: s.openRequests, finalize: this.finalizeCheck(record, s), reopened: s.reopened,
      },
      decisions: s.decisions.map((d) => ({ ...d, entryHash: undefined, prevHash: undefined })),
      decisionIntegrity: chain,
      exceptions,
      // Served areas, read only here (POST .../area-check records exceptions).
      area: await this.areaState(record),
    };
  }

  // ------------------------------------------------------------------ decisions

  private async appendDecision(tx: Tx, p: Principal, record: RecordRow, d: { kind: DecisionRow['kind']; assessmentId?: string | null; automatedOutcome?: OutcomeClassification | null; finalOutcome?: string | null; reason?: string | null; explanation?: string | null; details?: unknown }) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assurance_decisions:${record.id}`}))`;
    const last = await tx.assuranceDecision.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { seq: 'desc' } });
    const row = {
      assuranceRecordId: record.id, seq: (last?.seq ?? 0) + 1, kind: d.kind, assessmentId: d.assessmentId ?? null, automatedOutcome: d.automatedOutcome ?? null,
      finalOutcome: (d.finalOutcome ?? null) as DecisionRow['finalOutcome'], reason: d.reason?.trim() || null, explanation: d.explanation?.trim() || null,
      details: (d.details == null ? null : storableJson(d.details)) as Prisma.JsonValue, decidedBy: p.id, decidedRoles: roleList(p), createdAt: new Date(),
    };
    const prevHash = last?.entryHash ?? null;
    return tx.assuranceDecision.create({
      data: { ...row, companyId: record.companyId, details: (row.details ?? Prisma.JsonNull) as Prisma.InputJsonValue, prevHash, entryHash: chainAuditEntry(prevHash, decisionEntry(row)) },
    });
  }

  async decide(p: Principal, recordId: string, input: DecisionInput) {
    if (p.kind !== 'user') throw new ForbiddenException('Decisions are taken by people');
    const result = await this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      const s = await this.state(tx, record);
      const isReviewer = p.roles.some((r) => REVIEWER_ROLES.includes(r));
      const performer = record.performedBy.includes(p.id);
      if (input.kind === 'AMEND') {
        if (!record.sealedAt) throw new ConflictException('An amendment adds to a final record; before that, the record itself is changed');
        if (!isReviewer) throw new ForbiddenException('Only a maintenance supervisor or HVAC engineer amends a final record');
        if (!input.note || input.note.trim().length < 10 || !input.reason || input.reason.trim().length < 10) throw new BadRequestException('An amendment states what is added (note) and why (reason), 10 characters or more each');
        const d = await this.appendDecision(tx, p, record, { kind: 'AMEND', assessmentId: s.assessment?.id, reason: input.reason, details: { note: input.note.trim() } });
        await this.records.appendEvent(tx, p, record.id, { eventType: 'RECORD_AMENDED', payload: { decisionId: d.id, note: input.note.trim() }, justification: input.reason });
        return d;
      }
      if (record.sealedAt) throw new ConflictException('The record is final; reopen it or add an amendment');
      if (!s.assessment || !s.classification) throw new ConflictException('There is no outcome assessment yet');

      if (input.kind === 'OVERRIDE') {
        const c = checkOverride({ userId: p.id, roles: p.roles }, { performers: record.performedBy, automated: s.classification, to: input.finalOutcome ?? '', reason: input.reason, explanation: input.explanation, sealed: false });
        if (!c.allowed) throw new ConflictException(c.reason);
        if (s.approval.override) throw new ConflictException(`This assessment was already overridden to ${s.approval.override.to}; reject it first to override again`);
        const d = await this.appendDecision(tx, p, record, { kind: 'OVERRIDE', assessmentId: s.assessment.id, automatedOutcome: s.classification, finalOutcome: input.finalOutcome, reason: input.reason, explanation: input.explanation });
        await this.records.appendEvent(tx, p, record.id, { eventType: 'OUTCOME_OVERRIDDEN', fromStatus: s.classification, toStatus: input.finalOutcome, justification: input.reason, payload: { decisionId: d.id, assessmentId: s.assessment.id, explanation: input.explanation } });
        return d;
      }
      if (!isReviewer) throw new ForbiddenException('Only a maintenance supervisor or HVAC engineer reviews an outcome');

      if (input.kind === 'REQUEST_MEASUREMENTS') {
        const items = (input.measurements ?? []).filter((m) => m.measurementKey?.trim());
        if (!items.length) throw new BadRequestException('List the measurements to take');
        if (!input.reason || input.reason.trim().length < 10) throw new BadRequestException('Say why the measurements are needed (10 characters or more)');
        const inspection = await tx.inspectionInstance.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' } });
        const stepKeys = new Set(((inspection?.renderedForm ?? []) as unknown as RenderedSection[]).flatMap((x) => x.steps as ProcedureStep[]).filter((st) => st.measurement).map((st) => st.measurement!.measurementKey));
        const known = (k: string) => stepKeys.has(k) || (k.startsWith('followup.') && stepKeys.has(k.slice('followup.'.length)));
        const unknown = items.filter((i) => !known(i.measurementKey));
        if (unknown.length) throw new BadRequestException(`Not measurements of this inspection: ${unknown.map((u) => u.measurementKey).join(', ')}`);
        const d = await this.appendDecision(tx, p, record, { kind: 'REQUEST_MEASUREMENTS', assessmentId: s.assessment.id, reason: input.reason, details: items.map((i) => ({ measurementKey: i.measurementKey, note: i.note ?? null })) });
        await this.records.appendEvent(tx, p, record.id, { eventType: 'MEASUREMENTS_REQUESTED', justification: input.reason, payload: { decisionId: d.id, measurements: items } });
        return d;
      }

      if (performer) throw new ForbiddenException('Segregation of duties: you performed this work and cannot approve or reject its outcome');
      if (record.verificationStatus !== 'VERIFIED') throw new ConflictException(`The inspection must be verified first (verification is ${record.verificationStatus})`);
      if (input.kind === 'REJECT') {
        if (!input.reason || input.reason.trim().length < 10) throw new BadRequestException('Say why the outcome is rejected (10 characters or more)');
        const d = await this.appendDecision(tx, p, record, { kind: 'REJECT', assessmentId: s.assessment.id, automatedOutcome: s.classification, reason: input.reason, explanation: input.explanation });
        await this.records.appendEvent(tx, p, record.id, { eventType: 'OUTCOME_REJECTED', justification: input.reason, payload: { decisionId: d.id, assessmentId: s.assessment.id } });
        return d;
      }
      // APPROVE
      if (s.classification === 'PENDING_VERIFICATION') throw new ConflictException('The outcome is still pending measurements');
      if (s.classification === 'INCONCLUSIVE' && !s.approval.override) throw new ConflictException('An INCONCLUSIVE outcome is not approved: request the missing measurements, or an HVAC engineer overrides it with a justification');
      if (s.approval.approvals.some((x) => x.by === p.id)) throw new ConflictException('You already approved this assessment');
      const d = await this.appendDecision(tx, p, record, { kind: 'APPROVE', assessmentId: s.assessment.id, automatedOutcome: s.classification, finalOutcome: s.approval.override?.to ?? s.classification, reason: input.reason, explanation: input.explanation });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'OUTCOME_APPROVED', payload: { decisionId: d.id, assessmentId: s.assessment.id, as: p.roles.includes('HVAC_ENGINEER') ? 'ENGINEER' : 'SUPERVISOR' } });
      return d;
    }, TX);
    return { decision: { ...result, entryHash: undefined, prevHash: undefined } };
  }

  // ------------------------------------------------------------------ finalization

  /**
   * Finalizes the record: writes the final outcome (automated, or the approved override), the
   * review requirement that applied and the sealed snapshot with its SHA-256. The record is
   * immutable afterwards (DB guard). A shortfall raises a follow-up recommendation.
   */
  async finalize(p: Principal, recordId: string) {
    // Served-area condition is read before the transaction (another service) and sealed with the record.
    const pre = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId } });
    const area = pre && !pre.sealedAt ? await this.areaState(pre) : null;
    const out = await this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      if (p.kind === 'user' && !p.roles.some((r) => REVIEWER_ROLES.includes(r))) throw new ForbiddenException('Only a maintenance supervisor or HVAC engineer finalizes a record');
      const s = await this.state(tx, record);
      const check = this.finalizeCheck(record, s);
      if (!check.allowed) throw new ConflictException(check.reason);
      if (p.kind === 'service' && s.requirement !== 'AUTO') throw new ConflictException('Only an AUTO review requirement is finalized by the system');

      const cancelled = record.executionStatus === 'CANCELLED';
      const finalOutcome = cancelled ? null : ((s.approval.override?.to ?? s.classification) as (typeof FINAL)[number]);
      const engineer = s.approval.approvals.find((x) => x.as === 'ENGINEER')?.by ?? null;
      const now = new Date();
      const engineeringReviewedBy = record.engineeringReviewedBy ?? (record.engineeringReviewRequired ? engineer : null);
      const assuranceStatus = cancelled ? 'CANCELLED' : deriveAssuranceStatus({
        execution: record.executionStatus, verification: record.verificationStatus, outcome: finalOutcome!,
        engineeringReviewRequired: record.engineeringReviewRequired, engineeringReviewedBy,
      });
      if (!['ASSURED', 'PARTIALLY_ASSURED', 'NOT_ASSURED', 'CANCELLED'].includes(assuranceStatus)) throw new ConflictException(`Cannot finalize in status ${assuranceStatus}`);

      const decision = await this.appendDecision(tx, p, record, { kind: 'FINALIZE', assessmentId: s.assessment?.id, automatedOutcome: s.classification, finalOutcome: finalOutcome ?? s.classification ?? 'INCONCLUSIVE', details: { requirement: s.requirement, reasons: s.requirementReasons, approvals: s.approval.approvals } });
      const [decisions, exceptions, evidence] = await Promise.all([
        this.decisions(tx, record.id),
        tx.assuranceException.findMany({ where: { assuranceRecordId: record.id }, orderBy: { raisedAt: 'asc' } }),
        tx.evidenceItem.findMany({ where: { assuranceRecordId: record.id }, select: { id: true, kind: true, sha256: true, stepKey: true } }),
      ]);
      const inspectionEvidence = await tx.evidenceItem.findMany({ where: { inspectionId: { in: (await tx.inspectionInstance.findMany({ where: { assuranceRecordId: record.id }, select: { id: true } })).map((i) => i.id) } }, select: { id: true, kind: true, sha256: true, stepKey: true } });
      const a = s.assessment?.assessment as unknown as OutcomeAssessment | undefined;
      const snapshot = storableJson({
        schema: 'hvactor.assurance.record/v1',
        record: {
          id: record.id, recordNumber: record.recordNumber, assetId: record.assetId, recommendationId: record.recommendationId,
          requirementVersionId: record.requirementVersionId, procedureVersionId: record.procedureVersionId, acceptanceCriteriaVersionIds: record.acceptanceCriteriaVersionIds,
          executionStatus: record.executionStatus, verificationStatus: record.verificationStatus, automatedOutcome: record.outcomeStatus, performedBy: record.performedBy,
        },
        outcome: {
          classification: s.classification, finalOutcome, overridden: !!s.approval.override, assuranceStatus,
          reviewRequirement: s.requirement, requirementReasons: s.requirementReasons, criticality: s.criticality,
        },
        assessment: s.assessment ? {
          id: s.assessment.id, evaluationId: s.assessment.evaluationId, inputsSha256: s.assessment.inputsSha256, engineVersion: s.assessment.engineVersion,
          explanation: s.assessment.explanation, criteria: (a?.criteria ?? []).map((c) => ({ criterionKey: c.criterionKey, result: c.result, mandatory: c.mandatory, source: c.source, setKey: c.setKey, setVersion: c.setVersion, explanation: c.explanation })),
          measurements: a?.measurements ?? null,
        } : null,
        decisions: decisions.map((d) => ({ seq: d.seq, kind: d.kind, decidedBy: d.decidedBy, decidedRoles: d.decidedRoles, finalOutcome: d.finalOutcome, reason: d.reason, createdAt: d.createdAt.toISOString(), entryHash: d.entryHash })),
        exceptions: exceptions.map((x) => ({ category: x.category, subjectKey: x.subjectKey, status: x.status, blocking: x.blocking, resolution: x.resolution })),
        evidence: [...evidence, ...inspectionEvidence].filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i).map((e) => ({ id: e.id, kind: e.kind, stepKey: e.stepKey, sha256: e.sha256 })),
        area: area ? { restoration: area.restoration, since: area.since, areas: area.areas.map((x) => ({ code: x.code, checks: x.checks })) } : { restoration: null, note: 'Served areas could not be read at finalization' },
        finalizedBy: p.id,
        finalizedAt: now.toISOString(),
      });
      const sha = sha256Hex(canonicalJson(snapshot as unknown as Record<string, unknown>));
      await this.records.appendEvent(tx, p, record.id, { eventType: 'ASSURANCE_STATUS_DERIVED', statusKind: 'ASSURANCE', fromStatus: record.assuranceStatus, toStatus: assuranceStatus });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'RECORD_FINALIZED', payload: { decisionId: decision.id, finalOutcome, classification: s.classification, overridden: !!s.approval.override, reviewRequirement: s.requirement, snapshotSha256: sha } });
      const sealed = await tx.assuranceRecord.update({
        where: { id: record.id },
        data: {
          finalOutcome, reviewRequirement: s.requirement, assuranceStatus,
          ...(engineeringReviewedBy && !record.engineeringReviewedBy ? { engineeringReviewedBy, engineeringReviewedAt: now } : {}),
          sealedAt: now, sealedBy: p.id, finalSnapshot: snapshot as unknown as Prisma.InputJsonValue, snapshotSha256: sha,
        },
      });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.AssuranceOutcomeGenerated, module: 'assurance-outcome', companyId: record.companyId, subject: record.id,
        data: {
          assuranceRecordId: record.id, assetId: record.assetId, recordNumber: record.recordNumber, executionStatus: sealed.executionStatus, verificationStatus: sealed.verificationStatus,
          outcomeStatus: sealed.outcomeStatus, assuranceStatus, criteria: (a?.criteria ?? []).map((c) => ({ criterionKey: c.criterionKey, result: c.result })),
          snapshotSha256: sha, ...(s.classification && s.classification !== 'PENDING_VERIFICATION' ? { classification: s.classification } : {}),
          ...(finalOutcome ? { finalOutcome } : {}), overridden: !!s.approval.override, reviewRequirement: s.requirement, ...(s.assessment ? { assessmentId: s.assessment.id } : {}), finalizedBy: p.id,
        },
      });
      return { record: sealed, finalOutcome, policy: s.policy };
    }, TX);

    let followUpRecommendationId: string | null = null;
    if ((out.finalOutcome === 'PARTIALLY_SUCCESSFUL' || out.finalOutcome === 'UNSUCCESSFUL') && out.policy?.document.followUpOnShortfall !== false && p.kind === 'user') {
      followUpRecommendationId = await this.raiseFollowUp(p, out.record, `Final outcome ${out.finalOutcome}`);
    }
    return { recordId: out.record.id, finalOutcome: out.finalOutcome, assuranceStatus: out.record.assuranceStatus, snapshotSha256: out.record.snapshotSha256, followUpRecommendationId };
  }

  /** A follow-up engineering-review recommendation for a shortfall or a reopened record. Failure is reported, not hidden. */
  private async raiseFollowUp(p: Principal, record: RecordRow, why: string): Promise<string | null> {
    try {
      const r = await this.recs.raise(p, {
        assetId: record.assetId, outcome: 'ENGINEERING_REVIEW',
        title: `Follow-up of ${record.recordNumber}`,
        explanation: `${why}. Assurance record ${record.recordNumber} did not establish that the maintenance achieved its intended result; an HVAC engineer decides the follow-up work.`,
      });
      const id = (r as { id?: string; recommendation?: { id: string } }).recommendation?.id ?? (r as { id?: string }).id ?? null;
      await this.prisma.$transaction((tx) => this.records.appendEvent(tx, p, record.id, { eventType: 'FOLLOW_UP_RAISED', payload: { recommendationId: id, reason: why } }));
      return id;
    } catch (e) {
      this.log.warn(`follow-up for ${record.recordNumber}: ${(e as Error).message}`);
      await this.prisma.$transaction((tx) => this.records.appendEvent(tx, p, record.id, { eventType: 'FOLLOW_UP_NOT_RAISED', payload: { reason: why, error: (e as Error).message.slice(0, 500) } })).catch(() => undefined);
      return null;
    }
  }

  /** Records that the system may finalize: AUTO requirement, verified, SUCCESSFUL, approvals satisfied. */
  async autoFinalizeDue(): Promise<void> {
    const rows = await this.prisma.assuranceRecord.findMany({
      where: { sealedAt: null, verificationStatus: 'VERIFIED', outcomeStatus: 'SUCCESSFUL', engineeringReviewRequired: false },
      take: 100,
    });
    for (const r of rows) {
      try {
        const s = await this.state(this.prisma, r);
        if (s.requirement !== 'AUTO' || !this.finalizeCheck(r, s).allowed) continue;
        await this.finalize(systemPrincipal(r.companyId), r.id);
      } catch (e) {
        this.log.warn(`auto-finalize ${r.id}: ${(e as Error).message}`);
      }
    }
  }

  /** Reopens a final record: a decision (the sealed record is unchanged) and a follow-up recommendation. */
  async reopen(p: Principal, recordId: string, reason: string) {
    if (p.kind !== 'user') throw new ForbiddenException('Reopening is a person\'s decision');
    const record = await this.prisma.$transaction(async (tx) => {
      const r = await tx.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId } });
      if (!r) throw new NotFoundException('Record not found');
      const decisions = await this.decisions(tx, r.id);
      const c = canReopen({ roles: p.roles }, { sealed: r.sealedAt !== null, reopened: decisions.some((d) => d.kind === 'REOPEN'), reason });
      if (!c.allowed) throw new ConflictException(c.reason);
      const d = await this.appendDecision(tx, p, r, { kind: 'REOPEN', finalOutcome: r.finalOutcome, reason });
      await this.records.appendEvent(tx, p, r.id, { eventType: 'RECORD_REOPENED', justification: reason, payload: { decisionId: d.id } });
      return r;
    }, TX);
    const followUpRecommendationId = await this.raiseFollowUp(p, record, `Reopened: ${reason.trim()}`);
    await this.prisma.$transaction((tx) => this.outbox.add(tx, {
      type: EVENT_TYPES.AssuranceRecordReopened, module: 'assurance-outcome', companyId: record.companyId, subject: record.id,
      data: { assuranceRecordId: record.id, assetId: record.assetId, recordNumber: record.recordNumber, finalOutcome: record.finalOutcome ?? 'CANCELLED', reason: reason.trim(), reopenedBy: p.id, followUpRecommendationId },
    }));
    return { recordId: record.id, reopened: true, followUpRecommendationId };
  }

  // ------------------------------------------------------------------ served areas (brief scenario 7)

  /** Served-area condition after the work (asset-service); null when it cannot be read. */
  async areaState(record: RecordRow) {
    const inspection = await this.prisma.inspectionInstance.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' }, select: { workCompletedAt: true, submittedAt: true } });
    const since = inspection?.workCompletedAt ?? inspection?.submittedAt ?? null;
    try {
      const areas = await this.client.call<{ areaId: string; code: string; name: string; checks: AreaComplianceCheck[] }[]>(
        'asset-service', `/v1/internal/assets/${encodeURIComponent(record.assetId)}/area-compliance`,
        { companyId: record.companyId, query: { recordId: record.id, ...(since ? { since: since.toISOString() } : {}) } },
      );
      const equipment = record.finalOutcome ?? record.outcomeStatus;
      return { since: since?.toISOString() ?? null, areas, restoration: areaRestoration(equipment, areas.flatMap((a) => a.checks.map((c) => ({ ...c, explanation: `${a.code}: ${c.explanation}` })))) };
    } catch (e) {
      this.log.warn(`area compliance of ${record.assetId}: ${(e as Error).message}`);
      return null;
    }
  }

  /**
   * Checks the served areas against their approved requirements and keeps one non-blocking
   * AREA_REQUIREMENT_NOT_MET exception per area not restored. The equipment classification is
   * never changed by it: equipment and area are separate facts.
   */
  async areaCheck(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId } });
    if (!record) throw new NotFoundException('Record not found');
    if (record.sealedAt) throw new ConflictException('The record is final');
    const state = await this.areaState(record);
    if (!state) throw new ConflictException('The served areas cannot be read now; try again');
    const assessment = await this.prisma.outcomeAssessment.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (!assessment) throw new ConflictException('There is no outcome assessment yet');
    const notMet = state.areas.map((a) => ({ a, failed: a.checks.filter((c) => c.result === 'NOT_MET') })).filter((x) => x.failed.length);
    await this.prisma.$transaction(async (tx) => {
      const open = await tx.assuranceException.findMany({ where: { assuranceRecordId: record.id, category: AREA_CATEGORY, status: 'OPEN' } });
      const closedByPeople = new Set((await tx.assuranceException.findMany({ where: { assuranceRecordId: record.id, category: AREA_CATEGORY, status: { in: ['RESOLVED', 'WAIVED'] } }, select: { subjectKey: true } })).map((x) => x.subjectKey));
      for (const o of open) {
        if (!notMet.some((x) => x.a.code === o.subjectKey)) await tx.assuranceException.update({ where: { id: o.id }, data: { status: 'CLEARED', closedByAssessmentId: assessment.id, closedAt: new Date() } });
      }
      for (const { a, failed } of notMet) {
        if (open.some((o) => o.subjectKey === a.code) || closedByPeople.has(a.code)) continue;
        await tx.assuranceException.create({
          data: {
            companyId: record.companyId, assuranceRecordId: record.id, category: AREA_CATEGORY, subjectKey: a.code,
            detail: `${a.name}: ${failed.map((c) => c.explanation).join('; ')}`.slice(0, 2000), blocking: false,
            followUp: 'Find out why the area is not within its approved requirement although the equipment work is complete (other equipment, load, building fabric, controls)',
            assignedRole: 'FACILITY_MANAGER', raisedByAssessmentId: assessment.id,
          },
        });
      }
      await this.records.appendEvent(tx, p, record.id, { eventType: 'AREA_CONDITION_CHECKED', payload: { restoration: state.restoration.status, areas: state.areas.map((a) => ({ code: a.code, checks: a.checks.map((c) => ({ parameterKey: c.parameterKey, result: c.result, requirementVersion: c.requirementVersion })) })) } });
    });
    return state;
  }

  // ------------------------------------------------------------------ exceptions

  exceptions(p: Principal, q: { status?: string; category?: string; recordId?: string }) {
    return this.prisma.assuranceException.findMany({
      where: { companyId: p.companyId, ...(q.status ? { status: q.status as 'OPEN' } : {}), ...(q.category ? { category: q.category } : {}), ...(q.recordId ? { assuranceRecordId: q.recordId } : {}) },
      include: { record: { select: { recordNumber: true, assetId: true, assuranceStatus: true, sealedAt: true } } },
      orderBy: [{ blocking: 'desc' }, { raisedAt: 'asc' }],
      take: 500,
    });
  }

  /** A person resolves or waives an open exception (once). Re-evaluation then no longer raises it. */
  async closeException(p: Principal, exceptionId: string, status: 'RESOLVED' | 'WAIVED', resolution: string) {
    if (p.kind !== 'user') throw new ForbiddenException('Exceptions are closed by people');
    if (!resolution || resolution.trim().length < 10) throw new BadRequestException('Say what was done or why it is accepted (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      const x = await tx.assuranceException.findFirst({ where: { id: exceptionId, companyId: p.companyId }, include: { record: true } });
      if (!x) throw new NotFoundException('Exception not found');
      if (x.status !== 'OPEN') throw new ConflictException(`The exception is ${x.status}`);
      if (x.record.sealedAt) throw new ConflictException('The record is final');
      const allowed = (p.roles as string[]).includes(x.assignedRole) || p.roles.includes('HVAC_ENGINEER') || (p.roles.includes('MAINTENANCE_SUPERVISOR') && x.assignedRole !== 'HVAC_ENGINEER');
      if (!allowed) throw new ForbiddenException(`This exception is for ${x.assignedRole}`);
      if (status === 'WAIVED' && x.blocking && !p.roles.includes('HVAC_ENGINEER')) throw new ForbiddenException('Only an HVAC engineer waives a blocking exception');
      const updated = await tx.assuranceException.update({ where: { id: x.id }, data: { status, closedBy: p.id, closedAt: new Date(), resolution: resolution.trim() } });
      await this.records.appendEvent(tx, p, x.assuranceRecordId, { eventType: `EXCEPTION_${status}`, justification: resolution.trim(), payload: { exceptionId: x.id, category: x.category, subjectKey: x.subjectKey } });
      return updated;
    });
  }

  // ------------------------------------------------------------------ dashboard and analytics

  private async assetSummaries(companyId: string, ids: string[]): Promise<Map<string, AssetSummary>> {
    const out = new Map<string, AssetSummary>();
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      try {
        const rows = await this.client.call<AssetSummary[]>('asset-service', '/v1/internal/assets-summary', { companyId, query: { ids: chunk.join(',') } });
        for (const r of rows) out.set(r.id, r);
      } catch (e) {
        this.log.warn(`asset summaries: ${(e as Error).message}`);
      }
    }
    return out;
  }

  private outcomeRows(records: (RecordRow & { assessments: { assessment: Prisma.JsonValue }[]; procedureVersion: { procedure: { procedureKey: string } }; decisions: { kind: string }[] })[], assets: Map<string, AssetSummary>): RecordOutcomeRow[] {
    return records.filter((r) => r.sealedAt).map((r) => {
      const a = r.assessments[0]?.assessment as unknown as OutcomeAssessment | undefined;
      const improvements = (a?.criteria ?? []).filter((c) => c.comparison && c.comparability && usableComparability(c.comparability.status)).map((c) => ({
        parameterKey: c.comparability!.checks.find((x) => x.check === 'parameter' && x.result === 'OK')?.detail ?? c.criterionKey,
        percent: c.comparison!.percentChange === null ? null : (c.comparison!.direction === 'INCREASE' ? 1 : -1) * c.comparison!.percentChange,
        absolute: c.comparison!.improvement ?? c.comparison!.absoluteChange, unit: c.comparison!.unit,
      }));
      const seen = new Set<string>();
      return {
        recordId: r.id, assetId: r.assetId, assetTag: assets.get(r.assetId)?.assetTag ?? null, equipmentType: assets.get(r.assetId)?.equipmentType ?? 'UNKNOWN',
        procedureKey: r.procedureVersion.procedure.procedureKey, facilityId: assets.get(r.assetId)?.facilityId ?? null,
        outcome: r.executionStatus === 'CANCELLED' ? 'CANCELLED' : (r.finalOutcome ?? r.outcomeStatus), automated: r.outcomeStatus,
        overridden: r.decisions.some((d) => d.kind === 'OVERRIDE'), finalizedAt: r.sealedAt!.toISOString(), reopened: r.decisions.some((d) => d.kind === 'REOPEN'),
        followUpOfRecordId: r.followUpOfRecordId,
        improvements: improvements.filter((x) => (seen.has(x.parameterKey) ? false : (seen.add(x.parameterKey), true))),
      };
    });
  }

  /** Maintenance Assurance Dashboard (brief §17): live work, outcomes, exceptions and effectiveness. */
  async dashboard(p: Principal, q: { facilityId?: string; equipmentType?: string; from?: string; to?: string; minSample?: number }) {
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 365 * 86_400_000);
    const to = q.to ? new Date(q.to) : new Date();
    const records = await this.prisma.assuranceRecord.findMany({
      where: { companyId: p.companyId, createdAt: { lte: to }, OR: [{ sealedAt: null }, { sealedAt: { gte: from } }] },
      include: {
        assessments: { orderBy: { createdAt: 'desc' }, take: 1, select: { classification: true, assessment: true, createdAt: true } },
        procedureVersion: { select: { procedure: { select: { procedureKey: true, title: true } } } },
        decisions: { select: { kind: true, createdAt: true } },
        exceptions: { where: { status: 'OPEN' }, select: { category: true, blocking: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    });
    const assets = await this.assetSummaries(p.companyId, [...new Set(records.map((r) => r.assetId))]);
    // One facility id or a comma-separated list (the portal passes an organisation's facilities).
    const facilities = q.facilityId ? new Set(q.facilityId.split(',').map((x) => x.trim()).filter(Boolean)) : null;
    const scoped = records.filter((r) => (!facilities || facilities.has(assets.get(r.assetId)?.facilityId ?? '')) && (!q.equipmentType || assets.get(r.assetId)?.equipmentType === q.equipmentType));
    const open = scoped.filter((r) => !r.sealedAt && r.executionStatus !== 'CANCELLED');
    const cls = (r: (typeof scoped)[number]) => r.assessments[0]?.classification ?? null;
    const count = <T>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});
    const rows = this.outcomeRows(scoped, assets);
    const minSample = q.minSample && q.minSample > 0 ? q.minSample : null;
    return {
      scope: { from: from.toISOString(), to: to.toISOString(), facilityId: q.facilityId ?? null, equipmentType: q.equipmentType ?? null, records: scoped.length },
      overview: {
        open: open.length,
        awaitingExecution: open.filter((r) => r.executionStatus !== 'COMPLETED').length,
        awaitingVerification: open.filter((r) => r.executionStatus === 'COMPLETED' && r.verificationStatus !== 'VERIFIED').length,
        pendingMeasurements: open.filter((r) => cls(r) === 'PENDING_VERIFICATION').length,
        inconclusive: open.filter((r) => cls(r) === 'INCONCLUSIVE').length,
        pendingEngineeringReview: open.filter((r) => r.engineeringReviewRequired && !r.engineeringReviewedBy).length,
        readyToFinalize: open.filter((r) => r.verificationStatus === 'VERIFIED' && cls(r) && cls(r) !== 'PENDING_VERIFICATION' && cls(r) !== 'INCONCLUSIVE').length,
        finalized: rows.filter((r) => r.outcome !== 'CANCELLED').length,
        reopened: rows.filter((r) => r.reopened).length,
        byClassification: count(open.filter((r) => cls(r)), (r) => cls(r)!),
        byFinalOutcome: count(rows, (r) => r.outcome),
      },
      exceptions: {
        open: scoped.reduce((n, r) => n + r.exceptions.length, 0),
        blocking: scoped.reduce((n, r) => n + r.exceptions.filter((x) => x.blocking).length, 0),
        byCategory: count(scoped.flatMap((r) => r.exceptions), (x) => x.category),
      },
      effectiveness: {
        note: 'Descriptive only: counts of final records with their sample size. No rate is a prediction or a benchmark.',
        byEquipmentType: effectivenessGroups(rows, (r) => ({ key: r.equipmentType, label: r.equipmentType }), minSample),
        byProcedure: effectivenessGroups(rows, (r) => (r.procedureKey ? { key: r.procedureKey, label: r.procedureKey } : null), minSample),
        byAsset: effectivenessGroups(rows, (r) => ({ key: r.assetId, label: r.assetTag ?? r.assetId }), minSample).slice(0, 50),
        improvements: improvementSummary(rows),
        trend: outcomeTrend(rows),
      },
      attention: open
        .filter((r) => r.exceptions.some((x) => x.blocking) || cls(r) === 'INCONCLUSIVE' || cls(r) === 'UNSUCCESSFUL' || (r.engineeringReviewRequired && !r.engineeringReviewedBy))
        .slice(0, 50)
        .map((r) => ({
          id: r.id, recordNumber: r.recordNumber, assetId: r.assetId, assetTag: assets.get(r.assetId)?.assetTag ?? null, procedure: r.procedureVersion.procedure.title,
          classification: cls(r), assuranceStatus: r.assuranceStatus, blockingExceptions: r.exceptions.filter((x) => x.blocking).map((x) => x.category), createdAt: r.createdAt,
        })),
    };
  }

  /** Assurance history of one asset (the equipment view): every record with its outcome. */
  async assetHistory(p: Principal, assetId: string) {
    const records = await this.prisma.assuranceRecord.findMany({
      where: { companyId: p.companyId, assetId },
      include: {
        assessments: { orderBy: { createdAt: 'desc' }, take: 1, select: { classification: true, explanation: true, assessment: true } },
        procedureVersion: { select: { procedure: { select: { procedureKey: true, title: true } } } },
        decisions: { select: { kind: true } },
        exceptions: { where: { status: 'OPEN' }, select: { category: true, blocking: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const assets = await this.assetSummaries(p.companyId, [assetId]);
    const rows = this.outcomeRows(records, assets);
    return {
      asset: assets.get(assetId) ?? { id: assetId },
      summary: effectivenessGroups(rows, () => ({ key: assetId, label: assets.get(assetId)?.assetTag ?? assetId }))[0] ?? null,
      improvements: improvementSummary(rows),
      records: records.map((r) => ({
        id: r.id, recordNumber: r.recordNumber, procedure: r.procedureVersion.procedure, createdAt: r.createdAt, sealedAt: r.sealedAt,
        classification: r.assessments[0]?.classification ?? null, explanation: r.assessments[0]?.explanation ?? null,
        finalOutcome: r.finalOutcome, automatedOutcome: r.outcomeStatus, overridden: r.decisions.some((d) => d.kind === 'OVERRIDE'), reopened: r.decisions.some((d) => d.kind === 'REOPEN'),
        assuranceStatus: r.assuranceStatus, openExceptions: r.exceptions.length, followUpOfRecordId: r.followUpOfRecordId,
      })),
    };
  }

  /** The approval state of the current assessment (used after re-evaluation). */
  async approvalOf(companyId: string, recordId: string): Promise<ApprovalState | null> {
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId } });
    return record ? (await this.state(this.prisma, record)).approval : null;
  }
}
