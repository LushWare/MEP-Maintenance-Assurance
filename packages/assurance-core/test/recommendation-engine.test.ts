import {
  approvalRequirement,
  assessPriority,
  assessRedundancy,
  autoApproval,
  checkRecommendationPolicy,
  deteriorationEvidence,
  executionTimeframe,
  interpretAnomaly,
  matchRequirements,
  recommendationConfidence,
  recommendationOutcome,
  recommendationTransitionAllowed,
  workAllowed,
  type FailureModeCandidate,
  type RedundancyPartner,
  type RequirementCandidate,
} from '../src';

const cond = (o: Partial<Parameters<typeof recommendationOutcome>[0]> = {}) =>
  recommendationOutcome({ severity: 'WARNING', category: 'DIFFERENTIAL_PRESSURE', detectionMethod: 'THRESHOLD', confidence: 'HIGH', occurrence: 1, hasRequirement: true, ...o }, null);

describe('recommendation outcome', () => {
  it('a sensor or communication anomaly is an instrument check, never equipment maintenance', () => {
    for (const category of ['SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY']) {
      const r = cond({ severity: 'CRITICAL', category, detectionMethod: 'SENSOR_HEALTH', assetCriticality: 'CRITICAL' });
      expect(r).toMatchObject({ outcome: 'MANUAL_INSPECTION', path: 'INSTRUMENTATION' });
      expect(r.reasons[0]).toContain('not the equipment');
    }
  });
  it('defaults by severity for a condition anomaly; monitoring has the MONITORING path', () => {
    expect(cond({ severity: 'INFO' })).toMatchObject({ outcome: 'CONTINUE_MONITORING', path: 'MONITORING' });
    expect(cond({ severity: 'WARNING' })).toMatchObject({ outcome: 'PLANNED_MAINTENANCE', path: 'EQUIPMENT_MAINTENANCE' });
    expect(cond({ severity: 'CRITICAL' })).toMatchObject({ outcome: 'URGENT_MAINTENANCE', path: 'EQUIPMENT_MAINTENANCE' });
    expect(cond().reasons[0]).toContain('default');
  });
  it('tenant policy sets the outcome per severity', () => {
    const r = recommendationOutcome({ severity: 'INFO', category: 'VIBRATION', detectionMethod: 'TREND', hasRequirement: true }, { outcomeBySeverity: { INFO: 'MANUAL_INSPECTION' } });
    expect(r.outcome).toBe('MANUAL_INSPECTION');
    expect(r.reasons[0]).toContain('tenant policy');
  });
  it('schedule rules plan maintenance and event rules ask for an inspection, whatever the severity', () => {
    expect(cond({ severity: 'INFO', category: 'MAINTENANCE_DUE', detectionMethod: 'MAINTENANCE_SCHEDULE' }).outcome).toBe('PLANNED_MAINTENANCE');
    expect(cond({ severity: 'WARNING', category: 'EQUIPMENT_EVENT', detectionMethod: 'EVENT' })).toMatchObject({ outcome: 'MANUAL_INSPECTION', path: 'INSPECTION' });
  });
  it('an unclassified condition goes to engineering review', () => {
    expect(cond({ category: 'UNKNOWN_CONDITION' })).toMatchObject({ outcome: 'ENGINEERING_REVIEW', path: 'INSPECTION' });
  });
  it('a recurring INFO condition is inspected unless the tenant turns that off', () => {
    expect(cond({ severity: 'INFO', occurrence: 3 }).outcome).toBe('MANUAL_INSPECTION');
    expect(recommendationOutcome({ severity: 'INFO', category: 'VIBRATION', detectionMethod: 'THRESHOLD', occurrence: 3, hasRequirement: true }, { inspectRecurringConditions: false }).outcome).toBe('CONTINUE_MONITORING');
  });
  it('weak evidence is confirmed before maintenance; a CRITICAL condition goes to engineering review instead', () => {
    expect(cond({ confidence: 'LOW' }).outcome).toBe('MANUAL_INSPECTION');
    expect(cond({ confidence: 'LOW', severity: 'CRITICAL' }).outcome).toBe('ENGINEERING_REVIEW');
    expect(recommendationOutcome({ severity: 'WARNING', confidence: 'LOW', hasRequirement: true }, { lowConfidenceOutcome: 'NONE' }).outcome).toBe('PLANNED_MAINTENANCE');
    expect(recommendationOutcome({ severity: 'WARNING', confidence: 'LOW', hasRequirement: true }, { lowConfidenceOutcome: 'ENGINEERING_REVIEW' }).outcome).toBe('ENGINEERING_REVIEW');
  });
  it('a CRITICAL condition on CRITICAL equipment or served area escalates, unless the tenant turns that off', () => {
    expect(cond({ severity: 'CRITICAL', areaCriticality: 'CRITICAL' }).outcome).toBe('CRITICAL_ESCALATION');
    expect(cond({ severity: 'CRITICAL', assetCriticality: 'CRITICAL', confidence: 'LOW' }).outcome).toBe('CRITICAL_ESCALATION');
    expect(cond({ severity: 'WARNING', assetCriticality: 'CRITICAL' }).outcome).toBe('PLANNED_MAINTENANCE');
    expect(recommendationOutcome({ severity: 'CRITICAL', assetCriticality: 'CRITICAL', hasRequirement: true }, { escalateCriticalOnCriticalEquipment: false }).outcome).toBe('URGENT_MAINTENANCE');
  });
  it('maintenance without a linked requirement becomes an inspection; an escalation does not', () => {
    expect(cond({ hasRequirement: false }).outcome).toBe('MANUAL_INSPECTION');
    expect(cond({ severity: 'CRITICAL', assetCriticality: 'CRITICAL', hasRequirement: false }).outcome).toBe('CRITICAL_ESCALATION');
  });
});

