import { Controller, Get, Inject } from '@nestjs/common';
import { Public, SERVICE_CONFIG, type DomainServiceName, type ServiceConfig } from '@tscrm/service-kit';

type Status = { status: 'ok' | 'down'; detail?: unknown };

@Public()
@Controller('api/health')
export class GatewayHealthController {
  constructor(@Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig) {}

  /** Readiness of every domain service, as the web app's status bar shows it. */
  @Get()
  async all(): Promise<{ gateway: 'ok'; services: Record<DomainServiceName, Status> }> {
    const entries = await Promise.all(
      (Object.entries(this.cfg.serviceUrls) as [DomainServiceName, string][]).map(async ([name, url]): Promise<[DomainServiceName, Status]> => {
        try {
          const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
          return [name, { status: res.ok ? 'ok' : 'down', detail: await res.json().catch(() => null) }];
        } catch (e) {
          return [name, { status: 'down', detail: (e as Error).message }];
        }
      }),
    );
    return { gateway: 'ok', services: Object.fromEntries(entries) as Record<DomainServiceName, Status> };
  }
}
