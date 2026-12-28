import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { MqttIngestionService } from './mqtt-ingestion.service';

@ApiTags('mqtt')
@ApiBearerAuth()
@Controller('v1/telemetry')
export class MqttController {
  constructor(
    private readonly mqtt: MqttIngestionService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Technical view of the MQTT ingestion connection: state, subscriptions, reconnects and message
   * counters of this replica. The counters cover all tenants, so only SYSTEM_ADMIN may read them.
   */
  @Get('mqtt/status')
  @Roles('SYSTEM_ADMIN')
  status() {
    return this.mqtt.status();
  }

  /** MQTT messages refused as a whole (invalid JSON, contract, wrong gateway...), newest first. Tenant-scoped. */
  @Get('rejections')
  @ApiQuery({ name: 'gatewayId', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1-200, default 50' })
  rejections(@CurrentPrincipal() p: Principal, @Query('gatewayId') gatewayId?: string, @Query('limit') limit?: string) {
    const take = Math.min(200, Math.max(1, Number(limit) || 50));
    return this.prisma.telemetryMessageRejection.findMany({
      where: { companyId: p.companyId, ...(gatewayId ? { gatewayId } : {}) },
      orderBy: { receivedAt: 'desc' },
      take,
    });
  }
}
