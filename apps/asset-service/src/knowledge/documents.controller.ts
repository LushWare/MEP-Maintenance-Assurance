import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import type { Response } from 'express';
import { CreateDocumentDto, DecisionDto, DocumentFileDto, DocumentMetadataDto, ListDocumentsQuery, ReasonDto } from './knowledge.dto';
import { DocumentsService } from './documents.service';

/** Controlled engineering documents (OEM manuals, datasheets, standards, SOPs, reports). */
@ApiTags('documents')
@ApiBearerAuth()
@Controller('v1/documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  list(@CurrentPrincipal() p: Principal, @Query() q: ListDocumentsQuery) {
    return this.documents.list(p, q);
  }

  @Get(':id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.documents.get(p, id);
  }

  /** Create a document record, optionally with its first file (base64, at most 20 MB). */
  @Post()
  @Roles('HVAC_ENGINEER')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreateDocumentDto) {
    return this.documents.create(p, dto);
  }

  @Patch(':id')
  @Roles('HVAC_ENGINEER')
  update(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DocumentMetadataDto) {
    return this.documents.update(p, id, dto);
  }

  /** Upload a new file version. It is reviewed on its own; the approved version stays in force until then. */
  @Post(':id/versions')
  @Roles('HVAC_ENGINEER')
  upload(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DocumentFileDto) {
    return this.documents.upload(p, id, dto);
  }

  @Delete(':id/versions/:versionId')
  @Roles('HVAC_ENGINEER')
  withdrawVersion(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('versionId') versionId: string) {
    return this.documents.withdrawVersion(p, id, versionId);
  }

  @Post(':id/submit')
  @Roles('HVAC_ENGINEER')
  submit(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.documents.submit(p, id);
  }

  @Post(':id/decision')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DecisionDto) {
    return this.documents.decide(p, id, dto.decision, dto.comment);
  }

  @Post(':id/archive')
  @Roles('HVAC_ENGINEER')
  archive(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.documents.archive(p, id, dto.reason);
  }

  @Get(':id/versions/:versionId/text')
  text(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('versionId') versionId: string) {
    return this.documents.text(p, id, versionId);
  }

  /** The file, checked against its recorded SHA-256 on every read. */
  @Get(':id/versions/:versionId/content')
  async content(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('versionId') versionId: string, @Res() res: Response) {
    const { version, bytes } = await this.documents.content(p, id, versionId);
    const inline = version.mimeType.startsWith('image/') || version.mimeType === 'application/pdf' || version.mimeType.startsWith('text/');
    res.setHeader('content-type', version.mimeType.startsWith('text/') ? `${version.mimeType}; charset=utf-8` : version.mimeType);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('cache-control', 'private, max-age=300');
    res.setHeader('x-document-sha256', version.sha256);
    res.setHeader('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(version.fileName)}`);
    res.end(bytes);
  }
}
