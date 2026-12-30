import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { WORK_ORDER_FOLLOW_UPS, type WorkOrderFollowUp } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, Public, Roles, type Principal } from '@tscrm/service-kit';
import { WorkOrdersService } from './work-orders.service';

class WorkOrderRequestDto {
  @ApiProperty() @IsString() recommendationId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
class WorkOrderDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ description: 'Required (10+ characters) for a rejection' }) @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
class WorkOrderCommentDto {
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) comment!: string;
}
class WorkOrderLinkDto {
  @ApiProperty() @IsString() recommendationId!: string;
  @ApiProperty({ description: 'The FSM job id (jobs.jobs.id)' }) @IsString() @MaxLength(100) fsmJobId!: string;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) comment!: string;
}
class WorkOrderFollowUpDto {
  @ApiProperty({ enum: WORK_ORDER_FOLLOW_UPS }) @IsIn([...WORK_ORDER_FOLLOW_UPS]) decision!: WorkOrderFollowUp;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) comment!: string;
}
class FsmSettingsDto {
  @ApiProperty({ description: 'FsmIntegrationSettingsDocument (assurance-contracts)' }) @IsObject() document!: Record<string, unknown>;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) changeNote!: string;
}
class FsmPushDto {
  @ApiProperty() @IsString() @MaxLength(100) jobId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() occurredAt?: string;
}

/**
 * FSM work orders for approved recommendations (Phase 4 M5). The FSM does the work: assignment,
 * scheduling and execution happen there. These endpoints ask for, approve, link and follow up
 * work orders, and show what the FSM last said about them.
 */
@ApiTags('work-orders')
@ApiBearerAuth()
@Controller('v1/work-orders')
export class WorkOrdersController {
  constructor(private readonly wo: WorkOrdersService) {}

  @Get()
  @ApiQuery({ name: 'view', required: false, description: 'OPEN (default), ATTENTION (awaiting approval, failed, follow-up, sync errors) or ALL' })
  @ApiQuery({ name: 'recommendationId', required: false })
  @ApiQuery({ name: 'anomalyId', required: false })
  @ApiQuery({ name: 'assetId', required: false })
  list(@CurrentPrincipal() p: Principal, @Query('view') view?: string, @Query('recommendationId') recommendationId?: string, @Query('anomalyId') anomalyId?: string, @Query('assetId') assetId?: string) {
    return this.wo.list(p, { view: view?.toUpperCase(), recommendationId, anomalyId, assetId });
  }

  /** Start creation (Workflow C, or B where a second person then approves). */
  @Post('requests')
  @Roles('MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER')
  requestCreation(@CurrentPrincipal() p: Principal, @Body() dto: WorkOrderRequestDto) {
    return this.wo.requestCreation(p, dto.recommendationId, dto.comment);
  }

  @Get('requests/:id')
  request(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.wo.request(p, id);
  }

  @Post('requests/:id/decision')
  @Roles('MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: WorkOrderDecisionDto) {
    return this.wo.decideRequest(p, id, dto.decision, dto.comment);
  }

  @Post('requests/:id/retry')
  @Roles('MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER')
  retry(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.wo.retry(p, id);
  }

  @Post('requests/:id/cancel')
  @Roles('MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER')
  cancel(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: WorkOrderCommentDto) {
    return this.wo.cancel(p, id, dto.comment);
  }

  /** Link a job already made in the FSM. */
  @Post('link')
  @Roles('MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER')
  link(@CurrentPrincipal() p: Principal, @Body() dto: WorkOrderLinkDto) {
    return this.wo.linkExisting(p, dto.recommendationId, dto.fsmJobId, dto.comment);
  }

  @Get('links/:id')
  workOrder(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.wo.link(p, id);
  }

  @Post('links/:id/sync')
  @Roles('MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER', 'HVAC_ENGINEER')
  sync(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.wo.syncNow(p, id);
  }

  @Post('links/:id/follow-up')
  @Roles('MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER')
  followUp(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: WorkOrderFollowUpDto) {
    return this.wo.decideFollowUp(p, id, dto.decision, dto.comment);
  }
}

@ApiTags('work-orders')
@ApiBearerAuth()
@Controller('v1/fsm')
export class FsmController {
  constructor(private readonly wo: WorkOrdersService) {}

  @Get('settings')
  settings(@CurrentPrincipal() p: Principal) {
    return this.wo.settingsVersions(p);
  }

  /** A new settings version. Organisational choices only; the FSM's address and secret are deployment configuration. */
  @Post('settings')
  @Roles('FACILITY_MANAGER')
  setSettings(@CurrentPrincipal() p: Principal, @Body() dto: FsmSettingsDto) {
    return this.wo.setSettings(p, dto.document, dto.changeNote);
  }

  /**
   * Push from the FSM when a job changes (job-service, once it emits status events). Authenticated
   * with an FSM service token, not a user token; the job is then read back from the FSM.
   */
  @Public()
  @Post('events')
  @HttpCode(202)
  push(@Headers('authorization') authorization: string | undefined, @Body() dto: FsmPushDto) {
    return this.wo.onFsmPush(authorization, dto.jobId);
  }
}
