import type { AssetEventType, BaselineStatistic, Comparator, Condition, EngineeringRule, LimitLevel, Operand, OperatingState, RuleInput, Severity } from '@tscrm/assurance-contracts';
import { configurationMatches, EngineeringContext, resolveBaseline, resolveLimit, resolveSetting } from './engineering-context';
import { aggregate, linearFit, Sample, slopePerHour } from './telemetry';

/**
 * Deterministic rule evaluation with three-valued (Kleene) logic:
 *   TRUE / FALSE / UNKNOWN.  UNKNOWN arises from missing, stale or bad data and from
 *   unconfigured or unapproved limits/settings. A rule whose condition is UNKNOWN is
 *   NOT_EVALUABLE: it neither raises nor clears an anomaly, and the reasons are reported.
 *
 * The function is pure: the service layer prefetches the samples and maintenance
 * history the rule needs (see requiredData) and passes them in.
 */

export type Truth = 'TRUE' | 'FALSE' | 'UNKNOWN';
export type RuleOutcome = 'TRIGGERED' | 'NOT_TRIGGERED' | 'NOT_EVALUABLE' | 'NOT_APPLICABLE';

export interface MaintenanceHistoryEntry {
  /** Last time this requirement was completed with an ASSURED (or PARTIALLY_ASSURED) record. */
  lastAssuredAt?: string | null;
  /** Running hours accumulated since lastAssuredAt (or since commissioning). */
  runtimeHoursSince?: number | null;
  /**
   * false = telemetry does not cover the whole period, so runtimeHoursSince is a lower bound.
   * Absent = complete (a value supplied without coverage information is taken as exact).
   */
  runtimeComplete?: boolean;
}

/** Starts counted from telemetry since a requirement's reference time (a lower bound when incomplete). */
export interface UsageCount {
  count: number;
  complete: boolean;
  /** Why the count is incomplete, e.g. a gap in telemetry. */
  note?: string;
}

/** A recorded asset event (asset_events), voided records excluded. */
export interface AssetEventInput {
  id: string;
  eventType: AssetEventType;
  occurredAt: string;
  componentType?: string | null;
}

export interface RuleEvaluationInput {
  now: string;
  operatingMode: string;
  /**
   * Operating state next to the mode (Phase 4). UNKNOWN makes a rule restricted to operating
   * modes NOT_EVALUABLE instead of NOT_APPLICABLE: missing run status is not a stopped unit.
   */
  operatingState?: OperatingState;
  /** Samples per parameter key covering at least the rule's windows. */
  samples: Record<string, Sample[]>;
  maintenanceHistory?: Record<string, MaintenanceHistoryEntry>;
  /** Used as the time-based reference when a requirement has never been assured. */
  commissionedAt?: string | null;
  /** Starts per `${requirementKey}|${parameterKey}` since the requirement's reference time. */
  cycles?: Record<string, UsageCount>;
  /** The asset's run-status parameter, the default for cycle counting. */
  runStatusKey?: string | null;
  /** Recorded asset events; undefined = not available (event-based conditions are then UNKNOWN). */
  events?: AssetEventInput[];
}

export interface EvaluationOptions {
  /** Allow DRAFT/IN_REVIEW rules (simulation and engineering test benches only). Results are flagged. */
  allowUnapprovedRule?: boolean;
}

export interface RuleEvaluation {
  ruleKey: string;
  ruleVersion: string;
  outcome: RuleOutcome;
  simulation: boolean;
  evaluatedAt: string;
  reasons: string[];
  observed: Record<string, { value: number | boolean | string; parameterKey: string; sampleCount: number; newestAt: string }>;
  limitsUsed: Record<string, { value: number; unit: string; limitSetId: string; version: number }>;
  settingsUsed: Record<string, { value: number; unit: string; settingId: string; version: number }>;
  /** Approved baseline statistics used, keyed `${parameterKey}.${statistic}` (Phase 4). */
  baselinesUsed: Record<string, { value: number; unit: string | null; baselineId: string; version: number; sampleCount: number }>;
  /** UNCERTAIN samples among those the decision used (inputs that accept UNCERTAIN quality). */
  uncertainSamplesUsed: number;
  /** Asset events an event-based condition counted. */
  eventsUsed: AssetEventInput[];
  trace: string[];
  explanation: string;
}

/** The reference time of a usage or event condition: the last assured completion, else commissioning. */
export function usageReference(input: Pick<RuleEvaluationInput, 'maintenanceHistory' | 'commissionedAt'>, requirementKey: string): string | null {
  return input.maintenanceHistory?.[requirementKey]?.lastAssuredAt ?? input.commissionedAt ?? null;
}

