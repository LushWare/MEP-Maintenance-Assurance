/**
 * Integration health (Phase 6). One view of whether the parts of the platform are talking to
 * each other: services reachable, events flowing, gateways and points reporting, ingestion
 * accepting, rules being evaluated, FSM synchronising. This is operational health, not equipment
 * condition: nothing here says anything about the equipment, and a DOWN or UNKNOWN component
 * means "cannot tell", never "equipment normal".
 *
 * Thresholds: a gateway is silent after the largest stale-after time of its own active points
 * (provisioning configuration); a point is stale after its own stale-after time; evaluation lags
 * when an asset was last evaluated more than `evaluationLagFactor` scheduler intervals ago; an
 * outbox event is late after `outboxLagSeconds`. The last two are platform operating settings
 * (environment variables), not engineering values.
 */

export type HealthStatus = 'OK' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export interface IntegrationFacts {
  at: string;
  services: Record<string, { reachable: boolean; error?: string | null }>;
  outbox: { source: string; pending: number; oldestPendingAt: string | null; failed: number }[] | null;
  telemetry: null | {
    gateways: { id: string; serialNumber: string; status: string; lastSeenAt: string | null; maxStaleAfterSeconds: number | null; activePoints: number }[];
    dataPoints: { active: number; stale: { id: string; externalRef: string; lastMeasuredAt: string | null; staleAfterSeconds: number }[] };
    ingestion: { since: string; batches: number; rejectedBatches: number; partialBatches: number; acceptedReadings: number; rejectedReadings: number; duplicateReadings: number; messageRejections: number };
    mqtt: { configured: boolean; state: string | null; lastError: string | null; reconnects: number; lastMessageAt: string | null };
  };
  monitoring: null | { intervalSeconds: number; monitoredAssets: number; evaluatedAssets: number; lastEvaluatedAt: string | null; lagging: { assetId: string; evaluatedAt: string | null }[]; openInstrumentationAnomalies: number };
  fsm: null | { enabled: boolean; failedRequests: number; retryingRequests: number; pendingApproval: number; linksWithSyncFailures: number; lastSyncedAt: string | null };
}

export interface HealthComponent {
  key: string;
  label: string;
  status: HealthStatus;
  detail: string;
  issues: string[];
}

export interface IntegrationHealth {
  at: string;
  status: HealthStatus;
  components: HealthComponent[];
}

const worst = (xs: HealthStatus[]): HealthStatus =>
  xs.includes('DOWN') ? 'DOWN' : xs.includes('DEGRADED') ? 'DEGRADED' : xs.includes('UNKNOWN') ? 'UNKNOWN' : 'OK';

const ago = (at: string, iso: string | null): number | null => (iso ? (Date.parse(at) - Date.parse(iso)) / 1000 : null);

