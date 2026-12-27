import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConsoleLogger, INestApplication, Logger, Type, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { SERVICE_CONFIG, type ServiceConfig, type ServiceName } from './config';

export interface BootstrapOptions {
  title: string;
  description: string;
  /** Extra setup before listen (the gateway mounts its proxies and CORS here). */
  configure?: (app: INestApplication, cfg: ServiceConfig) => void;
  /** Swagger docs (off for the gateway, which documents nothing itself). Default true. */
  docs?: boolean;
  /** Parse JSON bodies (default true). The gateway turns it off so proxied bodies stream through untouched. */
  bodyParser?: boolean;
  /** JSON body limit for services that accept large payloads (telemetry batches). */
  bodyLimit?: string;
}

interface Req { headers: Record<string, string | string[] | undefined> }
interface Res { setHeader(k: string, v: string): void }

/** Applies the shared HTTP conventions to a Nest app (also used by e2e tests). */
export function configureApp(app: INestApplication): void {
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.use((req: Req, res: Res, next: () => void) => {
    const id = req.headers['x-request-id'];
    const requestId = (Array.isArray(id) ? id[0] : id) || randomUUID();
    req.headers['x-request-id'] = requestId;
    res.setHeader('x-request-id', requestId);
    next();
  });
  app.enableShutdownHooks();
}

export async function bootstrapService(serviceName: ServiceName, module: Type<unknown>, opts: BootstrapOptions): Promise<INestApplication> {
  const json = process.env.NODE_ENV === 'production' || process.env.LOG_FORMAT === 'json';
  const app = await NestFactory.create<NestExpressApplication>(module, {
    logger: new ConsoleLogger(serviceName, { json, timestamp: !json }),
    bodyParser: false,
  });
  if (opts.bodyParser !== false) app.useBodyParser('json', { limit: opts.bodyLimit ?? '1mb' });
  const cfg = app.get<ServiceConfig>(SERVICE_CONFIG);
  configureApp(app);
  opts.configure?.(app, cfg);
  if (opts.docs !== false && (!cfg.isProduction || process.env.ENABLE_API_DOCS === 'true')) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle(opts.title).setDescription(opts.description).setVersion('v1').addBearerAuth().build(),
    );
    SwaggerModule.setup('docs', app, doc);
  }
  await app.listen(cfg.port, '0.0.0.0');
  Logger.log(`${serviceName} listening on :${cfg.port}${cfg.isProduction || opts.docs === false ? '' : ` (docs: http://127.0.0.1:${cfg.port}/docs)`}`, 'Bootstrap');
  return app;
}
