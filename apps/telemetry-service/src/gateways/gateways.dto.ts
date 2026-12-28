import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

export class ProvisionGatewayDto {
  @ApiProperty() @IsString() facilityId!: string;
  @ApiProperty({ example: 'GW-0001' }) @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,79}$/) serialNumber!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @ApiPropertyOptional({ description: 'Also create the gateway account on the MQTT broker (same credential as HTTPS)' })
  @IsOptional() @IsBoolean() mqtt?: boolean;
}

export const DATA_POINT_SOURCES = ['SENSOR', 'BMS', 'VFD', 'METER', 'DERIVED'] as const;
export const VALUE_TYPES = ['NUMBER', 'BOOLEAN', 'STRING'] as const;

export class CreateDataPointDto {
  @ApiProperty({ example: 'AHU-01/final_filter_dp', description: 'Gateway-local channel id used in telemetry batches' })
  @IsString() @MinLength(1) @MaxLength(160) externalRef!: string;
  @ApiProperty({ enum: DATA_POINT_SOURCES }) @IsIn(DATA_POINT_SOURCES) source!: (typeof DATA_POINT_SOURCES)[number];
  @ApiProperty({ enum: VALUE_TYPES }) @IsIn(VALUE_TYPES) valueType!: (typeof VALUE_TYPES)[number];
  @ApiProperty({ description: 'Canonical unit of the reading, must equal the mapped parameter unit' }) @IsString() unit!: string;
  @ApiPropertyOptional({ description: "Sensor's physical measurement range (from its datasheet)" }) @IsOptional() @IsNumber() measurementRangeMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() measurementRangeMax?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) samplingIntervalSeconds?: number;
  @ApiProperty({ description: 'No reading for this long = stale (data-acquisition setting, chosen per point)' }) @IsInt() @Min(1) staleAfterSeconds!: number;
}

export class CreateMappingDto {
  @ApiProperty() @IsString() assetId!: string;
  @ApiProperty({ example: 'ahu.final_filter.dp' }) @IsString() parameterKey!: string;
  @ApiPropertyOptional({ description: 'Template sensor slot key' }) @IsOptional() @IsString() sensorSlotKey?: string;
}
