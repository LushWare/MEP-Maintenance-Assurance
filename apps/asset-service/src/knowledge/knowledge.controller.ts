import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { AddLinkDto, AddSourceDto, AskDto, ContextQuery, CreateKnowledgeItemDto, DecisionDto, ListKnowledgeQuery, ReasonDto, SearchQuery, UpdateKnowledgeItemDto } from './knowledge.dto';
import { AnswerService } from './answer.service';
import { KnowledgeService } from './knowledge.service';
import { RetrievalService } from './retrieval.service';

/**
 * Engineering knowledge. Every signed-in role reads (technicians and supervisors included);
 * HVAC engineers author, and a different HVAC engineer approves.
 */
@ApiTags('knowledge')
@ApiBearerAuth()
@Controller('v1/knowledge')
export class KnowledgeController {
  constructor(
    private readonly knowledge: KnowledgeService,
    private readonly retrieval: RetrievalService,
    private readonly answers: AnswerService,
  ) {}

  @Get()
  list(@CurrentPrincipal() p: Principal, @Query() q: ListKnowledgeQuery) {
    return this.knowledge.list(p, q);
  }

  @Get('overview')
  overview(@CurrentPrincipal() p: Principal) {
    return this.knowledge.overview(p);
  }

  /** Structured and full-text search. Approved only unless includeDrafts=true (drafts labelled). */
  @Get('search')
  search(@CurrentPrincipal() p: Principal, @Query() q: SearchQuery) {
    return this.retrieval.search(p, q);
  }

  /** What is known for an equipment type (and component, parameter or subject key): approved items, the relationship chain, documents and gaps. */
  @Get('context')
  context(@CurrentPrincipal() p: Principal, @Query() q: ContextQuery) {
    return this.retrieval.context(p, q);
  }

  /**
   * Ask a question of APPROVED knowledge. Every statement of the answer cites the approved
   * passage it rests on; with nothing approved, nothing is answered. Logged (append-only).
   */
  @Post('ask')
  @HttpCode(200)
  ask(@CurrentPrincipal() p: Principal, @Body() dto: AskDto) {
    return this.answers.ask(p, dto);
  }

  /** Recent questions: your own, or everyone's for an HVAC engineer (to see where knowledge is missing). */
  @Get('answers')
  answerHistory(@CurrentPrincipal() p: Principal) {
    return this.answers.history(p);
  }

  @Get(':id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.knowledge.get(p, id);
  }

  @Post()
  @Roles('HVAC_ENGINEER')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreateKnowledgeItemDto) {
    return this.knowledge.create(p, dto);
  }

  @Patch(':id')
  @Roles('HVAC_ENGINEER')
  update(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: UpdateKnowledgeItemDto) {
    return this.knowledge.update(p, id, dto);
  }

  @Post(':id/sources')
  @Roles('HVAC_ENGINEER')
  addSource(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AddSourceDto) {
    return this.knowledge.addSource(p, id, dto);
  }

  @Delete(':id/sources/:sourceId')
  @Roles('HVAC_ENGINEER')
  removeSource(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('sourceId') sourceId: string) {
    return this.knowledge.removeSource(p, id, sourceId);
  }

  @Post(':id/links')
  @Roles('HVAC_ENGINEER')
  addLink(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: AddLinkDto) {
    return this.knowledge.addLink(p, id, dto);
  }

  @Delete(':id/links/:linkId')
  @Roles('HVAC_ENGINEER')
  removeLink(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('linkId') linkId: string) {
    return this.knowledge.removeLink(p, id, linkId);
  }

  @Post(':id/submit')
  @Roles('HVAC_ENGINEER')
  submit(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.knowledge.submit(p, id);
  }

  @Post(':id/withdraw')
  @Roles('HVAC_ENGINEER')
  withdraw(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.knowledge.withdraw(p, id);
  }

  /** Approve or reject. Must be a different engineer than the author and the submitter. */
  @Post(':id/decision')
  @Roles('HVAC_ENGINEER')
  decide(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DecisionDto) {
    return this.knowledge.decide(p, id, dto.decision, dto.comment);
  }

  @Post(':id/versions')
  @Roles('HVAC_ENGINEER')
  newVersion(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.knowledge.newVersion(p, id);
  }

  @Post(':id/archive')
  @Roles('HVAC_ENGINEER')
  archive(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.knowledge.archive(p, id, dto.reason);
  }

  @Post(':id/review')
  @Roles('HVAC_ENGINEER')
  confirmReviewed(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.knowledge.confirmReviewed(p, id, dto.reason);
  }

  /** Copy a platform item into this organisation as a DRAFT to cite sources and approve. */
  @Post(':id/adopt')
  @Roles('HVAC_ENGINEER')
  adopt(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.knowledge.adopt(p, id);
  }
}
