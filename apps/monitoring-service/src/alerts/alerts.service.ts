import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  alertGroupKey,
  alertKindFor,
  correlateAlerts,
  dueAlertActions,
  nextAlertActions,
  policyFor,
  repeatSuppression,
  resolutionFor,
  resolutionMeaning,
  type EffectivePolicy,
} from '@tscrm/assurance-core';
import { ALERT_ASSIGNABLE_ROLES, type AlertPolicyDocument, type AlertRole, type AlertStatus, type Severity } from '@tscrm/assurance-contracts';
import { EVENT_TYPES, OutboxService, Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import { appendAnomalyEvent } from '../anomalies/anomaly-history';
import { appendAlertEvent, POLICY_ACTOR } from './alert-history';

type Tx = Prisma.TransactionClient;
type AlertRow = Prisma.AlertGetPayload<object>;
type PolicyRow = { id: string; version: number; document: AlertPolicyDocument } | null;

/** Anomaly fields an alert is created from. */
export interface AlertSource {
  id: string;
  assetId: string;
  componentId: string | null;
  severity: Severity;
  category: string | null;
  detectionMethod: string | null;
  parameterKeys: string[];
  previousOccurrenceId: string | null;
}

const OPEN_STATUSES: AlertStatus[] = ['OPEN', 'ACKNOWLEDGED'];
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * Condition alerts (Phase 4, Milestone 3): one alert per anomaly, a hash-chained history, every
 * notification recorded (including suppressed ones), assignment, escalation and a tenant policy
 * for reminders and automatic escalation. Alert status never changes the anomaly's evidence, and a
 * resolved alert is never presented as a maintenance success unless maintenance was verified.
 */
@Injectable()
export class AlertsService {
  private readonly log = new Logger('Alerts');

  constructor(private readonly prisma: PrismaService, private readonly outbox: OutboxService) {}

  // ------------------------------------------------------------------ policy

  async activePolicy(tx: Tx | PrismaService, companyId: string): Promise<PolicyRow> {
    const p = await tx.alertPolicy.findFirst({ where: { companyId }, orderBy: { version: 'desc' }, select: { id: true, version: true, document: true } });
    return p ? { id: p.id, version: p.version, document: p.document as unknown as AlertPolicyDocument } : null;
  }

  /** Recomputes the reminder and escalation times of every unresolved alert of the tenant (after a policy change). */
  async reschedule(tx: Tx, companyId: string): Promise<number> {
    const pol = await this.activePolicy(tx, companyId);
    const open = await tx.alert.findMany({ where: { companyId, status: { in: OPEN_STATUSES } } });
    for (const a of open) await tx.alert.update({ where: { id: a.id }, data: { policyId: pol?.id ?? null, ...this.schedule(a, policyFor(pol?.document, a.severity)) } });
    return open.length;
  }

  private schedule(a: Pick<AlertRow, 'createdAt' | 'status' | 'escalationLevel' | 'lastNotifiedAt'>, eff: EffectivePolicy) {
    const next = nextAlertActions({ createdAt: a.createdAt.toISOString(), status: a.status, escalationLevel: a.escalationLevel, lastNotifiedAt: iso(a.lastNotifiedAt) }, eff.policy);
    return { nextReminderAt: next.nextReminderAt ? new Date(next.nextReminderAt) : null, nextEscalationAt: next.nextEscalationAt ? new Date(next.nextEscalationAt) : null };
  }

  /** Who is told about an alert that is not new: the assignee if there is one, else the policy's roles. */
  private audience(a: AlertRow, eff: EffectivePolicy, alsoPolicyRoles = false): { roles: AlertRole[]; userIds: string[] } {
    const roles = new Set<AlertRole>();
    const userIds: string[] = [];
    if (a.assignedTo) userIds.push(a.assignedTo);
    if (a.assignedRole) roles.add(a.assignedRole as AlertRole);
    if (alsoPolicyRoles || (!a.assignedTo && !a.assignedRole)) eff.policy.notifyRoles.forEach((r) => roles.add(r));
    return { roles: [...roles], userIds };
  }

  private async notify(
    tx: Tx,
    a: AlertRow,
    kind: Prisma.AlertNotificationCreateInput['kind'],
    to: { roles: AlertRole[]; userIds: string[] },
    message: string,
    at: Date,
    suppressedReason?: string | null,
  ): Promise<'SENT' | 'SUPPRESSED'> {
    const status = suppressedReason ? 'SUPPRESSED' : 'SENT';
    await tx.alertNotification.create({
      data: { companyId: a.companyId, alertId: a.id, kind, status, recipientRoles: to.roles, recipientUserIds: to.userIds, message, reason: suppressedReason ?? null, createdAt: at },
    });
    return status;
  }

  // ------------------------------------------------------------------ driven by detection (inside the evaluation transaction)

  async raiseForAnomaly(tx: Tx, companyId: string, src: AlertSource, text: { title: string; message: string }, at: Date, causationId?: string): Promise<AlertRow> {
    const pol = await this.activePolicy(tx, companyId);
    const eff = policyFor(pol?.document, src.severity);
    const kind = alertKindFor(src);
    const prev = src.previousOccurrenceId ? await tx.alert.findUnique({ where: { anomalyId: src.previousOccurrenceId }, select: { id: true, resolvedAt: true } }) : null;
    const sup = repeatSuppression(prev ? { alertId: prev.id, resolvedAt: iso(prev.resolvedAt) } : null, eff.policy, at.toISOString());

    const base = { createdAt: at, status: 'OPEN' as const, escalationLevel: 0, lastNotifiedAt: sup.suppressed ? null : at };
    const alert = await tx.alert.create({
      data: {
        companyId, anomalyId: src.id, assetId: src.assetId, componentId: src.componentId, severity: src.severity, kind,
        title: text.title, message: text.message, groupKey: alertGroupKey(src.assetId, src.componentId),
        repeatOfAlertId: sup.suppressed ? prev!.id : null, policyId: pol?.id ?? null, ...base, ...this.schedule(base, eff),
      },
    });
    const to = { roles: eff.policy.notifyRoles, userIds: [] as string[] };
    const status = await this.notify(tx, alert, 'INITIAL', to, `${src.severity}: ${text.title}`, at, sup.reason);

    // Correlation with the asset's other open alerts, recorded as it was at creation.
    const others = await tx.alert.findMany({ where: { companyId, assetId: src.assetId, status: { in: OPEN_STATUSES }, id: { not: alert.id } }, include: { anomaly: { select: { parameterKeys: true } } } });
    const correlations = correlateAlerts(
      { id: alert.id, assetId: src.assetId, componentId: src.componentId, parameterKeys: src.parameterKeys, kind },
      others.map((o) => ({ id: o.id, assetId: o.assetId, componentId: o.componentId, parameterKeys: o.anomaly?.parameterKeys ?? [], kind: o.kind })),
    );
    await appendAlertEvent(tx, companyId, alert.id, {
      eventType: 'CREATED', toStatus: 'OPEN', occurredAt: at,
      payload: {
        anomalyId: src.id, severity: src.severity, kind, title: text.title, policyVersion: pol?.version ?? null, policyConfigured: eff.configured,
        notification: { status, recipientRoles: to.roles, reason: sup.reason }, repeatOfAlertId: alert.repeatOfAlertId, correlations,
      },
    });
    await this.outbox.add(tx, {
      type: EVENT_TYPES.ConditionAlertCreated, module: 'condition-alerts', companyId, subject: alert.id, causationId,
      data: {
        alertId: alert.id, anomalyId: src.id, assetId: src.assetId, componentId: src.componentId, severity: src.severity, kind, title: text.title,
        repeatOfAlertId: alert.repeatOfAlertId, policyVersion: pol?.version ?? null, notification: { status, recipientRoles: to.roles, reason: sup.reason },
      },
    });
    return alert;
  }

  /** The anomaly closed (rule, sensor health, dismissal or verified maintenance): resolve its open alerts and tell the people involved. */
  async resolveForAnomaly(tx: Tx, companyId: string, anomalyId: string, clearedBy: string, at: Date, actorId?: string, causationId?: string): Promise<number> {
    const open = await tx.alert.findMany({ where: { anomalyId, companyId, status: { in: OPEN_STATUSES } } });
    if (!open.length) return 0;
    const pol = await this.activePolicy(tx, companyId);
    const resolution = resolutionFor(clearedBy);
    const meaning = resolutionMeaning(resolution);
    for (const a of open) {
      const updated = await tx.alert.update({ where: { id: a.id }, data: { status: 'RESOLVED', resolution, resolvedAt: at, nextReminderAt: null, nextEscalationAt: null } });
      await appendAlertEvent(tx, companyId, a.id, { eventType: 'RESOLVED', fromStatus: a.status, toStatus: 'RESOLVED', actorId, occurredAt: at, payload: { resolution, clearedBy, meaning } });
      await this.notify(tx, updated, 'RECOVERY', this.audience(a, policyFor(pol?.document, a.severity), true), `${a.title}: ${meaning}`, at);
      await this.outbox.add(tx, {
        type: EVENT_TYPES.ConditionAlertResolved, module: 'condition-alerts', companyId, subject: a.id, causationId,
        data: { alertId: a.id, anomalyId, assetId: a.assetId, resolution, resolvedAt: at.toISOString() },
      });
    }
    return open.length;
  }

  /** The anomaly's severity rose: the alert follows, and the new severity's recipients are told. */
  async severityRaised(tx: Tx, companyId: string, anomalyId: string, severity: Severity, at: Date): Promise<void> {
    const open = await tx.alert.findMany({ where: { anomalyId, companyId, status: { in: OPEN_STATUSES } } });
    if (!open.length) return;
    const pol = await this.activePolicy(tx, companyId);
    const eff = policyFor(pol?.document, severity);
    for (const a of open) {
      const updated = await tx.alert.update({ where: { id: a.id }, data: { severity, policyId: pol?.id ?? null, lastNotifiedAt: at, ...this.schedule({ ...a, lastNotifiedAt: at }, eff) } });
      await appendAlertEvent(tx, companyId, a.id, { eventType: 'SEVERITY_RAISED', occurredAt: at, payload: { from: a.severity, to: severity, policyVersion: pol?.version ?? null } });
      await this.notify(tx, updated, 'SEVERITY_RAISED', this.audience(a, eff, true), `Severity raised to ${severity}: ${a.title}`, at);
    }
  }

  // ------------------------------------------------------------------ people

  /** Records who works in the alert centre, so they can be assigned alerts. Identity comes from the verified token. */
  async touchResponder(p: Principal): Promise<void> {
    if (p.kind !== 'user') return;
    const now = new Date();
    await this.prisma.alertResponder.upsert({
      where: { companyId_userId: { companyId: p.companyId, userId: p.id } },
      create: { companyId: p.companyId, userId: p.id, email: p.email, roles: p.roles, lastSeenAt: now },
      update: { email: p.email, roles: p.roles, lastSeenAt: now },
    });
  }

  responders(companyId: string) {
    return this.prisma.alertResponder.findMany({
      where: { companyId, roles: { hasSome: [...ALERT_ASSIGNABLE_ROLES] } },
      select: { userId: true, email: true, roles: true, lastSeenAt: true },
      orderBy: { email: 'asc' },
    });
  }

  // ------------------------------------------------------------------ user actions

  private async lockOpen(tx: Tx, p: Principal, id: string): Promise<AlertRow> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`alert:${id}`}))`;
    const a = await tx.alert.findFirst({ where: { id, companyId: p.companyId } });
    if (!a) throw new NotFoundException('Alert not found');
    return a;
  }

  /** Acknowledging records that someone is on it. The first acknowledgement also acknowledges the anomaly. */
  async acknowledgeInTx(tx: Tx, p: Principal, seen: AlertRow, comment: string | null, at = new Date()): Promise<AlertRow> {
    // Re-read under the alert's lock (re-entrant within the transaction).
    const a = await this.lockOpen(tx, p, seen.id);
    if (a.status !== 'OPEN') throw new ConflictException(`Alert is ${a.status}`);
    const pol = await this.activePolicy(tx, p.companyId);
    const next = { ...a, status: 'ACKNOWLEDGED' as const };
    const updated = await tx.alert.update({ where: { id: a.id }, data: { status: 'ACKNOWLEDGED', acknowledgedAt: at, acknowledgedBy: p.id, ...this.schedule(next, policyFor(pol?.document, a.severity)) } });
    await tx.alertAcknowledgement.create({ data: { companyId: p.companyId, alertId: a.id, userId: p.id, comment, acknowledgedAt: at } });
    await appendAlertEvent(tx, p.companyId, a.id, { eventType: 'ACKNOWLEDGED', fromStatus: 'OPEN', toStatus: 'ACKNOWLEDGED', actorId: p.id, occurredAt: at, payload: { comment, roles: [...p.roles] } });
    await this.outbox.add(tx, {
      type: EVENT_TYPES.ConditionAlertAcknowledged, module: 'condition-alerts', companyId: p.companyId, subject: a.id,
      data: { alertId: a.id, anomalyId: a.anomalyId, assetId: a.assetId, acknowledgedBy: p.id, acknowledgedAt: at.toISOString() },
    });
    if (a.anomalyId) {
      const an = await tx.anomaly.findUnique({ where: { id: a.anomalyId }, select: { status: true } });
      if (an?.status === 'ACTIVE') {
        await tx.anomaly.update({ where: { id: a.anomalyId }, data: { status: 'ACKNOWLEDGED' } });
        await appendAnomalyEvent(tx, p.companyId, a.anomalyId, { eventType: 'ACKNOWLEDGED', fromStatus: 'ACTIVE', toStatus: 'ACKNOWLEDGED', actorId: p.id, occurredAt: at, payload: { comment, alertId: a.id, roles: [...p.roles] } });
      }
    }
    return updated;
  }

  acknowledge(p: Principal, id: string, comment?: string) {
    return this.prisma.$transaction(async (tx) => this.acknowledgeInTx(tx, p, await this.lockOpen(tx, p, id), comment?.trim() || null));
  }

  async assign(p: Principal, id: string, dto: { userId?: string; role?: string; note?: string }) {
    if (!!dto.userId === !!dto.role) throw new BadRequestException('Assign to a user (userId) or to a role queue (role), not both');
    const supervisorish = p.roles.some((r) => r === 'MAINTENANCE_SUPERVISOR' || r === 'HVAC_ENGINEER' || r === 'FACILITY_MANAGER');
    if (!supervisorish && dto.userId !== p.id) throw new ForbiddenException('A technician can only take an alert (assign it to themself)');
    if (dto.role && !(ALERT_ASSIGNABLE_ROLES as readonly string[]).includes(dto.role)) throw new BadRequestException(`role must be one of ${ALERT_ASSIGNABLE_ROLES.join(', ')}`);
    if (dto.userId) {
      const r = await this.prisma.alertResponder.findUnique({ where: { companyId_userId: { companyId: p.companyId, userId: dto.userId } } });
      if (!r || !r.roles.some((x) => (ALERT_ASSIGNABLE_ROLES as readonly string[]).includes(x))) {
        throw new UnprocessableEntityException('That person cannot be assigned: they must have signed in to the alert centre with a technician, supervisor or engineer role');
      }
    }
    const note = dto.note?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      const a = await this.lockOpen(tx, p, id);
      if (!OPEN_STATUSES.includes(a.status)) throw new ConflictException(`Alert is ${a.status}`);
      const assignedTo = dto.userId ?? null;
      const assignedRole = (dto.role ?? null) as AlertRole | null;
      if (a.assignedTo === assignedTo && a.assignedRole === assignedRole) throw new ConflictException('The alert is already assigned there');
      const at = new Date();
      const updated = await tx.alert.update({ where: { id }, data: { assignedTo, assignedRole: assignedRole as Prisma.AlertUpdateInput['assignedRole'], assignedAt: at } });
      await tx.alertAssignment.create({ data: { companyId: p.companyId, alertId: id, assignedTo, assignedRole: assignedRole as Prisma.AlertAssignmentCreateInput['assignedRole'], assignedBy: p.id, note, createdAt: at } });
      await appendAlertEvent(tx, p.companyId, id, { eventType: 'ASSIGNED', actorId: p.id, occurredAt: at, payload: { from: { userId: a.assignedTo, role: a.assignedRole }, to: { userId: assignedTo, role: assignedRole }, note } });
      await this.notify(tx, updated, 'ASSIGNMENT', { roles: assignedRole ? [assignedRole] : [], userIds: assignedTo ? [assignedTo] : [] }, `Assigned to you: ${a.title}`, at);
      await this.outbox.add(tx, {
        type: EVENT_TYPES.ConditionAlertAssigned, module: 'condition-alerts', companyId: p.companyId, subject: id,
        data: { alertId: id, assetId: a.assetId, assignedTo, assignedRole, assignedBy: p.id },
      });
      return updated;
    });
  }

  async comment(p: Principal, id: string, text: string) {
    const t = text.trim();
    if (!t) throw new BadRequestException('A comment needs text');
    return this.prisma.$transaction(async (tx) => {
      const a = await this.lockOpen(tx, p, id);
      if (a.status === 'CLOSED') throw new ConflictException('Alert is CLOSED');
      await appendAlertEvent(tx, p.companyId, id, { eventType: 'COMMENTED', actorId: p.id, payload: { text: t, roles: [...p.roles] } });
      return { ok: true };
    });
  }

  async escalate(p: Principal, id: string, dto: { reason: string; notifyRoles: AlertRole[] }) {
    const reason = dto.reason.trim();
    if (reason.length < 10) throw new BadRequestException('An escalation needs a reason (10 characters or more)');
    return this.prisma.$transaction(async (tx) => {
      const a = await this.lockOpen(tx, p, id);
      if (!OPEN_STATUSES.includes(a.status)) throw new ConflictException(`Alert is ${a.status}`);
      return this.applyEscalation(tx, a, a.escalationLevel + 1, dto.notifyRoles, reason, p.id, new Date());
    });
  }

  private async applyEscalation(tx: Tx, a: AlertRow, level: number, roles: AlertRole[], reason: string, actor: string, at: Date) {
    const pol = await this.activePolicy(tx, a.companyId);
    const eff = policyFor(pol?.document, a.severity);
    const next = { ...a, escalationLevel: level, lastNotifiedAt: at };
    const updated = await tx.alert.update({ where: { id: a.id }, data: { escalationLevel: level, escalatedAt: at, lastNotifiedAt: at, policyId: pol?.id ?? null, ...this.schedule(next, eff) } });
    await appendAlertEvent(tx, a.companyId, a.id, { eventType: 'ESCALATED', actorId: actor, occurredAt: at, payload: { from: a.escalationLevel, to: level, notifyRoles: roles, reason, by: actor === POLICY_ACTOR ? 'POLICY' : 'USER', policyVersion: pol?.version ?? null } });
    const to = this.audience(a, eff);
    await this.notify(tx, updated, 'ESCALATION', { roles: [...new Set([...roles, ...(a.assignedRole ? [a.assignedRole as AlertRole] : [])])], userIds: to.userIds }, `Escalated (level ${level}): ${a.title}. ${reason}`, at);
    await this.outbox.add(tx, {
      type: EVENT_TYPES.ConditionAlertEscalated, module: 'condition-alerts', companyId: a.companyId, subject: a.id,
      data: { alertId: a.id, assetId: a.assetId, level, escalatedBy: actor === POLICY_ACTOR ? 'POLICY' : actor, notifyRoles: roles, reason },
    });
    return updated;
  }

  /**
   * An alert resolves when its anomaly closes. A person cannot resolve the alert of a condition that
   * is still detected: they review the anomaly (a false positive dismisses it) or wait for it to clear.
   */
  async resolve(p: Principal, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const a = await this.lockOpen(tx, p, id);
      if (!OPEN_STATUSES.includes(a.status)) throw new ConflictException(`Alert is ${a.status}`);
      const an = a.anomalyId ? await tx.anomaly.findUnique({ where: { id: a.anomalyId }, select: { status: true, clearedBy: true } }) : null;
      if (an && (an.status === 'ACTIVE' || an.status === 'ACKNOWLEDGED')) {
        throw new ConflictException('The condition is still detected. Review the anomaly (a false positive dismisses it), or wait for it to clear; the alert then resolves itself.');
      }
      if (a.anomalyId) await this.resolveForAnomaly(tx, p.companyId, a.anomalyId, an?.clearedBy ?? 'RULE', new Date(), p.id);
      else {
        // An alert without an anomaly (before Phase 4) is resolved by the person directly.
        const at = new Date();
        await tx.alert.update({ where: { id }, data: { status: 'RESOLVED', resolution: 'CONDITION_CLEARED', resolvedAt: at, nextReminderAt: null, nextEscalationAt: null } });
        await appendAlertEvent(tx, p.companyId, id, { eventType: 'RESOLVED', fromStatus: a.status, toStatus: 'RESOLVED', actorId: p.id, occurredAt: at, payload: { resolution: 'CONDITION_CLEARED', note: 'alert without an anomaly, resolved by a person' } });
      }
      return tx.alert.findUnique({ where: { id } });
    });
  }

  async close(p: Principal, id: string, note: string) {
    const n = note.trim();
    if (n.length < 10) throw new BadRequestException('Closing needs a note (10 characters or more) saying what was concluded');
    return this.prisma.$transaction(async (tx) => {
      const a = await this.lockOpen(tx, p, id);
      if (a.status !== 'RESOLVED') throw new ConflictException(a.status === 'CLOSED' ? 'Alert is already CLOSED' : 'Only a resolved alert can be closed: the condition must clear, or the anomaly be reviewed, first');
      const at = new Date();
      const updated = await tx.alert.update({ where: { id }, data: { status: 'CLOSED', closedAt: at, closedBy: p.id, closureNote: n } });
      await appendAlertEvent(tx, p.companyId, id, { eventType: 'CLOSED', fromStatus: 'RESOLVED', toStatus: 'CLOSED', actorId: p.id, occurredAt: at, payload: { note: n, resolution: a.resolution } });
      await this.outbox.add(tx, { type: EVENT_TYPES.ConditionAlertClosed, module: 'condition-alerts', companyId: p.companyId, subject: id, data: { alertId: id, assetId: a.assetId, closedBy: p.id, closedAt: at.toISOString() } });
      return updated;
    });
  }

  // ------------------------------------------------------------------ policy schedule (AlertScheduler)

  /** Sends due reminders and applies due escalation steps. Returns how many alerts were acted on. */
  async runDue(now = new Date(), limit = 200): Promise<number> {
    const due = await this.prisma.alert.findMany({
      where: { status: { in: OPEN_STATUSES }, OR: [{ nextReminderAt: { lte: now } }, { nextEscalationAt: { lte: now } }] },
      select: { id: true, companyId: true },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    let acted = 0;
    for (const d of due) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`alert:${d.id}`}))`;
          const a = await tx.alert.findUnique({ where: { id: d.id } });
          if (!a || !OPEN_STATUSES.includes(a.status)) return;
          const pol = await this.activePolicy(tx, a.companyId);
          const eff = policyFor(pol?.document, a.severity);
          const actions = dueAlertActions({ createdAt: a.createdAt.toISOString(), status: a.status, escalationLevel: a.escalationLevel, lastNotifiedAt: iso(a.lastNotifiedAt) }, eff.policy, now.toISOString());
          for (const act of actions) {
            if (act.kind === 'ESCALATION') await this.applyEscalation(tx, a, act.toLevel, act.notifyRoles, act.reason, POLICY_ACTOR, now);
            else {
              const updated = await tx.alert.update({ where: { id: a.id }, data: { lastNotifiedAt: now, ...this.schedule({ ...a, lastNotifiedAt: now }, eff) } });
              await this.notify(tx, updated, 'REMINDER', this.audience(a, eff), `Still unresolved: ${a.title} (${act.reason})`, now);
            }
          }
          // Nothing due under the current policy (it changed): only the schedule moves.
          if (!actions.length) await tx.alert.update({ where: { id: a.id }, data: { policyId: pol?.id ?? null, ...this.schedule(a, eff) } });
          else acted++;
        });
      } catch (e) {
        this.log.warn(`alert ${d.id}: ${(e as Error).message}`);
      }
    }
    return acted;
  }
}
