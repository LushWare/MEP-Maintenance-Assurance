/** MQTT message handling (doc 20 §5) with the database and ingestion core mocked. */
import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { TelemetryMessageHandler } from '../src/mqtt/telemetry-message.handler';
import { gatewayAccountCommands, gatewayAcls } from '../src/mqtt/broker-admin.service';
import { loadMqttConfig } from '../src/mqtt/mqtt.config';

const C = 'dev-company-0001';
const SERIAL = 'GW-SIM-0001';
const TOPIC = `hvactor/v1/${C}/${SERIAL}/telemetry`;
const STATUS_TOPIC = `hvactor/v1/${C}/${SERIAL}/status`;
const BATCH_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

const batch = (over: Record<string, unknown> = {}) => ({
  schema: 'hvactor.telemetry.batch/v1', gatewayId: SERIAL, batchId: BATCH_ID, sentAt: '2026-12-28T10:00:00Z',
  readings: [{ dataPointId: 'AHU-01/supply_air_temp', measuredAt: '2026-12-28T09:59:00Z', value: 14.2, unit: 'degC' }],
  ...over,
});
const buf = (x: unknown) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x));

function setup(gateway: Record<string, unknown> | null = { id: 'g1', companyId: C, serialNumber: SERIAL, status: 'ONLINE', mqttAccount: { status: 'ACTIVE' } }) {
  const rejections: Record<string, unknown>[] = [];
  const statusEvents: Record<string, unknown>[] = [];
  const gatewayUpdates: Record<string, unknown>[] = [];
  const tx = {
    gateway: { update: jest.fn(async (a: { data: Record<string, unknown> }) => { gatewayUpdates.push(a.data); return {}; }) },
    deviceStatusEvent: { create: jest.fn(async (a: { data: Record<string, unknown> }) => { statusEvents.push(a.data); return {}; }) },
  };
  const prisma = {
    gateway: { findUnique: jest.fn(async () => gateway) },
    telemetryMessageRejection: { create: jest.fn(async (a: { data: Record<string, unknown> }) => { rejections.push(a.data); return a.data; }) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const ingest = {
    ingestBatch: jest.fn(async (_gw: unknown, b: { batchId: string }, transport: string) => ({
      batchId: b.batchId, transport, status: 'ACCEPTED', replay: false, accepted: 1, rejected: 0, duplicates: 0, rejections: [],
    })),
  };
  const handler = new TelemetryMessageHandler(prisma as never, ingest as never, { maxPayloadBytes: 10_000 } as never);
  return { handler, prisma, ingest, rejections, statusEvents, gatewayUpdates };
}

describe('telemetry messages', () => {
  it('ingests a valid batch over MQTT and acknowledges it on the gateway ack topic', async () => {
    const t = setup();
    const r = await t.handler.handle(TOPIC, buf(batch()));
    expect(t.ingest.ingestBatch).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1' }), expect.objectContaining({ batchId: BATCH_ID }), 'MQTT');
    expect(r.outcome).toMatchObject({ kind: 'telemetry', status: 'ACCEPTED', replay: false });
    expect(r.ack?.topic).toBe(`hvactor/v1/${C}/${SERIAL}/ack`);
    expect(r.ack?.message).toMatchObject({ schema: 'hvactor.telemetry.ack/v1', batchId: BATCH_ID, status: 'ACCEPTED', accepted: 1 });
    expect(t.rejections).toHaveLength(0);
  });

  const refused: [string, () => ReturnType<typeof setup>, string | Buffer, string][] = [
    ['invalid JSON', () => setup(), '{"schema": "hvactor.telemetry.batch/v1",', 'INVALID_JSON'],
    ['a contract violation', () => setup(), JSON.stringify(batch({ readings: [] })), 'SCHEMA_INVALID'],
    ['an extra field', () => setup(), JSON.stringify(batch({ command: 'reboot' })), 'SCHEMA_INVALID'],
    ['a payload naming another gateway', () => setup(), JSON.stringify(batch({ gatewayId: 'GW-OTHER' })), 'GATEWAY_MISMATCH'],
    ['an unknown gateway', () => setup(null), JSON.stringify(batch()), 'UNKNOWN_GATEWAY'],
    ['a gateway of another company', () => setup({ id: 'g1', companyId: 'other-co', serialNumber: SERIAL, status: 'ONLINE', mqttAccount: { status: 'ACTIVE' } }), JSON.stringify(batch()), 'TENANT_MISMATCH'],
    ['a retired gateway', () => setup({ id: 'g1', companyId: C, serialNumber: SERIAL, status: 'RETIRED', mqttAccount: { status: 'ACTIVE' } }), JSON.stringify(batch()), 'GATEWAY_RETIRED'],
    ['a gateway with MQTT disabled', () => setup({ id: 'g1', companyId: C, serialNumber: SERIAL, status: 'ONLINE', mqttAccount: { status: 'DISABLED' } }), JSON.stringify(batch()), 'MQTT_NOT_ENABLED'],
    ['a gateway never enabled for MQTT', () => setup({ id: 'g1', companyId: C, serialNumber: SERIAL, status: 'ONLINE', mqttAccount: null }), JSON.stringify(batch()), 'MQTT_NOT_ENABLED'],
    ['an oversized payload', () => setup(), Buffer.alloc(10_001, 32), 'PAYLOAD_TOO_LARGE'],
  ];
  it.each(refused)('refuses %s, records it and acknowledges REJECTED', async (_name, make, payload, code) => {
    const t = make();
    const p = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    const r = await t.handler.handle(TOPIC, p);
    expect(r.outcome).toMatchObject({ kind: 'rejected', code });
    expect(t.ingest.ingestBatch).not.toHaveBeenCalled();
    expect(t.rejections).toHaveLength(1);
    expect(t.rejections[0]).toMatchObject({ transport: 'MQTT', topic: TOPIC, reasonCode: code, payloadBytes: p.length, payloadSha256: createHash('sha256').update(p).digest('hex') });
    expect(r.ack?.topic).toBe(`hvactor/v1/${C}/${SERIAL}/ack`);
    expect(r.ack?.message).toMatchObject({ status: 'REJECTED', error: { code } });
  });

  it('keeps the batch id in the ack when it could be read', async () => {
    const t = setup();
    const r = await t.handler.handle(TOPIC, buf(batch({ gatewayId: 'GW-OTHER' })));
    expect(r.ack?.message.batchId).toBe(BATCH_ID);
  });

  it('records tenant rejections under the real owner of the gateway', async () => {
    const t = setup({ id: 'g1', companyId: 'other-co', serialNumber: SERIAL, status: 'ONLINE', mqttAccount: { status: 'ACTIVE' } });
    await t.handler.handle(TOPIC, buf(batch()));
    expect(t.rejections[0]).toMatchObject({ companyId: 'other-co', gatewayId: 'g1' });
  });

  it('refuses topics outside the uplink and does not acknowledge them', async () => {
    const t = setup();
    for (const topic of [`hvactor/v1/${C}/${SERIAL}/ack`, `hvactor/v1/${C}/${SERIAL}`, 'something/else']) {
      const r = await t.handler.handle(topic, buf(batch()));
      expect(r.outcome).toMatchObject({ kind: 'rejected', code: 'INVALID_TOPIC' });
      expect(r.ack).toBeUndefined();
    }
  });

  it('turns a 4xx from the ingestion core into a recorded rejection', async () => {
    const t = setup();
    t.ingest.ingestBatch.mockRejectedValueOnce(new BadRequestException('bad'));
    const r = await t.handler.handle(TOPIC, buf(batch()));
    expect(r.outcome).toMatchObject({ kind: 'rejected' });
    expect(t.rejections).toHaveLength(1);
  });

  it('lets infrastructure failures through so the message is retried, not acknowledged', async () => {
    const t = setup();
    t.prisma.gateway.findUnique.mockRejectedValueOnce(new Error('connection refused'));
    await expect(t.handler.handle(TOPIC, buf(batch()))).rejects.toThrow('connection refused');
    expect(t.rejections).toHaveLength(0);
  });
});

describe('status messages', () => {
  const online = { schema: 'hvactor.gateway.status/v1', gatewayId: SERIAL, state: 'ONLINE', reason: 'CONNECTED', agentVersion: 'sim-0.1.0' };

  it('records a transition once, and ignores the retained copy redelivered later', async () => {
    const t = setup({ id: 'g1', companyId: C, serialNumber: SERIAL, status: 'OFFLINE', mqttAccount: { status: 'ACTIVE' } });
    const r = await t.handler.handle(STATUS_TOPIC, buf(online));
    expect(r.outcome).toEqual({ kind: 'status', transition: true, gatewayId: 'g1', state: 'ONLINE' });
    expect(t.statusEvents[0]).toMatchObject({ gatewayId: 'g1', status: 'GATEWAY_ONLINE', reason: 'CONNECTED' });
    expect(t.gatewayUpdates[0]).toMatchObject({ status: 'ONLINE', agentVersion: 'sim-0.1.0' });
    expect(r.ack).toBeUndefined();

    const same = setup({ id: 'g1', companyId: C, serialNumber: SERIAL, status: 'ONLINE', mqttAccount: { status: 'ACTIVE' } });
    const again = await same.handler.handle(STATUS_TOPIC, buf(online));
    expect(again.outcome).toMatchObject({ transition: false });
    expect(same.statusEvents).toHaveLength(0);
  });

  it('records the broker-published will as OFFLINE', async () => {
    const t = setup();
    await t.handler.handle(STATUS_TOPIC, buf({ schema: 'hvactor.gateway.status/v1', gatewayId: SERIAL, state: 'OFFLINE', reason: 'CONNECTION_LOST' }));
    expect(t.statusEvents[0]).toMatchObject({ status: 'GATEWAY_OFFLINE', reason: 'CONNECTION_LOST' });
  });

  it('refuses a status message for another gateway, without an ack', async () => {
    const t = setup();
    const r = await t.handler.handle(STATUS_TOPIC, buf({ ...online, gatewayId: 'GW-OTHER' }));
    expect(r.outcome).toMatchObject({ kind: 'rejected', code: 'GATEWAY_MISMATCH' });
    expect(r.ack).toBeUndefined();
    expect(t.statusEvents).toHaveLength(0);
  });

  it('ignores an empty retained message (status cleared)', async () => {
    const t = setup();
    expect((await t.handler.handle(STATUS_TOPIC, Buffer.alloc(0))).outcome).toMatchObject({ kind: 'ignored' });
  });
});

describe('broker access control for a gateway', () => {
  it('allows only its own uplink topics and its own downlink subscriptions', () => {
    expect(gatewayAcls(C, SERIAL)).toEqual([
      { acltype: 'publishClientSend', topic: `hvactor/v1/${C}/${SERIAL}/telemetry`, priority: 0, allow: true },
      { acltype: 'publishClientSend', topic: `hvactor/v1/${C}/${SERIAL}/status`, priority: 0, allow: true },
      { acltype: 'subscribeLiteral', topic: `hvactor/v1/${C}/${SERIAL}/ack`, priority: 0, allow: true },
      { acltype: 'subscribeLiteral', topic: `hvactor/v1/${C}/${SERIAL}/config`, priority: 0, allow: true },
    ]);
  });
  it('cannot be built from ids containing wildcards', () => {
    expect(() => gatewayAcls('+', SERIAL)).toThrow();
    expect(() => gatewayAcls(C, '#')).toThrow();
  });
  it('binds the account to the serial as client id, and resets an existing account', () => {
    const [, , create] = gatewayAccountCommands(C, SERIAL, 'secret', false);
    expect(create).toEqual([expect.objectContaining({ command: 'createClient', username: SERIAL, clientid: SERIAL, password: 'secret', roles: [{ rolename: `hvactor-gw-${SERIAL}` }] })]);
    const [, , reset] = gatewayAccountCommands(C, SERIAL, 'secret2', true);
    expect(reset!.map((c) => c.command)).toEqual(['setClientPassword', 'setClientId', 'addClientRole', 'enableClient']);
  });
});

describe('MQTT configuration', () => {
  const base = { MQTT_INGEST_USERNAME: 'u', MQTT_INGEST_PASSWORD: 'p' };
  it('is off without MQTT_URL (HTTPS-only, as before)', () => {
    expect(loadMqttConfig({}, false, 4002)).toBeNull();
  });
  it('uses a plain (broker-queued) subscription unless a share group is set', () => {
    expect(loadMqttConfig({ ...base, MQTT_URL: 'mqtts://h:8883' }, false, 4002)!.shareGroup).toBeNull();
    expect(loadMqttConfig({ ...base, MQTT_URL: 'mqtts://h:8883', MQTT_SHARE_GROUP: 'telemetry-ingest' }, false, 4002)!.shareGroup).toBe('telemetry-ingest');
    expect(() => loadMqttConfig({ ...base, MQTT_URL: 'mqtts://h:8883', MQTT_SHARE_GROUP: 'a/b' }, false, 4002)).toThrow(/MQTT_SHARE_GROUP/);
  });
  it('requires TLS; plain MQTT only outside production with an explicit opt-in', () => {
    expect(() => loadMqttConfig({ ...base, MQTT_URL: 'mqtt://127.0.0.1:1883' }, false, 4002)).toThrow(/mqtts/);
    expect(loadMqttConfig({ ...base, MQTT_URL: 'mqtt://127.0.0.1:1883', MQTT_ALLOW_INSECURE: 'true' }, false, 4002)).not.toBeNull();
    expect(() => loadMqttConfig({ ...base, MQTT_URL: 'mqtt://127.0.0.1:1883', MQTT_ALLOW_INSECURE: 'true' }, true, 4002)).toThrow(/mqtts/);
  });
  it('requires the ingest account and refuses a half-configured provisioner', () => {
    expect(() => loadMqttConfig({ MQTT_URL: 'mqtts://h:8883' }, false, 4002)).toThrow(/MQTT_INGEST_USERNAME/);
    expect(() => loadMqttConfig({ ...base, MQTT_URL: 'mqtts://h:8883', MQTT_ADMIN_USERNAME: 'a' }, false, 4002)).toThrow(/MQTT_ADMIN/);
  });
});

describe('poison messages', () => {
  it('classifies database outages as infrastructure, everything else not', () => {
    const { isInfrastructureError } = jest.requireActual('../src/mqtt/mqtt-ingestion.service');
    expect(isInfrastructureError(Object.assign(new Error('x'), { name: 'PrismaClientInitializationError' }))).toBe(true);
    expect(isInfrastructureError(Object.assign(new Error("Can't reach database server"), { code: 'P1001' }))).toBe(true);
    expect(isInfrastructureError(new Error('connect ECONNREFUSED 127.0.0.1:54322'))).toBe(true);
    expect(isInfrastructureError(new Error('Invalid hvactor.assurance.TelemetryReceived.v1 event'))).toBe(false);
    expect(isInfrastructureError(new TypeError("Cannot read properties of undefined"))).toBe(false);
  });

  it('gives up a message as PROCESSING_FAILED, records it and acknowledges REJECTED with its batch id', async () => {
    const t = setup();
    const r = await t.handler.failed(TOPIC, buf(batch()), new Error('bug'));
    expect(r.outcome).toMatchObject({ kind: 'rejected', code: 'PROCESSING_FAILED' });
    expect(t.rejections[0]).toMatchObject({ reasonCode: 'PROCESSING_FAILED', gatewayId: 'g1', companyId: C, batchId: BATCH_ID });
    expect(r.ack?.message).toMatchObject({ status: 'REJECTED', batchId: BATCH_ID, error: { code: 'PROCESSING_FAILED' } });
  });
});

describe('rejection attribution', () => {
  it('attributes a refusal found before the gateway lookup to the topic gateway of the same company', async () => {
    const t = setup();
    await t.handler.handle(TOPIC, buf('not json'));
    expect(t.rejections[0]).toMatchObject({ reasonCode: 'INVALID_JSON', gatewayId: 'g1', companyId: C });
  });
  it('never attributes it to a gateway of another company', async () => {
    const t = setup({ id: 'g1', companyId: 'other-co', serialNumber: SERIAL, status: 'ONLINE', mqttAccount: { status: 'ACTIVE' } });
    await t.handler.handle(TOPIC, buf('not json'));
    expect(t.rejections[0]).toMatchObject({ reasonCode: 'INVALID_JSON', gatewayId: null, companyId: null });
  });
});
