import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { canonicalJson, type EngineeringRule, type SourceReference } from '@tscrm/assurance-contracts';
import { procedureOutput, recommendationPriority, sha256Hex, triggerKindForRule, type ProcedureOutput } from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient, type DomainEvent, type Principal } from '@tscrm/service-kit';
import { ContentResolver } from '../content-resolver';

interface AnomalyDetectedData {
  anomalyId: string;
  assetId: string;
  /** null for instrumentation (sensor-health) anomalies, which no engineering rule raises. */
  ruleKey: string | null;
  detectionMethod?: string;
  category?: string;
  ruleVersion?: string;
  ruleVersionId?: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  anomalyType?: string;
  explanation: string;
  observed?: unknown;
  limitsUsed?: unknown;
  settingsUsed?: unknown;
  ruleType?: string;
  triggerKind?: string;
  context?: { assetCriticality?: string | null; areaCriticality?: string | null; occupancyState?: string | null; operatingMode?: string | null };
  events?: { eventId: string; eventType: string; occurredAt: string; componentType?: string | null }[];
}

interface ApprovedKnowledge {
  knowledge: { id: string; knowledgeKey: string; version: number; title: string; category: string; approvalId: string | null; approvedAt: string | null; links: unknown[]; sources: unknown[] }[];
  references: { referenceKey: string; id: string | null; title: string | null; status: string }[];
}

interface AssetContext { configuration: Record<string, string> }

