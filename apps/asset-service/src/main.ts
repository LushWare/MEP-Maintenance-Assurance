import { bootstrapService, loadDotEnv } from '@tscrm/service-kit';
import { AppModule } from './app.module';

loadDotEnv();
void bootstrapService('asset-service', AppModule, {
  title: 'MEP Assurance Asset Service',
  description: 'Facilities, assets from equipment templates, specifications, limits and settings with engineering approval; engineering knowledge and documents.',
  // Engineering documents arrive as base64 JSON (20 MB file limit, about 27 MB encoded).
  bodyLimit: '28mb',
});
