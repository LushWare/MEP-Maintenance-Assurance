import { Injectable, Logger } from '@nestjs/common';
import type { FsmJobPriority } from '@tscrm/assurance-contracts';
import { mintFsmToken } from './fsm-token';

/**
 * Connection to the HVACtor FSM (doc 10 §5): job-service and crm-service over HTTP, with a
 * service token in the FSM's own format. Deployment configuration only; a tenant's settings say
 * which FSM company it is (fsm_integration_settings), never where the FSM is or its secret.
 */
export interface FsmConnectionConfig {
  jobServiceUrl: string | null;
  crmServiceUrl: string | null;
  secret: string | null;
  issuer: string;
  role: string;
  actor: string;
  timeoutMs: number;
}

export function loadFsmConnection(env: NodeJS.ProcessEnv = process.env): FsmConnectionConfig {
  const url = (k: string) => env[k]?.trim().replace(/\/+$/, '') || null;
  const jobServiceUrl = url('FSM_JOB_SERVICE_URL');
  return {
    jobServiceUrl,
    crmServiceUrl: url('FSM_CRM_SERVICE_URL') ?? jobServiceUrl,
    secret: env.FSM_SERVICE_TOKEN_SECRET?.trim() || null,
    issuer: env.FSM_TOKEN_ISSUER?.trim() || 'tscrm-local',
    // dispatcher: the least FSM role that may create and update jobs (job-service @Roles on origin/main).
    role: env.FSM_TOKEN_ROLE?.trim() || 'dispatcher',
    actor: 'hvactor-assurance',
    timeoutMs: Number(env.FSM_TIMEOUT_MS ?? 10000),
  };
}

/** retryable: the FSM may accept the same call later (unreachable, 5xx, 429). Otherwise a person must act. */
export class FsmError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status: number | null = null) {
    super(message);
  }
}

/** The fields of an FSM job this service reads (job-service Job, origin/main). */
export interface FsmJob {
  id: string;
  jobNumber: string | null;
  status: string;
  priority: string | null;
  equipmentId: string | null;
  customerId: string | null;
  title: string;
  tags: string[];
  assignedToId: string | null;
  assignedToName: string | null;
  crewUserIds: string[];
  scheduledStart: string | null;
  scheduledEnd: string | null;
  completedAt: string | null;
  updatedAt: string | null;
  /** When the FSM moved the job to its current status (job_status_history), when the FSM returns it. */
  statusChangedAt: string | null;
}

/** job-service CreateJobDto fields this service sends (forbidNonWhitelisted: nothing else may be sent). */
export interface FsmCreateJob {
  customerId: string;
  customerName: string;
  serviceAddress: string;
  serviceCity?: string;
  serviceState?: string;
  serviceZip?: string;
  jobTypeId?: string;
  title: string;
  description: string;
  priority: FsmJobPriority;
  equipmentId: string;
  tags: string[];
  internalNotes?: string;
}

export interface FsmLocation {
  customerName: string;
  serviceAddress: string;
  serviceCity?: string;
  serviceState?: string;
  serviceZip?: string;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : v instanceof Date ? v.toISOString() : null);

