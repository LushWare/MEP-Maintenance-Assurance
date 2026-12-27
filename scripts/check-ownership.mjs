// Data-ownership check (ADR-019). The domain services share the `assurance` schema, so this
// check is what keeps them separate services:
//  1. every Prisma model is owned by exactly one service (or is a shared infrastructure table);
//  2. a service's code calls Prisma delegates only for models it owns;
//  3. a service's raw SQL touches only tables it owns.
// Run: node scripts/check-ownership.mjs   (part of `pnpm verify`)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TABLE_OWNERSHIP, SHARED_INFRA_MODELS } = require('../packages/service-kit/dist/ownership.js');

const schema = readFileSync('db/prisma/schema.prisma', 'utf8');
const models = new Map(); // delegate name -> table name
for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
  const name = m[1];
  const table = m[2].match(/@@map\("(\w+)"\)/)?.[1] ?? name;
  models.set(name[0].toLowerCase() + name.slice(1), table);
}
const SQL_TABLES = { 'telemetry-service': ['telemetry', 'telemetry_rollups'] };

const problems = [];
const owner = new Map();
for (const [svc, list] of Object.entries(TABLE_OWNERSHIP)) {
  for (const d of list) {
    if (!models.has(d)) problems.push(`ownership lists unknown model ${d} (${svc})`);
    if (owner.has(d)) problems.push(`model ${d} owned by both ${owner.get(d)} and ${svc}`);
    owner.set(d, svc);
  }
}
for (const d of SHARED_INFRA_MODELS) if (owner.has(d)) problems.push(`shared model ${d} also owned by ${owner.get(d)}`);
for (const d of models.keys()) if (!owner.has(d) && !SHARED_INFRA_MODELS.includes(d)) problems.push(`model ${d} has no owner`);

const files = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
});
const tableOwner = new Map([...models].map(([d, t]) => [t, owner.get(d) ?? 'shared']));
for (const [svc, extra] of Object.entries(SQL_TABLES)) for (const t of extra) tableOwner.set(t, svc);

let calls = 0;
for (const svc of Object.keys(TABLE_OWNERSHIP)) {
  const allowed = new Set([...TABLE_OWNERSHIP[svc], ...SHARED_INFRA_MODELS]);
  for (const f of files(join('apps', svc, 'src'))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\b(?:prisma|tx)\.(\w+)\.(?:find\w*|create\w*|update\w*|upsert|delete\w*|count|aggregate|groupBy)\(/g)) {
      calls++;
      if (!models.has(m[1])) problems.push(`${f}: unknown model ${m[1]}`);
      else if (!allowed.has(m[1])) problems.push(`${f}: ${svc} uses ${m[1]} (owned by ${owner.get(m[1])})`);
    }
    for (const q of src.matchAll(/\$(?:queryRaw|executeRaw)`([\s\S]*?)`/g)) {
      for (const t of q[1].matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+"?(\w+)"?/gi)) {
        const o = tableOwner.get(t[1]);
        if (o && o !== svc && o !== 'shared') problems.push(`${f}: raw SQL on ${t[1]} (owned by ${o})`);
      }
    }
  }
}

if (problems.length) {
  console.error(`ownership check FAILED (${problems.length}):\n - ${problems.join('\n - ')}`);
  process.exit(1);
}
console.log(`ownership check OK: ${models.size} models owned, ${calls} Prisma calls across ${Object.keys(TABLE_OWNERSHIP).length} services respect ownership`);
