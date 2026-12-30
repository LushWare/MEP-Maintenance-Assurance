import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { BASELINE_KINDS, type BaselineKind } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { BaselinesService } from './baselines.service';

class CalculateBaselineDto {
  @ApiProperty() @IsString() @MaxLength(200) parameterKey!: string;
  @ApiProperty({ enum: BASELINE_KINDS }) @IsIn([...BASELINE_KINDS]) kind!: BaselineKind;
  @ApiPropertyOptional({ description: 'The operating mode the baseline describes; omit for all running periods.' })
  @IsOptional() @IsString() @MaxLength(100) operatingMode?: string;
  @ApiProperty() @IsISO8601() from!: string;
  @ApiProperty() @IsISO8601() to!: string;
  @ApiPropertyOptional({ default: true, description: 'Use only samples taken while run status was true.' })
  @IsOptional() @IsBoolean() runningOnly?: boolean;
  @ApiProperty({ description: 'Why this period represents normal operation.' }) @IsString() @MinLength(10) @MaxLength(4000) rationale!: string;
  @ApiPropertyOptional({ description: 'Required for POST_MAINTENANCE: the assurance record the baseline follows.' })
  @IsOptional() @IsString() @MaxLength(100) assuranceRecordId?: string;
}

class BaselineDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

@ApiTags('baselines')
@ApiBearerAuth()
@Controller('v1')
export class BaselinesController {
  constructor(private readonly baselines: BaselinesService) {}

  /** Calculate a baseline from the asset's telemetry; it is stored IN_REVIEW and used only once a second engineer approves it. */
  @Post('assets/:assetId/baselines')
  @Roles('HVAC_ENGINEER')
  create(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Body() dto: CalculateBaselineDto) {
    return this.baselines.create(p, assetId, dto);
  }

  /** Every version of every baseline of the asset (history), newest version first per parameter and mode. */
  @Get('assets/:assetId/baselines')
  list(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Query('parameterKey') parameterKey?: string) {
    return this.baselines.list(p.companyId, assetId, parameterKey);
  }

  @Get('baselines/:id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.baselines.get(p.companyId, id);
  }

  @Post('baselines/:id/decision')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: BaselineDecisionDto) {
    return this.baselines.decide(p, id, dto.decision, dto.comment);
  }

  /** ?from=&to=  Statistics of that period next to the baseline's, with differences. */
  @Get('baselines/:id/compare')
  compare(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Query('from') from: string, @Query('to') to: string) {
    return this.baselines.compare(p.companyId, id, from, to);
  }
}
