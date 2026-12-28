import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import * as path from 'node:path';
import { isValidTopicSegment } from '@tscrm/assurance-contracts';
import { findUp } from '@tscrm/service-kit';

/** MQTT uplink settings (doc 20). All of them are data-handling settings, none is an equipment value. */
export interface MqttConfig {
  /** Broker URL the service connects to, e.g. mqtts://127.0.0.1:8883. */
  url: string;
  /** Broker URL handed to gateways at provisioning (defaults to `url`). */
  publicUrl: string;
  /** CA certificate that signed the broker certificate (PEM). null = the system trust store. */
  ca: Buffer | null;
  caFile: string | null;
  ingestUsername: string;
  ingestPassword: string;
  /** Account allowed to manage gateway accounts through the dynamic-security plugin. null = provisioning off. */
  adminUsername: string | null;
  adminPassword: string | null;
  /**
   * MQTT 5 shared-subscription group, for several replicas sharing the messages. null (default) =
   * a plain subscription. Measured on Mosquitto 2.1.4 (doc 20 §9): while no member of a shared
   * group is connected, the broker does NOT queue messages for it, although it acknowledges them
   * to the publisher; a plain subscription on a persistent session is queued. With a group set,
   * delivery through restarts relies on gateways resending batches that get no application ack.
   */
  shareGroup: string | null;
  /** Stable per replica, so its persistent session (and the messages queued for it) survive restarts. */
  clientId: string;
  /** How long the broker keeps this replica's session and queued messages while it is disconnected. */
  sessionExpirySeconds: number;
  /** Larger telemetry payloads are refused (the broker enforces the same ceiling). */
  maxPayloadBytes: number;
  reconnectPeriodMs: number;
}

export const MQTT_CONFIG = Symbol('MQTT_CONFIG');

const int = (v: string | undefined, fallback: number, key: string, problems: string[]): number => {
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) problems.push(`${key} must be a positive integer`);
  return n;
};

/**
 * Reads the MQTT settings. Returns null when MQTT_URL is not set: the service then runs with the
 * HTTPS uplink only, exactly as before. Throws on an unsafe or incomplete configuration.
 */
export function loadMqttConfig(env: NodeJS.ProcessEnv, isProduction: boolean, port: number): MqttConfig | null {
  const url = env.MQTT_URL?.trim();
  if (!url) return null;
  const problems: string[] = [];

  let protocol = '';
  try {
    protocol = new URL(url).protocol;
  } catch {
    problems.push(`MQTT_URL "${url}" is not a URL`);
  }
  const insecureAllowed = !isProduction && env.MQTT_ALLOW_INSECURE === 'true';
  if (protocol && protocol !== 'mqtts:' && !(protocol === 'mqtt:' && insecureAllowed)) {
    problems.push(`MQTT_URL must use mqtts:// (TLS). Plain mqtt:// is accepted only outside production with MQTT_ALLOW_INSECURE=true`);
  }

  const root = findUp('pnpm-workspace.yaml') ?? process.cwd();
  const caFileRaw = env.MQTT_CA_FILE?.trim() || null;
  const caFile = caFileRaw ? path.resolve(root, caFileRaw) : null;
  if (caFile && !existsSync(caFile)) problems.push(`MQTT_CA_FILE ${caFile} does not exist (run pnpm mqtt:setup)`);

  const ingestUsername = env.MQTT_INGEST_USERNAME?.trim() ?? '';
  const ingestPassword = env.MQTT_INGEST_PASSWORD?.trim() ?? '';
  if (!ingestUsername || !ingestPassword) problems.push('MQTT_INGEST_USERNAME and MQTT_INGEST_PASSWORD are required when MQTT_URL is set');
  const adminUsername = env.MQTT_ADMIN_USERNAME?.trim() || null;
  const adminPassword = env.MQTT_ADMIN_PASSWORD?.trim() || null;
  if (!!adminUsername !== !!adminPassword) problems.push('Set both MQTT_ADMIN_USERNAME and MQTT_ADMIN_PASSWORD, or neither');

  const shareGroup = env.MQTT_SHARE_GROUP?.trim() || null;
  if (shareGroup && !isValidTopicSegment(shareGroup)) problems.push('MQTT_SHARE_GROUP must be a single topic level (letters, digits, . _ -)');
  const clientId = env.MQTT_CLIENT_ID?.trim() || `telemetry-ingest-${hostname().replace(/[^A-Za-z0-9_.-]/g, '-')}-${port}`;

  const cfg: MqttConfig = {
    url,
    publicUrl: env.MQTT_PUBLIC_URL?.trim() || url,
    ca: null,
    caFile,
    ingestUsername,
    ingestPassword,
    adminUsername,
    adminPassword,
    shareGroup,
    clientId,
    sessionExpirySeconds: int(env.MQTT_SESSION_EXPIRY_SECONDS, 86_400, 'MQTT_SESSION_EXPIRY_SECONDS', problems),
    maxPayloadBytes: int(env.MQTT_MAX_PAYLOAD_BYTES, 5 * 1024 * 1024, 'MQTT_MAX_PAYLOAD_BYTES', problems),
    reconnectPeriodMs: int(env.MQTT_RECONNECT_PERIOD_MS, 2000, 'MQTT_RECONNECT_PERIOD_MS', problems),
  };
  if (problems.length) throw new Error(`telemetry-service MQTT configuration invalid:\n - ${problems.join('\n - ')}`);
  if (caFile) cfg.ca = readFileSync(caFile);
  return cfg;
}

/** The broker URL without credentials, for logs and the status endpoint. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    return u.toString().replace(/\/$/, '');
  } catch {
    return '(invalid url)';
  }
}