type Val = { truth: 'VALUE'; value: number | boolean | string } | { truth: 'UNKNOWN' };

class Evaluator {
  readonly reasons: string[] = [];
  readonly trace: string[] = [];
  readonly observed: RuleEvaluation['observed'] = {};
  readonly limitsUsed: RuleEvaluation['limitsUsed'] = {};
  readonly settingsUsed: RuleEvaluation['settingsUsed'] = {};
  readonly baselinesUsed: RuleEvaluation['baselinesUsed'] = {};
  readonly eventsUsed: AssetEventInput[] = [];
  uncertainSamplesUsed = 0;
  private readonly inputs: Map<string, RuleInput>;

  constructor(private readonly rule: EngineeringRule, private readonly ctx: EngineeringContext, private readonly input: RuleEvaluationInput) {
    this.inputs = new Map(rule.inputs.map((i) => [i.alias, i]));
  }

  private inputValue(alias: string): Val {
    const def = this.inputs.get(alias);
    if (!def) { this.reasons.push(`Unknown input alias ${alias}`); return { truth: 'UNKNOWN' }; }
    if (this.observed[alias]) return { truth: 'VALUE', value: this.observed[alias]!.value };
    const res = aggregate(this.input.samples[def.parameterKey] ?? [], def, this.input.now);
    if (!res.ok) {
      this.reasons.push(`${alias} (${def.parameterKey}): ${res.reason} - ${res.detail}`);
      return { truth: 'UNKNOWN' };
    }
    this.observed[alias] = { value: res.value, parameterKey: def.parameterKey, sampleCount: res.sampleCount, newestAt: res.newestAt };
    this.uncertainSamplesUsed += res.uncertainCount;
    return { truth: 'VALUE', value: res.value };
  }

  private baselineValue(parameterKey: string | undefined, statistic: BaselineStatistic): Val {
    if (!parameterKey) { this.reasons.push(`Baseline ${statistic} has no parameter to resolve against`); return { truth: 'UNKNOWN' }; }
    const r = resolveBaseline(this.ctx, parameterKey, statistic, this.input.operatingMode);
    if (!r.ok) { this.reasons.push(`baseline ${parameterKey}.${statistic}: ${r.reason} - ${r.detail}`); return { truth: 'UNKNOWN' }; }
    this.baselinesUsed[`${parameterKey}.${statistic}`] = { value: r.value, unit: r.unit, baselineId: r.baselineId, version: r.version, sampleCount: r.sampleCount };
    return { truth: 'VALUE', value: r.value };
  }

  /** Usable numeric samples of an input within the window ending now, oldest first. */
  private windowPoints(alias: string, windowSeconds: number, minSamples: number, what: string): { def: RuleInput; pts: { measuredAt: string; value: number }[] } | null {
    const def = this.inputs.get(alias);
    if (!def) { this.reasons.push(`Unknown input alias ${alias}`); return null; }
    const since = Date.parse(this.input.now) - windowSeconds * 1000;
    const now = Date.parse(this.input.now);
    const raw = (this.input.samples[def.parameterKey] ?? [])
      .filter((s) => (s.quality === 'GOOD' || (def.acceptUncertainQuality && s.quality === 'UNCERTAIN')) && typeof s.value === 'number' && Date.parse(s.measuredAt) >= since && Date.parse(s.measuredAt) <= now);
    if (raw.length < minSamples) {
      this.reasons.push(`${alias}: INSUFFICIENT_SAMPLES - ${raw.length} usable samples for ${what}, ${minSamples} required`);
      return null;
    }
    this.uncertainSamplesUsed += raw.filter((s) => s.quality === 'UNCERTAIN').length;
    const pts = raw.map((s) => ({ measuredAt: s.measuredAt, value: s.value as number })).sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
    return { def, pts };
  }

  private limitValue(parameterKey: string | undefined, level: LimitLevel): Val {
    if (!parameterKey) { this.reasons.push(`Limit ${level} has no parameter to resolve against`); return { truth: 'UNKNOWN' }; }
    const r = resolveLimit(this.ctx, parameterKey, level, this.input.now, this.input.operatingMode);
    if (!r.ok) { this.reasons.push(`${parameterKey}.${level}: ${r.reason} - ${r.detail}`); return { truth: 'UNKNOWN' }; }
    this.limitsUsed[`${parameterKey}.${level}`] = { value: r.value, unit: r.unit, limitSetId: r.limitSetId, version: r.version };
    return { truth: 'VALUE', value: r.value };
  }

