/** MQTT uplink contract (doc 20): topic scheme, status and acknowledgement messages. */
import * as fs from 'fs';
import * as path from 'path';
import {
  gatewayTopic, INGEST_TOPIC_FILTERS, isValidTopicSegment, parseGatewayTopic, sharedSubscription, validate,
  type GatewayStatusMessage, type TelemetryAck,
} from '../src';

const CONTENT = path.resolve(__dirname, '..', '..', '..', 'content');
const batch0 = JSON.parse(fs.readFileSync(path.join(CONTENT, 'examples/telemetry-batch.illustrative.json'), 'utf8'));

describe('topic scheme', () => {
  it('builds and parses the four gateway channels', () => {
    for (const channel of ['telemetry', 'status', 'ack', 'config'] as const) {
      const t = gatewayTopic('dev-company-0001', 'GW-0001', channel);
      expect(t).toBe(`hvactor/v1/dev-company-0001/GW-0001/${channel}`);
      expect(parseGatewayTopic(t)).toEqual({ companyId: 'dev-company-0001', gatewaySerial: 'GW-0001', channel });
    }
  });

  it('refuses ids that would widen an access-control entry or escape the hierarchy', () => {
    for (const bad of ['', '+', '#', 'a/b', '$SYS', 'GW 1', 'a+b', '-leading-dash']) {
      expect(isValidTopicSegment(bad)).toBe(false);
      expect(() => gatewayTopic(bad, 'GW-0001', 'telemetry')).toThrow();
      expect(() => gatewayTopic('dev-company-0001', bad, 'telemetry')).toThrow();
    }
  });

  it('parses only exact gateway topics', () => {
    for (const t of [
      'hvactor/v1/c1/GW-0001', // too short
      'hvactor/v1/c1/GW-0001/telemetry/extra', // too long
      'hvactor/v2/c1/GW-0001/telemetry', // other version
      'other/v1/c1/GW-0001/telemetry',
      'hvactor/v1/c1/GW-0001/commands', // unknown channel
      'hvactor/v1/+/GW-0001/telemetry', // wildcard, never a real topic
    ]) expect(parseGatewayTopic(t)).toBeNull();
  });

  it('shares the ingest subscriptions across replicas', () => {
    expect(sharedSubscription('telemetry-ingest', INGEST_TOPIC_FILTERS.telemetry)).toBe('$share/telemetry-ingest/hvactor/v1/+/+/telemetry');
    expect(() => sharedSubscription('a/b', INGEST_TOPIC_FILTERS.telemetry)).toThrow();
  });
});

describe('telemetry batch is transport-independent', () => {
  it('the illustrative batch is valid as an MQTT payload unchanged', () => {
    expect(validate('telemetryBatch', batch0)).toEqual({ valid: true, errors: [] });
  });
});

describe('gateway status message', () => {
  const online: GatewayStatusMessage = { schema: 'hvactor.gateway.status/v1', gatewayId: 'GW-0001', state: 'ONLINE', reason: 'CONNECTED', at: '2026-12-28T10:00:00Z', agentVersion: 'sim-0.1.0' };
  it('accepts ONLINE and a will without a timestamp', () => {
    expect(validate('gatewayStatus', online).valid).toBe(true);
    expect(validate('gatewayStatus', { schema: 'hvactor.gateway.status/v1', gatewayId: 'GW-0001', state: 'OFFLINE', reason: 'CONNECTION_LOST' }).valid).toBe(true);
  });
  it('rejects unknown states, extra fields and a missing gateway', () => {
    expect(validate('gatewayStatus', { ...online, state: 'SLEEPING' }).valid).toBe(false);
    expect(validate('gatewayStatus', { ...online, command: 'reboot' }).valid).toBe(false);
    const { gatewayId: _g, ...noGateway } = online;
    expect(validate('gatewayStatus', noGateway).valid).toBe(false);
  });
});

describe('telemetry acknowledgement', () => {
  const ok: TelemetryAck = {
    schema: 'hvactor.telemetry.ack/v1', gatewayId: 'GW-0001', batchId: '0f8fad5b-d9cb-469f-a165-70867728950e', status: 'ACCEPTED',
    replay: false, accepted: 3, rejected: 0, duplicates: 0, receivedAt: '2026-12-28T10:00:01Z',
  };
  it('accepts a success and a refusal without a batch id', () => {
    expect(validate('telemetryAck', ok).valid).toBe(true);
    const refused: TelemetryAck = { schema: 'hvactor.telemetry.ack/v1', gatewayId: 'GW-0001', batchId: null, status: 'REJECTED', receivedAt: ok.receivedAt, error: { code: 'INVALID_JSON', message: 'Unexpected token' } };
    expect(validate('telemetryAck', refused).valid).toBe(true);
  });
  it('rejects unknown rejection codes and statuses', () => {
    expect(validate('telemetryAck', { ...ok, status: 'MAYBE' }).valid).toBe(false);
    expect(validate('telemetryAck', { ...ok, status: 'REJECTED', error: { code: 'WHATEVER', message: 'x' } }).valid).toBe(false);
  });
});
