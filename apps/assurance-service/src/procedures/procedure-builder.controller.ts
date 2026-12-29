import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { ProcedureBuilderService } from './procedure-builder.service';

class CreateProcedureDto {
  @ApiProperty({ example: 'AHU.PROC.COIL_CLEAN' }) @IsString() @Matches(/^[A-Z][A-Z0-9_]*(\.[A-Z0-9_]+)*$/) @MaxLength(100) procedureKey!: string;
  @ApiProperty() @IsString() @MinLength(5) @MaxLength(200) title!: string;
  @ApiProperty() @IsString() @MinLength(10) @MaxLength(2000) objective!: string;
  @ApiProperty({ example: 'AHU' }) @IsString() @Matches(/^[A-Z][A-Z0-9_]*$/) equipmentType!: string;
  @ApiProperty({ type: [String] }) @IsString({ each: true }) @ArrayMinSize(1) @ArrayMaxSize(20) requirementKeys!: string[];
}

class SaveVersionDto {
  @ApiProperty({ description: 'The whole procedure document (maintenance-procedure.schema.json).' }) @IsObject() document!: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) changeNote?: string;
}

class SubmitDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) changeNote?: string;
}

class DecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

/** Procedure builder (doc 24). Reads are open to every role; changes are for HVAC engineers. */
@ApiTags('procedure-builder')
@ApiBearerAuth()
@Controller('v1')
export class ProcedureBuilderController {
  constructor(private readonly builder: ProcedureBuilderService) {}

  @Get('procedure-builder')
  list(@CurrentPrincipal() p: Principal) {
    return this.builder.list(p);
  }

  @Post('procedures')
  @Roles('HVAC_ENGINEER')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreateProcedureDto) {
    return this.builder.create(p, dto);
  }

  @Post('procedures/:key/adopt')
  @Roles('HVAC_ENGINEER')
  adopt(@CurrentPrincipal() p: Principal, @Param('key') key: string) {
    return this.builder.adopt(p, key);
  }

  @Post('procedures/:key/versions')
  @Roles('HVAC_ENGINEER')
  newVersion(@CurrentPrincipal() p: Principal, @Param('key') key: string) {
    return this.builder.newVersion(p, key);
  }

  @Get('procedure-versions/compare')
  @ApiQuery({ name: 'from' })
  @ApiQuery({ name: 'to' })
  compare(@CurrentPrincipal() p: Principal, @Query('from') from: string, @Query('to') to: string) {
    return this.builder.compare(p, from, to);
  }

  @Get('procedure-versions/:id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.builder.get(p, id);
  }

  @Get('procedure-versions/:id/preview')
  @ApiQuery({ name: 'assetId', required: false })
  @ApiQuery({ name: 'configuration', required: false, description: 'JSON object of configuration option values' })
  preview(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Query('assetId') assetId?: string, @Query('configuration') configuration?: string) {
    return this.builder.preview(p, id, { assetId, configuration });
  }

  @Put('procedure-versions/:id')
  @Roles('HVAC_ENGINEER')
  save(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: SaveVersionDto) {
    return this.builder.save(p, id, dto);
  }

  @Post('procedure-versions/:id/submit')
  @Roles('HVAC_ENGINEER')
  submit(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: SubmitDto) {
    return this.builder.submit(p, id, dto.changeNote);
  }

  @Post('procedure-versions/:id/withdraw')
  @Roles('HVAC_ENGINEER')
  withdraw(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.builder.withdraw(p, id);
  }

  @Post('procedure-versions/:id/decision')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DecisionDto) {
    return this.builder.decide(p, id, dto.decision, dto.comment);
  }

  @Delete('procedure-versions/:id')
  @Roles('HVAC_ENGINEER')
  remove(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.builder.remove(p, id);
  }
}
