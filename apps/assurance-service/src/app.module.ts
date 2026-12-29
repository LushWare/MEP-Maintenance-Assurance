import { Module } from '@nestjs/common';
import { EVENT_HANDLERS, EVENT_TYPES, EventConsumer, ServiceKitModule, type EventHandlerMap } from '@tscrm/service-kit';
import { CatalogueController } from './catalogue/catalogue.controller';
import { CatalogueSync } from './catalogue/catalogue.sync';
import { ContentResolver } from './content-resolver';
import { EvidenceStore } from './inspections/evidence.store';
import { EvidenceController, InspectionsController } from './inspections/inspections.controller';
import { InspectionsService } from './inspections/inspections.service';
import { ReviewService } from './inspections/review.service';
import { VerificationScheduler } from './inspections/verification.scheduler';
import { VerificationService } from './inspections/verification.service';
import { InternalController } from './internal/internal.controller';
import { ProcedureBuilderController } from './procedures/procedure-builder.controller';
import { ProcedureBuilderService } from './procedures/procedure-builder.service';
import { ReadinessController } from './readiness/readiness.controller';
import { RecommendationPolicyController, RecommendationsController } from './recommendations/recommendations.controller';
import { RecommendationsService } from './recommendations/recommendations.service';
import { RecordsController, ReportsController } from './records/records.controller';
import { ReportService, ReportStore } from './records/report.service';
import { ClarificationsService } from './inspections/clarifications.service';
import { RecordStatusService } from './records/record-status';
import { RecordsService } from './records/records.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'assurance-service' })],
  controllers: [CatalogueController, ProcedureBuilderController, ReadinessController, RecommendationsController, RecommendationPolicyController, RecordsController, ReportsController, InspectionsController, EvidenceController, InternalController],
  providers: [
    CatalogueSync,
    ContentResolver,
    ProcedureBuilderService,
    RecommendationsService,
    RecordsService,
    RecordStatusService,
    EvidenceStore,
    ReportStore,
    ReportService,
    ClarificationsService,
    VerificationService,
    VerificationScheduler,
    InspectionsService,
    ReviewService,
    EventConsumer,
    {
      provide: EVENT_HANDLERS,
      inject: [RecommendationsService],
      useFactory: (recs: RecommendationsService): EventHandlerMap => ({
        [EVENT_TYPES.AnomalyDetected]: (e) => recs.onAnomalyDetected(e),
        [EVENT_TYPES.AnomalyCleared]: (e) => recs.onAnomalyCleared(e),
      }),
    },
  ],
})
export class AppModule {}
