import { BadRequestException, Controller, Get, Param, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentPrincipal, ServiceOnly, type Principal } from '@tscrm/service-kit';
import { DevicesService } from '../devices/devices.service';
import { TelemetryHealthService, TelemetryKpiService } from '../devices/integration-health.service';
import { SamplesService } from '../samples/samples.service';
import { SensorHealthService } from '../samples/sensor-health.service';
import { UsageService } from '../samples/usage.service';

@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly samples: SamplesService, private readonly usageSvc: UsageService, private readonly health: SensorHealthService, private readonly devices: DevicesService, private readonly integration: TelemetryHealthService, private readonly kpis: TelemetryKpiService) {}

  /** ?assetIds=a,b&from=ISO&to=ISO  ->  KPI facts for a pilot window (Phase 6). */
  @Get('kpi-facts')
  kpiFacts(@CurrentPrincipal() p: Principal, @Query('assetIds') assetIds: string, @Query('from') from: string, @Query('to') to: string) {
    const ids = (assetIds ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const f = new Date(from); const t = new Date(to);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || t <= f) throw new BadRequestException('from and to must be ISO date-times, to after from');
    return this.kpis.facts(p.companyId, ids, f, t);
  }

  /** Gateways, points, ingestion and MQTT facts for integration health (Phase 6). */
  @Get('integration-health')
  integrationHealth(@CurrentPrincipal() p: Principal) {
    return this.integration.facts(p.companyId);
  }

  /** Commissioning status of the asset's mapped points (pilot commissioning checklist, Phase 6). */
  @Get('assets/:assetId/commissioning')
  commissioning(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    return this.devices.assetCommissioning(p.companyId, assetId);
  }

  /** ?keys=a,b&lookbackSeconds=900&at=ISO  ->  { [parameterKey]: Sample[] } */
  @Get('assets/:assetId/samples')
  get(
    @CurrentPrincipal() p: Principal,
    @Param('assetId') assetId: string,
    @Query('keys') keys: string,
    @Query('lookbackSeconds') lookback: string,
    @Query('at') at?: string,
  ) {
    const when = at ? new Date(at) : new Date();
    if (Number.isNaN(when.getTime())) throw new BadRequestException('at must be an ISO date-time');
    return this.samples.samples(p.companyId, assetId, (keys ?? '').split(',').filter(Boolean), Number(lookback), when);
  }

  /** ?key=<run-status parameter>&since=ISO&at=ISO  ->  running time and starts (UsageService). */
  @Get('assets/:assetId/usage')
  usage(
    @CurrentPrincipal() p: Principal,
    @Param('assetId') assetId: string,
    @Query('key') key: string,
    @Query('since') since: string,
    @Query('at') at?: string,
  ) {
    if (!key) throw new BadRequestException('key is required');
    if (!since) throw new BadRequestException('since is required');
    return this.usageSvc.usage(p.companyId, assetId, key, new Date(since), at ? new Date(at) : new Date());
  }

  /** ?at=ISO  ->  per mapped parameter: data point status, newest reading, quality in the stale-after window, gateway. */
  @Get('assets/:assetId/sensor-health')
  sensorHealth(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Query('at') at?: string) {
    const when = at ? new Date(at) : new Date();
    if (Number.isNaN(when.getTime())) throw new BadRequestException('at must be an ISO date-time');
    return this.health.inputs(p.companyId, assetId, when);
  }
}
