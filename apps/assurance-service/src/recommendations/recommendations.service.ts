import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  MAINTENANCE_PRIORITIES,
  RECOMMENDATION_OUTCOMES,
  RECOMMENDATION_PATHS,
  RECOMMENDATION_SOURCES,
  canonicalJson,
  type ContextPriority,
  type EngineeringRule,
  type MaintenancePriority,
  type RecommendationOutcome,
  type RecommendationPath,
  type RecommendationPolicyDocument,
  type RecommendationSource,
  type RecommendationStatus,
  type Severity,
  type SourceReference,
  storableJson,
} from '@tscrm/assurance-contracts';
import {
  approvalRequirement,
  assessPriority,
  assessRedundancy,
  autoApproval,
  checkRecommendationPolicy,
  deteriorationEvidence,
  executionTimeframe,
  interpretAnomaly,
  isInstrumentationAnomaly,
  maintenanceFloor,
  matchRequirements,
  pathFor,
  procedureOutput,
  recommendationConfidence,
  recommendationOutcome,
  recommendationTransitionAllowed,
  sha256Hex,
  triggerKindForRule,
  workAllowed,
  type FailureModeCandidate,
  type Interpretation,
  type ProcedureOutput,
  type RedundancyAssessment,
  type RedundancyPartner,
  type RequirementCandidate,
  type RequirementMatch,
} from '@tscrm/assurance-core';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, ServiceClient, type DomainEvent, type Principal } from '@tscrm/service-kit';
import { ContentResolver } from '../content-resolver';
import { ENGINE_ACTOR, POLICY_ACTOR, appendRecommendationEvent, recommendationHistoryIntegrity } from './recommendation-history';

type Tx = Prisma.TransactionClient;

interface AnomalyDetectedData {
  anomalyId: string;
  assetId: string;
  componentId?: string | null;
  /** null for instrumentation (sensor-health) anomalies, which no engineering rule raises. */
  ruleKey: string | null;
  detectionMethod?: string;
  category?: string;
  parameterKeys?: string[];
  confidence?: 'HIGH' | 'MEDIUM' | 'LOW';
  occurrence?: number;
  previousOccurrenceId?: string | null;
  ruleVersion?: string;
  ruleVersionId?: string;
  severity: Severity;
  anomalyType?: string;
  explanation: string;
  observed?: Record<string, unknown>;
  limitsUsed?: unknown;
  settingsUsed?: unknown;
  ruleType?: string;
  triggerKind?: string;
  context?: { assetCriticality?: string | null; areaCriticality?: string | null; occupancyState?: string | null; operatingMode?: string | null; operatingState?: string | null };
  events?: { eventId: string; eventType: string; occurredAt: string; componentType?: string | null }[];
}

interface AnomalyClearedData { anomalyId: string; assetId: string; clearedAt: string; clearedBy: 'RULE' | 'MAINTENANCE_VERIFIED' | 'USER' | 'SENSOR_HEALTH' }

/** monitoring-service GET /v1/internal/anomalies/:id */
interface AnomalySummary {
  id: string; assetId: string; componentId: string | null; status: string; severity: Severity; anomalyType: string; category: string; detectionMethod: string;
  parameterKeys: string[]; confidence: 'HIGH' | 'MEDIUM' | 'LOW' | null; occurrence: number; previousOccurrenceId: string | null; explanation: string;
  observed: Record<string, unknown>; interpretation: string | null; recommendedAction: string | null; raisedAt: string; rule: { ruleKey: string; name: string } | null;
}

interface ApprovedKnowledge {
  knowledge: { id: string; knowledgeKey: string; version: number; title: string; category: string; approvalId: string | null; approvedAt: string | null; links: unknown[]; sources: unknown[] }[];
  references: { referenceKey: string; id: string | null; title: string | null; status: string }[];
}

interface AssetContext { assetTag: string; equipmentType: string; configuration: Record<string, string>; criticality: string | null; areaCriticality: string | null; status: string }

interface RecommendationContext {
  assetId: string;
  assetTag: string;
  equipmentType: string;
  component: { id: string; type: string; label: string } | null;
  redundancy: { memberships: { systemId: string; code: string; name: string; role: string | null }[]; partners: { assetId: string; assetTag: string; status: string; role: string | null; systemId: string }[] };
  failureModes: FailureModeCandidate[];
}

interface KnowledgeAnswerRow { id: string; askedBy: string; question: string; mode: string; model: string | null; answered: boolean; statements: unknown; passages: unknown; createdAt: string }

type Resolved = Awaited<ReturnType<ContentResolver['requirement']>>;

/** Version of the basis document below (doc 23 section 5; v2 adds the engine's reasoning, Phase 4 M4). */
const BASIS_SCHEMA = 'hvactor.assurance.recommendation-basis/v2';
const OPEN_STATUSES = ['PROPOSED', 'INSPECTION_REQUESTED'] as const;
const isOpen = (s: string) => (OPEN_STATUSES as readonly string[]).includes(s);

export interface RaiseInput {
  assetId: string;
  componentId?: string;
  anomalyId?: string;
  outcome: RecommendationOutcome;
  requirementKey?: string;
  title: string;
  explanation: string;
  priority?: MaintenancePriority;
  priorityReason?: string;
  knowledgeAnswerId?: string;
}

/** `assetId` is one id or a comma-separated list (e.g. a facility's equipment, at most 500). */
const assetIdFilter = (v?: string) => {
  const ids = [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 500);
  return ids.length === 0 ? {} : ids.length === 1 ? { assetId: ids[0]! } : { assetId: { in: ids } };
};

export interface ListFilter { status?: string; outcome?: string; path?: string; source?: string; assetId?: string; anomalyId?: string }

interface EngineReasoning {
  outcome: { outcome: RecommendationOutcome; path: RecommendationPath; reasons: string[] };
  priority: { priority: MaintenancePriority; reasons: string[] };
  timeframe: { dueBy: string | null; reason: string };
  approval: ReturnType<typeof approvalRequirement>;
  interpretation: Interpretation | null;
  matches: RequirementMatch[];
  redundancy: RedundancyAssessment;
  deterioration: ReturnType<typeof deteriorationEvidence> | null;
  component: RecommendationContext['component'];
  policyVersion: number | null;
}

