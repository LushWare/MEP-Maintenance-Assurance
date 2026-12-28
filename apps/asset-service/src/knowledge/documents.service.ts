import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import path from 'node:path';
import type { Prisma as P } from '@tscrm/assurance-db';
import { EVENT_TYPES, FileStore, FileStoreError, findUp, OutboxService, PrismaService, type Principal } from '@tscrm/service-kit';
import { AuditService } from '../audit.service';
import { cleanFileName, DocumentFileError, extractText, validateDocument } from './document-files';
import { isEditable, type Status } from './governance';
import type { CreateDocumentDto, DocumentFileDto, DocumentMetadataDto, ListDocumentsQuery } from './knowledge.dto';
import { VocabularyService } from './vocabulary.service';

type Tx = P.TransactionClient;
const VERSION_SUMMARY = {
  id: true, versionNo: true, status: true, fileName: true, mimeType: true, sizeBytes: true, sha256: true, extractionStatus: true,
  extractionNote: true, scanStatus: true, changeNote: true, uploadedBy: true, uploadedAt: true, approvalId: true,
} as const satisfies P.EngineeringDocumentVersionSelect;

/**
 * Engineering documents (engineering_references plus append-only file versions).
 *  - A document record is DRAFT until submitted; a different engineer approves it (and its
 *    pending file) together. Only approved documents can back approved knowledge.
 *  - A new file on an approved document is a new version that goes through review on its own;
 *    the document stays approved and the previous approved file is superseded on approval.
 *  - Files are content-addressed (SHA-256) and never modified; DRAFT files may be withdrawn.
 *  - Archiving (RETIRED) keeps every version for the knowledge that cited it.
 * Files are checked against their declared type, but not scanned for malware (scan_status
 * NOT_SCANNED); see doc 22 §4.
 */
