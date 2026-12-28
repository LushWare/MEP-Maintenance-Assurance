import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';

export function repoRoot(from = __dirname): string {
  let dir = path.resolve(from);
  for (;;) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('repository root (pnpm-workspace.yaml) not found');
    dir = parent;
  }
}

/** Loads the repo-root .env without overriding variables already set. */
export function loadEnv(): NodeJS.ProcessEnv {
  const file = path.join(repoRoot(), '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  return process.env;
}

export function readCa(file: string | undefined): Buffer | undefined {
  if (!file) return undefined;
  return readFileSync(path.resolve(repoRoot(), file));
}

/** docker on PATH, DOCKER_BIN, or Docker Desktop's usual Windows location. */
export function findDocker(): string | null {
  const ok = (cmd: string) => spawnSync(cmd, ['version', '--format', '{{.Client.Version}}'], { encoding: 'utf8' }).status === 0;
  const candidates = [
    process.env.DOCKER_BIN,
    'docker',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'DockerDesktop', 'resources', 'bin', 'docker.exe'),
    'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
  ].filter((c): c is string => !!c);
  return candidates.find((c) => (c === 'docker' || existsSync(c)) && ok(c)) ?? null;
}

export function docker(bin: string, args: string[]): { ok: boolean; out: string } {
  const env = { ...process.env, PATH: `${path.dirname(bin)}${path.delimiter}${process.env.PATH ?? ''}` };
  const r = spawnSync(bin, args, { encoding: 'utf8', cwd: repoRoot(), env });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** Minimal client for the platform API, signed in as a Supabase user (local development). */
export class ApiClient {
  private token = '';

  constructor(private readonly env: NodeJS.ProcessEnv) {}

  async signIn(email: string, password: string): Promise<void> {
    const url = `${this.env.SUPABASE_URL}/auth/v1/token?grant_type=password`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { apikey: this.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '', 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = (await res.json()) as { access_token?: string; error_description?: string; msg?: string };
    if (!res.ok || !body.access_token) throw new Error(`sign-in as ${email} failed: ${body.error_description ?? body.msg ?? res.status}`);
    this.token = body.access_token;
  }

  async call<T>(method: string, apiPath: string, body?: unknown): Promise<T> {
    const base = this.env.API_GATEWAY_URL ?? 'http://127.0.0.1:4000';
    const res = await fetch(`${base}${apiPath}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as unknown) : null;
    if (!res.ok) throw new Error(`${method} ${apiPath} -> ${res.status}: ${text.slice(0, 400)}`);
    return parsed as T;
  }
}
