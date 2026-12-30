import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { CreateDefectDto, CreatePilotDto, DefectTransitionDto, KpiWindowDto, PilotStatusDto, PrepareReviewDto, RecordValidationRunDto, ReviewDecisionDto, UpdatePilotDto } from './pilot.dto';
import { PilotsService } from './pilots.service';
import { ValidationService } from './validation.service';

const window = (from?: string, to?: string) => {
  const t = to ? new Date(to) : new Date();
  const f = from ? new Date(from) : new Date(t.getTime() - 7 * 86_400_000);
  if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) throw new BadRequestException('from and to must be ISO date-times');
  return { f, t };
};

/** Pilot deployments, engineering commissioning sign-off and KPIs (Phase 6). */
@ApiTags('pilot')
@ApiBearerAuth()
@Controller('v1')
export class PilotController {
  constructor(private readonly pilots: PilotsService) {}

  /** Whether the parts of the platform are talking to each other. Operational health, not equipment condition. */
  @Get('integration-health')
  health(@CurrentPrincipal() p: Principal) {
    return this.pilots.integrationHealth(p);
  }

  @Get('pilots')
  list(@CurrentPrincipal() p: Principal) {
    return this.pilots.list(p);
  }

  @Post('pilots')
  @Roles('FACILITY_MANAGER', 'HVAC_ENGINEER', 'SYSTEM_ADMIN')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreatePilotDto) {
    return this.pilots.create(p, dto);
  }

  @Get('pilots/:id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.pilots.get(p, id);
  }

  @Post('pilots/:id')
  @HttpCode(200)
  @Roles('FACILITY_MANAGER', 'HVAC_ENGINEER', 'SYSTEM_ADMIN')
  update(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: UpdatePilotDto) {
    return this.pilots.update(p, id, dto);
  }

  @Post('pilots/:id/status')
  @HttpCode(200)
  @Roles('FACILITY_MANAGER', 'HVAC_ENGINEER', 'SYSTEM_ADMIN')
  status(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: PilotStatusDto) {
    return this.pilots.setStatus(p, id, dto);
  }

  /** The engineering commissioning checklist, computed now from the owning services. */
  @Get('pilots/:id/checklist')
  checklist(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.pilots.checklist(p, id);
  }

  @Post('pilots/:id/commissioning-reviews')
  @Roles('HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR')
  prepare(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: PrepareReviewDto) {
    return this.pilots.prepareReview(p, id, dto.note);
  }

  /** Approve (HVAC engineer, not the preparer, no blocking gap, configuration unchanged) or reject. */
  @Post('commissioning-reviews/:id/decision')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReviewDecisionDto) {
    return this.pilots.decideReview(p, id, dto.decision, dto.comment);
  }

  @Post('pilots/:id/activate')
  @HttpCode(200)
  @Roles('FACILITY_MANAGER', 'HVAC_ENGINEER')
  activate(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: PilotStatusDto) {
    return this.pilots.activate(p, id, dto.reason);
  }

  @Get('pilots/:id/kpis')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  kpis(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    const { f, t } = window(from, to);
    return this.pilots.kpis(p, id, f, t);
  }

  @Post('pilots/:id/kpi-snapshots')
  @Roles('HVAC_ENGINEER', 'FACILITY_MANAGER', 'SYSTEM_ADMIN')
  snapshot(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: KpiWindowDto) {
    const { f, t } = window(dto.from, dto.to);
    return this.pilots.snapshotKpis(p, id, f, t);
  }

  @Get('pilots/:id/kpi-snapshots')
  snapshots(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.pilots.snapshots(p, id);
  }
}

/** Validation runs and the defect register (Phase 6). */
@ApiTags('validation')
@ApiBearerAuth()
@Controller('v1')
export class ValidationController {
  constructor(private readonly validation: ValidationService) {}

  @Get('validation-runs')
  @ApiQuery({ name: 'scenarioKey', required: false })
  @ApiQuery({ name: 'pilotId', required: false })
  runs(@CurrentPrincipal() p: Principal, @Query('scenarioKey') scenarioKey?: string, @Query('pilotId') pilotId?: string) {
    return this.validation.runs(p, { scenarioKey, pilotId });
  }

  @Get('validation-runs/summary')
  summary(@CurrentPrincipal() p: Principal) {
    return this.validation.summary(p);
  }

  @Get('validation-runs/:id')
  run(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.validation.run(p, id);
  }

  @Post('validation-runs')
  @Roles('SYSTEM_ADMIN', 'HVAC_ENGINEER')
  record(@CurrentPrincipal() p: Principal, @Body() dto: RecordValidationRunDto) {
    return this.validation.recordRun(p, dto);
  }

  @Get('defects')
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'severity', required: false })
  defects(@CurrentPrincipal() p: Principal, @Query('status') status?: string, @Query('severity') severity?: string) {
    return this.validation.defects(p, { status, severity });
  }

  @Get('defects/:id')
  defect(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.validation.defect(p, id);
  }

  @Post('defects')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER', 'SYSTEM_ADMIN')
  report(@CurrentPrincipal() p: Principal, @Body() dto: CreateDefectDto) {
    return this.validation.createDefect(p, dto);
  }

  @Post('defects/:id/transition')
  @HttpCode(200)
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'SYSTEM_ADMIN')
  transition(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DefectTransitionDto) {
    return this.validation.transition(p, id, dto);
  }
}
