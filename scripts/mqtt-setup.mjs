// Sets up the local MQTT broker (doc 20). Safe to run again: it only creates what is missing.
//
//  1. TLS: a local CA and a server certificate for localhost / 127.0.0.1 / mqtt  (.data/mqtt/certs)
//  2. .env: MQTT_* settings and random passwords, appended if missing, never overwritten
//  3. starts the broker container (docker compose up -d mqtt)
//  4. broker accounts, through the dynamic-security plugin, signed in as the bootstrap admin:
//       svc-telemetry-ingest       subscribe to every gateway's telemetry and status topics, publish acks
//       svc-telemetry-provisioner  manage broker accounts ($CONTROL/dynamic-security only)
//     and removes the plugin's default `client` role, which grants access to every topic.
//
// Gateway accounts are not created here: the telemetry service creates one per gateway when MQTT
// is enabled for it. Local development only; production brokers get certificates from the
// deployment's PKI and passwords from its secret store.
//
// Run: pnpm mqtt:setup      (needs Docker Desktop and openssl; Git for Windows ships openssl)
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const mqtt = require('mqtt');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const certDir = join(root, '.data', 'mqtt', 'certs');
const dataDir = join(root, '.data', 'mqtt', 'data');
const envFile = join(root, '.env');

const log = (msg) => console.log(`mqtt:setup  ${msg}`);
const fail = (msg) => { console.error(`mqtt:setup  FAILED: ${msg}`); process.exit(1); };

// ---------------------------------------------------------------- tools on PATH (or the usual Windows places)
function findTool(name, candidates) {
  const probe = (cmd) => spawnSync(cmd, name === 'openssl' ? ['version'] : ['version', '--format', '{{.Client.Version}}'], { encoding: 'utf8' });
  if (process.env[`${name.toUpperCase()}_BIN`]) return process.env[`${name.toUpperCase()}_BIN`];
  if (probe(name).status === 0) return name;
  for (const c of candidates) if (c && existsSync(c) && probe(c).status === 0) return c;
  return null;
}
const local = process.env.LOCALAPPDATA ?? '';
const docker = findTool('docker', [
  join(local, 'Programs', 'DockerDesktop', 'resources', 'bin', 'docker.exe'),
  'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
]);
const openssl = findTool('openssl', [
  'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
]);
if (!docker) fail('docker not found. Install Docker Desktop, or set DOCKER_BIN to docker(.exe).');
if (!openssl) fail('openssl not found. Install it (Git for Windows includes it), or set OPENSSL_BIN.');
// docker compose needs the credential helper next to docker.exe on PATH.
const toolEnv = { ...process.env, PATH: `${dirname(docker)}${delimiter}${process.env.PATH ?? ''}` };
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: toolEnv, cwd: root, ...opts });
  if (r.status !== 0) fail(`${cmd} ${args.join(' ')}\n${r.stderr || r.stdout}`);
  return r.stdout;
};

