import { storableJson } from '@tscrm/assurance-contracts';
import { chainAuditEntry, verifyAuditChain } from '@tscrm/assurance-core';
import { Prisma } from '@tscrm/service-kit';

type Tx = Prisma.TransactionClient;

/** Recommendation history event types (recommendation_events.event_type). */
export type RecommendationEventType =
  | 'PROPOSED'
  | 'PRIORITY_CHANGED'
  | 'REQUIREMENT_LINKED'
  | 'INSPECTION_REQUESTED'
  | 'DECIDED'
  | 'SUPERSEDED'
  | 'EXPIRED'
  // Phase 4 M5: an FSM work order now addresses it (created, linked or covering).
  | 'WORK_ORDER_CREATED';

/** The engine proposing from an anomaly. */
export const ENGINE_ACTOR = 'system:condition-monitoring';
/** Steps the tenant's recommendation policy takes without a person (automatic approval). */
export const POLICY_ACTOR = 'system:recommendation-policy';

export interface RecommendationEventInput {
  eventType: RecommendationEventType;
  fromStatus?: string | null;
  toStatus?: string | null;
  actorId: string;
  payload?: Record<string, unknown>;
  occurredAt?: Date;
}

interface Row {
  recommendationId: string; seq: number; eventType: string; fromStatus: string | null; toStatus: string | null;
  actorId: string; payload: unknown; occurredAt: Date;
}

const entryOf = (r: Row) => ({
  recommendationId: r.recommendationId,
  seq: r.seq,
  eventType: r.eventType,
  fromStatus: r.fromStatus,
  toStatus: r.toStatus,
  actorId: r.actorId,
  payload: r.payload ?? null,
  occurredAt: r.occurredAt.toISOString(),
});

/** Appends one hash-chained entry to a recommendation's history (append-only, one writer per recommendation). */
export async function appendRecommendationEvent(tx: Tx, companyId: string, recommendationId: string, e: RecommendationEventInput): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`recommendation_events:${recommendationId}`}))`;
  const last = await tx.recommendationEvent.findFirst({ where: { recommendationId }, orderBy: { seq: 'desc' }, select: { seq: true, entryHash: true } });
  const row: Row = {
    recommendationId,
    seq: (last?.seq ?? 0) + 1,
    eventType: e.eventType,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus ?? null,
    actorId: e.actorId,
    payload: e.payload == null ? null : storableJson(e.payload),
    occurredAt: new Date(Math.floor((e.occurredAt ?? new Date()).getTime())),
  };
  const prevHash = last?.entryHash ?? null;
  await tx.recommendationEvent.create({
    data: {
      ...row,
      companyId,
      payload: (row.payload ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      prevHash,
      entryHash: chainAuditEntry(prevHash, entryOf(row)),
    },
  });
}

export function recommendationHistoryIntegrity(events: (Row & { entryHash: string })[]) {
  return verifyAuditChain(events.map((e) => ({ entry: entryOf(e), entryHash: e.entryHash })));
}
