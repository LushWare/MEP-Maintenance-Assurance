// Contract test double of the HVACtor FSM (job-service + crm-service on origin/main), for local
// development, scenarios and pilot rehearsal. It is NOT a work-order system: it holds no
// scheduling, dispatch or billing logic beyond what the assurance adapter reads. Field names,
// enums, the status transition table and the strict body check (forbidNonWhitelisted) follow
// the FSM's DTOs, so a payload the real FSM would refuse is refused here too.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const JOB_STATUSES = ['PENDING', 'SCHEDULED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED', 'INVOICED', 'PAID', 'CANCELLED', 'ON_HOLD'];
export const JOB_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'EMERGENCY'];
// job-service apps/job-service/src/jobs/dto/update-job-status.dto.ts STATUS_TRANSITIONS
export const STATUS_TRANSITIONS = {
  PENDING: ['SCHEDULED', 'ON_HOLD', 'CANCELLED'],
  SCHEDULED: ['PENDING', 'EN_ROUTE', 'ON_SITE', 'ON_HOLD', 'CANCELLED'],
  EN_ROUTE: ['ON_SITE', 'SCHEDULED', 'ON_HOLD', 'CANCELLED'],
  ON_SITE: ['COMPLETED', 'ON_HOLD', 'CANCELLED'],
  COMPLETED: ['INVOICED', 'CANCELLED'],
  INVOICED: ['PAID', 'CANCELLED'],
  PAID: [],
  CANCELLED: ['PENDING'],
  ON_HOLD: ['SCHEDULED', 'CANCELLED'],
};
// CreateJobDto fields (job-service). Anything else is refused, as forbidNonWhitelisted does.
const CREATE_FIELDS = new Set([
  'customerId', 'customerName', 'customerPhone', 'customerEmail', 'serviceAddress', 'serviceCity', 'serviceState', 'serviceZip', 'serviceLatitude', 'serviceLongitude',
  'jobTypeId', 'templateId', 'title', 'description', 'priority', 'assignedToId', 'assignedToName', 'scheduledStart', 'scheduledEnd', 'timeMode', 'windowStart', 'windowEnd',
  'estimatedDurationMins', 'requiredTechCount', 'estimatedValue', 'currency', 'agreementId', 'isAgreementJob', 'projectId', 'componentId', 'equipmentId', 'notes', 'internalNotes',
  'tags', 'customFields',
]);
// PatchJobDto = UpdateJobDto + status fields (job-service jobs.controller.ts)
const PATCH_FIELDS = new Set([
  'title', 'description', 'priority', 'assignedToId', 'assignedToName', 'scheduledStart', 'scheduledEnd', 'notes', 'internalNotes', 'tags', 'estimatedValue',
  'estimatedDurationMins', 'requiredTechCount', 'status', 'statusNote', 'force', 'gpsTrackingEnabled', 'completedAt', 'hasPartShortage', 'partShortageNote',
]);
const STAFF = ['super_admin', 'company_admin', 'office_manager', 'dispatcher'];

export class HttpError extends Error {
  constructor(status, message) { super(Array.isArray(message) ? message.join('; ') : message); this.status = status; this.body = { statusCode: status, message }; }
}

export function verifyToken(secret, header, issuer) {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new HttpError(401, 'Unauthorized');
  const [h, b, s] = token.split('.');
  if (!h || !b || !s) throw new HttpError(401, 'Unauthorized');
  const want = createHmac('sha256', secret).update(`${h}.${b}`).digest();
  const got = Buffer.from(s, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, 'Unauthorized');
  const c = JSON.parse(Buffer.from(b, 'base64url').toString());
  if (JSON.parse(Buffer.from(h, 'base64url').toString()).alg !== 'HS256') throw new HttpError(401, 'Unauthorized');
  if (typeof c.exp !== 'number' || c.exp < Date.now() / 1000) throw new HttpError(401, 'Token expired');
  if (c.iss !== issuer || !c.company_id) throw new HttpError(401, 'Unauthorized');
  return c;
}

export function mintToken(secret, { companyId, role = 'dispatcher', actor = 'fsm-sandbox', issuer = 'tscrm-local', ttl = 120 }) {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = enc({ alg: 'HS256', typ: 'JWT' });
  const b = enc({ sub: `svc:${actor}`, company_id: companyId, role, iss: issuer, svc: true, iat: now, exp: now + ttl });
  return `${h}.${b}.${createHmac('sha256', secret).update(`${h}.${b}`).digest('base64url')}`;
}

