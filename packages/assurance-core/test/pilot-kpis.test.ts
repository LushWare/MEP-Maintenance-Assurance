import { computePilotKpis, nearestRankPercentile, type KpiFacts } from '../src';

function facts(over: Partial<KpiFacts> = {}): KpiFacts {
  return {
    window: { from: '2027-01-01T00:00:00Z', to: '2027-01-02T00:00:00Z' },
    classification: 'SIMULATED',
    telemetry: {
      points: [{ dataPointId: 'd1', externalRef: 'AHU/dp', samplingIntervalSeconds: 60, mappedSeconds: 6000, received: 90, good: 85, uncertain: 2, bad: 3 }],
      latencyMs: [10, 20, 30, 40, 1000],
      gateways: [{ id: 'g', serialNumber: 'GW', mqtt: true, onlineSeconds: 900, observedSeconds: 1000, disconnections: 1 }],
    },
    monitoring: { anomalies: { equipment: 3, instrumentation: 1, reviewed: 4, confirmed: 3, falsePositives: 1 }, detectionLatencySeconds: [30, 40], alerts: { raised: 4, acknowledged: 2, ackSeconds: [60, 120] }, recurrences: 1, maintainedAnomalies: 2 },
    assurance: {
      recommendations: { approved: 4, withWorkOrder: 3, duplicateWorkOrders: 0 },
      automaticRequests: { created: 3, failed: 1 },
      inspections: { issued: 4, submitted: 3, evidenceComplete: 2 },
      sync: { batches: 2, items: 10, applied: 7, replayed: 1, rejected: 0, conflicts: 2 },
      records: { workCompleted: 3, withPrePost: 2, withSufficientEvidence: 2, finalized: 2, finalizedWithCompleteEvidence: 2 },
      outcomes: { SUCCESSFUL: 1, PARTIALLY_SUCCESSFUL: 1, INCONCLUSIVE: 1 },
      verificationSeconds: [5, 9],
    },
    ...over,
  };
}
const kpi = (ks: ReturnType<typeof computePilotKpis>, key: string) => ks.find((k) => k.key === key)!;

describe('pilot KPIs', () => {
  it('counts ratios with numerator and denominator, and the data classification', () => {
    const k = computePilotKpis(facts());
    expect(kpi(k, 'TELEMETRY_COMPLETENESS')).toMatchObject({ status: 'MEASURED', numerator: 90, denominator: 100, value: 0.9, classification: 'SIMULATED' });
    expect(kpi(k, 'TELEMETRY_AVAILABILITY').value).toBe(0.87);
    expect(kpi(k, 'DATA_QUALITY_ERROR_RATE').value).toBeCloseTo(3 / 90, 4);
    expect(kpi(k, 'GATEWAY_UPTIME').value).toBe(0.9);
    expect(kpi(k, 'FALSE_POSITIVE_RATE').value).toBe(0.25);
    expect(kpi(k, 'OFFLINE_SYNC_SUCCESS').value).toBe(0.8);
    expect(kpi(k, 'OUTCOME_SUCCESSFUL')).toMatchObject({ numerator: 1, denominator: 3 });
    expect(kpi(k, 'RECURRENCE_FREQUENCY').value).toBe(0.5);
  });

  it('reports NOT_MEASURED with a reason instead of a number when there is no data', () => {
    const k = computePilotKpis(facts({
      telemetry: { points: [{ dataPointId: 'd1', externalRef: 'x', samplingIntervalSeconds: null, mappedSeconds: 100, received: 5, good: 5, uncertain: 0, bad: 0 }], latencyMs: [], gateways: [{ id: 'g', serialNumber: 'GW', mqtt: false, onlineSeconds: null, observedSeconds: 100, disconnections: 0 }] },
    }));
    expect(kpi(k, 'TELEMETRY_COMPLETENESS')).toMatchObject({ status: 'NOT_MEASURED', value: null });
    expect(kpi(k, 'TELEMETRY_COMPLETENESS').reason).toContain('sampling interval');
    expect(kpi(k, 'GATEWAY_UPTIME').reason).toContain('MQTT');
    expect(kpi(k, 'DELIVERY_LATENCY_P95').status).toBe('NOT_MEASURED');
    expect(kpi(k, 'MISSED_CONDITIONS').status).toBe('NOT_MEASURED');
  });

  it('never reports completeness above 1: a point counts at most its expected readings (DEF-008)', () => {
    const k = computePilotKpis(facts({
      telemetry: { points: [
        { dataPointId: 'fast', externalRef: 'a', samplingIntervalSeconds: 10, mappedSeconds: 100, received: 25, good: 25, uncertain: 0, bad: 0 },
        { dataPointId: 'silent', externalRef: 'b', samplingIntervalSeconds: 10, mappedSeconds: 100, received: 0, good: 0, uncertain: 0, bad: 0 },
      ], latencyMs: [], gateways: [] },
    }));
    expect(kpi(k, 'TELEMETRY_COMPLETENESS')).toMatchObject({ numerator: 10, denominator: 20, value: 0.5 });
    expect(kpi(k, 'TELEMETRY_AVAILABILITY').value).toBe(0.5);
    expect(kpi(k, 'DATA_QUALITY_ERROR_RATE')).toMatchObject({ numerator: 0, denominator: 25 });
  });

  it('marks every KPI of an unreachable source as not measured', () => {
    const k = computePilotKpis(facts({ telemetry: null, monitoring: null, assurance: null }));
    expect(k.every((x) => x.status === 'NOT_MEASURED')).toBe(true);
  });

  it('compares with targets only when people agreed them', () => {
    const k = computePilotKpis(facts(), { TELEMETRY_COMPLETENESS: { target: 0.95, comparator: 'GTE', agreedBy: 'pilot steering group' }, FALSE_POSITIVE_RATE: { target: 0.3, comparator: 'LTE' } });
    expect(kpi(k, 'TELEMETRY_COMPLETENESS').target).toMatchObject({ met: false, agreedBy: 'pilot steering group' });
    expect(kpi(k, 'FALSE_POSITIVE_RATE').target?.met).toBe(true);
    expect(kpi(k, 'DATA_QUALITY_ERROR_RATE').target).toBeNull();
  });

  it('computes nearest-rank percentiles', () => {
    expect(nearestRankPercentile([10, 20, 30, 40, 1000], 50)).toBe(30);
    expect(nearestRankPercentile([10, 20, 30, 40, 1000], 95)).toBe(1000);
    expect(nearestRankPercentile([], 50)).toBeNull();
  });
});
