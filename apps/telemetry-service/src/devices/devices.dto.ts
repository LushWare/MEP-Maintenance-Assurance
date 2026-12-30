import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export const DEVICE_KINDS = ['TRANSMITTER', 'VIBRATION_TRANSMITTER', 'CURRENT_TRANSDUCER', 'VFD', 'ENERGY_METER', 'FLOW_METER', 'BMS_CONTROLLER', 'OTHER'] as const;
export const FIELD_PROTOCOLS = ['MODBUS_RTU', 'MODBUS_TCP', 'BACNET_IP', 'BACNET_MSTP', 'ANALOG_4_20MA', 'DIGITAL_IO', 'OTHER'] as const;
export const DEVICE_STATUSES = ['PLANNED', 'INSTALLED', 'COMMISSIONED', 'FAULTY', 'REMOVED'] as const;
export const ACCURACY_BASES = ['ABSOLUTE', 'PERCENT_OF_READING', 'PERCENT_OF_SPAN'] as const;

/** Accuracy exactly as the datasheet states it. Never defaulted (ADR-095). */
export class StatedAccuracyDto {
  @ApiProperty({ description: 'Stated accuracy value, e.g. 1 for ±1 %' }) @IsNumber() @Min(0) value!: number;
  @ApiProperty({ enum: ACCURACY_BASES }) @IsIn(ACCURACY_BASES) basis!: (typeof ACCURACY_BASES)[number];
  @ApiPropertyOptional({ description: 'Unit of an ABSOLUTE accuracy (defaults to the data point unit)' }) @IsOptional() @IsString() @MaxLength(20) unit?: string;
  @ApiProperty({ description: 'Where it is stated, e.g. "datasheet rev C, table 2"' }) @IsString() @MinLength(3) @MaxLength(300) source!: string;
}

export class CreateDeviceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() gatewayId?: string;
  @ApiProperty({ enum: DEVICE_KINDS }) @IsIn(DEVICE_KINDS) kind!: (typeof DEVICE_KINDS)[number];
  @ApiProperty({ enum: FIELD_PROTOCOLS }) @IsIn(FIELD_PROTOCOLS) protocol!: (typeof FIELD_PROTOCOLS)[number];
  @ApiPropertyOptional({ description: 'Field address, e.g. "rtu1/11", "10.20.0.31:502", a BACnet instance' }) @IsOptional() @IsString() @MaxLength(120) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) manufacturer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) model?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) serialNumber?: string;
  @ApiPropertyOptional({ type: StatedAccuracyDto }) @IsOptional() @ValidateNested() @Type(() => StatedAccuracyDto) accuracy?: StatedAccuracyDto;
  @ApiPropertyOptional({ description: 'Engineering reference (datasheet) id or document locator' }) @IsOptional() @IsString() @MaxLength(200) datasheetRef?: string;
}

export class UpdateDeviceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() gatewayId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) manufacturer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) model?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) serialNumber?: string;
  @ApiPropertyOptional({ type: StatedAccuracyDto }) @IsOptional() @ValidateNested() @Type(() => StatedAccuracyDto) accuracy?: StatedAccuracyDto;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) datasheetRef?: string;
  @ApiPropertyOptional({ enum: DEVICE_STATUSES }) @IsOptional() @IsIn(DEVICE_STATUSES) status?: (typeof DEVICE_STATUSES)[number];
  @ApiPropertyOptional() @IsOptional() @IsDateString() installedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) installationNotes?: string;
}

export class DataPointDetailsDto {
  @ApiPropertyOptional({ description: 'The field device that produces this point' }) @IsOptional() @IsString() deviceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(3) @MaxLength(300) installationLocation?: string;
  @ApiPropertyOptional({ example: 'differential pressure' }) @IsOptional() @IsString() @MinLength(3) @MaxLength(120) measurementType?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() measurementRangeMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() measurementRangeMax?: number;
}

export class CreateCalibrationDto {
  @ApiProperty() @IsString() dataPointId!: string;
  @ApiProperty() @IsDateString() calibratedAt!: string;
  @ApiProperty({ description: 'When the next calibration is due (from the calibration procedure or certificate)' }) @IsDateString() dueAt!: string;
  @ApiProperty({ example: 'Two-point comparison against a reference manometer' }) @IsString() @MinLength(5) @MaxLength(300) method!: string;
  @ApiProperty({ enum: ['PASS', 'ADJUSTED', 'FAIL'] }) @IsIn(['PASS', 'ADJUSTED', 'FAIL']) result!: 'PASS' | 'ADJUSTED' | 'FAIL';
  @ApiPropertyOptional() @IsOptional() @IsObject() asFound?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsObject() asLeft?: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'Certificate evidence id or document locator' }) @IsOptional() @IsString() @MaxLength(200) certificateEvidenceId?: string;
}

export class ReferenceInstrumentDto {
  @ApiProperty() @IsString() @MinLength(2) kind!: string;
  @ApiProperty() @IsString() @MinLength(1) serialNumber!: string;
  @ApiProperty({ description: 'From the instrument calibration certificate' }) @IsDateString() calibrationValidUntil!: string;
  @ApiProperty({ description: 'Stated uncertainty of the instrument, from its certificate' }) @IsNumber() @Min(0) uncertainty!: number;
  @ApiPropertyOptional({ description: 'Unit of the uncertainty (defaults to the reference unit)' }) @IsOptional() @IsString() uncertaintyUnit?: string;
}

export class ReferenceReadingDto {
  @ApiProperty() @IsNumber() value!: number;
  @ApiProperty() @IsString() unit!: string;
  @ApiProperty() @IsDateString() measuredAt!: string;
  @ApiProperty({ type: ReferenceInstrumentDto }) @ValidateNested() @Type(() => ReferenceInstrumentDto) instrument!: ReferenceInstrumentDto;
}

export class EvidenceRefDto {
  @ApiProperty({ example: 'PHOTO' }) @IsIn(['PHOTO', 'CERTIFICATE', 'SIGNED_SHEET', 'DOCUMENT', 'OTHER']) kind!: string;
  @ApiProperty({ description: 'Evidence or document id / locator' }) @IsString() @MinLength(3) @MaxLength(300) ref!: string;
}

export class CommissionDataPointDto {
  @ApiPropertyOptional({ type: ReferenceReadingDto }) @IsOptional() @ValidateNested() @Type(() => ReferenceReadingDto) reference?: ReferenceReadingDto;
  @ApiPropertyOptional({ description: 'Telemetry window ending now; defaults to the point stale-after time' }) @IsOptional() @IsInt() @Min(10) @Max(86_400) windowSeconds?: number;
  @ApiPropertyOptional({ type: [EvidenceRefDto] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => EvidenceRefDto) evidence?: EvidenceRefDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class VerifyCommissioningDto {
  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] }) @IsIn(['ACCEPTED', 'REJECTED']) decision!: 'ACCEPTED' | 'REJECTED';
  @ApiPropertyOptional({ description: 'Required (10+ characters) for a rejection' }) @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
