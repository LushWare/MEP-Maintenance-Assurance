import {
  MAINTENANCE_PRIORITIES,
  RECOMMENDATION_OUTCOMES,
  type AnomalyCategory,
  type DetectionMethod,
  type MaintenancePriority,
  type RecommendationApprover,
  type RecommendationOutcome,
  type RecommendationPath,
  type RecommendationPolicyDocument,
  type RecommendationSource,
  type RecommendationStatus,
  type Severity,
} from '@tscrm/assurance-contracts';
import { recommendationPriority, type CriticalityLevel } from './recommendation';

/**
 * Maintenance recommendation engine (Phase 4, Milestone 4). Turns an anomaly, the equipment's
 * context and the tenant's recommendation policy into a recommended OUTCOME (what to do), a PATH
 * (what the work is about), a PRIORITY (how soon) and an APPROVER (who decides). Pure functions:
 * no engineering value lives here. Values come from approved rules, limits and settings; the
 * organisational choices come from the tenant's versioned policy, and its absence falls back to
 * the documented defaults. Every result carries the reasons it was reached by.
 */

const INSTRUMENTATION_CATEGORIES: readonly string[] = ['SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY'];
const CRIT: readonly CriticalityLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const SEVERITIES: readonly Severity[] = ['INFO', 'WARNING', 'CRITICAL'];

/** Defaults for a condition anomaly when the tenant has not configured outcomeBySeverity. */
export const DEFAULT_OUTCOME_BY_SEVERITY: Readonly<Record<Severity, RecommendationOutcome>> = {
  INFO: 'CONTINUE_MONITORING',
  WARNING: 'PLANNED_MAINTENANCE',
  CRITICAL: 'URGENT_MAINTENANCE',
};

/** Outcomes that are maintenance work and so need a maintenance requirement to say what the work is. */
const NEEDS_REQUIREMENT: readonly RecommendationOutcome[] = ['PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE'];

export const isInstrumentationAnomaly = (a: { category?: AnomalyCategory | string | null; detectionMethod?: DetectionMethod | string | null }): boolean =>
  a.detectionMethod === 'SENSOR_HEALTH' || (!!a.category && INSTRUMENTATION_CATEGORIES.includes(a.category));

/** What the recommended work is about, given its outcome. Instrumentation stays instrumentation. */
export function pathFor(outcome: RecommendationOutcome, instrumentation: boolean): RecommendationPath {
  if (instrumentation) return 'INSTRUMENTATION';
  if (outcome === 'CONTINUE_MONITORING') return 'MONITORING';
  if (outcome === 'MANUAL_INSPECTION' || outcome === 'ENGINEERING_REVIEW') return 'INSPECTION';
  return 'EQUIPMENT_MAINTENANCE';
}

const topCriticality = (...levels: (string | null | undefined)[]): CriticalityLevel | null => {
  const known = levels.filter((x): x is CriticalityLevel => !!x && (CRIT as string[]).includes(x));
  return known.length ? known.reduce((a, b) => (CRIT.indexOf(b) > CRIT.indexOf(a) ? b : a)) : null;
};

// ---------------------------------------------------------------- outcome

export interface OutcomeInput {
  severity: Severity;
  category?: AnomalyCategory | string | null;
  detectionMethod?: DetectionMethod | string | null;
  /** Evidence confidence of the anomaly (confidence.ts); absent for instrumentation anomalies. */
  confidence?: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  /** 1 for a first occurrence, higher for a recurrence. */
  occurrence?: number | null;
  assetCriticality?: string | null;
  areaCriticality?: string | null;
  /** Whether the rule names a maintenance requirement (rule.outcome.recommendedRequirementKeys). */
  hasRequirement: boolean;
}

export interface OutcomeResult {
  outcome: RecommendationOutcome;
  path: RecommendationPath;
  reasons: string[];
}

