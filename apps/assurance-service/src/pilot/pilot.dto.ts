import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

export const PILOT_KINDS = ['PILOT', 'DEMONSTRATION', 'VALIDATION'] as const;
export const DATA_CLASSIFICATIONS = ['ACTUAL', 'SIMULATED', 'MIXED'] as const;
export const PILOT_STATUSES = ['PLANNING', 'COMMISSIONING', 'ACTIVE', 'SUSPENDED', 'CLOSED'] as const;
export const RUN_CLASSIFICATIONS = ['SIMULATED', 'CONTROLLED', 'ACTUAL'] as const;
export const DEFECT_SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export const DEFECT_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'VERIFIED', 'WONT_FIX', 'DUPLICATE'] as const;
export const DEFECT_CATEGORIES = [
  'ENGINEERING_CALCULATION', 'ANOMALY_DETECTION', 'RECOMMENDATION', 'EQUIPMENT_SENSOR_MAPPING', 'TELEMETRY_LOSS_OR_DUPLICATION',
  'WORK_ORDER_SYNC', 'OUTCOME_CLASSIFICATION', 'EVIDENCE', 'OFFLINE_SYNC', 'SECURITY_TENANT_ISOLATION', 'END_TO_END_WORKFLOW',
  'USABILITY', 'PERFORMANCE', 'DEPLOYMENT', 'OTHER',
] as const;

export class CreatePilotDto {
  @ApiProperty({ example: 'PILOT-01' }) @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.-]{1,39}$/) code!: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(200) name!: string;
  @ApiProperty({ enum: PILOT_KINDS }) @IsIn(PILOT_KINDS) kind!: (typeof PILOT_KINDS)[number];
  @ApiProperty({ enum: DATA_CLASSIFICATIONS, description: 'What the data under this deployment is. A DEMONSTRATION is always SIMULATED.' })
  @IsIn(DATA_CLASSIFICATIONS) dataClassification!: (typeof DATA_CLASSIFICATIONS)[number];
  @ApiProperty() @IsString() facilityId!: string;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) assetIds!: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) objectives?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startsOn?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endsOn?: string;
}

export class UpdatePilotDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(3) @MaxLength(200) name?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) assetIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) objectives?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startsOn?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endsOn?: string;
  @ApiPropertyOptional({ description: 'KPI targets agreed with the pilot: {kpiKey: {target, comparator GTE|LTE, agreedBy}}' }) @IsOptional() @IsObject() kpiTargets?: Record<string, unknown>;
  @ApiProperty({ description: 'Why (10+ characters)' }) @IsString() @MinLength(10) @MaxLength(2000) reason!: string;
}

export class PilotStatusDto {
  @ApiProperty({ enum: PILOT_STATUSES }) @IsIn(PILOT_STATUSES) status!: (typeof PILOT_STATUSES)[number];
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) reason!: string;
}

export class PrepareReviewDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) note?: string;
}

export class ReviewDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiProperty({ description: 'What was reviewed and why (10+ characters)' }) @IsString() @MinLength(10) @MaxLength(4000) comment!: string;
}

export class KpiWindowDto {
  @ApiProperty() @IsDateString() from!: string;
  @ApiProperty() @IsDateString() to!: string;
}

export class RecordValidationRunDto {
  @ApiPropertyOptional() @IsOptional() @IsString() pilotId?: string;
  @ApiProperty({ example: 'scenarios' }) @IsString() @MinLength(2) @MaxLength(80) suite!: string;
  @ApiProperty({ example: 's12' }) @IsString() @MinLength(1) @MaxLength(80) scenarioKey!: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(300) title!: string;
  @ApiProperty({ enum: RUN_CLASSIFICATIONS }) @IsIn(RUN_CLASSIFICATIONS) dataClassification!: (typeof RUN_CLASSIFICATIONS)[number];
  @ApiProperty() @IsInt() @Min(0) passed!: number;
  @ApiProperty() @IsInt() @Min(0) failed!: number;
  @ApiPropertyOptional({ description: 'Set when the run stopped on an error' }) @IsOptional() @IsString() @MaxLength(2000) error?: string;
  @ApiProperty({ description: '[{name, ok, detail?}]' }) @IsArray() @ArrayMaxSize(2000) checks!: { name: string; ok: boolean; detail?: string }[];
  @ApiPropertyOptional() @IsOptional() @IsObject() environment?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) gitCommit?: string;
  @ApiProperty() @IsDateString() startedAt!: string;
  @ApiProperty() @IsDateString() finishedAt!: string;
}

export class CreateDefectDto {
  @ApiProperty() @IsString() @MinLength(5) @MaxLength(300) title!: string;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(8000) description!: string;
  @ApiProperty({ enum: DEFECT_SEVERITIES }) @IsIn(DEFECT_SEVERITIES) severity!: (typeof DEFECT_SEVERITIES)[number];
  @ApiProperty({ enum: DEFECT_CATEGORIES }) @IsIn(DEFECT_CATEGORIES) category!: (typeof DEFECT_CATEGORIES)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) affectedArea?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8000) reproduction?: string;
  @ApiPropertyOptional({ description: 'Validation run that found it' }) @IsOptional() @IsString() foundInRunId?: string;
  @ApiPropertyOptional({ description: 'Where it was found, e.g. "pilot week 15, AHU-02"' }) @IsOptional() @IsString() @MaxLength(300) foundIn?: string;
}

export class DefectTransitionDto {
  @ApiProperty({ enum: DEFECT_STATUSES }) @IsIn(DEFECT_STATUSES) status!: (typeof DEFECT_STATUSES)[number];
  @ApiPropertyOptional({ description: 'Required for RESOLVED, WONT_FIX, DUPLICATE' }) @IsOptional() @IsString() @MaxLength(8000) resolution?: string;
  @ApiPropertyOptional({ description: 'A PASSED validation run; required for VERIFIED' }) @IsOptional() @IsString() retestRunId?: string;
  @ApiPropertyOptional({ enum: DEFECT_SEVERITIES }) @IsOptional() @IsIn(DEFECT_SEVERITIES) severity?: (typeof DEFECT_SEVERITIES)[number];
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(4000) comment!: string;
}

