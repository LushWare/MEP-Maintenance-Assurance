import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsIn, IsISO8601, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateAssetDto {
  @ApiProperty() @IsString() facilityId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() buildingId?: string;
  @ApiProperty({ description: 'Equipment id in the FSM (crm.equipment.id). The FSM stays the system of record for the equipment register.' })
  @IsString() @MinLength(1) fsmEquipmentId!: string;
  @ApiProperty({ example: 'AHU-01' }) @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9_./-]{0,39}$/) assetTag!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @ApiProperty({ example: 'AHU.CHW.DRAW_THROUGH' }) @IsString() templateKey!: string;
  @ApiProperty({ example: '0.1.0' }) @IsString() templateVersion!: string;
  @ApiPropertyOptional({ example: { fan_drive: 'BELT' } }) @IsOptional() @IsObject() configuration?: Record<string, string>;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) excludeComponents?: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() componentLabels?: Record<string, string>;
  @ApiPropertyOptional({ enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] }) @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) criticality?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  @ApiPropertyOptional() @IsOptional() @IsISO8601() commissionedAt?: string;
}

export class SetMonitoringDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
}
