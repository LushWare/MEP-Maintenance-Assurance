import { Injectable, Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { MaintenanceProcedure, OutcomeStatus } from '@tscrm/assurance-contracts';
import { canonicalJson } from '@tscrm/assurance-contracts';
import {
  evaluateVerification,
  resolveSetting,
  sha256Hex,
  type EngineeringContext,
  type Finding,
  type MeasurementValue,
  type Sample,
  type StepResponse,
  type VerificationEvaluation,
  type VerificationInput,
} from '@tscrm/assurance-core';
import { Prisma, PrismaService, ServiceClient } from '@tscrm/service-kit';
import { RecordStatusService, systemPrincipal } from '../records/record-status';

type Db = Prisma.TransactionClient | PrismaService;
type RecordRow = Prisma.AssuranceRecordGetPayload<object>;
type InspectionRow = Prisma.InspectionInstanceGetPayload<object>;
type Trigger = 'SUBMISSION' | 'TELEMETRY_WINDOW_COMPLETE' | 'RE_EVALUATION' | 'ENGINEERING_RESOLUTION';

function engineVersion(): string {
  try {
    const entry = require.resolve('@tscrm/assurance-core');
    const pkg = JSON.parse(readFileSync(path.join(path.dirname(entry), '..', 'package.json'), 'utf8')) as { name: string; version: string };
    return `${pkg.name}@${pkg.version}`;
  } catch {
    return '@tscrm/assurance-core@unknown';
  }
}
export const ENGINE_VERSION = engineVersion();

export interface InspectionInputs {
  responses: Record<string, StepResponse & { notes?: string | null; revision: number; respondedBy: string; respondedAt: string }>;
  measurements: Record<string, MeasurementValue & { revision: number; phase: string; measuredAt: string; recordedBy: string; sampleCount: number | null; telemetryWindowStart: string | null; telemetryWindowEnd: string | null; operatingConditionConfirmed: boolean | null }>;
  findings: (Finding & { id: string; resolvedBy: string | null; resolutionNote: string | null; createdAt: string })[];
}

export interface WindowState {
  /** When the post-maintenance observation window ends; null when it has no approved length. */
  endsAt: string | null;
  status: 'NOT_STARTED' | 'PENDING' | 'COMPLETE' | 'UNAVAILABLE';
  detail: string;
}

/**
 * Runs the deterministic verification engine (@tscrm/assurance-core evaluateVerification) on what
 * was recorded for an inspection, stores every run with a hash of its inputs, and moves the
 * record's outcome status as the engine's result says (as SYSTEM; people never set results).
 */
@Injectable()
export class VerificationService {
  private readonly log = new Logger('VerificationService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly status: RecordStatusService,
  ) {}

  async procedureOf(db: Db, procedureVersionId: string): Promise<MaintenanceProcedure> {
    const v = await db.maintenanceProcedureVersion.findUniqueOrThrow({ where: { id: procedureVersionId } });
    return { ...(v.document as unknown as MaintenanceProcedure), status: v.status };
  }

  context(companyId: string, assetId: string): Promise<EngineeringContext> {
    return this.client.call<EngineeringContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/engineering-context`, { companyId });
  }

  /** Current (latest revision) responses, measurements and all findings of an inspection. */
  async inputs(db: Db, inspectionId: string): Promise<InspectionInputs> {
    const [responses, measurements, findings, evidence] = await Promise.all([
      db.inspectionResponse.findMany({ where: { inspectionId }, orderBy: [{ stepKey: 'asc' }, { revision: 'desc' }] }),
      db.inspectionMeasurement.findMany({ where: { inspectionId }, orderBy: [{ measurementKey: 'asc' }, { revision: 'desc' }] }),
      db.inspectionFinding.findMany({ where: { inspectionId }, orderBy: { createdAt: 'asc' } }),
      db.evidenceItem.groupBy({ by: ['stepKey', 'kind'], where: { inspectionId }, _count: { _all: true } }),
    ]);
    const out: InspectionInputs = { responses: {}, measurements: {}, findings: [] };
    for (const r of responses) {
      if (out.responses[r.stepKey]) continue;
      const v = r.value as unknown;
      out.responses[r.stepKey] = {
        completed: r.completed,
        value: typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : Array.isArray(v) ? v.map(String) : null,
        notes: r.notes,
        revision: r.revision,
        respondedBy: r.respondedBy,
        respondedAt: r.respondedAt.toISOString(),
        evidence: {},
      };
    }
    for (const e of evidence) {
      if (!e.stepKey) continue;
      const r = (out.responses[e.stepKey] ??= { completed: false, value: null, revision: 0, respondedBy: '', respondedAt: '', evidence: {} });
      r.evidence = { ...(r.evidence ?? {}), [e.kind]: e._count._all };
    }
    for (const m of measurements) {
      if (out.measurements[m.measurementKey]) continue;
      out.measurements[m.measurementKey] = {
        value: m.value,
        unit: m.unit,
        uncertainty: m.uncertainty,
        method: m.method,
        revision: m.revision,
        phase: m.phase,
        measuredAt: m.measuredAt.toISOString(),
        recordedBy: m.recordedBy,
        sampleCount: m.sampleCount,
        telemetryWindowStart: m.telemetryWindowStart?.toISOString() ?? null,
        telemetryWindowEnd: m.telemetryWindowEnd?.toISOString() ?? null,
        operatingConditionConfirmed: m.operatingConditionConfirmed,
      };
    }
    out.findings = findings.map((f) => ({
      id: f.id,
      stepKey: f.stepKey,
      defect: f.defect,
      resolved: f.resolved,
      description: f.description ?? undefined,
      resolvedBy: f.resolvedBy,
      resolutionNote: f.resolutionNote,
      createdAt: f.createdAt.toISOString(),
    }));
    return out;
  }

  /** Length of the observation window, from the asset's APPROVED setting only. */
  windowSeconds(proc: MaintenanceProcedure, ctx: EngineeringContext): { ok: true; seconds: number; key: string } | { ok: false; detail: string } {
    const key = proc.verification.postTelemetryWindowSetting;
    if (!key) return { ok: false, detail: 'The procedure defines no post-maintenance observation window' };
    const s = resolveSetting(ctx, key);
    if (!s.ok) return { ok: false, detail: `Observation window ${key}: ${s.reason} - ${s.detail}` };
    if (s.unit !== 's') return { ok: false, detail: `Observation window ${key} has unit ${s.unit}; seconds (s) expected` };
    if (!(s.value > 0)) return { ok: false, detail: `Observation window ${key} must be positive` };
    return { ok: true, seconds: s.value, key };
  }

  windowState(record: RecordRow, inspection: InspectionRow, proc: MaintenanceProcedure, ctx: EngineeringContext, now: Date): WindowState {
    if (!inspection.submittedAt) return { endsAt: null, status: 'NOT_STARTED', detail: 'Starts when the inspection is submitted' };
    if (!record.telemetryWindowEndsAt) {
      const w = this.windowSeconds(proc, ctx);
      return { endsAt: null, status: 'UNAVAILABLE', detail: w.ok ? 'No observation window was set at submission' : w.detail };
    }
    const ends = record.telemetryWindowEndsAt;
    return ends > now
      ? { endsAt: ends.toISOString(), status: 'PENDING', detail: `Observing telemetry until ${ends.toISOString()}` }
      : { endsAt: ends.toISOString(), status: 'COMPLETE', detail: `Observation window ended ${ends.toISOString()}` };
  }

  /** Runs the engine. Nothing is stored; see `record()` for the stored form. */
  async run(
    db: Db,
    record: RecordRow,
    inspection: InspectionRow,
    opts: { submitted: boolean; now?: Date; ctx?: EngineeringContext },
  ): Promise<{ evaluation: VerificationEvaluation; inputs: InspectionInputs; window: WindowState; proc: MaintenanceProcedure; ctx: EngineeringContext; inputsSha256: string; at: string }> {
    const now = opts.now ?? new Date();
    const proc = await this.procedureOf(db, inspection.procedureVersionId);
    const ctx = opts.ctx ?? (await this.context(record.companyId, record.assetId));
    const inputs = await this.inputs(db, inspection.id);
    const window = this.windowState(record, inspection, proc, ctx, now);

    const telemetryKeys = [...new Set(proc.acceptanceCriteria.filter((c) => c.kind === 'TELEMETRY_STABLE' && c.telemetry).map((c) => c.telemetry!.parameterKey))];
    let telemetryWindow: VerificationInput['telemetryWindow'] = null;
    if (window.status === 'PENDING') telemetryWindow = { status: 'PENDING', samples: {} };
    else if (window.status === 'COMPLETE' && telemetryKeys.length && inspection.submittedAt) {
      const end = new Date(window.endsAt!);
      const lookbackSeconds = Math.max(1, Math.ceil((end.getTime() - inspection.submittedAt.getTime()) / 1000));
      const samples = await this.client.call<Record<string, Sample[]>>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(record.assetId)}/samples`, {
        companyId: record.companyId,
        query: { keys: telemetryKeys.join(','), lookbackSeconds, at: end.toISOString() },
      });
      telemetryWindow = { status: 'COMPLETE', samples };
    } else if (window.status === 'UNAVAILABLE' || window.status === 'COMPLETE') telemetryWindow = { status: 'COMPLETE', samples: {} };

    const at = now.toISOString();
    const input: VerificationInput = {
      ctx,
      at,
      triggerRuleKey: record.triggerRuleKey,
      responses: Object.fromEntries(Object.entries(inputs.responses).map(([k, r]) => [k, { completed: r.completed, value: r.value, evidence: r.evidence }])),
      measurements: Object.fromEntries(Object.entries(inputs.measurements).map(([k, m]) => [k, { value: m.value, unit: m.unit, uncertainty: m.uncertainty, method: m.method }])),
      findings: inputs.findings.map((f) => ({ stepKey: f.stepKey, defect: f.defect, resolved: f.resolved, description: f.description })),
      telemetryWindow,
      submitted: opts.submitted,
    };
    const evaluation = evaluateVerification(proc, input);

    if (window.status === 'UNAVAILABLE') {
      // Say why telemetry stability was not evaluated, instead of "0 samples".
      const rewritten = new Set<string>();
      for (const c of evaluation.criteria) {
        if (c.kind === 'TELEMETRY_STABLE' && c.result === 'NOT_EVALUABLE') {
          c.explanation = `Not evaluated: ${window.detail}`;
          rewritten.add(c.criterionKey);
        }
      }
      evaluation.caveats = evaluation.caveats.map((x) => {
        const key = [...rewritten].find((k) => x.startsWith(`${k}: `));
        return key ? `${key}: Not evaluated: ${window.detail}` : x;
      });
    }

    const inputsSha256 = sha256Hex(
      canonicalJson({
        procedureVersionId: inspection.procedureVersionId,
        at,
        triggerRuleKey: record.triggerRuleKey,
        responses: input.responses,
        measurements: input.measurements,
        findings: input.findings,
        telemetryWindow: input.telemetryWindow,
        submitted: input.submitted,
        limitSets: ctx.limitSets,
        settings: ctx.settings,
        configuration: ctx.configuration,
      } as unknown as Record<string, unknown>),
    );
    return { evaluation, inputs, window, proc, ctx, inputsSha256, at };
  }

  /** Stores one engine run against the record. */
  async record(tx: Prisma.TransactionClient, record: RecordRow, procedureVersionId: string, trigger: Trigger, r: { evaluation: VerificationEvaluation; inputsSha256: string; at: string }) {
    return tx.verificationEvaluation.create({
      data: {
        companyId: record.companyId,
        assuranceRecordId: record.id,
        procedureVersionId,
        trigger,
        evaluatedAt: new Date(r.at),
        criteria: { criteria: r.evaluation.criteria, procedural: r.evaluation.procedural } as unknown as Prisma.InputJsonValue,
        outcome: r.evaluation.outcome,
        outcomeExplanation: r.evaluation.outcomeExplanation,
        suggestedVerificationStatus: r.evaluation.suggestedVerificationStatus,
        engineeringReviewRequired: r.evaluation.engineeringReviewRequired,
        caveats: r.evaluation.caveats,
        inputsSha256: r.inputsSha256,
        engineVersion: ENGINE_VERSION,
      },
    });
  }

  /**
   * Moves the record's outcome to the engine's result, as SYSTEM. A changed result goes back
   * through PENDING_MEASUREMENT (the status model allows no direct result-to-result change).
   * After an engineer has reviewed the record, the engine no longer changes its outcome.
   */
  async syncOutcome(tx: Prisma.TransactionClient, record: RecordRow, evaluation: VerificationEvaluation) {
    if (record.engineeringReviewedBy) return record;
    const target: OutcomeStatus = evaluation.outcome;
    const cur = record.outcomeStatus;
    const steps: OutcomeStatus[] = cur === target ? [] : cur === 'PENDING_MEASUREMENT' || target === 'PENDING_MEASUREMENT' ? [target] : ['PENDING_MEASUREMENT', target];
    if (steps.length === 0 && record.engineeringReviewRequired === evaluation.engineeringReviewRequired) return record;
    return this.status.apply(tx, systemPrincipal(record.companyId), record, { outcome: steps, data: { engineeringReviewRequired: evaluation.engineeringReviewRequired } }, {
      payload: { outcomeExplanation: evaluation.outcomeExplanation, engineVersion: ENGINE_VERSION },
    });
  }

  /** Re-runs verification of a submitted inspection and applies the new outcome. */
  async reevaluate(companyId: string, recordId: string, trigger: Trigger) {
    return this.prisma.$transaction(async (tx) => {
      const record = await this.status.lock(tx, companyId, recordId);
      const inspection = await tx.inspectionInstance.findFirst({ where: { assuranceRecordId: record.id }, orderBy: { createdAt: 'desc' } });
      if (!inspection?.submittedAt || inspection.status === 'RETURNED' || inspection.status === 'IN_PROGRESS') return { record, evaluated: false as const, reason: 'No submitted inspection' };
      const r = await this.run(tx, record, inspection, { submitted: true });
      const stored = await this.record(tx, record, inspection.procedureVersionId, trigger, r);
      const updated = await this.syncOutcome(tx, record, r.evaluation);
      return { record: updated, evaluated: true as const, evaluationId: stored.id, outcome: r.evaluation.outcome };
    }, { timeout: 20_000 });
  }

  /** Records whose observation window has ended and whose outcome is still pending. */
  async dueForWindowCompletion(now: Date) {
    const rows = await this.prisma.assuranceRecord.findMany({
      where: {
        sealedAt: null,
        engineeringReviewedBy: null,
        outcomeStatus: 'PENDING_MEASUREMENT',
        telemetryWindowEndsAt: { lte: now },
        verificationStatus: { in: ['PENDING_REVIEW', 'VERIFIED'] },
      },
      select: { id: true, companyId: true, telemetryWindowEndsAt: true, evaluations: { where: { trigger: 'TELEMETRY_WINDOW_COMPLETE' }, select: { evaluatedAt: true }, orderBy: { evaluatedAt: 'desc' }, take: 1 } },
      take: 200,
    });
    // Evaluate each window completion once; later changes come from manual re-evaluation.
    return rows.filter((r) => !r.evaluations[0] || r.evaluations[0].evaluatedAt < r.telemetryWindowEndsAt!);
  }

  async completeDueWindows(now = new Date()): Promise<void> {
    for (const r of await this.dueForWindowCompletion(now)) {
      try {
        await this.reevaluate(r.companyId, r.id, 'TELEMETRY_WINDOW_COMPLETE');
      } catch (e) {
        this.log.warn(`record ${r.id}: ${(e as Error).message}`);
      }
    }
  }
}
