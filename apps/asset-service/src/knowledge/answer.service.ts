import { Injectable } from '@nestjs/common';
import { bestPassage, checkGrounding, extractiveAnswer, isRelevant, terms, type Passage, type Statement } from '@tscrm/assurance-core';
import { Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import { AnswerModel } from './answer-model';
import type { AskDto } from './knowledge.dto';

const MAX_ITEM_PASSAGES = 6;
const MAX_DOCUMENT_PASSAGES = 4;
const MAX_PASSAGE_CHARS = 2000;

/** Where a passage comes from: the exact approved version, so a citation can be followed and checked. */
export type PassageSource =
  | { source: 'ITEM'; itemId: string; knowledgeKey: string; version: number; category: string; scope: 'TENANT' | 'PLATFORM'; approvedAt: Date | null;
      references: { referenceId: string; referenceKey: string; title: string; locator: string | null }[] }
  | { source: 'DOCUMENT'; referenceId: string; referenceKey: string; versionId: string; versionNo: number; sha256: string; fileName: string; page: number | null };

export type CitedPassage = Passage & PassageSource & { rank: number };

const NO_APPROVED = 'No approved engineering knowledge addresses this question. Nothing is answered: an engineering source must be added and approved first.';
const NOT_ADDRESSED = 'Approved knowledge was found, but none of it states an answer to this question. The related passages are listed; ask an HVAC engineer.';
const CAVEAT = 'Answers quote or restate approved knowledge only, with citations. Check the cited passage before acting; approved limits and settings for an asset are on the asset, not in this answer.';

/**
 * The knowledge assistant (doc 26 §4): retrieves passages of APPROVED knowledge only, answers
 * from them with a citation on every statement, and logs what it answered. Drafts are never
 * used. With no model configured (the default) the answer quotes the best-matching sentences;
 * with a model, its statements must pass the same grounding check or the quoted answer is used.
 */
@Injectable()
export class AnswerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly model: AnswerModel,
  ) {}

  async ask(p: Principal, dto: AskDto) {
    const question = dto.question.trim();
    const filters = { equipmentType: dto.equipmentType ?? null, componentType: dto.componentType ?? null, parameterKey: dto.parameterKey ?? null };
    const passages = await this.passages(p, question, dto);

    let mode: 'EXTRACTIVE' | 'MODEL' = 'EXTRACTIVE';
    let model: string | null = null;
    let fallbackReason: string | null = null;
    let statements: Statement[] = [];
    if (passages.length) {
      if (this.model.enabled) {
        const m = await this.model.answer(question, passages);
        if (m.ok) {
          const check = checkGrounding(m.statements, passages);
          if (check.ok) { mode = 'MODEL'; model = m.model; statements = m.answerable ? m.statements : []; }
          else fallbackReason = `model answer refused: ${check.problems.join('; ')}`.slice(0, 1000);
        } else fallbackReason = m.reason;
      }
      if (mode === 'EXTRACTIVE') statements = extractiveAnswer(question, passages);
    }
    // The extractive answer passes by construction; checked anyway, so nothing unchecked is stored.
    const check = checkGrounding(statements, passages);
    if (!check.ok) { statements = []; fallbackReason = `answer refused: ${check.problems.join('; ')}`.slice(0, 1000); mode = 'EXTRACTIVE'; model = null; }

    const answered = statements.length > 0;
    const cited = new Set(statements.flatMap((s) => s.citations));
    const stored = passages.map((x) => ({ ...x, cited: cited.has(x.id) }));
    const row = await this.prisma.knowledgeAnswer.create({
      data: {
        companyId: p.companyId,
        askedBy: p.id,
        question,
        filters,
        mode,
        model,
        passages: stored as unknown as Prisma.InputJsonValue,
        statements: statements as unknown as Prisma.InputJsonValue,
        answered,
        fallbackReason: mode === 'MODEL' ? null : fallbackReason,
      },
    });

    return {
      id: row.id,
      question,
      filters,
      mode,
      model,
      answered,
      statements,
      passages: passages.map((x) => ({ ...x, cited: cited.has(x.id) })),
      fallbackReason: row.fallbackReason,
      notice: !passages.length ? NO_APPROVED : !answered ? NOT_ADDRESSED : null,
      caveat: CAVEAT,
      askedAt: row.createdAt,
    };
  }

  /** The asker's recent questions (an engineer sees everyone's, to spot gaps in the knowledge). */
  history(p: Principal) {
    const engineer = p.roles.includes('HVAC_ENGINEER');
    return this.prisma.knowledgeAnswer.findMany({
      where: { companyId: p.companyId, ...(engineer ? {} : { askedBy: p.id }) },
      select: { id: true, question: true, mode: true, model: true, answered: true, askedBy: true, createdAt: true, fallbackReason: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /**
   * Passages of APPROVED knowledge only. Candidates match any of the question's terms (a
   * natural question rarely has every word in one passage), ranked by cover density; a
   * candidate is kept only if it shares enough terms with the question (isRelevant). Long texts
   * are cut to the best page and the sentences around the best match.
   */
  private async passages(p: Principal, question: string, dto: AskDto): Promise<CitedPassage[]> {
    const words = [...new Set(terms(question).map((w) => w.replace(/[^a-z0-9]+/g, ' ').trim()).flatMap((w) => w.split(' ')).filter((w) => w.length >= 3))];
    if (!words.length) return [];
    const tsquery = words.join(' | ');

    const filters: Prisma.Sql[] = [
      Prisma.sql`(k.company_id = ${p.companyId} OR k.company_id IS NULL)`,
      Prisma.sql`k.status = 'APPROVED'`,
      Prisma.sql`(k.effective_to IS NULL OR k.effective_to > now())`,
    ];
    if (dto.equipmentType) filters.push(Prisma.sql`${dto.equipmentType} = ANY(k.equipment_type_keys)`);
    if (dto.componentType) filters.push(Prisma.sql`${dto.componentType} = ANY(k.component_types)`);
    if (dto.parameterKey) filters.push(Prisma.sql`${dto.parameterKey} = ANY(k.parameter_keys)`);
    const tsv = Prisma.sql`to_tsvector('english', coalesce(k.title, '') || ' ' || coalesce(k.summary, '') || ' ' || coalesce(k.body, ''))`;

    type ItemRow = { id: string; knowledge_key: string; version: number; title: string; summary: string | null; body: string | null; category: string; company_id: string | null; approved_at: Date | null; rank: number };
    const itemRows = await this.prisma.$queryRaw<ItemRow[]>`
      WITH query AS (SELECT to_tsquery('english', ${tsquery}) AS tsq)
      SELECT k.id, k.knowledge_key, k.version, k.title, k.summary, k.body, k.category::text AS category, k.company_id, k.approved_at,
             ts_rank_cd(${tsv}, query.tsq)::float8 AS rank
      FROM knowledge_items k, query
      WHERE ${Prisma.join(filters, ' AND ')} AND ${tsv} @@ query.tsq
      ORDER BY rank DESC, k.knowledge_key
      LIMIT 20`;
    // A tenant's own version of a platform key replaces the platform item.
    const tenantKeys = new Set(itemRows.filter((r) => r.company_id).map((r) => r.knowledge_key));
    const items = itemRows
      .filter((r) => r.company_id || !tenantKeys.has(r.knowledge_key))
      .map((r) => {
        const full = [r.summary, r.body].filter(Boolean).join('\n\n') || r.title;
        if (!isRelevant(question, `${r.title}\n${full}`)) return null;
        return { ...r, text: full.length <= MAX_PASSAGE_CHARS ? full : bestPassage(full, question, MAX_PASSAGE_CHARS)?.text ?? null };
      })
      .filter((r): r is NonNullable<typeof r> & { text: string } => !!r?.text)
      .slice(0, MAX_ITEM_PASSAGES);
    const sources = items.length
      ? await this.prisma.knowledgeItemSource.findMany({
          where: { itemId: { in: items.map((i) => i.id) }, reference: { status: 'APPROVED' } },
          select: { itemId: true, locator: true, reference: { select: { id: true, referenceKey: true, title: true } } },
        })
      : [];

    type DocRow = { reference_id: string; reference_key: string; title: string; version_id: string; version_no: number; sha256: string; file_name: string; rank: number; extracted_text: string };
    const docRows = await this.prisma.$queryRaw<DocRow[]>`
      WITH query AS (SELECT to_tsquery('english', ${tsquery}) AS tsq),
      latest AS (
        SELECT DISTINCT ON (v.reference_id) v.*
        FROM engineering_document_versions v
        WHERE v.status = 'APPROVED' AND v.extracted_text IS NOT NULL
        ORDER BY v.reference_id, v.version_no DESC
      ),
      hits AS (
        SELECT r.id AS reference_id, r.reference_key, r.title, v.id AS version_id, v.version_no, v.sha256, v.file_name, v.extracted_text,
               ts_rank_cd(to_tsvector('english', v.extracted_text), query.tsq)::float8 AS rank
        FROM latest v JOIN engineering_references r ON r.id = v.reference_id, query
        WHERE (r.company_id = ${p.companyId} OR r.company_id IS NULL)
          AND r.status = 'APPROVED'
          ${dto.equipmentType ? Prisma.sql`AND (cardinality(r.equipment_type_keys) = 0 OR ${dto.equipmentType} = ANY(r.equipment_type_keys))` : Prisma.empty}
          AND to_tsvector('english', v.extracted_text) @@ query.tsq
        ORDER BY rank DESC
        LIMIT ${MAX_DOCUMENT_PASSAGES * 2}
      )
      SELECT reference_id, reference_key, title, version_id, version_no, sha256, file_name, rank, extracted_text FROM hits ORDER BY rank DESC`;
    const documents = docRows
      .map((r) => ({ r, best: bestPassage(r.extracted_text, question, MAX_PASSAGE_CHARS) }))
      .filter((x): x is { r: DocRow; best: { text: string; page: number | null } } => x.best !== null)
      .slice(0, MAX_DOCUMENT_PASSAGES);

    const clip = (s: string) => (s.length > MAX_PASSAGE_CHARS ? `${s.slice(0, MAX_PASSAGE_CHARS - 1)}…` : s);
    const out: Omit<CitedPassage, 'id'>[] = [
      ...items.map((r) => ({
        source: 'ITEM' as const, title: r.title, text: clip(r.text), rank: Number(r.rank),
        itemId: r.id, knowledgeKey: r.knowledge_key, version: r.version, category: r.category, scope: (r.company_id ? 'TENANT' : 'PLATFORM') as 'TENANT' | 'PLATFORM', approvedAt: r.approved_at,
        references: sources.filter((s) => s.itemId === r.id).map((s) => ({ referenceId: s.reference.id, referenceKey: s.reference.referenceKey, title: s.reference.title, locator: s.locator })),
      })),
      ...documents.map(({ r, best }) => ({
        source: 'DOCUMENT' as const, title: r.title, text: clip(best.text), rank: Number(r.rank),
        referenceId: r.reference_id, referenceKey: r.reference_key, versionId: r.version_id, versionNo: r.version_no, sha256: r.sha256, fileName: r.file_name,
        page: best.page,
      })),
    ];
    out.sort((a, b) => b.rank - a.rank);
    return out.map((x, i) => ({ ...x, id: `P${i + 1}` }) as CitedPassage);
  }
}