const partner = (o: Partial<RedundancyPartner> = {}): RedundancyPartner => ({ assetId: 'p2', assetTag: 'CHWP-02', role: 'STANDBY', status: 'ACTIVE', evaluated: true, operatingState: 'STANDBY', openConditions: 0, openInstrumentation: 0, ...o });

describe('redundancy', () => {
  it('is only counted where people declared duty/standby', () => {
    expect(assessRedundancy([null], [partner()]).status).toBe('NOT_DECLARED');
    expect(assessRedundancy(['DUTY'], []).status).toBe('NONE');
    expect(assessRedundancy(['duty'], [partner({ role: 'lead' })]).status).toBe('NONE');
  });
  it('a partner counts as available only when shown to be', () => {
    expect(assessRedundancy(['DUTY'], [partner()])).toMatchObject({ status: 'AVAILABLE', availablePartners: ['CHWP-02'] });
    for (const bad of [{ status: 'DECOMMISSIONED' }, { evaluated: false }, { operatingState: 'MAINTENANCE' }, { operatingState: null }, { openConditions: 1 }, { openInstrumentation: 2 }]) {
      const r = assessRedundancy(['DUTY'], [partner(bad)]);
      expect(r.status).toBe('UNAVAILABLE');
      expect(r.reasons[0]).toContain('not available');
    }
  });
});

