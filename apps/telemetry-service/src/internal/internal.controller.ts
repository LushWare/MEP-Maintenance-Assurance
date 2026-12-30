import { BadRequestException, Controller, Get, Param, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentPrincipal, ServiceOnly, type Principal } from '@tscrm/service-kit';
import { SamplesService } from '../samples/samples.service';
import { SensorHealthService } from '../samples/sensor-health.service';
import { UsageService } from '../samples/usage.service';

@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly samples: SamplesService, private readonly usageSvc: UsageService, private readonly health: SensorHealthService) {}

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
