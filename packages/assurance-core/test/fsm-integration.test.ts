import {
  checkFsmSettings,
  coveringWorkOrder,
  fsmJobOpen,
  fsmPriority,
  fsmPriorityRaise,
  fsmWorkPhase,
  measurementLines,
  requestTransitionAllowed,
  retryDelaySeconds,
  statusConsequence,
  syncChanges,
  workflowFor,
  workOrderContent,
  type OpenWork,
  type SyncedJob,
  type WorkOrderContentInput,
} from '../src';
import type { FsmIntegrationSettingsDocument } from '@tscrm/assurance-contracts';

const settings = (over: Partial<FsmIntegrationSettingsDocument> = {}): FsmIntegrationSettingsDocument => ({
  enabled: true, fsmCompanyId: 'fsm-co-1', creation: { default: 'APPROVAL' }, ...over,
});

describe('priority mapping', () => {
  it('maps the five maintenance priorities onto the FSM four', () => {
    expect(fsmPriority('ROUTINE')).toBe('LOW');
    expect(fsmPriority('LOW')).toBe('LOW');
    expect(fsmPriority('MEDIUM')).toBe('NORMAL');
    expect(fsmPriority('HIGH')).toBe('HIGH');
    expect(fsmPriority('EMERGENCY')).toBe('EMERGENCY');
  });
  it('only ever raises an existing job priority', () => {
    expect(fsmPriorityRaise('NORMAL', 'HIGH')).toBe('HIGH');
    expect(fsmPriorityRaise('HIGH', 'NORMAL')).toBeNull();
    expect(fsmPriorityRaise('HIGH', 'HIGH')).toBeNull();
    expect(fsmPriorityRaise(null, 'LOW')).toBe('LOW');
  });
});

describe('workflow', () => {
  it('is off when the integration is off or absent', () => {
    expect(workflowFor(null, 'PLANNED_MAINTENANCE')).toBeNull();
    expect(workflowFor(settings({ enabled: false }), 'PLANNED_MAINTENANCE')).toBeNull();
  });
  it('uses the per-outcome choice, else the default', () => {
    const s = settings({ creation: { default: 'MANUAL', byOutcome: { CRITICAL_ESCALATION: 'AUTOMATIC' } } });
    expect(workflowFor(s, 'CRITICAL_ESCALATION')?.workflow).toBe('AUTOMATIC');
    expect(workflowFor(s, 'PLANNED_MAINTENANCE')?.workflow).toBe('MANUAL');
  });
  it('never creates for continue monitoring and never automates an engineering review', () => {
    expect(workflowFor(settings({ creation: { default: 'AUTOMATIC' } }), 'CONTINUE_MONITORING')).toBeNull();
    expect(workflowFor(settings({ creation: { default: 'AUTOMATIC' } }), 'ENGINEERING_REVIEW')?.workflow).toBe('MANUAL');
  });
});

describe('request transitions', () => {
  it('allows approval, rejection, retry and cancellation; final states stay final', () => {
    expect(requestTransitionAllowed('PENDING_APPROVAL', 'QUEUED')).toBe(true);
    expect(requestTransitionAllowed('PENDING_APPROVAL', 'CREATED')).toBe(false);
    expect(requestTransitionAllowed('QUEUED', 'FAILED')).toBe(true);
    expect(requestTransitionAllowed('FAILED', 'QUEUED')).toBe(true);
    expect(requestTransitionAllowed('CREATED', 'CANCELLED')).toBe(false);
    expect(requestTransitionAllowed('REJECTED', 'QUEUED')).toBe(false);
  });
});

