import { Module } from '@nestjs/common';
import { EVENT_HANDLERS, EVENT_TYPES, EventConsumer, ServiceKitModule, type DomainEvent, type EventHandlerMap } from '@tscrm/service-kit';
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
import { RuleCatalogueSync } from './rules/rule-catalogue.sync';
import { RulesController } from './rules/rules.controller';
import { RuleTestService } from './rules/rule-test.service';
import { RulesService } from './rules/rules.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'monitoring-service' })],
  controllers: [RulesController, EvaluationController, AnomaliesController, BaselinesController, AlertsController, AlertCentreController, InternalController],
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
    AlertScheduler,
    EventConsumer,
    {
      provide: EVENT_HANDLERS,
      inject: [EvaluationService, WorkOrderEventsService],
      useFactory: (evaluation: EvaluationService, workOrders: WorkOrderEventsService): EventHandlerMap => ({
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
        [EVENT_TYPES.WorkOrderStatusChanged]: (e: DomainEvent) => workOrders.onStatusChanged(e),
      }),
    },
  ],
})
export class AppModule {}
