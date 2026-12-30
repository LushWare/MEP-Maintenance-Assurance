import type {
  AnomalyCategory,
  BaselineStatistic,
  Condition,
  DetectionMethod,
  EngineeringRule,
  InstrumentationCategory,
  LimitLevel,
  Operand,
  Severity,
} from '@tscrm/assurance-contracts';
import { configurationMatches, resolveBaseline, resolveLimit, resolveSetting, type EngineeringContext } from './engineering-context';
import { isStale } from './telemetry';

/**
 * Phase 4, Milestone 1: detection infrastructure that sits around the rule engine.
 *   - classifyRule: category, detection method and parameters of the anomalies a rule raises;
 *   - detectionReadiness: what a rule still needs on one asset (approved limits and settings,
 *     sensors) before it can decide anything, so missing configuration is visible up front;
 *   - assessSensorHealth / instrumentationFindings: sensor, communication and data-quality
 *     conditions, kept apart from equipment conditions.
 * Everything here is pure and deterministic. No engineering threshold is introduced: sensor
 * health uses only the data point's own configuration (physical sensor range, stale-after time).
 */

// ---------------------------------------------------------------- rule structure

interface LimitRef { parameterKey: string | null; level: LimitLevel }
interface BaselineRef { parameterKey: string | null; statistic: BaselineStatistic }

export interface ConditionReferences {
  limits: LimitRef[];
  settings: string[];
  inputs: string[];
  /** Inputs whose change over time is judged (trend, change). */
  trendInputs: string[];
  /** Parameters judged against limits. */
  limitSubjects: string[];
  /** Approved baseline statistics the condition needs (baseline operands and deviation). */
  baselines: BaselineRef[];
  /** Inputs judged by deviation from their baseline (SIGMA marks a statistical deviation). */
  deviationInputs: { alias: string; measure: 'SIGMA' | 'PERCENT' | 'ABSOLUTE' }[];
}

/** The limits, settings, baselines, inputs and trends a condition refers to. */
export function conditionReferences(rule: EngineeringRule, c: Condition): ConditionReferences {
  const out: ConditionReferences = { limits: [], settings: [], inputs: [], trendInputs: [], limitSubjects: [], baselines: [], deviationInputs: [] };
  const inputs = new Map(rule.inputs.map((i) => [i.alias, i]));
  const pkOf = (alias?: string) => (alias ? inputs.get(alias)?.parameterKey ?? null : null);
  const operand = (op: Operand, sibling?: string) => {
    if ('input' in op) out.inputs.push(op.input);
    else if ('setting' in op) out.settings.push(op.setting);
    else if ('limit' in op) {
      const pk = op.limit.parameterKey ?? pkOf(sibling);
      out.limits.push({ parameterKey: pk, level: op.limit.level });
      if (pk) out.limitSubjects.push(pk);
    } else if ('baseline' in op) {
      const pk = op.baseline.parameterKey ?? pkOf(sibling);
      out.baselines.push({ parameterKey: pk, statistic: op.baseline.statistic });
      if (pk) out.limitSubjects.push(pk);
    }
  };
  const visit = (x: Condition): void => {
    if ('all' in x) x.all.forEach(visit);
    else if ('any' in x) x.any.forEach(visit);
    else if ('not' in x) visit(x.not);
    else if ('compare' in x) {
      const l = 'input' in x.compare.left ? x.compare.left.input : undefined;
      const r = 'input' in x.compare.right ? x.compare.right.input : undefined;
      operand(x.compare.left, r);
      operand(x.compare.right, l);
    } else if ('outsideRange' in x) {
      out.inputs.push(x.outsideRange.input);
      operand(x.outsideRange.low, x.outsideRange.input);
      operand(x.outsideRange.high, x.outsideRange.input);
    } else if ('trend' in x) {
      out.inputs.push(x.trend.input);
      out.trendInputs.push(x.trend.input);
      operand(x.trend.right, x.trend.input);
    } else if ('change' in x) {
      out.inputs.push(x.change.input);
      out.trendInputs.push(x.change.input);
      operand(x.change.right, x.change.input);
    } else if ('deviation' in x) {
      const pk = pkOf(x.deviation.input);
      out.inputs.push(x.deviation.input);
      out.deviationInputs.push({ alias: x.deviation.input, measure: x.deviation.measure });
      out.baselines.push({ parameterKey: pk, statistic: 'mean' });
      if (x.deviation.measure === 'SIGMA') out.baselines.push({ parameterKey: pk, statistic: 'stdDev' });
      operand(x.deviation.right, x.deviation.input);
    } else if ('elapsedSince' in x) operand(x.elapsedSince.right);
    else if ('runtimeSince' in x) operand(x.runtimeSince.right);
    else if ('cyclesSince' in x) operand(x.cyclesSince.right);
    else if ('eventSince' in x) { if (x.eventSince.right) operand(x.eventSince.right); }
    else if ('state' in x) out.inputs.push(x.state.input);
  };
  visit(c);
  return out;
}

