/** The schemas must REJECT unsafe or malformed documents, not only accept good ones. */
import * as fs from 'fs';
import * as path from 'path';
import { canonicalJson, validate } from '../src';

const CONTENT = path.resolve(__dirname, '..', '..', '..', 'content');
const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(CONTENT, rel), 'utf8'));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const rule0 = read('engineering-rules/ahu.rules.json')[0];
const proc0 = read('maintenance-procedures/ahu-filter-inspect-replace.procedure.json');
const batch0 = read('examples/telemetry-batch.illustrative.json');
const events0 = read('examples/domain-events.illustrative.json');

describe('engineering rule schema rejects', () => {
  it('APPROVED without approval, effectiveFrom and source references', () => {
    const r = clone(rule0); r.status = 'APPROVED'; r.approval = null; r.sourceReferences = [];
    expect(validate('engineeringRule', r).valid).toBe(false);
  });
  it('AVG aggregation without a window', () => {
    const r = clone(rule0); delete r.inputs[0].windowSeconds;
    expect(validate('engineeringRule', r).valid).toBe(false);
  });
  it('a constant operand without a rationale', () => {
    const r = clone(rule0); r.condition = { compare: { left: { input: r.inputs[0].alias }, op: 'gt', right: { constant: { value: 1, unit: 'Pa' } } } };
    expect(validate('engineeringRule', r).valid).toBe(false);
  });
  it('unknown rule types and severities', () => {
    expect(validate('engineeringRule', { ...clone(rule0), ruleType: 'ML_MAGIC' }).valid).toBe(false);
    expect(validate('engineeringRule', { ...clone(rule0), severity: 'PANIC' }).valid).toBe(false);
  });
});

describe('procedure schema rejects', () => {
  it('APPROVED without references', () => {
    const p = clone(proc0); p.status = 'APPROVED'; p.references = [];
    expect(validate('maintenanceProcedure', p).valid).toBe(false);
  });
  it('unknown step types and criterion kinds', () => {
    const p = clone(proc0); p.sections[0].steps[0].stepType = 'VIBES';
    expect(validate('maintenanceProcedure', p).valid).toBe(false);
    const q = clone(proc0); q.acceptanceCriteria[0].kind = 'LOOKS_OK';
    expect(validate('maintenanceProcedure', q).valid).toBe(false);
  });
});

describe('telemetry batch schema rejects', () => {
  it('empty batches, oversize batches, non-uuid batch ids, unknown fields', () => {
    expect(validate('telemetryBatch', { ...clone(batch0), readings: [] }).valid).toBe(false);
    const big = clone(batch0); big.readings = Array.from({ length: 5001 }, () => batch0.readings[0]);
    expect(validate('telemetryBatch', big).valid).toBe(false);
    expect(validate('telemetryBatch', { ...clone(batch0), batchId: '42' }).valid).toBe(false);
    expect(validate('telemetryBatch', { ...clone(batch0), apiKey: 'x' }).valid).toBe(false);
  });
});

describe('domain event schema rejects', () => {
  it('events without tenant, and data that does not match the event type', () => {
    const e = clone(events0[2]); delete e.companyid;
    expect(validate('domainEvent', e).valid).toBe(false);
    const f = clone(events0[2]); f.data = events0[0].data;
    expect(validate('domainEvent', f).valid).toBe(false);
  });
});

describe('canonical JSON', () => {
  it('is key-order independent and stable', () => {
    expect(canonicalJson({ b: [2, { d: 1, c: 2 }], a: 1 })).toBe(canonicalJson({ a: 1, b: [2, { c: 2, d: 1 }] }));
  });
});