/**
 * The recommended outcome (brief §10.3). In order:
 *  1. A sensor or communication anomaly is an instrument check (INSTRUMENTATION path): the
 *     equipment's condition is unknown, not abnormal, so no equipment maintenance is proposed.
 *  2. A condition the rule could not classify (UNKNOWN_CONDITION) goes to engineering review.
 *  3. A maintenance schedule rule makes maintenance due: PLANNED_MAINTENANCE. An event rule asks
 *     for an inspection after the event: MANUAL_INSPECTION.
 *  4. Any other (condition) anomaly takes the outcome configured for its severity, then:
 *     a recurring condition is inspected rather than only monitored; weak evidence (LOW
 *     confidence) is confirmed before maintenance (CRITICAL goes to engineering review instead
 *     of being lowered to an inspection); a CRITICAL anomaly on CRITICAL equipment escalates.
 *  5. Maintenance without a linked requirement becomes an inspection, since nothing approved
 *     says what the work is.
 */
export function recommendationOutcome(i: OutcomeInput, policy: RecommendationPolicyDocument | null): OutcomeResult {
  const p = policy ?? {};
  const reasons: string[] = [];
  if (isInstrumentationAnomaly(i)) {
    reasons.push(`${i.category ?? 'Instrumentation'} anomaly: the equipment's condition is unknown, not abnormal; check the instrument, not the equipment`);
    return { outcome: 'MANUAL_INSPECTION', path: 'INSTRUMENTATION', reasons };
  }
  if (i.category === 'UNKNOWN_CONDITION') {
    reasons.push('The rule does not classify the condition (UNKNOWN_CONDITION): an engineer interprets it before any work');
    return { outcome: 'ENGINEERING_REVIEW', path: 'INSPECTION', reasons };
  }

  let outcome: RecommendationOutcome;
  if (i.detectionMethod === 'MAINTENANCE_SCHEDULE' || i.category === 'MAINTENANCE_DUE') {
    outcome = 'PLANNED_MAINTENANCE';
    reasons.push('Maintenance falls due under an approved schedule rule: PLANNED_MAINTENANCE');
  } else if (i.detectionMethod === 'EVENT' || i.category === 'EQUIPMENT_EVENT') {
    outcome = 'MANUAL_INSPECTION';
    reasons.push('An equipment event the rule ties to an inspection: MANUAL_INSPECTION');
  } else {
    const configured = p.outcomeBySeverity?.[i.severity];
    outcome = configured ?? DEFAULT_OUTCOME_BY_SEVERITY[i.severity];
    reasons.push(`${i.severity} condition: ${outcome} (${configured ? 'tenant policy' : 'default'})`);

    if (outcome === 'CONTINUE_MONITORING' && (i.occurrence ?? 1) > 1 && p.inspectRecurringConditions !== false) {
      outcome = 'MANUAL_INSPECTION';
      reasons.push(`Recurring condition (occurrence ${i.occurrence}): inspected rather than only monitored`);
    }
    if (i.confidence === 'LOW' && NEEDS_REQUIREMENT.includes(outcome)) {
      if (i.severity === 'CRITICAL') {
        outcome = 'ENGINEERING_REVIEW';
        reasons.push('LOW evidence confidence on a CRITICAL condition: immediate engineering review, not a lower outcome');
      } else if (p.lowConfidenceOutcome !== 'NONE') {
        outcome = p.lowConfidenceOutcome ?? 'MANUAL_INSPECTION';
        reasons.push(`LOW evidence confidence: ${outcome} to confirm the condition before maintenance`);
      } else {
        reasons.push('LOW evidence confidence: tenant policy keeps the outcome');
      }
    }
  }

  const top = topCriticality(i.assetCriticality, i.areaCriticality);
  if (i.severity === 'CRITICAL' && top === 'CRITICAL' && p.escalateCriticalOnCriticalEquipment !== false) {
    outcome = 'CRITICAL_ESCALATION';
    reasons.push('CRITICAL condition on equipment (or served areas) assessed CRITICAL: escalated');
  }
  if (NEEDS_REQUIREMENT.includes(outcome) && !i.hasRequirement) {
    reasons.push(`No maintenance requirement is linked to this condition: ${outcome} becomes MANUAL_INSPECTION to decide the work`);
    outcome = 'MANUAL_INSPECTION';
  }
  return { outcome, path: pathFor(outcome, false), reasons };
}

// ---------------------------------------------------------------- redundancy

export interface RedundancyPartner {
  assetId: string;
  assetTag: string;
  /** Membership role in the shared system (DUTY, STANDBY). */
  role: string | null;
  /** Asset status (ACTIVE, ...). */
  status: string;
  /** monitoring-service evaluated the partner at least once. */
  evaluated: boolean;
  operatingState: string | null;
  /** Open WARNING or CRITICAL equipment anomalies. */
  openConditions: number;
  /** Open sensor or communication anomalies (the partner's condition is then unknown). */
  openInstrumentation: number;
}

