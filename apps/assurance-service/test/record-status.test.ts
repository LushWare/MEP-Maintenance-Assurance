import 'reflect-metadata';
import { ConflictException } from '@nestjs/common';
import type { Principal } from '@tscrm/service-kit';
import { RecordStatusService, systemPrincipal } from '../src/records/record-status';
import type { RecordsService } from '../src/records/records.service';

type Row = Record<string, unknown> & { id: string; performedBy: string[] };

function record(over: Partial<Row> = {}): Row {
  return {
    id: 'rec-1', companyId: 'co-1', recordNumber: 'MAR-2026-00001',
    executionStatus: 'COMPLETED', verificationStatus: 'PENDING_REVIEW', outcomeStatus: 'PENDING_MEASUREMENT', assuranceStatus: 'AWAITING_VERIFICATION',
    performedBy: ['tech-1'], engineeringReviewRequired: false, engineeringReviewedBy: null, sealedAt: null,
    ...over,
  };
}

const user = (id: string, ...roles: Principal['roles']): Principal => ({ kind: 'user', id, companyId: 'co-1', roles, email: null, token: 't' });

function setup() {
  const events: Record<string, unknown>[] = [];
  const records = { appendEvent: jest.fn(async (_tx: unknown, p: Principal, _id: string, e: Record<string, unknown>) => void events.push({ ...e, actor: p.id })) } as unknown as RecordsService;
  const tx = { assuranceRecord: { update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...data })) } };
  return { svc: new RecordStatusService(records), tx: tx as never, events };
}

describe('RecordStatusService', () => {
  it('lets a supervisor who did not do the work verify, and derives the assurance status', async () => {
    const { svc, tx, events } = setup();
    const out = await svc.apply(tx, user('sup-1', 'MAINTENANCE_SUPERVISOR'), record() as never, { verification: 'VERIFIED' });
    expect(out.verificationStatus).toBe('VERIFIED');
    expect(out.assuranceStatus).toBe('AWAITING_OUTCOME');
    expect(events.map((e) => [e.statusKind, e.toStatus])).toEqual([['VERIFICATION', 'VERIFIED'], ['ASSURANCE', 'AWAITING_OUTCOME']]);
  });

  it('refuses verification by a technician', async () => {
    const { svc, tx } = setup();
    await expect(svc.apply(tx, user('tech-2', 'TECHNICIAN'), record() as never, { verification: 'VERIFIED' })).rejects.toThrow(/supervisor or HVAC engineer/);
  });

  it('refuses verification by someone who performed the work', async () => {
    const { svc, tx, events } = setup();
    await expect(svc.apply(tx, user('tech-1', 'MAINTENANCE_SUPERVISOR'), record() as never, { verification: 'VERIFIED' })).rejects.toThrow(/Segregation of duties/);
    expect(events).toHaveLength(0);
  });

  it('never lets a person set an outcome result', async () => {
    const { svc, tx } = setup();
    await expect(svc.apply(tx, user('eng-1', 'HVAC_ENGINEER'), record({ verificationStatus: 'VERIFIED' }) as never, { outcome: 'SUCCESSFUL' })).rejects.toThrow(/set by the verification engine/);
  });

  it('lets the engine move a result back through PENDING_MEASUREMENT', async () => {
    const { svc, tx, events } = setup();
    const out = await svc.apply(tx, systemPrincipal('co-1'), record({ verificationStatus: 'VERIFIED', outcomeStatus: 'SUCCESSFUL', assuranceStatus: 'ASSURED' }) as never, {
      outcome: ['PENDING_MEASUREMENT', 'UNSUCCESSFUL'],
    });
    expect(out.outcomeStatus).toBe('UNSUCCESSFUL');
    // DEF-004: the automated result waits for review and finalization before it becomes an assurance status.
    expect(out.assuranceStatus).toBe('AWAITING_OUTCOME');
    expect(events.filter((e) => e.statusKind === 'OUTCOME').map((e) => e.toStatus)).toEqual(['PENDING_MEASUREMENT', 'UNSUCCESSFUL']);
  });

  it('requires an engineer with a justification to resolve INCONCLUSIVE', async () => {
    const { svc, tx } = setup();
    const r = record({ verificationStatus: 'VERIFIED', outcomeStatus: 'INCONCLUSIVE', engineeringReviewRequired: true });
    await expect(svc.apply(tx, user('eng-1', 'HVAC_ENGINEER'), r as never, { outcome: 'SUCCESSFUL' }, { justification: 'too short' })).rejects.toThrow(/justification/);
    const out = await svc.apply(tx, user('eng-1', 'HVAC_ENGINEER'), r as never, { outcome: 'SUCCESSFUL', data: { engineeringReviewedBy: 'eng-1' } }, { justification: 'Manual DP readings with a calibrated gauge confirm the reduction.' });
    expect(out.outcomeStatus).toBe('SUCCESSFUL');
    expect(out.assuranceStatus).toBe('AWAITING_OUTCOME');
  });

  it('keeps NOT_ASSURED that comes from the work itself (verification rejected)', async () => {
    const { svc, tx } = setup();
    const out = await svc.apply(tx, user('sup-1', 'MAINTENANCE_SUPERVISOR'), record({ verificationStatus: 'PENDING_REVIEW' }) as never, { verification: 'REJECTED' });
    expect(out.assuranceStatus).toBe('NOT_ASSURED');
  });

  it('refuses any change to a sealed record', async () => {
    const { svc, tx } = setup();
    await expect(svc.apply(tx, user('sup-1', 'MAINTENANCE_SUPERVISOR'), record({ sealedAt: new Date() }) as never, { verification: 'VERIFIED' })).rejects.toBeInstanceOf(ConflictException);
  });
});
