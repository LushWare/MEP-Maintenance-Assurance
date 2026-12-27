import { Controller, Get, Inject, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { checkProcedureReadiness, renderInspectionForm, type EngineeringContext } from '@tscrm/assurance-core';
import { CurrentPrincipal, SERVICE_CONFIG, ServiceClient, type Principal, type ServiceConfig } from '@tscrm/service-kit';
import { ContentResolver } from '../content-resolver';

@ApiTags('readiness')
@ApiBearerAuth()
@Controller('v1/assets/:assetId/procedures/:procedureKey')
export class ReadinessController {
  constructor(
    private readonly content: ContentResolver,
    private readonly client: ServiceClient,
    @Inject(SERVICE_CONFIG) private readonly cfg: ServiceConfig,
  ) {}

  /**
   * Can this procedure be issued for this asset now? Lists every missing or unapproved OEM value,
   * limit and setting it depends on: work is not issued on unconfigured engineering values.
   */
  @Get('readiness')
  async readiness(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Param('procedureKey') procedureKey: string) {
    const proc = await this.content.procedure(p.companyId, procedureKey);
    const ctx = await this.client.call<EngineeringContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/engineering-context`, { companyId: p.companyId });
    const strict = checkProcedureReadiness(proc.document, ctx, new Date().toISOString());
    const simulation = this.cfg.allowDraftSimulation ? checkProcedureReadiness(proc.document, ctx, new Date().toISOString(), { allowUnapprovedProcedure: true }) : null;
    return {
      assetId,
      procedure: { key: procedureKey, version: proc.version, status: proc.status, versionId: proc.id },
      issuable: strict.issuable,
      issuableInSimulation: simulation?.issuable ?? false,
      gaps: strict.gaps,
    };
  }

  /** The inspection form this asset would get (configuration conditions applied). */
  @Get('form')
  async form(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string, @Param('procedureKey') procedureKey: string) {
    const proc = await this.content.procedure(p.companyId, procedureKey);
    const ctx = await this.client.call<EngineeringContext>('asset-service', `/v1/internal/assets/${encodeURIComponent(assetId)}/engineering-context`, { companyId: p.companyId });
    const sections = renderInspectionForm(proc.document, ctx.configuration);
    return { procedure: { key: procedureKey, version: proc.version, status: proc.status }, sections, steps: sections.reduce((n, s) => n + s.steps.length, 0) };
  }
}
