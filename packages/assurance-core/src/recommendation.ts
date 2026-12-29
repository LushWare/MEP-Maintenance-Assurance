import type { MaintenanceProcedure, MeasurementMethod, MeasurementPhase, Severity, TriggerKind } from '@tscrm/assurance-contracts';
import { configurationMatches } from './engineering-context';
import { renderInspectionForm } from './procedures';

// ---------------------------------------------------------------- trigger kind

/** How a rule's anomaly is recorded on the recommendation it proposes. */
export function triggerKindForRule(ruleType: string): TriggerKind {
  switch (ruleType) {
    case 'TIME_BASED': return 'TIME_BASED';
    case 'RUNTIME_BASED': return 'RUNTIME_BASED';
    case 'CYCLE_BASED': return 'CYCLE_BASED';
    case 'EVENT_BASED': return 'EVENT_BASED';
    default: return 'RULE';
  }
}

// ---------------------------------------------------------------- priority

export type Priority = 'ROUTINE' | 'LOW' | 'MEDIUM' | 'HIGH' | 'EMERGENCY';
export type CriticalityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface PriorityInput {
  severity: Severity;
  assetCriticality?: string | null;
  /** Highest criticality of the areas the asset serves. */
  areaCriticality?: string | null;
}

export interface PriorityResult { priority: Priority; reasons: string[] }

const LEVELS: Priority[] = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];
const BASE: Record<Severity, Priority> = { INFO: 'LOW', WARNING: 'MEDIUM', CRITICAL: 'HIGH' };
const CRIT: CriticalityLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const crit = (v: string | null | undefined): CriticalityLevel | null => (v && (CRIT as string[]).includes(v) ? (v as CriticalityLevel) : null);

/**
 * Initial priority of a proposed recommendation (a supervisor decides and can change it).
 * The rule's severity gives the base (INFO → LOW, WARNING → MEDIUM, CRITICAL → HIGH). The
 * higher of the asset's and its served areas' assessed criticality can only raise it:
 * HIGH raises one level up to HIGH, CRITICAL raises one level (so a CRITICAL anomaly on
 * critical equipment is an EMERGENCY). Low criticality never lowers a priority, and without
 * an assessment the base stands. Every step is stated in the reasons.
 */
export function recommendationPriority(i: PriorityInput): PriorityResult {
  let p = BASE[i.severity];
  const reasons = [`${i.severity} severity: ${p}`];
  const a = crit(i.assetCriticality);
  const z = crit(i.areaCriticality);
  const levels = [a, z].filter((x): x is CriticalityLevel => x !== null);
  if (!levels.length) {
    reasons.push('Criticality not assessed for the asset or its served areas: priority from severity only');
    return { priority: p, reasons };
  }
  const top = levels.reduce((x, y) => (CRIT.indexOf(y) > CRIT.indexOf(x) ? y : x));
  const from = top === a ? 'asset' : 'served area';
  if (top === 'CRITICAL') {
    const next = LEVELS[Math.min(LEVELS.indexOf(p) + 1, LEVELS.length - 1)]!;
    reasons.push(`${from} criticality CRITICAL: raised ${p} → ${next}`);
    p = next;
  } else if (top === 'HIGH') {
    const next = LEVELS[Math.min(LEVELS.indexOf(p) + 1, LEVELS.indexOf('HIGH'))]!;
    reasons.push(next === p ? `${from} criticality HIGH: ${p} kept (HIGH criticality raises at most to HIGH)` : `${from} criticality HIGH: raised ${p} → ${next}`);
    p = next;
  } else {
    reasons.push(`${from} criticality ${top}: ${p} kept (criticality only raises priority)`);
  }
  return { priority: p, reasons };
}

// ---------------------------------------------------------------- requirement output

export interface RequiredMeasurement {
  measurementKey: string;
  stepKey: string;
  title: string;
  parameterKey: string | null;
  unit: string;
  phase: MeasurementPhase;
  methods: MeasurementMethod[];
  required: boolean;
}

export interface ProcedureOutput {
  measurements: RequiredMeasurement[];
  evidence: { stepKey: string; kind: string; minCount: number; label: string }[];
  safety: { isolationRequired: boolean; lockoutTagoutRequired: boolean; permitsRequired: string[]; safetyGateSteps: string[] };
  competency: string[];
  tools: string[];
  acceptanceCriteria: { criterionKey: string; label: string; kind: string; significance: string }[];
}

/** What the work must capture on this asset: the procedure as rendered for its configuration. */
export function procedureOutput(proc: MaintenanceProcedure, configuration: Record<string, string>): ProcedureOutput {
  const sections = renderInspectionForm(proc, configuration);
  const steps = sections.flatMap((s) => s.steps);
  return {
    measurements: steps.filter((s) => s.measurement).map((s) => ({
      measurementKey: s.measurement!.measurementKey,
      stepKey: s.key,
      title: s.title,
      parameterKey: s.measurement!.parameterKey ?? null,
      unit: s.measurement!.unit,
      phase: s.measurement!.phase,
      methods: s.measurement!.methods,
      required: s.required,
    })),
    evidence: steps.flatMap((s) => (s.evidence ?? []).map((e) => ({ stepKey: s.key, kind: e.kind, minCount: e.minCount, label: e.label }))),
    safety: {
      isolationRequired: proc.safety.isolationRequired,
      lockoutTagoutRequired: proc.safety.lockoutTagoutRequired ?? false,
      permitsRequired: proc.safety.permitsRequired ?? [],
      safetyGateSteps: steps.filter((s) => s.stepType === 'SAFETY_GATE').map((s) => s.key),
    },
    competency: proc.competency,
    tools: proc.tools.filter((t) => configurationMatches(configuration, t.condition)).map((t) => t.label),
    acceptanceCriteria: proc.acceptanceCriteria.filter((c) => configurationMatches(configuration, c.condition)).map((c) => ({ criterionKey: c.criterionKey, label: c.label, kind: c.kind, significance: c.significance })),
  };
}
