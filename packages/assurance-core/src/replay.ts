import type { Condition, EngineeringRule, Severity } from '@tscrm/assurance-contracts';
import type { EngineeringContext } from './engineering-context';
import { determineOperatingMode, modeInputsFromSamples, type ModeResult } from './operating-mode';
import {
  advanceAnomalyState,
  evaluateClearCondition,
  evaluateRule,
  evaluateSeverity,
  INITIAL_ANOMALY_STATE,
  requiredData,
  severityRank,
  type AnomalyState,
  type RuleOutcome,
} from './rule-engine';
import { occupancyAt, type ScheduleInput } from './schedule';
import type { Sample } from './telemetry';

/**
 * Rule test against history (Phase 4, Milestone 2): replay one rule version over a past period of
 * the asset's telemetry, step by step, with the same engine, operating mode, persistence and clear
 * logic as live evaluation, and report what it would have raised. Nothing is persisted, and an
 * unapproved rule may be replayed (that is the point: test before approval).
 *
 * Limits: maintenance periods (open inspections, hand overrides) are not reconstructed, and rules
 * that depend on maintenance history or asset events (elapsedSince, runtimeSince, cyclesSince,
 * eventSince) are refused, because their history cannot be rebuilt honestly for past times.
 */

export const REPLAY_MAX_STEPS = 5000;

export interface ReplayOptions {
  from: string;
  to: string;
  stepSeconds: number;
  /** Run-status and command parameters, as the live evaluation finds them. */
  runKey?: string | null;
  cmdKey?: string | null;
  /** Platform data-handling setting: how fresh run status must be (live: MONITORING_RUN_STATUS_MAX_AGE_SECONDS). */
  runStatusMaxAgeSeconds: number;
  /** Approved assessment.start_up_settle_seconds, null = unconfigured (the unit is then always in start-up). */
  settleSeconds: number | null;
  schedules?: ScheduleInput[];
}

export interface ReplayEpisode {
  pendingSince: string;
  raisedAt: string | null;
  clearedAt: string | null;
  maxSeverity: Severity | null;
}

export interface ReplayResult {
  ruleKey: string;
  ruleVersion: string;
  from: string;
  to: string;
  stepSeconds: number;
  steps: number;
  outcomes: Record<RuleOutcome, number>;
  /** Steps where the outcome or the anomaly phase changed. */
  changes: { at: string; outcome: RuleOutcome; phase: AnomalyState['phase']; transition: string; mode: string; severity: Severity | null }[];
  /** Episodes that raised (or would raise) an anomaly; pending episodes that never raised are counted only. */
  episodes: ReplayEpisode[];
  abandonedPending: number;
  /** Most frequent reasons for NOT_EVALUABLE, with counts. */
  notEvaluable: { reason: string; count: number }[];
  notes: string[];
}

const HISTORY_CONDITIONS = ['elapsedSince', 'runtimeSince', 'cyclesSince', 'eventSince'] as const;

/** Conditions the replay cannot rebuild for past times; empty = replayable. */
export function replayBlockers(rule: EngineeringRule): string[] {
  const out = new Set<string>();
  const visit = (c: Condition): void => {
    if ('all' in c) c.all.forEach(visit);
    else if ('any' in c) c.any.forEach(visit);
    else if ('not' in c) visit(c.not);
    else for (const k of HISTORY_CONDITIONS) if (k in c) out.add(k);
  };
  visit(rule.condition);
  if (rule.clearCondition) visit(rule.clearCondition);
  for (const e of rule.escalation ?? []) visit(e.condition);
  return [...out];
}

/** The look-back the replay needs before `from` (rule windows and run-status history). */
export function replayLookbackSeconds(rule: EngineeringRule, opts: Pick<ReplayOptions, 'runStatusMaxAgeSeconds' | 'settleSeconds'>): number {
  const stateLookback = Math.max(opts.runStatusMaxAgeSeconds, opts.settleSeconds ?? 0) + 300;
  return Math.max(60, stateLookback, ...requiredData(rule).map((d) => d.lookbackSeconds));
}

/** A forward-only window over sorted samples: each step returns the samples in (now - lookback, now]. */
class Windows {
  private readonly sorted: Record<string, Sample[]>;
  private readonly lo: Record<string, number> = {};
  private readonly hi: Record<string, number> = {};
  constructor(samples: Record<string, Sample[]>, private readonly lookbackMs: number) {
    this.sorted = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, [...v].sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt))]));
    for (const k of Object.keys(this.sorted)) { this.lo[k] = 0; this.hi[k] = 0; }
  }
  at(nowMs: number): Record<string, Sample[]> {
    const out: Record<string, Sample[]> = {};
    for (const [k, arr] of Object.entries(this.sorted)) {
      while (this.hi[k]! < arr.length && Date.parse(arr[this.hi[k]!]!.measuredAt) <= nowMs) this.hi[k]!++;
      while (this.lo[k]! < this.hi[k]! && Date.parse(arr[this.lo[k]!]!.measuredAt) <= nowMs - this.lookbackMs) this.lo[k]!++;
      out[k] = arr.slice(this.lo[k]!, this.hi[k]!);
    }
    return out;
  }
}