// ---------------------------------------------------------------- classification

const QUANTITY_CATEGORY: Record<string, AnomalyCategory | null> = {
  temperature: 'TEMPERATURE',
  relative_humidity: 'HUMIDITY',
  differential_pressure: 'DIFFERENTIAL_PRESSURE',
  pressure: 'PRESSURE',
  electric_current: 'ELECTRICAL',
  voltage: 'ELECTRICAL',
  power: 'ELECTRICAL',
  energy: 'ELECTRICAL',
  vibration_velocity_rms: 'VIBRATION',
  vibration_acceleration_rms: 'VIBRATION',
  volume_flow: 'FLOW',
  air_velocity: 'FLOW',
  rotational_speed: 'OPERATING_BEHAVIOUR',
  frequency: 'OPERATING_BEHAVIOUR',
  position_percent: 'OPERATING_BEHAVIOUR',
  state: 'OPERATING_BEHAVIOUR',
  runtime: 'OPERATING_BEHAVIOUR',
  count: 'OPERATING_BEHAVIOUR',
  dimensionless: null,
};

export const categoryOfQuantity = (quantity: string | undefined | null): AnomalyCategory | null => (quantity ? QUANTITY_CATEGORY[quantity] ?? null : null);

export interface RuleClassification {
  category: AnomalyCategory;
  detectionMethod: DetectionMethod;
  /** Every parameter the rule reads. */
  parameterKeys: string[];
  /** The parameters judged against limits or trends: what the anomaly is about. */
  subjectParameterKeys: string[];
  /** How the classification was reached (explicit on the rule, or derived). */
  basis: string;
}

/**
 * Category, detection method and parameters of the anomalies a rule raises. An explicit
 * `classification` on the rule wins. Otherwise: time, runtime and cycle rules are MAINTENANCE_DUE;
 * event rules EQUIPMENT_EVENT; any other rule takes the category of the quantity of the parameters
 * it judges against limits or trends, when they agree. Disagreeing or unknown quantities give
 * UNKNOWN_CONDITION, so an engineer sets the category on the rule instead of the code guessing.
 */
