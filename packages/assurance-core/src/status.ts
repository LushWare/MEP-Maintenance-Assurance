import type { AssuranceStatus, ExecutionStatus, OutcomeStatus, VerificationStatus } from '@tscrm/assurance-contracts';

/**
 * Three independent status systems per assurance record, plus one DERIVED overall
 * status. Completion of work never implies verification, and verification never
 * implies a successful outcome.
 */

export type AssuranceRole = 'TECHNICIAN' | 'MAINTENANCE_SUPERVISOR' | 'HVAC_ENGINEER' | 'FACILITY_MANAGER' | 'SYSTEM_ADMIN' | 'SYSTEM';

export interface Actor {
  userId: string;
  roles: AssuranceRole[];
}

export interface RecordStatusState {
  execution: ExecutionStatus;
  verification: VerificationStatus;
  outcome: OutcomeStatus;
  /** Users who performed the work (lead + crew). Used for segregation of duties. */
  performedBy: string[];
  engineeringReviewRequired: boolean;
  engineeringReviewedBy?: string | null;
  sealed: boolean;
}

export type TransitionCheck = { allowed: true } | { allowed: false; reason: string };

const EXECUTION: Record<ExecutionStatus, ExecutionStatus[]> = {
  NOT_STARTED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['IN_PROGRESS'], // rework, only while verification is not VERIFIED (checked below)
  CANCELLED: [],
};

const VERIFICATION: Record<VerificationStatus, VerificationStatus[]> = {
  NOT_SUBMITTED: ['PENDING_REVIEW', 'INCOMPLETE'],
  PENDING_REVIEW: ['VERIFIED', 'REJECTED', 'INCOMPLETE'],
  INCOMPLETE: ['NOT_SUBMITTED', 'PENDING_REVIEW'],
  REJECTED: ['NOT_SUBMITTED'],
  VERIFIED: [],
};

const OUTCOME: Record<OutcomeStatus, OutcomeStatus[]> = {
  PENDING_MEASUREMENT: ['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE'],
  INCONCLUSIVE: ['PENDING_MEASUREMENT', 'SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL'],
  SUCCESSFUL: ['PENDING_MEASUREMENT'],
  PARTIALLY_SUCCESSFUL: ['PENDING_MEASUREMENT'],
  UNSUCCESSFUL: ['PENDING_MEASUREMENT'],
};

const has = (a: Actor, ...roles: AssuranceRole[]): boolean => a.roles.some((r) => roles.includes(r));
const deny = (reason: string): TransitionCheck => ({ allowed: false, reason });
const ALLOW: TransitionCheck = { allowed: true };

