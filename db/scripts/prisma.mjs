// Runs the Prisma CLI with placeholder connection strings when none are set, so offline
// commands (validate, format, migrate diff --from-empty) work without credentials.
// Commands that need a real database still fail fast because the placeholder host does not exist.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const placeholder = 'postgresql://placeholder:placeholder@placeholder.invalid:5432/placeholder?schema=assurance';
const env = { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' };
env.ASSURANCE_DATABASE_URL ??= placeholder;
env.ASSURANCE_DIRECT_DATABASE_URL ??= placeholder;
const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
const r = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit', env });
process.exit(r.status ?? 1);
