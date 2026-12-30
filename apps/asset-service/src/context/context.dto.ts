import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';

const CRIT = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const OCC = ['OCCUPIED', 'UNOCCUPIED', 'SETBACK', 'HOLIDAY'];

export class FacilityProfileDto {
  @ApiPropertyOptional({ example: 'Pharmaceutical distribution' }) @IsOptional() @IsString() @MaxLength(200) industry?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) description?: string | null;
  @ApiPropertyOptional({ example: '24/7 operation' }) @IsOptional() @IsString() @MaxLength(500) operatingModel?: string | null;
  @ApiPropertyOptional({ enum: CRIT }) @IsOptional() @IsIn(CRIT) criticality?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) facilityType?: string | null;
  @ApiPropertyOptional({ description: 'Further profile details (free structure, stated by people)' }) @IsOptional() @IsObject() profile?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}

export class AreaDto {
  @ApiPropertyOptional({ example: 'STORE-A' }) @IsOptional() @IsString() @MaxLength(40) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional({ example: 'STORAGE' }) @IsOptional() @IsString() @MaxLength(100) areaType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() parentAreaId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) floor?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) operationalPurpose?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) description?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) activities?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) products?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) materials?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) occupancyType?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) typicalOccupancy?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) maxOccupancy?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) responsibleDepartment?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) responsiblePersons?: string[];
  @ApiPropertyOptional({ description: 'Safety- or compliance-critical: priority is never lowered for being unoccupied' }) @IsOptional() @IsBoolean() complianceCritical?: boolean;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE', 'DECOMMISSIONED'] }) @IsOptional() @IsIn(['ACTIVE', 'INACTIVE', 'DECOMMISSIONED']) status?: string;
  @ApiPropertyOptional({ description: 'Area profile template (context profile)' }) @IsOptional() @IsString() contextProfileId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsObject() contextAttributes?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}

export class CriticalityDto {
  @ApiProperty({ enum: CRIT }) @IsIn(CRIT) criticality!: string;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(4000) rationale!: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() factors?: Record<string, unknown>;
}

export class RequirementDto {
  @ApiProperty({ example: 'temperature' }) @IsString() @MaxLength(100) parameterKey!: string;
  @ApiProperty({ example: 'degC' }) @IsString() @MaxLength(20) unit!: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() minValue?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() maxValue?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() targetValue?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) tolerance?: number | null;
  @ApiPropertyOptional({ enum: OCC, description: 'Applies only in this occupancy state; empty = any' }) @IsOptional() @IsIn(OCC) occupancyState?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) rationale?: string | null;
  @ApiProperty({ type: [String], description: 'Engineering reference ids (client specification, standard, regulation, product data)' }) @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) sourceReferenceIds!: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() monitoredAssetId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) monitoredParameterKey?: string | null;
}

export class DecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

export class ReasonDto {
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) reason!: string;
}

export class LinkDto {
  @ApiProperty() @IsString() areaId!: string;
  @ApiProperty({ example: 'COOLING' }) @IsString() @MaxLength(60) serviceType!: string;
  @ApiPropertyOptional({ enum: ['PRIMARY', 'BACKUP', 'SHARED', 'SUPPLEMENTARY'] }) @IsOptional() @IsIn(['PRIMARY', 'BACKUP', 'SHARED', 'SUPPLEMENTARY']) role?: string | null;
  @ApiPropertyOptional({ enum: ['FULL', 'PARTIAL'] }) @IsOptional() @IsIn(['FULL', 'PARTIAL']) coverage?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) responsibleEngineer?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}

export class DependencyDto {
  @ApiProperty() @IsString() downstreamAssetId!: string;
  @ApiProperty({ example: 'CHILLED_WATER' }) @IsString() @MaxLength(60) dependencyType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() effectiveTo?: string | null;
}

