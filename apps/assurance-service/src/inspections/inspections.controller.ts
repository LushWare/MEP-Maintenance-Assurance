import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import {
  AnswerClarificationDto, ClarificationDto, EngineeringReviewDto, EvidenceUploadDto, FindingDto, FollowUpMeasurementDto, MeasurementDto, ResolveFindingDto, ReviewDto, SignOffDto, StepResponseDto, SyncBatchDto, TelemetryCaptureDto, WorkMarkDto,
} from './inspections.dto';
import { ClarificationsService } from './clarifications.service';
import { InspectionsService } from './inspections.service';
import { ReviewService } from './review.service';
import { VerificationService } from './verification.service';

const FIELD = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR'] as const;
const REVIEWERS = ['MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER'] as const;

@ApiTags('inspections')
@ApiBearerAuth()
@Controller('v1/records/:id')
export class InspectionsController {
  constructor(
    private readonly inspections: InspectionsService,
    private readonly review: ReviewService,
    private readonly verification: VerificationService,
    private readonly clarifications: ClarificationsService,
  ) {}

  /** Inspection form, current answers, evidence, findings and a live verification preview. */
  @Get('inspection')
  view(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.inspections.view(p, id);
  }

  @Post('inspection/start')
  @Roles(...FIELD)
  start(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.inspections.start(p, id);
  }

  @Post('inspection/responses')
  @Roles(...FIELD)
  respond(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: StepResponseDto) {
    return this.inspections.respond(p, id, dto);
  }

  @Post('inspection/measurements')
  @Roles(...FIELD)
  measure(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: MeasurementDto) {
    return this.inspections.measure(p, id, dto);
  }

  @Post('inspection/measurements/telemetry')
  @Roles(...FIELD)
  captureTelemetry(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: TelemetryCaptureDto) {
    return this.inspections.captureTelemetry(p, id, dto);
  }

  /** Phase 5: when the maintenance work itself started / was completed (pre before, post after). */
  @Post('inspection/work')
  @HttpCode(200)
  @Roles(...FIELD)
  markWork(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: WorkMarkDto) {
    return this.inspections.markWork(p, id, dto);
  }

  /** Phase 5: a follow-up observation of a post-maintenance measurement, after submission. */
  @Post('inspection/follow-up-measurements')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  followUp(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: FollowUpMeasurementDto) {
    return this.inspections.followUp(p, id, dto);
  }

  @Post('inspection/findings')
  @Roles(...FIELD)
  addFinding(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: FindingDto) {
    return this.inspections.addFinding(p, id, dto);
  }

  @Post('inspection/evidence')
  @Roles(...FIELD)
  addEvidence(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: EvidenceUploadDto) {
    return this.inspections.addEvidence(p, id, dto);
  }

  /** Applies what was captured offline on a device (answers, measurements, evidence), in capture order. */
  @Post('inspection/sync')
  @HttpCode(200)
  @Roles(...FIELD)
  sync(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: SyncBatchDto) {
    return this.inspections.sync(p, id, dto);
  }

  @Get('inspection/sync-batches')
  syncBatches(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.inspections.syncBatches(p, id);
  }

  @Post('inspection/sign-off')
  @Roles(...FIELD)
  signOff(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: SignOffDto) {
    return this.inspections.signOff(p, id, dto);
  }

  @Post('inspection/submit')
  @HttpCode(200)
  @Roles(...FIELD)
  submit(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.inspections.submit(p, id);
  }

  @Post('verification/review')
  @HttpCode(200)
  @Roles(...REVIEWERS)
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReviewDto) {
    return this.review.review(p, id, dto);
  }

  @Post('verification/evaluate')
  @HttpCode(200)
  @Roles(...REVIEWERS)
  evaluate(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.verification.reevaluate(p.companyId, id, 'RE_EVALUATION');
  }

  @Post('verification/engineering-review')
  @HttpCode(200)
  @Roles('HVAC_ENGINEER')
  engineeringReview(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: EngineeringReviewDto) {
    return this.review.engineeringReview(p, id, dto);
  }

  /** Questions reviewers asked about the submitted inspection, with the answers. */
  @Get('clarifications')
  listClarifications(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.clarifications.list(p, id);
  }

  /** Ask the people who performed the work a question, without returning it. Blocks verification until answered. */
  @Post('clarifications')
  @Roles(...REVIEWERS)
  requestClarification(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ClarificationDto) {
    return this.clarifications.request(p, id, dto);
  }

  @Post('clarifications/:clarificationId/answer')
  @HttpCode(200)
  @Roles(...FIELD)
  answerClarification(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('clarificationId') clarificationId: string, @Body() dto: AnswerClarificationDto) {
    return this.clarifications.answer(p, id, clarificationId, dto);
  }

  @Get('evaluations')
  evaluations(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.inspections.evaluations(p, id);
  }
}

@ApiTags('inspections')
@ApiBearerAuth()
@Controller('v1')
export class EvidenceController {
  constructor(private readonly inspections: InspectionsService) {}

  @Post('findings/:findingId/resolve')
  @HttpCode(200)
  @Roles(...REVIEWERS)
  resolve(@CurrentPrincipal() p: Principal, @Param('findingId') findingId: string, @Body() dto: ResolveFindingDto) {
    return this.inspections.resolveFinding(p, findingId, dto);
  }

  /** Evidence file, checked against its recorded SHA-256 on every read. */
  @Get('evidence/:evidenceId/content')
  async content(@CurrentPrincipal() p: Principal, @Param('evidenceId') evidenceId: string, @Res() res: Response) {
    const { item, bytes } = await this.inspections.evidenceContent(p, evidenceId);
    res.setHeader('content-type', item.mimeType);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('cache-control', 'private, max-age=300');
    res.setHeader('x-evidence-sha256', item.sha256);
    res.setHeader('content-disposition', `${item.mimeType.startsWith('image/') ? 'inline' : 'attachment'}; filename="${item.kind.toLowerCase()}-${item.id}${extOf(item.mimeType)}"`);
    res.end(bytes);
  }
}

function extOf(mime: string): string {
  return mime === 'image/jpeg' ? '.jpg' : mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : mime === 'application/pdf' ? '.pdf' : '.json';
}
