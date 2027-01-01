// Connectivity check for the database hosts in ASSURANCE_DATABASE_URL and ASSURANCE_DIRECT_DATABASE_URL:
// resolves each host and opens a TCP socket to each address. Prints no credentials. Always exits 0,
// so it only adds diagnostics in front of a migration and never blocks it by itself.
import { lookup } from 'node:dns/promises';
import { connect } from 'node:net';

const targets = new Map();
for (const key of ['ASSURANCE_DATABASE_URL', 'ASSURANCE_DIRECT_DATABASE_URL']) {
  const raw = process.env[key];
  if (!raw) { console.log(`[netcheck] ${key}: not set`); continue; }
  try {
    const u = new URL(raw);
    const port = Number(u.port || 5432);
    console.log(`[netcheck] ${key}: host=${u.hostname} port=${port} user=${decodeURIComponent(u.username)} params=${[...u.searchParams.keys()].join(',') || '-'}`);
    targets.set(`${u.hostname}:${port}`, { host: u.hostname, port });
  } catch (e) {
    console.log(`[netcheck] ${key}: not a valid URL (${e.message})`);
  }
}

const probe = (address, port) => new Promise((resolve) => {
  const t0 = Date.now();
  const s = connect({ host: address, port, timeout: 8000 });
  const done = (r) => { s.destroy(); resolve(`${r} in ${Date.now() - t0} ms`); };
  s.once('connect', () => done('connected'));
  s.once('timeout', () => done('TIMEOUT'));
  s.once('error', (e) => done(`error ${e.code || e.message}`));
});

for (const { host, port } of targets.values()) {
  let addrs;
  try {
    addrs = await lookup(host, { all: true });
  } catch (e) {
    console.log(`[netcheck] ${host}: DNS failed (${e.code || e.message})`);
    continue;
  }
  for (const a of addrs) console.log(`[netcheck] ${host}:${port} -> ${a.address} (IPv${a.family}): ${await probe(a.address, port)}`);
}
