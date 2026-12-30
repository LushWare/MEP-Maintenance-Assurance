import { storableJson } from '@tscrm/assurance-contracts';
import { chainAuditEntry, verifyAuditChain } from '@tscrm/assurance-core';
import { Prisma } from '@tscrm/service-kit';

type Tx = Prisma.TransactionClient;

/** Work-order history event types (work_order_events.event_type). */
export type WorkOrderEventType =
  | 'REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'RETRY_REQUESTED'
  | 'RECORD_ISSUED'
  | 'ATTEMPT_FAILED'
  | 'FAILED'
  | 'CREATED'
  | 'FOUND_EXISTING'
  | 'LINKED_EXISTING'
  | 'COVERED_BY_EXISTING'
  | 'PRIORITY_RAISED'
  | 'STATUS_CHANGED'
  | 'ASSIGNMENT_CHANGED'
  | 'SCHEDULE_CHANGED'
  | 'PRIORITY_CHANGED'
  | 'COMPLETED_AT_CHANGED'
  | 'JOB_MISSING'
  | 'SYNC_FAILED'
  | 'FOLLOW_UP_DECIDED';

export type WorkOrderEventSource = 'CREATE' | 'POLL' | 'PUSH' | 'USER' | 'SYSTEM';

/** The FSM workflow acting without a person (automatic creation, approval requests, retries). */
export const FSM_WORKFLOW_ACTOR = 'system:fsm-workflow';
/** Changes read from the FSM. */
export const FSM_SYNC_ACTOR = 'system:fsm-sync';

export interface WorkOrderEventInput {
  eventType: WorkOrderEventType;
  source: WorkOrderEventSource;
  actorId: string;
  linkId?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  payload?: Record<string, unknown>;
  occurredAt?: Date;
}

interface Row {
  requestId: string; linkId: string | null; seq: number; eventType: string; fromStatus: string | null; toStatus: string | null;
  actorId: string; source: string; payload: unknown; occurredAt: Date;
}

const entryOf = (r: Row) => ({
  requestId: r.requestId,
  linkId: r.linkId,
  seq: r.seq,
  eventType: r.eventType,
  fromStatus: r.fromStatus,
  toStatus: r.toStatus,
  actorId: r.actorId,
  source: r.source,
  payload: r.payload ?? null,
  occurredAt: r.occurredAt.toISOString(),
});

/** Appends one hash-chained entry to a request's history (append-only, one writer per request). */
export async function appendWorkOrderEvent(tx: Tx, companyId: string, requestId: string, e: WorkOrderEventInput): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work_order_events:${requestId}`}))`;
  const last = await tx.workOrderEvent.findFirst({ where: { requestId }, orderBy: { seq: 'desc' }, select: { seq: true, entryHash: true } });
  const row: Row = {
    requestId,
    linkId: e.linkId ?? null,
    seq: (last?.seq ?? 0) + 1,
    eventType: e.eventType,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus ?? null,
    actorId: e.actorId,
    source: e.source,
    payload: e.payload == null ? null : storableJson(e.payload),
    occurredAt: new Date(Math.floor((e.occurredAt ?? new Date()).getTime())),
  };
  const prevHash = last?.entryHash ?? null;
  await tx.workOrderEvent.create({
    data: {
      ...row,
      companyId,
      payload: (row.payload ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      prevHash,
      entryHash: chainAuditEntry(prevHash, entryOf(row)),
    },
  });
}

export function workOrderHistoryIntegrity(events: (Row & { entryHash: string })[]) {
  return verifyAuditChain(events.map((e) => ({ entry: entryOf(e), entryHash: e.entryHash })));
}
