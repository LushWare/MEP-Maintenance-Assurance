import { Module } from '@nestjs/common';
import { ServiceKitModule } from '@tscrm/service-kit';
import { AssetsController } from './assets/assets.controller';
import { AssetsService } from './assets/assets.service';
import { AuditService } from './audit.service';
import { CatalogueSync } from './catalogue/catalogue.sync';
import { TemplatesController } from './catalogue/templates.controller';
import { EngineeringController } from './engineering/engineering.controller';
import { EngineeringService } from './engineering/engineering.service';
import { FacilitiesController } from './facilities/facilities.controller';
import { InternalController } from './internal/internal.controller';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'asset-service' })],
  controllers: [TemplatesController, FacilitiesController, AssetsController, EngineeringController, InternalController],
  providers: [CatalogueSync, AssetsService, EngineeringService, AuditService],
})
export class AppModule {}
