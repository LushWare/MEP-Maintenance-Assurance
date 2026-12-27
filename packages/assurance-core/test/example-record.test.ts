import * as fs from 'fs';
import * as path from 'path';
import { deriveAssuranceStatus, evaluateVerification, renderInspectionForm, sealAssuranceRecord, StepResponse, verifySeal } from '../src';
import { ctx, limit, procedureFor, series, setting } from './helpers';

/**
 * Builds content/examples/assurance-record.illustrative.json from the real engine, so the
 * example can never drift from what the code produces. Run with UPDATE_EXAMPLES=1 to rewrite.
 * ILLUSTRATIVE: all values are invented fixture numbers, not engineering values.
 */
const EXAMPLE = path.resolve(__dirname, '..', '..', '..', 'content', 'examples', 'assurance-record.illustrative.json');
const CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };
const AT = '2026-12-04T09:50:00.000Z';

function build(): Record<string, unknown> {
  const proc = procedureFor('AHU.PROC.FILTER');
  const c = ctx(
    'AHU',
    CONFIG,
    [
      limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }, { limitSetId: 'lsv-0001' }),
      limit('ahu.prefilter.dp', 'Pa', { warning_high: 120 }, { limitSetId: 'lsv-0002' }),
      limit('ahu.supply_fan.motor_current', 'A', { expected_min: 10, expected_max: 20 }, { limitSetId: 'lsv-0003' }),
    ],
    [
      setting('verification.filter_dp.min_reduction_percent', 20, '%', { settingId: 'set-0001' }),
      setting('assessment.operating_point.frequency_tolerance', 2, 'Hz', { settingId: 'set-0002' }),
      setting('verification.post_telemetry_window_seconds', 86400, 's', { settingId: 'set-0003' }),
    ],
  );
  const responses: Record<string, StepResponse> = {};
  for (const s of renderInspectionForm(proc, CONFIG).flatMap((x) => x.steps)) {
    const evidence: StepResponse['evidence'] = {};
    for (const e of s.evidence ?? []) evidence[e.kind] = e.minCount;
    responses[s.key] = { completed: true, value: s.options ? (s.options.find((o) => !o.defect || o.defect === 'NONE') ?? s.options[0])!.value : undefined, evidence };
  }
  responses['exec.decision'] = { completed: true, value: 'FINAL_ONLY' };
  const m = {
    'pre.fan_freq': { value: 45, unit: 'Hz', method: 'VFD_READING' },
    'post.fan_freq': { value: 45.2, unit: 'Hz', method: 'VFD_READING' },
    'pre.ff_dp': { value: 231, unit: 'Pa', uncertainty: 5, method: 'MANUAL_INSTRUMENT' },
    'post.ff_dp': { value: 104, unit: 'Pa', uncertainty: 5, method: 'MANUAL_INSTRUMENT' },
    'pre.pf_dp': { value: 98, unit: 'Pa', uncertainty: 5, method: 'MANUAL_INSTRUMENT' },
    'post.pf_dp': { value: 97, unit: 'Pa', uncertainty: 5, method: 'MANUAL_INSTRUMENT' },
    'pre.fan_current': { value: 14.6, unit: 'A', method: 'VFD_READING' },
    'post.fan_current': { value: 13.9, unit: 'A', method: 'VFD_READING' },
  };
  const ev = evaluateVerification(proc, {
    ctx: c, at: AT, triggerRuleKey: 'AHU.FILTER_FINAL_DP_HIGH', responses, measurements: m, findings: [], submitted: true,
    telemetryWindow: { status: 'COMPLETE', minSamples: 10, samples: { 'ahu.final_filter.dp': series(48, () => 106, { end: AT, stepSeconds: 1800 }) } },
  });
  const statuses = { execution: 'COMPLETED' as const, verification: 'VERIFIED' as const, outcome: ev.outcome, engineeringReviewRequired: ev.engineeringReviewRequired };
  return {
    schema: 'hvactor.assurance.record/v1',
    illustrative: true,
    recordId: 'mar-0001',
    recordNumber: 'MAR-2026-00001',
    companyId: 'company-demo',
    equipment: {
      assetId: 'asset-ahu-001', assetTag: 'AHU-001', equipmentType: 'AHU', fsmEquipmentId: 'crm-equipment-demo-0001',
      manufacturer: null, model: null, serialNumber: null, facility: 'Demo Facility (illustrative)', building: 'Block A',
      areasServed: ['Level 2 open office'], criticality: 'MEDIUM', templateVersion: 'AHU.CHW.DRAW_THROUGH.SINGLE_FAN@0.1.0',
    },
    requirement: { requirementKey: 'AHU.REQ.FILTER_INSPECT_REPLACE', version: '0.1.0', versionId: 'reqv-0001', title: 'AHU filter inspection and replacement' },
    trigger: {
      kind: 'RULE', anomalyId: 'anom-0001', rule: { ruleKey: 'AHU.FILTER_FINAL_DP_HIGH', version: '1.0.0', versionId: 'rv-0001' },
      triggeringCondition: 'Final filter DP at or above approved warning limit at comparable airflow, persisting 30 min',
      observedValues: { ffdp: { value: 230.8, unit: 'Pa' }, freq: { value: 45, unit: 'Hz' } },
      limitsUsed: { 'ahu.final_filter.dp.warning_high': { value: 200, unit: 'Pa', limitSetVersionId: 'lsv-0001' } },
      recommendationId: 'rec-0001', recommendationApprovedBy: 'user-supervisor-demo',
    },
    workOrder: {
      fsm: 'HVACTOR', jobId: 'job-demo-0001', jobNumber: 'J-DEMO-0001', workOrderId: null, workOrderNumber: null,
      technicians: [{ userId: 'user-tech-demo', name: 'Demo Technician', role: 'LEAD' }],
    },
    procedure: { procedureKey: proc.procedureKey, version: proc.version, versionId: 'pv-0001', oemValuesUsed: { final_filter_recommended_final_dp: { value: 'recorded from OEM datasheet (illustrative)', sourceReferenceKey: 'DOC.DEMO.FILTER_DATASHEET' } } },
    execution: { status: 'COMPLETED', startedAt: '2026-12-03T08:30:00.000Z', completedAt: '2026-12-03T09:47:30.000Z', missingRequiredSteps: ev.procedural.missingSteps, findings: [] },
    measurements: Object.entries(m).map(([k, v]) => ({
      measurementKey: k, phase: k.startsWith('pre.') ? 'PRE' : 'POST', value: v.value, unit: v.unit, method: v.method,
      measuredAt: k.startsWith('pre.') ? '2026-12-03T08:41:00.000Z' : '2026-12-03T09:40:00.000Z',
      instrument: v.method === 'MANUAL_INSTRUMENT' ? { instrumentId: 'inst-demo-manometer', calibrationValidUntil: '2027-06-30' } : null,
      operatingConditionConfirmed: true,
    })),
    evidence: [
      { evidenceId: 'ev-0001', kind: 'PHOTO', stepKey: 'insp.prefilter', sha256: '1'.repeat(64), capturedAt: '2026-12-03T08:52:00.000Z', capturedBy: 'user-tech-demo' },
      { evidenceId: 'ev-0002', kind: 'PHOTO', stepKey: 'insp.final_filter', sha256: '2'.repeat(64), capturedAt: '2026-12-03T08:53:00.000Z', capturedBy: 'user-tech-demo' },
      { evidenceId: 'ev-0003', kind: 'PHOTO', stepKey: 'exec.after_photo', sha256: '3'.repeat(64), capturedAt: '2026-12-03T09:31:00.000Z', capturedBy: 'user-tech-demo' },
      { evidenceId: 'ev-0004', kind: 'SIGNATURE', stepKey: 'close.signoff', sha256: '4'.repeat(64), capturedAt: '2026-12-03T09:47:00.000Z', capturedBy: 'user-tech-demo' },
    ],
    verification: {
      criteria: ev.criteria.map((x) => ({ criterionKey: x.criterionKey, label: x.label, significance: x.significance, result: x.result, preValue: x.preValue, postValue: x.postValue, limitValue: x.limitValue, limitSource: x.limitSource, explanation: x.explanation })),
    },
    outcome: { status: ev.outcome, explanation: ev.outcomeExplanation, caveats: ev.caveats },
    statuses: { execution: statuses.execution, verification: statuses.verification, outcome: statuses.outcome, assurance: deriveAssuranceStatus(statuses) },
    approvals: {
      supervisor: { userId: 'user-supervisor-demo', name: 'Demo Supervisor', role: 'MAINTENANCE_SUPERVISOR', decision: 'APPROVED', comment: 'Photos and measurements reviewed.', at: '2026-12-03T14:09:40.000Z' },
      engineering: null,
    },
    sealedAt: '2026-12-04T09:50:05.000Z',
    sealedBy: 'system',
  };
}

