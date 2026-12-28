import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const KNOWLEDGE_KINDS = [
  'OEM_MANUAL', 'DATASHEET', 'STANDARD', 'GUIDELINE', 'SOP', 'ENGINEERING_NOTE', 'LESSON_LEARNED',
  'DESIGN_DOCUMENT', 'COMMISSIONING_REPORT', 'FACILITY_REQUIREMENT', 'MAINTENANCE_HISTORY',
] as const;

export class CreateReferenceDto {
  @ApiProperty({ example: 'OEM.ACME.AHU-IOM-2024' }) @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9_.:-]{2,80}$/) referenceKey!: string;
  @ApiProperty({ enum: KNOWLEDGE_KINDS }) @IsIn(KNOWLEDGE_KINDS) kind!: (typeof KNOWLEDGE_KINDS)[number];
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(300) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() publisher?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() documentNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() edition?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() section?: string;
  @ApiPropertyOptional() @IsOptional() @IsUrl({ require_tld: false }) url?: string;
}

const LIMIT_LEVELS = ['design', 'expected_min', 'expected_max', 'warning_low', 'warning_high', 'critical_low', 'critical_high'] as const;

export class ProposeLimitSetDto {
  @ApiProperty({ example: 'ahu.final_filter.dp' }) @IsString() parameterKey!: string;
  @ApiPropertyOptional({ description: 'Operating mode key; omit for all modes' }) @IsOptional() @IsString() operatingMode?: string;
  @ApiProperty({ description: 'Must equal the parameter unit (canonical SI, ADR-008)' }) @IsString() unit!: string;
  @ApiProperty({ description: `Any of ${LIMIT_LEVELS.join(', ')}. Values come from OEM documents or an engineering assessment, never defaults.` })
  @IsObject()
  values!: Partial<Record<(typeof LIMIT_LEVELS)[number], number>>;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() validFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() validTo?: string;
  @ApiProperty({ description: 'Why these values: document, page, calculation' }) @IsString() @MinLength(10) rationale!: string;
  @ApiProperty({ type: [String], description: 'Engineering reference ids' }) @IsArray() @ArrayMinSize(1) @IsString({ each: true }) sourceReferenceIds!: string[];
}

export class ProposeSettingDto {
  @ApiProperty({ example: 'verification.post_telemetry_window_seconds' }) @IsString() settingKey!: string;
  @ApiProperty() @IsNumber() value!: number;
  @ApiProperty() @IsString() unit!: string;
  @ApiProperty() @IsString() @MinLength(10) rationale!: string;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @IsString({ each: true }) sourceReferenceIds!: string[];
}

export class RecordSpecificationDto {
  @ApiProperty({ example: 'final_filter.initial_dp' }) @IsString() fieldKey!: string;
  @ApiProperty({ description: 'number, string or boolean per the template field' })
  @ValidateIf(() => true)
  value!: number | string | boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() unit?: string;
  @ApiPropertyOptional({ description: 'Engineering reference the value was read from (required to verify)' }) @IsOptional() @IsString() sourceReferenceId?: string;
}

export const APPROVAL_SUBJECTS = ['LIMIT_SET', 'SETTING', 'SPECIFICATION'] as const;

export class DecideApprovalDto {
  @ApiProperty({ enum: APPROVAL_SUBJECTS }) @IsIn(APPROVAL_SUBJECTS) subjectType!: (typeof APPROVAL_SUBJECTS)[number];
  @ApiProperty() @IsString() subjectId!: string;
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

export { LIMIT_LEVELS };