  private settingValue(key: string): Val {
    const r = resolveSetting(this.ctx, key);
    if (!r.ok) { this.reasons.push(`setting ${key}: ${r.reason} - ${r.detail}`); return { truth: 'UNKNOWN' }; }
    this.settingsUsed[key] = { value: r.value, unit: r.unit, settingId: r.settingId, version: r.version };
    return { truth: 'VALUE', value: r.value };
  }

  /** siblingAlias: the input on the other side of a comparison, used when a limit omits parameterKey. */
  private operand(op: Operand, siblingAlias?: string): Val {
    if ('input' in op) return this.inputValue(op.input);
    if ('setting' in op) return this.settingValue(op.setting);
    if ('constant' in op) return { truth: 'VALUE', value: op.constant.value };
    if ('baseline' in op) {
      const bk = op.baseline.parameterKey ?? (siblingAlias ? this.inputs.get(siblingAlias)?.parameterKey : undefined);
      return this.baselineValue(bk, op.baseline.statistic);
    }
    const pk = op.limit.parameterKey ?? (siblingAlias ? this.inputs.get(siblingAlias)?.parameterKey : undefined);
    return this.limitValue(pk, op.limit.level);
  }

  private compare(a: Val, op: Comparator, b: Val, label: string): Truth {
    if (a.truth === 'UNKNOWN' || b.truth === 'UNKNOWN') { this.trace.push(`${label}: UNKNOWN`); return 'UNKNOWN'; }
    const x = a.value;
    const y = b.value;
    let r: boolean;
    if (op === 'eq') r = x === y;
    else if (op === 'neq') r = x !== y;
    else {
      if (typeof x !== 'number' || typeof y !== 'number') { this.reasons.push(`${label}: ${op} needs numbers`); return 'UNKNOWN'; }
      r = op === 'gt' ? x > y : op === 'gte' ? x >= y : op === 'lt' ? x < y : x <= y;
    }
    this.trace.push(`${label}: ${String(x)} ${op} ${String(y)} -> ${r}`);
    return r ? 'TRUE' : 'FALSE';
  }

  /**
   * Compare a count that may be a lower bound (incomplete telemetry): the true value is >= v.
   * gt/gte that already hold stay TRUE, lt/lte that already fail stay FALSE; anything the
   * missing data could still change is UNKNOWN.
   */
  private compareLowerBound(v: number, complete: boolean, op: Comparator, b: Val, label: string, note: string): Truth {
    const r = this.compare({ truth: 'VALUE', value: v }, op, b, label);
    if (complete || r === 'UNKNOWN') return r;
    if ((op === 'gt' || op === 'gte') && r === 'TRUE') return 'TRUE';
    if ((op === 'lt' || op === 'lte') && r === 'FALSE') return 'FALSE';
    this.reasons.push(`${label}: ${note}`);
    return 'UNKNOWN';
  }