describe('maintenance priority', () => {
  const none = null;
  it('monitoring is ROUTINE and an escalation EMERGENCY', () => {
    expect(assessPriority({ outcome: 'CONTINUE_MONITORING', severity: 'CRITICAL' }, none).priority).toBe('ROUTINE');
    expect(assessPriority({ outcome: 'CRITICAL_ESCALATION', severity: 'CRITICAL' }, none).priority).toBe('EMERGENCY');
  });
  it('severity and criticality give the base; deterioration and recurrence raise up to HIGH', () => {
    expect(assessPriority({ outcome: 'PLANNED_MAINTENANCE', severity: 'WARNING' }, none).priority).toBe('MEDIUM');
    const det = deteriorationEvidence({ detectionMethod: 'THRESHOLD', observed: { vib: { value: 1 }, 'vib.slopePerHour': { value: 0.123456 } } });
    expect(det).toEqual({ evidenced: true, detail: ['vib changing at 0.1235/h'] });
    const r = assessPriority({ outcome: 'PLANNED_MAINTENANCE', severity: 'INFO', deterioration: det, occurrence: 2 }, none);
    expect(r.priority).toBe('HIGH');
    expect(r.reasons.join('|')).toMatch(/Deterioration.*LOW → MEDIUM\|Recurrence.*MEDIUM → HIGH/);
    expect(assessPriority({ outcome: 'PLANNED_MAINTENANCE', severity: 'INFO', deterioration: det }, { priority: { raiseOnDeterioration: false } }).priority).toBe('LOW');
    expect(deteriorationEvidence({ detectionMethod: 'TREND', observed: {} }).evidenced).toBe(true);
    expect(deteriorationEvidence({ detectionMethod: 'THRESHOLD', observed: {} }).evidenced).toBe(false);
  });
  it('redundancy lowers a non-critical priority one level only when the tenant opted in', () => {
    const red = assessRedundancy(['DUTY'], [partner()]);
    expect(assessPriority({ outcome: 'PLANNED_MAINTENANCE', severity: 'WARNING', redundancy: red }, none).priority).toBe('MEDIUM');
    const opt = { priority: { redundancyLowersPriority: true } };
    expect(assessPriority({ outcome: 'PLANNED_MAINTENANCE', severity: 'WARNING', redundancy: red }, opt).priority).toBe('LOW');
    // Never for a critical condition or critical/high-criticality equipment, never below LOW.
    expect(assessPriority({ outcome: 'URGENT_MAINTENANCE', severity: 'CRITICAL', redundancy: red }, opt).priority).toBe('HIGH');
    expect(assessPriority({ outcome: 'PLANNED_MAINTENANCE', severity: 'WARNING', assetCriticality: 'HIGH', redundancy: red }, opt).priority).toBe('HIGH');
    expect(assessPriority({ outcome: 'PLANNED_MAINTENANCE', severity: 'INFO', redundancy: red }, opt).priority).toBe('LOW');
  });
  it('urgent maintenance and engineering review are never below HIGH; a manual recommendation starts at MEDIUM', () => {
    expect(assessPriority({ outcome: 'ENGINEERING_REVIEW', severity: 'INFO' }, none).priority).toBe('HIGH');
    expect(assessPriority({ outcome: 'URGENT_MAINTENANCE', severity: 'WARNING' }, none).priority).toBe('HIGH');
    expect(assessPriority({ outcome: 'MANUAL_INSPECTION', severity: null, history: { recommendations: 2, records: 1 } }, none)).toMatchObject({ priority: 'MEDIUM' });
  });
  it('the timeframe comes from the policy or is not set', () => {
    const at = new Date('2027-01-01T00:00:00.000Z');
    expect(executionTimeframe('HIGH', null, at).dueBy).toBeNull();
    expect(executionTimeframe('HIGH', { timeframes: { HIGH: 3600 } }, at).dueBy).toBe('2027-01-01T01:00:00.000Z');
  });
});

