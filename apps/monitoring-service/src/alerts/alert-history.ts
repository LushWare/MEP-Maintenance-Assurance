import { storableJson } from '@tscrm/assurance-contracts';
import { chainAuditEntry, verifyAuditChain } from '@tscrm/assurance-core';
import { Prisma } from '@tscrm/service-kit';
import { SYSTEM_ACTOR } from '../anomalies/anomaly-history';

type Tx = Prisma.TransactionClient;

/** Alert history event types (alert_events.event_type). Notifications are recorded separately (alert_notifications). */
export type AlertEventType =
  | 'CREATED'
  | 'ACKNOWLEDGED'
  | 'ASSIGNED'
  | 'COMMENTED'
  | 'ESCALATED'
  | 'SEVERITY_RAISED'
  /** Phase 5: contextual priority assessed or changed (severity unchanged). */
  | 'CONTEXT_ASSESSED'
  | 'RESOLVED'
  | 'CLOSED'
  // Phase 4, Milestone 5: the FSM work order for the alert's anomaly (history only)
  | 'WORK_ORDER_LINKED'
  | 'WORK_ORDER_UPDATED';

/** Actor of automatic policy steps (escalation, reminders). */
export const POLICY_ACTOR = 'system:alert-policy';

export interface AlertEventInput {
  eventType: AlertEventType;
  fromStatus?: string | null;
  toStatus?: string | null;
  actorId?: string;
  payload?: Record<string, unknown>;
  occurredAt?: Date;
}

interface Row {
  alertId: string; seq: number; eventType: string; fromStatus: string | null; toStatus: string | null;
  actorId: string; payload: unknown; occurredAt: Date;
}

const entryOf = (r: Row) => ({
  alertId: r.alertId,
  seq: r.seq,
  eventType: r.eventType,
  fromStatus: r.fromStatus,
  toStatus: r.toStatus,
  actorId: r.actorId,
  payload: r.payload ?? null,
  occurredAt: r.occurredAt.toISOString(),
});

/** Appends one hash-chained entry to an alert's history (append-only table, one writer per alert). */
export async function appendAlertEvent(tx: Tx, companyId: string, alertId: string, e: AlertEventInput): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`alert_events:${alertId}`}))`;
  const last = await tx.alertEvent.findFirst({ where: { alertId }, orderBy: { seq: 'desc' }, select: { seq: true, entryHash: true } });
  const row: Row = {
    alertId,
    seq: (last?.seq ?? 0) + 1,
    eventType: e.eventType,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus ?? null,
    actorId: e.actorId ?? SYSTEM_ACTOR,
    payload: e.payload == null ? null : storableJson(e.payload),
    occurredAt: new Date(Math.floor((e.occurredAt ?? new Date()).getTime())),
  };
  const prevHash = last?.entryHash ?? null;
  await tx.alertEvent.create({
    data: {
      ...row,
      companyId,
      payload: (row.payload ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      prevHash,
      entryHash: chainAuditEntry(prevHash, entryOf(row)),
    },
  });
}

export function alertHistoryIntegrity(events: (Row & { entryHash: string })[]) {
  return verifyAuditChain(events.map((e) => ({ entry: entryOf(e), entryHash: e.entryHash })));
}
