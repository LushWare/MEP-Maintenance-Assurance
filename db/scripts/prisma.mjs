// Runs the Prisma CLI. Loads the repo-root .env when present (local Supabase or a hosted project);
// otherwise uses placeholder connection strings so offline commands (validate, format, generate,
// migrate diff --from-empty) work without credentials. Commands that need a real database still
// fail fast because the placeholder host does not exist.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const placeholder = 'postgresql://placeholder:placeholder@placeholder.invalid:5432/placeholder?schema=assurance';
const env = { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' };
env.ASSURANCE_DATABASE_URL ??= placeholder;
env.ASSURANCE_DIRECT_DATABASE_URL ??= placeholder;
const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
const r = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit', env });
process.exit(r.status ?? 1);
