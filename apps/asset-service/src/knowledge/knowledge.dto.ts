import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KNOWLEDGE_CATEGORIES, KNOWLEDGE_NODE_TYPES, KNOWLEDGE_RELATIONS, type KnowledgeCategory, type KnowledgeNodeType, type KnowledgeRelation } from '@tscrm/assurance-contracts';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUrl, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { KNOWLEDGE_KINDS } from '../engineering/engineering.dto';
import { DOCUMENT_MIME_TYPES } from './document-files';

const UPPER_KEY = /^[A-Z][A-Z0-9_]*(\.[A-Z0-9_]+)*$/;
const EQUIPMENT_TYPE = /^[A-Z][A-Z0-9_]*$/;
const PARAMETER_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
const bool = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';

export class UpdateKnowledgeItemDto {
  @ApiPropertyOptional({ enum: KNOWLEDGE_CATEGORIES }) @IsOptional() @IsIn(KNOWLEDGE_CATEGORIES) category?: KnowledgeCategory;
  @ApiPropertyOptional({ enum: KNOWLEDGE_KINDS, description: 'Document type of a narrative excerpt (optional)' }) @IsOptional() @IsIn(KNOWLEDGE_KINDS) kind?: (typeof KNOWLEDGE_KINDS)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(3) @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) summary?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20000) body?: string;
  @ApiPropertyOptional({ type: [String], example: ['AHU'] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @Matches(EQUIPMENT_TYPE, { each: true }) equipmentTypes?: string[];
  @ApiPropertyOptional({ type: [String], example: ['FILTER_BANK'] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @Matches(UPPER_KEY, { each: true }) componentTypes?: string[];
  @ApiPropertyOptional({ type: [String], example: ['ahu.final_filter.dp'] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @Matches(PARAMETER_KEY, { each: true }) parameterKeys?: string[];
  @ApiPropertyOptional({ description: 'Applies only to this manufacturer' }) @IsOptional() @IsString() @MaxLength(120) manufacturer?: string;
  @ApiPropertyOptional({ description: 'Applies only to models matching this text, e.g. "AHU-400*"' }) @IsOptional() @IsString() @MaxLength(120) modelPattern?: string;
}

// Required fields are declared in full (not inherited): class-validator merges a parent's
// @IsOptional into subclasses, which would make them optional.
export class CreateKnowledgeItemDto {
  @ApiProperty({ example: 'AHU.FM.FILTER_LOADING' }) @Matches(UPPER_KEY) @MaxLength(120) knowledgeKey!: string;
  @ApiProperty({ enum: KNOWLEDGE_CATEGORIES }) @IsIn(KNOWLEDGE_CATEGORIES) category!: KnowledgeCategory;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(200) title!: string;
  @ApiProperty({ type: [String], example: ['AHU'] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @Matches(EQUIPMENT_TYPE, { each: true }) equipmentTypes!: string[];
  @ApiPropertyOptional({ enum: KNOWLEDGE_KINDS }) @IsOptional() @IsIn(KNOWLEDGE_KINDS) kind?: (typeof KNOWLEDGE_KINDS)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) summary?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20000) body?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @Matches(UPPER_KEY, { each: true }) componentTypes?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @Matches(PARAMETER_KEY, { each: true }) parameterKeys?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) manufacturer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) modelPattern?: string;
}

export class AddLinkDto {
  @ApiProperty({ enum: KNOWLEDGE_NODE_TYPES }) @IsIn(KNOWLEDGE_NODE_TYPES) fromType!: KnowledgeNodeType;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(160) @Matches(/^[A-Za-z0-9_.#:-]+$/) fromKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) fromLabel?: string;
  @ApiProperty({ enum: KNOWLEDGE_RELATIONS }) @IsIn(KNOWLEDGE_RELATIONS) relation!: KnowledgeRelation;
  @ApiProperty({ enum: KNOWLEDGE_NODE_TYPES }) @IsIn(KNOWLEDGE_NODE_TYPES) toType!: KnowledgeNodeType;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(160) @Matches(/^[A-Za-z0-9_.#:-]+$/) toKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) toLabel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class AddSourceDto {
  @ApiProperty({ description: 'Engineering document (reference) id' }) @IsString() referenceId!: string;
  @ApiPropertyOptional({ description: 'Exact file version cited; defaults to the latest approved version' }) @IsOptional() @IsString() documentVersionId?: string;
  @ApiPropertyOptional({ description: 'Page, section, clause or table', example: '§7.3, p. 42' }) @IsOptional() @IsString() @MaxLength(200) locator?: string;
  @ApiPropertyOptional({ description: 'Quoted text the item relies on' }) @IsOptional() @IsString() @MaxLength(4000) excerpt?: string;
}

export class DecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ description: 'Required to reject' }) @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

export class ReasonDto {
  @ApiProperty() @IsString() @MinLength(5) @MaxLength(2000) reason!: string;
}

export class ListKnowledgeQuery {
  @ApiPropertyOptional({ enum: KNOWLEDGE_CATEGORIES }) @IsOptional() @IsIn(KNOWLEDGE_CATEGORIES) category?: KnowledgeCategory;
  @ApiPropertyOptional({ enum: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'SUPERSEDED', 'RETIRED', 'REJECTED'] }) @IsOptional() @IsIn(['DRAFT', 'IN_REVIEW', 'APPROVED', 'SUPERSEDED', 'RETIRED', 'REJECTED']) status?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(EQUIPMENT_TYPE) equipmentType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(UPPER_KEY) componentType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PARAMETER_KEY) parameterKey?: string;
  @ApiPropertyOptional({ enum: ['TENANT', 'PLATFORM'] }) @IsOptional() @IsIn(['TENANT', 'PLATFORM']) scope?: 'TENANT' | 'PLATFORM';
  @ApiPropertyOptional({ description: 'Include every version, not only the newest per key' }) @IsOptional() @Transform(bool) @IsBoolean() allVersions?: boolean;
}

export class SearchQuery {
  @ApiPropertyOptional({ description: 'Words, a phrase in quotes, or an exact key' }) @IsOptional() @IsString() @MaxLength(300) q?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(EQUIPMENT_TYPE) equipmentType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(UPPER_KEY) componentType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PARAMETER_KEY) parameterKey?: string;
  @ApiPropertyOptional({ enum: KNOWLEDGE_CATEGORIES }) @IsOptional() @IsIn(KNOWLEDGE_CATEGORIES) category?: KnowledgeCategory;
  @ApiPropertyOptional({ description: 'Also return drafts and items under review (labelled, never authoritative)' }) @IsOptional() @Transform(bool) @IsBoolean() includeDrafts?: boolean;
}

export class AskDto {
  @ApiProperty({ description: 'A question in plain words', minLength: 3, maxLength: 500 }) @IsString() @MinLength(3) @MaxLength(500) question!: string;
  @ApiPropertyOptional() @IsOptional() @Matches(EQUIPMENT_TYPE) equipmentType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(UPPER_KEY) componentType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PARAMETER_KEY) parameterKey?: string;
}

export class ContextQuery {
  @ApiProperty() @Matches(EQUIPMENT_TYPE) equipmentType!: string;
  @ApiPropertyOptional() @IsOptional() @Matches(UPPER_KEY) componentType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PARAMETER_KEY) parameterKey?: string;
  @ApiPropertyOptional({ description: 'Failure mode, requirement, procedure or rule key' }) @IsOptional() @Matches(UPPER_KEY) subjectKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) manufacturer?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(bool) @IsBoolean() includeDrafts?: boolean;
}

