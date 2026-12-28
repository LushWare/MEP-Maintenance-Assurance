import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { gatewayTopic } from '@tscrm/assurance-contracts';
import mqtt, { type MqttClient } from 'mqtt';
import { MQTT_CONFIG, type MqttConfig } from './mqtt.config';

const CONTROL_TOPIC = '$CONTROL/dynamic-security/v1';
const RESPONSE_TOPIC = `${CONTROL_TOPIC}/response`;

export interface DynsecCommand { command: string; [k: string]: unknown }
interface DynsecResponse { command: string; error?: string; data?: unknown; correlationData?: string }

export class BrokerAdminError extends Error {}

/** Broker role holding one gateway's topic ACLs. */
export const gatewayRoleName = (serial: string): string => `hvactor-gw-${serial}`;

/**
 * Access-control entries of one gateway (doc 20 §3): publish its own telemetry and status,
 * subscribe to its own ack and config. Everything else is denied by the broker's default ACL.
 */
export function gatewayAcls(companyId: string, serial: string) {
  const t = (c: 'telemetry' | 'status' | 'ack' | 'config') => gatewayTopic(companyId, serial, c);
  const allow = (acltype: string, topic: string) => ({ acltype, topic, priority: 0, allow: true });
  return [
    allow('publishClientSend', t('telemetry')),
    allow('publishClientSend', t('status')),
    allow('subscribeLiteral', t('ack')),
    allow('subscribeLiteral', t('config')),
  ];
}

/** The dynamic-security commands that create or reset a gateway account (idempotent as a sequence). */
export function gatewayAccountCommands(companyId: string, serial: string, credential: string, exists: boolean): DynsecCommand[][] {
  const rolename = gatewayRoleName(serial);
  const textname = `Gateway ${serial} (${companyId})`;
  return [
    // Recreate the role so its ACLs are exactly the current ones. "Role not found" is expected the first time.
    [{ command: 'deleteRole', rolename }],
    [{ command: 'createRole', rolename, textdescription: textname, acls: gatewayAcls(companyId, serial) }],
    exists
      ? [
          { command: 'setClientPassword', username: serial, password: credential },
          { command: 'setClientId', username: serial, clientid: serial },
          { command: 'addClientRole', username: serial, rolename },
          { command: 'enableClient', username: serial },
        ]
      : [{ command: 'createClient', username: serial, password: credential, clientid: serial, textname, roles: [{ rolename }] }],
  ];
}

/**
 * Manages gateway accounts on the broker through Mosquitto's dynamic-security plugin, signed in
 * with the provisioning account (role `hvactor-provisioner`, created by pnpm mqtt:setup). Connects
 * on first use. Requests are serialised and matched to responses by correlationData.
 */
@Injectable()
export class BrokerAdminService implements OnModuleDestroy {
  private readonly log = new Logger('MqttBrokerAdmin');
  private client: MqttClient | null = null;
  private connecting: Promise<MqttClient> | null = null;
  private readonly pending = new Map<string, (r: DynsecResponse[]) => void>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(@Optional() @Inject(MQTT_CONFIG) private readonly cfg: MqttConfig | null) {}

  get enabled(): boolean {
    return !!this.cfg?.adminUsername;
  }

  private async connect(): Promise<MqttClient> {
    if (this.client?.connected) return this.client;
    if (this.connecting) return this.connecting;
    const cfg = this.cfg;
    if (!cfg?.adminUsername || !cfg.adminPassword) throw new BrokerAdminError('MQTT provisioning is not configured (MQTT_ADMIN_USERNAME / MQTT_ADMIN_PASSWORD)');
    this.connecting = (async () => {
      this.client?.end(true);
      const c = await mqtt.connectAsync(cfg.url, {
        protocolVersion: 5,
        clientId: `${cfg.clientId}-admin-${randomUUID().slice(0, 8)}`,
        username: cfg.adminUsername!,
        password: cfg.adminPassword!,
        ca: cfg.ca ?? undefined,
        clean: true,
        reconnectPeriod: 0,
        connectTimeout: 5000,
      });
      c.on('message', (_topic, payload) => {
        let body: { responses?: DynsecResponse[] };
        try {
          body = JSON.parse(payload.toString('utf8'));
        } catch {
          return;
        }
        const id = body.responses?.[0]?.correlationData?.split(':')[0];
        const resolve = id ? this.pending.get(id) : undefined;
        if (id && resolve) {
          this.pending.delete(id);
          resolve(body.responses ?? []);
        }
      });
      c.on('close', () => { this.client = null; });
      c.on('error', (e) => this.log.warn(`admin connection: ${e.message}`));
      await c.subscribeAsync(RESPONSE_TOPIC, { qos: 1 });
      this.client = c;
      return c;
    })();
    try {
      return await this.connecting;
    } catch (e) {
      throw new BrokerAdminError(`cannot reach the MQTT broker for provisioning: ${(e as Error).message}`);
    } finally {
      this.connecting = null;
    }
  }

  /** Sends one request (several commands) and returns the responses in order. */
  execute(commands: DynsecCommand[], timeoutMs = 5000): Promise<DynsecResponse[]> {
    const run = async () => {
      const c = await this.connect();
      const id = randomUUID();
      const tagged = commands.map((cmd, i) => ({ ...cmd, correlationData: `${id}:${i}` }));
      const result = new Promise<DynsecResponse[]>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new BrokerAdminError(`broker did not answer ${commands.map((x) => x.command).join(', ')} within ${timeoutMs} ms`));
        }, timeoutMs);
        this.pending.set(id, (r) => { clearTimeout(timer); resolve(r); });
      });
      await c.publishAsync(CONTROL_TOPIC, JSON.stringify({ commands: tagged }), { qos: 1 });
      return result;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async must(commands: DynsecCommand[], tolerate: RegExp = /$^/): Promise<DynsecResponse[]> {
    const responses = await this.execute(commands);
    const failed = responses.filter((r) => r.error && !tolerate.test(r.error));
    if (failed.length) throw new BrokerAdminError(failed.map((r) => `${r.command}: ${r.error}`).join('; '));
    return responses;
  }

  async clientExists(username: string): Promise<boolean> {
    const [r] = await this.execute([{ command: 'getClient', username }]);
    if (r?.error && /not found/i.test(r.error)) return false;
    if (r?.error) throw new BrokerAdminError(`getClient: ${r.error}`);
    return true;
  }

  /** Creates the gateway's account and role, or resets them (new password, current ACLs, enabled). */
  async upsertGateway(companyId: string, serial: string, credential: string): Promise<void> {
    const exists = await this.clientExists(serial);
    const [del, create, client] = gatewayAccountCommands(companyId, serial, credential, exists);
    await this.must(del!, /not found/i);
    await this.must(create!);
    await this.must(client!, /already/i);
    this.log.log(`gateway ${serial}: broker account ${exists ? 'reset' : 'created'} (topics under ${gatewayTopic(companyId, serial, 'telemetry').replace(/\/telemetry$/, '')})`);
  }

  async setGatewayPassword(serial: string, credential: string): Promise<void> {
    await this.must([{ command: 'setClientPassword', username: serial, password: credential }]);
  }

  /** Disables the account; the broker also disconnects the gateway if it is connected. */
  async disableGateway(serial: string): Promise<void> {
    await this.must([{ command: 'disableClient', username: serial }], /not found/i);
    this.log.log(`gateway ${serial}: broker account disabled`);
  }

  onModuleDestroy(): void {
    this.client?.end(true);
  }
}
