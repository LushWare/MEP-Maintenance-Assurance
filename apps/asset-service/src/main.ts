import { bootstrapService, loadDotEnv } from '@tscrm/service-kit';
import { AppModule } from './app.module';

loadDotEnv();
void bootstrapService('asset-service', AppModule, {
  title: 'MEP Assurance Asset Service',
  description: 'Facilities, assets from equipment templates, specifications, limits and settings with engineering approval.',
});
