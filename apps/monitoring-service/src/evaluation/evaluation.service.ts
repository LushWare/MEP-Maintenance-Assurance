import { Injectable, Logger } from '@nestjs/common';
import {
  advanceAnomalyState,
  assessConfidence,
  assessSensorHealth,
  classifyRule,
  determineOperatingMode,
  evaluateClearCondition,
  evaluateRule,
  evaluateSeverity,
  instrumentationFindings,
  modeInputsFromSamples,
  severityRank,
  occupancyAt,
  requiredData,
  requiredHistory,
  resolveSetting,
  triggerKindForRule,
  usageReference,
  type AnomalyState,
  type AssetEventInput,
  type EngineeringContext,
  type InstrumentationFinding,
  type ModeResult,
  type SensorHealthFinding,
  type SensorPointInput,
  type MaintenanceHistoryEntry,
  type RuleEvaluation,
  type Sample,
  type ScheduleInput,
  type UsageCount,
  type UsageResult,
} from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient } from '@tscrm/service-kit';
import type { OperatingState } from '@tscrm/assurance-contracts';
import { AlertsService } from '../alerts/alerts.service';
import { PostMaintenanceService } from '../post-maintenance/post-maintenance.service';
import type { EvaluationOutcome } from '@tscrm/assurance-core';
import { appendAnomalyEvent, SYSTEM_ACTOR } from '../anomalies/anomaly-history';
import { RulesService, type EffectiveRule } from '../rules/rules.service';
import { AssetDataService, RUN_STATUS_MAX_AGE_SECONDS, type AssetParameter } from './asset-data.service';

export type { AssetParameter } from './asset-data.service';

type Ctx = EngineeringContext & {
  monitoringEnabled: boolean;
  commissionedAt: string | null;
  status: string;
  areaCriticality?: string | null;
  schedules?: ScheduleInput[];
};
/** What an anomaly was raised in: carried on AnomalyDetected so the recommendation can set its priority. */
interface EvaluationContext { assetCriticality: string | null; areaCriticality: string | null; occupancyState: string | null; operatingMode: string; operatingState: OperatingState }
interface SensorHealthInputs { points: SensorPointInput[] }
interface MaintenanceContext { maintenanceOverride: boolean; history: Record<string, MaintenanceHistoryEntry> }

/** Write an evaluation row on every outcome change, and otherwise at most this often per (asset, rule). */
const HEARTBEAT_MS = 3600_000;

export interface AssetEvaluationResult {
  assetId: string;
  evaluatedAt: string;
  skipped?: string;
  operatingMode?: ModeResult;
  /** Per mapped parameter; null when telemetry-service could not be asked (nothing is raised or cleared then). */
  sensorHealth?: SensorHealthFinding[] | null;
  instrumentation?: { subjectKey: string; status: string; transition: 'RAISED' | 'CLEARED' | 'NONE' }[];
  rules: (Pick<RuleEvaluation, 'ruleKey' | 'ruleVersion' | 'outcome' | 'simulation' | 'reasons' | 'explanation'> & {
    phase: AnomalyState['phase'];
    transition: string;
    scope: EffectiveRule['scope'];
  })[];
}

