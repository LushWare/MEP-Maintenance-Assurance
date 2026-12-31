import { Module } from '@nestjs/common';
import { ServiceKitModule } from '@tscrm/service-kit';
import { AssetsController } from './assets/assets.controller';
import { AssetsService } from './assets/assets.service';
import { AuditService } from './audit.service';
import { CatalogueSync } from './catalogue/catalogue.sync';
import { TemplatesController } from './catalogue/templates.controller';
import { EngineeringController } from './engineering/engineering.controller';
import { AssetEventsController, AssetEventsService } from './events/asset-events';
import { EngineeringService } from './engineering/engineering.service';
import { ContextController, ContextInternalController } from './context/context.controller';
import { ContextService } from './context/context.service';
import { FacilitiesController } from './facilities/facilities.controller';
import { OrganizationsController } from './organizations/organizations.controller';
import { InternalController } from './internal/internal.controller';
import { DocumentsController } from './knowledge/documents.controller';
import { DocumentsService } from './knowledge/documents.service';
import { KnowledgeCatalogueSync } from './knowledge/knowledge-catalogue.sync';
import { KnowledgeController } from './knowledge/knowledge.controller';
import { KnowledgeService } from './knowledge/knowledge.service';
import { RetrievalService } from './knowledge/retrieval.service';
import { AnswerModel } from './knowledge/answer-model';
import { AnswerService } from './knowledge/answer.service';
import { VocabularyService } from './knowledge/vocabulary.service';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'asset-service' })],
  controllers: [TemplatesController, OrganizationsController, FacilitiesController, AssetsController, AssetEventsController, EngineeringController, KnowledgeController, DocumentsController, InternalController, ContextController, ContextInternalController],
  providers: [CatalogueSync, KnowledgeCatalogueSync, AssetsService, AssetEventsService, EngineeringService, AuditService, VocabularyService, KnowledgeService, DocumentsService, RetrievalService, AnswerModel, AnswerService, ContextService],
})
export class AppModule {}
