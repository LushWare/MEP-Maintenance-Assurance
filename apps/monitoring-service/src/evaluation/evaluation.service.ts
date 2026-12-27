import { Injectable, Logger } from '@nestjs/common';
import {
  advanceAnomalyState,
  aggregate,
  determineOperatingMode,
  evaluateClearCondition,
  evaluateRule,
  requiredData,
  resolveSetting,
  type AnomalyState,
  type EngineeringContext,
  type MaintenanceHistoryEntry,
  type RuleEvaluation,
  type Sample,
} from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient } from '@tscrm/service-kit';
import { RulesService, type EffectiveRule } from '../rules/rules.service';

type Ctx = EngineeringContext & { monitoringEnabled: boolean; commissionedAt: string | null; status: string };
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
    const mode = determineOperatingMode(ctx.equipmentType, {
      now,
      command: boolAt(cmdKey),
      runStatus,
      runningSince,
      settleSeconds,
      maintenanceOverride: maintenance.maintenanceOverride,
      occupancy: null, // operating schedules are not modelled yet: AHUs are treated as unoccupied
    });

    const results: AssetEvaluationResult['rules'] = [];
    for (const e of effective) {
      const input = { now, operatingMode: mode.mode, samples, maintenanceHistory: maintenance.history, commissionedAt: ctx.commissionedAt };
      const ev = evaluateRule(e.rule, ctx, input, { allowUnapprovedRule: e.simulation });
      const clearTruth = ev.outcome === 'NOT_TRIGGERED' ? evaluateClearCondition(e.rule, ctx, input) : null;
      const r = await this.persist(companyId, assetId, e, ev, clearTruth, mode.mode, opts.causationId);
      results.push({ ruleKey: ev.ruleKey, ruleVersion: ev.ruleVersion, outcome: ev.outcome, simulation: ev.simulation, reasons: ev.reasons, explanation: ev.explanation, scope: e.scope, ...r });
    }
    const raised = results.filter((r) => r.transition === 'RAISED').length;
    if (raised) this.log.log(`${assetId}: ${raised} anomaly(ies) raised (${opts.trigger})`);
    return { assetId, evaluatedAt: now, operatingMode: mode, rules: results };
  }

  private async persist(
    companyId: string,
    assetId: string,
    e: EffectiveRule,
    ev: RuleEvaluation,
    clearTruth: ReturnType<typeof evaluateClearCondition>,
    operatingMode: string,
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
            operatingMode,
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
            explanation: ev.explanation,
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
