import { Module } from '@nestjs/common';
import { EVENT_HANDLERS, EVENT_TYPES, EventConsumer, ServiceKitModule, type EventHandlerMap } from '@tscrm/service-kit';
import { CatalogueController } from './catalogue/catalogue.controller';
import { CatalogueSync } from './catalogue/catalogue.sync';
import { ContentResolver } from './content-resolver';
import { InternalController } from './internal/internal.controller';
import { ReadinessController } from './readiness/readiness.controller';
import { RecommendationsController } from './recommendations/recommendations.controller';
import { RecommendationsService } from './recommendations/recommendations.service';
import { RecordsController } from './records/records.controller';
import { RecordsService } from './records/records.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'assurance-service' })],
  controllers: [CatalogueController, ReadinessController, RecommendationsController, RecordsController, InternalController],
  providers: [
    CatalogueSync,
    ContentResolver,
    RecommendationsService,
    RecordsService,
    EventConsumer,
    {
      provide: EVENT_HANDLERS,
      inject: [RecommendationsService],
      useFactory: (recs: RecommendationsService): EventHandlerMap => ({
        [EVENT_TYPES.AnomalyDetected]: (e) => recs.onAnomalyDetected(e),
      }),
    },
  ],
})
export class AppModule {}
