/**
 * MQTT topic architecture for the gateway uplink (doc 20, ADR-025).
 *
 *   hvactor/v1/{companyId}/{gatewaySerial}/telemetry   gateway -> cloud  QoS 1        hvactor.telemetry.batch/v1
 *   hvactor/v1/{companyId}/{gatewaySerial}/status      gateway -> cloud  QoS 1, retained, also the will   hvactor.gateway.status/v1
 *   hvactor/v1/{companyId}/{gatewaySerial}/ack         cloud -> gateway  QoS 1        hvactor.telemetry.ack/v1
 *   hvactor/v1/{companyId}/{gatewaySerial}/config      cloud -> gateway  reserved (not used yet)
 *
 * The broker's access control lets a gateway publish only to its own telemetry and status
 * topics and subscribe only to its own ack and config topics, so the topic identifies the
 * sender. The ingestion service still checks that the payload names the same gateway and that
 * the company in the topic is the gateway's company.
 */
export const MQTT_TOPIC_ROOT = 'hvactor/v1';

export const MQTT_CHANNELS = ['telemetry', 'status', 'ack', 'config'] as const;
export type MqttChannel = (typeof MQTT_CHANNELS)[number];

/** Channels a gateway publishes to, and those it may subscribe to. */
export const GATEWAY_PUBLISH_CHANNELS: readonly MqttChannel[] = ['telemetry', 'status'];
export const GATEWAY_SUBSCRIBE_CHANNELS: readonly MqttChannel[] = ['ack', 'config'];

/**
 * One topic level holding a company id or a gateway serial. MQTT wildcards ('+', '#'), the
 * level separator ('/') and a leading '$' (reserved for broker topics) can never appear, so an
 * id can never widen an access-control entry built from it.
 */
export const TOPIC_SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

export function isValidTopicSegment(value: string): boolean {
  return TOPIC_SEGMENT_PATTERN.test(value);
}

export function gatewayTopic(companyId: string, gatewaySerial: string, channel: MqttChannel): string {
  if (!isValidTopicSegment(companyId)) throw new Error(`companyId "${companyId}" cannot be used as an MQTT topic level`);
  if (!isValidTopicSegment(gatewaySerial)) throw new Error(`gateway serial "${gatewaySerial}" cannot be used as an MQTT topic level`);
  return `${MQTT_TOPIC_ROOT}/${companyId}/${gatewaySerial}/${channel}`;
}

export interface ParsedGatewayTopic {
  companyId: string;
  gatewaySerial: string;
  channel: MqttChannel;
}

/** Parses a gateway topic. Returns null for anything that is not exactly root/company/serial/channel. */
export function parseGatewayTopic(topic: string): ParsedGatewayTopic | null {
  const parts = topic.split('/');
  if (parts.length !== 5 || `${parts[0]}/${parts[1]}` !== MQTT_TOPIC_ROOT) return null;
  const [, , companyId, gatewaySerial, channel] = parts as [string, string, string, string, string];
  if (!isValidTopicSegment(companyId) || !isValidTopicSegment(gatewaySerial)) return null;
  if (!(MQTT_CHANNELS as readonly string[]).includes(channel)) return null;
  return { companyId, gatewaySerial, channel: channel as MqttChannel };
}

/** Topic filters the ingestion service subscribes to (all gateways of all tenants). */
export const INGEST_TOPIC_FILTERS = {
  telemetry: `${MQTT_TOPIC_ROOT}/+/+/telemetry`,
  status: `${MQTT_TOPIC_ROOT}/+/+/status`,
} as const;

/** MQTT 5 shared subscription: replicas of the ingestion service in one group share the messages. */
export function sharedSubscription(group: string, filter: string): string {
  if (!isValidTopicSegment(group)) throw new Error(`share group "${group}" is not a valid topic level`);
  return `$share/${group}/${filter}`;
}

/** Every uplink and downlink message is QoS 1 (at least once); batchId makes redelivery harmless. */
export const MQTT_QOS = 1 as const;
