import { canSeal, checkExecutionTransition, checkOutcomeTransition, checkVerificationTransition, deriveAssuranceStatus, executionFromFsm, RecordStatusState } from '../src';

const base: RecordStatusState = {
  execution: 'COMPLETED',
  verification: 'PENDING_REVIEW',
  outcome: 'SUCCESSFUL',
  performedBy: ['tech-1'],
  engineeringReviewRequired: false,
  sealed: false,
};
const tech = { userId: 'tech-1', roles: ['TECHNICIAN' as const] };
const sup = { userId: 'sup-1', roles: ['MAINTENANCE_SUPERVISOR' as const] };
const eng = { userId: 'eng-1', roles: ['HVAC_ENGINEER' as const] };
const sys = { userId: 'system', roles: ['SYSTEM' as const] };

describe('verification transitions', () => {
  it('supervisor can verify', () => expect(checkVerificationTransition(base, 'VERIFIED', sup).allowed).toBe(true));
  it('technician cannot verify', () => expect(checkVerificationTransition(base, 'VERIFIED', tech).allowed).toBe(false));
  it('segregation of duties: a supervisor who worked on the job cannot verify it', () => {
    const r = checkVerificationTransition({ ...base, performedBy: ['sup-1'] }, 'VERIFIED', sup);
    expect(r).toEqual({ allowed: false, reason: expect.stringMatching(/Segregation/) });
  });
  it('cannot submit before execution is complete', () => {
    expect(checkVerificationTransition({ ...base, execution: 'IN_PROGRESS', verification: 'NOT_SUBMITTED' }, 'PENDING_REVIEW', tech).allowed).toBe(false);
  });
  it('sealed records are immutable', () => expect(checkVerificationTransition({ ...base, sealed: true }, 'REJECTED', sup).allowed).toBe(false));
});

describe('outcome transitions', () => {
  it('only the engine sets results', () => {
    const s = { ...base, outcome: 'PENDING_MEASUREMENT' as const };
    expect(checkOutcomeTransition(s, 'SUCCESSFUL', sys).allowed).toBe(true);
    expect(checkOutcomeTransition(s, 'SUCCESSFUL', sup).allowed).toBe(false);
  });
  it('nobody turns UNSUCCESSFUL into SUCCESSFUL directly', () => {
    const s = { ...base, outcome: 'UNSUCCESSFUL' as const };
    expect(checkOutcomeTransition(s, 'SUCCESSFUL', sys).allowed).toBe(false);
    expect(checkOutcomeTransition(s, 'SUCCESSFUL', eng, 'x'.repeat(40)).allowed).toBe(false);
  });
  it('INCONCLUSIVE is resolved only by an HVAC engineer with justification', () => {
    const s = { ...base, outcome: 'INCONCLUSIVE' as const };
    expect(checkOutcomeTransition(s, 'SUCCESSFUL', sup, 'Reviewed trend data for 48 hours').allowed).toBe(false);
    expect(checkOutcomeTransition(s, 'SUCCESSFUL', eng, 'ok').allowed).toBe(false);
    expect(checkOutcomeTransition(s, 'SUCCESSFUL', eng, 'Reviewed 48 h of trend data at design airflow').allowed).toBe(true);
  });
});

describe('execution transitions', () => {
  it('verified work cannot be reopened', () => {
    expect(checkExecutionTransition({ ...base, verification: 'VERIFIED' }, 'IN_PROGRESS', sup).allowed).toBe(false);
  });
  it('technician cannot cancel', () => {
    expect(checkExecutionTransition({ ...base, execution: 'IN_PROGRESS' }, 'CANCELLED', tech).allowed).toBe(false);
  });
});

describe('derived assurance status', () => {
  const d = (s: Partial<RecordStatusState>) => deriveAssuranceStatus({ ...base, ...s });
  it.each([
    [{ execution: 'NOT_STARTED' as const }, 'OPEN'],
    [{ execution: 'IN_PROGRESS' as const }, 'AWAITING_EXECUTION'],
    [{ verification: 'PENDING_REVIEW' as const }, 'AWAITING_VERIFICATION'],
    [{ verification: 'INCOMPLETE' as const }, 'NOT_ASSURED'],
    [{ verification: 'VERIFIED' as const, outcome: 'PENDING_MEASUREMENT' as const }, 'AWAITING_OUTCOME'],
    [{ verification: 'VERIFIED' as const, outcome: 'SUCCESSFUL' as const }, 'ASSURED'],
    [{ verification: 'VERIFIED' as const, outcome: 'PARTIALLY_SUCCESSFUL' as const }, 'PARTIALLY_ASSURED'],
    [{ verification: 'VERIFIED' as const, outcome: 'UNSUCCESSFUL' as const, engineeringReviewRequired: true, engineeringReviewedBy: 'eng-1' }, 'NOT_ASSURED'],
    [{ verification: 'VERIFIED' as const, outcome: 'UNSUCCESSFUL' as const, engineeringReviewRequired: true }, 'REQUIRES_ENGINEERING_REVIEW'],
    [{ verification: 'VERIFIED' as const, outcome: 'INCONCLUSIVE' as const }, 'REQUIRES_ENGINEERING_REVIEW'],
    [{ execution: 'CANCELLED' as const }, 'CANCELLED'],
  ])('%j -> %s', (s, expected) => expect(d(s)).toBe(expected));

  it('cannot seal while awaiting anything', () => {
    expect(canSeal({ ...base }).allowed).toBe(false);
    expect(canSeal({ ...base, verification: 'VERIFIED' }).allowed).toBe(true);
  });
});

describe('FSM status mapping', () => {
  it.each([['SCHEDULED', 'NOT_STARTED'], ['EN_ROUTE', 'NOT_STARTED'], ['ON_SITE', 'IN_PROGRESS'], ['ON_HOLD', 'IN_PROGRESS'], ['COMPLETED', 'COMPLETED'], ['INVOICED', 'COMPLETED'], ['CANCELLED', 'CANCELLED']])('%s -> %s', (fsm, ex) =>
    expect(executionFromFsm(fsm)).toBe(ex));
  it('rejects unknown statuses rather than guessing', () => expect(() => executionFromFsm('ARCHIVED')).toThrow());
});