export interface RedundancyAssessment {
  status: 'NOT_DECLARED' | 'NONE' | 'AVAILABLE' | 'UNAVAILABLE';
  availablePartners: string[];
  reasons: string[];
}

const DUTY_ROLES = ['DUTY', 'STANDBY'];
const isDutyRole = (r: string | null | undefined) => !!r && DUTY_ROLES.includes(r.toUpperCase());

/**
 * Whether a standby can take this equipment's duty now. Redundancy is declared by people: the
 * asset and its partners are DUTY or STANDBY members of the same system and of the same
 * equipment type. A partner counts as available only when it is ACTIVE, has been evaluated, is
 * not in maintenance or an unknown state, and has no open condition and no open
 * instrumentation anomaly. Anything not shown to be available is not counted.
 */
export function assessRedundancy(ownRoles: (string | null)[], partners: RedundancyPartner[]): RedundancyAssessment {
  if (!ownRoles.some(isDutyRole)) {
    return { status: 'NOT_DECLARED', availablePartners: [], reasons: ['No duty/standby arrangement is declared for this asset'] };
  }
  const candidates = partners.filter((x) => isDutyRole(x.role));
  if (!candidates.length) return { status: 'NONE', availablePartners: [], reasons: ['No duty/standby partner of the same equipment type in its systems'] };
  const reasons: string[] = [];
  const available: string[] = [];
  for (const x of candidates) {
    const why =
      x.status !== 'ACTIVE' ? `is ${x.status}` :
      !x.evaluated ? 'has not been evaluated by condition monitoring' :
      !x.operatingState || ['MAINTENANCE', 'UNKNOWN'].includes(x.operatingState) ? `operating state is ${x.operatingState ?? 'unknown'}` :
      x.openConditions > 0 ? `has ${x.openConditions} open condition anomal${x.openConditions === 1 ? 'y' : 'ies'}` :
      x.openInstrumentation > 0 ? 'has an open instrumentation anomaly (condition unknown)' :
      null;
    if (why) reasons.push(`${x.assetTag} (${x.role}) not available: ${why}`);
    else { available.push(x.assetTag); reasons.push(`${x.assetTag} (${x.role}) available`); }
  }
  return { status: available.length ? 'AVAILABLE' : 'UNAVAILABLE', availablePartners: available, reasons };
}

// ---------------------------------------------------------------- priority

export interface DeteriorationEvidence {
  evidenced: boolean;
  detail: string[];
}

/**
 * Deterioration shown by the anomaly itself: a trend rule fired against its approved rate limit,
 * or a slope was observed. The engine never judges a rate as fast or slow on its own.
 */
export function deteriorationEvidence(a: { detectionMethod?: string | null; observed?: Record<string, unknown> | null }): DeteriorationEvidence {
  const detail: string[] = [];
  for (const [k, v] of Object.entries(a.observed ?? {})) {
    if (!k.endsWith('.slopePerHour')) continue;
    const value = (v as { value?: unknown } | null)?.value;
    if (typeof value === 'number') detail.push(`${k.slice(0, -'.slopePerHour'.length)} changing at ${Number(value.toPrecision(4))}/h`);
  }
  const evidenced = a.detectionMethod === 'TREND' || detail.length > 0;
  if (evidenced && !detail.length) detail.push('trend rule fired against its approved rate limit');
  return { evidenced, detail };
}

export interface PriorityAssessmentInput {
  outcome: RecommendationOutcome;
  /** null for a manual recommendation not tied to an anomaly. */
  severity: Severity | null;
  assetCriticality?: string | null;
  areaCriticality?: string | null;
  deterioration?: DeteriorationEvidence | null;
  occurrence?: number | null;
  redundancy?: RedundancyAssessment | null;
  /** Earlier recommendations and assurance records for the same asset and requirement (stated, not weighed). */
  history?: { recommendations: number; records: number } | null;
}

export interface PriorityAssessment {
  priority: MaintenancePriority;
  reasons: string[];
}

