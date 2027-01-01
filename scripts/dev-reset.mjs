// Deletes ALL assurance data of one or more LOCAL tenants: organisations, facilities, equipment,
// telemetry, conditions, work, records, tenant rules, procedures, knowledge, policies and the audit
// trail. Platform content (company_id NULL) and Supabase Auth users are kept. For clearing test and
// scenario output before reseeding (pnpm seed:orgs, seed:criteria, seed:approvals).
//
//   pnpm dev:reset --yes                         the main local tenant (DEV_COMPANY_ID)
//   pnpm dev:reset --yes dev-company-scenarios   another local tenant
//
// The append-only and immutability triggers protect real records; a reset has to pass them, so
// it runs with session_replication_role = replica (local superuser only, inside one transaction).
// That also turns off foreign keys, so the script deletes children without a company_id through
// their parents first and checks afterwards that no row is left without its parent.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const url = process.env.ASSURANCE_DIRECT_DATABASE_URL ?? process.env.ASSURANCE_DATABASE_URL;
if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  console.error(`Refusing to reset: the assurance database is not local (${url ? new URL(url).hostname : 'unset'}).`);
  process.exit(1);
}
const args = process.argv.slice(2);
const tenants = args.filter((a) => !a.startsWith('--'));
if (!tenants.length) tenants.push(process.env.DEV_COMPANY_ID ?? 'dev-company-0001');
if (!args.includes('--yes')) {
  console.error(`This deletes every assurance row of ${tenants.join(', ')} in the local database. Run again with --yes.`);
  process.exit(1);
}

const { PrismaClient } = createRequire(import.meta.url)(path.join(root, 'db', 'generated', 'client'));
const prisma = new PrismaClient({ datasources: { db: { url } } });
const q = (sql, ...p) => prisma.$queryRawUnsafe(sql, ...p);

const tables = (await q(`SELECT c.relname AS t, EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped) AS tenant
  FROM pg_class c WHERE c.relnamespace = 'assurance'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relname <> '_prisma_migrations'`));
const owned = new Set(tables.filter((r) => r.tenant).map((r) => r.t));
const fks = await q(`SELECT cl.relname AS child, a.attname AS col, pl.relname AS parent
  FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_class pl ON pl.oid = k.confrelid
  JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
  WHERE k.contype = 'f' AND k.connamespace = 'assurance'::regnamespace AND array_length(k.conkey, 1) = 1`);

const removed = [];
await prisma.$transaction(async (tx) => {
  await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
  // Children without a company_id (rule versions, procedure versions, schedule rules…), through their tenant parent.
  for (const { child, col, parent } of fks.filter((f) => !owned.has(f.child) && owned.has(f.parent))) {
    const n = await tx.$executeRawUnsafe(`DELETE FROM "${child}" WHERE "${col}" IN (SELECT id FROM "${parent}" WHERE company_id = ANY($1::text[]))`, tenants);
    if (n) removed.push([`${child} (via ${parent})`, n]);
  }
  for (const t of [...owned].sort()) {
    const n = await tx.$executeRawUnsafe(`DELETE FROM "${t}" WHERE company_id = ANY($1::text[])`, tenants);
    if (n) removed.push([t, n]);
  }
  // Nothing may be left pointing at a deleted row (foreign keys were off).
  const orphans = [];
  for (const { child, col, parent } of fks) {
    const [{ n }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${child}" c WHERE c."${col}" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "${parent}" p WHERE p.id = c."${col}")`);
    if (n) orphans.push(`${child}.${col} → ${parent}: ${n}`);
  }
  if (orphans.length) throw new Error(`reset would leave rows without their parent, nothing was deleted:\n  ${orphans.join('\n  ')}`);
}, { timeout: 300_000, maxWait: 30_000 });

await prisma.$disconnect();
for (const [t, n] of removed.sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(7)}  ${t}`);
console.log(`\nDeleted ${removed.reduce((s, [, n]) => s + n, 0)} rows of ${tenants.join(', ')}. Auth users and platform content were kept.`);
