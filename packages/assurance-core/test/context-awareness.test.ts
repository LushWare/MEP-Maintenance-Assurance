import {
  affectedAreas, areaCompliance, areaRestoration, checkContextPriorityPolicy, checkEnvironmentalRequirement, ContextGraph, contextPriority, downstreamAssets, occupancyAt,
  effectivenessGroups, EnvironmentalRequirementView, improvementSummary, maintenanceFloor, operationalImpact, outcomeTrend, RecordOutcomeRow,
  requirementInForce, wouldCreateCycle,
} from '../src';

/**
 * TEST FIXTURES ONLY: every requirement value, criticality and policy cell below is arbitrary
 * and exercises a logic path. None is a recommendation.
 */

// A Monday 10:00 and a Sunday 03:00 in Asia/Colombo.
const WORKDAY = '2026-11-30T04:30:00.000Z';
const NIGHT = '2026-11-28T21:30:00.000Z';
const office = { timezone: 'Asia/Colombo', rules: [{ daysOfWeek: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', occupancyState: 'OCCUPIED' as const }], exceptions: [] };

const area = (id: string, criticality: string | null, extra: Partial<ContextGraph['areas'][number]> = {}) => ({ areaId: id, code: id.toUpperCase(), name: id, areaType: 'OFFICE', criticality, complianceCritical: false, schedules: [office], ...extra });
const asset = (id: string, extra: Partial<ContextGraph['assets'][number]> = {}) => ({ assetId: id, assetTag: id.toUpperCase(), equipmentType: 'AHU', status: 'ACTIVE', criticality: null, ...extra });

// CHWP-1 feeds AHU-1 and AHU-2; AHU-1 serves the office, AHU-2 the pharmacy store; AHU-3 also serves the office.
const G: ContextGraph = {
  assets: [asset('chwp1', { equipmentType: 'CHW_PUMP' }), asset('ahu1'), asset('ahu2'), asset('ahu3')],
  areas: [area('office', 'MEDIUM'), area('store', 'CRITICAL', { areaType: 'PHARMA_STORE', complianceCritical: true, schedules: [] })],
  services: [
    { assetId: 'ahu1', areaId: 'office', serviceType: 'COOLING' },
    { assetId: 'ahu2', areaId: 'store', serviceType: 'COOLING' },
    { assetId: 'ahu3', areaId: 'office', serviceType: 'COOLING' },
  ],
  dependencies: [
    { upstreamAssetId: 'chwp1', downstreamAssetId: 'ahu1', dependencyType: 'CHILLED_WATER' },
    { upstreamAssetId: 'chwp1', downstreamAssetId: 'ahu2', dependencyType: 'CHILLED_WATER' },
  ],
};

describe('equipment-area relationships and dependencies', () => {
  it('finds direct areas and declared alternatives', () => {
    const a = affectedAreas(G, 'ahu1', WORKDAY);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ relation: 'DIRECT', alternativeServers: ['AHU3'] });
  });
  it('shared chilled water: a pump affects every area its dependants serve', () => {
    const a = affectedAreas(G, 'chwp1', WORKDAY);
    expect(a.map((x) => [x.area.areaId, x.relation])).toEqual([['office', 'INDIRECT'], ['store', 'INDIRECT']]);
    expect(a.find((x) => x.area.areaId === 'store')!.path).toEqual(['CHWP1', 'AHU2']);
    expect(downstreamAssets(G, 'chwp1', WORKDAY).map((d) => d.asset.assetTag)).toEqual(['AHU1', 'AHU2']);
  });
  it('an asset that fails with the source is no alternative', () => {
    const g = { ...G, dependencies: [...G.dependencies, { upstreamAssetId: 'chwp1', downstreamAssetId: 'ahu3', dependencyType: 'CHILLED_WATER' }] };
    expect(affectedAreas(g, 'chwp1', WORKDAY).find((x) => x.area.areaId === 'office')!.alternativeServers).toEqual([]);
  });
  it('ignores inactive and expired links', () => {
    const g = { ...G, services: G.services.map((s) => (s.assetId === 'ahu1' ? { ...s, effectiveTo: '2026-01-01T00:00:00Z' } : s)) };
    expect(affectedAreas(g, 'ahu1', WORKDAY)).toEqual([]);
  });
  it('refuses dependency cycles', () => {
    expect(wouldCreateCycle(G.dependencies, 'ahu1', 'chwp1')).toBe(true);
    expect(wouldCreateCycle(G.dependencies, 'ahu1', 'ahu1')).toBe(true);
    expect(wouldCreateCycle(G.dependencies, 'ahu3', 'ahu1')).toBe(false);
  });
  it('tolerates cycles already in the data', () => {
    const g = { ...G, dependencies: [...G.dependencies, { upstreamAssetId: 'ahu1', downstreamAssetId: 'chwp1', dependencyType: 'X' }] };
    expect(affectedAreas(g, 'chwp1', WORKDAY)).toHaveLength(2);
  });
});

describe('operational impact and contextual priority', () => {
  const POLICY = {
    matrix: { WARNING: { MODERATE: 'MEDIUM' as const, SEVERE: 'HIGH' as const }, CRITICAL: { SEVERE: 'EMERGENCY' as const, MODERATE: 'HIGH' as const } },
    lowerWhenInactive: true, raiseWhenNoBackup: false, complianceMinimum: 'HIGH' as const,
  };

  it('impact is the highest over affected areas; unknown schedules count as in use', () => {
    const imp = operationalImpact(affectedAreas(G, 'chwp1', NIGHT), NIGHT);
    expect(imp.impact).toBe('SEVERE');
    expect(imp.complianceCritical).toBe(true);
    expect(imp.areas.find((a) => a.areaId === 'store')!.active).toBe(true);
    expect(imp.areas.find((a) => a.areaId === 'office')!.active).toBe(false);
  });

  it('no approved policy: technical severity alone', () => {
    const r = contextPriority('WARNING', operationalImpact(affectedAreas(G, 'chwp1', WORKDAY), WORKDAY), null);
    expect(r).toMatchObject({ priority: 'MEDIUM', policyApplied: false });
  });

  it('the same condition gets a different priority in a different context', () => {
    const office = contextPriority('WARNING', operationalImpact(affectedAreas(G, 'ahu1', WORKDAY), WORKDAY), POLICY);
    const store = contextPriority('WARNING', operationalImpact(affectedAreas(G, 'ahu2', WORKDAY), WORKDAY), POLICY);
    expect(office.priority).toBe('MEDIUM');
    expect(store.priority).toBe('HIGH');
  });

  it('lowered when every area is out of use, but never a CRITICAL condition', () => {
    const night = operationalImpact(affectedAreas(G, 'ahu1', NIGHT), NIGHT);
    expect(contextPriority('WARNING', night, POLICY).priority).toBe('LOW');
    const crit = contextPriority('CRITICAL', night, POLICY);
    expect(crit.priority).toBe('HIGH');
    expect(crit.reasons.join(' ')).toMatch(/never lowered/);
  });

  it('a compliance-critical area is never lowered and gets the policy minimum', () => {
    const g = { ...G, areas: G.areas.map((a) => (a.areaId === 'store' ? { ...a, criticality: 'LOW', schedules: [office] } : a)) };
    const r = contextPriority('INFO', operationalImpact(affectedAreas(g, 'ahu2', NIGHT), NIGHT), POLICY);
    expect(r.priority).toBe('HIGH');
  });

  it('a CRITICAL condition is never below HIGH, whatever the matrix says', () => {
    const imp = operationalImpact(affectedAreas(G, 'ahu1', WORKDAY), WORKDAY);
    expect(contextPriority('CRITICAL', imp, { matrix: { CRITICAL: { MODERATE: 'LOW' } } }).priority).toBe('HIGH');
    expect(checkContextPriorityPolicy({ matrix: { CRITICAL: { MODERATE: 'LOW' } } })).not.toEqual([]);
  });

  it('unknown impact keeps the baseline', () => {
    const g = { ...G, areas: G.areas.map((a) => ({ ...a, criticality: null })) };
    const r = contextPriority('WARNING', operationalImpact(affectedAreas(g, 'ahu1', NIGHT), NIGHT), POLICY);
    expect(r.priority).toBe('MEDIUM');
  });

  it('maps to the maintenance-priority scale as a floor', () => {
    expect(maintenanceFloor('CRITICAL')).toBe('HIGH');
    expect(maintenanceFloor('EMERGENCY')).toBe('EMERGENCY');
  });
});

describe('environmental requirements and area compliance', () => {
  const req = (extra: Partial<EnvironmentalRequirementView> = {}): EnvironmentalRequirementView => ({ id: 'r1', areaId: 'store', parameterKey: 'area.temperature', unit: '°C', minValue: 15, maxValue: 25, targetValue: null, tolerance: null, occupancyState: null, version: 1, status: 'APPROVED', ...extra });

  it('never accepted without a source reference', () => {
    expect(checkEnvironmentalRequirement({ parameterKey: 'area.temperature', unit: '°C', minValue: 15, maxValue: 25, targetValue: null, tolerance: null })).toContainEqual(expect.stringMatching(/source reference/));
    expect(checkEnvironmentalRequirement({ parameterKey: 'area.temperature', unit: '°C', minValue: 25, maxValue: 15, targetValue: null, tolerance: null, sourceReferenceIds: ['REF.CLIENT'] })).toContain('minimum is above maximum');
  });

  it('only APPROVED versions are in force; state-specific wins', () => {
    const rs = [req(), req({ id: 'r2', version: 2, status: 'DRAFT', maxValue: 30 }), req({ id: 'r3', occupancyState: 'UNOCCUPIED', maxValue: 28 })];
    expect(requirementInForce(rs, 'area.temperature', 'OCCUPIED', WORKDAY)!.id).toBe('r1');
    expect(requirementInForce(rs, 'area.temperature', 'UNOCCUPIED', WORKDAY)!.id).toBe('r3');
  });

  it('checks readings with unit conversion; never assumes a value', () => {
    expect(areaCompliance(req(), { parameterKey: 'area.temperature', value: 22, unit: '°C' }).result).toBe('MET');
    expect(areaCompliance(req(), { parameterKey: 'area.temperature', value: 80, unit: '°F' }).result).toBe('NOT_MET');
    expect(areaCompliance(null, { parameterKey: 'area.temperature', value: 22, unit: '°C' }).result).toBe('NO_REQUIREMENT');
    expect(areaCompliance(req(), { parameterKey: 'area.temperature', value: 22, unit: '°C', quality: 'BAD' }).result).toBe('NOT_EVALUABLE');
  });

  it('equipment success while the area is not restored is reported as both', () => {
    const r = areaRestoration('SUCCESSFUL', [areaCompliance(req(), { parameterKey: 'area.temperature', value: 27, unit: '°C' })]);
    expect(r.status).toBe('AREA_NOT_RESTORED');
    expect(r.explanation).toMatch(/Equipment outcome SUCCESSFUL/);
  });
});

describe('effectiveness analytics', () => {
  const row = (outcome: string, extra: Partial<RecordOutcomeRow> = {}): RecordOutcomeRow => ({ recordId: Math.random().toString(36), assetId: 'a1', equipmentType: 'AHU', procedureKey: 'P', facilityId: 'f', outcome, automated: outcome, overridden: false, finalizedAt: '2026-11-10T00:00:00Z', reopened: false, ...extra });
  it('rates always come with their sample count; cancelled records are not counted', () => {
    const g = effectivenessGroups([row('SUCCESSFUL'), row('SUCCESSFUL'), row('UNSUCCESSFUL', { overridden: true }), row('CANCELLED')], (r) => ({ key: r.equipmentType, label: r.equipmentType }), 5);
    expect(g[0]).toMatchObject({ records: 3, successful: { count: 2, of: 3 }, overridden: { count: 1, of: 3 }, lowSample: true });
  });
  it('median improvement per parameter, percent only where defined', () => {
    const s = improvementSummary([row('SUCCESSFUL', { improvements: [{ parameterKey: 'dp', percent: 50, absolute: 100, unit: 'Pa' }] }), row('SUCCESSFUL', { improvements: [{ parameterKey: 'dp', percent: null, absolute: 20, unit: 'Pa' }] })]);
    expect(s[0]).toMatchObject({ samples: 2, percentSamples: 1, medianPercent: 50, medianAbsolute: 60 });
  });
  it('monthly trend', () => {
    expect(outcomeTrend([row('SUCCESSFUL'), row('UNSUCCESSFUL', { finalizedAt: '2026-12-01T00:00:00Z' })]).map((m) => m.month)).toEqual(['2026-11', '2026-12']);
  });
});

describe('schedules (Phase 5 extensions)', () => {
  const office = { timezone: 'Asia/Colombo', rules: [{ daysOfWeek: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', occupancyState: 'OCCUPIED' as const }], exceptions: [] };
  it('a seasonal schedule outside its dates does not count', () => {
    const summer = { ...office, effectiveFrom: '2026-06-01', effectiveTo: '2026-08-31' };
    expect(occupancyAt([summer], '2026-07-01T05:00:00Z')).toBe('OCCUPIED'); // Wed 10:30 local
    expect(occupancyAt([summer], '2026-09-02T05:00:00Z')).toBeNull();
  });
  it('a multi-day shutdown exception covers every day of its range', () => {
    const s = { ...office, exceptions: [{ date: '2026-07-01', endDate: '2026-07-03', occupancyState: 'UNOCCUPIED' as const }] };
    expect(occupancyAt([s], '2026-07-02T05:00:00Z')).toBe('UNOCCUPIED');
    expect(occupancyAt([s], '2026-07-06T05:00:00Z')).toBe('OCCUPIED');
  });
});