const LEVELS = MAINTENANCE_PRIORITIES;
const step = (p: MaintenancePriority, by: number, cap: MaintenancePriority, floor: MaintenancePriority = 'ROUTINE'): MaintenancePriority =>
  LEVELS[Math.max(LEVELS.indexOf(floor), Math.min(LEVELS.indexOf(p) + by, LEVELS.indexOf(cap)))]!;

/**
 * Maintenance priority (brief §11), separate from severity. Monitoring is ROUTINE and an
 * escalation is EMERGENCY. Otherwise severity gives the base and criticality can raise it
 * (recommendationPriority); deterioration and recurrence each raise one level up to HIGH;
 * an available standby may lower a non-critical priority one level, but only when the tenant
 * opted in; urgent maintenance and engineering review are never below HIGH. History is stated.
 */
export function assessPriority(i: PriorityAssessmentInput, policy: RecommendationPolicyDocument | null): PriorityAssessment {
  const pp = policy?.priority ?? {};
  if (i.outcome === 'CONTINUE_MONITORING') return { priority: 'ROUTINE', reasons: ['Continue monitoring: no maintenance work, ROUTINE'] };
  if (i.outcome === 'CRITICAL_ESCALATION') return { priority: 'EMERGENCY', reasons: ['Critical escalation: EMERGENCY'] };

  let priority: MaintenancePriority;
  const reasons: string[] = [];
  if (i.severity) {
    const base = recommendationPriority({ severity: i.severity, assetCriticality: i.assetCriticality, areaCriticality: i.areaCriticality });
    priority = base.priority;
    reasons.push(...base.reasons);
  } else {
    priority = 'MEDIUM';
    reasons.push('No anomaly severity (manual recommendation): MEDIUM unless the author sets it');
  }
  const top = topCriticality(i.assetCriticality, i.areaCriticality);

  if (i.deterioration?.evidenced) {
    if (pp.raiseOnDeterioration !== false && LEVELS.indexOf(priority) < LEVELS.indexOf('HIGH')) {
      const next = step(priority, 1, 'HIGH');
      reasons.push(`Deterioration (${i.deterioration.detail.join('; ')}): raised ${priority} → ${next}`);
      priority = next;
    } else reasons.push(`Deterioration (${i.deterioration.detail.join('; ')}): ${priority} kept`);
  }
  if ((i.occurrence ?? 1) > 1) {
    if (pp.raiseOnRecurrence !== false && LEVELS.indexOf(priority) < LEVELS.indexOf('HIGH')) {
      const next = step(priority, 1, 'HIGH');
      reasons.push(`Recurrence (occurrence ${i.occurrence}): raised ${priority} → ${next}`);
      priority = next;
    } else reasons.push(`Recurrence (occurrence ${i.occurrence}): ${priority} kept`);
  }
  if (i.redundancy) {
    reasons.push(...i.redundancy.reasons.map((r) => `Redundancy: ${r}`));
    if (i.redundancy.status === 'AVAILABLE') {
      const lowerable = i.severity !== 'CRITICAL' && top !== 'HIGH' && top !== 'CRITICAL' && priority !== 'EMERGENCY' && priority !== 'LOW';
      if (pp.redundancyLowersPriority === true && lowerable) {
        const next = step(priority, -1, 'EMERGENCY', 'LOW');
        reasons.push(`Standby available (${i.redundancy.availablePartners.join(', ')}): lowered ${priority} → ${next} (tenant policy)`);
        priority = next;
      } else {
        reasons.push(`Standby available: ${priority} kept (${pp.redundancyLowersPriority === true ? 'critical condition, critical equipment or already LOW' : 'lowering for redundancy is not enabled'})`);
      }
    }
  }
  if ((i.outcome === 'URGENT_MAINTENANCE' || i.outcome === 'ENGINEERING_REVIEW') && LEVELS.indexOf(priority) < LEVELS.indexOf('HIGH')) {
    reasons.push(`${i.outcome}: raised ${priority} → HIGH (never below HIGH)`);
    priority = 'HIGH';
  }
  if (i.history) reasons.push(`History: ${i.history.recommendations} earlier recommendation(s) and ${i.history.records} assurance record(s) for this asset and requirement`);
  return { priority, reasons };
}

