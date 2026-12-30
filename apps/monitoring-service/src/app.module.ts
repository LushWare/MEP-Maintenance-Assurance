import { Module } from '@nestjs/common';
import { EVENT_HANDLERS, EVENT_TYPES, EventConsumer, ServiceKitModule, type DomainEvent, type EventHandlerMap } from '@tscrm/service-kit';
import { AlertContextService } from './alerts/alert-context.service';
import { AlertScheduler } from './alerts/alert.scheduler';
import { AlertCentreController, AlertsController } from './alerts/alerts.controller';
import { AlertsService } from './alerts/alerts.service';
import { AnomaliesController } from './anomalies/anomalies.controller';
import { BaselinesController } from './baselines/baselines.controller';
import { BaselinesService } from './baselines/baselines.service';
import { AssetDataService } from './evaluation/asset-data.service';
import { ConditionService } from './evaluation/condition.service';
import { EvaluationController } from './evaluation/evaluation.controller';
import { EvaluationScheduler } from './evaluation/evaluation.scheduler';
import { EvaluationService } from './evaluation/evaluation.service';
import { InternalController } from './internal/internal.controller';
import { WorkOrderEventsService } from './work-orders/work-order-events.service';
import { AnomalyLifecycleController, PostMaintenanceController } from './post-maintenance/post-maintenance.controller';
import { PostMaintenanceScheduler } from './post-maintenance/post-maintenance.scheduler';
import { PostMaintenanceService } from './post-maintenance/post-maintenance.service';
import { RuleCatalogueSync } from './rules/rule-catalogue.sync';
import { RulesController } from './rules/rules.controller';
import { RuleTestService } from './rules/rule-test.service';
import { RulesService } from './rules/rules.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'monitoring-service' })],
  controllers: [RulesController, EvaluationController, AnomaliesController, BaselinesController, AlertsController, AlertCentreController, InternalController, PostMaintenanceController, AnomalyLifecycleController],
  providers: [
    WorkOrderEventsService,
    RuleCatalogueSync,
    RulesService,
    RuleTestService,
    AssetDataService,
    BaselinesService,
    EvaluationService,
    ConditionService,
    EvaluationScheduler,
    AlertsService,
    AlertContextService,
    AlertScheduler,
    PostMaintenanceService,
    PostMaintenanceScheduler,
    EventConsumer,
    {
      provide: EVENT_HANDLERS,
      inject: [EvaluationService, WorkOrderEventsService, PostMaintenanceService],
      useFactory: (evaluation: EvaluationService, workOrders: WorkOrderEventsService, postMaintenance: PostMaintenanceService): EventHandlerMap => ({
        [EVENT_TYPES.TelemetryReceived]: async (e: DomainEvent) => {
          const data = e.data as { assetIds: string[] };
          for (const assetId of data.assetIds) await evaluation.evaluateAsset(e.companyid, assetId, new Date(), { trigger: 'TELEMETRY', causationId: e.id });
        },
        // A recorded (or voided) fault, replacement or commissioning can raise or clear an
        // event-based rule at once, without waiting for telemetry or the scheduler.
        [EVENT_TYPES.AssetEventRecorded]: async (e: DomainEvent) => {
          const data = e.data as { assetId: string };
          await evaluation.evaluateAsset(e.companyid, data.assetId, new Date(), { trigger: 'EVENT', causationId: e.id });
        },
        // Phase 4 M5: the anomaly and its alert record the FSM work order and what the FSM says about it.
        [EVENT_TYPES.WorkOrderCreated]: (e: DomainEvent) => workOrders.onCreated(e),
        // Phase 4 M6: completion starts monitoring after maintenance.
        [EVENT_TYPES.WorkOrderStatusChanged]: async (e: DomainEvent) => {
          await workOrders.onStatusChanged(e);
          await postMaintenance.onWorkOrderStatusChanged(e);
        },
        [EVENT_TYPES.InspectionCompleted]: (e: DomainEvent) => postMaintenance.onInspectionCompleted(e),
        [EVENT_TYPES.MaintenanceVerified]: (e: DomainEvent) => postMaintenance.onMaintenanceVerified(e),
      }),
    },
  ],
})
export class AppModule {}
