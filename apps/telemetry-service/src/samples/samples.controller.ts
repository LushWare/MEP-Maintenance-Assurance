import { Controller, Get, Param, ParseIntPipe, Query, DefaultValuePipe } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, type Principal } from '@tscrm/service-kit';
import { SamplesService } from './samples.service';

@ApiTags('samples')
@ApiBearerAuth()
@Controller('v1/assets/:assetId')
export class SamplesController {
  constructor(private readonly samples: SamplesService) {}

  @Get('latest')
  latest(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    return this.samples.latest(p.companyId, assetId);
  }

  @Get('series')
  series(
    @CurrentPrincipal() p: Principal,
    @Param('assetId') assetId: string,
    @Query('parameterKey') parameterKey: string,
    @Query('hours', new DefaultValuePipe(24), ParseIntPipe) hours: number,
  ) {
    return this.samples.series(p.companyId, assetId, parameterKey, hours);
  }
}