  evaluate(c: Condition): Truth {
    if ('all' in c) {
      const rs = c.all.map((x) => this.evaluate(x));
      return rs.includes('FALSE') ? 'FALSE' : rs.includes('UNKNOWN') ? 'UNKNOWN' : 'TRUE';
    }
    if ('any' in c) {
      const rs = c.any.map((x) => this.evaluate(x));
      return rs.includes('TRUE') ? 'TRUE' : rs.includes('UNKNOWN') ? 'UNKNOWN' : 'FALSE';
    }
    if ('not' in c) {
      const r = this.evaluate(c.not);
      return r === 'UNKNOWN' ? 'UNKNOWN' : r === 'TRUE' ? 'FALSE' : 'TRUE';
    }
    if ('compare' in c) {
      const l = 'input' in c.compare.left ? c.compare.left.input : undefined;
      const r = 'input' in c.compare.right ? c.compare.right.input : undefined;
      const a = this.operand(c.compare.left, r);
      const b = this.operand(c.compare.right, l);
      return this.compare(a, c.compare.op, b, `compare(${l ?? 'operand'})`);
    }
    if ('outsideRange' in c) {
      const v = this.inputValue(c.outsideRange.input);
      const lo = this.operand(c.outsideRange.low, c.outsideRange.input);
      const hi = this.operand(c.outsideRange.high, c.outsideRange.input);
      const below = this.compare(v, 'lt', lo, `${c.outsideRange.input} below low`);
      const above = this.compare(v, 'gt', hi, `${c.outsideRange.input} above high`);
      if (below === 'TRUE' || above === 'TRUE') return 'TRUE';
      if (below === 'UNKNOWN' || above === 'UNKNOWN') return 'UNKNOWN';
      return 'FALSE';
    }
    if ('trend' in c) {
      const w = this.windowPoints(c.trend.input, c.trend.windowSeconds, c.trend.minSamples, 'trend');
      if (!w) return 'UNKNOWN';
      const slope = slopePerHour(w.pts);
      if (slope === null) { this.reasons.push(`${c.trend.input}: trend undefined`); return 'UNKNOWN'; }
      this.observed[`${c.trend.input}.slopePerHour`] = { value: slope, parameterKey: w.def.parameterKey, sampleCount: w.pts.length, newestAt: w.pts[w.pts.length - 1]!.measuredAt };
      return this.compare({ truth: 'VALUE', value: slope }, c.trend.op, this.operand(c.trend.right, c.trend.input), `${c.trend.input} slope/h`);
    }
    if ('change' in c) {
      const ch = c.change;
      const w = this.windowPoints(ch.input, ch.windowSeconds, ch.minSamples, 'change');
      if (!w) return 'UNKNOWN';
      const fit = linearFit(w.pts);
      if (!fit) { this.reasons.push(`${ch.input}: change undefined (all samples at one time)`); return 'UNKNOWN'; }
      const delta = fit.fittedEnd - fit.fittedStart;
      let value: number;
      if (ch.method === 'PERCENT') {
        if (fit.fittedStart === 0) { this.reasons.push(`${ch.input}: percent change undefined (fitted start is zero)`); return 'UNKNOWN'; }
        value = (delta / Math.abs(fit.fittedStart)) * 100;
      } else value = delta;
      const label = ch.method === 'PERCENT' ? 'changePercent' : 'change';
      this.observed[`${ch.input}.${label}`] = { value, parameterKey: w.def.parameterKey, sampleCount: w.pts.length, newestAt: w.pts[w.pts.length - 1]!.measuredAt };
      return this.compare({ truth: 'VALUE', value }, ch.op, this.operand(ch.right, ch.input), `${ch.input} ${label}`);
    }
    if ('deviation' in c) {
      const d = c.deviation;
      const def = this.inputs.get(d.input);
      if (!def) { this.reasons.push(`Unknown input alias ${d.input}`); return 'UNKNOWN'; }
      const v = this.inputValue(d.input);
      const mean = this.baselineValue(def.parameterKey, 'mean');
      const sd = d.measure === 'SIGMA' ? this.baselineValue(def.parameterKey, 'stdDev') : null;
      if (v.truth === 'UNKNOWN' || mean.truth === 'UNKNOWN' || (sd && sd.truth === 'UNKNOWN')) return 'UNKNOWN';
      if (typeof v.value !== 'number' || typeof mean.value !== 'number') { this.reasons.push(`${d.input}: deviation needs a numeric input`); return 'UNKNOWN'; }
      const diff = v.value - mean.value;
      let dev: number;
      if (d.measure === 'SIGMA') {
        const s = (sd as { truth: 'VALUE'; value: number }).value;
        if (!(s > 0)) { this.reasons.push(`baseline ${def.parameterKey}: standard deviation is zero, deviation in sigma undefined`); return 'UNKNOWN'; }
        dev = diff / s;
      } else if (d.measure === 'PERCENT') {
        if (mean.value === 0) { this.reasons.push(`baseline ${def.parameterKey}: mean is zero, percent deviation undefined`); return 'UNKNOWN'; }
        dev = (diff / Math.abs(mean.value)) * 100;
      } else dev = diff;
      const directed = d.direction === 'ABOVE' ? dev : d.direction === 'BELOW' ? -dev : Math.abs(dev);
      const unit = d.measure === 'SIGMA' ? 'sigma' : d.measure === 'PERCENT' ? 'percent' : 'units';
      this.observed[`${d.input}.deviation`] = { value: directed, parameterKey: def.parameterKey, sampleCount: this.observed[d.input]?.sampleCount ?? 0, newestAt: this.observed[d.input]?.newestAt ?? this.input.now };
      return this.compare({ truth: 'VALUE', value: directed }, d.op, this.operand(d.right, d.input), `${d.input} deviation ${d.direction} (${unit})`);
    }
    if ('elapsedSince' in c) {
      const h = this.input.maintenanceHistory?.[c.elapsedSince.requirementKey];
      const ref = h?.lastAssuredAt ?? this.input.commissionedAt ?? null;
      if (!ref) { this.reasons.push(`${c.elapsedSince.requirementKey}: no assured completion and no commissioning date`); return 'UNKNOWN'; }
      const divisor = c.elapsedSince.unit === 'days' ? 86_400_000 : 3_600_000;
      const elapsed = (Date.parse(this.input.now) - Date.parse(ref)) / divisor;
      this.observed[`elapsed.${c.elapsedSince.requirementKey}`] = { value: elapsed, parameterKey: c.elapsedSince.requirementKey, sampleCount: 1, newestAt: ref };
      return this.compare({ truth: 'VALUE', value: elapsed }, c.elapsedSince.op, this.operand(c.elapsedSince.right), `elapsed ${c.elapsedSince.unit}`);
    }
    if ('runtimeSince' in c) {
      const h = this.input.maintenanceHistory?.[c.runtimeSince.requirementKey];
      const hours = h?.runtimeHoursSince;
      if (hours === null || hours === undefined || !Number.isFinite(hours)) {
        this.reasons.push(`${c.runtimeSince.requirementKey}: runtime since last assured completion unknown`);
        return 'UNKNOWN';
      }
      this.observed[`runtime.${c.runtimeSince.requirementKey}`] = { value: hours, parameterKey: c.runtimeSince.requirementKey, sampleCount: 1, newestAt: this.input.now };
      return this.compareLowerBound(hours, h?.runtimeComplete !== false, c.runtimeSince.op, this.operand(c.runtimeSince.right), 'runtime hours',
        'telemetry does not cover the whole period since the last assured completion, so the runtime is only a lower bound');
    }
    if ('cyclesSince' in c) {
      const pk = c.cyclesSince.parameterKey ?? this.input.runStatusKey ?? null;
      if (!pk) { this.reasons.push(`${c.cyclesSince.requirementKey}: no run-status parameter to count starts on`); return 'UNKNOWN'; }
      const u = this.input.cycles?.[`${c.cyclesSince.requirementKey}|${pk}`];
      if (!u) { this.reasons.push(`${c.cyclesSince.requirementKey}: starts since last assured completion unknown`); return 'UNKNOWN'; }
      this.observed[`cycles.${c.cyclesSince.requirementKey}`] = { value: u.count, parameterKey: pk, sampleCount: 1, newestAt: this.input.now };
      return this.compareLowerBound(u.count, u.complete, c.cyclesSince.op, this.operand(c.cyclesSince.right), 'starts',
        u.note ?? 'telemetry does not cover the whole period since the last assured completion, so the start count is only a lower bound');
    }
    if ('eventSince' in c) {
      const e = c.eventSince;
      if (!this.input.events) { this.reasons.push(`${e.requirementKey}: asset events not available`); return 'UNKNOWN'; }
      const ref = usageReference(this.input, e.requirementKey);
      const now = Date.parse(this.input.now);
      const matching = this.input.events.filter((x) =>
        e.eventTypes.includes(x.eventType) &&
        (!e.componentTypes?.length || (x.componentType != null && e.componentTypes.includes(x.componentType))) &&
        Date.parse(x.occurredAt) <= now &&
        (ref === null || Date.parse(x.occurredAt) > Date.parse(ref)));
      const newest = matching.map((x) => x.occurredAt).sort().at(-1);
      this.observed[`events.${e.requirementKey}`] = { value: matching.length, parameterKey: e.requirementKey, sampleCount: matching.length, newestAt: newest ?? ref ?? this.input.now };
      for (const x of matching) if (!this.eventsUsed.some((y) => y.id === x.id)) this.eventsUsed.push(x);
      const since = ref ? `since ${ref}` : 'ever (never assured, no commissioning date)';
      if (!e.op || !e.right) {
        // Structural, not a threshold: "any such event after the last assured completion".
        this.trace.push(`${e.eventTypes.join('/')} ${since}: ${matching.length} event(s) -> ${matching.length > 0}`);
        return matching.length > 0 ? 'TRUE' : 'FALSE';
      }
      return this.compare({ truth: 'VALUE', value: matching.length }, e.op, this.operand(e.right), `${e.eventTypes.join('/')} events ${since}`);
    }
    // state
    const v = this.inputValue(c.state.input);
    return this.compare(v, c.state.op, { truth: 'VALUE', value: c.state.value }, `state ${c.state.input}`);
  }
}

