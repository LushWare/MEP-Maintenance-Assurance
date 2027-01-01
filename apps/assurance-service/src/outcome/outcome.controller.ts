import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { CriteriaSetsService } from './criteria-sets.service';
import { OutcomeAssuranceService } from './outcome-assurance.service';

const REVIEWERS = ['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'] as const;

class CriteriaVersionDto {
  @ApiProperty({ description: 'AcceptanceCriteriaSetDocument (hvactor.assurance.acceptance-criteria/v1)' }) @IsObject() document!: Record<string, unknown>;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) changeNote!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveTo?: string;
}

class CriteriaDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

class ReasonDto {
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) reason!: string;
}

class PreviewDto {
  @ApiProperty() @IsString() procedureVersionId!: string;
  @ApiPropertyOptional({ description: 'Equipment configuration (key: value)' }) @IsOptional() @IsObject() configuration?: Record<string, string>;
}

class RequestedMeasurementDto {
  @ApiProperty() @IsString() @MaxLength(200) measurementKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class OutcomeDecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT', 'OVERRIDE', 'REQUEST_MEASUREMENTS', 'AMEND'] })
  @IsIn(['APPROVE', 'REJECT', 'OVERRIDE', 'REQUEST_MEASUREMENTS', 'AMEND'])
  kind!: 'APPROVE' | 'REJECT' | 'OVERRIDE' | 'REQUEST_MEASUREMENTS' | 'AMEND';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @ApiPropertyOptional({ description: 'Engineering explanation (OVERRIDE: 20+ characters)' }) @IsOptional() @IsString() @MaxLength(8000) explanation?: string;
  @ApiPropertyOptional({ enum: ['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL'], description: 'OVERRIDE only' })
  @IsOptional() @IsIn(['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL']) finalOutcome?: string;
  @ApiPropertyOptional({ type: [RequestedMeasurementDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RequestedMeasurementDto) measurements?: RequestedMeasurementDto[];
  @ApiPropertyOptional({ description: 'AMEND: what is added to the final record' }) @IsOptional() @IsString() @MaxLength(8000) note?: string;
}

class ExceptionCloseDto {
  @ApiProperty({ enum: ['RESOLVED', 'WAIVED'] }) @IsIn(['RESOLVED', 'WAIVED']) status!: 'RESOLVED' | 'WAIVED';
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(4000) resolution!: string;
}

class ReviewPolicyDto {
  @ApiProperty({ description: 'AssuranceReviewPolicyDocument (assurance-contracts)' }) @IsObject() document!: Record<string, unknown>;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) changeNote!: string;
}

@ApiTags('acceptance-criteria')
@ApiBearerAuth()
@Controller('v1/acceptance-criteria-sets')
export class CriteriaSetsController {
  constructor(private readonly sets: CriteriaSetsService) {}

  @Get()
  list(@CurrentPrincipal() p: Principal) {
    return this.sets.list(p);
  }

  @Get(':id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.sets.get(p, id);
  }

  /** A new set with its first DRAFT version. */
  @Post()
  @Roles('HVAC_ENGINEER')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CriteriaVersionDto) {
    return this.sets.create(p, dto);
  }

  /** The next DRAFT version of a set. */
  @Post(':id/versions')
  @Roles('HVAC_ENGINEER')
  draft(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CriteriaVersionDto) {
    return this.sets.draft(p, id, dto);
  }

  @Post('versions/:versionId')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  update(@CurrentPrincipal() p: Principal, @Param('versionId') versionId: string, @Body() dto: CriteriaVersionDto) {
    return this.sets.update(p, versionId, dto);
  }

  @Post('versions/:versionId/submit')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  submit(@CurrentPrincipal() p: Principal, @Param('versionId') versionId: string) {
    return this.sets.submit(p, versionId);
  }

  /** Another HVAC engineer approves or rejects (four eyes). */
  @Post('versions/:versionId/decision')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('versionId') versionId: string, @Body() dto: CriteriaDecisionDto) {
    return this.sets.decide(p, versionId, dto.decision, dto.comment);
  }

  @Post('versions/:versionId/retire')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  retire(@CurrentPrincipal() p: Principal, @Param('versionId') versionId: string, @Body() dto: ReasonDto) {
    return this.sets.retire(p, versionId, dto.reason);
  }

  /** What the criteria resolve to for a procedure and configuration (no record is touched). */
  @Post('versions/:versionId/preview')
  @HttpCode(200)
  preview(@CurrentPrincipal() p: Principal, @Param('versionId') versionId: string, @Body() dto: PreviewDto) {
    return this.sets.preview(p, versionId, dto.procedureVersionId, dto.configuration ?? {});
  }
}

@ApiTags('outcome-assurance')
@ApiBearerAuth()
@Controller('v1/outcome-assurance')
export class OutcomeController {
  constructor(private readonly outcome: OutcomeAssuranceService) {}

  @Get('dashboard')
  @ApiQuery({ name: 'facilityId', required: false, description: 'One facility id or a comma-separated list' })
  @ApiQuery({ name: 'equipmentType', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'minSample', required: false, description: 'Groups below this sample are flagged lowSample' })
  dashboard(
    @CurrentPrincipal() p: Principal, @Query('facilityId') facilityId?: string, @Query('equipmentType') equipmentType?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('minSample') minSample?: string,
  ) {
    return this.outcome.dashboard(p, { facilityId, equipmentType, from, to, minSample: minSample ? Number(minSample) : undefined });
  }

  @Get('assets/:assetId')
  assetHistory(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    return this.outcome.assetHistory(p, assetId);
  }

  @Get('exceptions')
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'recordId', required: false })
  exceptions(@CurrentPrincipal() p: Principal, @Query('status') status?: string, @Query('category') category?: string, @Query('recordId') recordId?: string) {
    return this.outcome.exceptions(p, { status, category, recordId });
  }

  @Post('exceptions/:id/close')
  @HttpCode(200)
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  closeException(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ExceptionCloseDto) {
    return this.outcome.closeException(p, id, dto.status, dto.resolution);
  }

  @Get('review-policy')
  policyVersions(@CurrentPrincipal() p: Principal) {
    return this.outcome.policyVersions(p);
  }

  /** Who approves outcomes: an organisational choice, versioned. */
  @Post('review-policy')
  @Roles('FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR')
  setPolicy(@CurrentPrincipal() p: Principal, @Body() dto: ReviewPolicyDto) {
    return this.outcome.setPolicy(p, dto.document, dto.changeNote);
  }

  @Get('records/:id')
  view(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.outcome.view(p, id);
  }

  /** Approve, reject, override (HVAC engineer), request measurements, or amend a final record. */
  @Post('records/:id/decisions')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: OutcomeDecisionDto) {
    return this.outcome.decide(p, id, dto);
  }

  @Post('records/:id/finalize')
  @HttpCode(200)
  @Roles(...REVIEWERS)
  finalize(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.outcome.finalize(p, id);
  }

  /** Checks the served areas against their approved requirements (non-blocking exceptions). */
  @Post('records/:id/area-check')
  @HttpCode(200)
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  areaCheck(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.outcome.areaCheck(p, id);
  }

  @Post('records/:id/reopen')
  @HttpCode(200)
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  reopen(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.outcome.reopen(p, id, dto.reason);
  }
}
