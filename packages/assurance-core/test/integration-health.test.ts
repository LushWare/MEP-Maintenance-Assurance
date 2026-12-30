import { assessIntegrationHealth, type IntegrationFacts } from '../src';

const AT = '2027-01-10T10:00:00.000Z';
function facts(over: Partial<IntegrationFacts> = {}): IntegrationFacts {
  return {
    at: AT,
    services: { 'asset-service': { reachable: true }, 'telemetry-service': { reachable: true }, 'monitoring-service': { reachable: true }, 'assurance-service': { reachable: true } },
    outbox: [{ source: 'telemetry-service', pending: 0, oldestPendingAt: null, failed: 0 }],
    telemetry: {
      gateways: [{ id: 'g1', serialNumber: 'GW-1', status: 'ONLINE', lastSeenAt: '2027-01-10T09:59:00Z', maxStaleAfterSeconds: 300, activePoints: 3 }],
      dataPoints: { active: 3, stale: [] },
      ingestion: { since: '2027-01-10T09:00:00Z', batches: 10, rejectedBatches: 0, partialBatches: 0, acceptedReadings: 30, rejectedReadings: 0, duplicateReadings: 2, messageRejections: 0 },
      mqtt: { configured: false, state: null, lastError: null, reconnects: 0, lastMessageAt: null },
    },
    monitoring: { intervalSeconds: 300, monitoredAssets: 2, evaluatedAssets: 2, lastEvaluatedAt: AT, lagging: [], openInstrumentationAnomalies: 0 },
    fsm: { enabled: true, failedRequests: 0, retryingRequests: 0, pendingApproval: 0, linksWithSyncFailures: 0, lastSyncedAt: AT },
    ...over,
  };
}
const comp = (h: ReturnType<typeof assessIntegrationHealth>, key: string) => h.components.find((c) => c.key === key)!;
const O = { outboxLagSeconds: 300 };

describe('integration health', () => {
  it('is OK when everything reports', () => {
    const h = assessIntegrationHealth(facts(), O);
    expect(h.status).toBe('OK');
    expect(h.components.every((c) => c.status === 'OK')).toBe(true);
  });

  it('a service that does not answer is DOWN and its facts are UNKNOWN, never OK', () => {
    const h = assessIntegrationHealth(facts({ services: { ...facts().services, 'telemetry-service': { reachable: false, error: 'ECONNREFUSED' } }, telemetry: null }), O);
    expect(h.status).toBe('DOWN');
    expect(comp(h, 'gateways').status).toBe('UNKNOWN');
    expect(comp(h, 'data-points').status).toBe('UNKNOWN');
  });

  it('a gateway is silent after the largest stale-after time of its points', () => {
    const t = facts().telemetry!;
    const silent = { ...t, gateways: [{ ...t.gateways[0]!, lastSeenAt: '2027-01-10T09:54:00Z' }, { id: 'g2', serialNumber: 'GW-2', status: 'ONLINE', lastSeenAt: AT, maxStaleAfterSeconds: 300, activePoints: 1 }] };
    const h = assessIntegrationHealth(facts({ telemetry: silent }), O);
    expect(comp(h, 'gateways').status).toBe('DEGRADED');
    expect(comp(h, 'gateways').issues[0]).toContain('GW-1');
    const all = { ...t, gateways: [{ ...t.gateways[0]!, status: 'OFFLINE' }] };
    expect(comp(assessIntegrationHealth(facts({ telemetry: all }), O), 'gateways').status).toBe('DOWN');
  });

  it('reports stale points, rejected batches and failed events', () => {
    const t = facts().telemetry!;
    const h = assessIntegrationHealth(facts({
      telemetry: { ...t, dataPoints: { active: 3, stale: [{ id: 'd', externalRef: 'AHU/dp', lastMeasuredAt: null, staleAfterSeconds: 300 }] }, ingestion: { ...t.ingestion, rejectedBatches: 1, rejectedReadings: 4 } },
      outbox: [{ source: 'monitoring-service', pending: 3, oldestPendingAt: '2027-01-10T09:50:00Z', failed: 1 }],
    }), O);
    expect(comp(h, 'data-points').status).toBe('DEGRADED');
    expect(comp(h, 'ingestion').issues).toHaveLength(2);
    expect(comp(h, 'events').issues).toEqual(expect.arrayContaining([expect.stringContaining('FAILED'), expect.stringContaining('pending')]));
    expect(h.status).toBe('DEGRADED');
  });

  it('flags lagging evaluation and FSM failures', () => {
    const h = assessIntegrationHealth(facts({
      monitoring: { ...facts().monitoring!, lagging: [{ assetId: 'a1', evaluatedAt: null }] },
      fsm: { ...facts().fsm!, failedRequests: 2 },
    }), O);
    expect(comp(h, 'evaluation').status).toBe('DEGRADED');
    expect(comp(h, 'fsm').issues[0]).toContain('2 work-order');
  });

  it('a configured MQTT broker that is not connected is DOWN', () => {
    const t = facts().telemetry!;
    const h = assessIntegrationHealth(facts({ telemetry: { ...t, mqtt: { configured: true, state: 'disconnected', lastError: 'ECONNREFUSED', reconnects: 4, lastMessageAt: null } } }), O);
    expect(comp(h, 'mqtt').status).toBe('DOWN');
  });

  it('lists the most recently silent gateways and points first (the list of points is capped at 20)', () => {
    const t = facts().telemetry!;
    const old = Array.from({ length: 25 }, (_, k) => ({ id: 'o' + k, externalRef: 'OLD/' + k, lastMeasuredAt: '2026-12-01T00:00:00Z', staleAfterSeconds: 60 }));
    const fresh = { id: 'n', externalRef: 'NEW/run_status', lastMeasuredAt: '2027-01-10T09:58:00Z', staleAfterSeconds: 60 };
    const never = { id: 'x', externalRef: 'NEVER/x', lastMeasuredAt: null, staleAfterSeconds: 60 };
    const gws = [
      { id: 'g1', serialNumber: 'GW-OLD', status: 'ONLINE', lastSeenAt: '2026-12-01T00:00:00Z', maxStaleAfterSeconds: 60, activePoints: 1 },
      { id: 'g2', serialNumber: 'GW-NEW', status: 'ONLINE', lastSeenAt: '2027-01-10T09:58:00Z', maxStaleAfterSeconds: 60, activePoints: 1 },
    ];
    const h = assessIntegrationHealth(facts({ telemetry: { ...t, gateways: gws, dataPoints: { active: 27, stale: [...old, never, fresh] } } }), O);
    expect(comp(h, 'data-points').issues[0]).toMatch(/^NEW\/run_status:/);
    expect(comp(h, 'data-points').issues).toHaveLength(20);
    expect(comp(h, 'gateways').issues[0]).toMatch(/^GW-NEW:/);
  });
});