describe('engine-generated assurance record example', () => {
  const record = build();

  it('is ASSURED: final filter replaced, DP reduced, stable; pre-filter criteria not applicable', () => {
    expect((record.statuses as { assurance: string }).assurance).toBe('ASSURED');
    const crit = (record.verification as { criteria: { criterionKey: string; result: string }[] }).criteria;
    expect(crit.find((c) => c.criterionKey === 'pf_dp_reduced')!.result).toBe('NOT_APPLICABLE');
    expect(crit.find((c) => c.criterionKey === 'ff_dp_reduced')!.result).toBe('PASS');
  });

  it('seals, and the seal detects modification', () => {
    const sealed = sealAssuranceRecord(record);
    expect(sealed.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(verifySeal(record, sealed.sha256)).toBe(true);
    const tampered = JSON.parse(JSON.stringify(record));
    tampered.measurements[3].value = 150;
    expect(verifySeal(tampered, sealed.sha256)).toBe(false);
  });

  it('matches the committed example file', () => {
    const text = JSON.stringify(record, null, 2) + '\n';
    if (process.env.UPDATE_EXAMPLES === '1' || !fs.existsSync(EXAMPLE)) fs.writeFileSync(EXAMPLE, text);
    expect(fs.readFileSync(EXAMPLE, 'utf8')).toBe(text);
  });
});
