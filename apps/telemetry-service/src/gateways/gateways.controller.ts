import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { CreateDataPointDto, CreateMappingDto, ProvisionGatewayDto } from './gateways.dto';
import { GatewaysService } from './gateways.service';

@ApiTags('gateways')
@ApiBearerAuth()
@Controller('v1')
export class GatewaysController {
  constructor(private readonly gateways: GatewaysService) {}

  @Get('gateways')
  list(@CurrentPrincipal() p: Principal) {
    return this.gateways.list(p);
  }

  @Post('gateways')
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  provision(@CurrentPrincipal() p: Principal, @Body() dto: ProvisionGatewayDto) {
    return this.gateways.provision(p, dto);
  }

  @Get('gateways/:id')
  detail(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.gateways.detail(p, id);
  }

  @Post('gateways/:id/rotate-credential')
  @Roles('SYSTEM_ADMIN')
  rotate(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.gateways.rotateCredential(p, id);
  }

  /** Enables the MQTT uplink: creates the broker account and issues a new credential (shown once). */
  @Post('gateways/:id/mqtt/enable')
  @Roles('SYSTEM_ADMIN')
  enableMqtt(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.gateways.enableMqtt(p, id);
  }

  @Post('gateways/:id/mqtt/disable')
  @Roles('SYSTEM_ADMIN')
  disableMqtt(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.gateways.disableMqtt(p, id);
  }

  @Post('gateways/:id/data-points')
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  createDataPoint(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CreateDataPointDto) {
    return this.gateways.createDataPoint(p, id, dto);
  }

  @Post('data-points/:id/mappings')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  map(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CreateMappingDto) {
    return this.gateways.createMapping(p, id, dto);
  }

  @Delete('mappings/:id')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  unmap(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.gateways.closeMapping(p, id);
  }
}