export function classifyRule(rule: EngineeringRule, quantities: Record<string, string | undefined>): RuleClassification {
  const refs = conditionReferences(rule, rule.condition);
  const inputs = new Map(rule.inputs.map((i) => [i.alias, i.parameterKey]));
  const parameterKeys = [...new Set(rule.inputs.map((i) => i.parameterKey))].sort();
  const subjects = [...new Set([
    ...refs.limitSubjects,
    ...[...refs.trendInputs, ...refs.deviationInputs.map((d) => d.alias)].map((a) => inputs.get(a)).filter((k): k is string => !!k),
  ])].sort();
  const distinctSubjects = new Set(subjects);

  let method: DetectionMethod;
  let methodBasis: string;
  if (rule.classification?.detectionMethod) { method = rule.classification.detectionMethod; methodBasis = 'method set on the rule'; }
  else {
    methodBasis = `method from rule type ${rule.ruleType}`;
    switch (rule.ruleType) {
      case 'THRESHOLD': case 'OPERATING_RANGE': method = refs.baselines.length ? 'BASELINE' : 'THRESHOLD'; break;
      case 'TREND': method = 'TREND'; break;
      case 'MULTI_PARAMETER': method = 'MULTI_PARAMETER'; break;
      case 'TIME_BASED': case 'RUNTIME_BASED': case 'CYCLE_BASED': method = 'MAINTENANCE_SCHEDULE'; break;
      case 'EVENT_BASED': method = 'EVENT'; break;
      default:
        method = refs.deviationInputs.some((d) => d.measure === 'SIGMA')
          ? 'STATISTICAL'
          : refs.baselines.length
            ? 'BASELINE'
            : refs.trendInputs.length ? 'TREND' : distinctSubjects.size > 1 ? 'MULTI_PARAMETER' : refs.limits.length ? 'THRESHOLD' : 'CONDITION';
        methodBasis = `method from the ${rule.ruleType} condition structure`;
    }
  }

  let category: AnomalyCategory;
  let categoryBasis: string;
  if (rule.classification?.category) { category = rule.classification.category; categoryBasis = 'category set on the rule'; }
  else if (method === 'MAINTENANCE_SCHEDULE') { category = 'MAINTENANCE_DUE'; categoryBasis = 'maintenance schedule rule'; }
  else if (method === 'EVENT') { category = 'EQUIPMENT_EVENT'; categoryBasis = 'event rule'; }
  else if (subjects.length) {
    const cats = new Set(subjects.map((k) => categoryOfQuantity(quantities[k])));
    const only = [...cats][0];
    if (cats.size === 1 && only) { category = only; categoryBasis = `quantity of ${subjects.join(', ')}`; }
    else { category = 'UNKNOWN_CONDITION'; categoryBasis = `parameters ${subjects.join(', ')} do not share a known quantity; set classification.category on the rule`; }
  } else if (refs.inputs.length && refs.inputs.every((a) => categoryOfQuantity(quantities[inputs.get(a) ?? '']) === 'OPERATING_BEHAVIOUR')) {
    category = 'OPERATING_BEHAVIOUR'; categoryBasis = 'state and operating inputs only';
  } else { category = 'UNKNOWN_CONDITION'; categoryBasis = 'no parameter is judged against a limit, baseline or trend; set classification.category on the rule'; }

  return { category, detectionMethod: method, parameterKeys, subjectParameterKeys: subjects, basis: `${categoryBasis}; ${methodBasis}` };
}

// ---------------------------------------------------------------- detection readiness

export type DetectionGapKind = 'RULE_NOT_APPROVED' | 'PARAMETER_MISSING' | 'NO_SENSOR' | 'LIMIT' | 'SETTING' | 'BASELINE';

export interface DetectionGap {
  kind: DetectionGapKind;
  key: string;
  detail: string;
  /** false = only escalation or the clear condition depend on it; the rule can still raise anomalies. */
  blocking: boolean;
}

export type DetectionReadinessStatus = 'READY' | 'NOT_APPLICABLE' | 'NOT_APPROVED' | 'REQUIRES_ENGINEERING_CONFIGURATION' | 'REQUIRES_INSTRUMENTATION';

export interface AssetParameterInfo {
  parameterKey: string;
  quantity?: string;
  /** Has a current sensor mapping. */
  mapped: boolean;
  /** Template derivation: operands must be available instead of a sensor. */
  derivedFrom?: string[] | null;
}

export interface DetectionReadiness {
  status: DetectionReadinessStatus;
  gaps: DetectionGap[];
  summary: string;
}

