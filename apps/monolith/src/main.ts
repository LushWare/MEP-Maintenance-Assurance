import 'reflect-metadata';
import { Logger, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createServiceApp, DEFAULT_PORTS, loadDotEnv, type ServiceConfig } from '@tscrm/service-kit';
import { AppModule as GatewayModule } from '../../api-gateway/src/app.module';
import { blockInternal, corsOptions } from '../../api-gateway/src/routes';
import { loopbackOnly } from './loopback';
import { DOMAIN_SERVICES } from './services';

/**
 * Local-development monolith: the api-gateway and the four domain services in one process, on
 * the gateway's port. Each service is still its own Nest application with its own config,
 * service name, Prisma client, outbox relay and event consumer; only the transport changes:
 *  - /api/<domain>/*       -> that service (internal endpoints blocked), as the gateway routes it;
 *  - /_internal/<domain>/* -> that service, loopback only: where ServiceClient calls land.
 * Events still travel through the outbox and Redis, exactly as between the microservices.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const port = Number(process.env.PORT ?? DEFAULT_PORTS['api-gateway']);
  const self = `http://127.0.0.1:${port}`;
  // Before any app is created: every ServiceConfig reads these. Overrides the per-port URLs in .env.
  for (const svc of DOMAIN_SERVICES) process.env[svc.urlEnv] = `${self}${svc.internalPrefix}`;
  warnOnTransactionPooler(process.env.ASSURANCE_DATABASE_URL);

  const services: { name: string; app: NestExpressApplication }[] = [];
  for (const svc of DOMAIN_SERVICES) {
    services.push({ name: svc.name, app: await createServiceApp(svc.name, svc.module, svc.options, { shutdownHooks: false }) });
  }

  const gateway = await createServiceApp(
    'api-gateway',
    GatewayModule,
    {
      title: 'MEP Assurance Monolith',
      description: 'api-gateway and the four domain services in one process.',
      docs: false,
      // Bodies reach each service unparsed, so each applies its own JSON body limit.
      bodyParser: false,
      configure: (app: INestApplication, cfg: ServiceConfig) => {
        app.enableCors(corsOptions(cfg));
        DOMAIN_SERVICES.forEach((svc, i) => {
          const handler = services[i]!.app.getHttpAdapter().getInstance();
          app.use(svc.publicPrefix, blockInternal, handler);
          app.use(svc.internalPrefix, loopbackOnly, handler);
        });
      },
    },
    { shutdownHooks: false },
  );

  // Listen first so that services calling each other while they start find the server up.
  await gateway.listen(port, '0.0.0.0');
  for (const { app } of services) await app.init();

  const log = new Logger('Monolith');
  log.log(`listening on :${port}`);
  for (const svc of DOMAIN_SERVICES) log.log(`${svc.name.padEnd(18)} ${self}${svc.publicPrefix}  (docs: ${self}${svc.publicPrefix}/docs)`);

  let closing = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (closing) return;
    closing = true;
    log.log(`${signal}: shutting down`);
    await gateway.close();
    for (const { name, app } of [...services].reverse()) {
      await app.close().catch((e: Error) => log.error(`${name} did not close cleanly: ${e.message}`));
    }
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, (s) => void shutdown(s));
}

/**
 * Four Prisma clients start at once here, so a transaction pooler without pgbouncer=true fails
 * at boot ("prepared statement s0 does not exist") instead of now and then, as with one service.
 */
function warnOnTransactionPooler(url: string | undefined): void {
  if (url && /:6543\//.test(url) && !/[?&]pgbouncer=true\b/.test(url)) {
    Logger.warn('ASSURANCE_DATABASE_URL points at a transaction pooler (port 6543) without pgbouncer=true; Prisma will fail with "prepared statement does not exist". Append ?pgbouncer=true (see .env.example).', 'Monolith');
  }
}

main().catch((e: Error) => {
  Logger.error(e.stack ?? e.message, 'Monolith');
  process.exit(1);
});