export function replayRule(rule: EngineeringRule, ctx: EngineeringContext, samples: Record<string, Sample[]>, opts: ReplayOptions): ReplayResult {
  const blockers = replayBlockers(rule);
  if (blockers.length) throw new Error(`Rule ${rule.ruleKey} uses ${blockers.join(', ')}: maintenance and event history cannot be replayed`);
  const from = Date.parse(opts.from);
  const to = Date.parse(opts.to);
  if (!(from < to)) throw new Error('to must be after from');
  if (!(opts.stepSeconds >= 1)) throw new Error('stepSeconds must be at least 1');
  const steps = Math.floor((to - from) / (opts.stepSeconds * 1000)) + 1;
  if (steps > REPLAY_MAX_STEPS) throw new Error(`${steps} steps requested; at most ${REPLAY_MAX_STEPS} (increase stepSeconds or shorten the period)`);

  const lookback = replayLookbackSeconds(rule, opts);
  const windows = new Windows(samples, lookback * 1000);
  const stateLookback = Math.max(opts.runStatusMaxAgeSeconds, opts.settleSeconds ?? 0) + 300;
  const outcomes: Record<RuleOutcome, number> = { TRIGGERED: 0, NOT_TRIGGERED: 0, NOT_EVALUABLE: 0, NOT_APPLICABLE: 0 };
  const changes: ReplayResult['changes'] = [];
  const episodes: ReplayEpisode[] = [];
  const reasons = new Map<string, number>();
  let state: AnomalyState = INITIAL_ANOMALY_STATE;
  let lastOutcome: RuleOutcome | null = null;
  let current: ReplayEpisode | null = null;
  let abandoned = 0;

  for (let i = 0; i < steps; i++) {
    const nowMs = from + i * opts.stepSeconds * 1000;
    const now = new Date(nowMs).toISOString();
    const view = windows.at(nowMs);
    const mi = modeInputsFromSamples(view, { runKey: opts.runKey, cmdKey: opts.cmdKey, now, maxAgeSeconds: opts.runStatusMaxAgeSeconds, lookbackSeconds: stateLookback });
    const occ = opts.schedules?.length ? occupancyAt(opts.schedules, now) : null;
    const mode: ModeResult = determineOperatingMode(ctx.equipmentType, {
      now, ...mi, settleSeconds: opts.settleSeconds, maintenanceOverride: false,
      occupancy: occ === null ? null : occ === 'OCCUPIED' ? 'OCCUPIED' : 'UNOCCUPIED',
    });
    const stepCtx: EngineeringContext = occ ? { ...ctx, contextAttributes: { ...(ctx.contextAttributes ?? {}), 'schedule.occupancyState': occ } } : ctx;
    const input = { now, operatingMode: mode.mode, operatingState: mode.state, samples: view, runStatusKey: opts.runKey ?? null };
    const ev = evaluateRule(rule, stepCtx, input, { allowUnapprovedRule: true });
    outcomes[ev.outcome]++;
    if (ev.outcome === 'NOT_EVALUABLE') {
      // Timestamps differ at every step; group the reasons without them.
      for (const r of ev.reasons) { const k = r.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>'); reasons.set(k, (reasons.get(k) ?? 0) + 1); }
    }
    const clearTruth = ev.outcome === 'NOT_TRIGGERED' ? evaluateClearCondition(rule, stepCtx, input) : null;
    const severity = ev.outcome === 'TRIGGERED' ? evaluateSeverity(rule, stepCtx, input).severity : null;
    const { state: next, transition } = advanceAnomalyState(state, ev, rule, clearTruth);

    if (transition === 'PENDING_STARTED') current = { pendingSince: now, raisedAt: null, clearedAt: null, maxSeverity: null };
    if (transition === 'PENDING_ABANDONED') { abandoned++; current = null; }
    if (transition === 'RAISED') {
      current ??= { pendingSince: next.conditionSince ?? now, raisedAt: null, clearedAt: null, maxSeverity: null };
      current.raisedAt = now;
      episodes.push(current);
    }
    if (current?.raisedAt && severity && (!current.maxSeverity || severityRank(severity) > severityRank(current.maxSeverity))) current.maxSeverity = severity;
    if (transition === 'CLEARED' && current) { current.clearedAt = now; current = null; }

    if (ev.outcome !== lastOutcome || transition !== 'NONE') changes.push({ at: now, outcome: ev.outcome, phase: next.phase, transition, mode: mode.mode, severity });
    lastOutcome = ev.outcome;
    state = next;
  }

  const notes = [
    'Maintenance periods (open inspections, hand overrides) are not reconstructed: the replay assumes none.',
    'Only telemetry is replayed; limits, settings and baselines are the ones approved now, not those approved at each past time.',
  ];
  if (rule.status !== 'APPROVED') notes.push(`The rule version is ${rule.status}: live, it would run in simulation only until approved.`);
  return {
    ruleKey: rule.ruleKey,
    ruleVersion: rule.version,
    from: opts.from,
    to: opts.to,
    stepSeconds: opts.stepSeconds,
    steps,
    outcomes,
    changes: changes.slice(0, 1000),
    episodes,
    abandonedPending: abandoned,
    notEvaluable: [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([reason, count]) => ({ reason, count })),
    notes,
  };
}
