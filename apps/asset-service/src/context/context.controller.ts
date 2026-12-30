import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Severity } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, Roles, ServiceOnly, type Principal } from '@tscrm/service-kit';
import {
  AreaDto, AreaMeasurementDto, CriticalityDto, DecisionDto, DependencyDto, FacilityProfileDto, LinkDto, PolicyDto, ReasonDto, RequirementDto,
  ScheduleDto, ScheduleExceptionDto, ScheduleStatusDto,
} from './context.dto';
import { ContextService } from './context.service';

const PROFILE_EDITORS = ['SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'] as const;
const RELATIONSHIP_EDITORS = ['FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'] as const;
const SCHEDULE_EDITORS = ['SYSTEM_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR'] as const;

/** Context awareness (Phase 5, Engine B): facility and area profiles, requirements, links, schedules. */
@ApiTags('context')
@ApiBearerAuth()
@Controller('v1')
export class ContextController {
  constructor(private readonly ctx: ContextService) {}

  @Get('area-profile-templates')
  templates(@CurrentPrincipal() p: Principal) {
    return this.ctx.profiles(p);
  }

  @Get('facilities/:id/context')
  facility(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.ctx.facilityContext(p, id);
  }

  @Post('facilities/:id/profile')
  @HttpCode(200)
  @Roles(...PROFILE_EDITORS)
  facilityProfile(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: FacilityProfileDto) {
    return this.ctx.updateFacilityProfile(p, id, dto);
  }

  @Get('areas')
  @ApiQuery({ name: 'facilityId', required: false })
  @ApiQuery({ name: 'buildingId', required: false })
  areas(@CurrentPrincipal() p: Principal, @Query('facilityId') facilityId?: string, @Query('buildingId') buildingId?: string) {
    return this.ctx.listAreas(p, { facilityId, buildingId });
  }

  @Post('buildings/:id/areas')
  @Roles(...PROFILE_EDITORS)
  createArea(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AreaDto) {
    return this.ctx.createArea(p, id, dto);
  }

  @Get('areas/:id')
  area(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.ctx.area(p, id);
  }

  @Post('areas/:id')
  @HttpCode(200)
  @Roles(...PROFILE_EDITORS)
  updateArea(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AreaDto) {
    return this.ctx.updateArea(p, id, dto);
  }

  @Post('areas/:id/criticality')
  @Roles('HVAC_ENGINEER', 'FACILITY_MANAGER')
  criticality(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CriticalityDto) {
    return this.ctx.assessAreaCriticality(p, id, dto);
  }

  /** Propose an environmental requirement (DRAFT); approved by a second HVAC engineer. */
  @Post('areas/:id/environmental-requirements')
  @Roles('HVAC_ENGINEER')
  proposeRequirement(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: RequirementDto) {
    return this.ctx.proposeRequirement(p, id, dto);
  }

  @Post('environmental-requirements/:id/submit')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  submitRequirement(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.ctx.submitRequirement(p, id);
  }

  @Post('environmental-requirements/:id/decision')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  decideRequirement(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DecisionDto) {
    return this.ctx.decideRequirement(p, id, dto.decision, dto.comment);
  }

  @Post('environmental-requirements/:id/retire')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  retireRequirement(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.ctx.retireRequirement(p, id, dto.reason);
  }

  @Post('areas/:id/measurements')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  measure(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AreaMeasurementDto) {
    return this.ctx.recordAreaMeasurement(p, id, dto);
  }

  /** Contextual equipment profile: what the asset serves, depends on and affects, and its impact now. */
  @Get('assets/:id/context')
  @ApiQuery({ name: 'at', required: false, description: 'ISO instant (default now)' })
  assetContext(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Query('at') at?: string) {
    return this.ctx.assetContext(p, id, at);
  }

  /** What a condition of the given technical severity would mean here (explained). */
  @Get('assets/:id/context-evaluation')
  @ApiQuery({ name: 'severity', required: false, enum: ['INFO', 'WARNING', 'CRITICAL'] })
  @ApiQuery({ name: 'at', required: false })
  evaluation(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Query('severity') severity?: string, @Query('at') at?: string) {
    return this.ctx.evaluate(p.companyId, id, (severity as Severity) ?? null, at ? new Date(at) : new Date());
  }