export class ScheduleRuleDto {
  @ApiProperty({ type: [Number], description: 'ISO weekdays 1 (Mon) .. 7 (Sun)' }) @IsArray() @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) daysOfWeek!: number[];
  @ApiProperty({ example: '08:00' }) @IsString() @Matches(/^\d{2}:\d{2}$/) startTime!: string;
  @ApiProperty({ example: '18:00' }) @IsString() @Matches(/^\d{2}:\d{2}$/) endTime!: string;
  @ApiProperty({ enum: OCC }) @IsIn(OCC) occupancyState!: string;
}

export class ScheduleExceptionDto {
  @ApiProperty({ example: '2027-01-14' }) @IsString() date!: string;
  @ApiPropertyOptional({ description: 'Last day of a multi-day exception' }) @IsOptional() @IsString() endDate?: string | null;
  @ApiPropertyOptional({ enum: ['HOLIDAY', 'SHUTDOWN', 'SPECIAL_EVENT', 'EXTENDED_HOURS', 'OTHER'] }) @IsOptional() @IsIn(['HOLIDAY', 'SHUTDOWN', 'SPECIAL_EVENT', 'EXTENDED_HOURS', 'OTHER']) kind?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string | null;
  @ApiProperty({ enum: OCC }) @IsIn(OCC) occupancyState!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string | null;
}

export class ScheduleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() facilityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() buildingId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() areaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assetId?: string;
  @ApiProperty() @IsString() @MaxLength(200) name!: string;
  @ApiPropertyOptional({ description: 'IANA time zone; defaults to the facility\'s' }) @IsOptional() @IsString() timezone?: string;
  @ApiPropertyOptional({ enum: ['OPERATING', 'SHIFT', 'SEASONAL', 'MAINTENANCE_WINDOW'] }) @IsOptional() @IsIn(['OPERATING', 'SHIFT', 'SEASONAL', 'MAINTENANCE_WINDOW']) scheduleKind?: string;
  @ApiPropertyOptional({ example: '2027-06-01' }) @IsOptional() @IsString() effectiveFrom?: string | null;
  @ApiPropertyOptional({ example: '2027-08-31' }) @IsOptional() @IsString() effectiveTo?: string | null;
  @ApiProperty({ type: [ScheduleRuleDto] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ScheduleRuleDto) rules!: ScheduleRuleDto[];
  @ApiPropertyOptional({ type: [ScheduleExceptionDto] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ScheduleExceptionDto) exceptions?: ScheduleExceptionDto[];
}

export class ScheduleStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'INACTIVE'] }) @IsIn(['ACTIVE', 'INACTIVE']) status!: 'ACTIVE' | 'INACTIVE';
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) reason!: string;
}

export class AreaMeasurementDto {
  @ApiProperty({ example: 'temperature' }) @IsString() @MaxLength(100) parameterKey!: string;
  @ApiProperty() @IsNumber() value!: number;
  @ApiProperty({ example: 'degC' }) @IsString() @MaxLength(20) unit!: string;
  @ApiPropertyOptional({ enum: ['GOOD', 'UNCERTAIN', 'BAD'] }) @IsOptional() @IsIn(['GOOD', 'UNCERTAIN', 'BAD']) quality?: string;
  @ApiPropertyOptional({ enum: ['MANUAL', 'TELEMETRY'] }) @IsOptional() @IsIn(['MANUAL', 'TELEMETRY']) source?: string;
  @ApiProperty() @IsString() measuredAt!: string;
  @ApiPropertyOptional({ description: 'Assurance record the reading belongs to (area restoration after maintenance)' }) @IsOptional() @IsString() assuranceRecordId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) instrumentRef?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) note?: string | null;
  @ApiProperty() @IsString() @MinLength(8) @MaxLength(100) clientMutationId!: string;
}

export class PolicyDto {
  @ApiProperty({ description: 'ContextPriorityPolicyDocument (assurance-contracts)' }) @IsObject() document!: Record<string, unknown>;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) changeNote!: string;
}
