import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, JWTPayload, SignJWT } from 'jose';
import type { ServiceConfig, ServiceName } from '../config';
import { ASSURANCE_ROLES, AssuranceRoleName, Principal } from './principal';

export const SERVICE_TOKEN_ISSUER = 'mep-assurance-internal';
const SERVICE_TOKEN_AUDIENCE = 'mep-assurance-services';

export class AuthError extends Error {
  constructor(message: string, readonly status: 401 | 403 = 401) {
    super(message);
  }
}

interface SupabaseClaims extends JWTPayload {
  email?: string;
  role?: string;
  /** Set only by the service role / admin API, so users cannot change it themselves (unlike user_metadata). */
  app_metadata?: { company_id?: unknown; assurance_roles?: unknown };
}

interface ServiceClaims extends JWTPayload {
  company_id?: string;
}

function parseRoles(v: unknown): AssuranceRoleName[] {
  if (!Array.isArray(v)) return [];
  return v.filter((r): r is AssuranceRoleName => typeof r === 'string' && (ASSURANCE_ROLES as readonly string[]).includes(r));
}

/**
 * Verifies two kinds of bearer token:
 *  1. Supabase Auth access tokens (users). Asymmetric keys via the project's JWKS, or the legacy
 *     HS256 project secret while the project still uses it. Issuer must be `<SUPABASE_URL>/auth/v1`.
 *  2. Service tokens (HS256, SERVICE_JWT_SECRET) minted by another assurance service for
 *     background work that has no user, always bound to one tenant.
 *
 * Tenant and roles come from `app_metadata`, which only the service role can write.
 */
export class TokenVerifier {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;
  private readonly issuer: string;
  private readonly serviceKey: Uint8Array;
  private readonly supabaseKey: Uint8Array | null;

  constructor(private readonly cfg: Pick<ServiceConfig, 'supabaseUrl' | 'supabaseJwtSecret' | 'serviceJwtSecret' | 'serviceName'>) {
    this.issuer = `${cfg.supabaseUrl}/auth/v1`;
    this.jwks = createRemoteJWKSet(new URL(`${this.issuer}/.well-known/jwks.json`), { cooldownDuration: 30_000, cacheMaxAge: 600_000 });
    this.serviceKey = new TextEncoder().encode(cfg.serviceJwtSecret);
    this.supabaseKey = cfg.supabaseJwtSecret ? new TextEncoder().encode(cfg.supabaseJwtSecret) : null;
  }

  async verify(token: string): Promise<Principal> {
    let alg: string | undefined;
    try {
      alg = decodeProtectedHeader(token).alg;
    } catch {
      throw new AuthError('Malformed token');
    }
    if (alg === 'HS256') {
      const unverified = this.peekIssuer(token);
      if (unverified === SERVICE_TOKEN_ISSUER) return this.verifyService(token);
      if (!this.supabaseKey) throw new AuthError('HS256 user tokens are not accepted (SUPABASE_JWT_SECRET not configured)');
      return this.verifyUser(token, this.supabaseKey);
    }
    return this.verifyUser(token, this.jwks);
  }

  private peekIssuer(token: string): string | undefined {
    try {
      const part = token.split('.')[1] ?? '';
      return (JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as JWTPayload).iss;
    } catch {
      return undefined;
    }
  }

  private async verifyUser(token: string, key: Uint8Array | ReturnType<typeof createRemoteJWKSet>): Promise<Principal> {
    let payload: SupabaseClaims;
    try {
      const res = typeof key === 'function'
        ? await jwtVerify(token, key, { issuer: this.issuer, audience: 'authenticated' })
        : await jwtVerify(token, key, { issuer: this.issuer, audience: 'authenticated', algorithms: ['HS256'] });
      payload = res.payload as SupabaseClaims;
    } catch (e) {
      throw new AuthError(`Invalid token: ${(e as Error).message}`);
    }
    if (!payload.sub) throw new AuthError('Token has no subject');
    const companyId = payload.app_metadata?.company_id;
    if (typeof companyId !== 'string' || !companyId) {
      throw new AuthError('User is not assigned to a company (app_metadata.company_id missing)', 403);
    }
    return {
      kind: 'user',
      id: payload.sub,
      companyId,
      roles: parseRoles(payload.app_metadata?.assurance_roles),
      email: payload.email ?? null,
      token,
    };
  }

  private async verifyService(token: string): Promise<Principal> {
    let payload: ServiceClaims;
    try {
      payload = (await jwtVerify(token, this.serviceKey, { issuer: SERVICE_TOKEN_ISSUER, audience: SERVICE_TOKEN_AUDIENCE, algorithms: ['HS256'] }))
        .payload as ServiceClaims;
    } catch (e) {
      throw new AuthError(`Invalid service token: ${(e as Error).message}`);
    }
    if (!payload.sub?.startsWith('service:') || !payload.company_id) throw new AuthError('Malformed service token');
    // Services act with no human role: they cannot approve, verify or review anything.
    return { kind: 'service', id: payload.sub, companyId: payload.company_id, roles: [], email: null, token };
  }

  /** Short-lived token for a background call on behalf of one tenant. */
  async mintServiceToken(companyId: string, ttlSeconds = 300): Promise<string> {
    return mintServiceToken(this.cfg.serviceJwtSecret, this.cfg.serviceName, companyId, ttlSeconds);
  }
}

export async function mintServiceToken(secret: string, serviceName: ServiceName, companyId: string, ttlSeconds = 300): Promise<string> {
  return new SignJWT({ company_id: companyId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(SERVICE_TOKEN_ISSUER)
    .setAudience(SERVICE_TOKEN_AUDIENCE)
    .setSubject(`service:${serviceName}`)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(new TextEncoder().encode(secret));
}