/** Is the rule applicable to this asset right now? Returns the reason when not. */
export function ruleApplicability(rule: EngineeringRule, ctx: EngineeringContext, input: RuleEvaluationInput): string | null {
  const a = rule.applicability;
  if (!a.equipmentTypes.includes(ctx.equipmentType)) return `equipment type ${ctx.equipmentType} not in ${a.equipmentTypes.join(',')}`;
  for (const c of a.configuration ?? []) {
    if (!configurationMatches(ctx.configuration, c)) return `configuration ${c.option}=${ctx.configuration[c.option] ?? '(unset)'} not in ${c.in.join(',')}`;
  }
  if (a.operatingModes && !a.operatingModes.includes(input.operatingMode)) return `operating mode ${input.operatingMode} not in ${a.operatingModes.join(',')}`;
  for (const c of a.context ?? []) {
    const v = c.attribute === 'asset.criticality' ? ctx.criticality ?? undefined : ctx.contextAttributes?.[c.attribute];
    if (v === undefined || !c.in.includes(v)) return `context ${c.attribute}=${v ?? '(unknown)'} not in ${c.in.join(',')}`;
  }
  if (rule.effectiveFrom && Date.parse(rule.effectiveFrom) > Date.parse(input.now)) return `rule not effective until ${rule.effectiveFrom}`;
  if (rule.effectiveTo && Date.parse(rule.effectiveTo) <= Date.parse(input.now)) return `rule expired ${rule.effectiveTo}`;
  return null;
}

