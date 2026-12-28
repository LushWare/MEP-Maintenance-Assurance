import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import { AUTHORITATIVE, RESEARCH_ONLY, type Status } from './governance';
import type { ContextQuery, SearchQuery } from './knowledge.dto';
import { KnowledgeService } from './knowledge.service';
import { VocabularyService } from './vocabulary.service';

export interface ItemHit {
  id: string; knowledgeKey: string; version: number; title: string; summary: string | null; category: string; status: Status;
  scope: 'TENANT' | 'PLATFORM'; equipmentTypes: string[]; componentTypes: string[]; parameterKeys: string[];
  rank: number; snippet: string | null; matchedBy: 'KEY' | 'TEXT' | 'FILTER'; authoritative: boolean;
}

export interface GraphEdge { from: string; relation: string; to: string; itemId: string; itemKey: string; status: Status }
export interface GraphNode { id: string; type: string; key: string; label: string }

const nodeId = (type: string, key: string) => `${type}:${key}`;

/**
 * Knowledge retrieval (doc 22 §6): structured first, text second.
 *  - Exact keys (knowledge, parameter, rule, requirement, procedure) are matched exactly.
 *  - Text uses Postgres full-text search (english configuration, GIN indexes) over item text and
 *    extracted document text, filtered by equipment type, component and parameter.
 *  - Only APPROVED knowledge is authoritative. Drafts are returned only when asked for, and are
 *    always labelled. Superseded and archived knowledge is never returned.
 *  - When nothing approved answers the question, the response says so (gaps), instead of
 *    filling in. There is no generative step here (AI-assisted answers are Milestone 5).
 */