export function checkExecutionTransition(s: RecordStatusState, to: ExecutionStatus, actor: Actor): TransitionCheck {
  if (s.sealed) return deny('Record is sealed');
  if (!EXECUTION[s.execution].includes(to)) return deny(`Execution ${s.execution} -> ${to} not allowed`);
  if (s.execution === 'COMPLETED' && to === 'IN_PROGRESS' && s.verification === 'VERIFIED') return deny('Verified work cannot be reopened; raise a new assurance cycle');
  if (to === 'CANCELLED' && !has(actor, 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER', 'SYSTEM_ADMIN', 'SYSTEM')) return deny('Only a supervisor or manager can cancel');
  return ALLOW;
}

export function checkVerificationTransition(s: RecordStatusState, to: VerificationStatus, actor: Actor): TransitionCheck {
  if (s.sealed) return deny('Record is sealed');
  if (!VERIFICATION[s.verification].includes(to)) return deny(`Verification ${s.verification} -> ${to} not allowed`);
  if ((to === 'PENDING_REVIEW' || to === 'INCOMPLETE') && s.execution !== 'COMPLETED') return deny('Procedure can be submitted only after execution is COMPLETED');
  if (to === 'VERIFIED' || to === 'REJECTED') {
    if (!has(actor, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')) return deny('Only a maintenance supervisor or HVAC engineer can verify or reject');
    if (s.performedBy.includes(actor.userId)) return deny('Segregation of duties: the person who performed the work cannot verify it');
  }
  return ALLOW;
}

/**
 * Outcome transitions. The engine (SYSTEM) moves PENDING_MEASUREMENT to a result and may
 * re-open it when new measurements arrive. Humans may only resolve INCONCLUSIVE, only as
 * HVAC_ENGINEER, and only with a written justification. Nobody may turn UNSUCCESSFUL into
 * SUCCESSFUL directly.
 */
export function checkOutcomeTransition(s: RecordStatusState, to: OutcomeStatus, actor: Actor, justification?: string): TransitionCheck {
  if (s.sealed) return deny('Record is sealed');
  if (!OUTCOME[s.outcome].includes(to)) return deny(`Outcome ${s.outcome} -> ${to} not allowed`);
  const isSystem = has(actor, 'SYSTEM');
  if (s.outcome === 'INCONCLUSIVE' && to !== 'PENDING_MEASUREMENT') {
    if (!has(actor, 'HVAC_ENGINEER')) return deny('Only an HVAC engineer can resolve an INCONCLUSIVE outcome');
    if (!justification || justification.trim().length < 20) return deny('Engineering resolution requires a written justification (min 20 characters)');
    if (s.performedBy.includes(actor.userId)) return deny('Segregation of duties: the person who performed the work cannot resolve its outcome');
    return ALLOW;
  }
  if (!isSystem) return deny('Outcome results are set by the verification engine');
  return ALLOW;
}

/** Derived overall status. Pure function of the three statuses (+ review flags); never stored as a source of truth. */
export function deriveAssuranceStatus(s: Omit<RecordStatusState, 'performedBy' | 'sealed'>): AssuranceStatus {
  if (s.execution === 'CANCELLED') return 'CANCELLED';
  if (s.execution !== 'COMPLETED') return s.execution === 'NOT_STARTED' ? 'OPEN' : 'AWAITING_EXECUTION';
  if (s.verification === 'REJECTED' || s.verification === 'INCOMPLETE') return 'NOT_ASSURED';
  if (s.verification !== 'VERIFIED') return 'AWAITING_VERIFICATION';
  if (s.outcome === 'PENDING_MEASUREMENT') return 'AWAITING_OUTCOME';
  if (s.engineeringReviewRequired && !s.engineeringReviewedBy) return 'REQUIRES_ENGINEERING_REVIEW';
  switch (s.outcome) {
    case 'SUCCESSFUL': return 'ASSURED';
    case 'PARTIALLY_SUCCESSFUL': return 'PARTIALLY_ASSURED';
    case 'UNSUCCESSFUL': return 'NOT_ASSURED';
    case 'INCONCLUSIVE': return 'REQUIRES_ENGINEERING_REVIEW';
  }
}

/** A record may be sealed (made immutable, hashed) only in a final state. */
export function canSeal(s: Omit<RecordStatusState, 'performedBy' | 'sealed'>): TransitionCheck {
  const st = deriveAssuranceStatus(s);
  return ['ASSURED', 'PARTIALLY_ASSURED', 'NOT_ASSURED', 'CANCELLED'].includes(st) ? ALLOW : deny(`Cannot seal in status ${st}`);
}

/** Maps the FSM job/work-order status to assurance execution status (HVACtor FSM adapter). */
export function executionFromFsm(jobStatus: string): ExecutionStatus {
  switch (jobStatus.toUpperCase()) {
    case 'PENDING':
    case 'SCHEDULED':
    case 'EN_ROUTE':
      return 'NOT_STARTED';
    case 'ON_SITE':
    case 'ON_HOLD':
      return 'IN_PROGRESS';
    case 'COMPLETED':
    case 'INVOICED':
    case 'PAID':
      return 'COMPLETED';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      throw new Error(`Unknown FSM job status ${jobStatus}`);
  }
}