/**
 * What one rule still needs on one asset. Static: reads the rule and the approved configuration,
 * not telemetry. A limit or setting the condition uses but that has no approved value is reported
 * as "requires engineering configuration", never filled in. Limits scoped to operating modes are
 * checked for every mode the rule applies in.
 */
export function detectionReadiness(
  rule: EngineeringRule,
  ctx: EngineeringContext,
  parameters: AssetParameterInfo[],
  opts: { now: string; approved: boolean },
): DetectionReadiness {
  const a = rule.applicability;
  if (!a.equipmentTypes.includes(ctx.equipmentType)) return { status: 'NOT_APPLICABLE', gaps: [], summary: `equipment type ${ctx.equipmentType} not in ${a.equipmentTypes.join(',')}` };
  for (const c of a.configuration ?? []) {
    if (!configurationMatches(ctx.configuration, c)) return { status: 'NOT_APPLICABLE', gaps: [], summary: `configuration ${c.option}=${ctx.configuration[c.option] ?? '(unset)'} not in ${c.in.join(',')}` };
  }
  const gaps: DetectionGap[] = [];
  if (!opts.approved) gaps.push({ kind: 'RULE_NOT_APPROVED', key: rule.ruleKey, detail: `no tenant-approved version: v${rule.version} runs in simulation only`, blocking: true });

  const byKey = new Map(parameters.map((p) => [p.parameterKey, p]));
  const sensorGap = (pk: string, blocking: boolean, seen = new Set<string>()): void => {
    if (seen.has(pk)) return;
    seen.add(pk);
    const p = byKey.get(pk);
    if (!p) { gaps.push({ kind: 'PARAMETER_MISSING', key: pk, detail: 'parameter not instantiated on this asset (template or configuration)', blocking }); return; }
    if (p.derivedFrom?.length) { for (const o of p.derivedFrom) sensorGap(o, blocking, seen); return; }
    if (!p.mapped) gaps.push({ kind: 'NO_SENSOR', key: pk, detail: 'no sensor or data point is mapped to this parameter', blocking });
  };

  const modes = a.operatingModes?.length ? a.operatingModes : [undefined];
  const checkLimit = (l: LimitRef, blocking: boolean, where: string) => {
    if (!l.parameterKey) { gaps.push({ kind: 'LIMIT', key: `?.${l.level}`, detail: `${where}: limit ${l.level} names no parameter`, blocking }); return; }
    const missing: string[] = [];
    let detail = '';
    for (const m of modes) {
      const r = resolveLimit(ctx, l.parameterKey, l.level, opts.now, m ?? null);
      if (!r.ok) { missing.push(m ?? 'any mode'); detail = `${r.reason}: ${r.detail}`; }
    }
    if (missing.length) {
      gaps.push({ kind: 'LIMIT', key: `${l.parameterKey}.${l.level}`, detail: `${where}: no approved ${l.level} for ${l.parameterKey}${modes[0] ? ` (modes ${missing.join(', ')})` : ''} - ${detail}. Requires engineering configuration.`, blocking: blocking && missing.length === modes.length });
    }
  };
  const checkBaseline = (b: BaselineRef, blocking: boolean, where: string) => {
    if (!b.parameterKey) { gaps.push({ kind: 'BASELINE', key: `?.${b.statistic}`, detail: `${where}: baseline ${b.statistic} names no parameter`, blocking }); return; }
    const missing: string[] = [];
    let detail = '';
    for (const m of modes) {
      const r = resolveBaseline(ctx, b.parameterKey, b.statistic, m ?? null);
      if (!r.ok) { missing.push(m ?? 'any mode'); detail = `${r.reason}: ${r.detail}`; }
    }
    if (missing.length) {
      gaps.push({ kind: 'BASELINE', key: `${b.parameterKey}.${b.statistic}`, detail: `${where}: no approved baseline ${b.statistic} for ${b.parameterKey}${modes[0] ? ` (modes ${missing.join(', ')})` : ''} - ${detail}. Calculate a baseline from a representative period and have it approved.`, blocking: blocking && missing.length === modes.length });
    }
  };
  const checkSetting = (key: string, blocking: boolean, where: string) => {
    const r = resolveSetting(ctx, key);
    if (!r.ok) gaps.push({ kind: 'SETTING', key, detail: `${where}: ${r.reason} - ${r.detail}. Requires engineering configuration.`, blocking });
  };

  const inputs = new Map(rule.inputs.map((i) => [i.alias, i.parameterKey]));
  const scan = (c: Condition, blocking: boolean, where: string) => {
    const refs = conditionReferences(rule, c);
    for (const alias of new Set(refs.inputs)) { const pk = inputs.get(alias); if (pk) sensorGap(pk, blocking); }
    const seenL = new Set<string>();
    for (const l of refs.limits) { const k = `${l.parameterKey}.${l.level}`; if (!seenL.has(k)) { seenL.add(k); checkLimit(l, blocking, where); } }
    for (const s of new Set(refs.settings)) checkSetting(s, blocking, where);
    const seenB = new Set<string>();
    for (const b of refs.baselines) { const k = `${b.parameterKey}.${b.statistic}`; if (!seenB.has(k)) { seenB.add(k); checkBaseline(b, blocking, where); } }
  };
  scan(rule.condition, true, 'condition');
  (rule.escalation ?? []).forEach((e, i) => scan(e.condition, false, e.label ?? `escalation[${i}] ${e.severity}`));
  if (rule.clearCondition) scan(rule.clearCondition, false, 'clear condition');

  // De-duplicate (the same gap found from condition and escalation keeps the blocking flag).
  const merged = new Map<string, DetectionGap>();
  for (const g of gaps) {
    const k = `${g.kind}|${g.key}`;
    const prev = merged.get(k);
    if (!prev) merged.set(k, g);
    else if (g.blocking && !prev.blocking) merged.set(k, g);
  }
  const list = [...merged.values()];
  const blocking = list.filter((g) => g.blocking);
  const status: DetectionReadinessStatus = blocking.some((g) => g.kind === 'RULE_NOT_APPROVED')
    ? 'NOT_APPROVED'
    : blocking.some((g) => g.kind === 'LIMIT' || g.kind === 'SETTING' || g.kind === 'BASELINE')
      ? 'REQUIRES_ENGINEERING_CONFIGURATION'
      : blocking.length
        ? 'REQUIRES_INSTRUMENTATION'
        : 'READY';
  const summary = status === 'READY'
    ? list.length ? `ready; ${list.length} non-blocking gap(s) (escalation or clear condition)` : 'ready: every limit, setting, baseline and sensor the rule uses is in place'
    : `${blocking.length} blocking gap(s)`;
  return { status, gaps: list, summary };
}