const isoOrNull = (v, field, errors) => {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) { errors.push(`${field} must be a valid ISO 8601 date string`); return null; }
  return new Date(v).toISOString();
};

export class Sandbox {
  constructor({ dataFile = null } = {}) {
    this.dataFile = dataFile;
    this.state = { jobs: [], customers: [], counters: {} };
    this.faults = [];
    if (dataFile && existsSync(dataFile)) this.state = JSON.parse(readFileSync(dataFile, 'utf8'));
  }

  save() {
    if (!this.dataFile) return;
    mkdirSync(dirname(this.dataFile), { recursive: true });
    writeFileSync(this.dataFile, JSON.stringify(this.state, null, 1));
  }

  /** The next matching fault, if any: { route: 'POST /jobs', status, dropResponse } */
  takeFault(route) {
    const i = this.faults.findIndex((f) => !f.route || f.route === route);
    if (i < 0) return null;
    const f = this.faults[i];
    f.remaining -= 1;
    if (f.remaining <= 0) this.faults.splice(i, 1);
    return f;
  }

  jobsOf(companyId) { return this.state.jobs.filter((j) => j.companyId === companyId); }

  job(companyId, id) {
    const j = this.state.jobs.find((x) => x.id === id && x.companyId === companyId);
    if (!j) throw new HttpError(404, `Job ${id} not found`);
    return j;
  }

  createJob(claims, body) {
    if (!STAFF.includes(claims.role)) throw new HttpError(403, 'Forbidden resource');
    const errors = [];
    for (const k of Object.keys(body ?? {})) if (!CREATE_FIELDS.has(k)) errors.push(`property ${k} should not exist`);
    for (const k of ['customerId', 'customerName', 'serviceAddress', 'title']) if (typeof body?.[k] !== 'string' || !body[k]) errors.push(`${k} must be a string`);
    if (typeof body?.title === 'string' && body.title.length > 200) errors.push('title must be shorter than or equal to 200 characters');
    if (typeof body?.serviceAddress === 'string' && body.serviceAddress.length > 300) errors.push('serviceAddress must be shorter than or equal to 300 characters');
    if (body?.priority !== undefined && !JOB_PRIORITIES.includes(body.priority)) errors.push(`priority must be one of the following values: ${JOB_PRIORITIES.join(', ')}`);
    if (body?.tags !== undefined && (!Array.isArray(body.tags) || body.tags.some((t) => typeof t !== 'string'))) errors.push('each value in tags must be a string');
    const scheduledStart = isoOrNull(body?.scheduledStart, 'scheduledStart', errors);
    const scheduledEnd = isoOrNull(body?.scheduledEnd, 'scheduledEnd', errors);
    if (errors.length) throw new HttpError(400, errors);
    const year = new Date().getUTCFullYear();
    const key = `${claims.company_id}:${year}`;
    this.state.counters[key] = (this.state.counters[key] ?? 0) + 1;
    const now = new Date().toISOString();
    const job = {
      id: randomUUID(), companyId: claims.company_id, jobNumber: `JOB-${year}-${String(this.state.counters[key]).padStart(4, '0')}`,
      customerId: body.customerId, customerName: body.customerName, serviceAddress: body.serviceAddress, serviceCity: body.serviceCity ?? null,
      serviceState: body.serviceState ?? null, serviceZip: body.serviceZip ?? null, jobTypeId: body.jobTypeId ?? null, templateId: body.templateId ?? null,
      equipmentId: body.equipmentId ?? null, title: body.title, description: body.description ?? null, status: 'PENDING', priority: body.priority ?? 'NORMAL',
      assignedToId: body.assignedToId ?? null, assignedToName: body.assignedToName ?? null, crewUserIds: body.assignedToId ? [body.assignedToId] : [],
      scheduledStart, scheduledEnd, notes: body.notes ?? null, internalNotes: body.internalNotes ?? null, tags: body.tags ?? [], cancellationReason: null,
      createdByUserId: claims.sub, createdAt: now, updatedAt: now, completedAt: null,
      statusHistory: [{ id: randomUUID(), fromStatus: null, toStatus: 'PENDING', changedById: claims.sub, changedByName: claims.name ?? claims.sub, note: null, createdAt: now }],
    };
    this.state.jobs.push(job);
    this.save();
    return job;
  }

