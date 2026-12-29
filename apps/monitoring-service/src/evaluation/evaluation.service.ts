import { Injectable, Logger } from '@nestjs/common';
import {
  advanceAnomalyState,
  aggregate,
  determineOperatingMode,
  evaluateClearCondition,
  evaluateRule,
  occupancyAt,
  requiredData,
  requiredHistory,
  resolveSetting,
  triggerKindForRule,
  usageReference,
  type AnomalyState,
  type AssetEventInput,
  type EngineeringContext,
  type MaintenanceHistoryEntry,
  type RuleEvaluation,
  type Sample,
  type ScheduleInput,
  type UsageCount,
  type UsageResult,
} from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient } from '@tscrm/service-kit';
import { RulesService, type EffectiveRule } from '../rules/rules.service';

type Ctx = EngineeringContext & {
  monitoringEnabled: boolean;
  commissionedAt: string | null;
  status: string;
  areaCriticality?: string | null;
  schedules?: ScheduleInput[];
};
/** What an anomaly was raised in: carried on AnomalyDetected so the recommendation can set its priority. */
interface EvaluationContext { assetCriticality: string | null; areaCriticality: string | null; occupancyState: string | null; operatingMode: string }
interface AssetParameters { parameters: { id: string; parameterKey: string }[] }
interface MaintenanceContext { maintenanceOverride: boolean; history: Record<string, MaintenanceHistoryEntry> }

/** Platform data-handling setting (not an equipment limit): how fresh run status must be to trust the operating mode. */
const RUN_STATUS_MAX_AGE_SECONDS = Number(process.env.MONITORING_RUN_STATUS_MAX_AGE_SECONDS ?? 600);
/** Write an evaluation row on every outcome change, and otherwise at most this often per (asset, rule). */
const HEARTBEAT_MS = 3600_000;

export interface AssetEvaluationResult {
  assetId: string;
  evaluatedAt: string;
  skipped?: string;
  operatingMode?: { mode: string; reason: string };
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
    if (!effective.length) return { assetId, evaluatedAt: now, skipped: 'no rules apply', rules: [] };