// ---------------------------------------------------------------- sensor and communication health

/** Quality flags that mean the sensor itself (or its signal chain) is producing unusable values. */
export const SENSOR_FAULT_FLAGS = ['OUT_OF_SENSOR_RANGE', 'SOURCE_BAD', 'NON_NUMERIC', 'NULL_VALUE', 'UNIT_MISMATCH'] as const;

export interface SensorPointInput {
  parameterKey: string;
  dataPointId: string;
  externalRef: string;
  dataPointStatus: 'ACTIVE' | 'DISABLED' | 'RETIRED' | string;
  /** The data point's configured stale-after time (provisioning configuration, not an engineering limit). */
  staleAfterSeconds: number;
  /** Newest reading of any quality, if any. */
  lastMeasuredAt: string | null;
  /** Readings measured in the last staleAfterSeconds, by HVACtor quality. */
  window: { good: number; uncertain: number; bad: number; flags: Record<string, number> };
  gateway: { id: string; serialNumber: string; status: string; lastSeenAt: string | null } | null;
  calibrationDueAt: string | null;
  /** Phase 6: commissioning status of the point (information only: it never changes a finding, ADR-094). */
  commissioning?: { status: string; reason: string; recordId: string | null } | null;
}

export type SensorHealthStatus = 'OK' | 'INACTIVE' | 'NO_DATA' | 'STALE' | 'COMMUNICATION_LOST' | 'SENSOR_FAULT' | 'DATA_QUALITY' | 'CALIBRATION_OVERDUE';

