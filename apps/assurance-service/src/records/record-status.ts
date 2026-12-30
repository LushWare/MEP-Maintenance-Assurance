import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  checkExecutionTransition,
  checkOutcomeTransition,
  checkVerificationTransition,
  deriveAssuranceStatus,
  type Actor,
  type AssuranceRole,
  type RecordStatusState,
} from '@tscrm/assurance-core';
import type { ExecutionStatus, OutcomeStatus, VerificationStatus } from '@tscrm/assurance-contracts';
import { Prisma, type Principal } from '@tscrm/service-kit';
import { RecordsService } from './records.service';

type Tx = Prisma.TransactionClient;

/** The verification engine acting on its own (scheduled re-evaluation, telemetry window completion). */
export const systemPrincipal = (companyId: string): Principal => ({
  kind: 'service',
  id: 'service:assurance-service',
  companyId,
  roles: [],
  email: null,
  token: '',
});

export function actorOf(p: Principal): Actor {
  return p.kind === 'service' ? { userId: p.id, roles: ['SYSTEM'] } : { userId: p.id, roles: p.roles as AssuranceRole[] };
}

export interface StatusChange {
  execution?: ExecutionStatus;
  verification?: VerificationStatus[] | VerificationStatus;
  outcome?: OutcomeStatus[] | OutcomeStatus;
  /** Other record columns that change in the same step (they can affect the derived status). */
  data?: Prisma.AssuranceRecordUpdateInput & {
    engineeringReviewRequired?: boolean;
    engineeringReviewedBy?: string | null;
    performedBy?: string[];
  };
}

/**
 * The only way a record's statuses change. Every transition is checked by the status model in
 * @tscrm/assurance-core (allowed transitions, roles, segregation of duties) and written to the
 * record's hash-chained history; the overall assurance status is re-derived, never set by hand.
 */
@Injectable()
export class RecordStatusService {
  constructor(private readonly records: RecordsService) {}

  /** Locks the record row for the rest of the transaction and returns it. */
  async lock(tx: Tx, companyId: string, recordId: string) {
    await tx.$queryRaw`SELECT id FROM assurance_records WHERE id = ${recordId} FOR UPDATE`;
    const r = await tx.assuranceRecord.findFirst({ where: { id: recordId, companyId } });
    if (!r) throw new NotFoundException('Record not found');
    return r;
  }

  async apply(
    tx: Tx,
    p: Principal,
    record: Prisma.AssuranceRecordGetPayload<object>,
    change: StatusChange,
    opts: { justification?: string; payload?: Record<string, unknown> } = {},
  ) {
    const actor = actorOf(p);
    const state: RecordStatusState = {
      execution: record.executionStatus,
      verification: record.verificationStatus,
      outcome: record.outcomeStatus,
      performedBy: change.data?.performedBy ?? record.performedBy,
      engineeringReviewRequired: change.data?.engineeringReviewRequired ?? record.engineeringReviewRequired,
      engineeringReviewedBy: change.data?.engineeringReviewedBy !== undefined ? change.data.engineeringReviewedBy : record.engineeringReviewedBy,
      sealed: record.sealedAt !== null,
    };
    if (state.sealed) throw new ConflictException('Record is sealed');

    const events: { statusKind: string; from: string; to: string }[] = [];
    const deny = (reason: string): never => {
      throw new ConflictException(reason);
    };

    if (change.execution && change.execution !== state.execution) {
      const c = checkExecutionTransition(state, change.execution, actor);
      if (!c.allowed) deny(c.reason);
      events.push({ statusKind: 'EXECUTION', from: state.execution, to: change.execution });
      state.execution = change.execution;
    }
    const verificationSteps = change.verification === undefined ? [] : Array.isArray(change.verification) ? change.verification : [change.verification];
    for (const to of verificationSteps) {
      if (to === state.verification) continue;
      const c = checkVerificationTransition(state, to, actor);
      if (!c.allowed) deny(c.reason);
      events.push({ statusKind: 'VERIFICATION', from: state.verification, to });
      state.verification = to;
    }
    const outcomeSteps = change.outcome === undefined ? [] : Array.isArray(change.outcome) ? change.outcome : [change.outcome];
    for (const to of outcomeSteps) {
      if (to === state.outcome) continue;
      const c = checkOutcomeTransition(state, to, actor, opts.justification);
      if (!c.allowed) deny(c.reason);
      events.push({ statusKind: 'OUTCOME', from: state.outcome, to });
      state.outcome = to;
    }

    // Phase 6 (DEF-004): an automated outcome is not the assured result. Before Phase 5 the
    // engine's SUCCESSFUL made the record ASSURED at once; since Phase 5 the outcome is approved
    // under the review policy and the assurance status is derived at finalization
    // (OutcomeAssuranceService.finalize). Until then a verified record with a concluded automated
    // outcome is AWAITING_OUTCOME. A NOT_ASSURED that comes from the work itself (verification
    // rejected or incomplete) is unchanged.
    const derived = deriveAssuranceStatus(state);
    const awaitingDecision = state.verification === 'VERIFIED' && ['ASSURED', 'PARTIALLY_ASSURED', 'NOT_ASSURED'].includes(derived);
    const assuranceStatus = awaitingDecision ? 'AWAITING_OUTCOME' : derived;
    if (assuranceStatus !== record.assuranceStatus) events.push({ statusKind: 'ASSURANCE', from: record.assuranceStatus, to: assuranceStatus });

    for (const e of events) {
      await this.records.appendEvent(tx, p, record.id, {
        eventType: e.statusKind === 'ASSURANCE' ? 'ASSURANCE_STATUS_DERIVED' : 'STATUS_CHANGED',
        statusKind: e.statusKind,
        fromStatus: e.from,
        toStatus: e.to,
        justification: e.statusKind === 'ASSURANCE' ? undefined : opts.justification,
        payload: e.statusKind === 'ASSURANCE' ? undefined : opts.payload,
      });
    }

    return tx.assuranceRecord.update({
      where: { id: record.id },
      data: {
        ...(change.data ?? {}),
        executionStatus: state.execution,
        verificationStatus: state.verification,
        outcomeStatus: state.outcome,
        assuranceStatus,
      },
    });
  }
}