  listJobs(claims, q) {
    let list = this.jobsOf(claims.company_id);
    if (q.get('equipmentId')) list = list.filter((j) => j.equipmentId === q.get('equipmentId'));
    if (q.get('status')) list = list.filter((j) => j.status === q.get('status'));
    if (q.get('search')) {
      const s = q.get('search').toLowerCase();
      // job-service searches jobNumber, title, customerName and serviceAddress (not tags).
      list = list.filter((j) => [j.jobNumber, j.title, j.customerName, j.serviceAddress].some((v) => v?.toLowerCase().includes(s)));
    }
    const limit = Math.min(Math.max(Number(q.get('limit') ?? 20), 1), 250);
    const page = Math.max(Number(q.get('page') ?? 1), 1);
    const data = list.slice((page - 1) * limit, page * limit).map(({ statusHistory, ...j }) => j);
    return { data, meta: { total: list.length, page, limit, totalPages: Math.ceil(list.length / limit) } };
  }

  setStatus(claims, job, status, { note = null, cancellationReason = null, force = false } = {}) {
    if (!JOB_STATUSES.includes(status)) throw new HttpError(400, `status must be one of the following values: ${JOB_STATUSES.join(', ')}`);
    if (status === job.status) return job;
    if (!force && !STATUS_TRANSITIONS[job.status].includes(status)) throw new HttpError(400, `Invalid status transition: ${job.status} → ${status}`);
    const now = new Date().toISOString();
    job.statusHistory.unshift({ id: randomUUID(), fromStatus: job.status, toStatus: status, changedById: claims.sub, changedByName: claims.name ?? claims.sub, note, createdAt: now });
    job.status = status;
    if (status === 'COMPLETED') job.completedAt = now;
    if (status === 'CANCELLED') job.cancellationReason = cancellationReason ?? note;
    job.updatedAt = now;
    return job;
  }

  patchJob(claims, id, body) {
    if (![...STAFF, 'technician'].includes(claims.role)) throw new HttpError(403, 'Forbidden resource');
    const job = this.job(claims.company_id, id);
    const errors = [];
    for (const k of Object.keys(body ?? {})) if (!PATCH_FIELDS.has(k)) errors.push(`property ${k} should not exist`);
    if (body?.priority !== undefined && !JOB_PRIORITIES.includes(body.priority)) errors.push(`priority must be one of the following values: ${JOB_PRIORITIES.join(', ')}`);
    if (errors.length) throw new HttpError(400, errors);
    for (const k of ['title', 'description', 'priority', 'notes', 'internalNotes', 'tags', 'assignedToName']) if (body[k] !== undefined) job[k] = body[k];
    if (body.assignedToId !== undefined) {
      job.assignedToId = body.assignedToId;
      job.crewUserIds = body.assignedToId ? [...new Set([body.assignedToId, ...job.crewUserIds])] : [];
    }
    for (const k of ['scheduledStart', 'scheduledEnd']) if (body[k] !== undefined) job[k] = body[k] ? new Date(body[k]).toISOString() : null;
    job.updatedAt = new Date().toISOString();
    if (body.status) this.setStatus(claims, job, body.status, { note: body.statusNote, force: body.force });
    this.save();
    return job;
  }

  customer(claims, id) {
    const c = this.state.customers.find((x) => x.id === id && x.companyId === claims.company_id);
    if (!c) throw new HttpError(404, `Customer ${id} not found`);
    return c;
  }

  upsertCustomer(claims, body) {
    const id = body.id ?? randomUUID();
    const existing = this.state.customers.find((x) => x.id === id && x.companyId === claims.company_id);
    const c = existing ?? { id, companyId: claims.company_id, addresses: [] };
    Object.assign(c, { type: body.type ?? 'COMMERCIAL', firstName: body.firstName ?? '', lastName: body.lastName ?? '', email: body.email ?? null, phone: body.phone ?? null });
    for (const a of body.addresses ?? []) {
      const addr = c.addresses.find((x) => x.id === a.id) ?? { id: a.id ?? randomUUID(), customerId: id, createdAt: new Date().toISOString() };
      Object.assign(addr, { type: a.type ?? 'Site', line1: a.line1, line2: a.line2 ?? null, city: a.city ?? null, state: a.state ?? null, postcode: a.postcode ?? null, isPrimary: !!a.isPrimary });
      if (!c.addresses.includes(addr)) c.addresses.push(addr);
    }
    if (!existing) this.state.customers.push(c);
    this.save();
    return c;
  }
}