/** Execution timeframe from the tenant's policy. Not configured means no due date: none is invented. */
export function executionTimeframe(priority: MaintenancePriority, policy: RecommendationPolicyDocument | null, from: Date): { dueBy: string | null; reason: string } {
  const s = policy?.timeframes?.[priority];
  if (!s) return { dueBy: null, reason: `No execution timeframe configured for ${priority}` };
  return { dueBy: new Date(from.getTime() + s * 1000).toISOString(), reason: `${priority}: within ${s}s (tenant policy)` };
}

// ---------------------------------------------------------------- approval

export interface ApprovalRequirement {
  approver: RecommendationApprover;
  /** The author may not decide their own recommendation. */
  authorMayDecide: boolean;
  reasons: string[];
}

/** Who must decide. An engineer for engineering review and AI-assisted content; otherwise a maintenance supervisor. */
export function approvalRequirement(r: { outcome: RecommendationOutcome; source: RecommendationSource }): ApprovalRequirement {
  const reasons: string[] = [];
  let approver: RecommendationApprover = 'MAINTENANCE_SUPERVISOR';
  if (r.outcome === 'ENGINEERING_REVIEW') { approver = 'HVAC_ENGINEER'; reasons.push('Engineering review: an HVAC engineer decides'); }
  if (r.source === 'AI_ASSISTED') { approver = 'HVAC_ENGINEER'; reasons.push('AI-assisted content: an HVAC engineer reviews it; no AI output is acted on unapproved'); }
  if (approver === 'MAINTENANCE_SUPERVISOR') reasons.push('A maintenance supervisor approves maintenance work');
  const authorMayDecide = r.source === 'RULE';
  if (!authorMayDecide) reasons.push('The author may not decide their own recommendation');
  return { approver, authorMayDecide, reasons };
}

/**
 * Whether the tenant's policy approves this recommendation without a person. Only a rule's
 * CRITICAL_ESCALATION, only when the tenant listed it, and only on a basis without gaps (rule,
 * requirement, procedure and sources all approved). Everything else waits for a person.
 */
export function autoApproval(r: { outcome: RecommendationOutcome; source: RecommendationSource; gaps: string[] }, policy: RecommendationPolicyDocument | null): { auto: boolean; reason: string } {
  if (r.outcome !== 'CRITICAL_ESCALATION') return { auto: false, reason: 'Only a critical escalation can be approved automatically' };
  if (!policy?.autoApprove?.includes('CRITICAL_ESCALATION')) return { auto: false, reason: 'Automatic approval is not enabled in the tenant policy' };
  if (r.source !== 'RULE') return { auto: false, reason: 'Only a rule recommendation can be approved automatically' };
  if (r.gaps.length) return { auto: false, reason: `The basis has ${r.gaps.length} gap(s): a person decides` };
  return { auto: true, reason: 'Critical escalation on a fully approved basis: approved by tenant policy' };
}

const TRANSITIONS: Record<RecommendationStatus, readonly RecommendationStatus[]> = {
  PROPOSED: ['APPROVED', 'REJECTED', 'INSPECTION_REQUESTED', 'SUPERSEDED', 'EXPIRED'],
  // The decision is taken once the requested inspection is done.
  INSPECTION_REQUESTED: ['APPROVED', 'REJECTED', 'EXPIRED'],
  APPROVED: ['WORK_ORDER_CREATED'],
  REJECTED: [],
  WORK_ORDER_CREATED: [],
  SUPERSEDED: [],
  EXPIRED: [],
};
export const recommendationTransitionAllowed = (from: RecommendationStatus, to: RecommendationStatus): boolean => TRANSITIONS[from]?.includes(to) ?? false;

/** Whether work (an assurance record, later an FSM work order) can be opened from this recommendation. */
export function workAllowed(r: { status: string; outcome: RecommendationOutcome; requirementVersionId: string | null }): { ok: boolean; reason: string } {
  if (r.status !== 'APPROVED') return { ok: false, reason: `Recommendation is ${r.status}: it must be approved first` };
  if (r.outcome === 'CONTINUE_MONITORING') return { ok: false, reason: 'Continue monitoring needs no work' };
  if (!r.requirementVersionId) return { ok: false, reason: 'No maintenance requirement says what the work is: link one first' };
  return { ok: true, reason: 'Approved with a maintenance requirement' };
}

// ---------------------------------------------------------------- policy check

