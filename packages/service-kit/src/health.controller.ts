import { Controller, Get, Inject, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from './auth/decorators';
import { SERVICE_CONFIG, type ServiceConfig } from './config';
import { PrismaService } from './prisma.service';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
    // Explicit token: a `PrismaService | null` type is emitted as Object, so Nest would never inject it.
    @Optional() @Inject(PrismaService) private readonly prisma: PrismaService | null,
  ) {}

  /** Liveness: the process is up. */
  @Get('live')
  live(): { status: 'ok'; service: string } {
    return { status: 'ok', service: this.cfg.serviceName };
  }

  /** Readiness: dependencies reachable. */
  @Get()
  async ready(): Promise<{ status: 'ok'; service: string; database: 'ok' | 'n/a'; redis: 'configured' | 'not configured' }> {
    let database: 'ok' | 'n/a' = 'n/a';
    if (this.prisma) {
      try {
        await this.prisma.$queryRaw`SELECT 1`;
        database = 'ok';
      } catch {
        throw new ServiceUnavailableException({ status: 'error', service: this.cfg.serviceName, database: 'unreachable' });
      }
    }
    return { status: 'ok', service: this.cfg.serviceName, database, redis: this.cfg.redisUrl ? 'configured' : 'not configured' };
  }
}