export interface SensorHealthFinding {
  parameterKey: string;
  dataPointId: string;
  externalRef: string;
  status: SensorHealthStatus;
  category: InstrumentationCategory | null;
  explanation: string;
  gatewayId: string | null;
}

const gatewaySilent = (g: SensorPointInput['gateway'], now: string, afterSeconds: number): boolean =>
  !!g && (g.status === 'OFFLINE' || isStale(g.lastSeenAt, now, afterSeconds));

/**
 * Health of one mapped data point. In order:
 *   INACTIVE           the data point is disabled or retired (no finding is raised);
 *   COMMUNICATION_LOST no fresh reading and the gateway is offline or silent too;
 *   NO_DATA            mapped but nothing ever arrived;
 *   STALE              the gateway reports, but this point has sent nothing within its stale-after time;
 *   SENSOR_FAULT       readings arrive, but none of them is usable and they carry sensor flags
 *                      (outside the sensor's physical range, source bad, null, wrong type or unit);
 *   DATA_QUALITY       readings arrive, none is usable, for other reasons (future timestamp, unmapped);
 *   CALIBRATION_OVERDUE usable readings, but the sensor's calibration is overdue (readings UNCERTAIN);
 *   OK.
 * A mix of good and bad readings is reported in the window counts but raises nothing: what share
 * of bad readings matters is a decision for the engineer, not a default here.
 */
export function assessSensorHealth(p: SensorPointInput, now: string): SensorHealthFinding {
  const base = { parameterKey: p.parameterKey, dataPointId: p.dataPointId, externalRef: p.externalRef, gatewayId: p.gateway?.id ?? null };
  const after = p.staleAfterSeconds;
  if (p.dataPointStatus !== 'ACTIVE') return { ...base, status: 'INACTIVE', category: null, explanation: `data point ${p.externalRef} is ${p.dataPointStatus}` };
  const stale = isStale(p.lastMeasuredAt, now, after);
  if (stale && gatewaySilent(p.gateway, now, after)) {
    const g = p.gateway!;
    return { ...base, status: 'COMMUNICATION_LOST', category: 'COMMUNICATION_FAULT', explanation: `No reading from ${p.externalRef} for more than ${after}s and gateway ${g.serialNumber} is ${g.status === 'OFFLINE' ? 'OFFLINE' : `silent since ${g.lastSeenAt ?? 'never'}`}` };
  }
  if (!p.lastMeasuredAt) return { ...base, status: 'NO_DATA', category: 'COMMUNICATION_FAULT', explanation: `${p.externalRef} is mapped to ${p.parameterKey} but has never reported a reading` };
  if (stale) return { ...base, status: 'STALE', category: 'COMMUNICATION_FAULT', explanation: `${p.externalRef} last reported at ${p.lastMeasuredAt}, more than its stale-after time of ${after}s ago, while its gateway is reporting` };
  const usable = p.window.good + p.window.uncertain;
  if (p.window.bad > 0 && usable === 0) {
    const flags = Object.entries(p.window.flags).filter(([, n]) => n > 0).map(([f]) => f).sort();
    const sensorFlags = flags.filter((f) => (SENSOR_FAULT_FLAGS as readonly string[]).includes(f));
    if (sensorFlags.length) {
      return { ...base, status: 'SENSOR_FAULT', category: 'SENSOR_FAULT', explanation: `All ${p.window.bad} reading(s) from ${p.externalRef} in the last ${after}s are unusable (${sensorFlags.join(', ')})` };
    }
    return { ...base, status: 'DATA_QUALITY', category: 'DATA_QUALITY', explanation: `All ${p.window.bad} reading(s) from ${p.externalRef} in the last ${after}s are unusable (${flags.join(', ') || 'BAD quality'})` };
  }
  if (p.calibrationDueAt && Date.parse(p.calibrationDueAt) < Date.parse(now)) {
    return { ...base, status: 'CALIBRATION_OVERDUE', category: 'DATA_QUALITY', explanation: `Calibration of ${p.externalRef} was due ${p.calibrationDueAt}; its readings are UNCERTAIN and only rules that accept UNCERTAIN data use them` };
  }
  return { ...base, status: 'OK', category: null, explanation: `${p.externalRef} reporting (${p.window.good} good, ${p.window.uncertain} uncertain, ${p.window.bad} bad in the last ${after}s)` };
}

