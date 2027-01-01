import type { INestApplication } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { DomainServiceName, ServiceConfig } from '@tscrm/service-kit';
import type { NextFunction, Request, Response } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';

/**
 * Public prefix -> owning service. The gateway is deliberately thin: no business logic and no
 * token decisions (every service verifies the bearer token itself). It gives the web app one
 * origin, blocks internal endpoints, and stamps a request id for tracing.
 */
export const ROUTES: Record<string, DomainServiceName> = {
  '/api/asset': 'asset-service',
  '/api/telemetry': 'telemetry-service',
  '/api/monitoring': 'monitoring-service',
  '/api/assurance': 'assurance-service',
};

/** The web app's origins may call the gateway with credentials (also used by the monolith). */
export function corsOptions(cfg: ServiceConfig): CorsOptions {
  return { origin: cfg.corsOrigins, credentials: true, exposedHeaders: ['x-request-id'] };
}

/** Service-to-service endpoints are never reachable from outside. */
export function blockInternal(req: Request, res: Response, next: NextFunction): void {
  if (/^\/v\d+\/internal(\/|$)/.test(req.path)) {
    res.status(404).json({ statusCode: 404, message: 'Not found' });
    return;
  }
  next();
}

export function mountRoutes(app: INestApplication, cfg: ServiceConfig): void {
  for (const [prefix, service] of Object.entries(ROUTES)) {
    app.use(
      prefix,
      blockInternal,
      createProxyMiddleware<Request, Response>({
        target: cfg.serviceUrls[service],
        changeOrigin: true,
        xfwd: true,
        proxyTimeout: 30_000,
        on: {
          error: (_err, _req, res) => {
            const r = res as Response;
            if (!r.headersSent) r.status(502).json({ statusCode: 502, message: `${service} unavailable` });
          },
        },
      }),
    );
  }
}
