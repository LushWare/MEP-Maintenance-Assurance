import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { MaintenanceProcedure } from '@tscrm/assurance-contracts';
import type { EngineeringContext } from '@tscrm/assurance-core';
import { VerificationService } from '../src/inspections/verification.service';

/**
 * Runs the stored-data -> engine path on the real (DRAFT, illustrative) AHU filter procedure.
 * No limits or settings are configured, so nothing measurable can pass: the engine must say so.
 */
const proc = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../content/maintenance-procedures/ahu-filter-inspect-replace.procedure.json'), 'utf8'),
) as MaintenanceProcedure;
const steps = proc.sections.flatMap((s) => s.steps);

const ctx: EngineeringContext = { assetId: 'asset-1', equipmentType: proc.equipmentTypes[0]!, configuration: {}, limitSets: [], settings: [] };
const at = new Date('2026-12-28T10:00:00Z');

function fakeDb(findings: { defect: string; resolved: boolean }[] = []) {
  const responses = steps.flatMap((s) => [
    // newest revision first per step, as the service queries them
    { stepKey: s.key, revision: 2, completed: true, value: s.options ? s.options[0]!.value : null, notes: null, respondedBy: 'tech-1', respondedAt: at },
    { stepKey: s.key, revision: 1, completed: false, value: null, notes: null, respondedBy: 'tech-1', respondedAt: at },
  ]);
  const measurements = steps.filter((s) => s.measurement).map((s) => ({
    measurementKey: s.measurement!.measurementKey, revision: 1, value: s.measurement!.phase === 'PRE' ? 200 : 120, unit: s.measurement!.unit, uncertainty: 2,
    method: 'MANUAL_INSTRUMENT', phase: s.measurement!.phase, measuredAt: at, recordedBy: 'tech-1', sampleCount: null, telemetryWindowStart: null, telemetryWindowEnd: null, operatingConditionConfirmed: true,
  }));
  const evidence = steps.flatMap((s) => (s.evidence ?? []).map((e) => ({ stepKey: s.key, kind: e.kind, _count: { _all: e.minCount } })));
  return {
    maintenanceProcedureVersion: { findUniqueOrThrow: async () => ({ document: proc, status: 'DRAFT' }) },
    inspectionResponse: { findMany: async () => responses },
    inspectionMeasurement: { findMany: async () => measurements },
    inspectionFinding: { findMany: async () => findings.map((f, i) => ({ id: `f${i}`, stepKey: 'insp.seals', description: null, resolvedBy: null, resolutionNote: null, createdAt: at, ...f })) },
    evidenceItem: { groupBy: async () => evidence },
  };
}

const record = { id: 'rec-1', companyId: 'co-1', assetId: 'asset-1', triggerRuleKey: null, telemetryWindowEndsAt: null, acceptanceCriteriaVersionIds: [] } as never;
const inspection = { id: 'ins-1', procedureVersionId: 'pv-1', submittedAt: at, status: 'SUBMITTED' } as never;
const service = () => new VerificationService({} as never, { call: jest.fn() } as never, {} as never);

describe('VerificationService.run', () => {
  it('passes the procedure but cannot decide the outcome while limits are unconfigured', async () => {
    const r = await service().run(fakeDb() as never, record, inspection, { submitted: true, now: at, ctx });
    expect(r.evaluation.procedural).toMatchObject({ complete: true, missingSteps: [], missingEvidence: [] });
    expect(r.evaluation.suggestedVerificationStatus).toBe('PENDING_REVIEW');
    expect(r.evaluation.outcome).toBe('INCONCLUSIVE');
    expect(r.evaluation.engineeringReviewRequired).toBe(true);
    expect(r.evaluation.criteria.filter((c) => !c.procedural && c.result !== 'NOT_APPLICABLE').every((c) => c.result === 'NOT_EVALUABLE')).toBe(true);
    expect(r.window.status).toBe('UNAVAILABLE');
    expect(r.evaluation.criteria.find((c) => c.kind === 'TELEMETRY_STABLE')!.explanation).toMatch(/^Not evaluated: Observation window .*UNCONFIGURED/);
    expect(r.inputsSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('uses only the newest revision of each answer', async () => {
    const r = await service().run(fakeDb() as never, record, inspection, { submitted: true, now: at, ctx });
    expect(Object.values(r.inputs.responses).every((x) => x.completed && x.revision === 2)).toBe(true);
  });

  it('marks the procedure INCOMPLETE while a major finding is unresolved', async () => {
    const r = await service().run(fakeDb([{ defect: 'MAJOR', resolved: false }]) as never, record, inspection, { submitted: true, now: at, ctx });
    expect(r.evaluation.suggestedVerificationStatus).toBe('INCOMPLETE');
    expect(r.evaluation.procedural.openDefects).toHaveLength(1);
  });

  it('is deterministic: the same inputs give the same hash', async () => {
    const a = await service().run(fakeDb() as never, record, inspection, { submitted: true, now: at, ctx });
    const b = await service().run(fakeDb() as never, record, inspection, { submitted: true, now: at, ctx });
    expect(a.inputsSha256).toBe(b.inputsSha256);
  });
});
