/**
 * Pilot KPIs (Phase 6, ADR-097). Each KPI is counted from records over a window and states its
 * numerator, denominator, unit and data classification. A KPI without data is NOT_MEASURED with
 * the reason; nothing is estimated. No KPI has a built-in target: targets agreed with the pilot
 * are stored on the pilot by people and only compared here.
 */

export type DataClassification = 'ACTUAL' | 'SIMULATED' | 'MIXED';

export interface KpiFacts {
  window: { from: string; to: string };
  classification: DataClassification;
  telemetry: null | {
    points: { dataPointId: string; externalRef: string; samplingIntervalSeconds: number | null; mappedSeconds: number; received: number; good: number; uncertain: number; bad: number }[];
    /** received_at - measured_at of readings in the window, in ms (sorted or not). */
    latencyMs: number[];
    gateways: { id: string; serialNumber: string; mqtt: boolean; onlineSeconds: number | null; observedSeconds: number; disconnections: number }[];
  };
  monitoring: null | {
    anomalies: { equipment: number; instrumentation: number; reviewed: number; confirmed: number; falsePositives: number };
    detectionLatencySeconds: number[];
    alerts: { raised: number; acknowledged: number; ackSeconds: number[] };
    recurrences: number;
    maintainedAnomalies: number;
  };
  assurance: null | {
    recommendations: { approved: number; withWorkOrder: number; duplicateWorkOrders: number };
    automaticRequests: { created: number; failed: number };
    inspections: { issued: number; submitted: number; evidenceComplete: number };
    sync: { batches: number; items: number; applied: number; replayed: number; rejected: number; conflicts: number };
    records: { workCompleted: number; withPrePost: number; withSufficientEvidence: number; finalized: number; finalizedWithCompleteEvidence: number };
    outcomes: Record<string, number>;
    verificationSeconds: number[];
  };
}

export interface Kpi {
  key: string;
  group: 'IOT_DATA' | 'CONDITION_MONITORING' | 'MAINTENANCE_WORKFLOW' | 'MAINTENANCE_ASSURANCE';
  label: string;
  status: 'MEASURED' | 'NOT_MEASURED';
  value: number | null;
  unit: string;
  numerator: number | null;
  denominator: number | null;
  reason: string | null;
  classification: DataClassification;
  target: null | { target: number; comparator: 'GTE' | 'LTE'; met: boolean | null; agreedBy: string | null };
}

export type KpiTargets = Record<string, { target: number; comparator: 'GTE' | 'LTE'; agreedBy?: string | null }>;

export function nearestRankPercentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx]!;
}

const r4 = (x: number) => Math.round(x * 10_000) / 10_000;

