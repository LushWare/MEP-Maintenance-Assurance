import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { CreateReferenceDto, DecideApprovalDto, ProposeLimitSetDto, ProposeSettingDto, RecordSpecificationDto } from './engineering.dto';
import { EngineeringService } from './engineering.service';

@ApiTags('engineering')
@ApiBearerAuth()
@Controller('v1')
export class EngineeringController {
  constructor(private readonly eng: EngineeringService) {}

  @Get('references')
  references(@CurrentPrincipal() p: Principal) {
    return this.eng.listReferences(p);
  }

  @Post('references')
  @Roles('HVAC_ENGINEER')
  createReference(@CurrentPrincipal() p: Principal, @Body() dto: CreateReferenceDto) {
    return this.eng.createReference(p, dto);
  }

  /** Propose limits for one parameter. Goes IN_REVIEW; effective only after a second engineer approves. */
  @Post('assets/:id/limit-sets')
  @Roles('HVAC_ENGINEER')
  proposeLimitSet(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ProposeLimitSetDto) {
    return this.eng.proposeLimitSet(p, id, dto);
  }

  @Post('assets/:id/settings')
  @Roles('HVAC_ENGINEER')
  proposeSetting(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ProposeSettingDto) {
    return this.eng.proposeSetting(p, id, dto);
  }

  /** Nameplate / OEM value. Usable by the engine only once verified (approved) by a second engineer. */
  @Post('assets/:id/specifications')
  @Roles('HVAC_ENGINEER', 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR')
  recordSpecification(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: RecordSpecificationDto) {
    return this.eng.recordSpecification(p, id, dto);
  }

  @Get('approvals/pending')
  @Roles('HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR')
  pending(@CurrentPrincipal() p: Principal) {
    return this.eng.pending(p);
  }

  @Post('approvals')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Body() dto: DecideApprovalDto) {
    return this.eng.decide(p, dto);
  }
}