  @Post('assets/:id/areas')
  @Roles(...RELATIONSHIP_EDITORS)
  link(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: LinkDto) {
    return this.ctx.linkArea(p, id, dto);
  }

  @Post('area-links/:id/end')
  @HttpCode(200)
  @Roles(...RELATIONSHIP_EDITORS)
  endLink(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.ctx.endLink(p, id, dto.reason);
  }

  /** The asset (upstream) supplies another (downstream), e.g. chiller → AHU. Loops are refused. */
  @Post('assets/:id/dependencies')
  @Roles(...RELATIONSHIP_EDITORS)
  dependency(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DependencyDto) {
    return this.ctx.addDependency(p, id, dto);
  }

  @Post('dependencies/:id/end')
  @HttpCode(200)
  @Roles(...RELATIONSHIP_EDITORS)
  endDependency(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.ctx.endDependency(p, id, dto.reason);
  }

  @Get('schedules')
  @ApiQuery({ name: 'facilityId', required: false })
  @ApiQuery({ name: 'buildingId', required: false })
  @ApiQuery({ name: 'areaId', required: false })
  @ApiQuery({ name: 'assetId', required: false })
  schedules(@CurrentPrincipal() p: Principal, @Query('facilityId') facilityId?: string, @Query('buildingId') buildingId?: string, @Query('areaId') areaId?: string, @Query('assetId') assetId?: string) {
    return this.ctx.schedules(p, { facilityId, buildingId, areaId, assetId });
  }

  @Post('schedules')
  @Roles(...SCHEDULE_EDITORS)
  createSchedule(@CurrentPrincipal() p: Principal, @Body() dto: ScheduleDto) {
    return this.ctx.createSchedule(p, dto);
  }

  @Post('schedules/:id/exceptions')
  @Roles(...SCHEDULE_EDITORS)
  addException(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ScheduleExceptionDto) {
    return this.ctx.addScheduleException(p, id, dto);
  }

  @Post('schedules/:id/status')
  @HttpCode(200)
  @Roles(...SCHEDULE_EDITORS)
  scheduleStatus(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ScheduleStatusDto) {
    return this.ctx.setScheduleStatus(p, id, dto.status, dto.reason);
  }

  @Get('context-priority-policies')
  policies(@CurrentPrincipal() p: Principal) {
    return this.ctx.policies(p);
  }

  /** Propose how operational impact adjusts priority; another person decides. */
  @Post('context-priority-policies')
  @Roles('FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  proposePolicy(@CurrentPrincipal() p: Principal, @Body() dto: PolicyDto) {
    return this.ctx.proposePolicy(p, dto.document, dto.changeNote);
  }

  @Post('context-priority-policies/:id/decision')
  @HttpCode(200)
  @Roles('FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  decidePolicy(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DecisionDto) {
    return this.ctx.decidePolicy(p, id, dto.decision, dto.comment);
  }
}

/** Service-to-service context reads. The gateway refuses /v1/internal/* from outside. */
@ApiExcludeController()
@ServiceOnly()
@Controller('v1/internal')
export class ContextInternalController {
  constructor(private readonly ctx: ContextService) {}

  @Get('assets/:id/context-evaluation')
  evaluation(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Query('severity') severity?: string, @Query('at') at?: string) {
    return this.ctx.evaluate(p.companyId, id, (severity as Severity) ?? null, at ? new Date(at) : new Date());
  }

  @Get('assets/:id/area-compliance')
  compliance(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Query('since') since?: string, @Query('recordId') recordId?: string) {
    return this.ctx.assetAreaCompliance(p.companyId, id, { since: since ? new Date(since) : null, recordId: recordId ?? null });
  }

  @Get('assets-summary')
  summary(@CurrentPrincipal() p: Principal, @Query('ids') ids?: string) {
    const list = [...new Set((ids ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
    if (list.length > 200) throw new BadRequestException('ids: at most 200');
    return list.length ? this.ctx.assetSummaries(p.companyId, list) : [];
  }
}
