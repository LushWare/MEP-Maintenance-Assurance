import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { MAINTENANCE_PRIORITIES, RECOMMENDATION_OUTCOMES, type MaintenancePriority, type RecommendationOutcome } from '@tscrm/assurance-contracts';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { RecommendationsService } from './recommendations.service';

class RecommendationDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ description: 'Required (10+ characters) for a rejection' }) @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

class InspectionRequestDto {
  @ApiProperty({ description: 'What is to be inspected and why (10+ characters)' }) @IsString() @MinLength(10) @MaxLength(2000) comment!: string;
  @ApiPropertyOptional({ description: 'Requirement whose procedure the inspection follows; defaults to the recommendation\'s own (never for an instrument check)' }) @IsOptional() @IsString() @MaxLength(200) requirementKey?: string;
}

class PriorityDto {
  @ApiProperty({ enum: MAINTENANCE_PRIORITIES }) @IsIn([...MAINTENANCE_PRIORITIES]) priority!: MaintenancePriority;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) reason!: string;
}

class LinkRequirementDto {
  @ApiProperty() @IsString() @MaxLength(200) requirementKey!: string;
}

class RaiseDto {
  @ApiProperty() @IsString() assetId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() componentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() anomalyId?: string;
  @ApiProperty({ enum: RECOMMENDATION_OUTCOMES }) @IsIn([...RECOMMENDATION_OUTCOMES]) outcome!: RecommendationOutcome;
  @ApiPropertyOptional({ description: 'Required for planned or urgent maintenance' }) @IsOptional() @IsString() @MaxLength(200) requirementKey?: string;
  @ApiProperty({ description: 'The identified condition' }) @IsString() @MinLength(5) @MaxLength(300) title!: string;
  @ApiProperty({ description: 'Why the action is needed' }) @IsString() @MinLength(10) @MaxLength(4000) explanation!: string;
  @ApiPropertyOptional({ enum: MAINTENANCE_PRIORITIES }) @IsOptional() @IsIn([...MAINTENANCE_PRIORITIES]) priority?: MaintenancePriority;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) priorityReason?: string;
  @ApiPropertyOptional({ description: 'A stored knowledge answer the recommendation is written from: makes it AI_ASSISTED (engineer approval)' }) @IsOptional() @IsString() knowledgeAnswerId?: string;
}

class PolicyDto {
  @ApiProperty({ description: 'RecommendationPolicyDocument (assurance-contracts)' }) @IsObject() document!: Record<string, unknown>;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) changeNote!: string;
}

@ApiTags('recommendations')
@ApiBearerAuth()
@Controller('v1/recommendations')
export class RecommendationsController {
  constructor(private readonly recs: RecommendationsService) {}

  @Get()
  @ApiQuery({ name: 'status', required: false, description: 'OPEN (default: PROPOSED and INSPECTION_REQUESTED), ALL, or one status' })
  @ApiQuery({ name: 'outcome', required: false })
  @ApiQuery({ name: 'path', required: false })
  @ApiQuery({ name: 'source', required: false })
  @ApiQuery({ name: 'assetId', required: false, description: 'One asset id or a comma-separated list' })
  @ApiQuery({ name: 'anomalyId', required: false })
  list(
    @CurrentPrincipal() p: Principal,
    @Query('status') status?: string, @Query('outcome') outcome?: string, @Query('path') path?: string,
    @Query('source') source?: string, @Query('assetId') assetId?: string, @Query('anomalyId') anomalyId?: string,
  ) {
    return this.recs.list(p, { status, outcome, path, source, assetId, anomalyId });
  }

  /** A recommendation written by a person, or from a cited knowledge answer (AI_ASSISTED). */
  @Post()
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  raise(@CurrentPrincipal() p: Principal, @Body() dto: RaiseDto) {
    return this.recs.raise(p, dto);
  }

  @Get(':id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.recs.get(p, id);
  }

  @Get(':id/history')
  history(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.recs.events(p, id);
  }

  /** Approve or reject. The recommendation's approver role decides (checked in the service). */
  @Post(':id/decision')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: RecommendationDecisionDto) {
    return this.recs.decide(p, id, dto.decision, dto.comment);
  }

  @Post(':id/inspection-request')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  requestInspection(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: InspectionRequestDto) {
    return this.recs.requestInspection(p, id, dto.comment, dto.requirementKey);
  }

  @Post(':id/priority')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  setPriority(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: PriorityDto) {
    return this.recs.setPriority(p, id, dto.priority, dto.reason);
  }

  @Post(':id/requirement')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  linkRequirement(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: LinkRequirementDto) {
    return this.recs.linkRequirement(p, id, dto.requirementKey);
  }
}

@ApiTags('recommendations')
@ApiBearerAuth()
@Controller('v1/recommendation-policy')
export class RecommendationPolicyController {
  constructor(private readonly recs: RecommendationsService) {}

  @Get()
  get(@CurrentPrincipal() p: Principal) {
    return this.recs.policyVersions(p);
  }

  /** A new policy version. Organisational choices only; it holds no engineering value. */
  @Post()
  @Roles('FACILITY_MANAGER', 'MAINTENANCE_SUPERVISOR')
  set(@CurrentPrincipal() p: Principal, @Body() dto: PolicyDto) {
    return this.recs.setPolicy(p, dto.document, dto.changeNote);
  }
}