function renderExplanation(rule: EngineeringRule, ev: Evaluator, outcome: RuleOutcome): string {
  const obs = Object.entries(ev.observed).map(([k, v]) => `${k}=${typeof v.value === 'number' ? +v.value.toFixed(4) : String(v.value)}`).join(', ');
  const lim = Object.entries(ev.limitsUsed).map(([k, v]) => `${k}=${v.value} ${v.unit} (limit set v${v.version})`).join(', ');
  const set = Object.entries(ev.settingsUsed).map(([k, v]) => `${k}=${v.value} ${v.unit} (v${v.version})`).join(', ');
  const parts = [`${rule.name} [${rule.ruleKey} v${rule.version}]: ${outcome}.`];
  if (obs) parts.push(`Observed: ${obs}.`);
  if (lim) parts.push(`Approved limits: ${lim}.`);
  if (set) parts.push(`Approved settings: ${set}.`);
  const bl = Object.entries(ev.baselinesUsed).map(([k, v]) => `${k}=${+v.value.toFixed(4)}${v.unit ? ` ${v.unit}` : ''} (baseline v${v.version}, ${v.sampleCount} samples)`).join(', ');
  if (bl) parts.push(`Approved baselines: ${bl}.`);
  if (ev.eventsUsed.length) parts.push(`Events: ${ev.eventsUsed.map((e) => `${e.eventType}${e.componentType ? ` (${e.componentType})` : ''} at ${e.occurredAt}`).join(', ')}.`);
  if (outcome === 'NOT_EVALUABLE' && ev.reasons.length) parts.push(`Not evaluable because: ${ev.reasons.join('; ')}.`);
  return parts.join(' ');
}

export function evaluateRule(rule: EngineeringRule, ctx: EngineeringContext, input: RuleEvaluationInput, opts: EvaluationOptions = {}): RuleEvaluation {
  const base = { ruleKey: rule.ruleKey, ruleVersion: rule.version, evaluatedAt: input.now, simulation: rule.status !== 'APPROVED' };
  const empty = { observed: {}, limitsUsed: {}, settingsUsed: {}, baselinesUsed: {}, uncertainSamplesUsed: 0, eventsUsed: [] as AssetEventInput[], trace: [] as string[] };

  if (rule.status !== 'APPROVED' && !opts.allowUnapprovedRule) {
    return { ...base, ...empty, outcome: 'NOT_EVALUABLE', reasons: [`Rule status is ${rule.status}; only APPROVED rules drive decisions`], explanation: `${rule.ruleKey} v${rule.version} is ${rule.status} and was not evaluated.` };
  }
  const na = ruleApplicability(rule, ctx, input);
  if (na) {
    const modes = rule.applicability.operatingModes;
    if (input.operatingState === 'UNKNOWN' && modes?.length && !ruleApplicability(rule, ctx, { ...input, operatingMode: modes[0]! })) {
      const why = `operating state UNKNOWN (run status missing or stale); the rule applies only in ${modes.join(',')}`;
      return { ...base, ...empty, outcome: 'NOT_EVALUABLE', reasons: [why], explanation: `${rule.ruleKey} v${rule.version}: NOT_EVALUABLE. Not evaluable because: ${why}.` };
    }
    return { ...base, ...empty, outcome: 'NOT_APPLICABLE', reasons: [na], explanation: `${rule.ruleKey} not applicable: ${na}.` };
  }

  const ev = new Evaluator(rule, ctx, input);
  const truth = ev.evaluate(rule.condition);
  const outcome: RuleOutcome = truth === 'TRUE' ? 'TRIGGERED' : truth === 'FALSE' ? 'NOT_TRIGGERED' : 'NOT_EVALUABLE';
  return {
    ...base,
    outcome,
    reasons: outcome === 'NOT_EVALUABLE' ? ev.reasons : [],
    observed: ev.observed,
    limitsUsed: ev.limitsUsed,
    settingsUsed: ev.settingsUsed,
    baselinesUsed: ev.baselinesUsed,
    uncertainSamplesUsed: ev.uncertainSamplesUsed,
    eventsUsed: outcome === 'TRIGGERED' ? ev.eventsUsed : [],
    trace: ev.trace,
    explanation: renderExplanation(rule, ev, outcome),
  };
}

