import { DynamicModule, Global, Module, Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './auth/auth.guard';
import { TokenVerifier } from './auth/token-verifier';
import { loadServiceConfig, SERVICE_CONFIG, type ServiceConfig, type ServiceName } from './config';
import { AllExceptionsFilter } from './errors';
import { OutboxRelay, OutboxService } from './events/outbox';
import { HealthController } from './health.controller';
import { ServiceClient } from './http/service-client';
import { PrismaService } from './prisma.service';

export interface ServiceKitOptions {
  serviceName: ServiceName;
  /** Domain services own tables; the gateway has no database. */
  database?: boolean;
  /** Pre-built config (tests). Default: from process.env. */
  config?: ServiceConfig;
}

@Global()
@Module({})
export class ServiceKitModule {
  static forRoot(opts: ServiceKitOptions): DynamicModule {
    const database = opts.database ?? true;
    const providers: Provider[] = [
      // Factory, not value: config is read when the app is created, after main.ts has loaded .env.
      { provide: SERVICE_CONFIG, useFactory: (): ServiceConfig => opts.config ?? loadServiceConfig(opts.serviceName) },
      { provide: TokenVerifier, useFactory: (c: ServiceConfig) => new TokenVerifier(c), inject: [SERVICE_CONFIG] },
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ServiceClient,
    ];
    const exported: (Provider | symbol | string)[] = [SERVICE_CONFIG, TokenVerifier, ServiceClient];
    if (database) {
      providers.push(PrismaService, OutboxService, OutboxRelay);
      exported.push(PrismaService, OutboxService);
    }
    return { module: ServiceKitModule, controllers: [HealthController], providers, exports: exported };
  }
}
