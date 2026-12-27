import { BadRequestException, Controller, Get, Param, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentPrincipal, ServiceOnly, type Principal } from '@tscrm/service-kit';
import { SamplesService } from '../samples/samples.service';

@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class InternalController {
  constructor(private readonly samples: SamplesService) {}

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
}