/** One instrumentation anomaly candidate: what the monitoring service raises, de-duplicates and clears. */
export interface InstrumentationFinding {
  /** Stable identity of the condition within the asset (part of the dedupe key). */
  subjectKey: string;
  status: Exclude<SensorHealthStatus, 'OK' | 'INACTIVE'>;
  category: InstrumentationCategory;
  severity: Severity;
  parameterKeys: string[];
  dataPointIds: string[];
  explanation: string;
  recommendedAction: string;
}

const ACTION: Record<InstrumentationFinding['status'], string> = {
  COMMUNICATION_LOST: 'Check the gateway: power, network or cellular link, and its connection to the platform. Equipment rules that use these parameters cannot be evaluated until data returns.',
  NO_DATA: 'Check the data point configuration and the field connection from the gateway to the sensor or BMS point.',
  STALE: 'Check the field connection between the gateway and this sensor or BMS point (wiring, bus address, device power).',
  SENSOR_FAULT: 'Inspect the sensor and its signal chain (wiring, transmitter, range configuration). Do not act on equipment readings from this sensor until it is restored.',
  DATA_QUALITY: 'Check the gateway clock and the data point mapping.',
  CALIBRATION_OVERDUE: 'Schedule calibration of the sensor.',
};

/**
 * Turns per-point findings into instrumentation anomaly candidates. Points silenced by one
 * offline gateway become one COMMUNICATION_FAULT per gateway, not one per sensor. Severity is a
 * product policy, not an engineering limit: WARNING for lost or unusable data, INFO for overdue
 * calibration.
 */
export function instrumentationFindings(findings: SensorHealthFinding[]): InstrumentationFinding[] {
  const out: InstrumentationFinding[] = [];
  const lost = new Map<string, SensorHealthFinding[]>();
  for (const f of findings) {
    if (f.status === 'OK' || f.status === 'INACTIVE' || !f.category) continue;
    if (f.status === 'COMMUNICATION_LOST' && f.gatewayId) { lost.set(f.gatewayId, [...(lost.get(f.gatewayId) ?? []), f]); continue; }
    out.push({
      subjectKey: `point:${f.dataPointId}:${f.status}`,
      status: f.status,
      category: f.category,
      severity: f.status === 'CALIBRATION_OVERDUE' ? 'INFO' : 'WARNING',
      parameterKeys: [f.parameterKey],
      dataPointIds: [f.dataPointId],
      explanation: f.explanation,
      recommendedAction: ACTION[f.status],
    });
  }
  for (const [gatewayId, fs] of lost) {
    const keys = [...new Set(fs.map((f) => f.parameterKey))].sort();
    out.push({
      subjectKey: `gateway:${gatewayId}:COMMUNICATION_LOST`,
      status: 'COMMUNICATION_LOST',
      category: 'COMMUNICATION_FAULT',
      severity: 'WARNING',
      parameterKeys: keys,
      dataPointIds: fs.map((f) => f.dataPointId).sort(),
      explanation: `${fs[0]!.explanation}. Affected parameters: ${keys.join(', ')}`,
      recommendedAction: ACTION.COMMUNICATION_LOST,
    });
  }
  return out.sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
}
