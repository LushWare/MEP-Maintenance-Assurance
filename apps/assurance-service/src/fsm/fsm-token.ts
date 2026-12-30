import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * HS256 service tokens in the FSM's own format (packages/auth-client/src/service-token.ts on the
 * FSM's origin/main): sub `svc:<actor>`, company_id, role, svc: true, issuer, two-minute lifetime.
 * The FSM's guards verify them with its JWT secret, which this service holds as FSM_SERVICE_TOKEN_SECRET.
 */
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export interface FsmTokenClaims {
  sub: string;
  company_id: string;
  role: string;
  svc?: boolean;
  iss?: string;
  iat?: number;
  exp?: number;
  [k: string]: unknown;
}

export function mintFsmToken(secret: string, o: { companyId: string; actor: string; role: string; issuer: string; ttlSeconds?: number }): string {
  if (!o.companyId) throw new Error('mintFsmToken: companyId is required');
  const now = Math.floor(Date.now() / 1000);
  const payload: FsmTokenClaims = {
    sub: `svc:${o.actor}`,
    email: `${o.actor.replace(/[^a-z0-9._-]/gi, '-')}@tscrm.internal`,
    company_id: o.companyId,
    role: o.role,
    name: o.actor,
    iss: o.issuer,
    svc: true,
    iat: now,
    exp: now + (o.ttlSeconds ?? 120),
  };
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

/** Verifies an HS256 token signed with the FSM secret. Returns the claims, or null when it is not valid now. */
export function verifyFsmToken(secret: string, token: string, issuer: string): FsmTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [head, body, sig] = parts as [string, string, string];
  try {
    const h = JSON.parse(Buffer.from(head, 'base64url').toString()) as { alg?: string };
    if (h.alg !== 'HS256') return null;
    const want = createHmac('sha256', secret).update(`${head}.${body}`).digest();
    const got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const c = JSON.parse(Buffer.from(body, 'base64url').toString()) as FsmTokenClaims;
    const now = Math.floor(Date.now() / 1000);
    if (typeof c.exp !== 'number' || c.exp < now) return null;
    if (c.iss !== issuer || typeof c.company_id !== 'string' || !c.company_id) return null;
    return c;
  } catch {
    return null;
  }
}
