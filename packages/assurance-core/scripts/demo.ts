/**
 * Maintenance Assurance engine demo: one AHU, from a fresh profile to a sealed assurance record.
 *
 *   pnpm demo            (from the repo root)
 *
 * Uses the real content files and the real engine. Every limit and setting below is an
 * ILLUSTRATIVE number invented for the demo, standing in for values an HVAC engineer would
 * approve from OEM documentation. None is an engineering recommendation. Content rules and
 * procedures are DRAFT, so they run in simulation mode, as on an engineering test bench.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { EngineeringRule, EquipmentTemplate, MaintenanceProcedure } from '@tscrm/assurance-contracts';
import {
  advanceAnomalyState, AnomalyState, ApprovedSetting, checkProcedureReadiness, checkVerificationTransition, deriveAssuranceStatus,
  EngineeringContext, evaluateClearCondition, evaluateRule, evaluateVerification, findingsFromResponses, INITIAL_ANOMALY_STATE,
  instantiateTemplate, LimitSet, MeasurementValue, RecordStatusState, renderInspectionForm, Sample, sealAssuranceRecord, StepResponse,
  VerificationInput,
} from '../src';

// ------------------------------------------------------------------ helpers

const CONTENT = path.resolve(__dirname, '..', '..', '..', 'content');
const read = <T>(rel: string): T => JSON.parse(fs.readFileSync(path.join(CONTENT, rel), 'utf8')) as T;
const rulesIn = (rel: string): EngineeringRule[] => { const j = read<EngineeringRule[] | { rules: EngineeringRule[] }>(rel); return Array.isArray(j) ? j : j.rules; };

const template = read<EquipmentTemplate>('equipment-templates/ahu-chw-draw-through.template.json');
const rule = rulesIn('engineering-rules/ahu.rules.json').find((r) => r.ruleKey === 'AHU.FILTER_FINAL_DP_HIGH')!;
const procedure = read<MaintenanceProcedure>('maintenance-procedures/ahu-filter-inspect-replace.procedure.json');

const SIM = { allowUnapprovedRule: true };
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const colour = (s: string) => {
  const c = /ASSURED$|SUCCESSFUL$|PASS|NOT_TRIGGERED|GOOD/.test(s) && !/NOT_ASSURED|UNSUCCESSFUL/.test(s) ? 32
    : /NOT_ASSURED|UNSUCCESSFUL|FAIL|TRIGGERED|RAISED|denied/.test(s) ? 31
    : /PENDING|PARTIAL|WARNING/.test(s) ? 33 : 90;
  return `\x1b[${c}m${s}\x1b[0m`;
};
let stepNo = 0;
const section = (title: string) => console.log(`\n${bold(`── ${++stepNo}. ${title} `.padEnd(96, '─'))}`);
const line = (label: string, value: string) => console.log(`   ${label.padEnd(34)} ${value}`);

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
/** One reading per minute for the 15 minutes ending at `end`. */
const window15 = (end: string, value: number): Sample[] =>
  Array.from({ length: 15 }, (_, i) => ({ measuredAt: new Date(Date.parse(end) - (14 - i) * 60_000).toISOString(), value, quality: 'GOOD' as const }));

let n = 0;
const limit = (parameterKey: string, unit: string, values: LimitSet['values']): LimitSet =>
  ({ limitSetId: `demo-ls-${++n}`, parameterKey, version: 1, status: 'APPROVED', unit, values, sourceReferenceKeys: ['DEMO.ILLUSTRATIVE'] });
const setting = (key: string, value: number, unit: string): ApprovedSetting =>
  ({ settingId: `demo-st-${++n}`, key, version: 1, status: 'APPROVED', value, unit, sourceReferenceKeys: ['DEMO.ILLUSTRATIVE'] });

// ------------------------------------------------------------------ 1. enable assurance on an FSM equipment record

