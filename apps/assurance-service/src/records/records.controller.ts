import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { RecordsService } from './records.service';
import { ReportService } from './report.service';

class IssueRecordDto {
  @ApiProperty() @IsString() recommendationId!: string;
}

@ApiTags('records')
@ApiBearerAuth()
@Controller('v1/records')
export class RecordsController {
  constructor(
    private readonly records: RecordsService,
    private readonly reports: ReportService,
  ) {}

  @Get()
  @ApiQuery({ name: 'assetId', required: false })
  list(@CurrentPrincipal() p: Principal, @Query('assetId') assetId?: string) {
    return this.records.list(p, assetId);
  }

  @Post()
  @Roles('MAINTENANCE_SUPERVISOR')
  issue(@CurrentPrincipal() p: Principal, @Body() dto: IssueRecordDto) {
    return this.records.issue(p, dto.recommendationId);
  }

  /** Record with its hash-chained history and an integrity check of that chain. */
  @Get(':id')
  detail(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.records.detail(p, id);
  }

  /** The verification report as it would be issued now (not stored), with its SHA-256. */
  @Get(':id/verification-report')
  previewReport(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.reports.preview(p, id);
  }

  /** Issues the verification report: stores its exact bytes (content-addressed) and records the hash. */
  @Post(':id/verification-report')
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER')
  issueReport(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.reports.issue(p, id);
  }

  @Get(':id/reports')
  listReports(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.reports.list(p, id);
  }
}

@ApiTags('records')
@ApiBearerAuth()
@Controller('v1/reports')
export class ReportsController {
  constructor(private readonly reports: ReportService) {}

  /** An issued report's exact bytes, checked against the recorded SHA-256 on every read. */
  @Get(':reportId/content')
  async content(@CurrentPrincipal() p: Principal, @Param('reportId') reportId: string, @Res() res: Response) {
    const { report, bytes } = await this.reports.content(p, reportId);
    const params = (report.parameters ?? {}) as { recordNumber?: string };
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-report-sha256', report.sha256);
    res.setHeader('content-disposition', `attachment; filename="verification-report-${(params.recordNumber ?? report.id).replace(/[^A-Za-z0-9-]/g, '')}-${report.sha256.slice(0, 12)}.json"`);
    res.end(bytes);
  }
}