/** Version of the basis document below (doc 23 §5). */
const BASIS_SCHEMA = 'hvactor.assurance.recommendation-basis/v1';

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
    // Sensor and communication faults never propose equipment maintenance. An instrumentation path
    // (check the sensor, not the equipment) is added with the recommendation engine (Phase 4, Milestone 4).
    if (!d.ruleKey || d.detectionMethod === 'SENSOR_HEALTH') return;
    const rule = await this.client.call<{ document: EngineeringRule }>('monitoring-service', `/v1/rules/${encodeURIComponent(d.ruleKey)}`, { companyId: e.companyid });
    const outcome = rule.document.outcome;
    if (outcome.createRecommendation !== 'AUTO_PROPOSE') return;
    const triggerKind = triggerKindForRule(d.ruleType ?? rule.document.ruleType);
    // Context-aware priority: severity gives the base, assessed criticality can only raise it.
    const priority = recommendationPriority({ severity: d.severity, assetCriticality: d.context?.assetCriticality, areaCriticality: d.context?.areaCriticality });
    const asset = await this.client.call<AssetContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(d.assetId)}/engineering-context`, { companyId: e.companyid });
    for (const key of outcome.recommendedRequirementKeys ?? []) {
      const req = await this.content.requirement(e.companyid, key);
      const exists = await this.prisma.maintenanceRecommendation.findFirst({ where: { anomalyId: d.anomalyId, requirementVersionId: req.id }, select: { id: true } });
      if (exists) continue;
      const basis = await this.basis(e.companyid, d, rule.document, req, asset, triggerKind, priority);
      const basisSha256 = sha256Hex(canonicalJson(basis));
      await this.prisma.$transaction(async (tx) => {
        const again = await tx.maintenanceRecommendation.findFirst({ where: { anomalyId: d.anomalyId, requirementVersionId: req.id }, select: { id: true } });
        if (again) return;
        const explanation = `${outcome.recommendedAction ?? req.document.title}\n${d.explanation}`;
        const rec = await tx.maintenanceRecommendation.create({
          data: {
            companyId: e.companyid,
            assetId: d.assetId,
            requirementVersionId: req.id,
            anomalyId: d.anomalyId,
            triggerKind,
            priority: priority.priority,
            explanation,
            proposedBy: 'system:condition-monitoring',
            basis: basis as Prisma.InputJsonValue,
            basisSha256,
          },
        });
        await this.outbox.add(tx, {
          type: EVENT_TYPES.MaintenanceRecommended,
          module: 'maintenance-planning',
          companyId: e.companyid,
          subject: rec.id,
          causationId: e.id,
          data: { recommendationId: rec.id, assetId: d.assetId, requirementKey: key, requirementVersionId: req.id, anomalyId: d.anomalyId, priority: rec.priority, triggerKind, explanation, basisSha256 },
        });
      });
    }
    this.log.log(`recommendations proposed for anomaly ${d.anomalyId}`);
  }

  /**
   * What the recommendation rests on, frozen when it is proposed: the trigger (rule, values,
   * limits, settings, events, context), the requirement and the procedure as rendered for this
   * asset's configuration, every cited source with its catalogue status, the tenant's APPROVED
   * engineering knowledge about these keys, the priority reasons, and the gaps that stop the
   * basis from being fully approved. Nothing here is generated: it is assembled from records.
   */
  private async basis(
    companyId: string,
    d: AnomalyDetectedData,
    rule: EngineeringRule,
    req: Awaited<ReturnType<ContentResolver['requirement']>>,
    asset: AssetContext,
    triggerKind: string,
    priority: { priority: string; reasons: string[] },
  ) {
    const gaps: string[] = [];
    if (req.status !== 'APPROVED') gaps.push(`Requirement ${req.document.requirementKey} v${req.version} is ${req.status}, not APPROVED`);

    let procedure: { key: string; versionId: string; version: string; status: string; documentSha256: string | null; title: string; output: ProcedureOutput } | null = null;
    let procedureRefs: SourceReference[] = [];
    try {
      const proc = await this.content.procedure(companyId, req.document.procedureKey);
      procedure = { key: proc.document.procedureKey, versionId: proc.id, version: proc.version, status: proc.status, documentSha256: proc.documentSha256 ?? null, title: proc.document.title, output: procedureOutput(proc.document, asset.configuration ?? {}) };
      procedureRefs = proc.document.references ?? [];
      if (proc.status !== 'APPROVED') gaps.push(`Procedure ${proc.document.procedureKey} v${proc.version} is ${proc.status}, not APPROVED`);
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
      gaps.push(`Procedure ${req.document.procedureKey} is not in the catalogue`);
    }

    const cited = new Map<string, { referenceKey: string; citedBy: string[]; sections: string[]; notes: string[] }>();
    const cite = (refs: SourceReference[] | undefined, by: string) => {
      for (const r of refs ?? []) {
        const c = cited.get(r.referenceKey) ?? { referenceKey: r.referenceKey, citedBy: [], sections: [], notes: [] };
        if (!c.citedBy.includes(by)) c.citedBy.push(by);
        if (r.section && !c.sections.includes(r.section)) c.sections.push(r.section);
        if (r.note && !c.notes.includes(r.note)) c.notes.push(r.note);
        cited.set(r.referenceKey, c);
      }
    };
    cite(rule.sourceReferences, `rule:${rule.ruleKey}`);
    cite(req.document.references, `requirement:${req.document.requirementKey}`);
    if (procedure) cite(procedureRefs, `procedure:${procedure.key}`);

    const keys = [rule.ruleKey, req.document.requirementKey, ...(procedure ? [procedure.key] : [])];
    const approved = await this.client.call<ApprovedKnowledge>('asset-service', '/v1/internal/knowledge/approved', {
      companyId,
      query: { keys: keys.join(','), ...(cited.size ? { refs: [...cited.keys()].slice(0, 100).join(',') } : {}) },
    });
    const status = new Map(approved.references.map((r) => [r.referenceKey, r]));
    const sources = [...cited.values()].map((c) => {
      const r = status.get(c.referenceKey);
      return { referenceKey: c.referenceKey, title: r?.title ?? null, status: r?.status ?? 'NOT_IN_CATALOGUE', citedBy: c.citedBy, sections: c.sections, notes: c.notes };
    });
    for (const s of sources) if (s.status !== 'APPROVED') gaps.push(`Source ${s.referenceKey} is ${s.status === 'NOT_IN_CATALOGUE' ? 'not in the reference catalogue' : s.status}`);
    if (!sources.length) gaps.push('No source is cited by the rule, requirement or procedure');
    if (!approved.knowledge.length) gaps.push(`No APPROVED engineering knowledge about ${keys.join(', ')}`);

    return {
      schema: BASIS_SCHEMA,
      trigger: {
        kind: triggerKind,
        anomalyId: d.anomalyId,
        ruleKey: rule.ruleKey,
        ruleVersion: d.ruleVersion ?? rule.version,
        ruleVersionId: d.ruleVersionId ?? null,
        ruleType: d.ruleType ?? rule.ruleType,
        ruleName: rule.name,
        severity: d.severity,
        anomalyType: d.anomalyType ?? rule.outcome.anomalyType,
        explanation: d.explanation,
        observed: d.observed ?? null,
        limitsUsed: d.limitsUsed ?? null,
        settingsUsed: d.settingsUsed ?? null,
        events: d.events ?? [],
        context: d.context ?? null,
      },
      requirement: {
        key: req.document.requirementKey,
        versionId: req.id,
        version: req.version,
        status: req.status,
        title: req.document.title,
        activity: req.document.activity,
        objective: req.document.objective,
        competency: req.document.competency,
        verificationMethod: req.document.verificationMethod,
        requiredEvidence: req.document.requiredEvidence,
      },
      procedure,
      sources,
      knowledge: approved.knowledge,
      priority,
      gaps,
    };
  }

  async get(p: Principal, id: string) {
    const rec = await this.prisma.maintenanceRecommendation.findFirst({
      where: { id, companyId: p.companyId },
      include: { requirementVersion: { select: { version: true, status: true, requirement: { select: { requirementKey: true, title: true } } } } },
    });
    if (!rec) throw new NotFoundException('Recommendation not found');
    // The stored hash is re-checked on every read: a basis that no longer matches is reported, never hidden.
    const basisIntact = rec.basis == null ? null : sha256Hex(canonicalJson(rec.basis)) === rec.basisSha256;
    return { ...rec, basisIntact };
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
