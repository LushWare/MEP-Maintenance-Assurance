import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ContextPriority, OperationalImpact, Severity } from '@tscrm/assurance-contracts';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { appendAlertEvent } from './alert-history';

/** What asset-service's context evaluation returns (the fields used here). */
interface ContextEvaluation {
  at: string;
  affectedAreas: { areaId: string; code: string; relation: string; path: string[]; criticality: string | null; complianceCritical: boolean; alternativeServers: string[] }[];
  impact: { impact: OperationalImpact; allInactive: boolean; complianceCritical: boolean; backupDeclared: boolean; reasons: string[]; areas: { areaId: string; code: string; occupancy: string | null; active: boolean; impact: string }[] };
  priority: { priority: ContextPriority; baseline: ContextPriority; impact: OperationalImpact; policyApplied: boolean; reasons: string[] } | null;
  policy: { id: string; version: number } | null;
}

const REASSESS_MS = Number(process.env.ALERT_CONTEXT_REASSESS_SECONDS ?? 900) * 1000;
const PRIORITY_RANK: ContextPriority[] = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'EMERGENCY'];

/**
 * Contextual priority of condition alerts (Phase 5, brief §16.9). After an alert is committed, the
 * context engine (asset-service) says which areas the asset affects, whether they are in use and
 * how the tenant's approved policy adjusts priority. The result is stored beside the alert with
 * its reasons. Technical severity is never changed, and a CRITICAL condition is never below HIGH
 * (DB check). Re-assessed periodically because occupancy follows the schedules.
 */
@Injectable()
export class AlertContextService {
  private readonly log = new Logger('AlertContext');

  constructor(private readonly prisma: PrismaService, private readonly client: ServiceClient, private readonly outbox: OutboxService) {}

  /** Assesses one alert now. Returns null if the context cannot be read (the alert keeps its severity). */
  async assess(companyId: string, alertId: string, now = new Date()) {
    const alert = await this.prisma.alert.findFirst({ where: { id: alertId, companyId } });
    if (!alert) throw new NotFoundException('Alert not found');
    if (alert.status === 'CLOSED' || alert.status === 'RESOLVED') return { alertId, skipped: `alert is ${alert.status}` };
    let ev: ContextEvaluation;
    try {
      ev = await this.client.call<ContextEvaluation>('asset-service', `/v1/internal/assets/${encodeURIComponent(alert.assetId)}/context-evaluation`, {
        companyId, query: { severity: alert.severity, at: now.toISOString() },
      });
    } catch (e) {
      this.log.warn(`context of alert ${alertId}: ${(e as Error).message}`);
      return null;
    }
    if (!ev.priority) return null;
    const priority = ev.priority.priority;
    const context = {
      severity: alert.severity as Severity,
      baseline: ev.priority.baseline,
      policyApplied: ev.priority.policyApplied,
      policyVersion: ev.policy?.version ?? null,
      reasons: [...ev.priority.reasons, ...ev.impact.reasons],
      allInactive: ev.impact.allInactive,
      complianceCritical: ev.impact.complianceCritical,
      backupDeclared: ev.impact.backupDeclared,
      areas: ev.affectedAreas.map((a) => {
        const i = ev.impact.areas.find((x) => x.areaId === a.areaId);
        return { areaId: a.areaId, code: a.code, relation: a.relation, path: a.path, criticality: a.criticality, complianceCritical: a.complianceCritical, occupancy: i?.occupancy ?? null, active: i?.active ?? null, impact: i?.impact ?? null, alternativeServers: a.alternativeServers };
      }),
      evaluatedAt: ev.at,
    };
    const changed = alert.contextPriority !== priority || alert.operationalImpact !== ev.impact.impact;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`alert_context:${alertId}`}))`;
      const cur = await tx.alert.findUniqueOrThrow({ where: { id: alertId } });
      if (cur.status === 'CLOSED' || cur.status === 'RESOLVED') return;
      // The severity may have risen meanwhile: never store a priority worked out for a lower one.
      if (cur.severity !== alert.severity) return;
      await tx.alert.update({ where: { id: alertId }, data: { contextPriority: priority, operationalImpact: ev.impact.impact, context: context as unknown as Prisma.InputJsonValue, contextEvaluatedAt: now } });
      if (!changed) return;
      await appendAlertEvent(tx, companyId, alertId, {
        eventType: 'CONTEXT_ASSESSED', occurredAt: now,
        payload: { from: alert.contextPriority, to: priority, operationalImpact: ev.impact.impact, policyVersion: ev.policy?.version ?? null, reasons: context.reasons.slice(0, 20) },
      });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.ConditionAlertContextAssessed, module: 'monitoring-alerts', companyId, subject: alertId,
        data: {
          alertId, assetId: alert.assetId, anomalyId: alert.anomalyId, severity: alert.severity, contextPriority: priority,
          previousContextPriority: (alert.contextPriority ?? null) as ContextPriority | null, operationalImpact: ev.impact.impact,
          policyApplied: ev.priority!.policyApplied, policyVersion: ev.policy?.version ?? null, affectedAreaIds: ev.affectedAreas.map((a) => a.areaId),
        },
      });
    });
    return { alertId, contextPriority: priority, operationalImpact: ev.impact.impact, changed, context };
  }

  /** Alerts without a context assessment, with a stale one, or assessed for a lower severity. */
  async assessDue(now = new Date(), limit = 100): Promise<number> {
    const stale = new Date(now.getTime() - REASSESS_MS);
    const rows = await this.prisma.alert.findMany({
      where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] }, OR: [{ contextEvaluatedAt: null }, { contextEvaluatedAt: { lt: stale } }] },
      select: { id: true, companyId: true },
      orderBy: [{ contextEvaluatedAt: { sort: 'asc', nulls: 'first' } }],
      take: limit,
    });
    let n = 0;
    for (const r of rows) {
      const res = await this.assess(r.companyId, r.id, now).catch((e: Error) => { this.log.warn(`alert ${r.id}: ${e.message}`); return null; });
      if (res && 'changed' in res && res.changed) n++;
    }
    return n;
  }

  /** On request (person): assess now. */
  assessFor(p: Principal, alertId: string) {
    return this.assess(p.companyId, alertId);
  }
}

/** Sort key for lists: contextual priority first when assessed, else severity. */
export const contextRank = (a: { contextPriority: string | null; severity: string }) =>
  a.contextPriority ? PRIORITY_RANK.indexOf(a.contextPriority as ContextPriority) : ({ INFO: 1, WARNING: 2, CRITICAL: 3 } as Record<string, number>)[a.severity] ?? 0;
