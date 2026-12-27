import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { RulesService } from './rules.service';

class RuleDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

@ApiTags('rules')
@ApiBearerAuth()
@Controller('v1')
export class RulesController {
  constructor(private readonly rules: RulesService) {}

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

  @Post('rule-versions/:id/decision')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: RuleDecisionDto) {
    return this.rules.decide(p, id, dto.decision, dto.comment);
  }
}