    const [params, maintenance] = await Promise.all([
      this.client.call<AssetParameters>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/parameters`, { companyId }),
      this.client.call<MaintenanceContext>('assurance-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/maintenance-context`, { companyId }),
    ]);
    const runKey = params.parameters.find((x) => x.parameterKey.endsWith('run_status'))?.parameterKey;
    const cmdKey = params.parameters.find((x) => x.parameterKey.endsWith('.command'))?.parameterKey;
    const settle = resolveSetting(ctx, 'assessment.start_up_settle_seconds');
    const settleSeconds = settle.ok ? settle.value : null;

    const needs = new Map<string, number>();
    for (const e of effective) for (const d of requiredData(e.rule)) needs.set(d.parameterKey, Math.max(needs.get(d.parameterKey) ?? 0, d.lookbackSeconds));
    const stateLookback = Math.max(RUN_STATUS_MAX_AGE_SECONDS, settleSeconds ?? 0) + 300;
    for (const k of [runKey, cmdKey]) if (k) needs.set(k, Math.max(needs.get(k) ?? 0, stateLookback));
    const lookback = Math.min(7 * 86400, Math.max(60, ...needs.values()));
    const samples = needs.size
      ? await this.client.call<Record<string, Sample[]>>('telemetry-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/samples`, {
          companyId,
          query: { keys: [...needs.keys()].join(','), lookbackSeconds: lookback, at: now },
          timeoutMs: 20_000,
        })
      : {};

    const boolAt = (key: string | undefined): boolean | null => {
      if (!key) return null;
      const a = aggregate(samples[key] ?? [], { aggregation: 'LATEST', maxAgeSeconds: RUN_STATUS_MAX_AGE_SECONDS }, now);
      return a.ok && typeof a.value === 'boolean' ? a.value : null;
    };
    const runStatus = boolAt(runKey);
    let runningSince: string | null = null;
    if (runStatus === true && runKey) {
      const good = (samples[runKey] ?? []).filter((s) => s.quality === 'GOOD').sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
      for (let i = good.length - 1; i >= 0 && good[i]!.value === true; i--) runningSince = good[i]!.measuredAt;
    }
    // Occupancy from the served areas' operating schedules; SETBACK and HOLIDAY run reduced, so
    // only OCCUPIED selects the occupied operating mode.
    const occupancyState = occupancyAt(ctx.schedules ?? [], now);
    if (occupancyState) ctx.contextAttributes = { ...(ctx.contextAttributes ?? {}), 'schedule.occupancyState': occupancyState };
    const mode = determineOperatingMode(ctx.equipmentType, {
      now,
      command: boolAt(cmdKey),
      runStatus,
      runningSince,
      settleSeconds,
      maintenanceOverride: maintenance.maintenanceOverride,
      occupancy: occupancyState === null ? null : occupancyState === 'OCCUPIED' ? 'OCCUPIED' : 'UNOCCUPIED',
    });
    const history = await this.usageHistory(companyId, assetId, effective, maintenance.history, ctx.commissionedAt, runKey ?? null, now);
    const evalContext: EvaluationContext = { assetCriticality: ctx.criticality ?? null, areaCriticality: ctx.areaCriticality ?? null, occupancyState, operatingMode: mode.mode };

    const results: AssetEvaluationResult['rules'] = [];
    for (const e of effective) {
      const input = { now, operatingMode: mode.mode, samples, maintenanceHistory: history.maintenanceHistory, commissionedAt: ctx.commissionedAt, cycles: history.cycles, runStatusKey: runKey ?? null, events: history.events };
      const ev = evaluateRule(e.rule, ctx, input, { allowUnapprovedRule: e.simulation });
      const clearTruth = ev.outcome === 'NOT_TRIGGERED' ? evaluateClearCondition(e.rule, ctx, input) : null;
      const r = await this.persist(companyId, assetId, e, ev, clearTruth, evalContext, opts.causationId);
      results.push({ ruleKey: ev.ruleKey, ruleVersion: ev.ruleVersion, outcome: ev.outcome, simulation: ev.simulation, reasons: ev.reasons, explanation: ev.explanation, scope: e.scope, ...r });
    }
    const raised = results.filter((r) => r.transition === 'RAISED').length;
    if (raised) this.log.log(`${assetId}: ${raised} anomaly(ies) raised (${opts.trigger})`);
    return { assetId, evaluatedAt: now, operatingMode: mode, rules: results };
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
      if (transition === 'RAISED' && !open) {
        const anomaly = await tx.anomaly.create({
          data: {
            companyId,
            assetId,
            ruleId: e.ruleId,
            ruleVersionId: e.ruleVersionId,
            dedupeKey,
            severity: e.rule.severity,
            anomalyType: e.rule.outcome.anomalyType,
            conditionSince: new Date(state.conditionSince ?? ev.evaluatedAt),
            raisedAt: at,
            lastEvaluatedAt: at,
            observed: ev.observed as Prisma.InputJsonValue,
            limitsUsed: ev.limitsUsed as Prisma.InputJsonValue,
            explanation: ev.explanation,
          },
        });
        await tx.alert.create({ data: { companyId, anomalyId: anomaly.id, assetId, severity: e.rule.severity, title: e.rule.name, message: ev.explanation } });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.AnomalyDetected,
          module: 'condition-monitoring',
          companyId,
          subject: anomaly.id,
          causationId,
          data: {
            anomalyId: anomaly.id,
            assetId,
            componentId: null,
            ruleKey: e.rule.ruleKey,
            ruleVersion: e.version,
            ruleVersionId: e.ruleVersionId,
            severity: e.rule.severity,
            anomalyType: e.rule.outcome.anomalyType,
            observed: ev.observed,
            limitsUsed: ev.limitsUsed,
            settingsUsed: ev.settingsUsed,
            explanation: ev.explanation,
            ruleType: e.rule.ruleType,
            triggerKind: triggerKindForRule(e.rule.ruleType),
            context,
            ...(ev.eventsUsed?.length ? { events: ev.eventsUsed.map((x) => ({ eventId: x.id, eventType: x.eventType, occurredAt: x.occurredAt, componentType: x.componentType ?? null })) } : {}),
          },
        });
      } else if (transition === 'CLEARED' && open) {
        await tx.anomaly.update({ where: { id: open.id }, data: { status: 'CLEARED', clearedAt: at, clearedBy: 'RULE', lastEvaluatedAt: at, dataUnknownSince: null } });
        await tx.alert.updateMany({ where: { anomalyId: open.id, status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: at } });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.AnomalyCleared,
          module: 'condition-monitoring',
          companyId,
          subject: open.id,
          causationId,
          data: { anomalyId: open.id, assetId, clearedAt: ev.evaluatedAt, clearedBy: 'RULE' },
        });
      } else if (open) {
        await tx.anomaly.update({ where: { id: open.id }, data: { lastEvaluatedAt: at, dataUnknownSince: state.unknownSince ? new Date(state.unknownSince) : null } });
      }
      return { phase: state.phase, transition };
    });
  }
}
