import { storableJson } from '@tscrm/assurance-contracts';
import { chainAuditEntry, verifyAuditChain } from '@tscrm/assurance-core';
import { Prisma } from '@tscrm/service-kit';

type Tx = Prisma.TransactionClient;

/** Anomaly history event types (anomaly_events.event_type). */
export type AnomalyEventType =
  | 'DETECTED'
  | 'SEVERITY_ESCALATED'
  | 'DATA_UNAVAILABLE'
  | 'DATA_RESTORED'
  | 'ACKNOWLEDGED'
  | 'CLEARED'
  // Phase 4, Milestone 2
  | 'CONFIDENCE_CHANGED'
  | 'REVIEWED'
  | 'DISMISSED'
  // Phase 4, Milestone 5: the FSM work order for the condition (history only; status unchanged)
  | 'WORK_ORDER_LINKED'
  | 'WORK_ORDER_UPDATED'
  // Phase 4 M6: inspection, verification, monitoring after maintenance, recurrence, resolution
  | 'INSPECTION_SUBMITTED'
  | 'MAINTENANCE_VERIFIED'
  | 'VERIFICATION_REJECTED'
  | 'MAINTENANCE_MONITORING_STARTED'
  | 'RECOVERY_OBSERVED'
  | 'RECURRED_AFTER_MAINTENANCE'
  | 'RESOLVED_BY_MAINTENANCE';

export const SYSTEM_ACTOR = 'system:condition-monitoring';

export interface AnomalyEventInput {
  eventType: AnomalyEventType;
  fromStatus?: string | null;
  toStatus?: string | null;
  actorId?: string;
  payload?: Record<string, unknown>;
  occurredAt?: Date;
}

interface Row {
  anomalyId: string; seq: number; eventType: string; fromStatus: string | null; toStatus: string | null;
  actorId: string; payload: unknown; occurredAt: Date;
}

/** The hashed content of one history entry (stable field order is not required: canonical JSON). */
export const anomalyEntryOf = (r: Row) => ({
  anomalyId: r.anomalyId,
  seq: r.seq,
  eventType: r.eventType,
  fromStatus: r.fromStatus,
  toStatus: r.toStatus,
  actorId: r.actorId,
  payload: r.payload ?? null,
  occurredAt: r.occurredAt.toISOString(),
});

/** Appends one hash-chained entry to an anomaly's history (append-only table, one writer per anomaly). */
export async function appendAnomalyEvent(tx: Tx, companyId: string, anomalyId: string, e: AnomalyEventInput): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`anomaly_events:${anomalyId}`}))`;
  const last = await tx.anomalyEvent.findFirst({ where: { anomalyId }, orderBy: { seq: 'desc' }, select: { seq: true, entryHash: true } });
  const row: Row = {
    anomalyId,
    seq: (last?.seq ?? 0) + 1,
    eventType: e.eventType,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus ?? null,
    actorId: e.actorId ?? SYSTEM_ACTOR,
    payload: e.payload == null ? null : storableJson(e.payload),
    // Millisecond precision, as stored, so the hash can be recomputed from the row.
    occurredAt: new Date(Math.floor((e.occurredAt ?? new Date()).getTime())),
  };
  const prevHash = last?.entryHash ?? null;
  await tx.anomalyEvent.create({
    data: {
      ...row,
      companyId,
      payload: (row.payload ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      prevHash,
      entryHash: chainAuditEntry(prevHash, anomalyEntryOf(row)),
    },
  });
}

/** Re-checks the chain of a history read from the database. */
export function historyIntegrity(events: (Row & { entryHash: string })[]) {
  return verifyAuditChain(events.map((e) => ({ entry: anomalyEntryOf(e), entryHash: e.entryHash })));
}
