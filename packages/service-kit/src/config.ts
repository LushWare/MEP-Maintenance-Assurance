import { existsSync } from 'node:fs';
import * as path from 'node:path';

/** The four domain services plus the edge gateway. Names are used in logs, event `source`, service tokens and queue names. */
export const SERVICE_NAMES = ['api-gateway', 'asset-service', 'telemetry-service', 'monitoring-service', 'assurance-service'] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];
export type DomainServiceName = Exclude<ServiceName, 'api-gateway'>;

/** Default local ports. Override with PORT (Cloud Run sets it). */
export const DEFAULT_PORTS: Record<ServiceName, number> = {
  'api-gateway': 4000,
  'asset-service': 4001,
  'telemetry-service': 4002,
  'monitoring-service': 4003,
  'assurance-service': 4004,
};

export interface ServiceConfig {
  serviceName: ServiceName;
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  /** Supabase project URL, e.g. http://127.0.0.1:54321 locally. JWTs are verified against its JWKS / issuer. */
  supabaseUrl: string;
  /** Legacy HS256 JWT secret of the Supabase project. Only needed while the project still signs with it. */
  supabaseJwtSecret: string | null;
  /** HS256 secret for service-to-service tokens. Shared by the services, never by the browser. */
  serviceJwtSecret: string;
  databaseUrl: string | null;
  redisUrl: string | null;
  /** Folder with the versioned engineering content (templates, rules, procedures, requirements). */
  contentDir: string;
  /** DRAFT content may be evaluated, flagged as simulation. Off in production. */
  allowDraftSimulation: boolean;
  serviceUrls: Record<DomainServiceName, string>;
  corsOrigins: string[];
}

/** Finds the nearest ancestor directory containing `marker`, starting at `from`. */
export function findUp(marker: string, from = process.cwd()): string | null {
  let dir = path.resolve(from);
  for (;;) {
    if (existsSync(path.join(dir, marker))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Loads the repo-root .env (if any) into process.env without overriding variables that are
 * already set, so Cloud Run / docker env always wins. Uses Node's built-in loader (no dotenv).
 */
export function loadDotEnv(from = process.cwd()): string | null {
  const root = findUp('pnpm-workspace.yaml', from);
  const file = root ? path.join(root, '.env') : null;
  if (file && existsSync(file)) {
    process.loadEnvFile(file);
    return file;
  }
  return null;
}

class ConfigError extends Error {}

function required(env: NodeJS.ProcessEnv, key: string, problems: string[]): string {
  const v = env[key]?.trim();
  if (!v) problems.push(`${key} is required`);
  return v ?? '';
}

export function loadServiceConfig(serviceName: ServiceName, env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  const problems: string[] = [];
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const supabaseUrl = required(env, 'SUPABASE_URL', problems).replace(/\/+$/, '');
  const serviceJwtSecret = required(env, 'SERVICE_JWT_SECRET', problems);
  if (serviceJwtSecret && serviceJwtSecret.length < 32) problems.push('SERVICE_JWT_SECRET must be at least 32 characters');

  const databaseUrl = env.ASSURANCE_DATABASE_URL?.trim() || null;
  if (serviceName !== 'api-gateway' && !databaseUrl) problems.push('ASSURANCE_DATABASE_URL is required');

  const root = findUp('pnpm-workspace.yaml') ?? process.cwd();
  const contentDir = path.resolve(env.CONTENT_DIR?.trim() || path.join(root, 'content'));
  if (serviceName !== 'api-gateway' && !existsSync(contentDir)) problems.push(`CONTENT_DIR ${contentDir} does not exist`);

  const allowDraftSimulation = (env.ALLOW_DRAFT_SIMULATION ?? (isProduction ? 'false' : 'true')) === 'true';
  if (isProduction && allowDraftSimulation) problems.push('ALLOW_DRAFT_SIMULATION must be false in production');

  const url = (key: string, name: DomainServiceName): string =>
    (env[key]?.trim() || `http://127.0.0.1:${DEFAULT_PORTS[name]}`).replace(/\/+$/, '');

  if (problems.length) throw new ConfigError(`${serviceName} configuration invalid:\n - ${problems.join('\n - ')}`);

  return {
    serviceName,
    port: Number(env.PORT ?? DEFAULT_PORTS[serviceName]),
    nodeEnv,
    isProduction,
    supabaseUrl,
    supabaseJwtSecret: env.SUPABASE_JWT_SECRET?.trim() || null,
    serviceJwtSecret,
    databaseUrl,
    redisUrl: env.REDIS_URL?.trim() || null,
    contentDir,
    allowDraftSimulation,
    serviceUrls: {
      'asset-service': url('ASSET_SERVICE_URL', 'asset-service'),
      'telemetry-service': url('TELEMETRY_SERVICE_URL', 'telemetry-service'),
      'monitoring-service': url('MONITORING_SERVICE_URL', 'monitoring-service'),
      'assurance-service': url('ASSURANCE_SERVICE_URL', 'assurance-service'),
    },
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

export const SERVICE_CONFIG = Symbol('SERVICE_CONFIG');