section('Enable assurance on FSM equipment "AHU-001" (instantiate the template)');
const configuration = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };
const asset = instantiateTemplate(template, configuration, { componentLabels: { supply_fan: 'Supply fan SF-1' } });
line('Template', `${asset.templateKey} v${asset.templateVersion}`);
line('Configuration', JSON.stringify(asset.configuration));
line('Components', `${asset.components.length} (${asset.components.map((c) => c.key).slice(0, 6).join(', ')}, ...)`);
line('Parameters needing approved limits', String(asset.parameters.filter((p) => p.limitStatus === 'UNCONFIGURED').length));
line('Settings', `${asset.settings.length}, all ${colour('UNCONFIGURED')}`);
line('Mandatory sensor slots', asset.mandatorySlotKeys.join(', '));

// ------------------------------------------------------------------ 2. before configuration

section('Evaluate the final-filter rule before any engineering values exist');
const unconfigured: EngineeringContext = { assetId: 'AHU-001', equipmentType: 'AHU', configuration, limitSets: [], settings: [] };
const samplesHigh = (end: string) => ({ 'ahu.final_filter.dp': window15(end, 231), 'ahu.supply_fan.output_frequency': window15(end, 45) });
const before = evaluateRule(rule, unconfigured, { now: at(0), operatingMode: 'running_occupied', samples: samplesHigh(at(0)) }, SIM);
line('Outcome', colour(before.outcome));
for (const r of before.reasons) line('', dim(`because ${r}`));
console.log(dim('   The engine never falls back to a default threshold: no approved value, no decision.'));

const readinessBefore = checkProcedureReadiness(procedure, unconfigured, at(0), { allowUnapprovedProcedure: true });
line('Filter procedure issuable?', readinessBefore.issuable ? colour('yes') : colour(`no, ${readinessBefore.gaps.filter((g) => g.blocking).length} blocking gaps`));
for (const g of readinessBefore.gaps.filter((x) => x.blocking).slice(0, 5)) line('', dim(`${g.kind.padEnd(9)} ${g.key}`));

// ------------------------------------------------------------------ 3. engineer approves values

section('HVAC engineer enters and approves values (ILLUSTRATIVE demo numbers)');
const ctx: EngineeringContext = {
  ...unconfigured,
  limitSets: [
    limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }),
    limit('ahu.prefilter.dp', 'Pa', { warning_high: 120 }),
    limit('ahu.supply_fan.motor_current', 'A', { expected_min: 10, expected_max: 20 }),
  ],
  settings: [
    setting('assessment.filter_dp.min_fan_frequency', 40, 'Hz'),
    setting('verification.filter_dp.min_reduction_percent', 20, '%'),
    setting('assessment.operating_point.frequency_tolerance', 2, 'Hz'),
    setting('verification.post_telemetry_window_seconds', 86_400, 's'),
  ],
  specifications: (procedure.oemValuesRequired ?? []).map((o) => ({ key: o.key, value: 'from OEM datasheet (demo)', verified: true })),
};
for (const l of ctx.limitSets) line(l.parameterKey, JSON.stringify(l.values) + ` ${l.unit}  v${l.version}`);
for (const s of ctx.settings) line(s.key, `${s.value} ${s.unit}  v${s.version}`);
const readinessAfter = checkProcedureReadiness(procedure, ctx, at(0), { allowUnapprovedProcedure: true });
line('Filter procedure issuable?', readinessAfter.issuable ? colour('yes (in simulation: procedure itself is still DRAFT)') : colour('no'));

// ------------------------------------------------------------------ 4. live telemetry -> anomaly

section('Telemetry arrives: final filter DP 231 Pa at 45 Hz, evaluated every 5 minutes');
let state: AnomalyState = INITIAL_ANOMALY_STATE;
let raisedExplanation = '';
const tick = (minute: number, samples: Record<string, Sample[]>, note = '') => {
  const input = { now: at(minute), operatingMode: 'running_occupied', samples };
  const ev = evaluateRule(rule, ctx, input, SIM);
  const res = advanceAnomalyState(state, ev, rule, evaluateClearCondition(rule, ctx, input));
  state = res.state;
  if (res.transition === 'RAISED') raisedExplanation = ev.explanation;
  line(`t+${String(minute).padStart(2)} min`, `${colour(ev.outcome.padEnd(14))} anomaly ${colour(state.phase.padEnd(8))} ${res.transition === 'NONE' ? ''.padEnd(16) : colour(res.transition.padEnd(16))} ${dim(note)}`);
};
for (let m = 0; m <= 30; m += 5) tick(m, samplesHigh(at(m)), m === 0 ? 'persistence 30 min starts' : '');
console.log(`\n   ${bold('Explanation of record:')}\n   ${raisedExplanation}`);

