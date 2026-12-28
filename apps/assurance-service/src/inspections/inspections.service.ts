import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ProcedureStep } from '@tscrm/assurance-contracts';
import { canonicalJson } from '@tscrm/assurance-contracts';
import { renderInspectionForm, sha256Hex, type RenderedSection, type Sample } from '@tscrm/assurance-core';
import { Prisma, PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { RecordStatusService } from '../records/record-status';
import { RecordsService } from '../records/records.service';
import { EvidenceStore } from './evidence.store';
import type { EvidenceUploadDto, FindingDto, MeasurementDto, ResolveFindingDto, SignOffDto, StepResponseDto, TelemetryCaptureDto } from './inspections.dto';
import { VerificationService } from './verification.service';

type Tx = Prisma.TransactionClient;
type RecordRow = Prisma.AssuranceRecordGetPayload<object>;
type InspectionRow = Prisma.InspectionInstanceGetPayload<object>;

const EDITABLE: InspectionRow['status'][] = ['IN_PROGRESS', 'RETURNED'];
const TX = { timeout: 20_000 };

export const SIGN_OFF_STATEMENT =
  'I confirm that I performed the steps recorded in this inspection, that the measurements and evidence are true records of what I observed, and that the equipment was left in a safe condition.';

function stepsOf(form: unknown): ProcedureStep[] {
  return ((form as RenderedSection[]) ?? []).flatMap((s) => s.steps);
}

/**
 * The digital inspection of an assurance record: started by the technician, answered step by
 * step (append-only revisions), with measurements, findings and hashed evidence, then submitted
 * for verification. The engine decides verification and outcome; this service only records.
 */
@Injectable()
export class InspectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly records: RecordsService,
    private readonly status: RecordStatusService,
    private readonly verification: VerificationService,
    private readonly store: EvidenceStore,
  ) {}

  // ------------------------------------------------------------------ reading

  private async current(db: Tx | PrismaService, recordId: string) {
    return db.inspectionInstance.findFirst({ where: { assuranceRecordId: recordId }, orderBy: { createdAt: 'desc' } });
  }

  /** Everything the inspection and verification screens show for one record. */
  async view(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({
      where: { id: recordId, companyId: p.companyId },
      include: { procedureVersion: { select: { version: true, status: true, procedure: { select: { procedureKey: true, title: true } } } } },
    });
    if (!record) throw new NotFoundException('Record not found');
    const inspection = await this.current(this.prisma, record.id);
    const latestEvaluation = await this.prisma.verificationEvaluation.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { evaluatedAt: 'desc' } });
    const base = {
      record: {
        id: record.id, recordNumber: record.recordNumber, assetId: record.assetId,
        executionStatus: record.executionStatus, verificationStatus: record.verificationStatus, outcomeStatus: record.outcomeStatus,
        assuranceStatus: record.assuranceStatus, engineeringReviewRequired: record.engineeringReviewRequired,
        engineeringReviewedBy: record.engineeringReviewedBy, engineeringReviewedAt: record.engineeringReviewedAt,
        performedBy: record.performedBy, telemetryWindowEndsAt: record.telemetryWindowEndsAt, sealedAt: record.sealedAt,
        procedure: record.procedureVersion,
      },
      latestEvaluation,
      signOffStatement: SIGN_OFF_STATEMENT,
    };
    if (!inspection) return { ...base, inspection: null, inputs: null, evidence: [], preview: null, window: null };

    const evidence = await this.prisma.evidenceItem.findMany({
      where: { inspectionId: inspection.id },
      select: { id: true, stepKey: true, kind: true, mimeType: true, sizeBytes: true, sha256: true, capturedAt: true, capturedBy: true },
      orderBy: { capturedAt: 'asc' },
    });
    // Live check of what the engine would say now (not stored): drives the "what is missing" list.
    const live = await this.verification.run(this.prisma, record, inspection, { submitted: inspection.submittedAt !== null && !EDITABLE.includes(inspection.status) });
    return {
      ...base,
      inspection: {
        id: inspection.id, status: inspection.status, configuration: inspection.configuration, sections: inspection.renderedForm,
        startedAt: inspection.startedAt, startedBy: inspection.startedBy, submittedAt: inspection.submittedAt, submittedBy: inspection.submittedBy,
      },
      inputs: live.inputs,
      evidence,
      preview: {
        procedural: live.evaluation.procedural,
        criteria: live.evaluation.criteria,
        outcome: live.evaluation.outcome,
        outcomeExplanation: live.evaluation.outcomeExplanation,
        caveats: live.evaluation.caveats,
        engineeringReviewRequired: live.evaluation.engineeringReviewRequired,
      },
      window: live.window,
    };
  }

  /** Every stored engine run for the record, newest first. */
  async evaluations(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId }, select: { id: true } });
    if (!record) throw new NotFoundException('Record not found');
    return this.prisma.verificationEvaluation.findMany({ where: { assuranceRecordId: record.id }, orderBy: { evaluatedAt: 'desc' }, take: 50 });
  }

  // ------------------------------------------------------------------ guards

  private assertFieldRole(p: Principal): void {
    if (p.kind !== 'user' || !p.roles.some((r) => r === 'TECHNICIAN' || r === 'MAINTENANCE_SUPERVISOR')) {
      throw new ForbiddenException('Only a technician or maintenance supervisor records inspection results');
    }
  }

  /** Locks the record, checks the inspection is open for input, and registers the actor as a performer. */
  private async editable(tx: Tx, p: Principal, recordId: string) {
    this.assertFieldRole(p);
    let record = await this.status.lock(tx, p.companyId, recordId);
    const inspection = await this.current(tx, record.id);
    if (!inspection) throw new ConflictException('Inspection not started');
    if (!EDITABLE.includes(inspection.status)) throw new ConflictException(`Inspection is ${inspection.status}; it cannot be changed`);
    if (record.executionStatus !== 'IN_PROGRESS') throw new ConflictException(`Execution is ${record.executionStatus}`);
    if (!record.performedBy.includes(p.id)) {
      // Whoever records results performed the work: they can no longer verify it (segregation of duties).
      record = await tx.assuranceRecord.update({ where: { id: record.id }, data: { performedBy: [...record.performedBy, p.id] } });
    }
    return { record, inspection };
  }

  private step(inspection: InspectionRow, stepKey: string): ProcedureStep {
    const s = stepsOf(inspection.renderedForm).find((x) => x.key === stepKey);
    if (!s) throw new BadRequestException(`Step ${stepKey} is not part of this inspection`);
    return s;
  }

  private async nextRevision(tx: Tx, kind: 'response' | 'measurement', inspectionId: string, key: string): Promise<number> {
    const last =
      kind === 'response'
        ? await tx.inspectionResponse.findFirst({ where: { inspectionId, stepKey: key }, orderBy: { revision: 'desc' }, select: { revision: true } })
        : await tx.inspectionMeasurement.findFirst({ where: { inspectionId, measurementKey: key }, orderBy: { revision: 'desc' }, select: { revision: true } });
    return (last?.revision ?? 0) + 1;
  }

  private async writeResponse(tx: Tx, p: Principal, inspection: InspectionRow, r: { stepKey: string; completed: boolean; value?: unknown; notes?: string | null; clientMutationId: string }) {
    return tx.inspectionResponse.create({
      data: {
        companyId: p.companyId,
        inspectionId: inspection.id,
        stepKey: r.stepKey,
        revision: await this.nextRevision(tx, 'response', inspection.id, r.stepKey),
        completed: r.completed,
        value: r.value === undefined || r.value === null ? Prisma.JsonNull : (r.value as Prisma.InputJsonValue),
        notes: r.notes ?? null,
        respondedBy: p.id,
        respondedAt: new Date(),
        clientMutationId: r.clientMutationId,
      },
    });
  }

  // ------------------------------------------------------------------ start

  async start(p: Principal, recordId: string) {
    this.assertFieldRole(p);
    return this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      const existing = await this.current(tx, record.id);
      if (existing) return { inspectionId: existing.id, alreadyStarted: true };
      if (record.executionStatus !== 'NOT_STARTED') throw new ConflictException(`Execution is ${record.executionStatus}`);

      const proc = await this.verification.procedureOf(tx, record.procedureVersionId);
      const ctx = await this.verification.context(p.companyId, record.assetId);
      const sections = renderInspectionForm(proc, ctx.configuration);
      const inspection = await tx.inspectionInstance.create({
        data: {
          companyId: p.companyId,
          assuranceRecordId: record.id,
          procedureVersionId: record.procedureVersionId,
          status: 'IN_PROGRESS',
          configuration: ctx.configuration as Prisma.InputJsonValue,
          renderedForm: sections as unknown as Prisma.InputJsonValue,
          startedAt: new Date(),
          startedBy: p.id,
        },
      });
      await this.records.appendEvent(tx, p, record.id, {
        eventType: 'INSPECTION_STARTED',
        payload: { inspectionId: inspection.id, procedureKey: proc.procedureKey, procedureVersion: proc.version, steps: stepsOf(sections).length, configuration: ctx.configuration },
      });
      await this.status.apply(tx, p, record, { execution: 'IN_PROGRESS', data: { performedBy: record.performedBy.includes(p.id) ? record.performedBy : [...record.performedBy, p.id] } });
      return { inspectionId: inspection.id, alreadyStarted: false };
    }, TX);
  }

  // ------------------------------------------------------------------ step responses

  async respond(p: Principal, recordId: string, dto: StepResponseDto) {
    const dup = await this.prisma.inspectionResponse.findUnique({ where: { clientMutationId: dto.clientMutationId } });
    if (dup) return { response: dup, replay: true, findingRaised: null };

    return this.prisma.$transaction(async (tx) => {
      const { inspection } = await this.editable(tx, p, recordId);
      const step = this.step(inspection, dto.stepKey);
      let value: string | null = dto.value?.trim() ? dto.value.trim() : null;

      switch (step.stepType) {
        case 'MEASUREMENT':
          if (dto.completed && !(await tx.inspectionMeasurement.findFirst({ where: { inspectionId: inspection.id, measurementKey: step.measurement!.measurementKey } }))) {
            throw new BadRequestException('Record the measurement first; the step is completed by it');
          }
          break;
        case 'SIGNOFF':
          if (dto.completed) throw new BadRequestException('A sign-off step is completed by signing it');
          break;
        case 'SELECTION':
          if (dto.completed && !value) throw new BadRequestException('Choose one of the options');
          if (value && !step.options?.some((o) => o.value === value)) throw new BadRequestException(`"${value}" is not an option of step ${step.key}`);
          break;
        case 'TEXT':
          break;
        default:
          value = null;
      }

      const response = await this.writeResponse(tx, p, inspection, { stepKey: step.key, completed: dto.completed, value, notes: dto.notes?.trim() || null, clientMutationId: dto.clientMutationId });

      // A selected option that carries a defect level raises a finding (it stays open until a
      // supervisor resolves it, even if the answer is later corrected).
      let findingRaised: { id: string; defect: string; escalate: boolean } | null = null;
      const opt = step.stepType === 'SELECTION' && value ? step.options?.find((o) => o.value === value) : undefined;
      if (opt?.defect && opt.defect !== 'NONE') {
        const open = await tx.inspectionFinding.findFirst({ where: { inspectionId: inspection.id, stepKey: step.key, defect: opt.defect, resolved: false } });
        const f = open ?? (await tx.inspectionFinding.create({ data: { companyId: p.companyId, inspectionId: inspection.id, stepKey: step.key, defect: opt.defect, description: opt.label } }));
        findingRaised = { id: f.id, defect: f.defect, escalate: step.onDefect === 'STOP_AND_ESCALATE' };
        if (!open) await this.records.appendEvent(tx, p, recordId, { eventType: 'FINDING_RAISED', payload: { findingId: f.id, stepKey: step.key, defect: f.defect, description: opt.label, source: 'SELECTION' } });
      }
      return { response, replay: false, findingRaised };
    }, TX);
  }

  // ------------------------------------------------------------------ measurements

  private measurementStep(inspection: InspectionRow, stepKey: string) {
    const step = this.step(inspection, stepKey);
    if (step.stepType !== 'MEASUREMENT' || !step.measurement) throw new BadRequestException(`Step ${stepKey} is not a measurement step`);
    return step as ProcedureStep & { measurement: NonNullable<ProcedureStep['measurement']> };
  }

  async measure(p: Principal, recordId: string, dto: MeasurementDto) {
    const dup = await this.prisma.inspectionMeasurement.findUnique({ where: { clientMutationId: dto.clientMutationId } });
    if (dup) return { measurement: dup, replay: true };
    return this.prisma.$transaction(async (tx) => {
      const { inspection } = await this.editable(tx, p, recordId);
      const step = this.measurementStep(inspection, dto.stepKey);
      const m = step.measurement;
      if (dto.unit !== m.unit) throw new BadRequestException(`Unit must be ${m.unit} (the unit the procedure specifies), got ${dto.unit}`);
      if (!m.methods.includes(dto.method)) throw new BadRequestException(`Method ${dto.method} is not allowed for this step; allowed: ${m.methods.join(', ')}`);
      if (m.operatingCondition && dto.operatingConditionConfirmed !== true) throw new BadRequestException(`Confirm the operating condition: ${m.operatingCondition}`);
      const measuredAt = dto.measuredAt ? new Date(dto.measuredAt) : new Date();
      if (measuredAt.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('measuredAt is in the future');

      const measurement = await tx.inspectionMeasurement.create({
        data: {
          companyId: p.companyId,
          inspectionId: inspection.id,
          measurementKey: m.measurementKey,
          revision: await this.nextRevision(tx, 'measurement', inspection.id, m.measurementKey),
          phase: m.phase,
          value: dto.value,
          unit: dto.unit,
          uncertainty: dto.uncertainty ?? null,
          method: dto.method,
          measuredAt,
          operatingConditionConfirmed: dto.operatingConditionConfirmed ?? null,
          recordedBy: p.id,
          clientMutationId: dto.clientMutationId,
        },
      });
      await this.writeResponse(tx, p, inspection, { stepKey: step.key, completed: true, value: null, clientMutationId: randomUUID() });
      return { measurement, replay: false };
    }, TX);
  }

  /**
   * Takes a measurement from telemetry: the mean of GOOD samples of the step's parameter over the
   * step's observation window (both from the procedure version), ending now.
   */
  async captureTelemetry(p: Principal, recordId: string, dto: TelemetryCaptureDto) {
    const dup = await this.prisma.inspectionMeasurement.findUnique({ where: { clientMutationId: dto.clientMutationId } });
    if (dup) return { measurement: dup, replay: true };
    return this.prisma.$transaction(async (tx) => {
      const { record, inspection } = await this.editable(tx, p, recordId);
      const step = this.measurementStep(inspection, dto.stepKey);
      const m = step.measurement;
      if (!m.methods.includes('TELEMETRY_WINDOW')) throw new BadRequestException('This step does not allow a telemetry measurement');
      if (!m.parameterKey) throw new BadRequestException('The procedure step names no parameter to read from telemetry');
      if (!m.telemetryWindowSeconds || m.telemetryWindowSeconds <= 0) throw new BadRequestException('The procedure step defines no telemetry window');
      if (m.operatingCondition && dto.operatingConditionConfirmed !== true) throw new BadRequestException(`Confirm the operating condition: ${m.operatingCondition}`);

      const end = new Date();
      const start = new Date(end.getTime() - m.telemetryWindowSeconds * 1000);
      const samples = await this.client.call<Record<string, Sample[]>>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(record.assetId)}/samples`, {
        companyId: p.companyId,
        query: { keys: m.parameterKey, lookbackSeconds: m.telemetryWindowSeconds, at: end.toISOString() },
      });
      const all = samples[m.parameterKey] ?? [];
      const good = all.filter((s) => s.quality === 'GOOD' && typeof s.value === 'number').map((s) => s.value as number);
      if (good.length === 0) {
        throw new ConflictException(`No GOOD telemetry for ${m.parameterKey} in the last ${m.telemetryWindowSeconds} s (${all.length} samples in total); record the value with an instrument instead`);
      }
      const mean = good.reduce((a, b) => a + b, 0) / good.length;

      const measurement = await tx.inspectionMeasurement.create({
        data: {
          companyId: p.companyId,
          inspectionId: inspection.id,
          measurementKey: m.measurementKey,
          revision: await this.nextRevision(tx, 'measurement', inspection.id, m.measurementKey),
          phase: m.phase,
          value: mean,
          unit: m.unit,
          uncertainty: null,
          method: 'TELEMETRY_WINDOW',
          measuredAt: end,
          telemetryWindowStart: start,
          telemetryWindowEnd: end,
          sampleCount: good.length,
          operatingConditionConfirmed: dto.operatingConditionConfirmed ?? null,
          recordedBy: p.id,
          clientMutationId: dto.clientMutationId,
        },
      });
      await this.writeResponse(tx, p, inspection, { stepKey: step.key, completed: true, value: null, clientMutationId: randomUUID() });
      return { measurement, replay: false, samples: { good: good.length, total: all.length } };
    }, TX);
  }

  // ------------------------------------------------------------------ findings

  async addFinding(p: Principal, recordId: string, dto: FindingDto) {
    return this.prisma.$transaction(async (tx) => {
      const { inspection } = await this.editable(tx, p, recordId);
      this.step(inspection, dto.stepKey);
      const f = await tx.inspectionFinding.create({ data: { companyId: p.companyId, inspectionId: inspection.id, stepKey: dto.stepKey, defect: dto.defect, description: dto.description.trim() } });
      await this.records.appendEvent(tx, p, recordId, { eventType: 'FINDING_RAISED', payload: { findingId: f.id, stepKey: f.stepKey, defect: f.defect, description: f.description, source: 'MANUAL' } });
      return f;
    }, TX);
  }

  /** A supervisor or engineer records what was done about a finding. */
  async resolveFinding(p: Principal, findingId: string, dto: ResolveFindingDto) {
    return this.prisma.$transaction(async (tx) => {
      const f = await tx.inspectionFinding.findFirst({ where: { id: findingId, companyId: p.companyId }, include: { inspection: true } });
      if (!f) throw new NotFoundException('Finding not found');
      if (f.resolved) throw new ConflictException('Finding is already resolved');
      const record = await this.status.lock(tx, p.companyId, f.inspection.assuranceRecordId);
      if (record.sealedAt) throw new ConflictException('Record is sealed');
      if (record.verificationStatus === 'VERIFIED') throw new ConflictException('Verified work cannot change; raise a new assurance cycle');
      const updated = await tx.inspectionFinding.update({ where: { id: f.id }, data: { resolved: true, resolvedBy: p.id, resolvedAt: new Date(), resolutionNote: dto.note.trim() } });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'FINDING_RESOLVED', justification: dto.note.trim(), payload: { findingId: f.id, stepKey: f.stepKey, defect: f.defect } });
      return updated;
    }, TX);
  }

  // ------------------------------------------------------------------ evidence

  async addEvidence(p: Principal, recordId: string, dto: EvidenceUploadDto) {
    const bytes = Buffer.from(dto.contentBase64, 'base64');
    this.store.validate(bytes, dto.mimeType);
    if (dto.mimeType === 'application/json') throw new BadRequestException('Unsupported file type application/json');
    return this.prisma.$transaction(async (tx) => {
      const { record, inspection } = await this.editable(tx, p, recordId);
      const step = this.step(inspection, dto.stepKey);
      if (!step.evidence?.some((e) => e.kind === dto.kind) && !(dto.kind === 'PHOTO' && step.stepType === 'PHOTO')) {
        throw new BadRequestException(`Step ${step.key} asks for no ${dto.kind.toLowerCase()} evidence`);
      }
      const stored = await this.store.put(bytes, dto.mimeType);
      const item = await tx.evidenceItem.create({
        data: {
          companyId: p.companyId, assuranceRecordId: record.id, inspectionId: inspection.id, stepKey: step.key, kind: dto.kind,
          storageKey: stored.storageKey, sha256: stored.sha256, mimeType: dto.mimeType, sizeBytes: stored.sizeBytes,
          capturedAt: dto.capturedAt ? new Date(dto.capturedAt) : new Date(), capturedBy: p.id,
        },
        select: { id: true, stepKey: true, kind: true, mimeType: true, sizeBytes: true, sha256: true, capturedAt: true },
      });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'EVIDENCE_ADDED', payload: { evidenceId: item.id, stepKey: step.key, kind: dto.kind, sha256: stored.sha256, sizeBytes: stored.sizeBytes } });
      return item;
    }, TX);
  }

  async evidenceContent(p: Principal, evidenceId: string) {
    const item = await this.prisma.evidenceItem.findFirst({ where: { id: evidenceId, companyId: p.companyId } });
    if (!item) throw new NotFoundException('Evidence not found');
    return { item, bytes: await this.store.read(item.storageKey, item.sha256) };
  }

  /**
   * Electronic sign-off: an attestation by the signed-in user, stored as SIGNATURE evidence. It
   * binds the signer to a digest of everything recorded so far, so later changes are visible.
   */
  async signOff(p: Principal, recordId: string, dto: SignOffDto) {
    if (!dto.confirm) throw new BadRequestException('Confirm the sign-off statement');
    return this.prisma.$transaction(async (tx) => {
      const { record, inspection } = await this.editable(tx, p, recordId);
      const step = this.step(inspection, dto.stepKey);
      if (step.stepType !== 'SIGNOFF' && !step.evidence?.some((e) => e.kind === 'SIGNATURE')) throw new BadRequestException(`Step ${step.key} is not a sign-off step`);
      const inputs = await this.verification.inputs(tx, inspection.id);
      const signedAt = new Date().toISOString();
      const attestation = {
        type: 'hvactor.assurance.signoff/v1',
        statement: SIGN_OFF_STATEMENT,
        signer: { userId: p.id, email: p.email, roles: p.roles },
        recordId: record.id,
        recordNumber: record.recordNumber,
        inspectionId: inspection.id,
        stepKey: step.key,
        signedAt,
        recordedDataSha256: sha256Hex(canonicalJson({ responses: inputs.responses, measurements: inputs.measurements, findings: inputs.findings } as unknown as Record<string, unknown>)),
      };
      const bytes = Buffer.from(canonicalJson(attestation as unknown as Record<string, unknown>), 'utf8');
      const stored = await this.store.put(bytes, 'application/json');
      const item = await tx.evidenceItem.create({
        data: {
          companyId: p.companyId, assuranceRecordId: record.id, inspectionId: inspection.id, stepKey: step.key, kind: 'SIGNATURE',
          storageKey: stored.storageKey, sha256: stored.sha256, mimeType: 'application/json', sizeBytes: stored.sizeBytes,
          capturedAt: new Date(signedAt), capturedBy: p.id,
        },
      });
      await this.writeResponse(tx, p, inspection, { stepKey: step.key, completed: true, value: null, clientMutationId: randomUUID() });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'SIGNED_OFF', payload: { evidenceId: item.id, stepKey: step.key, sha256: stored.sha256, recordedDataSha256: attestation.recordedDataSha256 } });
      return { evidenceId: item.id, sha256: stored.sha256 };
    }, TX);
  }

  // ------------------------------------------------------------------ submit

  /**
   * Submits the inspection. Refused while required steps or evidence are missing. Otherwise
   * execution becomes COMPLETED, the engine evaluates the record, verification goes to review
   * (or INCOMPLETE when procedural criteria fail, e.g. an unresolved major defect) and the
   * outcome follows the engine; the observation window starts if its length is approved.
   */
  async submit(p: Principal, recordId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { record, inspection } = await this.editable(tx, p, recordId);
      const now = new Date();
      const ctx = await this.verification.context(p.companyId, record.assetId);
      const proc = await this.verification.procedureOf(tx, inspection.procedureVersionId);

      const pre = await this.verification.run(tx, record, inspection, { submitted: true, now, ctx });
      const { missingSteps, missingEvidence } = pre.evaluation.procedural;
      if (missingSteps.length || missingEvidence.length) {
        throw new ConflictException({ message: 'The inspection is not complete', missingSteps, missingEvidence });
      }

      const w = this.verification.windowSeconds(proc, ctx);
      const windowEndsAt = w.ok ? new Date(now.getTime() + w.seconds * 1000) : null;
      const submitted = await tx.inspectionInstance.update({ where: { id: inspection.id }, data: { status: 'SUBMITTED', submittedAt: now, submittedBy: p.id } });
      const withWindow = await tx.assuranceRecord.update({ where: { id: record.id }, data: { telemetryWindowEndsAt: windowEndsAt } });

      // Evaluate as submitted, with the window now known.
      const r = await this.verification.run(tx, withWindow, submitted, { submitted: true, now, ctx });
      const stored = await this.verification.record(tx, withWindow, inspection.procedureVersionId, 'SUBMISSION', r);
      await this.records.appendEvent(tx, p, record.id, {
        eventType: 'INSPECTION_SUBMITTED',
        payload: {
          inspectionId: inspection.id, evaluationId: stored.id, inputsSha256: r.inputsSha256,
          suggestedVerificationStatus: r.evaluation.suggestedVerificationStatus, outcome: r.evaluation.outcome,
          observationWindowEndsAt: windowEndsAt?.toISOString() ?? null, observationWindow: w.ok ? `${w.key} = ${w.seconds} s` : w.detail,
        },
      });

      // People verify: an engine suggestion of VERIFIED still goes to review.
      const verification = r.evaluation.suggestedVerificationStatus === 'INCOMPLETE' ? 'INCOMPLETE' : 'PENDING_REVIEW';
      const afterUser = await this.status.apply(tx, p, withWindow, { execution: 'COMPLETED', verification });
      const final = await this.verification.syncOutcome(tx, afterUser, r.evaluation);
      return {
        verificationStatus: final.verificationStatus,
        outcomeStatus: final.outcomeStatus,
        assuranceStatus: final.assuranceStatus,
        observationWindowEndsAt: windowEndsAt,
        evaluationId: stored.id,
      };
    }, TX);
  }
}