const POLICY_FIELDS = ['outcomeBySeverity', 'lowConfidenceOutcome', 'escalateCriticalOnCriticalEquipment', 'inspectRecurringConditions', 'instrumentation', 'priority', 'timeframes', 'autoApprove'];
const PRIORITY_FIELDS = ['raiseOnDeterioration', 'raiseOnRecurrence', 'redundancyLowersPriority'];
/** Below this an execution timeframe is not a maintenance timeframe (same floor as the alert scheduler). */
export const RECOMMENDATION_TIMEFRAME_MIN_SECONDS = 60;

/** Validates a recommendation policy document. Returns the issues; an empty list means valid. */
export function checkRecommendationPolicy(doc: unknown): string[] {
  const issues: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['The policy must be an object'];
  const d = doc as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!POLICY_FIELDS.includes(k)) issues.push(`Unknown field ${k}`);
  const bool = (k: string, v: unknown) => { if (v !== undefined && typeof v !== 'boolean') issues.push(`${k} must be true or false`); };

  if (d.outcomeBySeverity !== undefined) {
    const o = d.outcomeBySeverity;
    if (!o || typeof o !== 'object' || Array.isArray(o)) issues.push('outcomeBySeverity must be an object');
    else for (const [s, v] of Object.entries(o)) {
      if (!(SEVERITIES as string[]).includes(s)) issues.push(`outcomeBySeverity: unknown severity ${s}`);
      if (!(RECOMMENDATION_OUTCOMES as readonly string[]).includes(v as string)) issues.push(`outcomeBySeverity.${s}: unknown outcome ${String(v)}`);
      if (v === 'CRITICAL_ESCALATION') issues.push(`outcomeBySeverity.${s}: CRITICAL_ESCALATION follows from severity and criticality, it is not configured per severity`);
    }
    const order = (x: unknown) => (RECOMMENDATION_OUTCOMES as readonly string[]).indexOf(x as string);
    const oo = (o ?? {}) as Record<string, unknown>;
    const merged = SEVERITIES.map((s) => oo[s] ?? DEFAULT_OUTCOME_BY_SEVERITY[s]);
    if (merged.every((x) => order(x) >= 0) && (order(merged[0]) > order(merged[1]) || order(merged[1]) > order(merged[2]))) {
      issues.push('outcomeBySeverity: a more severe condition cannot have a lesser outcome');
    }
  }
  if (d.lowConfidenceOutcome !== undefined && !['MANUAL_INSPECTION', 'ENGINEERING_REVIEW', 'NONE'].includes(d.lowConfidenceOutcome as string)) {
    issues.push('lowConfidenceOutcome must be MANUAL_INSPECTION, ENGINEERING_REVIEW or NONE');
  }
  bool('escalateCriticalOnCriticalEquipment', d.escalateCriticalOnCriticalEquipment);
  bool('inspectRecurringConditions', d.inspectRecurringConditions);
  if (d.instrumentation !== undefined && !['PROPOSE', 'NONE'].includes(d.instrumentation as string)) issues.push('instrumentation must be PROPOSE or NONE');
  if (d.priority !== undefined) {
    const p = d.priority;
    if (!p || typeof p !== 'object' || Array.isArray(p)) issues.push('priority must be an object');
    else for (const [k, v] of Object.entries(p)) {
      if (!PRIORITY_FIELDS.includes(k)) issues.push(`priority: unknown field ${k}`);
      else bool(`priority.${k}`, v);
    }
  }
  if (d.timeframes !== undefined) {
    const t = d.timeframes;
    if (!t || typeof t !== 'object' || Array.isArray(t)) issues.push('timeframes must be an object');
    else {
      for (const [k, v] of Object.entries(t)) {
        if (!(LEVELS as readonly string[]).includes(k)) issues.push(`timeframes: unknown priority ${k}`);
        if (!Number.isInteger(v) || (v as number) < RECOMMENDATION_TIMEFRAME_MIN_SECONDS) issues.push(`timeframes.${k} must be a whole number of seconds, at least ${RECOMMENDATION_TIMEFRAME_MIN_SECONDS}`);
      }
      const set = LEVELS.filter((l) => Number.isInteger((t as Record<string, unknown>)[l])).map((l) => ({ level: l, s: (t as Record<string, number>)[l]! }));
      set.forEach((x, i) => {
        const less = set[i - 1];
        if (less && x.s > less.s) issues.push(`timeframes: ${x.level} cannot allow longer than ${less.level}`);
      });
    }
  }
  if (d.autoApprove !== undefined) {
    if (!Array.isArray(d.autoApprove)) issues.push('autoApprove must be a list');
    else for (const o of d.autoApprove) if (o !== 'CRITICAL_ESCALATION') issues.push(`autoApprove: ${String(o)} cannot be approved automatically (only CRITICAL_ESCALATION)`);
  }
  return issues;
}

