import { bootstrapService, loadDotEnv } from '@tscrm/service-kit';
import { AppModule } from './app.module';

loadDotEnv();
void bootstrapService('monitoring-service', AppModule, {
  title: 'MEP Assurance Monitoring Service',
  description: 'Engineering rules, deterministic condition monitoring, anomalies and alerts.',
});