/**
 * Maintenance recommendation engine (Phase 4, Milestone 4). The engine PROPOSES an outcome, a path,
 * a priority and the matched procedures with its reasons; people decide. The only exception is a
 * critical escalation the tenant chose to approve automatically, on a fully approved basis.
 * Nothing here commands equipment, and an AI-assisted recommendation is always an engineer's call.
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

  // ------------------------------------------------------------------ policy

  async activePolicy(companyId: string): Promise<{ id: string; version: number; document: RecommendationPolicyDocument } | null> {
    const p = await this.prisma.recommendationPolicy.findFirst({ where: { companyId }, orderBy: { version: 'desc' } });
    return p ? { id: p.id, version: p.version, document: p.document as RecommendationPolicyDocument } : null;
  }

  async policyVersions(p: Principal) {
    const versions = await this.prisma.recommendationPolicy.findMany({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, take: 50 });
    return { active: versions[0] ?? null, versions };
  }

  /** A new policy version (append-only). Applies to recommendations proposed from now on. */
  async setPolicy(p: Principal, document: unknown, changeNote: string) {
    const issues = checkRecommendationPolicy(document);
    if (issues.length) throw new UnprocessableEntityException({ message: 'The recommendation policy is not valid', issues });
    if (!changeNote || changeNote.trim().length < 10) throw new BadRequestException('A policy change needs a note (10 characters or more) saying why');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`recommendation_policy:${p.companyId}`}))`;
      const last = await tx.recommendationPolicy.findFirst({ where: { companyId: p.companyId }, orderBy: { version: 'desc' }, select: { version: true } });
      return tx.recommendationPolicy.create({
        data: { companyId: p.companyId, version: (last?.version ?? 0) + 1, document: document as Prisma.InputJsonValue, changeNote: changeNote.trim(), createdBy: p.id },
      });
    });
  }

  // ------------------------------------------------------------------ context (Phase 5)

  /**
   * Raises the work priority to the floor implied by the condition's contextual priority, when the
   * tenant has an approved context priority policy (ADR-090). The priority is never lowered here,
   * and without a policy or when the context cannot be read, the assessed priority stands.
   */
  private async withContextFloor(companyId: string, assetId: string, severity: Severity, assessed: { priority: MaintenancePriority; reasons: string[] }) {
    try {
      const ev = await this.client.call<{ priority: { priority: ContextPriority; policyApplied: boolean; reasons: string[] } | null; policy: { version: number } | null }>(
        'asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/context-evaluation`, { companyId, query: { severity } },
      );
      if (!ev.priority?.policyApplied) return assessed;
      const floor = maintenanceFloor(ev.priority.priority);
      const rank = (x: string) => MAINTENANCE_PRIORITIES.indexOf(x as MaintenancePriority);
      if (rank(floor) <= rank(assessed.priority)) return { ...assessed, reasons: [...assessed.reasons, `Contextual priority ${ev.priority.priority} (policy v${ev.policy?.version}): floor ${floor}, not above the assessed priority`] };
      return { priority: floor, reasons: [...assessed.reasons, `Raised ${assessed.priority} → ${floor}: contextual priority ${ev.priority.priority} (policy v${ev.policy?.version}; ${ev.priority.reasons.slice(-1)[0] ?? ''})`] };
    } catch (e) {
      this.log.warn(`context floor for ${assetId}: ${(e as Error).message}`);
      return { ...assessed, reasons: [...assessed.reasons, 'Context could not be read: priority from the equipment condition only'] };
    }
  }

  // ------------------------------------------------------------------ engine: anomaly -> recommendation

  /**
   * AnomalyDetected handler. Idempotent: one rule recommendation per (anomaly, requirement), or per
   * anomaly when none is named (unique index maintenance_recommendations_rule_dedupe).
   */
  async onAnomalyDetected(e: DomainEvent): Promise<void> {
    const d = e.data as unknown as AnomalyDetectedData;
    const companyId = e.companyid;
    const policy = await this.activePolicy(companyId);
    const instrumentation = isInstrumentationAnomaly(d);

    let rule: EngineeringRule | null = null;
    let requirementKeys: string[] = [];
    if (instrumentation) {
      if (policy?.document.instrumentation === 'NONE') return;
    } else {
      if (!d.ruleKey) return;
      rule = (await this.client.call<{ document: EngineeringRule }>('monitoring-service', `/v1/rules/${encodeURIComponent(d.ruleKey)}`, { companyId })).document;
      if (rule.outcome.createRecommendation !== 'AUTO_PROPOSE') return;
      requirementKeys = rule.outcome.recommendedRequirementKeys ?? [];
    }

    const asset = await this.client.call<AssetContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(d.assetId)}/engineering-context`, { companyId });
    const ctx = await this.recommendationContext(companyId, d.assetId, { ruleKey: d.ruleKey, parameterKeys: d.parameterKeys ?? [], componentId: d.componentId ?? null });
    const assetCriticality = d.context?.assetCriticality ?? asset.criticality;
    const areaCriticality = d.context?.areaCriticality ?? asset.areaCriticality;
    const decision = recommendationOutcome(
      { severity: d.severity, category: d.category, detectionMethod: d.detectionMethod, confidence: d.confidence, occurrence: d.occurrence, assetCriticality, areaCriticality, hasRequirement: requirementKeys.length > 0 },
      policy?.document ?? null,
    );
    const interpretation = instrumentation ? null : interpretAnomaly(ctx.failureModes, { ruleKey: d.ruleKey, parameterKeys: d.parameterKeys ?? [], componentType: ctx.component?.type ?? null });
    const matches = instrumentation ? [] : await this.matches(companyId, ctx, asset, { ruleKey: d.ruleKey, parameterKeys: d.parameterKeys ?? [], ruleRequirementKeys: requirementKeys, interpretation, inspection: decision.path === 'INSPECTION' });
    const redundancy = await this.redundancy(companyId, ctx);
    const deterioration = deteriorationEvidence({ detectionMethod: d.detectionMethod, observed: d.observed ?? null });
    const triggerKind = rule ? triggerKindForRule(d.ruleType ?? rule.ruleType) : 'RULE';
    // A rule's requirements each get a recommendation; an instrument check or a condition naming none gets one.
    const keys: (string | null)[] = decision.path === 'INSTRUMENTATION' || !requirementKeys.length ? [null] : requirementKeys;

    for (const key of keys) {
      const req = key ? await this.content.requirement(companyId, key) : null;
      const dedupe = { anomalyId: d.anomalyId, requirementVersionId: req?.id ?? null, source: 'RULE' as const, parentRecommendationId: null };
      if (await this.prisma.maintenanceRecommendation.findFirst({ where: dedupe, select: { id: true } })) continue;
      const history = req ? await this.history(d.assetId, req.id) : null;
      const priority = await this.withContextFloor(companyId, d.assetId, d.severity, assessPriority(
        { outcome: decision.outcome, severity: d.severity, assetCriticality, areaCriticality, deterioration, occurrence: d.occurrence, redundancy, history },
        policy?.document ?? null,
      ));
      const now = new Date();
      const timeframe = executionTimeframe(priority.priority, policy?.document ?? null, now);
      const approval = approvalRequirement({ outcome: decision.outcome, source: 'RULE' });
      const title = rule ? rule.name : `Check instrument: ${(d.parameterKeys ?? []).join(', ') || d.anomalyType || 'data point'} (${d.category})`;
      const basis = storableJson(await this.basis(companyId, {
        trigger: {
          kind: triggerKind, anomalyId: d.anomalyId, ruleKey: d.ruleKey, ruleVersion: d.ruleVersion ?? rule?.version ?? null, ruleVersionId: d.ruleVersionId ?? null,
          ruleType: d.ruleType ?? rule?.ruleType ?? null, ruleName: rule?.name ?? null, severity: d.severity, anomalyType: d.anomalyType ?? rule?.outcome.anomalyType ?? null,
          category: d.category ?? null, detectionMethod: d.detectionMethod ?? null, parameterKeys: d.parameterKeys ?? [], confidence: d.confidence ?? null,
          occurrence: d.occurrence ?? 1, previousOccurrenceId: d.previousOccurrenceId ?? null, explanation: d.explanation,
          observed: d.observed ?? null, limitsUsed: d.limitsUsed ?? null, settingsUsed: d.settingsUsed ?? null, events: d.events ?? [], context: d.context ?? null,
        },
        rule, req, configuration: asset.configuration ?? {}, recommendedAction: rule?.outcome.recommendedAction ?? null, instrumentation,
        engine: { outcome: decision, priority, timeframe, approval, interpretation, matches, redundancy, deterioration, component: ctx.component, policyVersion: policy?.version ?? null },
      }));
      const basisSha256 = sha256Hex(canonicalJson(basis));
      const confidence = recommendationConfidence(d.confidence, basis.gaps);
      const auto = autoApproval({ outcome: decision.outcome, source: 'RULE', gaps: basis.gaps }, policy?.document ?? null);
      const explanation = [rule?.outcome.recommendedAction ?? req?.document.title ?? null, d.explanation, ...decision.reasons].filter(Boolean).join('\n');

      await this.prisma.$transaction(async (tx) => {
        if (await tx.maintenanceRecommendation.findFirst({ where: dedupe, select: { id: true } })) return;
        const rec = await tx.maintenanceRecommendation.create({
          data: {
            companyId, assetId: d.assetId, requirementVersionId: req?.id ?? null, anomalyId: d.anomalyId, componentId: ctx.component?.id ?? null,
            triggerKind, priority: priority.priority, dueBy: timeframe.dueBy ? new Date(timeframe.dueBy) : null, explanation, title,
            outcome: decision.outcome, path: decision.path, source: 'RULE', approver: approval.approver, confidence: confidence.confidence,
            policyId: policy?.id ?? null, proposedBy: ENGINE_ACTOR, proposedAt: now,
            basis: basis as unknown as Prisma.InputJsonValue, basisSha256,
          },
        });
        await appendRecommendationEvent(tx, companyId, rec.id, {
          eventType: 'PROPOSED', toStatus: 'PROPOSED', actorId: ENGINE_ACTOR, occurredAt: now,
          payload: { outcome: decision.outcome, path: decision.path, priority: priority.priority, basisSha256, gaps: basis.gaps.length, causationId: e.id },
        });
        const superseded = await this.supersedePrevious(tx, companyId, rec.id, d.previousOccurrenceId ?? null, req?.id ?? null, now, e.id);
        await this.outbox.add(tx, {
          type: EVENT_TYPES.MaintenanceRecommended, module: 'maintenance-planning', companyId, subject: rec.id, causationId: e.id,
          data: {
            recommendationId: rec.id, assetId: d.assetId, requirementKey: key, requirementVersionId: req?.id ?? null, anomalyId: d.anomalyId,
            priority: rec.priority, triggerKind, outcome: decision.outcome, source: 'RULE', path: decision.path, approver: approval.approver,
            parentRecommendationId: null, supersedes: superseded, dueBy: timeframe.dueBy, explanation, basisSha256,
          },
        });
        if (auto.auto) await this.applyDecision(tx, rec, 'APPROVED', POLICY_ACTOR, auto.reason, now, { automatic: true, causationId: e.id });
      });
    }
    this.log.log(`recommendation(s) proposed for anomaly ${d.anomalyId}: ${decision.outcome}`);
  }

  /**
   * AnomalyCleared handler. A false-positive dismissal expires the anomaly's open recommendations;
   * usable data returning expires an open instrument check. A condition clearing on its own does
   * not: whether the maintenance is still wanted is the decider's call.
   */
  async onAnomalyCleared(e: DomainEvent): Promise<void> {
    const d = e.data as unknown as AnomalyClearedData;
    const reason =
      d.clearedBy === 'USER' ? 'The anomaly was dismissed as a false positive' :
      d.clearedBy === 'SENSOR_HEALTH' ? 'Usable data returned from the instrument' :
      null;
    if (!reason) return;
    const open = await this.prisma.maintenanceRecommendation.findMany({
      where: { companyId: e.companyid, anomalyId: d.anomalyId, status: { in: [...OPEN_STATUSES] }, ...(d.clearedBy === 'SENSOR_HEALTH' ? { path: 'INSTRUMENTATION' as const } : {}) },
      select: { id: true },
    });
    for (const r of open) {
      await this.prisma.$transaction(async (tx) => {
        const cur = await this.lock(tx, e.companyid, r.id);
        if (!cur || !isOpen(cur.status)) return;
        await this.withdraw(tx, cur, 'EXPIRED', reason, null, new Date(d.clearedAt), ENGINE_ACTOR, e.id);
      });
    }
  }

  // ------------------------------------------------------------------ people: raise, decide, inspect, adjust

  /** A recommendation written by a person (MANUAL), or from a cited knowledge answer (AI_ASSISTED). */
  async raise(p: Principal, input: RaiseInput) {
    if (!(RECOMMENDATION_OUTCOMES as readonly string[]).includes(input.outcome)) throw new BadRequestException(`outcome must be one of ${RECOMMENDATION_OUTCOMES.join(', ')}`);
    if (input.outcome === 'CONTINUE_MONITORING') throw new BadRequestException('A manual recommendation proposes an action; continuing to monitor needs no recommendation');
    if (input.outcome === 'CRITICAL_ESCALATION') throw new BadRequestException('A critical escalation follows from a critical condition on critical equipment; raise URGENT_MAINTENANCE or ENGINEERING_REVIEW instead');
    if (input.title.trim().length < 5 || input.explanation.trim().length < 10) throw new BadRequestException('State the condition (title, 5 characters or more) and why the action is needed (explanation, 10 characters or more)');
    if (input.priority && (!input.priorityReason || input.priorityReason.trim().length < 10)) throw new BadRequestException('A priority set by hand needs a reason (10 characters or more)');
    const companyId = p.companyId;

    const asset = await this.client.call<AssetContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(input.assetId)}/engineering-context`, { companyId });
    const anomaly = input.anomalyId ? await this.client.call<AnomalySummary>('monitoring-service', `/v1/internal/anomalies/${encodeURIComponent(input.anomalyId)}`, { companyId }) : null;
    if (anomaly && anomaly.assetId !== input.assetId) throw new UnprocessableEntityException('The anomaly is on another asset');
    const componentId = input.componentId ?? anomaly?.componentId ?? null;
    const ctx = await this.recommendationContext(companyId, input.assetId, { ruleKey: anomaly?.rule?.ruleKey ?? null, parameterKeys: anomaly?.parameterKeys ?? [], componentId });
    if (componentId && !ctx.component) throw new UnprocessableEntityException('The component is not on this asset');

    const instrumentation = anomaly ? isInstrumentationAnomaly(anomaly) : false;
    const path = pathFor(input.outcome, instrumentation);
    const req = input.requirementKey ? await this.applicableRequirement(companyId, input.requirementKey, ctx) : null;
    if ((input.outcome === 'PLANNED_MAINTENANCE' || input.outcome === 'URGENT_MAINTENANCE') && !req) {
      throw new BadRequestException('Maintenance needs the requirement that says what the work is (requirementKey)');
    }
    const answer = input.knowledgeAnswerId ? await this.client.call<KnowledgeAnswerRow>('asset-service', `/v1/internal/knowledge-answers/${encodeURIComponent(input.knowledgeAnswerId)}`, { companyId }) : null;
    if (answer && !answer.answered) throw new UnprocessableEntityException('That knowledge answer did not answer the question: it cannot support a recommendation');
    const source: RecommendationSource = answer ? 'AI_ASSISTED' : 'MANUAL';

    const policy = await this.activePolicy(companyId);
    const ruleKey = anomaly?.rule?.ruleKey ?? null;
    const interpretation = anomaly && !instrumentation ? interpretAnomaly(ctx.failureModes, { ruleKey, parameterKeys: anomaly.parameterKeys, componentType: ctx.component?.type ?? null }) : null;
    const matches = instrumentation ? [] : await this.matches(companyId, ctx, asset, { ruleKey, parameterKeys: anomaly?.parameterKeys ?? [], ruleRequirementKeys: [], interpretation, inspection: path === 'INSPECTION' });
    const redundancy = await this.redundancy(companyId, ctx);
    const deterioration = anomaly ? deteriorationEvidence({ detectionMethod: anomaly.detectionMethod, observed: anomaly.observed }) : null;
    const assessed = assessPriority(
      {
        outcome: input.outcome, severity: anomaly?.severity ?? null, assetCriticality: asset.criticality, areaCriticality: asset.areaCriticality,
        deterioration, occurrence: anomaly?.occurrence, redundancy, history: req ? await this.history(input.assetId, req.id) : null,
      },
      policy?.document ?? null,
    );
    const priority = input.priority
      ? { priority: input.priority, reasons: [`Set by the author: ${input.priorityReason!.trim()}`, `Assessed: ${assessed.priority}`, ...assessed.reasons] }
      : anomaly ? await this.withContextFloor(companyId, input.assetId, anomaly.severity as Severity, assessed) : assessed;
    const now = new Date();
    const timeframe = executionTimeframe(priority.priority, policy?.document ?? null, now);
    const approval = approvalRequirement({ outcome: input.outcome, source });
    const basis = storableJson(await this.basis(companyId, {
      trigger: anomaly
        ? { kind: 'MANUAL', anomalyId: anomaly.id, ruleKey, ruleName: anomaly.rule?.name ?? null, severity: anomaly.severity, anomalyType: anomaly.anomalyType, category: anomaly.category, detectionMethod: anomaly.detectionMethod, parameterKeys: anomaly.parameterKeys, confidence: anomaly.confidence, occurrence: anomaly.occurrence, explanation: anomaly.explanation, observed: anomaly.observed }
        : { kind: 'MANUAL', anomalyId: null },
      rule: null, req, configuration: asset.configuration ?? {}, recommendedAction: null, instrumentation,
      engine: {
        outcome: { outcome: input.outcome, path, reasons: [`Chosen by the author (${source})`] }, priority, timeframe, approval, interpretation, matches, redundancy, deterioration,
        component: ctx.component, policyVersion: policy?.version ?? null,
      },
      author: { id: p.id, roles: [...p.roles], title: input.title.trim(), explanation: input.explanation.trim() },
      knowledgeAnswer: answer ? { id: answer.id, question: answer.question, mode: answer.mode, model: answer.model, statements: answer.statements, passages: answer.passages, createdAt: answer.createdAt } : null,
    }));
    const basisSha256 = sha256Hex(canonicalJson(basis));

    return this.prisma.$transaction(async (tx) => {
      const rec = await tx.maintenanceRecommendation.create({
        data: {
          companyId, assetId: input.assetId, requirementVersionId: req?.id ?? null, anomalyId: anomaly?.id ?? null, componentId: ctx.component?.id ?? null,
          triggerKind: 'MANUAL', priority: priority.priority, dueBy: timeframe.dueBy ? new Date(timeframe.dueBy) : null,
          explanation: input.explanation.trim(), title: input.title.trim(), outcome: input.outcome, path, source, approver: approval.approver,
          policyId: policy?.id ?? null, knowledgeAnswerId: answer?.id ?? null, proposedBy: p.id, proposedAt: now,
          basis: basis as unknown as Prisma.InputJsonValue, basisSha256,
        },
      });
      await appendRecommendationEvent(tx, companyId, rec.id, {
        eventType: 'PROPOSED', toStatus: 'PROPOSED', actorId: p.id, occurredAt: now,
        payload: { outcome: rec.outcome, path, source, priority: rec.priority, basisSha256, roles: [...p.roles], knowledgeAnswerId: answer?.id ?? null },
      });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.MaintenanceRecommended, module: 'maintenance-planning', companyId, subject: rec.id,
        data: {
          recommendationId: rec.id, assetId: rec.assetId, requirementKey: req?.document.requirementKey ?? null, requirementVersionId: req?.id ?? null, anomalyId: rec.anomalyId,
          priority: rec.priority, triggerKind: 'MANUAL', outcome: rec.outcome, source, path, approver: approval.approver, parentRecommendationId: null, supersedes: [],
          dueBy: timeframe.dueBy, explanation: rec.explanation, basisSha256,
        },
      });
      return rec;
    });
  }

  /** Approve or reject. The approver role decides; an author never decides their own recommendation. */
  async decide(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    if (decision === 'REJECTED' && (!comment || comment.trim().length < 10)) throw new BadRequestException('A rejection needs a comment (10 characters or more) saying why');
    return this.prisma.$transaction(async (tx) => {
      const rec = await this.lock(tx, p.companyId, id);
      if (!rec) throw new NotFoundException('Recommendation not found');
      this.mayDecide(p, rec);
      if (!recommendationTransitionAllowed(rec.status as RecommendationStatus, decision)) throw new ConflictException(`Recommendation is ${rec.status}`);
      return this.applyDecision(tx, rec, decision, p.id, comment?.trim() || null, new Date(), { automatic: false, roles: [...p.roles] });
    });
  }

  /**
   * Further inspection before deciding: the recommendation waits in INSPECTION_REQUESTED and a linked
   * inspection recommendation is created, approved by this request. The decision on the original is
   * taken once the inspection is done.
   */
  async requestInspection(p: Principal, id: string, comment: string, requirementKey?: string) {
    if (!comment || comment.trim().length < 10) throw new BadRequestException('Say what is to be inspected (10 characters or more)');
    const pre = await this.prisma.maintenanceRecommendation.findFirst({ where: { id, companyId: p.companyId }, include: { requirementVersion: { select: { requirement: { select: { requirementKey: true } } } } } });
    if (!pre) throw new NotFoundException('Recommendation not found');
    this.mayDecide(p, pre);
    if (pre.status !== 'PROPOSED') throw new ConflictException(`Recommendation is ${pre.status}: an inspection is requested before the decision`);
    const ctx = await this.recommendationContext(p.companyId, pre.assetId, { ruleKey: null, parameterKeys: [], componentId: pre.componentId });
    // Default: the parent's own requirement (its procedure inspects before any work). Never for an instrument check.
    const key = requirementKey ?? (pre.path !== 'INSTRUMENTATION' ? pre.requirementVersion?.requirement.requirementKey : undefined);
    const req = key ? await this.applicableRequirement(p.companyId, key, ctx) : null;
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const rec = await this.lock(tx, p.companyId, id);
      if (!rec || rec.status !== 'PROPOSED') throw new ConflictException(`Recommendation is ${rec?.status ?? 'gone'}`);
      const child = await tx.maintenanceRecommendation.create({
        data: {
          companyId: p.companyId, assetId: rec.assetId, requirementVersionId: req?.id ?? null, anomalyId: rec.anomalyId, componentId: rec.componentId,
          triggerKind: 'MANUAL', priority: rec.priority, dueBy: rec.dueBy, title: `Inspection: ${rec.title}`.slice(0, 300), explanation: comment.trim(),
          outcome: 'MANUAL_INSPECTION', path: rec.path === 'INSTRUMENTATION' ? 'INSTRUMENTATION' : 'INSPECTION', source: 'MANUAL', approver: 'MAINTENANCE_SUPERVISOR',
          parentRecommendationId: rec.id, policyId: rec.policyId, proposedBy: p.id, proposedAt: now,
          // The request is the decision on the inspection.
          status: 'APPROVED', decidedBy: p.id, decidedAt: now, decisionComment: `Requested by the decision on recommendation ${rec.id}`,
        },
      });
      await appendRecommendationEvent(tx, p.companyId, child.id, { eventType: 'PROPOSED', toStatus: 'PROPOSED', actorId: p.id, occurredAt: now, payload: { parentRecommendationId: rec.id, requirementKey: key ?? null } });
      await appendRecommendationEvent(tx, p.companyId, child.id, { eventType: 'DECIDED', fromStatus: 'PROPOSED', toStatus: 'APPROVED', actorId: p.id, occurredAt: now, payload: { requestedByDecisionOn: rec.id, roles: [...p.roles] } });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.MaintenanceRecommended, module: 'maintenance-planning', companyId: p.companyId, subject: child.id,
        data: {
          recommendationId: child.id, assetId: child.assetId, requirementKey: key ?? null, requirementVersionId: req?.id ?? null, anomalyId: child.anomalyId,
          priority: child.priority, triggerKind: 'MANUAL', outcome: 'MANUAL_INSPECTION', source: 'MANUAL', path: child.path, approver: 'MAINTENANCE_SUPERVISOR',
          parentRecommendationId: rec.id, supersedes: [], dueBy: child.dueBy?.toISOString() ?? null, explanation: child.explanation,
        },
      });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.MaintenanceRecommendationDecided, module: 'maintenance-planning', companyId: p.companyId, subject: child.id,
        data: {
          recommendationId: child.id, assetId: child.assetId, anomalyId: child.anomalyId, decision: 'APPROVED', decidedBy: p.id, decidedAt: now.toISOString(),
          outcome: 'MANUAL_INSPECTION', priority: child.priority, requirementVersionId: child.requirementVersionId, automatic: false, inspectionRecommendationId: null,
        },
      });
      const updated = await this.applyDecision(tx, rec, 'INSPECTION_REQUESTED', p.id, comment.trim(), now, { automatic: false, roles: [...p.roles], inspectionRecommendationId: child.id });
      return { recommendation: updated, inspection: child, work: workAllowed({ status: child.status, outcome: child.outcome, requirementVersionId: child.requirementVersionId }) };
    });
  }

  /** A person sets the priority (with a reason) while the recommendation is undecided. */
  async setPriority(p: Principal, id: string, priority: MaintenancePriority, reason: string) {
    if (!reason || reason.trim().length < 10) throw new BadRequestException('A priority change needs a reason (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      const rec = await this.lock(tx, p.companyId, id);
      if (!rec) throw new NotFoundException('Recommendation not found');
      if (!isOpen(rec.status)) throw new ConflictException(`Recommendation is ${rec.status}: the priority is set before the decision`);
      if (rec.priority === priority) return rec;
      // The timeframe follows the policy the recommendation was proposed under.
      const policy = rec.policyId ? await tx.recommendationPolicy.findUnique({ where: { id: rec.policyId } }) : null;
      const tf = executionTimeframe(priority, (policy?.document ?? null) as RecommendationPolicyDocument | null, rec.proposedAt);
      const updated = await tx.maintenanceRecommendation.update({ where: { id }, data: { priority, dueBy: tf.dueBy ? new Date(tf.dueBy) : null } });
      await appendRecommendationEvent(tx, p.companyId, id, { eventType: 'PRIORITY_CHANGED', actorId: p.id, payload: { from: rec.priority, to: priority, reason: reason.trim(), dueBy: tf.dueBy, roles: [...p.roles] } });
      return updated;
    });
  }

  /** Links a matched requirement (and so its procedure) to an undecided recommendation that names none. */
  async linkRequirement(p: Principal, id: string, requirementKey: string) {
    const pre = await this.prisma.maintenanceRecommendation.findFirst({ where: { id, companyId: p.companyId } });
    if (!pre) throw new NotFoundException('Recommendation not found');
    if (pre.path === 'MONITORING') throw new ConflictException('Continue monitoring needs no requirement');
    const ctx = await this.recommendationContext(p.companyId, pre.assetId, { ruleKey: null, parameterKeys: [], componentId: pre.componentId });
    const req = await this.applicableRequirement(p.companyId, requirementKey, ctx);
    return this.prisma.$transaction(async (tx) => {
      const rec = await this.lock(tx, p.companyId, id);
      if (!rec) throw new NotFoundException('Recommendation not found');
      if (rec.requirementVersionId) throw new ConflictException('A requirement is already linked');
      if (!isOpen(rec.status)) throw new ConflictException(`Recommendation is ${rec.status}: a requirement is linked before the decision`);
      const updated = await tx.maintenanceRecommendation.update({ where: { id }, data: { requirementVersionId: req.id } });
      await appendRecommendationEvent(tx, p.companyId, id, { eventType: 'REQUIREMENT_LINKED', actorId: p.id, payload: { requirementKey, requirementVersionId: req.id, version: req.version, status: req.status, roles: [...p.roles] } });
      return updated;
    });
  }

  // ------------------------------------------------------------------ reads

  list(p: Principal, f: ListFilter) {
    const statuses = ['PROPOSED', 'INSPECTION_REQUESTED', 'APPROVED', 'REJECTED', 'WORK_ORDER_CREATED', 'SUPERSEDED', 'EXPIRED'] as const;
    const one = statuses.find((s) => s === f.status);
    const status = f.status === 'ALL' ? undefined : one ? { equals: one } : { in: [...OPEN_STATUSES] };
    const where: Prisma.MaintenanceRecommendationWhereInput = {
      companyId: p.companyId,
      ...(status ? { status } : {}),
      ...(f.outcome && (RECOMMENDATION_OUTCOMES as readonly string[]).includes(f.outcome) ? { outcome: f.outcome as RecommendationOutcome } : {}),
      ...(f.path && (RECOMMENDATION_PATHS as readonly string[]).includes(f.path) ? { path: f.path as RecommendationPath } : {}),
      ...(f.source && (RECOMMENDATION_SOURCES as readonly string[]).includes(f.source) ? { source: f.source as RecommendationSource } : {}),
      ...assetIdFilter(f.assetId),
      ...(f.anomalyId ? { anomalyId: f.anomalyId } : {}),
    };
    return this.prisma.maintenanceRecommendation.findMany({
      where,
      select: {
        id: true, assetId: true, anomalyId: true, componentId: true, title: true, outcome: true, path: true, source: true, approver: true, priority: true, status: true,
        confidence: true, triggerKind: true, dueBy: true, proposedBy: true, proposedAt: true, decidedBy: true, decidedAt: true, parentRecommendationId: true, explanation: true,
        requirementVersion: { select: { version: true, status: true, requirement: { select: { requirementKey: true, title: true } } } },
        records: { select: { id: true, recordNumber: true, assuranceStatus: true, workOrderLinks: { select: { fsm: true, fsmJobNumber: true, fsmStatus: true } } } },
      },
      orderBy: [{ proposedAt: 'desc' }],
      take: 200,
    });
  }

  async get(p: Principal, id: string) {
    const rec = await this.prisma.maintenanceRecommendation.findFirst({
      where: { id, companyId: p.companyId },
      include: {
        requirementVersion: { select: { version: true, status: true, requirement: { select: { requirementKey: true, title: true } } } },
        records: { select: { id: true, recordNumber: true, assuranceStatus: true, executionStatus: true, createdAt: true, workOrderLinks: { select: { fsm: true, fsmJobId: true, fsmJobNumber: true, fsmStatus: true, lastSyncedAt: true } } } },
        parent: { select: { id: true, title: true, status: true, outcome: true } },
        inspections: { select: { id: true, title: true, status: true, requirementVersionId: true, proposedAt: true } },
        supersededBy: { select: { id: true, title: true, status: true } },
        supersedes: { select: { id: true, title: true, status: true } },
        policy: { select: { version: true } },
      },
    });
    if (!rec) throw new NotFoundException('Recommendation not found');
    // The stored hash is re-checked on every read: a basis that no longer matches is reported, never hidden.
    const basisIntact = rec.basis == null ? null : sha256Hex(canonicalJson(rec.basis)) === rec.basisSha256;
    const approval = approvalRequirement({ outcome: rec.outcome, source: rec.source });
    const canDecide = isOpen(rec.status) && (p.roles as readonly string[]).includes(rec.approver) && (approval.authorMayDecide || rec.proposedBy !== p.id);
    return {
      ...rec,
      basisIntact,
      approval: { ...approval, canDecide },
      work: workAllowed({ status: rec.status, outcome: rec.outcome, requirementVersionId: rec.requirementVersionId }),
    };
  }

  async events(p: Principal, id: string) {
    const rec = await this.prisma.maintenanceRecommendation.findFirst({ where: { id, companyId: p.companyId }, select: { id: true } });
    if (!rec) throw new NotFoundException('Recommendation not found');
    const events = await this.prisma.recommendationEvent.findMany({ where: { recommendationId: id }, orderBy: { seq: 'asc' } });
    return { events, integrity: recommendationHistoryIntegrity(events) };
  }

  /** Earlier recommendations and assurance records for the asset and requirement (any version). */
  private async history(assetId: string, requirementVersionId: string): Promise<{ recommendations: number; records: number }> {
    const v = await this.prisma.maintenanceRequirementVersion.findUnique({ where: { id: requirementVersionId }, select: { requirementId: true } });
    if (!v) return { recommendations: 0, records: 0 };
    const [recommendations, records] = await Promise.all([
      this.prisma.maintenanceRecommendation.count({ where: { assetId, requirementVersion: { requirementId: v.requirementId } } }),
      this.prisma.assuranceRecord.count({ where: { assetId, requirementVersion: { requirementId: v.requirementId } } }),
    ]);
    return { recommendations, records };
  }

  // ------------------------------------------------------------------ internals

  private mayDecide(p: Principal, rec: { approver: string; source: string; proposedBy: string; outcome: string }) {
    if (!(p.roles as readonly string[]).includes(rec.approver)) throw new ForbiddenException(`${rec.approver === 'HVAC_ENGINEER' ? 'An HVAC engineer' : 'A maintenance supervisor'} decides this recommendation`);
    const req = approvalRequirement({ outcome: rec.outcome as RecommendationOutcome, source: rec.source as RecommendationSource });
    if (!req.authorMayDecide && rec.proposedBy === p.id) throw new ForbiddenException('The author may not decide their own recommendation');
  }

  private async lock(tx: Tx, companyId: string, id: string) {
    await tx.$executeRaw`SELECT 1 FROM "maintenance_recommendations" WHERE "id" = ${id} FOR UPDATE`;
    return tx.maintenanceRecommendation.findFirst({ where: { id, companyId } });
  }

  private async applyDecision(
    tx: Tx,
    rec: { id: string; companyId: string; assetId: string; anomalyId: string | null; status: string; outcome: RecommendationOutcome; priority: string; requirementVersionId: string | null },
    decision: 'APPROVED' | 'REJECTED' | 'INSPECTION_REQUESTED',
    actorId: string,
    comment: string | null,
    at: Date,
    o: { automatic: boolean; roles?: string[]; causationId?: string; inspectionRecommendationId?: string },
  ) {
    const updated = await tx.maintenanceRecommendation.update({ where: { id: rec.id }, data: { status: decision, decidedBy: actorId, decidedAt: at, decisionComment: comment } });
    await appendRecommendationEvent(tx, rec.companyId, rec.id, {
      eventType: decision === 'INSPECTION_REQUESTED' ? 'INSPECTION_REQUESTED' : 'DECIDED', fromStatus: rec.status, toStatus: decision, actorId, occurredAt: at,
      payload: { comment, automatic: o.automatic, roles: o.roles ?? [], inspectionRecommendationId: o.inspectionRecommendationId ?? null },
    });
    await this.outbox.add(tx, {
      type: EVENT_TYPES.MaintenanceRecommendationDecided, module: 'maintenance-planning', companyId: rec.companyId, subject: rec.id, causationId: o.causationId,
      data: {
        recommendationId: rec.id, assetId: rec.assetId, anomalyId: rec.anomalyId, decision, decidedBy: actorId, decidedAt: at.toISOString(), outcome: rec.outcome,
        priority: rec.priority, requirementVersionId: rec.requirementVersionId, automatic: o.automatic, inspectionRecommendationId: o.inspectionRecommendationId ?? null,
      },
    });
    return updated;
  }

  private async withdraw(
    tx: Tx,
    rec: { id: string; companyId: string; assetId: string; anomalyId: string | null; status: string },
    status: 'SUPERSEDED' | 'EXPIRED',
    reason: string,
    supersededById: string | null,
    at: Date,
    actorId: string,
    causationId?: string,
  ) {
    await tx.maintenanceRecommendation.update({ where: { id: rec.id }, data: { status, closedAt: at, closedReason: reason, supersededById } });
    await appendRecommendationEvent(tx, rec.companyId, rec.id, { eventType: status, fromStatus: rec.status, toStatus: status, actorId, occurredAt: at, payload: { reason, supersededById } });
    await this.outbox.add(tx, {
      type: EVENT_TYPES.MaintenanceRecommendationWithdrawn, module: 'maintenance-planning', companyId: rec.companyId, subject: rec.id, causationId,
      data: { recommendationId: rec.id, assetId: rec.assetId, anomalyId: rec.anomalyId, status, reason, supersededById, closedAt: at.toISOString() },
    });
  }

  /** A recurrence supersedes the previous occurrence's still-undecided recommendation for the same requirement. */
  private async supersedePrevious(tx: Tx, companyId: string, newId: string, previousAnomalyId: string | null, requirementVersionId: string | null, at: Date, causationId: string): Promise<string[]> {
    if (!previousAnomalyId) return [];
    const reqId = requirementVersionId ? (await tx.maintenanceRequirementVersion.findUnique({ where: { id: requirementVersionId }, select: { requirementId: true } }))?.requirementId ?? null : null;
    const prev = await tx.maintenanceRecommendation.findMany({
      where: { companyId, anomalyId: previousAnomalyId, source: 'RULE', status: { in: [...OPEN_STATUSES] }, parentRecommendationId: null },
      include: { requirementVersion: { select: { requirementId: true } } },
    });
    const out: string[] = [];
    for (const r of prev) {
      if ((r.requirementVersion?.requirementId ?? null) !== reqId) continue;
      await tx.$executeRaw`SELECT 1 FROM "maintenance_recommendations" WHERE "id" = ${r.id} FOR UPDATE`;
      await this.withdraw(tx, r, 'SUPERSEDED', 'The condition recurred: the new occurrence carries the recommendation', newId, at, ENGINE_ACTOR, causationId);
      out.push(r.id);
    }
    return out;
  }

  private recommendationContext(companyId: string, assetId: string, o: { ruleKey: string | null; parameterKeys: string[]; componentId: string | null }) {
    return this.client.call<RecommendationContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/recommendation-context`, {
      companyId,
      query: { ...(o.ruleKey ? { ruleKey: o.ruleKey } : {}), ...(o.parameterKeys.length ? { params: o.parameterKeys.join(',') } : {}), ...(o.componentId ? { componentId: o.componentId } : {}) },
    });
  }

  private async redundancy(companyId: string, ctx: RecommendationContext): Promise<RedundancyAssessment> {
    const partners = ctx.redundancy.partners;
    const facts = partners.length
      ? await this.client.call<{ assetId: string; evaluated: boolean; operatingState: string | null; openConditions: number; openInstrumentation: number }[]>('monitoring-service', '/v1/internal/asset-availability', {
          companyId, query: { assetIds: [...new Set(partners.map((x) => x.assetId))].slice(0, 50).join(',') },
        })
      : [];
    const merged: RedundancyPartner[] = partners.map((x) => {
      const f = facts.find((y) => y.assetId === x.assetId);
      return { assetId: x.assetId, assetTag: x.assetTag, role: x.role, status: x.status, evaluated: f?.evaluated ?? false, operatingState: f?.operatingState ?? null, openConditions: f?.openConditions ?? 0, openInstrumentation: f?.openInstrumentation ?? 0 };
    });
    return assessRedundancy(ctx.redundancy.memberships.map((m) => m.role), merged);
  }

  /** Requirements that fit the condition (procedure matching), from the tenant's and the platform catalogue. */
  private async matches(
    companyId: string,
    ctx: RecommendationContext,
    asset: AssetContext,
    o: { ruleKey: string | null; parameterKeys: string[]; ruleRequirementKeys: string[]; interpretation: Interpretation | null; inspection: boolean },
  ): Promise<RequirementMatch[]> {
    const rows = await this.prisma.maintenanceRequirement.findMany({ where: { equipmentTypeKey: ctx.equipmentType, OR: [{ companyId }, { companyId: null }] }, select: { requirementKey: true } });
    const candidates: RequirementCandidate[] = [];
    for (const key of [...new Set(rows.map((r) => r.requirementKey))].slice(0, 50)) {
      let req: Resolved;
      try { req = await this.content.requirement(companyId, key); } catch (err) { if (err instanceof NotFoundException) continue; throw err; }
      let measured: string[] = [];
      try {
        const proc = await this.content.procedure(companyId, req.document.procedureKey);
        measured = procedureOutput(proc.document, asset.configuration ?? {}).measurements.map((m) => m.parameterKey).filter((k): k is string => !!k);
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err;
      }
      candidates.push({
        requirementKey: key, title: req.document.title, status: req.status, equipmentTypes: req.document.equipmentTypes, componentTypes: req.document.componentTypes,
        activity: req.document.activity, triggers: req.document.triggers, procedureKey: req.document.procedureKey, measurementParameterKeys: measured,
      });
    }
    const corrective = (o.interpretation?.possibleCauses ?? []).flatMap((c) => c.correctiveActions.map((a) => a.requirementKey)).filter((k): k is string => !!k);
    return matchRequirements(candidates, {
      equipmentType: ctx.equipmentType, componentType: ctx.component?.type ?? null, ruleKey: o.ruleKey, parameterKeys: o.parameterKeys,
      ruleRequirementKeys: o.ruleRequirementKeys, correctiveRequirementKeys: corrective, inspection: o.inspection,
    }).slice(0, 10);
  }

  /** A requirement that applies to the asset's equipment type (and its component, when one is named). */
  private async applicableRequirement(companyId: string, requirementKey: string, ctx: RecommendationContext): Promise<Resolved> {
    const req = await this.content.requirement(companyId, requirementKey);
    if (!req.document.equipmentTypes.includes(ctx.equipmentType)) throw new UnprocessableEntityException(`Requirement ${requirementKey} is not for ${ctx.equipmentType} equipment`);
    if (ctx.component && req.document.componentTypes?.length && !req.document.componentTypes.includes(ctx.component.type)) {
      throw new UnprocessableEntityException(`Requirement ${requirementKey} is not for a ${ctx.component.type} component`);
    }
    return req;
  }

  /**
   * What the recommendation rests on, frozen when it is proposed: the trigger, the requirement and the
   * procedure as rendered for this asset (required measurements, evidence, acceptance criteria), every
   * cited source with its catalogue status, the tenant's APPROVED engineering knowledge, the engine's
   * reasoning (outcome, priority, timeframe, approval, possible causes, matched procedures,
   * redundancy, deterioration), and the gaps that stop the basis from being fully approved. Nothing is
   * generated: it is assembled from records.
   */
  private async basis(
    companyId: string,
    i: {
      trigger: Record<string, unknown>;
      rule: EngineeringRule | null;
      req: Resolved | null;
      configuration: Record<string, string>;
      recommendedAction: string | null;
      engine: EngineReasoning;
      instrumentation: boolean;
      author?: { id: string; roles: string[]; title: string; explanation: string };
      knowledgeAnswer?: Record<string, unknown> | null;
    },
  ) {
    const gaps: string[] = [];
    const { rule, req } = i;
    if (req && req.status !== 'APPROVED') gaps.push(`Requirement ${req.document.requirementKey} v${req.version} is ${req.status}, not APPROVED`);

    let procedure: { key: string; versionId: string; version: string; status: string; documentSha256: string | null; title: string; output: ProcedureOutput } | null = null;
    let procedureRefs: SourceReference[] = [];
    if (req) {
      try {
        const proc = await this.content.procedure(companyId, req.document.procedureKey);
        procedure = { key: proc.document.procedureKey, versionId: proc.id, version: proc.version, status: proc.status, documentSha256: proc.documentSha256 ?? null, title: proc.document.title, output: procedureOutput(proc.document, i.configuration) };
        procedureRefs = proc.document.references ?? [];
        if (proc.status !== 'APPROVED') gaps.push(`Procedure ${proc.document.procedureKey} v${proc.version} is ${proc.status}, not APPROVED`);
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err;
        gaps.push(`Procedure ${req.document.procedureKey} is not in the catalogue`);
      }
    } else if (i.engine.outcome.outcome !== 'CONTINUE_MONITORING') {
      gaps.push(i.instrumentation ? 'No procedure is linked for the instrument check' : 'No maintenance requirement is linked: the procedure to follow is not yet named');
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
    if (rule) cite(rule.sourceReferences, `rule:${rule.ruleKey}`);
    if (req) cite(req.document.references, `requirement:${req.document.requirementKey}`);
    if (procedure) cite(procedureRefs, `procedure:${procedure.key}`);

    const keys = [rule?.ruleKey, req?.document.requirementKey, procedure?.key].filter((k): k is string => !!k);
    const approved: ApprovedKnowledge = keys.length
      ? await this.client.call<ApprovedKnowledge>('asset-service', '/v1/internal/knowledge/approved', {
          companyId, query: { keys: keys.join(','), ...(cited.size ? { refs: [...cited.keys()].slice(0, 100).join(',') } : {}) },
        })
      : { knowledge: [], references: [] };
    const status = new Map(approved.references.map((r) => [r.referenceKey, r]));
    const sources = [...cited.values()].map((c) => {
      const r = status.get(c.referenceKey);
      return { referenceKey: c.referenceKey, title: r?.title ?? null, status: r?.status ?? 'NOT_IN_CATALOGUE', citedBy: c.citedBy, sections: c.sections, notes: c.notes };
    });
    for (const s of sources) if (s.status !== 'APPROVED') gaps.push(`Source ${s.referenceKey} is ${s.status === 'NOT_IN_CATALOGUE' ? 'not in the reference catalogue' : s.status}`);
    if (keys.length) {
      if (!sources.length) gaps.push('No source is cited by the rule, requirement or procedure');
      if (!approved.knowledge.length) gaps.push(`No APPROVED engineering knowledge about ${keys.join(', ')}`);
    }
    if (i.engine.interpretation) gaps.push(...i.engine.interpretation.gaps);
    if (i.knowledgeAnswer) gaps.push('AI-assisted: the knowledge answer is evidence for an engineer to check, not an approved basis');

    return {
      schema: BASIS_SCHEMA,
      trigger: i.trigger,
      condition: {
        component: i.engine.component,
        recommendedAction: i.recommendedAction,
        possibleCauses: i.engine.interpretation?.possibleCauses ?? [],
        contradicted: i.engine.interpretation?.contradicted ?? [],
      },
      requirement: req
        ? {
            key: req.document.requirementKey, versionId: req.id, version: req.version, status: req.status, title: req.document.title, activity: req.document.activity,
            objective: req.document.objective, competency: req.document.competency, verificationMethod: req.document.verificationMethod, requiredEvidence: req.document.requiredEvidence,
          }
        : null,
      procedure,
      sources,
      knowledge: approved.knowledge,
      engine: {
        outcome: i.engine.outcome.outcome,
        path: i.engine.outcome.path,
        outcomeReasons: i.engine.outcome.reasons,
        timeframe: i.engine.timeframe,
        approval: { approver: i.engine.approval.approver, authorMayDecide: i.engine.approval.authorMayDecide, reasons: i.engine.approval.reasons },
        matches: i.engine.matches,
        redundancy: i.engine.redundancy,
        deterioration: i.engine.deterioration,
        policyVersion: i.engine.policyVersion,
      },
      priority: i.engine.priority,
      ...(i.author ? { author: i.author } : {}),
      ...(i.knowledgeAnswer ? { knowledgeAnswer: i.knowledgeAnswer } : {}),
      gaps,
    };
  }
}
