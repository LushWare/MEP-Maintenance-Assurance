// Local development only: points the FSM adapter at the fsm-sandbox (apps/fsm-sandbox).
// Appends the FSM_* keys that are missing from .env (never overwrites, never prints a value),
// with a fresh random secret shared by the assurance service and the sandbox.
// For a real FSM, set FSM_JOB_SERVICE_URL, FSM_CRM_SERVICE_URL and FSM_SERVICE_TOKEN_SECRET by hand.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env');
if (!existsSync(envFile)) {
  console.error('fsm-setup: no .env (run pnpm env:local first)');
  process.exit(1);
}
const current = readFileSync(envFile, 'utf8');
const has = (k) => new RegExp(`^\\s*${k}=`, 'm').test(current);
const wanted = [
  ['FSM_JOB_SERVICE_URL', 'http://127.0.0.1:4090'],
  ['FSM_CRM_SERVICE_URL', 'http://127.0.0.1:4090'],
  ['FSM_SERVICE_TOKEN_SECRET', randomBytes(32).toString('base64url')],
  ['FSM_SANDBOX_PUSH_URL', 'http://127.0.0.1:4004/v1/fsm/events'],
];
const missing = wanted.filter(([k]) => !has(k));
if (!missing.length) {
  console.log('fsm-setup: .env already has the FSM keys; nothing changed');
  process.exit(0);
}
appendFileSync(envFile, `${current && !current.endsWith('\n') ? '\n' : ''}\n# ---- FSM sandbox (written by scripts/fsm-setup.mjs; local development only)\n${missing.map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
console.log(`fsm-setup: added to .env: ${missing.map(([k]) => k).join(', ')}`);
