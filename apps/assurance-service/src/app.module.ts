import { LifecycleEventsService } from './records/lifecycle-events';
import { Module } from '@nestjs/common';
import { EVENT_HANDLERS, EVENT_TYPES, EventConsumer, ServiceKitModule, type EventHandlerMap } from '@tscrm/service-kit';
import { CatalogueController } from './catalogue/catalogue.controller';
import { CatalogueSync } from './catalogue/catalogue.sync';
import { ContentResolver } from './content-resolver';
import { FsmAdapter } from './fsm/fsm.adapter';
import { FsmScheduler } from './fsm/fsm.scheduler';
import { FsmController, WorkOrdersController } from './fsm/work-orders.controller';
import { WorkOrdersService } from './fsm/work-orders.service';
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
import { LifecycleController } from './records/lifecycle.controller';
import { ReportService, ReportStore } from './records/report.service';
import { ClarificationsService } from './inspections/clarifications.service';
import { RecordStatusService } from './records/record-status';
import { RecordsService } from './records/records.service';
import { CriteriaSetsService } from './outcome/criteria-sets.service';
import { CriteriaSetsController, OutcomeController } from './outcome/outcome.controller';
import { OutcomeAssuranceService } from './outcome/outcome-assurance.service';
import { PilotController, ValidationController } from './pilot/pilot.controller';
import { PilotsService } from './pilot/pilots.service';
import { ValidationService } from './pilot/validation.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'assurance-service' })],
  controllers: [CatalogueController, ProcedureBuilderController, ReadinessController, RecommendationsController, RecommendationPolicyController, RecordsController, ReportsController, InspectionsController, EvidenceController, InternalController, WorkOrdersController, FsmController, LifecycleController, CriteriaSetsController, OutcomeController, PilotController, ValidationController],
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
    CriteriaSetsService,
    OutcomeAssuranceService,
    PilotsService,
    ValidationService,
    InspectionsService,
    ReviewService,
    LifecycleEventsService,
    FsmAdapter,
    WorkOrdersService,
    FsmScheduler,
    EventConsumer,
    {
      provide: EVENT_HANDLERS,
      inject: [RecommendationsService, WorkOrdersService],
      useFactory: (recs: RecommendationsService, wo: WorkOrdersService): EventHandlerMap => ({
        [EVENT_TYPES.AnomalyDetected]: (e) => recs.onAnomalyDetected(e),
        [EVENT_TYPES.AnomalyCleared]: (e) => recs.onAnomalyCleared(e),
        // Phase 4 M5: an approval starts the tenant's work-order workflow.
        [EVENT_TYPES.MaintenanceRecommendationDecided]: (e) => wo.onRecommendationDecided(e),
      }),
    },
  ],
})
export class AppModule {}
