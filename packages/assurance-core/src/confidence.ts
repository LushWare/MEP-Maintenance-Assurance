import type { ConfidenceLevel, DetectionMethod, OperatingState } from '@tscrm/assurance-contracts';

/**
 * How far an anomaly can be relied on (Phase 4, Milestone 2). Confidence is not a probability and
 * uses no threshold: each factor is a fact about the evidence, and each factor caps the level.
 *   LOW    - a parameter the rule reads has an open instrumentation issue (bad data, overdue
 *            calibration, lost communication): the reading itself is in doubt.
 *   MEDIUM - UNCERTAIN samples were used; the judgement is statistical (against a baseline);
 *            the unit was starting or stopping.
 *   HIGH   - otherwise: GOOD data, approved limits, steady operation.
 * Severity escalation steps that could not be evaluated are listed: the severity may be understated.
 */
export interface ConfidenceInput {
  detectionMethod: DetectionMethod;
  operatingState: OperatingState;
  uncertainSamplesUsed: number;
  /** Parameters the rule reads. */
  parameterKeys: string[];
  /** Open instrumentation findings on the asset, per parameter. */
  instrumentation: { parameterKey: string; status: string }[];
  /** Escalation steps that were UNKNOWN. */
  severityUnknown?: string[];
  /** Approved baseline statistics the evaluation compared against (any rule type, e.g. a trend rule that also needs a deviation from normal). */
  baselinesUsed?: number;
}

export interface ConfidenceAssessment {
  level: ConfidenceLevel;
  factors: { level: ConfidenceLevel; factor: string }[];
}

const RANK: Record<ConfidenceLevel, number> = { HIGH: 2, MEDIUM: 1, LOW: 0 };

export function assessConfidence(i: ConfidenceInput): ConfidenceAssessment {
  const factors: ConfidenceAssessment['factors'] = [];
  const params = new Set(i.parameterKeys);
  for (const f of i.instrumentation) {
    if (params.has(f.parameterKey)) factors.push({ level: 'LOW', factor: `${f.parameterKey}: open instrumentation issue (${f.status}); the reading is in doubt` });
  }
  if (i.uncertainSamplesUsed > 0) factors.push({ level: 'MEDIUM', factor: `${i.uncertainSamplesUsed} UNCERTAIN sample(s) used` });
  if (i.detectionMethod === 'BASELINE' || i.detectionMethod === 'STATISTICAL' || (i.baselinesUsed ?? 0) > 0) {
    factors.push({ level: 'MEDIUM', factor: 'judged against an approved baseline: a change from normal behaviour, not a breach of an approved limit' });
  }
  if (i.operatingState === 'STARTING' || i.operatingState === 'STOPPING') factors.push({ level: 'MEDIUM', factor: `unit ${i.operatingState.toLowerCase()}: transient operation` });
  for (const u of i.severityUnknown ?? []) factors.push({ level: 'HIGH', factor: `severity may be understated: ${u}` });
  const level = factors.reduce<ConfidenceLevel>((lv, f) => (RANK[f.level] < RANK[lv] ? f.level : lv), 'HIGH');
  if (!factors.length) factors.push({ level: 'HIGH', factor: 'GOOD data, approved values, steady operation' });
  return { level, factors };
}
