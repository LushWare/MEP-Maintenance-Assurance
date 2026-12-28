#!/usr/bin/env node
/**
 * Gateway simulator CLI (doc 20 §6).
 *
 *   pnpm gateway:sim --profile <file.json> [--interval 5] [--samples-per-batch 1] [--duration 0]
 *
 * The profile names the gateway, its credential and its points; `pnpm mqtt:e2e` writes one to
 * .data/simulator/<serial>.json for every gateway it provisions. Broker URL and CA default to
 * MQTT_PUBLIC_URL / MQTT_URL and MQTT_CA_FILE from the repo .env.
 *
 * Ctrl+C stops orderly (retained OFFLINE/SHUTDOWN). --kill-after <s> instead drops the connection
 * without DISCONNECT, so the broker publishes the will.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadEnv, readCa } from './env';
import { SimulatedGateway } from './gateway';
import type { PointSpec } from './signals';

export interface GatewayProfile {
  companyId: string;
  serial: string;
  credential: string;
  brokerUrl?: string;
  caFile?: string;
  points: PointSpec[];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      profile: { type: 'string' },
      interval: { type: 'string', default: '5' },
      'samples-per-batch': { type: 'string', default: '1' },
      duration: { type: 'string', default: '0' },
      'kill-after': { type: 'string' },
    },
  });
  if (!values.profile) {
    console.error('usage: gateway:sim --profile <file.json> [--interval s] [--samples-per-batch n] [--duration s] [--kill-after s]');
    process.exit(2);
  }
  const env = loadEnv();
  const profile = JSON.parse(readFileSync(values.profile, 'utf8')) as GatewayProfile;
  const brokerUrl = profile.brokerUrl ?? env.MQTT_PUBLIC_URL ?? env.MQTT_URL;
  if (!brokerUrl) throw new Error('no broker URL: set brokerUrl in the profile or MQTT_URL in .env (pnpm mqtt:setup)');
  const stamp = () => new Date().toISOString().slice(11, 23);
  const gw = new SimulatedGateway({
    brokerUrl,
    ca: readCa(profile.caFile ?? env.MQTT_CA_FILE),
    companyId: profile.companyId,
    serial: profile.serial,
    credential: profile.credential,
    points: profile.points,
    sampleIntervalMs: Number(values.interval) * 1000,
    samplesPerBatch: Number(values['samples-per-batch']),
    log: (m) => console.log(`${stamp()} ${profile.serial}  ${m}`),
  });
  gw.on('published', (b) => console.log(`${stamp()} ${profile.serial}  -> batch ${b.batchId} (${b.readings.length} readings${b.buffered ? ', buffered' : ''}) PUBACK ok; buffer ${gw.buffer.length}`));
  gw.on('ack', (a) => console.log(`${stamp()} ${profile.serial}  <- ack ${a.batchId ?? '(no batch id)'} ${a.status}${a.replay ? ' replay' : ''} accepted=${a.accepted ?? 0} rejected=${a.rejected ?? 0} duplicates=${a.duplicates ?? 0}${a.error ? ` error=${a.error.code}: ${a.error.message}` : ''}`));

  await gw.connect();
  gw.startSampling();
  const stop = async () => {
    console.log(`${stamp()} ${profile.serial}  stopping: ${JSON.stringify(gw.stats)}`);
    await gw.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  if (values['kill-after']) {
    setTimeout(() => {
      console.log(`${stamp()} ${profile.serial}  dropping the connection without DISCONNECT (the broker will publish the will)`);
      gw.kill();
      setTimeout(() => process.exit(0), 500);
    }, Number(values['kill-after']) * 1000);
  }
  if (Number(values.duration) > 0) setTimeout(() => void stop(), Number(values.duration) * 1000);
}

main().catch((e: Error) => {
  console.error(`gateway:sim failed: ${e.message}`);
  process.exit(1);
});
