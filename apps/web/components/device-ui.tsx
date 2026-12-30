import { Badge } from './ui';

export type MqttAccountStatus = 'ACTIVE' | 'DISABLED' | 'FAILED';

export interface GatewayRow {
  id: string; serialNumber: string; name: string; status: string; lastSeenAt: string | null; facilityId: string;
  firmwareVersion?: string | null; agentVersion?: string | null;
  _count: { dataPoints: number }; mqttAccount: { status: MqttAccountStatus } | null;
}

export interface DataPoint {
  id: string; externalRef: string; source: string; valueType: string; unit: string; status: string;
  measurementRangeMin: number | null; measurementRangeMax: number | null; samplingIntervalSeconds: number | null; staleAfterSeconds: number;
  lastMeasuredAt: string | null; mappings: { id: string; assetId: string; parameterId: string; validFrom: string }[];
}

export interface GatewayDetail extends Omit<GatewayRow, '_count' | 'mqttAccount'> {
  createdAt: string;
  dataPoints: DataPoint[];
  batches: { batchId: string; sentAt: string; receivedAt: string; readingCount: number; accepted: number; rejected: number; duplicates: number; status: string; transport: 'HTTPS' | 'MQTT'; buffered: boolean }[];
  mqttAccount: { status: MqttAccountStatus; lastError: string | null; brokerSyncedAt: string | null } | null;
  mqtt: { url: string; username: string; topics: Record<'telemetry' | 'status' | 'ack' | 'config', string> } | null;
  rejections: { id: string; reasonCode: string; message: string; receivedAt: string; batchId: string | null }[];
}

/** How the gateway uploads, as a badge (never colour alone; ACTIVE is not shown with the anomaly colour). */
export function MqttBadge({ account }: { account: { status: MqttAccountStatus } | null }) {
  if (!account) return <Badge status="UNKNOWN" label="HTTPS only" />;
  if (account.status === 'ACTIVE') return <Badge status="GOOD" label="MQTT enabled" />;
  if (account.status === 'DISABLED') return <Badge status="UNKNOWN" label="MQTT disabled" />;
  return <Badge status="FAIL" label="MQTT failed" />;
}

/** A data point is stale when its last reading is older than its own stale-after time. */
export const isStale = (p: Pick<DataPoint, 'lastMeasuredAt' | 'staleAfterSeconds'>) =>
  !p.lastMeasuredAt || Date.now() - Date.parse(p.lastMeasuredAt) > p.staleAfterSeconds * 1000;