export function toFsmJob(raw: Record<string, unknown>): FsmJob {
  const history = Array.isArray(raw.statusHistory) ? (raw.statusHistory as Record<string, unknown>[]) : [];
  const current = history
    .filter((h) => h.toStatus === raw.status)
    .map((h) => str(h.createdAt))
    .filter((x): x is string => !!x)
    .sort()
    .pop() ?? null;
  return {
    id: String(raw.id),
    jobNumber: str(raw.jobNumber),
    status: String(raw.status),
    priority: str(raw.priority),
    equipmentId: str(raw.equipmentId),
    customerId: str(raw.customerId),
    title: String(raw.title ?? ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    assignedToId: str(raw.assignedToId),
    assignedToName: str(raw.assignedToName),
    crewUserIds: Array.isArray(raw.crewUserIds) ? raw.crewUserIds.map(String) : [],
    scheduledStart: str(raw.scheduledStart),
    scheduledEnd: str(raw.scheduledEnd),
    completedAt: str(raw.completedAt),
    updatedAt: str(raw.updatedAt),
    statusChangedAt: current,
  };
}

@Injectable()
export class FsmAdapter {
  private readonly log = new Logger('FsmAdapter');
  readonly cfg = loadFsmConnection();

  configured(): { ok: boolean; missing: string[] } {
    const missing = [
      ...(this.cfg.jobServiceUrl ? [] : ['FSM_JOB_SERVICE_URL']),
      ...(this.cfg.secret ? [] : ['FSM_SERVICE_TOKEN_SECRET']),
    ];
    return { ok: missing.length === 0, missing };
  }

  private async call<T>(base: 'job' | 'crm', fsmCompanyId: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: T | null }> {
    const root = base === 'job' ? this.cfg.jobServiceUrl : this.cfg.crmServiceUrl;
    if (!root || !this.cfg.secret) throw new FsmError(`The FSM connection is not configured (${this.configured().missing.join(', ')})`, false);
    const token = mintFsmToken(this.cfg.secret, { companyId: fsmCompanyId, actor: this.cfg.actor, role: this.cfg.role, issuer: this.cfg.issuer });
    let res: Response;
    try {
      res = await fetch(`${root}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (e) {
      throw new FsmError(`The FSM is unreachable: ${(e as Error).message}`, true);
    }
    const text = await res.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    if (res.status === 404) return { status: 404, body: null };
    if (!res.ok) {
      const message = (parsed as { message?: unknown } | null)?.message ?? res.statusText;
      const detail = Array.isArray(message) ? message.join('; ') : String(message);
      const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
      if (!retryable) this.log.warn(`FSM ${method} ${path} refused ${res.status}: ${detail}`);
      throw new FsmError(`FSM ${method} ${path} answered ${res.status}: ${detail}`.slice(0, 1000), retryable, res.status);
    }
    return { status: res.status, body: parsed as T };
  }

  /** A job for the equipment carrying the tag, if the FSM has one (a retry after a lost answer). */
  async findJobByTag(fsmCompanyId: string, equipmentId: string, tag: string): Promise<FsmJob | null> {
    const r = await this.call<{ data?: Record<string, unknown>[] }>('job', fsmCompanyId, 'GET', `/jobs?equipmentId=${encodeURIComponent(equipmentId)}&limit=250`);
    const hit = (r.body?.data ?? []).find((j) => Array.isArray(j.tags) && (j.tags as unknown[]).includes(tag));
    return hit ? toFsmJob(hit) : null;
  }

  async getJob(fsmCompanyId: string, jobId: string): Promise<FsmJob | null> {
    const r = await this.call<Record<string, unknown>>('job', fsmCompanyId, 'GET', `/jobs/${encodeURIComponent(jobId)}`);
    return r.body ? toFsmJob(r.body) : null;
  }

  async createJob(fsmCompanyId: string, dto: FsmCreateJob): Promise<FsmJob> {
    const r = await this.call<Record<string, unknown>>('job', fsmCompanyId, 'POST', '/jobs', dto);
    if (!r.body) throw new FsmError('The FSM did not return the created job', true);
    return toFsmJob(r.body);
  }

  async updatePriority(fsmCompanyId: string, jobId: string, priority: FsmJobPriority): Promise<void> {
    const r = await this.call('job', fsmCompanyId, 'PATCH', `/jobs/${encodeURIComponent(jobId)}`, { priority });
    if (r.status === 404) throw new FsmError(`FSM job ${jobId} not found`, false, 404);
  }

  /** Customer name and service address from crm-service (customers/:id and its addresses). */
  async location(fsmCompanyId: string, customerId: string, addressId: string | null): Promise<FsmLocation> {
    const c = await this.call<Record<string, unknown>>('crm', fsmCompanyId, 'GET', `/customers/${encodeURIComponent(customerId)}`);
    if (!c.body) throw new FsmError(`FSM customer ${customerId} not found`, false, 404);
    const name = [c.body.firstName, c.body.lastName].filter((x) => typeof x === 'string' && x).join(' ') || String(c.body.companyName ?? c.body.name ?? '');
    if (!name) throw new FsmError(`FSM customer ${customerId} has no name`, false);
    const a = await this.call<Record<string, unknown>[]>('crm', fsmCompanyId, 'GET', `/customers/${encodeURIComponent(customerId)}/addresses`);
    const list = Array.isArray(a.body) ? a.body : [];
    const addr = (addressId ? list.find((x) => x.id === addressId) : undefined) ?? list.find((x) => x.isPrimary) ?? list[0];
    if (addressId && (!addr || addr.id !== addressId)) throw new FsmError(`FSM address ${addressId} is not one of customer ${customerId}`, false);
    const line = addr ? [addr.line1, addr.line2].filter((x) => typeof x === 'string' && x).join(', ') : typeof c.body.address === 'string' ? c.body.address : '';
    if (!line) throw new FsmError(`FSM customer ${customerId} has no service address`, false);
    const opt = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    return {
      customerName: name,
      serviceAddress: line.slice(0, 300),
      serviceCity: opt(addr?.city ?? c.body.city),
      serviceState: opt(addr?.state ?? c.body.state),
      serviceZip: opt(addr?.postcode ?? c.body.zipCode),
    };
  }
}