describe('settings check', () => {
  it('accepts a complete document', () => {
    expect(checkFsmSettings(settings({ creation: { default: 'MANUAL', byOutcome: { URGENT_MAINTENANCE: 'AUTOMATIC' } }, jobTypeId: 'jt-1' }))).toEqual([]);
  });
  it('names every problem', () => {
    const issues = checkFsmSettings({ enabled: 'yes', creation: { default: 'SOMETIMES', byOutcome: { CONTINUE_MONITORING: 'AUTOMATIC', ENGINEERING_REVIEW: 'AUTOMATIC', NOPE: 'MANUAL' } }, extra: 1 });
    expect(issues).toEqual(expect.arrayContaining([
      'Unknown field extra',
      'enabled must be true or false',
      'fsmCompanyId must name the company in the FSM',
      'creation.default must be one of AUTOMATIC, APPROVAL, MANUAL',
      'creation.byOutcome: continue monitoring creates no work order',
      'creation.byOutcome.ENGINEERING_REVIEW can only be MANUAL',
      'creation.byOutcome: unknown outcome NOPE',
    ]));
  });
  it('refuses a non-object', () => {
    expect(checkFsmSettings([])).toEqual(['The settings must be an object']);
  });
});

describe('FSM status meaning', () => {
  it('reads the FSM statuses without inventing any', () => {
    expect(fsmWorkPhase('PENDING')).toBe('AWAITING_DISPATCH');
    expect(fsmWorkPhase('EN_ROUTE')).toBe('SCHEDULED');
    expect(fsmWorkPhase('ON_SITE')).toBe('UNDER_MAINTENANCE');
    expect(fsmWorkPhase('PAID')).toBe('WORK_COMPLETED');
    expect(() => fsmWorkPhase('DONE')).toThrow(/Unknown FSM job status/);
  });
  it('treats completed and cancelled jobs as no longer open', () => {
    expect(fsmJobOpen('ON_HOLD')).toBe(true);
    expect(fsmJobOpen('COMPLETED')).toBe(false);
    expect(fsmJobOpen('CANCELLED')).toBe(false);
  });
  it('asks for a follow-up on cancellation, withdraws it on reopening, stops at PAID', () => {
    expect(statusConsequence('SCHEDULED', 'CANCELLED')).toEqual({ followUpRequired: true, close: false });
    expect(statusConsequence('CANCELLED', 'PENDING')).toEqual({ followUpRequired: false, close: false });
    expect(statusConsequence('INVOICED', 'PAID')).toEqual({ close: true });
    expect(statusConsequence('ON_SITE', 'COMPLETED')).toEqual({ close: false });
  });
});

describe('duplicate prevention', () => {
  const w = (over: Partial<OpenWork>): OpenWork => ({
    linkId: 'l1', recommendationId: 'r-other', anomalyId: 'a-other', assetId: 'asset-1', requirementId: 'req-1',
    fsmStatus: 'SCHEDULED', fsmJobNumber: 'JOB-1', closed: false, followUpRequired: false, ...over,
  });
  const cand = { recommendationId: 'r1', anomalyId: 'a1', assetId: 'asset-1', requirementId: 'req-1' };
  it('finds the same recommendation first', () => {
    expect(coveringWorkOrder(cand, [w({ linkId: 'x' }), w({ linkId: 'same', recommendationId: 'r1' })])?.reason).toBe('SAME_RECOMMENDATION');
  });
  it('then the same anomaly and requirement, then the same equipment condition', () => {
    expect(coveringWorkOrder(cand, [w({ anomalyId: 'a1' })])?.reason).toBe('SAME_ANOMALY');
    expect(coveringWorkOrder(cand, [w({})])?.reason).toBe('SAME_CONDITION');
  });
  it('ignores other work, cancelled, completed and follow-up jobs', () => {
    expect(coveringWorkOrder(cand, [w({ requirementId: 'req-2' }), w({ assetId: 'asset-2' })])).toBeNull();
    expect(coveringWorkOrder(cand, [w({ fsmStatus: 'CANCELLED' }), w({ fsmStatus: 'COMPLETED' }), w({ followUpRequired: true }), w({ closed: true })])).toBeNull();
  });
  it('does not match on condition when the recommendation names no requirement', () => {
    expect(coveringWorkOrder({ ...cand, requirementId: null }, [w({})])).toBeNull();
  });
});