export function assessIntegrationHealth(f: IntegrationFacts, opts: { outboxLagSeconds: number }): IntegrationHealth {
  const components: HealthComponent[] = [];

  // Services
  for (const [name, s] of Object.entries(f.services).sort(([a], [b]) => a.localeCompare(b))) {
    components.push({ key: `service:${name}`, label: name, status: s.reachable ? 'OK' : 'DOWN', detail: s.reachable ? 'reachable' : `unreachable${s.error ? `: ${s.error}` : ''}`, issues: s.reachable ? [] : [`${name} did not answer`] });
  }

  // Event outbox
  if (!f.outbox) components.push({ key: 'events', label: 'Event delivery (outbox)', status: 'UNKNOWN', detail: 'not read', issues: [] });
  else {
    const issues: string[] = [];
    for (const o of f.outbox) {
      if (o.failed > 0) issues.push(`${o.source}: ${o.failed} event(s) FAILED after retries`);
      const late = ago(f.at, o.oldestPendingAt);
      if (o.pending > 0 && late !== null && late > opts.outboxLagSeconds) issues.push(`${o.source}: ${o.pending} event(s) pending, oldest ${Math.round(late)} s`);
    }
    const pending = f.outbox.reduce((n, o) => n + o.pending, 0);
    components.push({ key: 'events', label: 'Event delivery (outbox)', status: issues.length ? 'DEGRADED' : 'OK', detail: `${pending} pending, ${f.outbox.reduce((n, o) => n + o.failed, 0)} failed`, issues });
  }

  // Telemetry: gateways, points, ingestion, MQTT
  const t = f.telemetry;
  if (!t) {
    for (const [key, label] of [['gateways', 'Gateways'], ['data-points', 'Data points'], ['ingestion', 'Telemetry ingestion'], ['mqtt', 'MQTT uplink']] as const) components.push({ key, label, status: 'UNKNOWN', detail: 'telemetry-service not reachable', issues: [] });
  } else {
    const silentAll = t.gateways.filter((g) => g.status !== 'RETIRED' && g.activePoints > 0 && (g.status === 'OFFLINE' || g.lastSeenAt === null || (g.maxStaleAfterSeconds !== null && (ago(f.at, g.lastSeenAt) ?? 0) > g.maxStaleAfterSeconds)));
    const silent = [...silentAll].sort((a, b) => (b.lastSeenAt ? Date.parse(b.lastSeenAt) : -Infinity) - (a.lastSeenAt ? Date.parse(a.lastSeenAt) : -Infinity));
    const live = t.gateways.filter((g) => g.status !== 'RETIRED' && g.activePoints > 0);
    components.push({
      key: 'gateways', label: 'Gateways',
      status: live.length === 0 ? 'UNKNOWN' : silent.length === 0 ? 'OK' : silent.length === live.length ? 'DOWN' : 'DEGRADED',
      detail: live.length === 0 ? 'no gateway with active points' : `${live.length - silent.length} of ${live.length} reporting`,
      issues: silent.map((g) => `${g.serialNumber}: ${g.status === 'OFFLINE' ? 'OFFLINE' : g.lastSeenAt ? `silent since ${g.lastSeenAt}` : 'never connected'}`),
    });
    // Most recently lost first: a point that has just gone quiet matters more than one silent for weeks,
    // and only the first 20 are listed (Phase 6 finding).
    const stale = [...t.dataPoints.stale].sort((a, b) => (b.lastMeasuredAt ? Date.parse(b.lastMeasuredAt) : -Infinity) - (a.lastMeasuredAt ? Date.parse(a.lastMeasuredAt) : -Infinity));
    components.push({
      key: 'data-points', label: 'Data points',
      status: t.dataPoints.active === 0 ? 'UNKNOWN' : stale.length === 0 ? 'OK' : stale.length === t.dataPoints.active ? 'DOWN' : 'DEGRADED',
      detail: t.dataPoints.active === 0 ? 'no active data points' : `${t.dataPoints.active - stale.length} of ${t.dataPoints.active} current`,
      issues: stale.slice(0, 20).map((d) => `${d.externalRef}: ${d.lastMeasuredAt ? `last reading ${d.lastMeasuredAt}` : 'never reported'} (stale after ${d.staleAfterSeconds} s)`),
    });
    const i = t.ingestion;
    const ingIssues: string[] = [];
    if (i.rejectedBatches) ingIssues.push(`${i.rejectedBatches} batch(es) rejected since ${i.since}`);
    if (i.rejectedReadings) ingIssues.push(`${i.rejectedReadings} reading(s) rejected (unknown or foreign data points)`);
    if (i.messageRejections) ingIssues.push(`${i.messageRejections} MQTT message(s) refused`);
    components.push({ key: 'ingestion', label: 'Telemetry ingestion', status: ingIssues.length ? 'DEGRADED' : 'OK', detail: `${i.batches} batch(es), ${i.acceptedReadings} accepted, ${i.duplicateReadings} duplicate reading(s) ignored since ${i.since}`, issues: ingIssues });
    const m = t.mqtt;
    components.push({
      key: 'mqtt', label: 'MQTT uplink',
      status: !m.configured ? 'OK' : m.state === 'connected' ? 'OK' : m.state === 'connecting' || m.state === 'reconnecting' ? 'DEGRADED' : 'DOWN',
      detail: !m.configured ? 'not configured (HTTPS uplink only)' : `${m.state}${m.reconnects ? `, ${m.reconnects} reconnect(s)` : ''}`,
      issues: m.configured && m.state !== 'connected' ? [`broker ${m.state}${m.lastError ? `: ${m.lastError}` : ''}`] : [],
    });
  }

  // Evaluation
  const mo = f.monitoring;
  if (!mo) components.push({ key: 'evaluation', label: 'Condition evaluation', status: 'UNKNOWN', detail: 'monitoring-service not reachable', issues: [] });
  else {
    components.push({
      key: 'evaluation', label: 'Condition evaluation',
      status: mo.intervalSeconds <= 0 ? 'DEGRADED' : mo.lagging.length ? 'DEGRADED' : 'OK',
      detail: mo.intervalSeconds <= 0 ? 'periodic evaluation is switched off' : `${mo.evaluatedAssets} of ${mo.monitoredAssets} monitored asset(s) evaluated, every ${mo.intervalSeconds} s; ${mo.openInstrumentationAnomalies} open sensor or communication anomaly(ies)`,
      issues: mo.lagging.slice(0, 20).map((l) => `asset ${l.assetId}: ${l.evaluatedAt ? `last evaluated ${l.evaluatedAt}` : 'never evaluated'}`),
    });
  }

  // FSM
  const fs = f.fsm;
  if (!fs) components.push({ key: 'fsm', label: 'FSM work orders', status: 'UNKNOWN', detail: 'not read', issues: [] });
  else {
    const issues: string[] = [];
    if (fs.failedRequests) issues.push(`${fs.failedRequests} work-order request(s) FAILED`);
    if (fs.linksWithSyncFailures) issues.push(`${fs.linksWithSyncFailures} job link(s) failing to synchronise`);
    components.push({
      key: 'fsm', label: 'FSM work orders',
      status: !fs.enabled ? 'OK' : issues.length ? 'DEGRADED' : 'OK',
      detail: !fs.enabled ? 'FSM integration not enabled' : `${fs.retryingRequests} retrying, ${fs.pendingApproval} awaiting approval; last sync ${fs.lastSyncedAt ?? 'never'}`,
      issues,
    });
  }

  return { at: f.at, status: worst(components.map((c) => c.status)), components };
}