const SEVERITY_RANK: Record<Severity, number> = { INFO: 0, WARNING: 1, CRITICAL: 2 };
export const severityRank = (s: Severity): number => SEVERITY_RANK[s];
export const maxSeverity = (a: Severity, b: Severity): Severity => (SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a);

export interface SeverityAssessment {
  severity: Severity;
  /** Label (or index) of the escalation level that applied, if any. */
  escalatedBy: string | null;
  /** Escalation levels that could not be evaluated (e.g. unapproved critical limit). Never guessed. */
  unknown: string[];
  limitsUsed: RuleEvaluation['limitsUsed'];
  trace: string[];
}

/**
 * Graded severity within one rule. Call only for a TRIGGERED evaluation. The base severity holds;
 * each escalation level whose condition is TRUE can raise it; an UNKNOWN level is reported and
 * does not change it (an unapproved critical limit never makes an anomaly critical by default).
 */
export function evaluateSeverity(rule: EngineeringRule, ctx: EngineeringContext, input: RuleEvaluationInput): SeverityAssessment {
  const out: SeverityAssessment = { severity: rule.severity, escalatedBy: null, unknown: [], limitsUsed: {}, trace: [] };
  (rule.escalation ?? []).forEach((lvl, i) => {
    const ev = new Evaluator(rule, ctx, input);
    const t = ev.evaluate(lvl.condition);
    const label = lvl.label ?? `escalation[${i}] ${lvl.severity}`;
    out.trace.push(`${label}: ${t}`, ...ev.trace);
    if (t === 'UNKNOWN') { out.unknown.push(`${label}: ${ev.reasons.join('; ') || 'unknown'}`); return; }
    if (t === 'TRUE') {
      Object.assign(out.limitsUsed, ev.limitsUsed);
      if (SEVERITY_RANK[lvl.severity] > SEVERITY_RANK[out.severity]) { out.severity = lvl.severity; out.escalatedBy = label; }
    }
  });
  return out;
}

/** Evaluate the rule's clearCondition (hysteresis). Returns UNKNOWN-safe truth. */
export function evaluateClearCondition(rule: EngineeringRule, ctx: EngineeringContext, input: RuleEvaluationInput): Truth | null {
  if (!rule.clearCondition) return null;
  return new Evaluator(rule, ctx, input).evaluate(rule.clearCondition);
}

/** What usage and event history the service must gather before evaluating this rule. */
export function requiredHistory(rule: EngineeringRule): { runtime: string[]; cycles: { requirementKey: string; parameterKey?: string }[]; events: boolean } {
  const out = { runtime: new Set<string>(), cycles: new Map<string, { requirementKey: string; parameterKey?: string }>(), events: false };
  const visit = (c: Condition): void => {
    if ('all' in c) c.all.forEach(visit);
    else if ('any' in c) c.any.forEach(visit);
    else if ('not' in c) visit(c.not);
    else if ('runtimeSince' in c) out.runtime.add(c.runtimeSince.requirementKey);
    else if ('cyclesSince' in c) out.cycles.set(`${c.cyclesSince.requirementKey}|${c.cyclesSince.parameterKey ?? ''}`, { requirementKey: c.cyclesSince.requirementKey, ...(c.cyclesSince.parameterKey ? { parameterKey: c.cyclesSince.parameterKey } : {}) });
    else if ('eventSince' in c) out.events = true;
  };
  visit(rule.condition);
  if (rule.clearCondition) visit(rule.clearCondition);
  for (const e of rule.escalation ?? []) visit(e.condition);
  return { runtime: [...out.runtime], cycles: [...out.cycles.values()], events: out.events };
}

