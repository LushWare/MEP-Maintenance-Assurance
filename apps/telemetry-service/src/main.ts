import { bootstrapService, loadDotEnv } from '@tscrm/service-kit';
import { AppModule } from './app.module';
import { SERVICE_OPTIONS } from './service-options';

loadDotEnv();
void bootstrapService('telemetry-service', AppModule, SERVICE_OPTIONS);