describe('approval', () => {
  it('engineer for engineering review and AI-assisted content; authors never decide their own', () => {
    expect(approvalRequirement({ outcome: 'PLANNED_MAINTENANCE', source: 'RULE' })).toMatchObject({ approver: 'MAINTENANCE_SUPERVISOR', authorMayDecide: true });
    expect(approvalRequirement({ outcome: 'ENGINEERING_REVIEW', source: 'RULE' }).approver).toBe('HVAC_ENGINEER');
    expect(approvalRequirement({ outcome: 'PLANNED_MAINTENANCE', source: 'AI_ASSISTED' })).toMatchObject({ approver: 'HVAC_ENGINEER', authorMayDecide: false });
    expect(approvalRequirement({ outcome: 'MANUAL_INSPECTION', source: 'MANUAL' }).authorMayDecide).toBe(false);
  });
  it('automatic approval only for a rule critical escalation on a gap-free basis the tenant enabled', () => {
    const on = { autoApprove: ['CRITICAL_ESCALATION' as const] };
    expect(autoApproval({ outcome: 'CRITICAL_ESCALATION', source: 'RULE', gaps: [] }, on).auto).toBe(true);
    expect(autoApproval({ outcome: 'CRITICAL_ESCALATION', source: 'RULE', gaps: [] }, null).auto).toBe(false);
    expect(autoApproval({ outcome: 'CRITICAL_ESCALATION', source: 'RULE', gaps: ['Procedure P is DRAFT'] }, on).auto).toBe(false);
    expect(autoApproval({ outcome: 'CRITICAL_ESCALATION', source: 'MANUAL', gaps: [] }, on).auto).toBe(false);
    expect(autoApproval({ outcome: 'URGENT_MAINTENANCE', source: 'RULE', gaps: [] }, on).auto).toBe(false);
  });
  it('status moves forward only; work needs approval and a requirement', () => {
    expect(recommendationTransitionAllowed('PROPOSED', 'INSPECTION_REQUESTED')).toBe(true);
    expect(recommendationTransitionAllowed('INSPECTION_REQUESTED', 'APPROVED')).toBe(true);
    expect(recommendationTransitionAllowed('APPROVED', 'PROPOSED')).toBe(false);
    expect(recommendationTransitionAllowed('REJECTED', 'APPROVED')).toBe(false);
    expect(workAllowed({ status: 'APPROVED', outcome: 'PLANNED_MAINTENANCE', requirementVersionId: 'r' }).ok).toBe(true);
    expect(workAllowed({ status: 'PROPOSED', outcome: 'PLANNED_MAINTENANCE', requirementVersionId: 'r' }).ok).toBe(false);
    expect(workAllowed({ status: 'APPROVED', outcome: 'CONTINUE_MONITORING', requirementVersionId: 'r' }).ok).toBe(false);
    expect(workAllowed({ status: 'APPROVED', outcome: 'MANUAL_INSPECTION', requirementVersionId: null }).ok).toBe(false);
  });
});

describe('recommendation policy check', () => {
  it('accepts an empty and a full valid policy', () => {
    expect(checkRecommendationPolicy({})).toEqual([]);
    expect(checkRecommendationPolicy({
      outcomeBySeverity: { INFO: 'MANUAL_INSPECTION' }, lowConfidenceOutcome: 'ENGINEERING_REVIEW', escalateCriticalOnCriticalEquipment: true,
      inspectRecurringConditions: false, instrumentation: 'NONE', priority: { raiseOnDeterioration: true, redundancyLowersPriority: true },
      timeframes: { EMERGENCY: 3600, HIGH: 86400, MEDIUM: 604800 }, autoApprove: ['CRITICAL_ESCALATION'],
    })).toEqual([]);
  });
  it('refuses unknown fields, bad values, inverted orders and automatic approval of anything but an escalation', () => {
    const issues = checkRecommendationPolicy({
      extra: 1, outcomeBySeverity: { INFO: 'URGENT_MAINTENANCE', FATAL: 'X' }, lowConfidenceOutcome: 'IGNORE', instrumentation: 'MAYBE',
      priority: { raiseOnDeterioration: 'yes', other: true }, timeframes: { HIGH: 30, LOW: 1.5, EMERGENCY: 90000 }, autoApprove: ['URGENT_MAINTENANCE'],
    });
    for (const s of ['Unknown field extra', 'unknown severity FATAL', 'unknown outcome X', 'a more severe condition cannot have a lesser outcome', 'lowConfidenceOutcome', 'instrumentation must', 'priority.raiseOnDeterioration', 'priority: unknown field other', 'timeframes.HIGH must', 'timeframes.LOW must', 'EMERGENCY', 'autoApprove: URGENT_MAINTENANCE']) {
      expect(issues.join('\n')).toContain(s);
    }
    expect(checkRecommendationPolicy({ outcomeBySeverity: { WARNING: 'CRITICAL_ESCALATION' } }).join()).toContain('not configured per severity');
    expect(checkRecommendationPolicy([])).toEqual(['The policy must be an object']);
  });
});

