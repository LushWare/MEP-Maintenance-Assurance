import { Module } from '@nestjs/common';
import { ServiceKitModule } from '@tscrm/service-kit';
import { AssetDirectory } from './asset-directory';
import { GatewaysController } from './gateways/gateways.controller';
import { GatewaysService } from './gateways/gateways.service';
import { IngestController } from './ingest/ingest.controller';
import { IngestService } from './ingest/ingest.service';
import { PartitionMaintenance } from './ingest/partition-maintenance';
import { InternalController } from './internal/internal.controller';
import { SamplesController } from './samples/samples.controller';
import { SamplesService } from './samples/samples.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'telemetry-service' })],
  controllers: [GatewaysController, IngestController, SamplesController, InternalController],
  providers: [GatewaysService, IngestService, PartitionMaintenance, SamplesService, AssetDirectory],
})
export class AppModule {}
