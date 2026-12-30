import { Module } from '@nestjs/common';
import { SERVICE_CONFIG, ServiceKitModule, type ServiceConfig } from '@tscrm/service-kit';
import { AssetDirectory } from './asset-directory';
import { DevicesController } from './devices/devices.controller';
import { DevicesService } from './devices/devices.service';
import { TelemetryHealthService, TelemetryKpiService } from './devices/integration-health.service';
import { GatewaysController } from './gateways/gateways.controller';
import { GatewaysService } from './gateways/gateways.service';
import { IngestController } from './ingest/ingest.controller';
import { IngestService } from './ingest/ingest.service';
import { PartitionMaintenance } from './ingest/partition-maintenance';
import { InternalController } from './internal/internal.controller';
import { BrokerAdminService } from './mqtt/broker-admin.service';
import { loadMqttConfig, MQTT_CONFIG } from './mqtt/mqtt.config';
import { MqttController } from './mqtt/mqtt.controller';
import { MqttIngestionService } from './mqtt/mqtt-ingestion.service';
import { TelemetryMessageHandler } from './mqtt/telemetry-message.handler';
import { SamplesController } from './samples/samples.controller';
import { SamplesService } from './samples/samples.service';
import { SensorHealthService } from './samples/sensor-health.service';
import { UsageService } from './samples/usage.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'telemetry-service' })],
  controllers: [GatewaysController, DevicesController, IngestController, SamplesController, InternalController, MqttController],
  providers: [
    GatewaysService, DevicesService, TelemetryHealthService, TelemetryKpiService, IngestService, PartitionMaintenance, SamplesService, UsageService, SensorHealthService, AssetDirectory,
    // MQTT uplink (doc 20). null when MQTT_URL is unset: the service then runs HTTPS-only, as before.
    { provide: MQTT_CONFIG, useFactory: (c: ServiceConfig) => loadMqttConfig(process.env, c.isProduction, c.port), inject: [SERVICE_CONFIG] },
    TelemetryMessageHandler, MqttIngestionService, BrokerAdminService,
  ],
})
export class AppModule {}
