import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { EngineeringRule } from '@tscrm/assurance-contracts';
import { EVENT_TYPES, OutboxService, PrismaService, ServiceClient, type DomainEvent, type Principal } from '@tscrm/service-kit';
import { ContentResolver } from '../content-resolver';

interface AnomalyDetectedData {
  anomalyId: string;
  assetId: string;
  ruleKey: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  explanation: string;
}

/** Initial priority from rule severity. A supervisor can still reject or re-prioritise. */
const PRIORITY: Record<AnomalyDetectedData['severity'], 'LOW' | 'NORMAL' | 'HIGH'> = { INFO: 'LOW', WARNING: 'NORMAL', CRITICAL: 'HIGH' };

/**
 * Maintenance recommendations. The engine only PROPOSES; a maintenance supervisor decides.
 * Nothing becomes work without that human decision.
 */
@Injectable()
export class RecommendationsService {
  private readonly log = new Logger('Recommendations');

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly content: ContentResolver,
    private readonly outbox: OutboxService,
  ) {}

  /** AnomalyDetected handler. Idempotent: one recommendation per (anomaly, requirement version). */
  async onAnomalyDetected(e: DomainEvent): Promise<void> {
    const d = e.data as unknown as AnomalyDetectedData;
    const rule = await this.client.call<{ document: EngineeringRule }>('monitoring-service', `/v1/rules/${encodeURIComponent(d.ruleKey)}`, { companyId: e.companyid });
    const outcome = rule.document.outcome;
    if (outcome.createRecommendation !== 'AUTO_PROPOSE') return;
    for (const key of outcome.recommendedRequirementKeys ?? []) {
      const req = await this.content.requirement(e.companyid, key);
      await this.prisma.$transaction(async (tx) => {
        const exists = await tx.maintenanceRecommendation.findFirst({ where: { anomalyId: d.anomalyId, requirementVersionId: req.id } });
        if (exists) return;
        const explanation = `${outcome.recommendedAction ?? req.document.title}\n${d.explanation}`;
        const rec = await tx.maintenanceRecommendation.create({
          data: {
            companyId: e.companyid,
            assetId: d.assetId,
            requirementVersionId: req.id,
            anomalyId: d.anomalyId,
            triggerKind: 'RULE',
            priority: PRIORITY[d.severity],
            explanation,
            proposedBy: 'system:condition-monitoring',
          },
        });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.MaintenanceRecommended,
          module: 'maintenance-planning',
          companyId: e.companyid,
          subject: rec.id,
          causationId: e.id,
          data: { recommendationId: rec.id, assetId: d.assetId, requirementKey: key, requirementVersionId: req.id, anomalyId: d.anomalyId, priority: rec.priority, triggerKind: 'RULE', explanation },
        });
      });
    }
    this.log.log(`recommendations proposed for anomaly ${d.anomalyId}`);
  }

  list(p: Principal, status?: string, assetId?: string) {
    const statuses = ['PROPOSED', 'APPROVED', 'REJECTED', 'WORK_ORDER_CREATED', 'SUPERSEDED', 'EXPIRED'] as const;
    const s = statuses.find((x) => x === status);
    return this.prisma.maintenanceRecommendation.findMany({
      where: { companyId: p.companyId, ...(assetId ? { assetId } : {}), ...(s ? { status: s } : { status: 'PROPOSED' }) },
      include: { requirementVersion: { select: { version: true, status: true, requirement: { select: { requirementKey: true, title: true } } } } },
      orderBy: { proposedAt: 'desc' },
      take: 200,
    });
  }

  async decide(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    const rec = await this.prisma.maintenanceRecommendation.findFirst({ where: { id, companyId: p.companyId } });
    if (!rec) throw new NotFoundException('Recommendation not found');
    if (rec.status !== 'PROPOSED') throw new ConflictException(`Recommendation is ${rec.status}`);
    return this.prisma.maintenanceRecommendation.update({
      where: { id },
      data: { status: decision, decidedBy: p.id, decidedAt: new Date(), decisionComment: comment ?? null },
    });
  }
}
