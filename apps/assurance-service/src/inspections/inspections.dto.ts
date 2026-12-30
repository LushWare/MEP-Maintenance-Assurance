import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Min, ValidateIf, ValidateNested,
} from 'class-validator';

export class StepResponseDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty() @IsBoolean() completed!: boolean;
  /** Selected option (SELECTION), date (DATE), scanned code (SCAN) or free text (TEXT). */
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) value?: string;
  /** Chosen options (MULTI_SELECT). */
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @Length(1, 200, { each: true }) values?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
  /** Client-generated id, so a retried or replayed submission is recorded once. */
  @ApiProperty() @IsUUID() clientMutationId!: string;
}

export const MANUAL_METHODS = ['MANUAL_INSTRUMENT', 'BMS_READING', 'VFD_READING'] as const;

export const OPERATING_STATES = ['RUNNING', 'STARTING', 'STOPPING', 'STOPPED', 'STANDBY', 'MAINTENANCE', 'UNKNOWN'] as const;
export const DATA_QUALITIES = ['GOOD', 'UNCERTAIN', 'BAD'] as const;

/** Phase 5 provenance of a measurement (brief §10.1). Every field is optional and stated, never guessed. */
export class MeasurementProvenanceDto {
  @ApiPropertyOptional({ description: 'Asset component measured (asset_components.id)' }) @IsOptional() @IsUUID() componentId?: string;
  @ApiPropertyOptional({ description: 'Where exactly it was measured, e.g. "filter bank inlet/outlet taps"' }) @IsOptional() @IsString() @Length(1, 200) measurementLocation?: string;
  @ApiPropertyOptional({ enum: OPERATING_STATES }) @IsOptional() @IsIn(OPERATING_STATES) operatingState?: (typeof OPERATING_STATES)[number];
  @ApiPropertyOptional({ description: 'Other operating conditions (speed, load, mode, outdoor conditions)' }) @IsOptional() @IsObject() operatingConditions?: Record<string, unknown>;
  @ApiPropertyOptional({ enum: DATA_QUALITIES, description: 'Quality of the reading as the technician judges it' }) @IsOptional() @IsIn(DATA_QUALITIES) dataQuality?: (typeof DATA_QUALITIES)[number];
  @ApiPropertyOptional({ description: 'Measurement instrument (its calibration is recorded with the value)' }) @IsOptional() @IsUUID() instrumentId?: string;
  @ApiPropertyOptional({ description: 'Evidence item (photo of the display) supporting the value' }) @IsOptional() @IsUUID() evidenceItemId?: string;
}

export class MeasurementDto extends MeasurementProvenanceDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty() @IsNumber({ allowNaN: false, allowInfinity: false }) value!: number;
  @ApiProperty({ description: 'Must equal the unit the procedure step specifies' }) @IsString() unit!: string;
  @ApiPropertyOptional({ description: 'Expanded measurement uncertainty, same unit' }) @IsOptional() @IsNumber() @Min(0) uncertainty?: number;
  @ApiProperty({ enum: MANUAL_METHODS }) @IsIn(MANUAL_METHODS) method!: (typeof MANUAL_METHODS)[number];
  @ApiPropertyOptional() @IsOptional() @IsDateString() measuredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() operatingConditionConfirmed?: boolean;
  @ApiProperty() @IsUUID() clientMutationId!: string;
}

export class TelemetryCaptureDto extends MeasurementProvenanceDto {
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
  /** Client-generated id, so a retried upload is stored once (required for offline sync). */
  @ApiPropertyOptional() @IsOptional() @IsUUID() clientMutationId?: string;
}

export const SYNC_ITEM_TYPES = ['RESPONSE', 'MEASUREMENT', 'EVIDENCE'] as const;
export type SyncItemType = (typeof SYNC_ITEM_TYPES)[number];

/**
 * One thing captured offline. `payload` is the body the online endpoint takes (a step response,
 * a measurement or an evidence upload, without clientMutationId) and is validated as such.
 */
export class SyncItemDto {
  @ApiProperty({ enum: SYNC_ITEM_TYPES }) @IsIn(SYNC_ITEM_TYPES) type!: SyncItemType;
  @ApiProperty() @IsUUID() clientMutationId!: string;
  @ApiProperty({ description: 'Device time of capture' }) @IsDateString() capturedAt!: string;
  @ApiProperty({ type: Object }) @IsObject() payload!: Record<string, unknown>;
}

export class SyncBatchDto {
  /** Client-generated: a batch sent again (lost response) is answered with the stored results. */
  @ApiProperty() @IsUUID() clientBatchId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 120) deviceId?: string;
  @ApiProperty({ type: [SyncItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => SyncItemDto) items!: SyncItemDto[];
}

export class SignOffDto {
  @ApiProperty() @IsString() @Length(1, 120) stepKey!: string;
  @ApiProperty({ description: 'The signer confirms the statement shown to them' }) @IsBoolean() confirm!: boolean;
}

export const REVIEW_DECISIONS = ['VERIFY', 'REJECT', 'RETURN'] as const;

export class ClarificationDto {
  @ApiProperty({ description: 'What the reviewer needs to know (10-2000 characters)' }) @IsString() @Length(10, 2000) question!: string;
  @ApiPropertyOptional({ description: 'The step the question is about' }) @IsOptional() @IsString() @Length(1, 120) stepKey?: string;
}

export class AnswerClarificationDto {
  @ApiProperty({ description: 'The answer (2-4000 characters)' }) @IsString() @Length(2, 4000) answer!: string;
}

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

/** Phase 5: a follow-up observation of a post-maintenance measurement, after the visit. */
export class FollowUpMeasurementDto extends MeasurementProvenanceDto {
  @ApiProperty({ description: 'The POST measurement step this observation follows up' }) @IsString() @Length(1, 120) stepKey!: string;
  @ApiPropertyOptional({ description: 'Read the value from telemetry (mean of GOOD samples over the step window) instead of entering it' }) @IsOptional() @IsBoolean() fromTelemetry?: boolean;
  @ApiPropertyOptional() @ValidateIf((o: FollowUpMeasurementDto) => !o.fromTelemetry) @IsNumber({ allowNaN: false, allowInfinity: false }) value?: number;
  @ApiPropertyOptional() @ValidateIf((o: FollowUpMeasurementDto) => !o.fromTelemetry) @IsString() unit?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) uncertainty?: number;
  @ApiPropertyOptional({ enum: MANUAL_METHODS }) @ValidateIf((o: FollowUpMeasurementDto) => !o.fromTelemetry) @IsIn(MANUAL_METHODS) method?: (typeof MANUAL_METHODS)[number];
  @ApiPropertyOptional() @IsOptional() @IsDateString() measuredAt?: string;
  @ApiPropertyOptional({ description: 'The measurement request (assurance decision) this answers' }) @IsOptional() @IsUUID() requestDecisionId?: string;
  @ApiProperty() @IsUUID() clientMutationId!: string;
}

export class WorkMarkDto {
  @ApiProperty({ enum: ['STARTED', 'COMPLETED'] }) @IsIn(['STARTED', 'COMPLETED']) mark!: 'STARTED' | 'COMPLETED';
  @ApiPropertyOptional({ description: 'Device time; defaults to now' }) @IsOptional() @IsDateString() at?: string;
}