// ---------------------------------------------------------------- procedure matching

export interface RequirementCandidate {
  requirementKey: string;
  title: string;
  status: string;
  equipmentTypes: string[];
  componentTypes?: string[];
  activity: string;
  triggers: { kind: string; ruleKey?: string }[];
  procedureKey: string;
  /** Parameters the requirement's procedure measures. */
  measurementParameterKeys: string[];
}

export interface RequirementMatchInput {
  equipmentType: string;
  componentType?: string | null;
  ruleKey?: string | null;
  parameterKeys: string[];
  /** Requirement keys the rule's outcome names. */
  ruleRequirementKeys: string[];
  /** Requirement keys named by corrective actions of the possible causes. */
  correctiveRequirementKeys: string[];
  /** An inspection is recommended: inspection activities rank higher. */
  inspection: boolean;
}

export type MatchReason = 'RULE_OUTCOME' | 'RULE_TRIGGER' | 'CORRECTIVE_ACTION' | 'COMPONENT' | 'PARAMETER' | 'INSPECTION_ACTIVITY';
const WEIGHT: Record<MatchReason, number> = { RULE_OUTCOME: 50, RULE_TRIGGER: 40, CORRECTIVE_ACTION: 30, COMPONENT: 15, PARAMETER: 10, INSPECTION_ACTIVITY: 5 };

export interface RequirementMatch {
  requirementKey: string;
  title: string;
  status: string;
  procedureKey: string;
  score: number;
  matchedBy: MatchReason[];
}

/**
 * Requirements (and through them procedures) that fit the condition, best first, each with why
 * it matched. A requirement for another equipment type or another component never matches. Only
 * those the rule names are attached to the recommendation automatically; the rest are offered to
 * the person deciding.
 */
export function matchRequirements(candidates: RequirementCandidate[], i: RequirementMatchInput): RequirementMatch[] {
  const out: RequirementMatch[] = [];
  const params = new Set(i.parameterKeys);
  for (const c of candidates) {
    if (!c.equipmentTypes.includes(i.equipmentType)) continue;
    if (i.componentType && c.componentTypes?.length && !c.componentTypes.includes(i.componentType)) continue;
    const by: MatchReason[] = [];
    if (i.ruleRequirementKeys.includes(c.requirementKey)) by.push('RULE_OUTCOME');
    if (i.ruleKey && c.triggers.some((t) => t.ruleKey === i.ruleKey)) by.push('RULE_TRIGGER');
    if (i.correctiveRequirementKeys.includes(c.requirementKey)) by.push('CORRECTIVE_ACTION');
    if (i.componentType && c.componentTypes?.includes(i.componentType)) by.push('COMPONENT');
    if (c.measurementParameterKeys.some((k) => params.has(k))) by.push('PARAMETER');
    if (!by.length) continue;
    if (i.inspection && /INSPECT|CHECK/i.test(c.activity)) by.push('INSPECTION_ACTIVITY');
    out.push({ requirementKey: c.requirementKey, title: c.title, status: c.status, procedureKey: c.procedureKey, score: by.reduce((s, r) => s + WEIGHT[r], 0), matchedBy: by });
  }
  return out.sort((a, b) => b.score - a.score || a.requirementKey.localeCompare(b.requirementKey));
}

// ---------------------------------------------------------------- interpretation

export interface FailureModeCandidate {
  failureModeKey: string;
  name: string;
  description: string | null;
  effects: string | null;
  status: string;
  componentType: string;
  symptoms: { symptomKey: string; name: string; relation: 'SUPPORTS' | 'STRONGLY_SUPPORTS' | 'CONTRADICTS'; parameterKeys: string[]; ruleKeys: string[] }[];
  correctiveActions: { actionKey: string; description: string; requirementKey: string | null; procedureKey: string | null }[];
}