@Injectable()
export class DocumentsService {
  private readonly log = new Logger('DocumentsService');
  private readonly files: FileStore;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly vocabulary: VocabularyService,
  ) {
    const root = findUp('pnpm-workspace.yaml') ?? process.cwd();
    const dir = path.resolve(process.env.DOCUMENT_DIR?.trim() || path.join(root, '.data', 'documents'));
    this.files = new FileStore(dir);
    this.log.log(`document directory ${dir}`);
  }

  // ---------------------------------------------------------------- reads

  async list(p: Principal, q: ListDocumentsQuery) {
    const text = q.q?.trim();
    const rows = await this.prisma.engineeringReference.findMany({
      where: {
        OR: [{ companyId: p.companyId }, { companyId: null }],
        ...(q.status ? { status: q.status as Status } : {}),
        ...(q.kind ? { kind: q.kind as P.EngineeringReferenceWhereInput['kind'] } : {}),
        ...(q.equipmentType ? { equipmentTypeKeys: { has: q.equipmentType } } : {}),
        ...(text ? { AND: [{ OR: [{ title: { contains: text, mode: 'insensitive' } }, { referenceKey: { contains: text, mode: 'insensitive' } }, { documentNumber: { contains: text, mode: 'insensitive' } }, { publisher: { contains: text, mode: 'insensitive' } }] }] } : {}),
      },
      include: {
        versions: { orderBy: { versionNo: 'desc' }, take: 1, select: VERSION_SUMMARY },
        _count: { select: { versions: true, citations: true } },
      },
      orderBy: [{ status: 'asc' }, { referenceKey: 'asc' }],
      take: 500,
    });
    return rows.map(({ versions, _count, ...r }) => ({ ...r, latestVersion: versions[0] ?? null, versionCount: _count.versions, citationCount: _count.citations, authoritative: r.status === 'APPROVED' }));
  }

  private async visible(p: Principal, id: string) {
    const ref = await this.prisma.engineeringReference.findFirst({ where: { id, OR: [{ companyId: p.companyId }, { companyId: null }] } });
    if (!ref) throw new NotFoundException('Document not found');
    return ref;
  }

  async get(p: Principal, id: string) {
    const ref = await this.visible(p, id);
    const [versions, citations, approvals, history] = await Promise.all([
      this.prisma.engineeringDocumentVersion.findMany({ where: { referenceId: id }, orderBy: { versionNo: 'desc' }, select: { ...VERSION_SUMMARY, extractedText: true } }),
      this.prisma.knowledgeItemSource.findMany({
        where: { referenceId: id, item: { OR: [{ companyId: p.companyId }, { companyId: null }] } },
        select: { id: true, locator: true, documentVersionId: true, item: { select: { id: true, knowledgeKey: true, version: true, title: true, status: true } } },
      }),
      this.prisma.approval.findMany({ where: { companyId: p.companyId, subjectType: 'ENGINEERING_DOCUMENT', subjectId: id }, orderBy: { decidedAt: 'asc' } }),
      this.prisma.configurationChange.findMany({
        where: { companyId: p.companyId, entityType: 'engineering_document', entityId: id },
        select: { seq: true, action: true, actorId: true, reason: true, occurredAt: true },
        orderBy: { seq: 'asc' },
      }),
    ]);
    const pending = versions.filter((v) => v.status === 'IN_REVIEW');
    const status = ref.status as Status;
    return {
      ...ref,
      scope: ref.companyId ? 'TENANT' : 'PLATFORM',
      authoritative: status === 'APPROVED',
      versions: versions.map(({ extractedText, ...v }) => ({ ...v, textLength: extractedText?.length ?? 0, textPreview: extractedText?.slice(0, 1500) ?? null })),
      citations,
      approvals,
      history: history.map((h) => ({ ...h, seq: h.seq.toString() })),
      workflow: {
        editable: !!ref.companyId && isEditable(status),
        canSubmit: !!ref.companyId && (isEditable(status) || (status === 'APPROVED' && versions.some((v) => v.status === 'DRAFT'))),
        inReview: status === 'IN_REVIEW' || pending.length > 0,
        canDecide: !!ref.companyId && (status === 'IN_REVIEW' || pending.length > 0) && ref.createdBy !== p.id && ref.submittedBy !== p.id && !pending.some((v) => v.uploadedBy === p.id),
        canUpload: !!ref.companyId && status !== 'RETIRED' && !versions.some((v) => v.status === 'DRAFT' || v.status === 'IN_REVIEW'),
      },
    };
  }

  async content(p: Principal, id: string, versionId: string) {
    await this.visible(p, id);
    const v = await this.prisma.engineeringDocumentVersion.findFirst({ where: { id: versionId, referenceId: id } });
    if (!v) throw new NotFoundException('Document version not found');
    try {
      return { version: v, bytes: await this.files.read(v.storageKey, v.sha256) };
    } catch (e) {
      if (e instanceof FileStoreError) throw new NotFoundException(e.code === 'HASH_MISMATCH' ? 'Stored file does not match its recorded hash' : 'Stored file not found');
      throw e;
    }
  }

  async text(p: Principal, id: string, versionId: string) {
    await this.visible(p, id);
    const v = await this.prisma.engineeringDocumentVersion.findFirst({ where: { id: versionId, referenceId: id }, select: { id: true, versionNo: true, extractionStatus: true, extractionNote: true, extractedText: true } });
    if (!v) throw new NotFoundException('Document version not found');
    return v;
  }

  // ---------------------------------------------------------------- authoring

  private async owned(tx: Tx, p: Principal, id: string) {
    const ref = await tx.engineeringReference.findFirst({ where: { id, companyId: p.companyId } });
    if (!ref) throw new NotFoundException('Document not found (platform documents are read-only)');
    return ref;
  }

  private async metadata(p: Principal, m: DocumentMetadataDto) {
    const types = m.equipmentTypes ?? [];
    if (types.length || m.componentTypes?.length || m.parameterKeys?.length) {
      if (!types.length) throw new BadRequestException('Give the equipment types the components and parameters belong to');
      this.vocabulary.check(await this.vocabulary.load(p.companyId), types, m.componentTypes, m.parameterKeys);
    }
    const t = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);
    const d = (v: string | undefined) => (v === undefined ? undefined : new Date(v));
    return {
      kind: m.kind,
      title: m.title?.trim(),
      publisher: t(m.publisher),
      documentNumber: t(m.documentNumber),
      edition: t(m.edition),
      section: t(m.section),
      url: t(m.url),
      description: t(m.description),
      publicationDate: d(m.publicationDate),
      effectiveDate: d(m.effectiveDate),
      equipmentTypeKeys: m.equipmentTypes,
      componentTypes: m.componentTypes,
      parameterKeys: m.parameterKeys,
    };
  }

  async create(p: Principal, dto: CreateDocumentDto) {
    const meta = await this.metadata(p, { ...(dto.metadata ?? {}), kind: dto.kind, title: dto.title });
    const file = dto.file ? await this.prepareFile(dto.file) : null;
    return this.prisma.$transaction(async (tx) => {
      if (await tx.engineeringReference.findFirst({ where: { companyId: p.companyId, referenceKey: dto.referenceKey } })) {
        throw new ConflictException(`A document with key ${dto.referenceKey} already exists`);
      }
      const ref = await tx.engineeringReference.create({
        data: { ...stripUndefined(meta), kind: dto.kind, title: dto.title.trim(), companyId: p.companyId, referenceKey: dto.referenceKey, status: 'DRAFT', createdBy: p.id },
      });
      await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: ref.id, action: 'CREATE', after: ref });
      const version = file ? await this.addVersion(tx, p, ref.id, 1, file) : null;
      return { ...ref, latestVersion: version };
    });
  }

  async update(p: Principal, id: string, dto: DocumentMetadataDto) {
    const meta = stripUndefined(await this.metadata(p, dto));
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.owned(tx, p, id);
      if (!isEditable(ref.status as Status)) throw new ConflictException(`A ${ref.status} document's details cannot change; upload a new file version or archive it`);
      const updated = await tx.engineeringReference.update({ where: { id }, data: { ...meta, status: 'DRAFT' } });
      await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: id, action: 'UPDATE', before: ref, after: meta });
      return updated;
    });
  }

  private async prepareFile(f: DocumentFileDto) {
    const bytes = Buffer.from(f.contentBase64, 'base64');
    try {
      validateDocument(bytes, f.mimeType);
    } catch (e) {
      if (e instanceof DocumentFileError) throw new BadRequestException(e.message);
      throw e;
    }
    const manual = f.manualText?.trim();
    const extraction = manual ? { status: 'MANUAL' as const, text: manual, note: 'Text entered by the uploader' } : await extractText(bytes, f.mimeType);
    const stored = await this.files.put(bytes);
    return { stored, extraction, fileName: cleanFileName(f.fileName), mimeType: f.mimeType, changeNote: f.changeNote?.trim() || null };
  }

  private async addVersion(tx: Tx, p: Principal, referenceId: string, versionNo: number, f: Awaited<ReturnType<DocumentsService['prepareFile']>>) {
    const ref = await tx.engineeringReference.findUniqueOrThrow({ where: { id: referenceId } });
    const v = await tx.engineeringDocumentVersion.create({
      data: {
        companyId: ref.companyId,
        referenceId,
        versionNo,
        status: 'DRAFT',
        fileName: f.fileName,
        mimeType: f.mimeType,
        sizeBytes: f.stored.sizeBytes,
        sha256: f.stored.sha256,
        storageKey: f.stored.storageKey,
        extractionStatus: f.extraction.status,
        extractedText: f.extraction.text,
        extractionNote: f.extraction.note,
        changeNote: f.changeNote,
        uploadedBy: p.id,
      },
      select: VERSION_SUMMARY,
    });
    await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: referenceId, action: 'UPLOAD_VERSION', after: v });
    return v;
  }

  async upload(p: Principal, id: string, dto: DocumentFileDto) {
    const file = await this.prepareFile(dto);
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.owned(tx, p, id);
      if (ref.status === 'RETIRED') throw new ConflictException('The document is archived');
      if (ref.status === 'IN_REVIEW') throw new ConflictException('The document is under review; decide or withdraw the review first');
      const versions = await tx.engineeringDocumentVersion.findMany({ where: { referenceId: id }, orderBy: { versionNo: 'desc' }, select: { versionNo: true, status: true, sha256: true } });
      if (versions.some((v) => v.status === 'DRAFT' || v.status === 'IN_REVIEW')) throw new ConflictException('A file version is already waiting: submit it for review or withdraw it first');
      const same = versions.find((v) => v.sha256 === file.stored.sha256);
      if (same) throw new ConflictException(`This exact file is already version ${same.versionNo}`);
      return this.addVersion(tx, p, id, (versions[0]?.versionNo ?? 0) + 1, file);
    });
  }

  /** Removes a DRAFT file version that nothing cites (a wrong upload). The stored bytes stay (content-addressed). */
  async withdrawVersion(p: Principal, id: string, versionId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.owned(tx, p, id);
      const v = await tx.engineeringDocumentVersion.findFirst({ where: { id: versionId, referenceId: id } });
      if (!v) throw new NotFoundException('Document version not found');
      if (v.status !== 'DRAFT') throw new ConflictException(`A ${v.status} file version cannot be withdrawn`);
      if (await tx.knowledgeItemSource.count({ where: { documentVersionId: versionId } })) throw new ConflictException('Knowledge cites this file version');
      await tx.engineeringDocumentVersion.delete({ where: { id: versionId } });
      await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: id, action: 'WITHDRAW_VERSION', before: { versionId, versionNo: v.versionNo, sha256: v.sha256 } });
      return { removed: versionId };
    });
  }

  // ---------------------------------------------------------------- workflow

  async submit(p: Principal, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.owned(tx, p, id);
      const draft = await tx.engineeringDocumentVersion.findFirst({ where: { referenceId: id, status: 'DRAFT' } });
      const now = new Date();
      if (isEditable(ref.status as Status)) {
        await tx.engineeringReference.update({ where: { id }, data: { status: 'IN_REVIEW', submittedBy: p.id, submittedAt: now } });
      } else if (ref.status !== 'APPROVED' || !draft) {
        throw new ConflictException(ref.status === 'APPROVED' ? 'Nothing to review: upload a new file version first' : `The document is ${ref.status}`);
      }
      if (draft) await tx.engineeringDocumentVersion.update({ where: { id: draft.id }, data: { status: 'IN_REVIEW' } });
      await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: id, action: 'SUBMIT', after: { document: isEditable(ref.status as Status), versionId: draft?.id ?? null } });
      return { status: isEditable(ref.status as Status) ? 'IN_REVIEW' : ref.status, versionInReview: draft?.versionNo ?? null };
    });
  }

  async decide(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    if (decision === 'REJECTED' && !comment?.trim()) throw new BadRequestException('Say why the document is rejected (comment required)');
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.owned(tx, p, id);
      const pending = await tx.engineeringDocumentVersion.findMany({ where: { referenceId: id, status: 'IN_REVIEW' }, orderBy: { versionNo: 'desc' } });
      const refPending = ref.status === 'IN_REVIEW';
      if (!refPending && !pending.length) throw new ConflictException('Nothing about this document is under review');
      if (refPending && (ref.createdBy === p.id || ref.submittedBy === p.id)) throw new ConflictException('You created or submitted this document: another engineer must decide');
      if (pending.some((v) => v.uploadedBy === p.id)) throw new ConflictException('You uploaded the file under review: another engineer must decide');
      const authoredBy = pending[0]?.uploadedBy ?? ref.createdBy ?? ref.submittedBy;
      if (!authoredBy) throw new ConflictException('The document has no recorded author');

      const approval = await tx.approval.create({
        data: {
          companyId: p.companyId,
          subjectType: 'ENGINEERING_DOCUMENT',
          subjectId: id,
          decision,
          decidedBy: p.id,
          decidedRole: 'HVAC_ENGINEER',
          comment: comment?.trim() || null,
          sourceReferenceIds: [id],
          authoredBy,
          subjectSha256: pending[0]?.sha256 ?? null,
        },
      });
      const now = new Date();
      if (decision === 'REJECTED') {
        for (const v of pending) await tx.engineeringDocumentVersion.update({ where: { id: v.id }, data: { status: 'REJECTED' } });
        if (refPending) await tx.engineeringReference.update({ where: { id }, data: { status: 'REJECTED', lastReviewedAt: now } });
        await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: id, action: 'REJECTED', after: { approvalId: approval.id, versions: pending.map((v) => v.versionNo) }, reason: comment });
        return { status: refPending ? 'REJECTED' : ref.status, approvalId: approval.id };
      }
      const superseded: string[] = [];
      if (pending.length) {
        const older = await tx.engineeringDocumentVersion.findMany({ where: { referenceId: id, status: 'APPROVED' }, select: { id: true } });
        for (const o of older) {
          await tx.engineeringDocumentVersion.update({ where: { id: o.id }, data: { status: 'SUPERSEDED' } });
          superseded.push(o.id);
        }
        for (const v of pending) await tx.engineeringDocumentVersion.update({ where: { id: v.id }, data: { status: 'APPROVED', approvalId: approval.id } });
      }
      if (refPending) {
        await tx.engineeringReference.update({
          where: { id },
          data: { status: 'APPROVED', approvalId: approval.id, approvedBy: p.id, approvedAt: now, lastReviewedAt: now, verified: true, verifiedBy: p.id },
        });
      } else {
        await tx.engineeringReference.update({ where: { id }, data: { lastReviewedAt: now } });
      }
      await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: id, action: 'APPROVED', after: { approvalId: approval.id, versions: pending.map((v) => v.versionNo), superseded }, reason: comment });
      await this.outbox.add(tx, {
        type: EVENT_TYPES.EngineeringKnowledgeApproved,
        module: 'engineering-knowledge',
        companyId: p.companyId,
        subject: id,
        data: {
          subjectType: 'ENGINEERING_DOCUMENT', subjectId: id, key: ref.referenceKey, version: pending[0]?.versionNo ?? 1, category: null,
          equipmentTypes: ref.equipmentTypeKeys, approvalId: approval.id, approvedBy: p.id, approvedAt: now.toISOString(), supersededIds: superseded,
        },
      });
      return { status: 'APPROVED', approvalId: approval.id, approvedVersions: pending.map((v) => v.versionNo), superseded };
    });
  }

  async archive(p: Principal, id: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.owned(tx, p, id);
      if (ref.status === 'IN_REVIEW') throw new ConflictException('Decide the review first');
      if (ref.status === 'RETIRED') throw new ConflictException('Already archived');
      await tx.engineeringReference.update({ where: { id }, data: { status: 'RETIRED' } });
      const cited = await tx.knowledgeItemSource.count({ where: { referenceId: id, item: { status: { in: ['APPROVED', 'IN_REVIEW', 'DRAFT'] } } } });
      await this.audit.record(tx, p, { entityType: 'engineering_document', entityId: id, action: 'ARCHIVE', before: { status: ref.status }, after: { status: 'RETIRED', stillCitedBy: cited }, reason });
      return { status: 'RETIRED', stillCitedBy: cited };
    });
  }
}

function stripUndefined<T extends Record<string, unknown>>(o: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> };
}