/** Which parameters and look-back windows the service must fetch before evaluating this rule. */
export function requiredData(rule: EngineeringRule): { parameterKey: string; lookbackSeconds: number }[] {
  const out = new Map<string, number>();
  const bump = (k: string, s: number): void => { out.set(k, Math.max(out.get(k) ?? 0, s)); };
  for (const i of rule.inputs) bump(i.parameterKey, Math.max(i.windowSeconds ?? 0, i.maxAgeSeconds));
  const visit = (c: Condition): void => {
    if ('all' in c) c.all.forEach(visit);
    else if ('any' in c) c.any.forEach(visit);
    else if ('not' in c) visit(c.not);
    else if ('trend' in c) {
      const def = rule.inputs.find((i) => i.alias === c.trend.input);
      if (def) bump(def.parameterKey, c.trend.windowSeconds);
    } else if ('change' in c) {
      const def = rule.inputs.find((i) => i.alias === c.change.input);
      if (def) bump(def.parameterKey, c.change.windowSeconds);
    }
  };
  visit(rule.condition);
  if (rule.clearCondition) visit(rule.clearCondition);
  for (const e of rule.escalation ?? []) visit(e.condition);
  return [...out.entries()].map(([parameterKey, lookbackSeconds]) => ({ parameterKey, lookbackSeconds }));
}

// ---------------------------------------------------------------- anomaly state (persistence / debounce)

export type AnomalyPhase = 'CLEAR' | 'PENDING' | 'ACTIVE';

export interface AnomalyState {
  phase: AnomalyPhase;
  /** When the condition was first seen TRUE in the current episode. */
  conditionSince: string | null;
  /** When data became unknowable, if it is now. Active anomalies are NOT cleared by missing data. */
  unknownSince: string | null;
}

export type AnomalyTransition = 'NONE' | 'RAISED' | 'CLEARED' | 'PENDING_STARTED' | 'PENDING_ABANDONED';

export const INITIAL_ANOMALY_STATE: AnomalyState = { phase: 'CLEAR', conditionSince: null, unknownSince: null };

/**
 * Advance the per-(asset, rule) anomaly state.
 * - TRIGGERED: CLEAR -> PENDING; PENDING -> ACTIVE once persistence.forSeconds elapsed.
 * - NOT_TRIGGERED: PENDING -> CLEAR; ACTIVE -> CLEAR unless a clearCondition exists and is not TRUE.
 * - NOT_EVALUABLE / NOT_APPLICABLE: state is held (an alarm is never cleared because data went missing;
 *   a pending episode does not progress without data).
 */
export function advanceAnomalyState(
  prev: AnomalyState,
  evaluation: Pick<RuleEvaluation, 'outcome' | 'evaluatedAt'>,
  rule: Pick<EngineeringRule, 'persistence' | 'clearCondition'>,
  clearTruth: Truth | null = null,
): { state: AnomalyState; transition: AnomalyTransition } {
  const now = evaluation.evaluatedAt;
  const persistMs = (rule.persistence?.forSeconds ?? 0) * 1000;

  if (evaluation.outcome === 'NOT_EVALUABLE' || evaluation.outcome === 'NOT_APPLICABLE') {
    return { state: { ...prev, unknownSince: prev.unknownSince ?? now }, transition: 'NONE' };
  }
  if (evaluation.outcome === 'TRIGGERED') {
    if (prev.phase === 'ACTIVE') return { state: { ...prev, unknownSince: null }, transition: 'NONE' };
    const since = prev.phase === 'PENDING' && prev.conditionSince ? prev.conditionSince : now;
    if (Date.parse(now) - Date.parse(since) >= persistMs) {
      return { state: { phase: 'ACTIVE', conditionSince: since, unknownSince: null }, transition: 'RAISED' };
    }
    return { state: { phase: 'PENDING', conditionSince: since, unknownSince: null }, transition: prev.phase === 'PENDING' ? 'NONE' : 'PENDING_STARTED' };
  }
  // NOT_TRIGGERED
  if (prev.phase === 'PENDING') return { state: INITIAL_ANOMALY_STATE, transition: 'PENDING_ABANDONED' };
  if (prev.phase === 'ACTIVE') {
    if (rule.clearCondition && clearTruth !== 'TRUE') return { state: { ...prev, unknownSince: null }, transition: 'NONE' };
    return { state: INITIAL_ANOMALY_STATE, transition: 'CLEARED' };
  }
  return { state: INITIAL_ANOMALY_STATE, transition: 'NONE' };
}
