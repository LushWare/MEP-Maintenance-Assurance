import { bootstrapService, loadDotEnv } from '@tscrm/service-kit';
import { AppModule } from './app.module';

loadDotEnv();
void bootstrapService('assurance-service', AppModule, {
  title: 'MEP Assurance Assurance Service',
  description: 'Maintenance requirements and procedures, recommendations, assurance records, inspections and verification.',
  // Evidence photos and documents arrive base64-encoded (max 10 MB each).
  bodyLimit: '15mb',
});
