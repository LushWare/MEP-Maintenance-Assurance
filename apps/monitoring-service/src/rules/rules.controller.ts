import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { RuleTestService } from './rule-test.service';
import { RulesService } from './rules.service';

class RuleDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

class RuleTestDto {
  @ApiProperty() @IsString() @MaxLength(100) assetId!: string;
  @ApiProperty() @IsISO8601() from!: string;
  @ApiProperty() @IsISO8601() to!: string;
  @ApiProperty({ description: 'Seconds between replayed evaluations (at most 5000 steps).', minimum: 60, maximum: 86400 })
  @IsInt() @Min(60) @Max(86400) stepSeconds!: number;
}

@ApiTags('rules')
@ApiBearerAuth()
@Controller('v1')
export class RulesController {
  constructor(private readonly rules: RulesService, private readonly ruleTest: RuleTestService) {}

  @Get('rules')
  catalogue(@CurrentPrincipal() p: Principal) {
    return this.rules.catalogue(p.companyId);
  }

  @Get('rules/:ruleKey')
  document(@CurrentPrincipal() p: Principal, @Param('ruleKey') ruleKey: string) {
    return this.rules.document(p.companyId, ruleKey);
  }

  /** Take a platform rule into this tenant for review. Until a second engineer approves it, it only runs in simulation. */
  @Post('rules/:ruleKey/adopt')
  @Roles('HVAC_ENGINEER')
  adopt(@CurrentPrincipal() p: Principal, @Param('ruleKey') ruleKey: string) {
    return this.rules.adopt(p, ruleKey);
  }

  /** Replay a rule version over a past period of one asset's telemetry: what it would have raised. Nothing is stored. */
  @Post('rule-versions/:id/test')
  @Roles('HVAC_ENGINEER')
  test(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: RuleTestDto) {
    return this.ruleTest.test(p, id, dto);
  }

  @Post('rule-versions/:id/decision')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: RuleDecisionDto) {
    return this.rules.decide(p, id, dto.decision, dto.comment);
  }
}
