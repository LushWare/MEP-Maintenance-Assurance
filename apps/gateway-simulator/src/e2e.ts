/**
 * Milestone 1 end-to-end verification against the running stack (doc 20 §8):
 *
 *   Gateway simulator -> Mosquitto (TLS, dynsec ACLs) -> telemetry-service MQTT ingestion
 *   -> validated, quality-assessed telemetry in Postgres -> acknowledgement back to the gateway
 *
 * Needs: local Supabase, the services (pnpm dev), the broker (pnpm mqtt:setup) and seeded dev
 * users (pnpm seed:dev). It provisions fresh gateways GW-SIM-<run>-A/B/C in the facility of the
 * first asset and maps three of A's points to that asset. Local development only.
 *
 *   pnpm mqtt:e2e [--skip-outage]
 *
 * The broker-outage check stops and restarts the `mqtt` container with docker compose.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import mqtt from 'mqtt';
import type { TelemetryAck } from '@tscrm/assurance-contracts';
import { ApiClient, docker, findDocker, loadEnv, readCa, repoRoot } from './env';
import { SimulatedGateway } from './gateway';
import type { PointSpec } from './signals';

const { values: args } = parseArgs({ options: { 'skip-outage': { type: 'boolean', default: false } } });
const env = loadEnv();
const results: { name: string; ok: boolean; detail: string }[] = [];
const log = (m: string) => console.log(`  ${m}`);
async function check(name: string, fn: () => Promise<string | void>): Promise<boolean> {
  try {
    const detail = (await fn()) ?? '';
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ''}`);
    return true;
  } catch (e) {
    results.push({ name, ok: false, detail: (e as Error).message });
    console.log(`FAIL  ${name}: ${(e as Error).message}`);
    return false;
  }
}
const expect = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(300);
  }
}

// Synthetic test signals (not equipment values), see signals.ts.
const POINTS: (PointSpec & { parameterKey: string })[] = [
  { ref: 'AHU-SIM/supply_air_temp', valueType: 'NUMBER', unit: 'degC', parameterKey: 'ahu.supply_air.temperature', signal: { kind: 'sine', mean: 14, amplitude: 1.5, periodSeconds: 600, noise: 0.2 } },
  { ref: 'AHU-SIM/final_filter_dp', valueType: 'NUMBER', unit: 'Pa', parameterKey: 'ahu.final_filter.dp', signal: { kind: 'ramp', start: 150, perHour: 2 } },
  { ref: 'AHU-SIM/supply_fan_run_status', valueType: 'BOOLEAN', unit: 'bool', parameterKey: 'ahu.supply_fan.run_status', signal: { kind: 'constant', value: true } },
];

interface Provisioned { gateway: { id: string; serialNumber: string; companyId: string }; credential: string; mqtt?: { url: string; topics: Record<string, string> } | { error: string } }
interface GatewayDetail { id: string; status: string; batches: { batchId: string; transport: string; status: string; accepted: number }[]; mqttAccount: { status: string } | null }
interface Rejection { reasonCode: string; batchId: string | null; topic: string; gatewayId: string | null }

async function main(): Promise<number> {
  const brokerUrl = env.MQTT_PUBLIC_URL ?? env.MQTT_URL;
  if (!brokerUrl) throw new Error('MQTT_URL is not set: run pnpm mqtt:setup first');
  const ca = readCa(env.MQTT_CA_FILE);
  const api = new ApiClient(env);
  await api.signIn('admin@mep.local', env.DEV_USER_PASSWORD ?? '');
  const run = Date.now().toString(36).toUpperCase();
  console.log(`\nMilestone 1 MQTT end-to-end run ${run}  broker ${brokerUrl}\n`);

  // ------------------------------------------------------------ provisioning
  const assets = await api.call<{ id: string; assetTag: string }[]>('GET', '/api/asset/v1/assets');
  expect(assets.length, 'no assets: create one (smoke test) before running the e2e');
  const asset = await api.call<{ id: string; facilityId?: string; facility?: { id: string } }>('GET', `/api/asset/v1/assets/${assets[0]!.id}`);
  const facilityId = asset.facilityId ?? asset.facility?.id;
  expect(facilityId, 'asset has no facility');
  const provision = (suffix: string, withMqtt: boolean) =>
    api.call<Provisioned>('POST', '/api/telemetry/v1/gateways', { facilityId, serialNumber: `GW-SIM-${run}-${suffix}`, name: `Simulator ${suffix} (e2e ${run})`, mqtt: withMqtt });
  let A!: Provisioned, B!: Provisioned, C!: Provisioned;
  await check('provision gateways A and B with MQTT, C HTTPS-only', async () => {
    [A, B, C] = [await provision('A', true), await provision('B', true), await provision('C', false)];
    for (const g of [A, B]) expect(g.mqtt && 'url' in g.mqtt, `MQTT not enabled for ${g.gateway.serialNumber}: ${JSON.stringify(g.mqtt)}`);
    expect(!C.mqtt, 'C should have no MQTT account');
    return `${A.gateway.serialNumber}, ${B.gateway.serialNumber}, ${C.gateway.serialNumber}; topics ${(A.mqtt as { topics: Record<string, string> }).topics.telemetry}`;
  });
  await check('create and map A\'s data points to asset parameters', async () => {
    for (const p of POINTS) {
      const dp = await api.call<{ id: string }>('POST', `/api/telemetry/v1/gateways/${A.gateway.id}/data-points`, { externalRef: p.ref, source: 'SENSOR', valueType: p.valueType, unit: p.unit, staleAfterSeconds: 600 });
      await api.call('POST', `/api/telemetry/v1/data-points/${dp.id}/mappings`, { assetId: asset.id, parameterKey: p.parameterKey });
    }
    return `${POINTS.length} points -> asset ${assets[0]!.assetTag}`;
  });
  const simDir = path.join(repoRoot(), '.data', 'simulator');
  mkdirSync(simDir, { recursive: true });
  const profileFile = path.join(simDir, `${A.gateway.serialNumber}.json`);
  writeFileSync(profileFile, JSON.stringify({ companyId: A.gateway.companyId, serial: A.gateway.serialNumber, credential: A.credential, points: POINTS.map(({ parameterKey: _k, ...p }) => p) }, null, 2));
  log(`simulator profile for manual runs: ${profileFile}`);

  const company = A.gateway.companyId;
  const gwOpts = (p: Provisioned, over: Partial<ConstructorParameters<typeof SimulatedGateway>[0]> = {}) => ({
    brokerUrl, ca, companyId: company, serial: p.gateway.serialNumber, credential: p.credential, points: POINTS, ...over,
  });
  const detail = (p: Provisioned) => api.call<GatewayDetail>('GET', `/api/telemetry/v1/gateways/${p.gateway.id}`);
  const rejections = (p: Provisioned) => api.call<Rejection[]>('GET', `/api/telemetry/v1/telemetry/rejections?gatewayId=${p.gateway.id}`);

  // ------------------------------------------------------------ happy path
  const a = new SimulatedGateway(gwOpts(A));
  await check('gateway A connects over TLS with its credential; status ONLINE recorded', async () => {
    await a.connect();
    await until('gateway A ONLINE', async () => (await detail(A)).status === 'ONLINE');
    return 'retained ONLINE on the status topic -> gateways.status';
  });
  let first!: TelemetryAck;
  const batch1 = a.makeBatch([]);
  await check('valid batch: published, ingested, acknowledged ACCEPTED', async () => {
    const now = new Date();
    for (let i = 2; i >= 0; i--) a.sampleOnce(new Date(now.getTime() - i * 1000));
    const sent = a.batches.slice(-3);
    const acks = await Promise.all(sent.map((b) => a.waitForAck(b.batchId)));
    expect(acks.every((x) => x.status === 'ACCEPTED' && x.accepted === POINTS.length && !x.replay), `acks: ${JSON.stringify(acks)}`);
    first = acks[0]!;
    Object.assign(batch1, sent[0]);
    return `${sent.length} batches x ${POINTS.length} readings, ack accepted=${first.accepted}`;
  });
  await check('stored telemetry is validated, mapped and GOOD quality; batch recorded with transport MQTT', async () => {
    const d = await detail(A);
    const mine = d.batches.filter((b) => a.batches.some((x) => x.batchId === b.batchId));
    expect(mine.length >= 3 && mine.every((b) => b.transport === 'MQTT' && b.status === 'ACCEPTED'), `batches: ${JSON.stringify(mine)}`);
    const latest = await api.call<{ parameters: { parameterKey: string; dataPoint: { externalRef: string }; latest: { quality: string; value: unknown } | null }[] }>('GET', `/api/telemetry/v1/assets/${asset.id}/latest`);
    const ours = latest.parameters.filter((p) => POINTS.some((x) => x.ref === p.dataPoint.externalRef) && p.dataPoint.externalRef);
    const fromA = ours.filter((p) => p.latest);
    expect(fromA.length === POINTS.length && fromA.every((p) => p.latest!.quality === 'GOOD'), `latest: ${JSON.stringify(ours)}`);
    return fromA.map((p) => `${p.parameterKey}=${String(p.latest!.value)} ${p.latest!.quality}`).join(', ');
  });
  await check('duplicate batch (same batchId) is not stored twice: ack replay=true', async () => {
    const code = await a.publishRaw(a.topic('telemetry'), JSON.stringify(batch1));
    expect(code === 0, `PUBACK ${code}`);
    const ack = await a.nextAck((x) => x.batchId === batch1.batchId && !!x.replay);
    expect(ack.accepted === first.accepted, 'replay counts differ');
    return `replay of ${batch1.batchId.slice(0, 8)}`;
  });

  // ------------------------------------------------------------ invalid messages
  const refused = async (name: string, payload: string, code: string) =>
    check(`invalid message refused: ${name} -> ${code}`, async () => {
      const pub = await a.publishRaw(a.topic('telemetry'), payload);
      expect(pub === 0, `broker PUBACK ${pub}`);
      const ack = await a.nextAck((x) => x.status === 'REJECTED' && x.error?.code === code);
      const rows = await rejections(A);
      expect(rows.some((r) => r.reasonCode === code), `no ${code} row in /rejections`);
      return `ack: ${ack.error!.message.slice(0, 80)}`;
    });
  await refused('malformed JSON', '{"schema":"hvactor.telemetry.batch/v1","readings":[', 'INVALID_JSON');
  await refused('contract violation (no readings, extra field)', JSON.stringify({ ...a.makeBatch([]), readings: [], firmwareCommand: 'reboot' }), 'SCHEMA_INVALID');
  await refused('payload names gateway B on A\'s topic', JSON.stringify(a.makeBatch([{ dataPointId: POINTS[0]!.ref, measuredAt: new Date().toISOString(), value: 1 }], { gatewayId: B.gateway.serialNumber })), 'GATEWAY_MISMATCH');
  await check('unknown data point: reading rejected, known reading kept (PARTIALLY_ACCEPTED)', async () => {
    const at = new Date().toISOString();
    const b = a.makeBatch([{ dataPointId: POINTS[0]!.ref, measuredAt: at, value: 14.1, unit: 'degC' }, { dataPointId: 'AHU-SIM/not_provisioned', measuredAt: at, value: 1 }]);
    await a.publishRaw(a.topic('telemetry'), JSON.stringify(b));
    const ack = await a.waitForAck(b.batchId);
    expect(ack.status === 'PARTIALLY_ACCEPTED' && ack.accepted === 1 && ack.rejected === 1 && ack.rejections?.[0]?.reason === 'UNKNOWN_DATA_POINT', JSON.stringify(ack));
    return 'rejections[0].reason=UNKNOWN_DATA_POINT';
  });

  // ------------------------------------------------------------ unauthorised publishing
  // A connection attempt that gets no CONNACK (e.g. plaintext against the TLS port) never settles in
  // mqtt.js with reconnects off, so each attempt has its own deadline and is always closed.
  const refusedConnect = (name: string, opts: Parameters<typeof mqtt.connect>[1], url = brokerUrl) =>
    check(`unauthorised: ${name}`, async () => {
      const c = mqtt.connect(url, { protocolVersion: 5, reconnectPeriod: 0, connectTimeout: 5000, ...opts });
      const outcome = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('refused: no CONNACK within 8 s'), 8000);
        c.once('connect', () => { clearTimeout(timer); resolve('ACCEPTED'); });
        c.once('error', (e) => { clearTimeout(timer); resolve(`refused: ${e.message}`); });
        c.once('close', () => { clearTimeout(timer); resolve('refused: connection closed before CONNACK'); });
      });
      c.end(true);
      expect(outcome !== 'ACCEPTED', 'connection was accepted');
      return outcome;
    });
  await refusedConnect('wrong credential is refused at CONNECT', { ca, username: A.gateway.serialNumber, clientId: A.gateway.serialNumber, password: 'not-the-credential' });
  await refusedConnect('unknown username is refused', { ca, username: `GW-SIM-${run}-X`, clientId: `GW-SIM-${run}-X`, password: A.credential });
  await refusedConnect('HTTPS-only gateway (no broker account) is refused', { ca, username: C.gateway.serialNumber, clientId: C.gateway.serialNumber, password: C.credential });
  await refusedConnect('no credentials (anonymous) is refused', { ca, clientId: `anon-${run}` });
  await refusedConnect('A\'s credential with another client id is refused', { ca, username: A.gateway.serialNumber, clientId: `${A.gateway.serialNumber}-clone`, password: A.credential });
  await refusedConnect('plaintext MQTT to the TLS port fails', { username: A.gateway.serialNumber, clientId: A.gateway.serialNumber, password: A.credential }, brokerUrl.replace(/^mqtts:/, 'mqtt:'));
  await refusedConnect('TLS without the deployment CA fails certificate verification', { username: A.gateway.serialNumber, clientId: A.gateway.serialNumber, password: A.credential });

  const denied = (name: string, topic: string) =>
    check(`unauthorised: A publishes to ${name} -> PUBACK 135 (not authorised)`, async () => {
      const code = await a.publishRaw(topic, JSON.stringify(a.makeBatch([{ dataPointId: POINTS[0]!.ref, measuredAt: new Date().toISOString(), value: 1 }], { gatewayId: B.gateway.serialNumber })));
      expect(code === 135, `PUBACK reason ${code}`);
      return topic;
    });
  await denied('gateway B\'s telemetry topic', `hvactor/v1/${company}/${B.gateway.serialNumber}/telemetry`);
  await denied('another company\'s topic', `hvactor/v1/other-company/${A.gateway.serialNumber}/telemetry`);
  await denied('its own ack topic (forged acknowledgement)', a.topic('ack'));
  await denied('the broker control topic', '$CONTROL/dynamic-security/v1');
  await check('unauthorised: A subscribes to B\'s acks, all tenants\' telemetry, or # -> SUBACK not authorised', async () => {
    const refusedTopics: string[] = [];
    for (const t of [`hvactor/v1/${company}/${B.gateway.serialNumber}/ack`, 'hvactor/v1/+/+/telemetry', '#']) {
      const err = await a.client!.subscribeAsync(t, { qos: 1 }).then(() => null, (e: Error) => e);
      expect(err && /not authori[sz]ed/i.test(err.message), `subscription to ${t} was granted`);
      refusedTopics.push(t);
    }
    return refusedTopics.join(', ');
  });
  await check('nothing published on A\'s behalf reached gateway B', async () => {
    const d = await detail(B);
    expect(d.batches.length === 0, `B has ${d.batches.length} batches`);
    return 'B: 0 batches';
  });

  // ------------------------------------------------------------ disable, will
  await check('disabling MQTT for B: broker refuses B, ingestion would refuse it too', async () => {
    const b = new SimulatedGateway(gwOpts(B));
    await b.connect();
    const closed = new Promise((r) => b.once('close', r));
    const r = await api.call<{ status: string; brokerSynced: boolean }>('POST', `/api/telemetry/v1/gateways/${B.gateway.id}/mqtt/disable`);
    expect(r.status === 'DISABLED' && r.brokerSynced, JSON.stringify(r));
    await Promise.race([closed, sleep(5000).then(() => { throw new Error('connected client was not disconnected'); })]);
    b.kill();
    let refusedMsg = '';
    await new SimulatedGateway(gwOpts(B, { reconnectPeriodMs: 0 })).connect().then(() => { throw new Error('reconnect accepted'); }, (e: Error) => { refusedMsg = e.message; });
    return `kicked, then refused: ${refusedMsg}`;
  });
  await check('unclean disconnect: broker publishes A\'s will, gateway recorded OFFLINE', async () => {
    a.kill();
    await until('gateway A OFFLINE', async () => (await detail(A)).status === 'OFFLINE', 20_000);
    return 'will (retained OFFLINE/CONNECTION_LOST) -> gateways.status + device_status_events';
  });

  // ------------------------------------------------------------ broker outage
  if (args['skip-outage']) {
    console.log('SKIP  broker outage (--skip-outage)');
  } else {
    const dockerBin = findDocker();
    if (!dockerBin) {
      results.push({ name: 'broker outage', ok: false, detail: 'docker not found (set DOCKER_BIN)' });
      console.log('FAIL  broker outage: docker not found');
    } else {
      await check('broker outage: gateway buffers, both sides reconnect, every batch arrives exactly once', async () => {
        const g = new SimulatedGateway(gwOpts(A, { sampleIntervalMs: 500, samplesPerBatch: 2, reconnectPeriodMs: 1000, ackTimeoutMs: 10_000, log }));
        await g.connect();
        g.startSampling();
        await until('2 batches acknowledged before the outage', async () => g.acks.size >= 2, 20_000);
        const stop = docker(dockerBin, ['compose', 'stop', 'mqtt']);
        expect(stop.ok, stop.out);
        log('broker stopped');
        await until('gateway notices the outage', async () => !g.connected, 15_000);
        await sleep(6000);
        const offline = g.stats.batchesCreatedOffline;
        const buffered = g.buffer.length;
        expect(offline >= 3 && buffered >= 3, `only ${offline} batches created offline, ${buffered} buffered`);
        const start = docker(dockerBin, ['compose', 'start', 'mqtt']);
        expect(start.ok, start.out);
        log(`broker started; gateway holds ${buffered} buffered batches`);
        await until('gateway reconnects and sends its buffer', async () => g.connected && g.buffer.length === 0, 60_000);
        g.stopSampling();
        await sleep(1500);
        g.sampleOnce(); // a closing batch, so every reading so far is in a batch
        const all = g.batches.map((b) => b.batchId);
        await until('an ack for every batch', async () => all.every((id) => g.acks.has(id)), 90_000);
        const replays = all.filter((id) => g.acks.get(id)!.replay).length;
        // Every batch must be ACCEPTED, and stored exactly once: the first ack seen is either the
        // original (replay=false) or, if the gateway resent it, possibly a replay of a stored batch.
        const accepted = all.filter((id) => g.acks.get(id)!.status === 'ACCEPTED').length;
        expect(accepted === all.length, `${accepted}/${all.length} accepted (${replays} replays)`);
        const stored = await detail(A);
        const dup = all.filter((id) => stored.batches.filter((b) => b.batchId === id).length > 1);
        expect(dup.length === 0, `batches stored twice: ${dup.join(', ')}`);
        const st = await api.call<{ state: string; reconnects: number }>('GET', '/api/telemetry/v1/telemetry/mqtt/status');
        expect(st.state === 'connected' && st.reconnects > 0, `ingestion ${JSON.stringify(st)}`);
        await g.stop();
        return `${all.length} batches (${offline} created while the broker was down, buffered=true) all ACCEPTED, none stored twice; gateway resends after ack timeout=${g.stats.resends}, PUBACK warnings=${g.stats.pubackWarnings}; ingestion reconnects=${st.reconnects}`;
      });
    }
  }

  await check('ingestion status endpoint reports a healthy connection', async () => {
    const st = await api.call<{ state: string; subscriptions: string[]; counters: Record<string, number> }>('GET', '/api/telemetry/v1/telemetry/mqtt/status');
    expect(st.state === 'connected', st.state);
    return `state=${st.state} counters=${JSON.stringify(st.counters)}`;
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  return failed.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e: Error) => {
  console.error(`e2e aborted: ${e.message}`);
  process.exit(1);
});
