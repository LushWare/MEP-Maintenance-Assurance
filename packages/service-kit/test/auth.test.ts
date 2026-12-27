import 'reflect-metadata';
import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SignJWT } from 'jose';
import { AuthGuard } from '../src/auth/auth.guard';
import { IS_PUBLIC, REQUIRED_ROLES, SERVICE_ONLY } from '../src/auth/decorators';
import { mintServiceToken, TokenVerifier } from '../src/auth/token-verifier';
import { loadServiceConfig } from '../src/config';

const SUPABASE_URL = 'http://127.0.0.1:54321';
const SUPABASE_SECRET = 'test-supabase-jwt-secret-with-at-least-32-chars';
const SERVICE_SECRET = 'test-service-jwt-secret-with-at-least-32-chars!!';
const cfg = { serviceName: 'asset-service' as const, supabaseUrl: SUPABASE_URL, supabaseJwtSecret: SUPABASE_SECRET, serviceJwtSecret: SERVICE_SECRET };

async function userToken(claims: Record<string, unknown>, opts: { secret?: string; iss?: string; aud?: string; exp?: string } = {}): Promise<string> {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('user-1')
    .setIssuer(opts.iss ?? `${SUPABASE_URL}/auth/v1`)
    .setAudience(opts.aud ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '5m')
    .sign(new TextEncoder().encode(opts.secret ?? SUPABASE_SECRET));
}

describe('TokenVerifier', () => {
  const v = new TokenVerifier(cfg);

  it('accepts a Supabase user token and reads tenant + roles from app_metadata', async () => {
    const p = await v.verify(await userToken({ email: 'a@x.test', app_metadata: { company_id: 'c1', assurance_roles: ['HVAC_ENGINEER', 'NOT_A_ROLE'] } }));
    expect(p).toMatchObject({ kind: 'user', id: 'user-1', companyId: 'c1', roles: ['HVAC_ENGINEER'], email: 'a@x.test' });
  });

  it('ignores user_metadata (users can edit it themselves)', async () => {
    await expect(v.verify(await userToken({ user_metadata: { company_id: 'c1' } }))).rejects.toMatchObject({ status: 403 });
  });

  it('rejects wrong signature, issuer, audience and expired tokens', async () => {
    const meta = { app_metadata: { company_id: 'c1' } };
    await expect(v.verify(await userToken(meta, { secret: 'another-secret-that-is-at-least-32-characters' }))).rejects.toMatchObject({ status: 401 });
    await expect(v.verify(await userToken(meta, { iss: 'https://evil.example/auth/v1' }))).rejects.toMatchObject({ status: 401 });
    await expect(v.verify(await userToken(meta, { aud: 'anon' }))).rejects.toMatchObject({ status: 401 });
    await expect(v.verify(await userToken(meta, { exp: '-1m' }))).rejects.toMatchObject({ status: 401 });
    await expect(v.verify('not-a-jwt')).rejects.toMatchObject({ status: 401 });
  });

  it('accepts service tokens bound to one tenant, with no human roles', async () => {
    const p = await v.verify(await mintServiceToken(SERVICE_SECRET, 'monitoring-service', 'c9'));
    expect(p).toMatchObject({ kind: 'service', id: 'service:monitoring-service', companyId: 'c9', roles: [] });
  });

  it('rejects a service token signed with the Supabase secret', async () => {
    await expect(v.verify(await mintServiceToken(SUPABASE_SECRET, 'monitoring-service', 'c9'))).rejects.toMatchObject({ status: 401 });
  });

  it('rejects HS256 user tokens when no Supabase legacy secret is configured', async () => {
    const strict = new TokenVerifier({ ...cfg, supabaseJwtSecret: null });
    await expect(strict.verify(await userToken({ app_metadata: { company_id: 'c1' } }))).rejects.toMatchObject({ status: 401 });
  });
});

describe('AuthGuard', () => {
  const verifier = new TokenVerifier(cfg);
  const ctx = (headers: Record<string, string>, meta: Record<string, unknown> = {}): { ctx: ExecutionContext; req: { headers: Record<string, string>; principal?: unknown } } => {
    const req = { headers };
    const handler = () => undefined;
    for (const [k, val] of Object.entries(meta)) Reflect.defineMetadata(k, val, handler);
    return {
      req,
      ctx: { getHandler: () => handler, getClass: () => class {}, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext,
    };
  };
  const guard = new AuthGuard(new Reflector(), verifier);

  it('lets public routes through without a token', async () => {
    await expect(guard.canActivate(ctx({}, { [IS_PUBLIC]: true }).ctx)).resolves.toBe(true);
  });

  it('requires a bearer token', async () => {
    await expect(guard.canActivate(ctx({}).ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('enforces roles, and service tokens never satisfy a role', async () => {
    const eng = await userToken({ app_metadata: { company_id: 'c1', assurance_roles: ['HVAC_ENGINEER'] } });
    const tech = await userToken({ app_metadata: { company_id: 'c1', assurance_roles: ['TECHNICIAN'] } });
    const svc = await mintServiceToken(SERVICE_SECRET, 'assurance-service', 'c1');
    const meta = { [REQUIRED_ROLES]: ['HVAC_ENGINEER'] };
    const ok = ctx({ authorization: `Bearer ${eng}` }, meta);
    await expect(guard.canActivate(ok.ctx)).resolves.toBe(true);
    expect(ok.req.principal).toMatchObject({ companyId: 'c1' });
    await expect(guard.canActivate(ctx({ authorization: `Bearer ${tech}` }, meta).ctx)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(ctx({ authorization: `Bearer ${svc}` }, meta).ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps internal endpoints for service tokens only', async () => {
    const eng = await userToken({ app_metadata: { company_id: 'c1', assurance_roles: ['SYSTEM_ADMIN'] } });
    const svc = await mintServiceToken(SERVICE_SECRET, 'monitoring-service', 'c1');
    await expect(guard.canActivate(ctx({ authorization: `Bearer ${eng}` }, { [SERVICE_ONLY]: true }).ctx)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(ctx({ authorization: `Bearer ${svc}` }, { [SERVICE_ONLY]: true }).ctx)).resolves.toBe(true);
  });
});

describe('loadServiceConfig', () => {
  const base = { SUPABASE_URL, SERVICE_JWT_SECRET: SERVICE_SECRET, ASSURANCE_DATABASE_URL: 'postgresql://x/y', CONTENT_DIR: __dirname };

  it('reports every missing setting at once', () => {
    expect(() => loadServiceConfig('asset-service', {})).toThrow(/SUPABASE_URL is required[\s\S]*SERVICE_JWT_SECRET is required[\s\S]*ASSURANCE_DATABASE_URL is required/);
  });

  it('refuses draft simulation in production', () => {
    expect(() => loadServiceConfig('asset-service', { ...base, NODE_ENV: 'production', ALLOW_DRAFT_SIMULATION: 'true' })).toThrow(/ALLOW_DRAFT_SIMULATION/);
    expect(loadServiceConfig('asset-service', { ...base, NODE_ENV: 'production' }).allowDraftSimulation).toBe(false);
  });

  it('rejects a short service secret', () => {
    expect(() => loadServiceConfig('asset-service', { ...base, SERVICE_JWT_SECRET: 'short' })).toThrow(/at least 32/);
  });
});