describe('synchronisation', () => {
  const job = (over: Partial<SyncedJob> = {}): SyncedJob => ({
    status: 'PENDING', priority: 'NORMAL', assignedToId: null, assignedToName: null, crewUserIds: [], scheduledStart: null, scheduledEnd: null, completedAt: null, ...over,
  });
  it('reports nothing when nothing changed', () => {
    expect(syncChanges(job(), job())).toEqual([]);
    expect(syncChanges(job({ crewUserIds: ['b', 'a'] }), job({ crewUserIds: ['a', 'b'] }))).toEqual([]);
  });
  it('reports status, assignment, schedule, priority and completion', () => {
    const kinds = syncChanges(job(), job({ status: 'SCHEDULED', assignedToId: 'u1', crewUserIds: ['u1'], scheduledStart: '2027-01-02T08:00:00Z', priority: 'HIGH', completedAt: null })).map((c) => c.kind);
    expect(kinds).toEqual(['STATUS', 'ASSIGNMENT', 'SCHEDULE', 'PRIORITY']);
  });
  it('treats the first sync as a change from nothing', () => {
    expect(syncChanges(null, job())[0]).toEqual({ kind: 'STATUS', from: null, to: 'PENDING' });
  });
  it('refuses a status the FSM does not have', () => {
    expect(() => syncChanges(job(), job({ status: 'FINISHED' }))).toThrow(/Unknown FSM job status/);
  });
});

describe('retry', () => {
  it('backs off exponentially to the cap', () => {
    expect([1, 2, 3, 4, 10].map((n) => retryDelaySeconds(n, 30, 600))).toEqual([30, 60, 120, 240, 600]);
  });
});

describe('work-order content', () => {
  const input: WorkOrderContentInput = {
    idempotencyKey: 'key-1', recordNumber: 'MAR-2027-00001',
    recommendation: { id: 'rec-1', title: 'Filter differential pressure high', outcome: 'PLANNED_MAINTENANCE', priority: 'MEDIUM', dueBy: '2027-01-09T00:00:00.000Z', explanation: 'Rule raised' },
    anomaly: { id: 'an-1', severity: 'WARNING', anomalyType: 'FILTER_LOADING', explanation: 'dp above limit', observed: { dp: { value: 250, unit: 'Pa' }, mode: 'OCCUPIED' }, detectedAt: '2027-01-02T00:00:00.000Z' },
    facility: { code: 'HQ', name: 'Head office' },
    asset: { tag: 'AHU-01', name: 'Air handler 1', equipmentType: 'AHU' },
    component: { name: 'Pre-filter', type: 'FILTER' },
    recommendedAction: 'Inspect and replace the filter',
    requirement: { key: 'AHU.FILTER.REPLACE', title: 'Replace filter', version: 2 },
    procedure: { key: 'PROC.AHU.FILTER', title: 'AHU filter replacement', version: '3', status: 'DRAFT' },
    requiredEvidence: ['Photo of the new filter'],
    knowledgeReferences: [{ referenceKey: 'REF.1', title: 'Manufacturer manual', status: 'APPROVED' }],
  };
  it('states the condition, readings, action, procedure version and evidence', () => {
    const c = workOrderContent(input);
    expect(c.title).toBe('Planned maintenance: Filter differential pressure high (AHU-01)');
    expect(c.priority).toBe('NORMAL');
    expect(c.tags).toEqual(['assurance', 'mar:key-1', 'mar-record:MAR-2027-00001']);
    for (const s of ['Source anomaly: an-1', 'dp: 250 Pa', 'mode: OCCUPIED', 'PROC.AHU.FILTER v3 (DRAFT)', 'Photo of the new filter', 'REF.1: Manufacturer manual (APPROVED)', 'Respond by: 2027-01-09', 'does not show that the equipment condition has recovered']) {
      expect(c.description).toContain(s);
    }
  });
  it('names a manual recommendation and caps the title', () => {
    const c = workOrderContent({ ...input, anomaly: null, recommendation: { ...input.recommendation, title: 'x'.repeat(300) } });
    expect(c.title.length).toBe(200);
    expect(c.description).toContain('Source anomaly: none (raised by a person)');
  });
  it('flattens readings of any shape', () => {
    expect(measurementLines({ a: 1, b: { c: [1, 2] } })).toEqual(['a: 1', 'b.c: 1, 2']);
    expect(measurementLines(null)).toEqual([]);
  });
});
