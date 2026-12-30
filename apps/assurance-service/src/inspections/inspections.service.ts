import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate as validateDto } from 'class-validator';
import { createHash, randomUUID } from 'node:crypto';
import type { ProcedureStep } from '@tscrm/assurance-contracts';
import { canonicalJson } from '@tscrm/assurance-contracts';
import { checkAnswer, formActivity, renderInspectionForm, scanIdentifiesAsset, sha256Hex, type RenderedSection, type Sample } from '@tscrm/assurance-core';
import { Prisma, PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { RecordStatusService } from '../records/record-status';
import { LifecycleEventsService } from '../records/lifecycle-events';
import { RecordsService } from '../records/records.service';
import { EvidenceStore } from './evidence.store';
import { EvidenceUploadDto, MeasurementDto, StepResponseDto, type FollowUpMeasurementDto, type MeasurementProvenanceDto, type WorkMarkDto, type FindingDto, type ResolveFindingDto, type SignOffDto, type SyncBatchDto, type SyncItemDto, type TelemetryCaptureDto } from './inspections.dto';
import { outcomeOf, VerificationService } from './verification.service';

type Tx = Prisma.TransactionClient;
type RecordRow = Prisma.AssuranceRecordGetPayload<object>;
type InspectionRow = Prisma.InspectionInstanceGetPayload<object>;

const EDITABLE: InspectionRow['status'][] = ['IN_PROGRESS', 'RETURNED'];
const TX = { timeout: 20_000 };
/** Clock skew allowed between a device and the server. */
const SKEW_MS = 5 * 60_000;

/** Where an item came from: online (null), or an offline sync batch with the device time of capture. */
type Origin = { batchId: string; capturedAt: Date } | null;

type SyncStatus = 'APPLIED' | 'REPLAYED' | 'REJECTED' | 'CONFLICT';
export interface SyncItemResult {
  clientMutationId: string;
  type: SyncItemDto['type'];
  stepKey: string | null;
  capturedAt: string;
  status: SyncStatus;
  message?: string;
  /** What was sent; evidence without its bytes (their SHA-256 and size instead). */
  item: Record<string, unknown>;
}

/** Conflict with a later answer or measurement already recorded (offline sync). */
class LaterValueConflict extends ConflictException {}

function errorMessage(e: unknown): string {
  if (e instanceof HttpException) {
    const r = e.getResponse();
    if (typeof r === 'string') return r;
    const m = (r as { message?: unknown }).message;
    return Array.isArray(m) ? m.join('; ') : String(m ?? e.message);
  }
  return ((e as Error).message ?? String(e)).split('\n').filter(Boolean).pop()!.slice(0, 500);
}

export const SIGN_OFF_STATEMENT =
  'I confirm that I performed the steps recorded in this inspection, that the measurements and evidence are true records of what I observed, and that the equipment was left in a safe condition.';

const EVIDENCE_SELECT = { id: true, stepKey: true, kind: true, mimeType: true, sizeBytes: true, sha256: true, capturedAt: true } as const;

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
    private readonly lifecycle: LifecycleEventsService,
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
    if (!inspection) return { ...base, inspection: null, inputs: null, activity: null, evidence: [], preview: null, window: null };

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
        workStartedAt: inspection.workStartedAt, workCompletedAt: inspection.workCompletedAt,
      },
      inputs: live.inputs,
      // Which steps apply given the answers so far (answer-based conditions).
      activity: formActivity(inspection.renderedForm as unknown as RenderedSection[], live.inputs.responses),
      evidence,
      preview: {
        procedural: live.evaluation.procedural,
        criteria: live.evaluation.criteria,
        outcome: live.assessment.outcome,
        outcomeExplanation: live.assessment.explanation,
        caveats: live.assessment.caveats,
        engineeringReviewRequired: live.assessment.engineeringReviewRequired,
        // Phase 5: the procedure engine's own result, and the outcome classification on top of it.
        procedureOutcome: live.evaluation.outcome,
        assessment: live.assessment,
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

  /** Refuses input to a step that does not apply given the current answers (showWhen). */
  private async assertApplies(tx: Tx, inspection: InspectionRow, step: ProcedureStep, what: string): Promise<void> {
    const inputs = await this.verification.inputs(tx, inspection.id);
    const a = formActivity(inspection.renderedForm as unknown as RenderedSection[], inputs.responses).steps[step.key];
    if (a && !a.active) throw new ConflictException(`Step ${step.key} does not apply, so ${what}: ${a.reason}`);
  }

  /** Device capture time of an offline item: after the inspection started, not in the future. */
  private captureTime(inspection: InspectionRow, origin: Origin, claimed?: string | null): Date {
    const t = claimed ? new Date(claimed) : origin?.capturedAt ?? new Date();
    if (Number.isNaN(t.getTime())) throw new BadRequestException('Invalid capture time');
    if (t.getTime() > Date.now() + SKEW_MS) throw new BadRequestException('The capture time is in the future');
    if (origin && inspection.startedAt && t.getTime() < inspection.startedAt.getTime() - SKEW_MS) {
      throw new BadRequestException(`Captured ${t.toISOString()}, before the inspection started (${inspection.startedAt.toISOString()})`);
    }
    return t;
  }

  private async nextRevision(tx: Tx, kind: 'response' | 'measurement', inspectionId: string, key: string): Promise<number> {
    const last =
      kind === 'response'
        ? await tx.inspectionResponse.findFirst({ where: { inspectionId, stepKey: key }, orderBy: { revision: 'desc' }, select: { revision: true } })
        : await tx.inspectionMeasurement.findFirst({ where: { inspectionId, measurementKey: key }, orderBy: { revision: 'desc' }, select: { revision: true } });
    return (last?.revision ?? 0) + 1;
  }

  private async writeResponse(tx: Tx, p: Principal, inspection: InspectionRow, r: { stepKey: string; completed: boolean; value?: unknown; notes?: string | null; clientMutationId: string; at?: Date; batchId?: string | null }) {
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
        respondedAt: r.at ?? new Date(),
        clientMutationId: r.clientMutationId,
        syncBatchId: r.batchId ?? null,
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
    return this.prisma.$transaction((tx) => this.respondIn(tx, p, recordId, dto, null), TX);
  }

  private async respondIn(tx: Tx, p: Principal, recordId: string, dto: StepResponseDto, origin: Origin) {
    const { record, inspection } = await this.editable(tx, p, recordId);
    const step = this.step(inspection, dto.stepKey);
    const at = this.captureTime(inspection, origin);

    switch (step.stepType) {
      case 'MEASUREMENT':
        if (dto.completed && !(await tx.inspectionMeasurement.findFirst({ where: { inspectionId: inspection.id, measurementKey: step.measurement!.measurementKey } }))) {
          throw new BadRequestException('Record the measurement first; the step is completed by it');
        }
        break;
      case 'SIGNOFF':
        if (dto.completed) throw new BadRequestException('A sign-off step is completed by signing it');
        break;
      case 'FILE':
        if (dto.completed && !(await tx.evidenceItem.findFirst({ where: { inspectionId: inspection.id, stepKey: step.key, kind: 'DOCUMENT' } }))) {
          throw new BadRequestException('Upload the file first');
        }
        break;
    }
    const checked = checkAnswer(step, { value: dto.value, values: dto.values, completed: dto.completed });
    if (!checked.ok) throw new BadRequestException(checked.message);
    const value = checked.value;
    if (step.stepType === 'SCAN' && step.scan?.mustMatch === 'ASSET_TAG' && typeof value === 'string') {
      const ctx = await this.verification.context(p.companyId, record.assetId);
      if (!scanIdentifiesAsset(value, { assetId: record.assetId, assetTag: ctx.assetTag })) {
        throw new BadRequestException(`The scanned code "${value.slice(0, 80)}" does not identify this asset${ctx.assetTag ? ` (${ctx.assetTag})` : ''}: check you are at the right unit`);
      }
    }
    if (dto.completed) await this.assertApplies(tx, inspection, step, 'it cannot be completed');

    if (origin) {
      // Offline: an answer captured before the step's latest answer does not replace it.
      const latest = await tx.inspectionResponse.findFirst({ where: { inspectionId: inspection.id, stepKey: step.key }, orderBy: { revision: 'desc' } });
      if (latest && latest.respondedAt > at) throw new LaterValueConflict(`A later answer to ${step.key} was recorded at ${latest.respondedAt.toISOString()}; this one (${at.toISOString()}) is kept in the sync batch only`);
    }

    const response = await this.writeResponse(tx, p, inspection, {
      stepKey: step.key, completed: dto.completed, value, notes: dto.notes?.trim() || null, clientMutationId: dto.clientMutationId, at, batchId: origin?.batchId,
    });

    // A chosen option that carries a defect level raises a finding (it stays open until a
    // supervisor resolves it, even if the answer is later corrected).
    let findingRaised: { id: string; defect: string; escalate: boolean } | null = null;
    const chosen = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
    for (const opt of (step.stepType === 'SELECTION' || step.stepType === 'MULTI_SELECT' ? step.options ?? [] : []).filter((o) => chosen.includes(o.value))) {
      if (!opt.defect || opt.defect === 'NONE') continue;
      const open = await tx.inspectionFinding.findFirst({ where: { inspectionId: inspection.id, stepKey: step.key, defect: opt.defect, description: opt.label, resolved: false } });
      const f = open ?? (await tx.inspectionFinding.create({ data: { companyId: p.companyId, inspectionId: inspection.id, stepKey: step.key, defect: opt.defect, description: opt.label } }));
      findingRaised = { id: f.id, defect: f.defect, escalate: step.onDefect === 'STOP_AND_ESCALATE' };
      if (!open) await this.records.appendEvent(tx, p, recordId, { eventType: 'FINDING_RAISED', payload: { findingId: f.id, stepKey: step.key, defect: f.defect, description: opt.label, source: step.stepType } });
    }
    return { response, replay: false, findingRaised };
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
    return this.prisma.$transaction((tx) => this.measureIn(tx, p, recordId, dto, null), TX);
  }

  private async measureIn(tx: Tx, p: Principal, recordId: string, dto: MeasurementDto, origin: Origin) {
    const { inspection } = await this.editable(tx, p, recordId);
    const step = this.measurementStep(inspection, dto.stepKey);
    const m = step.measurement;
    if (dto.unit !== m.unit) throw new BadRequestException(`Unit must be ${m.unit} (the unit the procedure specifies), got ${dto.unit}`);
    if (!m.methods.includes(dto.method)) throw new BadRequestException(`Method ${dto.method} is not allowed for this step; allowed: ${m.methods.join(', ')}`);
    if (m.operatingCondition && dto.operatingConditionConfirmed !== true) throw new BadRequestException(`Confirm the operating condition: ${m.operatingCondition}`);
    const measuredAt = this.captureTime(inspection, origin, dto.measuredAt);
    await this.assertApplies(tx, inspection, step, 'it takes no measurement');
    if (origin) {
      const latest = await tx.inspectionMeasurement.findFirst({ where: { inspectionId: inspection.id, measurementKey: m.measurementKey }, orderBy: { revision: 'desc' } });
      if (latest && latest.measuredAt > measuredAt) throw new LaterValueConflict(`A later value of ${m.measurementKey} was measured at ${latest.measuredAt.toISOString()}; this one (${measuredAt.toISOString()}) is kept in the sync batch only`);
    }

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
        ...(await this.provenance(tx, p, inspection, dto, measuredAt)),
        recordedBy: p.id,
        clientMutationId: dto.clientMutationId,
        syncBatchId: origin?.batchId ?? null,
      },
    });
    await this.writeResponse(tx, p, inspection, { stepKey: step.key, completed: true, value: null, clientMutationId: randomUUID(), at: origin ? measuredAt : undefined, batchId: origin?.batchId });
    return { measurement, replay: false };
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
      await this.assertApplies(tx, inspection, step, 'it takes no measurement');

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
          ...(await this.provenance(tx, p, inspection, dto, end)),
          // Telemetry quality: GOOD only if every sample in the window was GOOD.
          dataQuality: dto.dataQuality ?? (good.length === all.length ? 'GOOD' : 'UNCERTAIN'),
          recordedBy: p.id,
          clientMutationId: dto.clientMutationId,
        },
      });
      await this.writeResponse(tx, p, inspection, { stepKey: step.key, completed: true, value: null, clientMutationId: randomUUID() });
      return { measurement, replay: false, samples: { good: good.length, total: all.length } };
    }, TX);
  }

  /**
   * Phase 5 provenance columns of a measurement. The instrument's calibration is recorded as it was
   * at the measurement time; an evidence item must belong to this inspection.
   */
  private async provenance(tx: Tx, p: Principal, inspection: InspectionRow, dto: MeasurementProvenanceDto, measuredAt: Date) {
    let instrumentCalibration: Prisma.InputJsonValue | undefined;
    if (dto.instrumentId) {
      const ins = await tx.measurementInstrument.findFirst({ where: { id: dto.instrumentId, companyId: p.companyId } });
      if (!ins) throw new BadRequestException('Instrument not found');
      if (ins.status !== 'IN_SERVICE') throw new BadRequestException(`Instrument ${ins.serialNumber} is ${ins.status}`);
      const status = !ins.calibrationValidUntil ? 'UNKNOWN' : ins.calibrationValidUntil >= measuredAt ? 'VALID' : 'EXPIRED';
      instrumentCalibration = { status, validUntil: ins.calibrationValidUntil?.toISOString() ?? null, certificateRef: ins.certificateRef, serialNumber: ins.serialNumber };
    }
    if (dto.evidenceItemId && !(await tx.evidenceItem.findFirst({ where: { id: dto.evidenceItemId, inspectionId: inspection.id } }))) {
      throw new BadRequestException('Evidence item is not part of this inspection');
    }
    return {
      componentId: dto.componentId ?? null,
      measurementLocation: dto.measurementLocation ?? null,
      operatingState: dto.operatingState ?? null,
      operatingConditions: (dto.operatingConditions ?? undefined) as Prisma.InputJsonValue | undefined,
      dataQuality: dto.dataQuality ?? null,
      instrumentId: dto.instrumentId ?? null,
      instrumentCalibration,
      evidenceItemId: dto.evidenceItemId ?? null,
    };
  }

  /**
   * Phase 5: marks when the maintenance work itself started and ended, so pre-maintenance readings
   * can be shown to precede it and post-maintenance readings to follow it.
   */
  async markWork(p: Principal, recordId: string, dto: WorkMarkDto) {
    return this.prisma.$transaction(async (tx) => {
      const { record, inspection } = await this.editable(tx, p, recordId);
      const at = dto.at ? new Date(dto.at) : new Date();
      if (at.getTime() > Date.now() + SKEW_MS) throw new BadRequestException('The time is in the future');
      if (inspection.startedAt && at < inspection.startedAt) throw new BadRequestException('The time is before the inspection started');
      if (dto.mark === 'STARTED') {
        if (inspection.workStartedAt) throw new ConflictException(`Work start was already recorded at ${inspection.workStartedAt.toISOString()}`);
        const pre = await tx.inspectionMeasurement.findFirst({ where: { inspectionId: inspection.id, phase: 'PRE', measuredAt: { gt: at } }, select: { measurementKey: true } });
        if (pre) throw new ConflictException(`Pre-maintenance measurement ${pre.measurementKey} was taken after that time`);
      } else {
        if (!inspection.workStartedAt) throw new ConflictException('Record when the work started first');
        if (inspection.workCompletedAt) throw new ConflictException(`Work completion was already recorded at ${inspection.workCompletedAt.toISOString()}`);
        if (at < inspection.workStartedAt) throw new BadRequestException('Completion is before the start');
      }
      const updated = await tx.inspectionInstance.update({ where: { id: inspection.id }, data: dto.mark === 'STARTED' ? { workStartedAt: at } : { workCompletedAt: at } });
      await this.records.appendEvent(tx, p, record.id, { eventType: dto.mark === 'STARTED' ? 'WORK_STARTED' : 'WORK_COMPLETED', payload: { inspectionId: inspection.id, at: at.toISOString() } });
      return { workStartedAt: updated.workStartedAt, workCompletedAt: updated.workCompletedAt };
    }, TX);
  }

  /**
   * Phase 5: a follow-up observation of a post-maintenance measurement, after the inspection was
   * submitted (brief §10.1: follow-up verification). Stored as `followup.<measurementKey>` with
   * phase FOLLOW_UP and the record is re-evaluated. Not possible once the record is final.
   */
  async followUp(p: Principal, recordId: string, dto: FollowUpMeasurementDto) {
    if (p.kind !== 'user' || !p.roles.some((r) => r === 'TECHNICIAN' || r === 'MAINTENANCE_SUPERVISOR' || r === 'HVAC_ENGINEER')) {
      throw new ForbiddenException('Only a technician, maintenance supervisor or HVAC engineer records a follow-up observation');
    }
    const dup = await this.prisma.inspectionMeasurement.findUnique({ where: { clientMutationId: dto.clientMutationId } });
    if (dup) return { measurement: dup, replay: true };
    const measurement = await this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, p.companyId, recordId);
      if (record.sealedAt) throw new ConflictException('The record is final; reopen it to follow up');
      const inspection = await this.current(tx, record.id);
      if (!inspection?.submittedAt || EDITABLE.includes(inspection.status)) throw new ConflictException('A follow-up observation is taken after the inspection is submitted');
      const step = this.measurementStep(inspection, dto.stepKey);
      const m = step.measurement;
      if (m.phase !== 'POST') throw new BadRequestException('Only a post-maintenance measurement is followed up');
      if (dto.requestDecisionId && !(await tx.assuranceDecision.findFirst({ where: { id: dto.requestDecisionId, assuranceRecordId: record.id, kind: 'REQUEST_MEASUREMENTS' } }))) {
        throw new BadRequestException('Measurement request not found on this record');
      }
      const key = `followup.${m.measurementKey}`;
      let value: number;
      let unit = m.unit;
      let method: 'MANUAL_INSTRUMENT' | 'BMS_READING' | 'VFD_READING' | 'TELEMETRY_WINDOW';
      let measuredAt = dto.measuredAt ? new Date(dto.measuredAt) : new Date();
      let window: { start: Date; end: Date; count: number; quality: 'GOOD' | 'UNCERTAIN' } | null = null;
      if (dto.fromTelemetry) {
        if (!m.parameterKey || !m.telemetryWindowSeconds || !m.methods.includes('TELEMETRY_WINDOW')) throw new BadRequestException('This step is not measured from telemetry');
        const end = new Date();
        const samples = await this.client.call<Record<string, Sample[]>>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(record.assetId)}/samples`, {
          companyId: p.companyId, query: { keys: m.parameterKey, lookbackSeconds: m.telemetryWindowSeconds, at: end.toISOString() },
        });
        const all = samples[m.parameterKey] ?? [];
        const good = all.filter((x) => x.quality === 'GOOD' && typeof x.value === 'number').map((x) => x.value as number);
        if (!good.length) throw new ConflictException(`No GOOD telemetry for ${m.parameterKey} in the last ${m.telemetryWindowSeconds} s; record the value with an instrument instead`);
        value = good.reduce((a, b) => a + b, 0) / good.length;
        method = 'TELEMETRY_WINDOW';
        measuredAt = end;
        window = { start: new Date(end.getTime() - m.telemetryWindowSeconds * 1000), end, count: good.length, quality: good.length === all.length ? 'GOOD' : 'UNCERTAIN' };
      } else {
        if (dto.unit !== m.unit) throw new BadRequestException(`Unit must be ${m.unit} (the unit the procedure specifies), got ${dto.unit}`);
        if (!dto.method || !m.methods.includes(dto.method)) throw new BadRequestException(`Method ${dto.method} is not allowed for this step; allowed: ${m.methods.join(', ')}`);
        value = dto.value!;
        unit = dto.unit!;
        method = dto.method;
        if (measuredAt.getTime() > Date.now() + SKEW_MS) throw new BadRequestException('The measurement time is in the future');
      }
      if (measuredAt < inspection.submittedAt) throw new BadRequestException('A follow-up observation is taken after the inspection was submitted');
      const created = await tx.inspectionMeasurement.create({
        data: {
          companyId: p.companyId, inspectionId: inspection.id, measurementKey: key,
          revision: await this.nextRevision(tx, 'measurement', inspection.id, key),
          phase: 'FOLLOW_UP', value, unit, uncertainty: dto.uncertainty ?? null, method, measuredAt,
          telemetryWindowStart: window?.start ?? null, telemetryWindowEnd: window?.end ?? null, sampleCount: window?.count ?? null,
          ...(await this.provenance(tx, p, inspection, dto, measuredAt)),
          ...(window && !dto.dataQuality ? { dataQuality: window.quality } : {}),
          requestDecisionId: dto.requestDecisionId ?? null,
          recordedBy: p.id, clientMutationId: dto.clientMutationId,
        },
      });
      await this.records.appendEvent(tx, p, record.id, { eventType: 'FOLLOW_UP_MEASURED', payload: { measurementKey: key, value, unit, method, measuredAt: measuredAt.toISOString(), requestDecisionId: dto.requestDecisionId ?? null } });
      return created;
    }, TX);
    const re = await this.verification.reevaluate(p.companyId, recordId, 'RE_EVALUATION');
    return { measurement, replay: false, reevaluation: re.evaluated ? { classification: re.classification, outcome: re.outcome } : null };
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
    if (dto.clientMutationId) {
      const dup = await this.prisma.evidenceItem.findUnique({ where: { clientMutationId: dto.clientMutationId }, select: EVIDENCE_SELECT });
      if (dup) return dup;
    }
    const bytes = this.evidenceBytes(dto);
    return this.prisma.$transaction((tx) => this.addEvidenceIn(tx, p, recordId, dto, bytes, null), TX);
  }

  private evidenceBytes(dto: EvidenceUploadDto): Buffer {
    const bytes = Buffer.from(dto.contentBase64, 'base64');
    this.store.validate(bytes, dto.mimeType);
    if (dto.mimeType === 'application/json') throw new BadRequestException('Unsupported file type application/json');
    return bytes;
  }

  private async addEvidenceIn(tx: Tx, p: Principal, recordId: string, dto: EvidenceUploadDto, bytes: Buffer, origin: Origin) {
    const { record, inspection } = await this.editable(tx, p, recordId);
    const step = this.step(inspection, dto.stepKey);
    const accepts = step.evidence?.some((e) => e.kind === dto.kind) || (dto.kind === 'PHOTO' && step.stepType === 'PHOTO') || (dto.kind === 'DOCUMENT' && step.stepType === 'FILE');
    if (!accepts) throw new BadRequestException(`Step ${step.key} asks for no ${dto.kind.toLowerCase()} evidence`);
    const capturedAt = this.captureTime(inspection, origin, dto.capturedAt);
    await this.assertApplies(tx, inspection, step, 'it takes no evidence');
    const stored = await this.store.put(bytes, dto.mimeType);
    const item = await tx.evidenceItem.create({
      data: {
        companyId: p.companyId, assuranceRecordId: record.id, inspectionId: inspection.id, stepKey: step.key, kind: dto.kind,
        storageKey: stored.storageKey, sha256: stored.sha256, mimeType: dto.mimeType, sizeBytes: stored.sizeBytes,
        capturedAt, capturedBy: p.id, clientMutationId: dto.clientMutationId ?? null, syncBatchId: origin?.batchId ?? null,
      },
      select: EVIDENCE_SELECT,
    });
    await this.records.appendEvent(tx, p, record.id, { eventType: 'EVIDENCE_ADDED', payload: { evidenceId: item.id, stepKey: step.key, kind: dto.kind, sha256: stored.sha256, sizeBytes: stored.sizeBytes, offline: !!origin } });
    return item;
  }

  // ------------------------------------------------------------------ offline sync

  /**
   * Applies what a device captured offline, in the order captured. Each item is applied on its
   * own (a refused item does not undo the others) through the same checks as online input,
   * with the device time of capture. An answer or measurement older than one already recorded
   * for the same step is not applied (CONFLICT). Every item, applied or not, is kept in the
   * append-only sync batch, so nothing captured in the field is lost without trace.
   */
  async sync(p: Principal, recordId: string, dto: SyncBatchDto) {
    this.assertFieldRole(p);
    const previous = await this.prisma.inspectionSyncBatch.findUnique({ where: { clientBatchId: dto.clientBatchId } });
    if (previous) {
      if (previous.companyId !== p.companyId) throw new ConflictException('clientBatchId already used');
      return { batchId: previous.id, replay: true, applied: previous.applied, replayed: previous.replayed, rejected: previous.rejected, results: previous.results as unknown as SyncItemResult[] };
    }
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId }, select: { id: true } });
    if (!record) throw new NotFoundException('Record not found');
    const inspection = await this.current(this.prisma, record.id);
    if (!inspection) throw new ConflictException('Start the inspection online before capturing offline: the form is fixed when it starts');

    // Validate every payload first, with the online endpoint's rules.
    const prepared = await Promise.all(dto.items.map(async (item) => {
      const body = { ...item.payload, clientMutationId: item.clientMutationId };
      const cls = item.type === 'RESPONSE' ? StepResponseDto : item.type === 'MEASUREMENT' ? MeasurementDto : EvidenceUploadDto;
      const instance = plainToInstance(cls as new () => object, body);
      const errors = await validateDto(instance, { whitelist: true, forbidNonWhitelisted: true });
      const stepKey = typeof item.payload.stepKey === 'string' ? item.payload.stepKey : null;
      let summary: Record<string, unknown> = { ...item.payload };
      let bytes: Buffer | null = null;
      let invalid = errors.length ? errors.flatMap((e) => Object.values(e.constraints ?? {})).join('; ') || 'Invalid item' : null;
      if (item.type === 'EVIDENCE' && typeof item.payload.contentBase64 === 'string') {
        const raw = Buffer.from(item.payload.contentBase64, 'base64');
        const { contentBase64: _omit, ...rest } = item.payload;
        summary = { ...rest, sha256: createHash('sha256').update(raw).digest('hex'), sizeBytes: raw.length };
        if (!invalid) try { bytes = this.evidenceBytes(instance as EvidenceUploadDto); } catch (e) { invalid = errorMessage(e); }
      }
      return { item, dto: instance, stepKey, summary, bytes, invalid };
    }));
    // Capture order, so dependent answers (showWhen) arrive after the answers they depend on.
    prepared.sort((a, b) => Date.parse(a.item.capturedAt) - Date.parse(b.item.capturedAt));

    return this.prisma.$transaction(async (tx) => {
      const batchId = randomUUID();
      const results: SyncItemResult[] = [];
      for (const x of prepared) {
        const base = { clientMutationId: x.item.clientMutationId, type: x.item.type, stepKey: x.stepKey, capturedAt: x.item.capturedAt, item: x.summary };
        if (x.invalid) { results.push({ ...base, status: 'REJECTED', message: x.invalid }); continue; }
        const cm = x.item.clientMutationId;
        const dup =
          x.item.type === 'RESPONSE' ? await tx.inspectionResponse.findUnique({ where: { clientMutationId: cm }, select: { id: true } })
          : x.item.type === 'MEASUREMENT' ? await tx.inspectionMeasurement.findUnique({ where: { clientMutationId: cm }, select: { id: true } })
          : await tx.evidenceItem.findUnique({ where: { clientMutationId: cm }, select: { id: true } });
        if (dup) { results.push({ ...base, status: 'REPLAYED' }); continue; }
        const origin: Origin = { batchId, capturedAt: new Date(x.item.capturedAt) };
        await tx.$executeRawUnsafe('SAVEPOINT sync_item');
        try {
          let message: string | undefined;
          if (x.item.type === 'RESPONSE') {
            const r = await this.respondIn(tx, p, recordId, x.dto as StepResponseDto, origin);
            if (r.findingRaised) message = `${r.findingRaised.defect} finding raised${r.findingRaised.escalate ? ': stop work and escalate to the supervisor' : ''}`;
          } else if (x.item.type === 'MEASUREMENT') await this.measureIn(tx, p, recordId, x.dto as MeasurementDto, origin);
          else await this.addEvidenceIn(tx, p, recordId, x.dto as EvidenceUploadDto, x.bytes!, origin);
          await tx.$executeRawUnsafe('RELEASE SAVEPOINT sync_item');
          results.push({ ...base, status: 'APPLIED', ...(message ? { message } : {}) });
        } catch (e) {
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sync_item');
          results.push({ ...base, status: e instanceof LaterValueConflict ? 'CONFLICT' : 'REJECTED', message: errorMessage(e) });
        }
      }
      const count = (st: SyncStatus[]) => results.filter((r) => st.includes(r.status)).length;
      const counts = { applied: count(['APPLIED']), replayed: count(['REPLAYED']), rejected: count(['REJECTED', 'CONFLICT']) };
      await tx.inspectionSyncBatch.create({
        data: {
          id: batchId, companyId: p.companyId, inspectionId: inspection.id, clientBatchId: dto.clientBatchId, deviceId: dto.deviceId ?? null,
          submittedBy: p.id, itemCount: results.length, ...counts, results: results as unknown as Prisma.InputJsonValue,
        },
      });
      await this.records.appendEvent(tx, p, record.id, {
        eventType: 'OFFLINE_SYNC',
        payload: { batchId, inspectionId: inspection.id, deviceId: dto.deviceId ?? null, items: results.length, ...counts, conflicts: count(['CONFLICT']) },
      });
      return { batchId, replay: false, ...counts, results };
    }, { timeout: 60_000 });
  }

  /** Sync batches received for the record's inspection, newest first. */
  async syncBatches(p: Principal, recordId: string) {
    const record = await this.prisma.assuranceRecord.findFirst({ where: { id: recordId, companyId: p.companyId }, select: { id: true } });
    if (!record) throw new NotFoundException('Record not found');
    return this.prisma.inspectionSyncBatch.findMany({ where: { inspection: { assuranceRecordId: record.id } }, orderBy: { receivedAt: 'desc' }, take: 50 });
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
          suggestedVerificationStatus: r.evaluation.suggestedVerificationStatus, outcome: r.assessment.outcome, classification: r.assessment.classification, assessmentId: stored.assessmentId,
          observationWindowEndsAt: windowEndsAt?.toISOString() ?? null, observationWindow: w.ok ? `${w.key} = ${w.seconds} s` : w.detail,
        },
      });

      // People verify: an engine suggestion of VERIFIED still goes to review.
      const verification = r.evaluation.suggestedVerificationStatus === 'INCOMPLETE' ? 'INCOMPLETE' : 'PENDING_REVIEW';
      const afterUser = await this.status.apply(tx, p, withWindow, { execution: 'COMPLETED', verification });
      const final = await this.verification.syncOutcome(tx, afterUser, outcomeOf(r.assessment));
      await this.lifecycle.inspectionCompleted(tx, record, { inspectionId: inspection.id, procedureVersionId: inspection.procedureVersionId, submittedBy: p.id, submittedAt: now });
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
