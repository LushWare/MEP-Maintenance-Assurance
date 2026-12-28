/** Simulator behaviour that does not need a broker: batches, buffering, signals, will. */
import { validate } from '@tscrm/assurance-contracts';
import { SimulatedGateway } from '../src/gateway';
import { sample, type PointSpec } from '../src/signals';

const points: PointSpec[] = [
  { ref: 'AHU-SIM/supply_air_temp', valueType: 'NUMBER', unit: 'degC', signal: { kind: 'sine', mean: 14, amplitude: 1, periodSeconds: 600, noise: 0.1 } },
  { ref: 'AHU-SIM/supply_fan_run_status', valueType: 'BOOLEAN', unit: 'bool', signal: { kind: 'constant', value: true } },
];
const gw = () => new SimulatedGateway({ brokerUrl: 'mqtts://127.0.0.1:1', companyId: 'dev-company-0001', serial: 'GW-SIM-T', credential: 'c', points, samplesPerBatch: 2 });

describe('simulated gateway (offline)', () => {
  it('groups samples into contract-valid batches', () => {
    const g = gw();
    expect(g.sampleOnce(new Date('2026-12-28T10:00:00Z'))).toBeNull();
    const b = g.sampleOnce(new Date('2026-12-28T10:00:05Z'))!;
    expect(b.readings).toHaveLength(4);
    expect(validate('telemetryBatch', b)).toEqual({ valid: true, errors: [] });
    expect(b.gatewayId).toBe('GW-SIM-T');
  });

  it('keeps batches made while disconnected in the buffer, marked buffered', () => {
    const g = gw();
    for (let i = 0; i < 6; i++) g.sampleOnce(new Date(Date.UTC(2026, 11, 28, 10, 0, i)));
    expect(g.buffer).toHaveLength(3);
    expect(g.buffer.every((b) => b.buffered)).toBe(true);
    expect(g.stats.batchesCreatedOffline).toBe(3);
    expect(new Set(g.buffer.map((b) => b.batchId)).size).toBe(3);
  });

  it('uses its own topics and registers a retained OFFLINE will', () => {
    const o = gw().clientOptions();
    expect(o.clientId).toBe('GW-SIM-T');
    expect(o.username).toBe('GW-SIM-T');
    expect(o.will?.topic).toBe('hvactor/v1/dev-company-0001/GW-SIM-T/status');
    expect(o.will?.retain).toBe(true);
    const will = JSON.parse(String(o.will?.payload));
    expect(validate('gatewayStatus', will).valid).toBe(true);
    expect(will).toMatchObject({ state: 'OFFLINE', reason: 'CONNECTION_LOST' });
  });

  it('produces deterministic synthetic signals', () => {
    const at = new Date('2026-12-28T10:00:00Z');
    expect(sample(points[0]!, at, at)).toBe(sample(points[0]!, at, at));
    expect(sample({ ref: 'x', valueType: 'NUMBER', signal: { kind: 'ramp', start: 100, perHour: 10 } }, new Date(at.getTime() + 1_800_000), at)).toBe(105);
    expect(typeof sample({ ref: 'x', valueType: 'BOOLEAN', signal: { kind: 'toggle', periodSeconds: 60 } }, at, at)).toBe('boolean');
  });
});
