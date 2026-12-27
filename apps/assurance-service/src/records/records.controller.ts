import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { RecordsService } from './records.service';

class IssueRecordDto {
  @ApiProperty() @IsString() recommendationId!: string;
}

@ApiTags('records')
@ApiBearerAuth()
@Controller('v1/records')
export class RecordsController {
  constructor(private readonly records: RecordsService) {}

  @Get()
  @ApiQuery({ name: 'assetId', required: false })
  list(@CurrentPrincipal() p: Principal, @Query('assetId') assetId?: string) {
    return this.records.list(p, assetId);
  }

  @Post()
  @Roles('MAINTENANCE_SUPERVISOR')
  issue(@CurrentPrincipal() p: Principal, @Body() dto: IssueRecordDto) {
    return this.records.issue(p, dto.recommendationId);
  }

  /** Record with its hash-chained history and an integrity check of that chain. */
  @Get(':id')
  detail(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.records.detail(p, id);
  }
}