// ---------------------------------------------------------------- 1. certificates
mkdirSync(certDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });
const cert = (f) => join(certDir, f);
let certsChanged = false;
if (!existsSync(cert('ca.crt')) || !existsSync(cert('ca.key'))) {
  // An explicit config, so the system openssl.cnf cannot add a second basicConstraints extension
  // (a certificate with a duplicated extension is rejected by TLS clients).
  writeFileSync(cert('ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=v3_ca\nprompt=no\n[dn]\nCN=HVACtor local MQTT CA (development only)\n' +
    '[v3_ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
  run(openssl, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', cert('ca.key')]);
  run(openssl, ['req', '-x509', '-new', '-key', cert('ca.key'), '-config', cert('ca.cnf'), '-sha256', '-days', '825', '-out', cert('ca.crt')]);
  // A new CA invalidates any server certificate signed by the previous one.
  for (const f of ['server.crt', 'server.key']) if (existsSync(cert(f))) writeFileSync(cert(f), '');
  certsChanged = true;
  log('created local CA (.data/mqtt/certs/ca.crt)');
}
const usable = (f) => existsSync(cert(f)) && readFileSync(cert(f)).length > 0;
if (!usable('server.crt') || !usable('server.key')) {
  writeFileSync(cert('server.ext'), 'subjectAltName=DNS:localhost,DNS:mqtt,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\n' +
    'basicConstraints=CA:FALSE\nauthorityKeyIdentifier=keyid\nsubjectKeyIdentifier=hash\n');
  writeFileSync(cert('server.cnf'), '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=localhost\n');
  run(openssl, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', cert('server.key')]);
  run(openssl, ['req', '-new', '-key', cert('server.key'), '-config', cert('server.cnf'), '-out', cert('server.csr')]);
  run(openssl, ['x509', '-req', '-in', cert('server.csr'), '-CA', cert('ca.crt'), '-CAkey', cert('ca.key'), '-CAcreateserial', '-days', '825', '-sha256', '-extfile', cert('server.ext'), '-out', cert('server.crt')]);
  certsChanged = true;
  log('created broker certificate for localhost, 127.0.0.1 and mqtt');
}

// ---------------------------------------------------------------- 2. .env
const secret = () => randomBytes(24).toString('base64url');
const current = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
const has = (k) => new RegExp(`^\\s*${k}=`, 'm').test(current);
const wanted = [
  ['MQTT_URL', 'mqtts://127.0.0.1:8883'],
  ['MQTT_CA_FILE', '.data/mqtt/certs/ca.crt'],
  ['MQTT_BOOTSTRAP_ADMIN_PASSWORD', secret()],
  ['MQTT_ADMIN_USERNAME', 'svc-telemetry-provisioner'],
  ['MQTT_ADMIN_PASSWORD', secret()],
  ['MQTT_INGEST_USERNAME', 'svc-telemetry-ingest'],
  ['MQTT_INGEST_PASSWORD', secret()],
];
const missing = wanted.filter(([k]) => !has(k));
if (missing.length) {
  appendFileSync(envFile, `${current && !current.endsWith('\n') ? '\n' : ''}\n# ---- MQTT broker (written by scripts/mqtt-setup.mjs; local development only)\n${missing.map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
  log(`added to .env: ${missing.map(([k]) => k).join(', ')}`);
}
process.loadEnvFile(envFile);
const env = process.env;
for (const [k] of wanted) if (!env[k]) fail(`${k} is empty in .env`);
const shareGroup = env.MQTT_SHARE_GROUP || 'telemetry-ingest';

// ---------------------------------------------------------------- 3. broker container
const firstStart = !existsSync(join(dataDir, 'dynamic-security.json'));
// A running broker keeps the certificate it loaded at start: recreate it when the certificate changed.
run(docker, ['compose', 'up', '-d', ...(certsChanged ? ['--force-recreate'] : []), 'mqtt'], { env: { ...toolEnv, ...env } });
log(firstStart ? 'started broker (first start: bootstrap admin account created from MQTT_BOOTSTRAP_ADMIN_PASSWORD)' : 'broker container is up');

// ---------------------------------------------------------------- 4. service accounts
const ca = readFileSync(join(root, env.MQTT_CA_FILE));
async function connectAdmin() {
  const deadline = Date.now() + 30_000;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      return await mqtt.connectAsync(env.MQTT_URL, { username: 'admin', password: env.MQTT_BOOTSTRAP_ADMIN_PASSWORD, ca, protocolVersion: 5, reconnectPeriod: 0, connectTimeout: 5000, clientId: `mqtt-setup-${process.pid}` });
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  const logs = spawnSync(docker, ['compose', 'logs', '--tail', '30', 'mqtt'], { encoding: 'utf8', env: toolEnv, cwd: root }).stdout;
  fail(`cannot sign in to the broker as the bootstrap admin: ${lastErr?.message}\n` +
    '  If the broker was first started with a different MQTT_BOOTSTRAP_ADMIN_PASSWORD, delete .data/mqtt/data and run again.\n' + logs);
}
const admin = await connectAdmin();
const responses = [];
admin.on('message', (_t, payload) => responses.push(JSON.parse(payload.toString())));
await admin.subscribeAsync('$CONTROL/dynamic-security/v1/response', { qos: 1 });
async function dynsec(commands) {
  const before = responses.length;
  await admin.publishAsync('$CONTROL/dynamic-security/v1', JSON.stringify({ commands }), { qos: 1 });
  const deadline = Date.now() + 5000;
  while (responses.length === before) {
    if (Date.now() > deadline) fail(`no response from the dynamic-security plugin to ${commands.map((c) => c.command).join(', ')}`);
    await new Promise((r) => setTimeout(r, 25));
  }
  return responses[before].responses;
}
const acl = (acltype, topic) => ({ acltype, topic, priority: 0, allow: true });
async function ensureRole(rolename, textdescription, acls) {
  await dynsec([{ command: 'deleteRole', rolename }]); // "not found" on the first run is fine
  const [r] = await dynsec([{ command: 'createRole', rolename, textdescription, acls }]);
  if (r?.error) fail(`createRole ${rolename}: ${r.error}`);
}
async function ensureClient(username, password, rolename, textname) {
  const [got] = await dynsec([{ command: 'getClient', username }]);
  const cmds = got?.error
    ? [{ command: 'createClient', username, password, textname, roles: [{ rolename }] }]
    : [{ command: 'setClientPassword', username, password }, { command: 'addClientRole', username, rolename }, { command: 'enableClient', username }];
  for (const r of await dynsec(cmds)) if (r.error && !/already/i.test(r.error)) fail(`${r.command} ${username}: ${r.error}`);
}

await dynsec([{ command: 'deleteRole', rolename: 'client' }]);
const T = 'hvactor/v1/+/+';
await ensureRole('hvactor-ingest', 'HVACtor ingestion: receive every gateway telemetry and status message, publish acknowledgements.', [
  acl('subscribeLiteral', `$share/${shareGroup}/${T}/telemetry`),
  acl('subscribeLiteral', `$share/${shareGroup}/${T}/status`),
  acl('subscribeLiteral', `${T}/telemetry`),
  acl('subscribeLiteral', `${T}/status`),
  acl('publishClientSend', `${T}/ack`),
]);
await ensureRole('hvactor-provisioner', 'HVACtor telemetry service: create, update and disable gateway accounts.', [
  acl('publishClientSend', '$CONTROL/dynamic-security/v1'),
  acl('subscribeLiteral', '$CONTROL/dynamic-security/v1/response'),
  acl('publishClientReceive', '$CONTROL/dynamic-security/v1/response'),
]);
await ensureClient(env.MQTT_INGEST_USERNAME, env.MQTT_INGEST_PASSWORD, 'hvactor-ingest', 'HVACtor telemetry ingestion');
await ensureClient(env.MQTT_ADMIN_USERNAME, env.MQTT_ADMIN_PASSWORD, 'hvactor-provisioner', 'HVACtor gateway provisioning');
await admin.endAsync();

log(`broker ready at ${env.MQTT_URL} (TLS, CA .data/mqtt/certs/ca.crt)`);
log(`service accounts: ${env.MQTT_INGEST_USERNAME} (ingest), ${env.MQTT_ADMIN_USERNAME} (provisioning)`);
log('restart telemetry-service (or let pnpm dev reload it) so it connects to the broker.');