section('Gateway loses connection for 15 minutes');
tick(35, {}, 'no samples');
tick(40, {}, 'no samples');
console.log(dim('   Missing data makes the rule NOT_EVALUABLE but never clears an active anomaly.'));

// ------------------------------------------------------------------ 5. maintenance: digital inspection

section('Supervisor approves the recommendation; technician performs the filter procedure');
const performedBy = 'tech-ana';
const form = renderInspectionForm(procedure, configuration);
line('Inspection form', `${form.length} sections, ${form.reduce((a, s) => a + s.steps.length, 0)} steps for this configuration`);
const responses: Record<string, StepResponse> = {};
for (const s of form.flatMap((x) => x.steps)) {
  const evidence: StepResponse['evidence'] = {};
  for (const e of s.evidence ?? []) evidence[e.kind] = e.minCount;
  const value = s.options ? (s.options.find((o) => !o.defect || o.defect === 'NONE') ?? s.options[0])!.value : undefined;
  responses[s.key] = { completed: true, value, evidence };
}
responses['exec.decision'] = { completed: true, value: 'FINAL_ONLY' };
const good: Record<string, MeasurementValue> = {
  'pre.fan_freq': { value: 45, unit: 'Hz' }, 'post.fan_freq': { value: 45.2, unit: 'Hz' },
  'pre.ff_dp': { value: 231, unit: 'Pa', uncertainty: 5 }, 'post.ff_dp': { value: 104, unit: 'Pa', uncertainty: 5 },
  'pre.pf_dp': { value: 98, unit: 'Pa', uncertainty: 5 }, 'post.pf_dp': { value: 97, unit: 'Pa', uncertainty: 5 },
  'pre.fan_current': { value: 14.6, unit: 'A' }, 'post.fan_current': { value: 13.9, unit: 'A' },
};
line('Recorded', 'final filter replaced; final DP 231 → 104 Pa; fan 45.0 → 45.2 Hz; photos + signature');

const verify = (measurements: Record<string, MeasurementValue>, window: VerificationInput['telemetryWindow'], extra: Partial<VerificationInput> = {}) =>
  evaluateVerification(procedure, { ctx, at: at(24 * 60 + 60), triggerRuleKey: rule.ruleKey, responses, measurements, findings: findingsFromResponses(procedure, configuration, responses), telemetryWindow: window, submitted: true, ...extra });
const printCriteria = (ev: ReturnType<typeof evaluateVerification>) => {
  for (const c of ev.criteria) line(`${c.criterionKey} (${c.significance === 'PRIMARY' ? 'primary' : 'secondary'})`, `${colour(c.result.padEnd(15))} ${dim(c.explanation.slice(0, 80))}`);
};

section('Submitted: verification runs immediately, the 24 h telemetry window is still open');
const ev1 = verify(good, { status: 'PENDING', samples: {} });
printCriteria(ev1);
line('Suggested verification', colour(ev1.suggestedVerificationStatus));
line('Outcome', colour(ev1.outcome));