@Injectable()
export class EvaluationService {
  private readonly log = new Logger('Evaluation');
  private readonly inFlight = new Map<string, Promise<AssetEvaluationResult>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly rules: RulesService,
    private readonly outbox: OutboxService,
    private readonly data: AssetDataService,
    private readonly alerts: AlertsService,
    private readonly postMaintenance: PostMaintenanceService,
  ) {}

  /** Coalesces concurrent requests for the same asset in this process. */
  evaluateAsset(companyId: string, assetId: string, at: Date, opts: { trigger: string; causationId?: string }): Promise<AssetEvaluationResult> {
    const key = `${companyId}:${assetId}`;
    const running = this.inFlight.get(key);
    if (running) return running;
    const p = this.run(companyId, assetId, at, opts).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }

  private async run(companyId: string, assetId: string, at: Date, opts: { trigger: string; causationId?: string }): Promise<AssetEvaluationResult> {
    const now = at.toISOString();
    const ctx = await this.client.call<Ctx>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/engineering-context`, { companyId });
    if (!ctx.monitoringEnabled || ctx.status !== 'ACTIVE') return { assetId, evaluatedAt: now, skipped: ctx.monitoringEnabled ? `asset is ${ctx.status}` : 'monitoring not enabled', rules: [] };

    const effective = await this.rules.effectiveRules(companyId, ctx.equipmentType, at);
    const [params, maintenance, health, baselines] = await Promise.all([
      this.data.parameters(companyId, assetId),
      effective.length
        ? this.client.call<MaintenanceContext>('assurance-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/maintenance-context`, { companyId })
        : Promise.resolve<MaintenanceContext>({ maintenanceOverride: false, history: {} }),
      // Sensor health is evaluated even when no rule applies: a silent sensor is a finding of its own.
      this.client
        .call<SensorHealthInputs>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/sensor-health`, { companyId, query: { at: now }, timeoutMs: 20_000 })
        .catch((err: unknown) => {
          this.log.warn(`${assetId}: sensor health unavailable: ${(err as Error).message}`);
          return null;
        }),
      effective.length ? this.data.baselines(companyId, assetId) : Promise.resolve([]),
    ]);
    ctx.baselines = baselines;
    const { runKey, cmdKey } = this.data.stateKeys(params.parameters);
    const settle = resolveSetting(ctx, 'assessment.start_up_settle_seconds');
    const settleSeconds = settle.ok ? settle.value : null;

    const needs = new Map<string, number>();
    for (const e of effective) for (const d of requiredData(e.rule)) needs.set(d.parameterKey, Math.max(needs.get(d.parameterKey) ?? 0, d.lookbackSeconds));
    const stateLookback = Math.max(RUN_STATUS_MAX_AGE_SECONDS, settleSeconds ?? 0) + 300;
    for (const k of [runKey, cmdKey]) if (k) needs.set(k, Math.max(needs.get(k) ?? 0, stateLookback));
    for (const [k, v] of needs) needs.set(k, Math.min(7 * 86400, v));
    const lookback = Math.min(7 * 86400, Math.max(60, ...needs.values()));
    // Derived parameters (e.g. pump DP) are computed from their operands' samples.
    const samples: Record<string, Sample[]> = await this.data.samples(companyId, assetId, needs, at, params.parameters);

    const { runStatus, command, runningSince } = modeInputsFromSamples(samples, { runKey, cmdKey, now, maxAgeSeconds: RUN_STATUS_MAX_AGE_SECONDS, lookbackSeconds: lookback });
    // Occupancy from the served areas' operating schedules; SETBACK and HOLIDAY run reduced, so
    // only OCCUPIED selects the occupied operating mode.
    const occupancyState = occupancyAt(ctx.schedules ?? [], now);
    if (occupancyState) ctx.contextAttributes = { ...(ctx.contextAttributes ?? {}), 'schedule.occupancyState': occupancyState };
    const mode = determineOperatingMode(ctx.equipmentType, {
      now,
      command,
      runStatus,
      runningSince,
      settleSeconds,
      maintenanceOverride: maintenance.maintenanceOverride,
      occupancy: occupancyState === null ? null : occupancyState === 'OCCUPIED' ? 'OCCUPIED' : 'UNOCCUPIED',
    });
    const history = effective.length
      ? await this.usageHistory(companyId, assetId, effective, maintenance.history, ctx.commissionedAt, runKey ?? null, now)
      : { maintenanceHistory: {}, cycles: {} };
    const evalContext: EvaluationContext = { assetCriticality: ctx.criticality ?? null, areaCriticality: ctx.areaCriticality ?? null, occupancyState, operatingMode: mode.mode, operatingState: mode.state };
    const quantities = Object.fromEntries(params.parameters.map((x) => [x.parameterKey, x.quantity]));
    // Sensor health first: an open instrumentation issue on a parameter lowers the confidence of a rule anomaly on it.
    const sensorHealth = health ? health.points.map((pt) => assessSensorHealth(pt, now)) : null;
    const doubtful = (sensorHealth ?? []).filter((f) => f.status !== 'OK' && f.status !== 'INACTIVE').map((f) => ({ parameterKey: f.parameterKey, status: f.status }));

    const results: AssetEvaluationResult['rules'] = [];
    const ruleOutcomes: { ruleId: string; outcome: EvaluationOutcome; simulation: boolean }[] = [];
    for (const e of effective) {
      const input = { now, operatingMode: mode.mode, operatingState: mode.state, samples, maintenanceHistory: history.maintenanceHistory, commissionedAt: ctx.commissionedAt, cycles: history.cycles, runStatusKey: runKey ?? null, events: 'events' in history ? history.events : undefined };
      const ev = evaluateRule(e.rule, ctx, input, { allowUnapprovedRule: e.simulation });
      const clearTruth = ev.outcome === 'NOT_TRIGGERED' ? evaluateClearCondition(e.rule, ctx, input) : null;
      const severity = ev.outcome === 'TRIGGERED' ? evaluateSeverity(e.rule, ctx, input) : null;
      const classification = classifyRule(e.rule, quantities);
      const confidence = ev.outcome === 'TRIGGERED'
        ? assessConfidence({ detectionMethod: classification.detectionMethod, operatingState: mode.state, uncertainSamplesUsed: ev.uncertainSamplesUsed, parameterKeys: classification.parameterKeys, instrumentation: doubtful, severityUnknown: severity?.unknown, baselinesUsed: Object.keys(ev.baselinesUsed ?? {}).length })
        : null;
      const detection = { classification, severity, confidence, parameters: params.parameters };
      const r = await this.persist(companyId, assetId, e, ev, clearTruth, evalContext, detection, opts.causationId);
      results.push({ ruleKey: ev.ruleKey, ruleVersion: ev.ruleVersion, outcome: ev.outcome, simulation: ev.simulation, reasons: ev.reasons, explanation: ev.explanation, scope: e.scope, ...r });
      ruleOutcomes.push({ ruleId: e.ruleId, outcome: ev.outcome, simulation: ev.simulation });
    }

    // Instrumentation: sensor, communication and data-quality conditions, never equipment conditions.
    const instrumentation = sensorHealth ? await this.persistInstrumentation(companyId, assetId, instrumentationFindings(sensorHealth), effective, evalContext, at, opts.causationId) : [];

    await this.prisma.assetConditionState.upsert({
      where: { assetId },
      create: { companyId, assetId, operatingMode: mode.mode, operatingState: mode.state, modeReason: mode.reason, evaluatedAt: at, rulesEvaluated: results.length, sensorHealth: (sensorHealth ?? []) as unknown as Prisma.InputJsonValue },
      update: { operatingMode: mode.mode, operatingState: mode.state, modeReason: mode.reason, evaluatedAt: at, rulesEvaluated: results.length, ...(sensorHealth ? { sensorHealth: sensorHealth as unknown as Prisma.InputJsonValue } : {}) },
    });

    // Phase 4 M6: this evaluation counts towards any observation after maintenance on the asset.
    await this.postMaintenance.recordEvaluation(companyId, assetId, at, ruleOutcomes).catch((err: unknown) => this.log.warn(`${assetId}: post-maintenance tally failed: ${(err as Error).message}`));

    const raised = results.filter((r) => r.transition === 'RAISED').length + instrumentation.filter((i) => i.transition === 'RAISED').length;
    if (raised) this.log.log(`${assetId}: ${raised} anomaly(ies) raised (${opts.trigger})`);
    return { assetId, evaluatedAt: now, operatingMode: mode, sensorHealth, instrumentation, rules: results, ...(effective.length ? {} : { skipped: 'no rules apply' }) };
  }

  /**
   * Usage and event history the effective rules need: running hours (runtimeSince) and starts
   * (cyclesSince) since each requirement's reference time (last assurance, else commissioning),
   * from telemetry-service, and the asset's recorded events (eventSince), from asset-service.
   * Anything that cannot be fetched stays unknown, so the conditions that need it evaluate to
   * NOT_EVALUABLE instead of guessing.
   */
  private async usageHistory(
    companyId: string,
    assetId: string,
    effective: EffectiveRule[],
    base: Record<string, MaintenanceHistoryEntry>,
    commissionedAt: string | null,
    runKey: string | null,
    now: string,
  ): Promise<{ maintenanceHistory: Record<string, MaintenanceHistoryEntry>; cycles: Record<string, UsageCount>; events?: AssetEventInput[] }> {
    const runtimeReqs = new Set<string>();
    const cycleNeeds = new Map<string, { requirementKey: string; parameterKey?: string }>();
    let needEvents = false;
    for (const e of effective) {
      const h = requiredHistory(e.rule);
      h.runtime.forEach((k) => runtimeReqs.add(k));
      h.cycles.forEach((c) => cycleNeeds.set(`${c.requirementKey}|${c.parameterKey ?? ''}`, c));
      needEvents ||= h.events;
    }
    const maintenanceHistory: Record<string, MaintenanceHistoryEntry> = { ...base };
    const cycles: Record<string, UsageCount> = {};
    const ref = { maintenanceHistory: base, commissionedAt };

    // One usage query per distinct (parameter, reference time).
    const calls = new Map<string, Promise<UsageResult | null>>();
    const usage = (key: string, since: string): Promise<UsageResult | null> => {
      const k = `${key}|${since}`;
      if (!calls.has(k)) {
        calls.set(k, this.client
          .call<UsageResult>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/usage`, { companyId, query: { key, since, at: now }, timeoutMs: 20_000 })
          .catch((err: unknown) => {
            this.log.warn(`${assetId}: usage of ${key} since ${since} unavailable: ${(err as Error).message}`);
            return null;
          }));
      }
      return calls.get(k)!;
    };

    await Promise.all([
      ...[...runtimeReqs].map(async (req) => {
        // An explicitly supplied figure (e.g. from a future meter import) is not overwritten.
        if (maintenanceHistory[req]?.runtimeHoursSince != null) return;
        const since = usageReference(ref, req);
        if (!since || !runKey) return;
        const u = await usage(runKey, since);
        if (!u) return;
        maintenanceHistory[req] = { ...maintenanceHistory[req], runtimeHoursSince: u.runtimeSeconds / 3600, runtimeComplete: u.complete };
      }),
      ...[...cycleNeeds.values()].map(async (c) => {
        const key = c.parameterKey ?? runKey;
        const since = usageReference(ref, c.requirementKey);
        if (!key || !since) return;
        const u = await usage(key, since);
        if (!u) return;
        cycles[`${c.requirementKey}|${key}`] = { count: u.starts, complete: u.complete, ...(u.complete ? {} : { note: `telemetry covers the period only partly (${Math.round(u.missingSeconds / 60)} min missing)` }) };
      }),
    ]);

    let events: AssetEventInput[] | undefined;
    if (needEvents) {
      events = await this.client
        .call<AssetEventInput[]>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/events`, { companyId })
        .catch((err: unknown) => {
          this.log.warn(`${assetId}: asset events unavailable: ${(err as Error).message}`);
          return undefined;
        });
    }
    return { maintenanceHistory, cycles, ...(events ? { events } : {}) };
  }

  private async persist(
    companyId: string,
    assetId: string,
    e: EffectiveRule,
    ev: RuleEvaluation,
    clearTruth: ReturnType<typeof evaluateClearCondition>,
    context: EvaluationContext,
    detection: { classification: ReturnType<typeof classifyRule>; severity: ReturnType<typeof evaluateSeverity> | null; confidence: ReturnType<typeof assessConfidence> | null; parameters: AssetParameter[] },
    causationId?: string,
  ): Promise<{ phase: AnomalyState['phase']; transition: string }> {
    return this.prisma.$transaction(async (tx) => {
      // One writer per (asset, rule) across all monitoring instances.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rule_state:${assetId}:${e.ruleId}`}))`;
      const row = await tx.ruleState.findUnique({ where: { assetId_ruleId: { assetId, ruleId: e.ruleId } } });
      const prev: AnomalyState = row
        ? { phase: row.phase, conditionSince: row.conditionSince?.toISOString() ?? null, unknownSince: row.unknownSince?.toISOString() ?? null }
        : { phase: 'CLEAR', conditionSince: null, unknownSince: null };
      const { state, transition } = advanceAnomalyState(prev, ev, e.rule, clearTruth);

      const last = await tx.ruleEvaluation.findFirst({ where: { assetId, ruleVersionId: e.ruleVersionId }, orderBy: { evaluatedAt: 'desc' }, select: { outcome: true, evaluatedAt: true } });
      if (!last || last.outcome !== ev.outcome || Date.parse(ev.evaluatedAt) - last.evaluatedAt.getTime() >= HEARTBEAT_MS || transition !== 'NONE') {
        await tx.ruleEvaluation.create({
          data: {
            companyId,
            assetId,
            ruleVersionId: e.ruleVersionId,
            evaluatedAt: new Date(ev.evaluatedAt),
            operatingMode: context.operatingMode,
            outcome: ev.outcome,
            simulation: ev.simulation,
            observed: ev.observed as Prisma.InputJsonValue,
            limitsUsed: ev.limitsUsed as Prisma.InputJsonValue,
            settingsUsed: ev.settingsUsed as Prisma.InputJsonValue,
            reasons: ev.reasons,
            explanation: ev.explanation,
          },
        });
      }
      const stateData = {
        phase: state.phase,
        conditionSince: state.conditionSince ? new Date(state.conditionSince) : null,
        unknownSince: state.unknownSince ? new Date(state.unknownSince) : null,
        lastOutcome: ev.outcome,
      };
      await tx.ruleState.upsert({ where: { assetId_ruleId: { assetId, ruleId: e.ruleId } }, create: { companyId, assetId, ruleId: e.ruleId, ...stateData }, update: stateData });

      // Simulation (unapproved rule) never creates anomalies, alerts or events: it is visible in
      // the evaluation log and rule state only.
      if (e.simulation) return { phase: state.phase, transition };

      const dedupeKey = `${assetId}:${e.rule.ruleKey}`;
      const open = await tx.anomaly.findFirst({ where: { dedupeKey, status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } } });
      const at = new Date(ev.evaluatedAt);
      const cls = detection.classification;
      const sev = detection.severity;
      const severity = sev?.severity ?? e.rule.severity;
      const conf = detection.confidence;
      if (transition === 'RAISED' && !open) {
        // Approved baselines are cited next to approved limits, marked as such.
        const baselinesUsed = Object.fromEntries(Object.entries(ev.baselinesUsed).map(([k, v]) => [`baseline:${k}`, { ...v, kind: 'BASELINE' }]));
        const limitsUsed = { ...ev.limitsUsed, ...(sev?.limitsUsed ?? {}), ...baselinesUsed };
        // Recurrence: the previous anomaly with the same dedupe key (cleared, resolved or dismissed).
        const previous = await tx.anomaly.findFirst({ where: { dedupeKey }, orderBy: { raisedAt: 'desc' }, select: { id: true, occurrence: true, raisedAt: true, clearedAt: true, status: true, reviewOutcome: true } });
        const anomaly = await tx.anomaly.create({
          data: {
            companyId,
            assetId,
            componentId: componentOf(cls.subjectParameterKeys, detection.parameters),
            ruleId: e.ruleId,
            ruleVersionId: e.ruleVersionId,
            dedupeKey,
            severity,
            anomalyType: e.rule.outcome.anomalyType,
            category: cls.category,
            detectionMethod: cls.detectionMethod,
            parameterKeys: cls.parameterKeys,
            classificationBasis: cls.basis,
            operatingMode: context.operatingMode,
            operatingState: context.operatingState,
            interpretation: e.rule.description,
            recommendedAction: e.rule.outcome.recommendedAction,
            conditionSince: new Date(state.conditionSince ?? ev.evaluatedAt),
            raisedAt: at,
            lastEvaluatedAt: at,
            lastDetectedAt: at,
            observed: ev.observed as Prisma.InputJsonValue,
            limitsUsed: limitsUsed as Prisma.InputJsonValue,
            latestObserved: ev.observed as Prisma.InputJsonValue,
            explanation: ev.explanation,
            confidence: conf?.level ?? null,
            confidenceFactors: conf ? (conf.factors as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
            previousOccurrenceId: previous?.id ?? null,
            occurrence: previous ? previous.occurrence + 1 : 1,
          },
        });
        await this.alerts.raiseForAnomaly(tx, companyId, { id: anomaly.id, assetId, componentId: anomaly.componentId, severity, category: cls.category, detectionMethod: cls.detectionMethod, parameterKeys: cls.parameterKeys, previousOccurrenceId: anomaly.previousOccurrenceId }, { title: e.rule.name, message: ev.explanation }, at, causationId);
        await appendAnomalyEvent(tx, companyId, anomaly.id, {
          eventType: 'DETECTED',
          toStatus: 'ACTIVE',
          occurredAt: at,
          payload: {
            ruleKey: e.rule.ruleKey, ruleVersion: e.version, ruleVersionId: e.ruleVersionId, severity, baseSeverity: e.rule.severity,
            escalatedBy: sev?.escalatedBy ?? null, escalationUnknown: sev?.unknown ?? [], category: cls.category, detectionMethod: cls.detectionMethod,
            operatingMode: context.operatingMode, operatingState: context.operatingState, conditionSince: state.conditionSince, explanation: ev.explanation,
            confidence: conf?.level ?? null, confidenceFactors: conf?.factors ?? [],
            occurrence: previous ? previous.occurrence + 1 : 1,
            previousOccurrence: previous ? { id: previous.id, raisedAt: previous.raisedAt.toISOString(), clearedAt: previous.clearedAt?.toISOString() ?? null, status: previous.status, reviewOutcome: previous.reviewOutcome } : null,
          },
        });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.AnomalyDetected,
          module: 'condition-monitoring',
          companyId,
          subject: anomaly.id,
          causationId,
          data: {
            anomalyId: anomaly.id,
            assetId,
            componentId: anomaly.componentId,
            ruleKey: e.rule.ruleKey,
            ruleVersion: e.version,
            ruleVersionId: e.ruleVersionId,
            severity,
            anomalyType: e.rule.outcome.anomalyType,
            category: cls.category,
            detectionMethod: cls.detectionMethod,
            parameterKeys: cls.parameterKeys,
            ...(conf ? { confidence: conf.level } : {}),
            occurrence: anomaly.occurrence,
            previousOccurrenceId: anomaly.previousOccurrenceId,
            observed: ev.observed,
            limitsUsed,
            settingsUsed: ev.settingsUsed,
            explanation: ev.explanation,
            ruleType: e.rule.ruleType,
            triggerKind: triggerKindForRule(e.rule.ruleType),
            context,
            ...(ev.eventsUsed?.length ? { events: ev.eventsUsed.map((x) => ({ eventId: x.id, eventType: x.eventType, occurredAt: x.occurredAt, componentType: x.componentType ?? null })) } : {}),
          },
        });
        // Phase 4 M6: a condition raised again after maintenance is a recurrence after maintenance.
        if (previous) await this.postMaintenance.onOccurrenceRaised(tx, companyId, { id: anomaly.id, assetId, dedupeKey, raisedAt: at, occurrence: anomaly.occurrence }, causationId);
      } else if (transition === 'CLEARED' && open) {
        await tx.anomaly.update({ where: { id: open.id }, data: { status: 'CLEARED', clearedAt: at, clearedBy: 'RULE', lastEvaluatedAt: at, dataUnknownSince: null } });
        await this.alerts.resolveForAnomaly(tx, companyId, open.id, 'RULE', at, undefined, causationId);
        await appendAnomalyEvent(tx, companyId, open.id, {
          eventType: 'CLEARED', fromStatus: open.status, toStatus: 'CLEARED', occurredAt: at,
          payload: { clearedBy: 'RULE', clearCondition: e.rule.clearCondition ? 'TRUE' : null, observed: ev.observed, explanation: ev.explanation, note: 'The condition no longer holds. This is not a verified maintenance outcome.' },
        });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.AnomalyCleared,
          module: 'condition-monitoring',
          companyId,
          subject: open.id,
          causationId,
          data: { anomalyId: open.id, assetId, clearedAt: ev.evaluatedAt, clearedBy: 'RULE' },
        });
      } else if (open) {
        const unknownSince = state.unknownSince ? new Date(state.unknownSince) : null;
        const triggered = ev.outcome === 'TRIGGERED';
        const escalate = triggered && severityRank(severity) > severityRank(open.severity);
        await tx.anomaly.update({
          where: { id: open.id },
          data: {
            lastEvaluatedAt: at,
            dataUnknownSince: unknownSince,
            ...(triggered ? { detectionCount: { increment: 1 }, lastDetectedAt: at, latestObserved: ev.observed as Prisma.InputJsonValue } : {}),
            ...(escalate ? { severity } : {}),
            ...(conf ? { confidence: conf.level, confidenceFactors: conf.factors as unknown as Prisma.InputJsonValue } : {}),
          },
        });
        if (conf && open.confidence && conf.level !== open.confidence) {
          await appendAnomalyEvent(tx, companyId, open.id, { eventType: 'CONFIDENCE_CHANGED', occurredAt: at, payload: { from: open.confidence, to: conf.level, factors: conf.factors } });
        }
        if (escalate) {
          await this.alerts.severityRaised(tx, companyId, open.id, severity, at);
          await appendAnomalyEvent(tx, companyId, open.id, {
            eventType: 'SEVERITY_ESCALATED', occurredAt: at,
            payload: { from: open.severity, to: severity, escalatedBy: sev?.escalatedBy ?? null, limitsUsed: sev?.limitsUsed ?? {}, observed: ev.observed },
          });
        }
        if (!open.dataUnknownSince && unknownSince) {
          await appendAnomalyEvent(tx, companyId, open.id, { eventType: 'DATA_UNAVAILABLE', occurredAt: at, payload: { outcome: ev.outcome, reasons: ev.reasons, note: 'Missing data never clears an anomaly.' } });
        } else if (open.dataUnknownSince && !unknownSince) {
          await appendAnomalyEvent(tx, companyId, open.id, { eventType: 'DATA_RESTORED', occurredAt: at, payload: { outcome: ev.outcome, unknownSince: open.dataUnknownSince.toISOString() } });
        }
      }
      return { phase: state.phase, transition };
    });
  }

  /**
   * Raises, refreshes and clears instrumentation anomalies (sensor, communication, data quality)
   * for one asset. They have no rule; they never propose equipment maintenance. One open anomaly
   * per (asset, subject); an anomaly clears when its subject no longer shows the condition.
   */
  private async persistInstrumentation(
    companyId: string,
    assetId: string,
    findings: InstrumentationFinding[],
    effective: EffectiveRule[],
    context: EvaluationContext,
    at: Date,
    causationId?: string,
  ): Promise<{ subjectKey: string; status: string; transition: 'RAISED' | 'CLEARED' | 'NONE' }[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sensor_health:${assetId}`}))`;
      const out: { subjectKey: string; status: string; transition: 'RAISED' | 'CLEARED' | 'NONE' }[] = [];
      const open = await tx.anomaly.findMany({ where: { companyId, assetId, detectionMethod: 'SENSOR_HEALTH', status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } } });
      const openBySubject = new Map(open.map((a) => [a.subjectKey, a]));
      for (const f of findings) {
        const affected = effective.filter((e) => e.rule.inputs.some((i) => f.parameterKeys.includes(i.parameterKey))).map((e) => `${e.rule.ruleKey}${e.simulation ? ' (simulation)' : ''}`);
        const observed = { status: f.status, parameterKeys: f.parameterKeys, dataPointIds: f.dataPointIds, affectedRules: affected };
        const existing = openBySubject.get(f.subjectKey);
        if (existing) {
          await tx.anomaly.update({ where: { id: existing.id }, data: { lastEvaluatedAt: at, lastDetectedAt: at, detectionCount: { increment: 1 }, latestObserved: observed as Prisma.InputJsonValue } });
          out.push({ subjectKey: f.subjectKey, status: f.status, transition: 'NONE' });
          continue;
        }
        const explanation = `${f.explanation}.${affected.length ? ` Equipment rules that cannot be evaluated meanwhile: ${affected.join(', ')}.` : ''} This is an instrumentation condition, not an equipment condition.`;
        const anomaly = await tx.anomaly.create({
          data: {
            companyId,
            assetId,
            ruleId: null,
            ruleVersionId: null,
            dedupeKey: `${assetId}:sensor:${f.subjectKey}`,
            severity: f.severity,
            anomalyType: `INSTRUMENTATION_${f.status}`,
            category: f.category,
            detectionMethod: 'SENSOR_HEALTH',
            parameterKeys: f.parameterKeys,
            subjectKey: f.subjectKey,
            classificationBasis: 'sensor-health assessment from the data point configuration (stale-after time, sensor range) and gateway status',
            operatingMode: context.operatingMode,
            operatingState: context.operatingState,
            interpretation: 'The measurement chain (sensor, field connection or gateway) is not delivering usable data. Equipment condition for these parameters is unknown, not normal.',
            recommendedAction: f.recommendedAction,
            conditionSince: at,
            raisedAt: at,
            lastEvaluatedAt: at,
            lastDetectedAt: at,
            observed: observed as Prisma.InputJsonValue,
            limitsUsed: {},
            latestObserved: observed as Prisma.InputJsonValue,
            explanation,
          },
        });
        await this.alerts.raiseForAnomaly(tx, companyId, { id: anomaly.id, assetId, componentId: null, severity: f.severity, category: f.category, detectionMethod: 'SENSOR_HEALTH', parameterKeys: f.parameterKeys, previousOccurrenceId: null }, { title: instrumentationTitle(f), message: explanation }, at, causationId);
        await appendAnomalyEvent(tx, companyId, anomaly.id, { eventType: 'DETECTED', toStatus: 'ACTIVE', occurredAt: at, payload: { ...observed, category: f.category, detectionMethod: 'SENSOR_HEALTH', explanation } });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.AnomalyDetected,
          module: 'condition-monitoring',
          companyId,
          subject: anomaly.id,
          causationId,
          data: { anomalyId: anomaly.id, assetId, componentId: null, ruleKey: null, severity: f.severity, anomalyType: anomaly.anomalyType, category: f.category, detectionMethod: 'SENSOR_HEALTH', parameterKeys: f.parameterKeys, observed, explanation, context },
        });
        out.push({ subjectKey: f.subjectKey, status: f.status, transition: 'RAISED' });
      }
      const current = new Set(findings.map((f) => f.subjectKey));
      for (const a of open) {
        if (a.subjectKey && current.has(a.subjectKey)) continue;
        await tx.anomaly.update({ where: { id: a.id }, data: { status: 'CLEARED', clearedAt: at, clearedBy: 'SENSOR_HEALTH', lastEvaluatedAt: at } });
        await this.alerts.resolveForAnomaly(tx, companyId, a.id, 'SENSOR_HEALTH', at, undefined, causationId);
        await appendAnomalyEvent(tx, companyId, a.id, { eventType: 'CLEARED', fromStatus: a.status, toStatus: 'CLEARED', occurredAt: at, payload: { clearedBy: 'SENSOR_HEALTH', note: 'Usable data returned (or the data point is no longer mapped or active).' } });
        await this.outbox.add(tx, { type: EVENT_TYPES.AnomalyCleared, module: 'condition-monitoring', companyId, subject: a.id, causationId, data: { anomalyId: a.id, assetId, clearedAt: at.toISOString(), clearedBy: 'SENSOR_HEALTH' } });
        out.push({ subjectKey: a.subjectKey ?? a.id, status: 'OK', transition: 'CLEARED' });
      }
      return out;
    });
  }
}

/** The component the judged parameters belong to, when they all belong to one. */
function componentOf(subjectKeys: string[], parameters: AssetParameter[]): string | null {
  const ids = new Set(subjectKeys.map((k) => parameters.find((x) => x.parameterKey === k)?.componentId ?? null));
  const [only] = [...ids];
  return ids.size === 1 && only ? only : null;
}

function instrumentationTitle(f: InstrumentationFinding): string {
  const what = f.parameterKeys.join(', ');
  switch (f.status) {
    case 'COMMUNICATION_LOST': return `Communication lost: ${what}`;
    case 'NO_DATA': return `No data received: ${what}`;
    case 'STALE': return `Sensor not reporting: ${what}`;
    case 'SENSOR_FAULT': return `Sensor fault: ${what}`;
    case 'DATA_QUALITY': return `Unusable data: ${what}`;
    case 'CALIBRATION_OVERDUE': return `Calibration overdue: ${what}`;
  }
}