// ------------------------------------------------------------------ documents

export class DocumentFileDto {
  @ApiProperty({ example: 'AHU-IOM-rev-C.pdf' }) @IsString() @MinLength(1) @MaxLength(255) fileName!: string;
  @ApiProperty({ enum: DOCUMENT_MIME_TYPES }) @IsIn(DOCUMENT_MIME_TYPES) mimeType!: (typeof DOCUMENT_MIME_TYPES)[number];
  @ApiProperty({ description: 'File content, base64 (at most 20 MB decoded)' }) @IsString() @MaxLength(28_000_000) contentBase64!: string;
  @ApiPropertyOptional({ description: 'What changed from the previous version' }) @IsOptional() @IsString() @MaxLength(1000) changeNote?: string;
  @ApiPropertyOptional({ description: 'Text to index when the file has none (scanned PDF, image); stored as MANUAL extraction' }) @IsOptional() @IsString() @MaxLength(200_000) manualText?: string;
}

export class DocumentMetadataDto {
  @ApiPropertyOptional({ enum: KNOWLEDGE_KINDS }) @IsOptional() @IsIn(KNOWLEDGE_KINDS) kind?: (typeof KNOWLEDGE_KINDS)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(3) @MaxLength(300) title?: string;
  @ApiPropertyOptional({ description: 'Manufacturer or issuing organisation' }) @IsOptional() @IsString() @MaxLength(200) publisher?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) documentNumber?: string;
  @ApiPropertyOptional({ description: 'Document version or revision as printed' }) @IsOptional() @IsString() @MaxLength(60) edition?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) section?: string;
  @ApiPropertyOptional() @IsOptional() @IsUrl({ require_tld: false }) url?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() publicationDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveDate?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @Matches(EQUIPMENT_TYPE, { each: true }) equipmentTypes?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @Matches(UPPER_KEY, { each: true }) componentTypes?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @Matches(PARAMETER_KEY, { each: true }) parameterKeys?: string[];
}

export class CreateDocumentDto {
  @ApiProperty({ example: 'OEM.ACME.AHU-IOM' }) @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9_.:-]{2,80}$/) referenceKey!: string;
  @ApiProperty({ enum: KNOWLEDGE_KINDS }) @IsIn(KNOWLEDGE_KINDS) kind!: (typeof KNOWLEDGE_KINDS)[number];
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(300) title!: string;
  @ApiPropertyOptional({ type: DocumentMetadataDto, description: 'Further metadata (publisher, document number, edition, applicability...)' })
  @IsOptional() @ValidateNested() @Type(() => DocumentMetadataDto) metadata?: DocumentMetadataDto;
  @ApiPropertyOptional({ type: DocumentFileDto, description: 'Optional first file version' })
  @IsOptional() @ValidateNested() @Type(() => DocumentFileDto) file?: DocumentFileDto;
}

export class ListDocumentsQuery {
  @ApiPropertyOptional() @IsOptional() @IsIn(['DRAFT', 'IN_REVIEW', 'APPROVED', 'SUPERSEDED', 'RETIRED', 'REJECTED']) status?: string;
  @ApiPropertyOptional({ enum: KNOWLEDGE_KINDS }) @IsOptional() @IsIn(KNOWLEDGE_KINDS) kind?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(EQUIPMENT_TYPE) equipmentType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
}