describe('procedure matching', () => {
  const req = (o: Partial<RequirementCandidate>): RequirementCandidate => ({
    requirementKey: 'R', title: 'R', status: 'DRAFT', equipmentTypes: ['CHW_PUMP'], activity: 'INSPECT_AND_ADJUST', triggers: [], procedureKey: 'P', measurementParameterKeys: [], ...o,
  });
  it('ranks by rule outcome, rule trigger, corrective action, component and parameter; other types and components never match', () => {
    const m = matchRequirements([
      req({ requirementKey: 'A', componentTypes: ['BEARING'], measurementParameterKeys: ['vib'] }),
      req({ requirementKey: 'B', triggers: [{ kind: 'RULE', ruleKey: 'CHWP.VIB' }] }),
      req({ requirementKey: 'C' }),
      req({ requirementKey: 'D', equipmentTypes: ['AHU'] }),
      req({ requirementKey: 'E', componentTypes: ['IMPELLER'] }),
      req({ requirementKey: 'F', activity: 'PERFORMANCE_CHECK', measurementParameterKeys: ['vib'] }),
    ], { equipmentType: 'CHW_PUMP', componentType: 'BEARING', ruleKey: 'CHWP.VIB', parameterKeys: ['vib'], ruleRequirementKeys: ['C'], correctiveRequirementKeys: ['A'], inspection: true });
    expect(m.map((x) => x.requirementKey)).toEqual(['A', 'C', 'B', 'F']);
    expect(m[0]!.matchedBy).toEqual(['CORRECTIVE_ACTION', 'COMPONENT', 'PARAMETER', 'INSPECTION_ACTIVITY']);
    expect(m[1]!.matchedBy).toEqual(['RULE_OUTCOME', 'INSPECTION_ACTIVITY']);
  });
});

describe('anomaly interpretation', () => {
  const fm = (o: Partial<FailureModeCandidate>): FailureModeCandidate => ({
    failureModeKey: 'FM', name: 'FM', description: null, effects: null, status: 'APPROVED', componentType: 'BEARING', symptoms: [], correctiveActions: [], ...o,
  });
  it('lists failure modes whose symptoms match, strongest first, with the ones argued against apart', () => {
    const r = interpretAnomaly([
      fm({ failureModeKey: 'WEAR', status: 'DRAFT', symptoms: [{ symptomKey: 's1', name: 'vibration', relation: 'SUPPORTS', parameterKeys: ['vib'], ruleKeys: [] }] }),
      fm({ failureModeKey: 'MISALIGN', symptoms: [{ symptomKey: 's2', name: 'rule', relation: 'STRONGLY_SUPPORTS', parameterKeys: [], ruleKeys: ['CHWP.VIB'] }], correctiveActions: [{ actionKey: 'a', description: 'align', requirementKey: 'R', procedureKey: null }] }),
      fm({ failureModeKey: 'CAV', symptoms: [{ symptomKey: 's3', name: 'normal suction', relation: 'CONTRADICTS', parameterKeys: ['vib'], ruleKeys: [] }] }),
      fm({ failureModeKey: 'OTHER', componentType: 'IMPELLER', symptoms: [{ symptomKey: 's4', name: 'x', relation: 'SUPPORTS', parameterKeys: ['vib'], ruleKeys: [] }] }),
    ], { ruleKey: 'CHWP.VIB', parameterKeys: ['vib'], componentType: 'BEARING' });
    expect(r.possibleCauses.map((c) => [c.failureModeKey, c.support])).toEqual([['MISALIGN', 'STRONGLY_SUPPORTS'], ['WEAR', 'SUPPORTS']]);
    expect(r.possibleCauses[0]!.matchedSymptoms[0]!.on).toBe('rule');
    expect(r.contradicted).toEqual([{ failureModeKey: 'CAV', name: 'FM', symptoms: ['normal suction'] }]);
    expect(r.gaps).toEqual(['Failure mode WEAR is DRAFT: its interpretation is not approved']);
  });
  it('says so when nothing is known', () => {
    expect(interpretAnomaly([], { parameterKeys: ['x'] }).gaps[0]).toContain('no recorded interpretation');
  });
  it('confidence follows the evidence, lowered by gaps', () => {
    expect(recommendationConfidence('HIGH', []).confidence).toBe('HIGH');
    expect(recommendationConfidence('HIGH', ['g']).confidence).toBe('MEDIUM');
    expect(recommendationConfidence('MEDIUM', ['g']).confidence).toBe('LOW');
    expect(recommendationConfidence(null, []).confidence).toBeNull();
  });
});