section('Segregation of duties');
const record: RecordStatusState = { execution: 'COMPLETED', verification: 'PENDING_REVIEW', outcome: ev1.outcome, performedBy: [performedBy], engineeringReviewRequired: false, sealed: false };
const selfCheck = checkVerificationTransition(record, 'VERIFIED', { userId: performedBy, roles: ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR'] });
line('Technician verifies own work', colour(selfCheck.allowed ? 'allowed' : `denied: ${selfCheck.reason}`));
const supCheck = checkVerificationTransition(record, 'VERIFIED', { userId: 'sup-ben', roles: ['MAINTENANCE_SUPERVISOR'] });
line('Supervisor verifies', colour(supCheck.allowed ? 'PASS: allowed' : `denied: ${(supCheck as { reason: string }).reason}`));

section('Telemetry window completes (final DP held around 106 Pa for 24 h)');
const windowSamples: Sample[] = Array.from({ length: 48 }, (_, i) => ({ measuredAt: at(60 + i * 30), value: 106, quality: 'GOOD' as const }));
const ev2 = verify(good, { status: 'COMPLETE', minSamples: 10, samples: { 'ahu.final_filter.dp': windowSamples } });
line('Outcome', colour(ev2.outcome));
line('', dim(ev2.outcomeExplanation));
const final = { execution: 'COMPLETED' as const, verification: 'VERIFIED' as const, outcome: ev2.outcome, engineeringReviewRequired: ev2.engineeringReviewRequired };
line('Derived assurance status', colour(deriveAssuranceStatus(final)));
tick(24 * 60 + 60, { 'ahu.final_filter.dp': window15(at(24 * 60 + 60), 106), 'ahu.supply_fan.output_frequency': window15(at(24 * 60 + 60), 45) }, 'live data back to normal');

// ------------------------------------------------------------------ 6. seal

section('Seal the assurance record');
const snapshot = {
  schema: 'hvactor.assurance.record/v1', illustrative: true, recordId: 'demo-mar-1', recordNumber: 'MAR-2026-00042', companyId: 'demo-company',
  equipment: { assetId: 'AHU-001', assetTag: 'AHU-001', equipmentType: 'AHU', fsmEquipmentId: 'demo-crm-equipment-1' },
  requirement: { requirementKey: 'AHU.REQ.FILTER_INSPECT_REPLACE', version: '0.1.0', versionId: 'demo-reqv', title: 'AHU filter inspection and replacement' },
  trigger: { kind: 'RULE', rule: { ruleKey: rule.ruleKey, version: rule.version, versionId: 'demo-rv' } },
  workOrder: { fsm: 'HVACTOR', jobId: 'demo-job-1' },
  procedure: { procedureKey: procedure.procedureKey, version: procedure.version, versionId: 'demo-pv' },
  execution: { status: 'COMPLETED' },
  measurements: Object.entries(good).map(([k, v]) => ({ measurementKey: k, phase: k.startsWith('pre.') ? 'PRE' : 'POST', value: v.value, unit: v.unit, method: 'MANUAL_INSTRUMENT', measuredAt: at(k.startsWith('pre.') ? 50 : 55) })),
  evidence: [],
  verification: { criteria: ev2.criteria.map((c) => ({ criterionKey: c.criterionKey, significance: c.significance, result: c.result, explanation: c.explanation })) },
  outcome: { status: ev2.outcome, explanation: ev2.outcomeExplanation, caveats: ev2.caveats },
  statuses: { execution: final.execution, verification: final.verification, outcome: final.outcome, assurance: deriveAssuranceStatus(final) },
  approvals: { supervisor: { userId: 'sup-ben', name: 'Demo Supervisor', decision: 'APPROVED', at: at(300) } },
  sealedAt: at(24 * 60 + 61),
};
const sealed = sealAssuranceRecord(snapshot);
line('Record', `${snapshot.recordNumber}  ${colour(snapshot.statuses.assurance)}`);
line('SHA-256 (canonical JSON)', sealed.sha256);

// ------------------------------------------------------------------ 7. the same job, but it did not work

section('Counter-example: same visit, but the wrong filters were fitted (post DP 215 Pa)');
const ev3 = verify({ ...good, 'post.ff_dp': { value: 215, unit: 'Pa', uncertainty: 5 } }, { status: 'COMPLETE', minSamples: 10, samples: { 'ahu.final_filter.dp': windowSamples.map((s) => ({ ...s, value: 214 })) } });
printCriteria(ev3);
const bad = { execution: 'COMPLETED' as const, verification: 'VERIFIED' as const, outcome: ev3.outcome, engineeringReviewRequired: ev3.engineeringReviewRequired };
line('Execution / verification', `${colour('COMPLETED')} / ${colour('VERIFIED')}  (the work was done and evidenced)`);
line('Outcome', colour(ev3.outcome));
line('Derived assurance status', colour(deriveAssuranceStatus(bad)));
line('After engineer reviews it', colour(deriveAssuranceStatus({ ...bad, engineeringReviewedBy: 'eng-chris' })) + dim('  (a corrective cycle is raised; the anomaly stays open)'));
console.log(dim('\n   Completed work is not assumed to be successful work: that is the point of assurance.\n'));
