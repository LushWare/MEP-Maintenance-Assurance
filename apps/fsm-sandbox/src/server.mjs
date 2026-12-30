// HTTP front of the FSM sandbox. Real FSM paths (no global prefix, as job-service and
// crm-service on origin/main) plus /__sandbox/* controls for tests: faults, crew, status, reset.
//
//   FSM_SANDBOX_PORT            default 4090
//   FSM_SERVICE_TOKEN_SECRET    the HS256 secret (the FSM's JWT_SECRET); required
//   FSM_TOKEN_ISSUER            default tscrm-local
//   FSM_SANDBOX_PUSH_URL        optional: POST {jobId} here (with an FSM token) after each change,
//                               as job-service would once it emits status events
//   FSM_SANDBOX_DATA            state file, default apps/fsm-sandbox/.data/state.json
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, mintToken, Sandbox, verifyToken } from './sandbox.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const env = process.env;

if (env.NODE_ENV === 'production') {
  console.error('fsm-sandbox: refusing to run with NODE_ENV=production (it is a local test double of the FSM)');
  process.exit(2);
}
const secret = env.FSM_SERVICE_TOKEN_SECRET?.trim();
if (!secret) {
  console.log('fsm-sandbox: FSM_SERVICE_TOKEN_SECRET is not set; not starting (see .env.example, FSM integration).');
  // Exit quietly so `pnpm dev` keeps running the other apps.
  process.exit(0);
}
const issuer = env.FSM_TOKEN_ISSUER?.trim() || 'tscrm-local';
const port = Number(env.FSM_SANDBOX_PORT ?? 4090);
const sandbox = new Sandbox({ dataFile: env.FSM_SANDBOX_DATA ?? join(here, '..', '.data', 'state.json') });

async function push(companyId, jobId) {
  const url = env.FSM_SANDBOX_PUSH_URL?.trim();
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${mintToken(secret, { companyId, role: 'super_admin', actor: 'job-service', issuer })}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'job.status_changed', jobId }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    console.warn(`fsm-sandbox: push to ${url} failed: ${e.message}`);
  }
}

const readBody = (req) => new Promise((ok, fail) => {
  let s = '';
  req.on('data', (c) => { s += c; if (s.length > 1_000_000) fail(new HttpError(413, 'Payload too large')); });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { fail(new HttpError(400, 'Invalid JSON')); } });
});

async function handle(req, res) {
  const url = new URL(req.url, 'http://sandbox');
  const parts = url.pathname.split('/').filter(Boolean);
  const route = `${req.method} /${parts.map((p, i) => (i > 0 && /^[0-9a-f-]{8,}$/i.test(p) ? ':id' : p)).join('/')}`;
  if (route === 'GET /health') return { status: 'ok', jobs: sandbox.state.jobs.length };
  const claims = verifyToken(secret, req.headers.authorization, issuer);
  const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readBody(req) : undefined;

  // ---- sandbox controls (tests and rehearsal)
  if (parts[0] === '__sandbox') {
    if (route === 'POST /__sandbox/faults') {
      sandbox.faults.push({ route: body.route ?? null, status: body.status ?? 503, remaining: body.count ?? 1, dropResponse: !!body.dropResponse });
      return { faults: sandbox.faults };
    }
    if (route === 'DELETE /__sandbox/faults') { sandbox.faults = []; return { faults: [] }; }
    if (route === 'POST /__sandbox/customers') return sandbox.upsertCustomer(claims, body);
    if (parts[1] === 'jobs' && parts[3] === 'status' && req.method === 'POST') {
      const job = sandbox.job(claims.company_id, parts[2]);
      sandbox.setStatus(claims, job, body.status, { note: body.note ?? null, cancellationReason: body.cancellationReason ?? null, force: !!body.force });
      sandbox.save();
      await push(claims.company_id, job.id);
      return job;
    }
    if (parts[1] === 'jobs' && parts[3] === 'crew' && req.method === 'POST') {
      const job = sandbox.job(claims.company_id, parts[2]);
      job.crewUserIds = body.crewUserIds ?? [];
      job.assignedToId = body.assignedToId ?? job.crewUserIds[0] ?? null;
      job.assignedToName = body.assignedToName ?? null;
      if (body.scheduledStart !== undefined) job.scheduledStart = body.scheduledStart;
      if (body.scheduledEnd !== undefined) job.scheduledEnd = body.scheduledEnd;
      job.updatedAt = new Date().toISOString();
      sandbox.save();
      await push(claims.company_id, job.id);
      return job;
    }
    if (parts[1] === 'jobs' && parts.length === 3 && req.method === 'DELETE') {
      sandbox.job(claims.company_id, parts[2]);
      sandbox.state.jobs = sandbox.state.jobs.filter((j) => j.id !== parts[2]);
      sandbox.save();
      return { deleted: parts[2] };
    }
    throw new HttpError(404, 'Not found');
  }

  const fault = sandbox.takeFault(route);
  if (fault && !fault.dropResponse) throw new HttpError(fault.status, `Injected fault on ${route}`);

  let out;
  if (route === 'POST /jobs') out = sandbox.createJob(claims, body);
  else if (route === 'GET /jobs') out = sandbox.listJobs(claims, url.searchParams);
  else if (parts[0] === 'jobs' && parts.length === 2 && req.method === 'GET') out = sandbox.job(claims.company_id, parts[1]);
  else if (parts[0] === 'jobs' && parts.length === 2 && req.method === 'PATCH') { out = sandbox.patchJob(claims, parts[1], body); await push(claims.company_id, parts[1]); }
  else if (parts[0] === 'jobs' && parts[2] === 'status' && req.method === 'PATCH') {
    const job = sandbox.job(claims.company_id, parts[1]);
    out = sandbox.setStatus(claims, job, body.status, { note: body.note, cancellationReason: body.cancellationReason, force: body.force });
    sandbox.save();
    await push(claims.company_id, job.id);
  } else if (parts[0] === 'customers' && parts.length === 2 && req.method === 'GET') {
    const { addresses, ...c } = sandbox.customer(claims, parts[1]);
    out = c;
  } else if (parts[0] === 'customers' && parts[2] === 'addresses' && parts.length === 3 && req.method === 'GET') {
    if (!STAFF_READ.includes(claims.role)) throw new HttpError(403, 'Forbidden resource');
    out = sandbox.customer(claims, parts[1]).addresses;
  } else throw new HttpError(404, `Cannot ${req.method} ${url.pathname}`);

  // A lost answer: the FSM did the work but the caller never hears it (tests tag-based idempotency).
  if (fault?.dropResponse) throw new HttpError(fault.status, `Injected lost response on ${route}`);
  return out;
}
const STAFF_READ = ['super_admin', 'company_admin', 'office_manager', 'dispatcher'];

createServer(async (req, res) => {
  try {
    const out = await handle(req, res);
    res.writeHead(req.method === 'POST' && !req.url.startsWith('/__sandbox') ? 201 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(e instanceof HttpError ? e.body : { statusCode: 500, message: 'Internal server error' }));
  }
}).listen(port, '127.0.0.1', () => console.log(`fsm-sandbox: HVACtor FSM test double on http://127.0.0.1:${port} (jobs, customers; /__sandbox controls)`));
