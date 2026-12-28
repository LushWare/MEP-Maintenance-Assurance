import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Min, ValidateIf } from 'class-validator';

export class StepResponseDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty() @IsBoolean() completed!: boolean;
  /** Selected option value (SELECTION) or free text (TEXT). */
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) value?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
  /** Client-generated id, so a retried or replayed submission is recorded once. */
  @ApiProperty() @IsUUID() clientMutationId!: string;
}

export const MANUAL_METHODS = ['MANUAL_INSTRUMENT', 'BMS_READING', 'VFD_READING'] as const;

export class MeasurementDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty() @IsNumber({ allowNaN: false, allowInfinity: false }) value!: number;
  @ApiProperty({ description: 'Must equal the unit the procedure step specifies' }) @IsString() unit!: string;
  @ApiPropertyOptional({ description: 'Expanded measurement uncertainty, same unit' }) @IsOptional() @IsNumber() @Min(0) uncertainty?: number;
  @ApiProperty({ enum: MANUAL_METHODS }) @IsIn(MANUAL_METHODS) method!: (typeof MANUAL_METHODS)[number];
  @ApiPropertyOptional() @IsOptional() @IsDateString() measuredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() operatingConditionConfirmed?: boolean;
  @ApiProperty() @IsUUID() clientMutationId!: string;
}

export class TelemetryCaptureDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() operatingConditionConfirmed?: boolean;
  @ApiProperty() @IsUUID() clientMutationId!: string;
}

export const DEFECT_LEVELS = ['MINOR', 'MAJOR', 'CRITICAL'] as const;

export class FindingDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty({ enum: DEFECT_LEVELS }) @IsIn(DEFECT_LEVELS) defect!: (typeof DEFECT_LEVELS)[number];
  @ApiProperty() @IsString() @Length(3, 2000) description!: string;
}

export class ResolveFindingDto {
  @ApiProperty({ description: 'What was done about the finding' }) @IsString() @Length(10, 2000) note!: string;
}

export class EvidenceUploadDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty({ enum: ['PHOTO', 'DOCUMENT'] }) @IsIn(['PHOTO', 'DOCUMENT']) kind!: 'PHOTO' | 'DOCUMENT';
  @ApiProperty() @IsString() mimeType!: string;
  @ApiProperty({ description: 'File content, base64' }) @IsString() contentBase64!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() capturedAt?: string;
}

export class SignOffDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty({ description: 'The signer confirms the statement shown to them' }) @IsBoolean() confirm!: boolean;
}

export const REVIEW_DECISIONS = ['VERIFY', 'REJECT', 'RETURN'] as const;

export class ReviewDto {
  @ApiProperty({ enum: REVIEW_DECISIONS }) @IsIn(REVIEW_DECISIONS) decision!: (typeof REVIEW_DECISIONS)[number];
  @ApiPropertyOptional({ description: 'Required to reject or return' })
  @ValidateIf((o: ReviewDto) => o.decision !== 'VERIFY' || o.note !== undefined)
  @IsString()
  @Length(10, 2000)
  note?: string;
}

export const ENGINEERING_RESOLUTIONS = ['CONFIRM', 'SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL'] as const;

export class EngineeringReviewDto {
  /** CONFIRM accepts the engine's outcome; the others resolve an INCONCLUSIVE outcome. */
  @ApiProperty({ enum: ENGINEERING_RESOLUTIONS }) @IsIn(ENGINEERING_RESOLUTIONS) resolution!: (typeof ENGINEERING_RESOLUTIONS)[number];
  @ApiProperty() @IsString() @Length(20, 4000) justification!: string;
}
