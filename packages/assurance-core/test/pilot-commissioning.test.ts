import { assessPilotCommissioning, type PilotAssetFacts, type PilotTenantFacts } from '../src';

const PILOT = { facilityId: 'f1', assetIds: ['a1'] };
const TENANT: PilotTenantFacts = { reviewPolicyApproved: true, fsmEnabled: true, postMaintenancePolicyApproved: true, contextPriorityPolicyApproved: true };
function asset(over: Partial<PilotAssetFacts> = {}): PilotAssetFacts {
  return {
    assetId: 'a1', assetTag: 'AHU-01', equipmentType: 'AHU', facilityId: 'f1', status: 'ACTIVE', monitoringEnabled: true, criticality: 'HIGH',
    specifications: [{ key: 'fan.rated_kw', label: 'Fan rated power', value: 1, verified: true }],
    parameters: [{ key: 'ahu.dp', limitsPolicy: 'REQUIRED', limitStatus: 'APPROVED' }, { key: 'ahu.status', limitsPolicy: 'NONE', limitStatus: 'NOT_REQUIRED' }],
    detection: { ready: 1, rules: [{ ruleKey: 'R1', status: 'READY', approved: true }], engineering: [] },
    sensors: { points: [{ dataPointId: 'd1', externalRef: 'AHU/dp', parameterKey: 'ahu.dp', status: 'COMMISSIONED' }] },
    procedures: [{ requirementKey: 'REQ1', requirementStatus: 'APPROVED', procedureKey: 'P1', procedureStatus: 'APPROVED', issuable: true, gaps: [] }],
    context: { areasServed: [{ areaId: 'ar1', code: 'CLEAN-1', criticality: 'HIGH', live: true }], schedules: 1 },
    ...over,
  };
}
const item = (c: ReturnType<typeof assessPilotCommissioning>, key: string) => c.items.find((i) => i.key === key)!;

describe('pilot engineering commissioning checklist', () => {
  it('has no blocking gap and no warning when everything is configured and approved', () => {
    const c = assessPilotCommissioning(PILOT, [asset()], TENANT);
    expect(c.blockingGaps).toBe(0);
    expect(c.warnings).toBe(0);
    expect(c.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('blocks on an uncommissioned sensor, no ready rule, no issuable procedure, monitoring off, no served area', () => {
    const c = assessPilotCommissioning(PILOT, [asset({
      sensors: { points: [{ dataPointId: 'd1', externalRef: 'AHU/dp', parameterKey: 'ahu.dp', status: 'AWAITING_VERIFICATION' }] },
      detection: { ready: 0, rules: [{ ruleKey: 'R1', status: 'REQUIRES_ENGINEERING_CONFIGURATION', approved: true }], engineering: [{ kind: 'LIMIT', key: 'ahu.dp', rules: ['R1'] }] },
      procedures: [{ requirementKey: 'REQ1', requirementStatus: 'DRAFT', procedureKey: 'P1', procedureStatus: 'DRAFT', issuable: false, gaps: ['procedure not approved'] }],
      monitoringEnabled: false,
      context: { areasServed: [], schedules: 0 },
    })], TENANT);
    for (const k of ['SENSORS_COMMISSIONED', 'DETECTION', 'PROCEDURES', 'MONITORING_ENABLED', 'AREAS_SERVED']) expect(item(c, k)).toMatchObject({ status: 'GAP', blocking: true });
    expect(c.blockingGaps).toBe(5);
    expect(item(c, 'DETECTION').gaps).toContain('LIMIT ahu.dp needed by R1');
  });

  it('flags unapproved limits and missing specifications for review without blocking', () => {
    const c = assessPilotCommissioning(PILOT, [asset({
      parameters: [{ key: 'ahu.dp', limitsPolicy: 'REQUIRED', limitStatus: 'APPROVED' }, { key: 'ahu.temp', limitsPolicy: 'REQUIRED', limitStatus: 'UNCONFIGURED' }],
      specifications: [{ key: 'k', label: 'Rated airflow', value: null, verified: false }],
    })], TENANT);
    expect(item(c, 'ENGINEERING_LIMITS')).toMatchObject({ status: 'WARNING', blocking: false });
    expect(item(c, 'ENGINEERING_LIMITS').gaps[0]).toContain('flagged for engineering review');
    expect(item(c, 'SPECIFICATIONS').status).toBe('WARNING');
    expect(c.blockingGaps).toBe(0);
  });

  it('treats a source it could not read as UNAVAILABLE and blocking (cannot tell is not ready)', () => {
    const c = assessPilotCommissioning(PILOT, [asset({ sensors: null, unavailable: { sensors: 'telemetry-service unreachable' } })], TENANT);
    expect(item(c, 'SENSORS_COMMISSIONED')).toMatchObject({ status: 'UNAVAILABLE', blocking: true });
    expect(item(c, 'SENSORS_COMMISSIONED').detail).toContain('telemetry-service unreachable');
    expect(c.blockingGaps).toBe(1);
  });

  it('blocks an asset outside the pilot facility, and an empty scope', () => {
    expect(item(assessPilotCommissioning(PILOT, [asset({ facilityId: 'f2' })], TENANT), 'REGISTERED').status).toBe('GAP');
    expect(assessPilotCommissioning({ facilityId: 'f1', assetIds: [] }, [], TENANT).blockingGaps).toBe(1);
  });

  it('reports missing tenant policies as warnings with the conservative default', () => {
    const c = assessPilotCommissioning(PILOT, [asset()], { reviewPolicyApproved: false, fsmEnabled: false, postMaintenancePolicyApproved: false, contextPriorityPolicyApproved: false });
    expect(c.warnings).toBe(4);
    expect(item(c, 'REVIEW_POLICY').detail).toContain('human approval');
    expect(c.blockingGaps).toBe(0);
  });

  it('changes its hash when the configuration changes, not otherwise', () => {
    const a = assessPilotCommissioning(PILOT, [asset()], TENANT);
    expect(assessPilotCommissioning(PILOT, [asset()], TENANT).sha256).toBe(a.sha256);
    expect(assessPilotCommissioning(PILOT, [asset({ sensors: { points: [{ dataPointId: 'd1', externalRef: 'AHU/dp', parameterKey: 'ahu.dp', status: 'RECOMMISSIONING_REQUIRED' }] } })], TENANT).sha256).not.toBe(a.sha256);
    expect(assessPilotCommissioning({ facilityId: 'f1', assetIds: ['a1', 'a2'] }, [asset()], TENANT).sha256).not.toBe(a.sha256);
  });
});