export function computePilotKpis(f: KpiFacts, targets: KpiTargets = {}): Kpi[] {
  const out: Kpi[] = [];
  const cls = f.classification;
  const ratio = (key: string, group: Kpi['group'], label: string, num: number, den: number, why: string) =>
    out.push(den > 0
      ? { key, group, label, status: 'MEASURED', value: r4(num / den), unit: 'ratio', numerator: num, denominator: den, reason: null, classification: cls, target: null }
      : { key, group, label, status: 'NOT_MEASURED', value: null, unit: 'ratio', numerator: num, denominator: den, reason: why, classification: cls, target: null });
  const value = (key: string, group: Kpi['group'], label: string, v: number | null, unit: string, n: number, why: string) =>
    out.push(v !== null ? { key, group, label, status: 'MEASURED', value: r4(v), unit, numerator: null, denominator: n, reason: null, classification: cls, target: null }
      : { key, group, label, status: 'NOT_MEASURED', value: null, unit, numerator: null, denominator: n, reason: why, classification: cls, target: null });
  const missing = (key: string, group: Kpi['group'], label: string, unit: string, why: string) =>
    out.push({ key, group, label, status: 'NOT_MEASURED', value: null, unit, numerator: null, denominator: null, reason: why, classification: cls, target: null });

  // IoT and data
  const t = f.telemetry;
  if (!t) {
    for (const [k, l] of [['TELEMETRY_COMPLETENESS', 'Telemetry completeness'], ['TELEMETRY_AVAILABILITY', 'Telemetry availability (usable readings)'], ['DATA_QUALITY_ERROR_RATE', 'Data-quality error rate'], ['DELIVERY_LATENCY_P95', 'Data delivery latency p95'], ['GATEWAY_UPTIME', 'Gateway uptime'], ['GATEWAY_DISCONNECTIONS', 'Gateway disconnections']] as const) missing(k, 'IOT_DATA', l, '', 'telemetry-service could not be read');
  } else {
    const timed = t.points.filter((p) => p.samplingIntervalSeconds && p.samplingIntervalSeconds > 0);
    // Each point counts at most the readings it was expected to send: a point reporting faster than
    // its configured interval does not make up for one that is silent (DEF-008: ratios above 1).
    const due = (p: (typeof timed)[number]) => Math.floor(p.mappedSeconds / p.samplingIntervalSeconds!);
    const expected = timed.reduce((n, p) => n + due(p), 0);
    const why = t.points.length === 0 ? 'no data point is mapped to the pilot assets' : timed.length === 0 ? 'no mapped data point has a sampling interval configured, so the expected number of readings is unknown' : 'no readings expected in the window';
    ratio('TELEMETRY_COMPLETENESS', 'IOT_DATA', 'Telemetry completeness (received / expected)', timed.reduce((n, p) => n + Math.min(p.received, due(p)), 0), expected, why);
    ratio('TELEMETRY_AVAILABILITY', 'IOT_DATA', 'Telemetry availability (usable / expected)', timed.reduce((n, p) => n + Math.min(p.good + p.uncertain, due(p)), 0), expected, why);
    const received = t.points.reduce((n, p) => n + p.received, 0);
    ratio('DATA_QUALITY_ERROR_RATE', 'IOT_DATA', 'Data-quality error rate (BAD / received)', t.points.reduce((n, p) => n + p.bad, 0), received, 'no readings received in the window');
    value('DELIVERY_LATENCY_P50', 'IOT_DATA', 'Data delivery latency p50 (measured to received)', nearestRankPercentile(t.latencyMs, 50), 'ms', t.latencyMs.length, 'no readings received in the window');
    value('DELIVERY_LATENCY_P95', 'IOT_DATA', 'Data delivery latency p95 (measured to received)', nearestRankPercentile(t.latencyMs, 95), 'ms', t.latencyMs.length, 'no readings received in the window');
    const observed = t.gateways.filter((g) => g.mqtt && g.onlineSeconds !== null && g.observedSeconds > 0);
    ratio('GATEWAY_UPTIME', 'IOT_DATA', 'Gateway uptime (MQTT presence)', observed.reduce((n, g) => n + g.onlineSeconds!, 0), observed.reduce((n, g) => n + g.observedSeconds, 0),
      t.gateways.length === 0 ? 'no gateway serves the pilot assets' : 'uptime is known only for MQTT gateways (retained presence and last will); HTTPS-only gateways report no connection state');
    value('GATEWAY_DISCONNECTIONS', 'IOT_DATA', 'Gateway disconnections (MQTT)', observed.length ? observed.reduce((n, g) => n + g.disconnections, 0) : null, 'count', observed.length, 'disconnections are recorded only for MQTT gateways');
  }

  // Condition monitoring
  const m = f.monitoring;
  if (!m) {
    for (const [k, l] of [['DETECTION_LATENCY_P95', 'Anomaly detection latency p95'], ['DETECTION_PRECISION', 'Detection precision'], ['FALSE_POSITIVE_RATE', 'False-positive rate'], ['ALERT_ACK_TIME_P50', 'Alert acknowledgement time p50']] as const) missing(k, 'CONDITION_MONITORING', l, '', 'monitoring-service could not be read');
  } else {
    value('DETECTION_LATENCY_P50', 'CONDITION_MONITORING', 'Anomaly detection latency p50 (condition start to anomaly)', nearestRankPercentile(m.detectionLatencySeconds, 50), 's', m.detectionLatencySeconds.length, 'no anomaly raised in the window');
    value('DETECTION_LATENCY_P95', 'CONDITION_MONITORING', 'Anomaly detection latency p95 (condition start to anomaly)', nearestRankPercentile(m.detectionLatencySeconds, 95), 's', m.detectionLatencySeconds.length, 'no anomaly raised in the window');
    value('ANOMALIES_EQUIPMENT', 'CONDITION_MONITORING', 'Equipment anomalies raised', m.anomalies.equipment, 'count', m.anomalies.equipment, '');
    value('ANOMALIES_INSTRUMENTATION', 'CONDITION_MONITORING', 'Sensor and communication anomalies raised', m.anomalies.instrumentation, 'count', m.anomalies.instrumentation, '');
    ratio('DETECTION_PRECISION', 'CONDITION_MONITORING', 'Detection precision (confirmed / reviewed)', m.anomalies.confirmed, m.anomalies.reviewed, 'no anomaly has been reviewed by an engineer or supervisor');
    ratio('FALSE_POSITIVE_RATE', 'CONDITION_MONITORING', 'False-positive rate (false positive / reviewed)', m.anomalies.falsePositives, m.anomalies.reviewed, 'no anomaly has been reviewed by an engineer or supervisor');
    missing('MISSED_CONDITIONS', 'CONDITION_MONITORING', 'Missed abnormal conditions', 'count', 'needs an independent record of the abnormal conditions that actually occurred (validation log kept by the pilot engineers); the platform cannot count what it did not detect');
    value('ALERT_ACK_TIME_P50', 'CONDITION_MONITORING', 'Alert acknowledgement time p50', nearestRankPercentile(m.alerts.ackSeconds, 50), 's', m.alerts.ackSeconds.length, 'no alert acknowledged in the window');
    ratio('ALERT_ACK_RATE', 'CONDITION_MONITORING', 'Alerts acknowledged', m.alerts.acknowledged, m.alerts.raised, 'no alert raised in the window');
  }

  // Maintenance workflow
  const a = f.assurance;
  if (!a) {
    missing('REC_TO_WORK_ORDER', 'MAINTENANCE_WORKFLOW', 'Recommendation to work-order conversion', 'ratio', 'assurance data could not be read');
  } else {
    ratio('REC_TO_WORK_ORDER', 'MAINTENANCE_WORKFLOW', 'Approved recommendations with a work order', a.recommendations.withWorkOrder, a.recommendations.approved, 'no recommendation approved in the window');
    ratio('AUTO_WORK_ORDER_SUCCESS', 'MAINTENANCE_WORKFLOW', 'Automatic work-order creation success', a.automaticRequests.created, a.automaticRequests.created + a.automaticRequests.failed, 'no automatic work-order request in the window');
    ratio('WORK_ORDER_DUPLICATION', 'MAINTENANCE_WORKFLOW', 'Work orders duplicating an open one', a.recommendations.duplicateWorkOrders, a.recommendations.withWorkOrder, 'no work order in the window');
    ratio('INSPECTION_COMPLETION', 'MAINTENANCE_WORKFLOW', 'Inspections submitted / issued', a.inspections.submitted, a.inspections.issued, 'no inspection issued in the window');
    ratio('EVIDENCE_COMPLETENESS', 'MAINTENANCE_WORKFLOW', 'Submitted inspections with all required evidence', a.inspections.evidenceComplete, a.inspections.submitted, 'no inspection submitted in the window');
    ratio('OFFLINE_SYNC_SUCCESS', 'MAINTENANCE_WORKFLOW', 'Offline items applied or replayed', a.sync.applied + a.sync.replayed, a.sync.items, 'no offline synchronisation in the window');
    value('OFFLINE_SYNC_CONFLICTS', 'MAINTENANCE_WORKFLOW', 'Offline items in conflict (kept, not applied)', a.sync.items ? a.sync.conflicts : null, 'count', a.sync.items, 'no offline synchronisation in the window');

    // Maintenance assurance
    ratio('OUTCOME_EVIDENCE_SUFFICIENT', 'MAINTENANCE_ASSURANCE', 'Completed maintenance with sufficient outcome evidence', a.records.withSufficientEvidence, a.records.workCompleted, 'no maintenance completed in the window');
    ratio('PRE_POST_AVAILABILITY', 'MAINTENANCE_ASSURANCE', 'Completed maintenance with pre and post measurements', a.records.withPrePost, a.records.workCompleted, 'no maintenance completed in the window');
    value('VERIFICATION_TIME_P50', 'MAINTENANCE_ASSURANCE', 'Verification processing time p50 (submission to assessment)', nearestRankPercentile(a.verificationSeconds, 50), 's', a.verificationSeconds.length, 'no outcome assessed in the window');
    const total = Object.values(a.outcomes).reduce((n, x) => n + x, 0);
    for (const c of ['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE', 'PENDING_VERIFICATION']) ratio(`OUTCOME_${c}`, 'MAINTENANCE_ASSURANCE', `Outcome ${c.toLowerCase().replace(/_/g, ' ')}`, a.outcomes[c] ?? 0, total, 'no outcome assessed in the window');
    ratio('RECORDS_COMPLETE_EVIDENCE', 'MAINTENANCE_ASSURANCE', 'Final assurance records with complete supporting evidence', a.records.finalizedWithCompleteEvidence, a.records.finalized, 'no assurance record finalized in the window');
  }
  if (m) ratio('RECURRENCE_FREQUENCY', 'MAINTENANCE_ASSURANCE', 'Conditions recurring after maintenance', m.recurrences, m.maintainedAnomalies, 'no maintained condition observed in the window');

  for (const k of out) {
    const tg = targets[k.key];
    if (tg) k.target = { target: tg.target, comparator: tg.comparator, agreedBy: tg.agreedBy ?? null, met: k.value === null ? null : tg.comparator === 'GTE' ? k.value >= tg.target : k.value <= tg.target };
  }
  return out;
}
