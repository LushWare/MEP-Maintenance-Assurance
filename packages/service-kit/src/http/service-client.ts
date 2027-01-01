import { HttpException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { SERVICE_CONFIG, type DomainServiceName, type ServiceConfig } from '../config';
import type { Principal } from '../auth/principal';
import { TokenVerifier } from '../auth/token-verifier';

export interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Forward the caller's token (user request fan-out) ... */
  principal?: Principal;
  /** ... or act as this service for one tenant (background work). */
  companyId?: string;
  requestId?: string;
  timeoutMs?: number;
}

/**
 * Synchronous service-to-service HTTP. Use it for reads the caller cannot proceed without
 * (e.g. monitoring-service fetching an asset's approved limits). State changes in another
 * service go through events, not through this client.
 */
@Injectable()
export class ServiceClient {
  private readonly log = new Logger('ServiceClient');

  constructor(
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
    @Inject(TokenVerifier) private readonly tokens: TokenVerifier,
  ) {}

  async call<T>(service: DomainServiceName, path: string, opts: CallOptions = {}): Promise<T> {
    // Appended, not resolved: a service URL may carry a path (the monolith's http://host/_internal/asset).
    const url = new URL(`${this.cfg.serviceUrls[service]}${path.replace(/^\/?/, '/')}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));

    let token: string;
    if (opts.principal) token = opts.principal.token;
    else if (opts.companyId) token = await this.tokens.mintServiceToken(opts.companyId);
    else throw new Error('ServiceClient.call needs a principal or a companyId');

    let res: Response;
    try {
      res = await fetch(url, {
        method: opts.method ?? 'GET',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-calling-service': this.cfg.serviceName,
          ...(opts.requestId ? { 'x-request-id': opts.requestId } : {}),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
    } catch (e) {
      this.log.warn(`${service} ${url.pathname} unreachable: ${(e as Error).message}`);
      throw new ServiceUnavailableException(`${service} is unavailable`);
    }
    const text = await res.text();
    const body = text ? (JSON.parse(text) as unknown) : null;
    if (!res.ok) {
      const message = (body as { message?: unknown } | null)?.message ?? res.statusText;
      throw new HttpException({ statusCode: res.status, message, upstream: service }, res.status);
    }
    return body as T;
  }
}
