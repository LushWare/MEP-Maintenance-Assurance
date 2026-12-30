import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError, mintToken, Sandbox, STATUS_TRANSITIONS, verifyToken } from '../src/sandbox.mjs';

const secret = 'x'.repeat(40);
const claims = { sub: 'svc:test', company_id: 'fsm-co', role: 'dispatcher' };
const job = (s, extra = {}) => s.createJob(claims, { customerId: 'c1', customerName: 'Acme', serviceAddress: '1 Main St', title: 'T', equipmentId: 'eq-1', tags: ['mar:k1'], ...extra });

test('tokens in the FSM format are verified, others refused', () => {
  const t = mintToken(secret, { companyId: 'fsm-co' });
  assert.equal(verifyToken(secret, `Bearer ${t}`, 'tscrm-local').company_id, 'fsm-co');
  assert.throws(() => verifyToken('y'.repeat(40), `Bearer ${t}`, 'tscrm-local'), HttpError);
  assert.throws(() => verifyToken(secret, `Bearer ${t}`, 'other-issuer'), HttpError);
  assert.throws(() => verifyToken(secret, undefined, 'tscrm-local'), HttpError);
});

test('create refuses fields the FSM DTO does not have, and missing required ones', () => {
  const s = new Sandbox();
  assert.throws(() => job(s, { slaDueAt: '2027-01-01' }), /property slaDueAt should not exist/);
  assert.throws(() => s.createJob(claims, { title: 'T' }), /customerId must be a string/);
  assert.throws(() => job(s, { priority: 'MEDIUM' }), /priority must be one of/);
  assert.throws(() => s.createJob({ ...claims, role: 'technician' }, {}), /Forbidden/);
});

test('a created job starts PENDING with a job number and history', () => {
  const s = new Sandbox();
  const j = job(s);
  assert.equal(j.status, 'PENDING');
  assert.match(j.jobNumber, /^JOB-\d{4}-0001$/);
  assert.equal(j.statusHistory[0].toStatus, 'PENDING');
  assert.equal(s.listJobs(claims, new URLSearchParams('equipmentId=eq-1')).data[0].tags[0], 'mar:k1');
});

test('the FSM status machine is enforced', () => {
  const s = new Sandbox();
  const j = job(s);
  assert.throws(() => s.setStatus(claims, j, 'COMPLETED'), /Invalid status transition/);
  for (const to of ['SCHEDULED', 'ON_SITE', 'COMPLETED', 'INVOICED', 'PAID']) s.setStatus(claims, j, to);
  assert.equal(j.status, 'PAID');
  assert.deepEqual(STATUS_TRANSITIONS.PAID, []);
  assert.ok(j.completedAt);
});

test('search does not look at tags, as in job-service', () => {
  const s = new Sandbox();
  job(s);
  assert.equal(s.listJobs(claims, new URLSearchParams('search=mar:k1')).data.length, 0);
});

test('faults are taken once per count', () => {
  const s = new Sandbox();
  s.faults.push({ route: 'POST /jobs', status: 503, remaining: 2, dropResponse: false });
  assert.ok(s.takeFault('POST /jobs'));
  assert.ok(s.takeFault('POST /jobs'));
  assert.equal(s.takeFault('POST /jobs'), null);
});