@Injectable()
export class RetrievalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledge: KnowledgeService,
    private readonly vocabulary: VocabularyService,
  ) {}

  private statuses(includeDrafts?: boolean): Status[] {
    return includeDrafts ? [...AUTHORITATIVE, ...RESEARCH_ONLY] : [...AUTHORITATIVE];
  }

  async search(p: Principal, q: SearchQuery) {
    const statuses = this.statuses(q.includeDrafts);
    const text = q.q?.trim() ?? '';
    const filters: Prisma.Sql[] = [
      Prisma.sql`(k.company_id = ${p.companyId} OR k.company_id IS NULL)`,
      Prisma.sql`k.status::text IN (${Prisma.join(statuses)})`,
    ];
    if (q.equipmentType) filters.push(Prisma.sql`${q.equipmentType} = ANY(k.equipment_type_keys)`);
    if (q.componentType) filters.push(Prisma.sql`${q.componentType} = ANY(k.component_types)`);
    if (q.parameterKey) filters.push(Prisma.sql`${q.parameterKey} = ANY(k.parameter_keys)`);
    if (q.category) filters.push(Prisma.sql`k.category::text = ${q.category}`);
    const where = Prisma.join(filters, ' AND ');
    const tsv = Prisma.sql`to_tsvector('english', coalesce(k.title, '') || ' ' || coalesce(k.summary, '') || ' ' || coalesce(k.body, ''))`;

    type Row = { id: string; knowledge_key: string; version: number; title: string; summary: string | null; category: string; status: Status; company_id: string | null; equipment_type_keys: string[]; component_types: string[]; parameter_keys: string[]; rank: number; snippet: string | null; matched: string };
    let rows: Row[];
    if (text) {
      // An exact key anywhere (item key, parameter, or a key the item links to) ranks first.
      rows = await this.prisma.$queryRaw<Row[]>`
        WITH query AS (SELECT websearch_to_tsquery('english', ${text}) AS tsq)
        SELECT k.id, k.knowledge_key, k.version, k.title, k.summary, k.category::text AS category, k.status::text AS status, k.company_id,
               k.equipment_type_keys, k.component_types, k.parameter_keys,
               (CASE WHEN upper(k.knowledge_key) = upper(${text}) OR ${text} = ANY(k.parameter_keys) OR ${text} = ANY(k.component_types)
                       OR EXISTS (SELECT 1 FROM knowledge_links l WHERE l.item_id = k.id AND (l.from_key = ${text} OR l.to_key = ${text}))
                     THEN 10 ELSE 0 END + ts_rank(${tsv}, query.tsq))::float8 AS rank,
               ts_headline('english', coalesce(k.summary, '') || ' ' || coalesce(k.body, ''), query.tsq, 'MaxWords=35, MinWords=15, StartSel=«, StopSel=»') AS snippet,
               CASE WHEN upper(k.knowledge_key) = upper(${text}) OR ${text} = ANY(k.parameter_keys) OR ${text} = ANY(k.component_types)
                      OR EXISTS (SELECT 1 FROM knowledge_links l WHERE l.item_id = k.id AND (l.from_key = ${text} OR l.to_key = ${text}))
                    THEN 'KEY' ELSE 'TEXT' END AS matched
        FROM knowledge_items k, query
        WHERE ${where}
          AND (${tsv} @@ query.tsq OR upper(k.knowledge_key) = upper(${text}) OR ${text} = ANY(k.parameter_keys) OR ${text} = ANY(k.component_types)
               OR EXISTS (SELECT 1 FROM knowledge_links l WHERE l.item_id = k.id AND (l.from_key = ${text} OR l.to_key = ${text})))
        ORDER BY rank DESC, k.knowledge_key
        LIMIT 100`;
    } else {
      rows = await this.prisma.$queryRaw<Row[]>`
        SELECT k.id, k.knowledge_key, k.version, k.title, k.summary, k.category::text AS category, k.status::text AS status, k.company_id,
               k.equipment_type_keys, k.component_types, k.parameter_keys, 0::float8 AS rank, NULL AS snippet, 'FILTER' AS matched
        FROM knowledge_items k WHERE ${where} ORDER BY k.category, k.knowledge_key LIMIT 200`;
    }

    const items = preferTenant(rows.map<ItemHit>((r) => ({
      id: r.id, knowledgeKey: r.knowledge_key, version: r.version, title: r.title, summary: r.summary, category: r.category, status: r.status,
      scope: r.company_id ? 'TENANT' : 'PLATFORM', equipmentTypes: r.equipment_type_keys, componentTypes: r.component_types, parameterKeys: r.parameter_keys ?? [],
      rank: Number(r.rank), snippet: r.snippet, matchedBy: r.matched as ItemHit['matchedBy'], authoritative: r.status === 'APPROVED',
    })));

    const documents = text ? await this.searchDocuments(p, text, q.equipmentType, q.includeDrafts) : [];
    const approved = items.filter((i) => i.authoritative).length + documents.filter((d) => d.authoritative).length;
    return {
      query: { ...q, statuses },
      items,
      documents,
      notice: approved === 0
        ? 'No approved engineering knowledge matches. Results, if any, are drafts for research only; an engineering source must be added and approved before this can guide work.'
        : items.some((i) => !i.authoritative) || documents.some((d) => !d.authoritative)
          ? 'Results marked DRAFT or UNDER REVIEW are not approved and must not be used as engineering requirements.'
          : null,
    };
  }

  private async searchDocuments(p: Principal, text: string, equipmentType?: string, includeDrafts?: boolean) {
    const statuses = this.statuses(includeDrafts);
    type Row = { reference_id: string; reference_key: string; title: string; kind: string; ref_status: Status; version_id: string; version_no: number; version_status: Status; rank: number; snippet: string | null; page: string | null };
    // Newest file version of each document whose status is allowed. The page is the last
    // [page N] marker before the passage the snippet was taken from (located by its first words).
    const rows = await this.prisma.$queryRaw<Row[]>`
      WITH query AS (SELECT websearch_to_tsquery('english', ${text}) AS tsq),
      latest AS (
        SELECT DISTINCT ON (v.reference_id) v.*
        FROM engineering_document_versions v
        WHERE v.status::text IN (${Prisma.join([...statuses, 'SUPERSEDED'])}) AND v.extracted_text IS NOT NULL
        ORDER BY v.reference_id, (v.status = 'APPROVED') DESC, v.version_no DESC
      ),
      hits AS (
        SELECT r.id AS reference_id, r.reference_key, r.title, r.kind::text AS kind, r.status::text AS ref_status,
               v.id AS version_id, v.version_no, v.status::text AS version_status, v.extracted_text,
               ts_rank(to_tsvector('english', coalesce(v.extracted_text, '')), query.tsq)::float8 AS rank,
               ts_headline('english', v.extracted_text, query.tsq, 'MaxWords=35, MinWords=15, StartSel=«, StopSel=»') AS snippet
        FROM latest v JOIN engineering_references r ON r.id = v.reference_id, query
        WHERE (r.company_id = ${p.companyId} OR r.company_id IS NULL)
          AND r.status::text IN (${Prisma.join(statuses)})
          ${equipmentType ? Prisma.sql`AND (cardinality(r.equipment_type_keys) = 0 OR ${equipmentType} = ANY(r.equipment_type_keys))` : Prisma.empty}
          AND to_tsvector('english', coalesce(v.extracted_text, '')) @@ query.tsq
        ORDER BY rank DESC
        LIMIT 30
      )
      SELECT reference_id, reference_key, title, kind, ref_status, version_id, version_no, version_status, rank, snippet,
             (regexp_match(substr(extracted_text, 1, greatest(strpos(extracted_text, left(translate(snippet, '«»', ''), 40)), 1)), '.*\\[page (\\d+)\\]'))[1] AS page
      FROM hits
      ORDER BY rank DESC`;
    return rows.map((r) => ({
      referenceId: r.reference_id, referenceKey: r.reference_key, title: r.title, kind: r.kind, status: r.ref_status,
      versionId: r.version_id, versionNo: r.version_no, versionStatus: r.version_status, rank: Number(r.rank), snippet: r.snippet,
      page: r.page ? Number(r.page) : null, authoritative: r.ref_status === 'APPROVED' && (r.version_status === 'APPROVED'),
    }));
  }

  /**
   * Everything known about an equipment type, optionally narrowed to a component, parameter or a
   * subject key (failure mode, requirement, procedure, rule): the approved items by category, the
   * relationship chain around the focus, approved documents, drafts (labelled), and the gaps.
   */
  async context(p: Principal, q: ContextQuery) {
    const statuses = this.statuses(true);
    const all = await this.prisma.knowledgeItem.findMany({
      where: { OR: [{ companyId: p.companyId }, { companyId: null }], equipmentTypeKeys: { has: q.equipmentType }, status: { in: statuses } },
      include: { links: true, sources: { include: { reference: { select: { id: true, referenceKey: true, title: true, status: true } } } } },
      orderBy: [{ knowledgeKey: 'asc' }, { version: 'desc' }],
    });
    // Tenant knowledge replaces platform knowledge of the same key; newest version per key and status.
    const tenantKeys = new Set(all.filter((i) => i.companyId).map((i) => i.knowledgeKey));
    const items = all
      .filter((i) => i.companyId || !tenantKeys.has(i.knowledgeKey))
      .filter((i) => !q.manufacturer || !i.manufacturer || i.manufacturer.toLowerCase() === q.manufacturer.toLowerCase());
    const approvedItems = items.filter((i) => i.status === 'APPROVED');
    const usable = q.includeDrafts ? items : approvedItems;

    const focus = new Set<string>();
    if (q.componentType) focus.add(nodeId('COMPONENT', q.componentType));
    if (q.parameterKey) focus.add(nodeId('PARAMETER', q.parameterKey));
    if (q.subjectKey) for (const t of ['FAILURE_MODE', 'REQUIREMENT', 'PROCEDURE', 'RULE', 'KNOWLEDGE_ITEM']) focus.add(nodeId(t, q.subjectKey));
    if (!focus.size) focus.add(nodeId('EQUIPMENT_TYPE', q.equipmentType));

    // Walk the relationships of usable items outward from the focus, up to four hops.
    const edges: GraphEdge[] = usable.flatMap((i) => i.links.map((l) => ({
      from: nodeId(l.fromType, l.fromKey), relation: l.relation, to: nodeId(l.toType, l.toKey), itemId: i.id, itemKey: i.knowledgeKey, status: i.status as Status,
    })));
    const reached = new Set(focus);
    const chain: GraphEdge[] = [];
    let frontier = [...focus];
    for (let hop = 0; hop < 4 && frontier.length; hop++) {
      const next: string[] = [];
      for (const e of edges) {
        if (chain.includes(e)) continue;
        // Follow edges forward from the focus; follow EQUIPMENT_TYPE/COMPONENT edges backward only to name the parent.
        const forward = frontier.includes(e.from);
        const backward = hop === 0 && frontier.includes(e.to) && (e.relation === 'HAS_COMPONENT' || e.relation === 'HAS_PARAMETER' || e.relation === 'HAS_FAILURE_MODE' || e.relation === 'INDICATED_BY' || e.relation === 'DETECTED_BY');
        if (!forward && !backward) continue;
        if (q.equipmentType && e.from === nodeId('EQUIPMENT_TYPE', q.equipmentType) && hop > 0) continue;
        chain.push(e);
        for (const n of [e.from, e.to]) if (!reached.has(n)) { reached.add(n); next.push(n); }
      }
      frontier = next;
    }

    const vocab = await this.vocabulary.load(p.companyId);
    const keyLabels = await this.knowledge.nodeLabels(p, [...reached].map((n) => n.slice(n.indexOf(':') + 1)));
    const explicit = new Map<string, string>();
    for (const i of usable) for (const l of i.links) {
      if (l.fromLabel) explicit.set(nodeId(l.fromType, l.fromKey), l.fromLabel);
      if (l.toLabel) explicit.set(nodeId(l.toType, l.toKey), l.toLabel);
    }
    const nodes: GraphNode[] = [...reached].map((id) => {
      const type = id.slice(0, id.indexOf(':'));
      const key = id.slice(id.indexOf(':') + 1);
      return { id, type, key, label: explicit.get(id) ?? vocab.labels.get(key) ?? keyLabels.get(key) ?? key };
    });

    // Items relevant to the focus: tagged with the component/parameter, or asserting a chain edge.
    const chainItems = new Set(chain.map((e) => e.itemId));
    const relevant = (i: (typeof items)[number]) =>
      (!q.componentType && !q.parameterKey && !q.subjectKey) ||
      (q.componentType && i.componentTypes.includes(q.componentType)) ||
      (q.parameterKey && i.parameterKeys.includes(q.parameterKey)) ||
      (q.subjectKey && i.knowledgeKey === q.subjectKey) ||
      chainItems.has(i.id);
    const summarise = (i: (typeof items)[number]) => ({
      id: i.id, knowledgeKey: i.knowledgeKey, version: i.version, title: i.title, summary: i.summary, category: i.category, status: i.status,
      scope: i.companyId ? 'TENANT' : 'PLATFORM', authoritative: i.status === 'APPROVED', illustrative: i.illustrative,
      sources: i.sources.map((s) => ({ referenceId: s.reference.id, referenceKey: s.reference.referenceKey, title: s.reference.title, locator: s.locator, status: s.reference.status })),
    });
    const byCategory: Record<string, ReturnType<typeof summarise>[]> = {};
    for (const i of approvedItems.filter(relevant)) (byCategory[i.category] ??= []).push(summarise(i));
    const drafts = items.filter((i) => i.status !== 'APPROVED' && relevant(i)).map(summarise);

    const documents = await this.prisma.engineeringReference.findMany({
      where: {
        OR: [{ companyId: p.companyId }, { companyId: null }],
        status: q.includeDrafts ? { in: statuses } : 'APPROVED',
        AND: [
          { OR: [{ equipmentTypeKeys: { has: q.equipmentType } }, { citations: { some: { itemId: { in: approvedItems.filter(relevant).map((i) => i.id) } } } }] },
          ...(q.componentType ? [{ OR: [{ componentTypes: { has: q.componentType } }, { componentTypes: { isEmpty: true } }] }] : []),
        ],
      },
      select: { id: true, referenceKey: true, title: true, kind: true, publisher: true, documentNumber: true, edition: true, status: true },
      orderBy: { referenceKey: 'asc' },
      take: 50,
    });

    const gaps: string[] = [];
    const approvedRelevant = approvedItems.filter(relevant);
    if (!approvedRelevant.length) gaps.push(`No approved engineering knowledge for ${[q.equipmentType, q.componentType, q.parameterKey, q.subjectKey].filter(Boolean).join(' / ')}. Engineering approval or additional documentation is required.`);
    if (drafts.length) gaps.push(`${drafts.length} related item(s) exist as drafts or under review and are not approved.`);
    if (!documents.some((d) => d.status === 'APPROVED')) gaps.push('No approved source document is associated with this equipment context.');
    for (const n of nodes.filter((x) => x.type === 'FAILURE_MODE')) {
      if (!chain.some((e) => e.from === n.id && e.relation === 'ADDRESSED_BY')) gaps.push(`Failure mode "${n.label}" has no approved maintenance requirement addressing it.`);
    }
    for (const n of nodes.filter((x) => x.type === 'REQUIREMENT')) {
      if (!chain.some((e) => e.from === n.id && e.relation === 'PERFORMED_BY')) gaps.push(`Requirement ${n.key} has no procedure linked in approved knowledge.`);
    }

    return {
      query: q,
      authoritative: byCategory,
      drafts,
      graph: { focus: [...focus], nodes, edges: chain },
      documents: documents.map((d) => ({ ...d, authoritative: d.status === 'APPROVED' })),
      gaps,
    };
  }
}

/** Where a tenant has its own version of a platform key, drop the platform hit. */
function preferTenant(hits: ItemHit[]): ItemHit[] {
  const tenant = new Set(hits.filter((h) => h.scope === 'TENANT').map((h) => h.knowledgeKey));
  return hits.filter((h) => h.scope === 'TENANT' || !tenant.has(h.knowledgeKey));
}
