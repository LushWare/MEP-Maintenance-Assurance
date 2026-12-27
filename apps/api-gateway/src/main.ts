import type { INestApplication } from '@nestjs/common';
import { bootstrapService, loadDotEnv, type ServiceConfig } from '@tscrm/service-kit';
import { AppModule } from './app.module';
import { mountRoutes } from './routes';

loadDotEnv();
void bootstrapService('api-gateway', AppModule, {
  title: 'MEP Assurance API Gateway',
  description: 'Routes /api/<domain>/* to the owning service.',
  docs: false,
  bodyParser: false,
  configure: (app: INestApplication, cfg: ServiceConfig) => {
    app.enableCors({ origin: cfg.corsOrigins, credentials: true, exposedHeaders: ['x-request-id'] });
    mountRoutes(app, cfg);
  },
});