export interface PossibleCause {
  failureModeKey: string;
  name: string;
  description: string | null;
  effects: string | null;
  status: string;
  componentType: string;
  support: 'STRONGLY_SUPPORTS' | 'SUPPORTS';
  matchedSymptoms: { symptomKey: string; name: string; relation: string; on: 'rule' | 'parameter' }[];
  correctiveActions: FailureModeCandidate['correctiveActions'];
}

export interface Interpretation {
  possibleCauses: PossibleCause[];
  /** Failure modes a matched symptom argues against. */
  contradicted: { failureModeKey: string; name: string; symptoms: string[] }[];
  gaps: string[];
}

/**
 * Possible causes from the failure-mode knowledge (Phase 3): failure modes whose symptoms are
 * this rule or these parameters. A list of possibilities with their support, never a diagnosis;
 * an unapproved failure mode is listed with its status and reported as a gap.
 */
export function interpretAnomaly(fms: FailureModeCandidate[], i: { ruleKey?: string | null; parameterKeys: string[]; componentType?: string | null }): Interpretation {
  const params = new Set(i.parameterKeys);
  const causes: PossibleCause[] = [];
  const contradicted: Interpretation['contradicted'] = [];
  for (const fm of fms) {
    if (i.componentType && fm.componentType !== i.componentType) continue;
    const matched = fm.symptoms
      .map((s) => ({ s, on: i.ruleKey && s.ruleKeys.includes(i.ruleKey) ? ('rule' as const) : s.parameterKeys.some((k) => params.has(k)) ? ('parameter' as const) : null }))
      .filter((m): m is { s: FailureModeCandidate['symptoms'][number]; on: 'rule' | 'parameter' } => m.on !== null);
    if (!matched.length) continue;
    const against = matched.filter((m) => m.s.relation === 'CONTRADICTS');
    const support = matched.filter((m) => m.s.relation !== 'CONTRADICTS');
    if (against.length && !support.length) { contradicted.push({ failureModeKey: fm.failureModeKey, name: fm.name, symptoms: against.map((m) => m.s.name) }); continue; }
    if (!support.length) continue;
    causes.push({
      failureModeKey: fm.failureModeKey, name: fm.name, description: fm.description, effects: fm.effects, status: fm.status, componentType: fm.componentType,
      support: support.some((m) => m.s.relation === 'STRONGLY_SUPPORTS') ? 'STRONGLY_SUPPORTS' : 'SUPPORTS',
      matchedSymptoms: matched.map((m) => ({ symptomKey: m.s.symptomKey, name: m.s.name, relation: m.s.relation, on: m.on })),
      correctiveActions: fm.correctiveActions,
    });
  }
  causes.sort((a, b) => (a.support === b.support ? a.failureModeKey.localeCompare(b.failureModeKey) : a.support === 'STRONGLY_SUPPORTS' ? -1 : 1));
  const gaps: string[] = [];
  if (!causes.length) gaps.push('No failure mode in the knowledge base has this rule or these parameters as a symptom: no recorded interpretation');
  for (const c of causes) if (c.status !== 'APPROVED') gaps.push(`Failure mode ${c.failureModeKey} is ${c.status}: its interpretation is not approved`);
  return { possibleCauses: causes, contradicted, gaps };
}

// ---------------------------------------------------------------- confidence

/**
 * Confidence in the recommendation: the anomaly's evidence confidence, one level lower when the
 * basis has gaps (unapproved content or no interpretation). A manual recommendation is not rated.
 */
export function recommendationConfidence(anomalyConfidence: 'HIGH' | 'MEDIUM' | 'LOW' | null | undefined, gaps: string[]): { confidence: 'HIGH' | 'MEDIUM' | 'LOW' | null; reasons: string[] } {
  if (!anomalyConfidence) return { confidence: null, reasons: ['No evidence confidence: not rated'] };
  if (!gaps.length) return { confidence: anomalyConfidence, reasons: [`Anomaly evidence ${anomalyConfidence}; basis has no gaps`] };
  const lower = anomalyConfidence === 'HIGH' ? 'MEDIUM' : 'LOW';
  return { confidence: lower, reasons: [`Anomaly evidence ${anomalyConfidence}; lowered to ${lower}: the basis has ${gaps.length} gap(s)`] };
}
