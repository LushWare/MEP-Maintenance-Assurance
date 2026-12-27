import { bootstrapService, loadDotEnv } from '@tscrm/service-kit';
import { AppModule } from './app.module';

loadDotEnv();
void bootstrapService('telemetry-service', AppModule, {
  title: 'MEP Assurance Telemetry Service',
  description: 'Gateways, data points, sensor mappings, telemetry batch ingestion, quality and samples.',
  // A batch holds up to 5000 readings (telemetry-batch.schema.json).
  bodyLimit: '5mb',
});
