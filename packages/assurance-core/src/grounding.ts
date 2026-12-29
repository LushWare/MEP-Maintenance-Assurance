/**
 * Grounded answers from approved engineering knowledge (doc 26 §4).
 *
 * The knowledge assistant answers ONLY from passages of APPROVED knowledge items and APPROVED
 * document versions that retrieval found. Every statement of an answer cites the passages it
 * rests on. Whether the statements are quoted (extractive) or written by a language model, the
 * same check applies before anything is shown:
 *  - every statement cites at least one passage that was offered;
 *  - every number in a statement appears in a passage it cites, so no limit, setting, interval
 *    or other value can be introduced that the approved knowledge does not contain.
 * The check cannot prove that a paraphrase means what the passage means; that is why every
 * statement links to its passage, and why the extractive answer is the default.
 */

export interface Passage {
  /** Stable within one answer: P1, P2, ... */
  id: string;
  source: 'ITEM' | 'DOCUMENT';
  title: string;
  text: string;
}

export interface Statement {
  text: string;
  citations: string[];
}

export type GroundingCheck = { ok: true } | { ok: false; problems: string[] };

export const MAX_STATEMENTS = 8;
export const MAX_STATEMENT_CHARS = 600;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'was', 'were', 'what', 'which', 'when', 'where', 'who', 'why', 'how', 'does', 'did', 'can', 'could',
  'should', 'would', 'will', 'with', 'from', 'that', 'this', 'these', 'those', 'into', 'onto', 'about', 'there', 'their', 'them',
  'they', 'has', 'have', 'had', 'its', 'not', 'but', 'any', 'all', 'our', 'you', 'your', 'per', 'than', 'then', 'also', 'such',
  'may', 'must', 'shall', 'been', 'being', 'is', 'it', 'of', 'on', 'in', 'to', 'a', 'an', 'or', 'by', 'be', 'as', 'at', 'do',
]);

/** Crude English stem, enough to match "filters"/"filter" and "loading"/"loaded". */
function stem(w: string): string {
  for (const suffix of ['ing', 'ed', 'es', 's']) {
    if (w.length > suffix.length + 3 && w.endsWith(suffix)) return w.slice(0, -suffix.length);
  }
  return w;
}

export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z0-9_-]+/g) ?? []).filter((w) => w.length >= 3 && !STOPWORDS.has(w)).map(stem);
}

/** Sentences of a passage. Lines and page markers end a sentence; highlight markers are dropped. */
export function sentences(text: string): string[] {
  return text
    .replace(/[«»]/g, '')
    .split(/\[page \d+\]|\r?\n+/)
    .flatMap((line) => line.replace(/\s+/g, ' ').trim().split(/(?<=[.!?;])\s+(?=[A-Z0-9(])/))
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
}

/** A real sentence ends in punctuation; a heading or label line ("AHU filter guidance") does not. */
const punctuated = (s: string) => /[.!?;:]["')\]]?$/.test(s);

/** How many of the question's terms a text contains. */
export function matchCount(question: string, text: string): number {
  const t = new Set(terms(text));
  return [...new Set(terms(question))].filter((w) => t.has(w)).length;
}

/**
 * Terms a passage or quoted sentence must share with the question to count as relevant: all of
 * them for a one- or two-term question, otherwise at least two and at least 40 %. One shared
 * word ("causes", "pump") is not evidence that the text answers the question.
 */
export function requiredMatches(question: string): number {
  const n = new Set(terms(question)).size;
  return n <= 2 ? n : Math.max(2, Math.ceil(n * 0.4));
}

export function isRelevant(question: string, text: string): boolean {
  const need = requiredMatches(question);
  return need > 0 && matchCount(question, text) >= need;
}

/**
 * The best part of a long text for a question: the page (from [page N] markers) holding the
 * best-matching sentence, cut to the sentences around it up to maxChars. Null when no sentence
 * is relevant enough.
 */
export function bestPassage(text: string, question: string, maxChars = 1500): { text: string; page: number | null } | null {
  const parts = text.split(/\[page (\d+)\]/);
  const pages: { page: number | null; sentences: string[] }[] = [{ page: null, sentences: sentences(parts[0] ?? '') }];
  for (let i = 1; i < parts.length; i += 2) pages.push({ page: Number(parts[i]), sentences: sentences(parts[i + 1] ?? '') });
  // On equal matches a sentence beats a heading, so a title line before the first page marker
  // does not take the place of the page that says the same thing.
  let best: { p: number; s: number; hits: number; score: number } | null = null;
  pages.forEach((pg, p) => pg.sentences.forEach((sentence, s) => {
    const hits = matchCount(question, sentence);
    const score = hits + (punctuated(sentence) ? 0.5 : 0);
    if (!best || score > best.score) best = { p, s, hits, score };
  }));
  const found = best as { p: number; s: number; hits: number; score: number } | null;
  if (!found || found.hits === 0) return null;
  const { sentences: list, page } = pages[found.p]!;
  // Whole page when it fits, else a window of sentences around the best one.
  let lo = found.s, hi = found.s;
  let len = list[found.s]!.length;
  while (lo > 0 || hi < list.length - 1) {
    const next = hi < list.length - 1 ? list[hi + 1]!.length + 1 : Infinity;
    const prev = lo > 0 ? list[lo - 1]!.length + 1 : Infinity;
    const take = next <= prev ? 'next' : 'prev';
    const add = take === 'next' ? next : prev;
    if (len + add > maxChars) break;
    len += add;
    if (take === 'next') hi++; else lo--;
  }
  const window = list.slice(lo, hi + 1).join(' ');
  return isRelevant(question, window) ? { text: window, page } : null;
}

/** Every number written in a text, normalised (1,200 -> 1200; 2.50 -> 2.5). Passage markers like [P2] are ignored. */
export function numbersIn(text: string): string[] {
  const stripped = text.replace(/\[P\d+\]/g, ' ');
  const found = stripped.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? [];
  return found.map((n) => {
    const plain = n.replace(/,/g, '');
    return plain.includes('.') ? plain.replace(/0+$/, '').replace(/\.$/, '') : plain.replace(/^0+(?=\d)/, '');
  });
}

/**
 * The extractive answer: for the passages that share the most terms with the question, the
 * best-matching sentence (sharing enough terms with the question, together with the passage
 * title; see requiredMatches), quoted verbatim, citing its passage. No words are added.
 */
export function extractiveAnswer(question: string, passages: Passage[], maxStatements = 4): Statement[] {
  const q = new Set(terms(question));
  if (!q.size) return [];
  const need = requiredMatches(question);
  const scored = passages.flatMap((p, order) => {
    // The passage title names its subject ("Filter loading"), so its terms count towards a
    // sentence's relevance; the sentence itself must still share at least one term.
    const title = new Set(terms(p.title));
    const best = sentences(p.text)
      .map((s) => {
        const own = new Set(terms(s));
        let hits = 0, ownHits = 0;
        for (const w of q) {
          if (own.has(w)) ownHits++;
          if (own.has(w) || title.has(w)) hits++;
        }
        return { s, hits, ownHits, sentence: punctuated(s) ? 1 : 0 };
      })
      .filter((x) => x.ownHits > 0 && x.hits >= need)
      .sort((a, b) => b.hits - a.hits || b.sentence - a.sentence || a.s.length - b.s.length)[0];
    return best ? [{ passage: p, sentence: best.s, hits: best.hits, order }] : [];
  });
  scored.sort((a, b) => b.hits - a.hits || a.order - b.order);
  const seen = new Set<string>();
  const out: Statement[] = [];
  for (const x of scored) {
    if (out.length >= maxStatements) break;
    const key = x.sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: x.sentence.length > MAX_STATEMENT_CHARS ? `${x.sentence.slice(0, MAX_STATEMENT_CHARS - 1)}…` : x.sentence, citations: [x.passage.id] });
  }
  return out;
}

/** The check every answer passes before it is shown or stored. */
export function checkGrounding(statements: Statement[], passages: Passage[]): GroundingCheck {
  const problems: string[] = [];
  const byId = new Map(passages.map((p) => [p.id, p]));
  if (statements.length > MAX_STATEMENTS) problems.push(`more than ${MAX_STATEMENTS} statements`);
  statements.forEach((st, i) => {
    const n = i + 1;
    const text = st.text?.trim() ?? '';
    if (!text) problems.push(`statement ${n} is empty`);
    if (text.length > MAX_STATEMENT_CHARS) problems.push(`statement ${n} is longer than ${MAX_STATEMENT_CHARS} characters`);
    const cited = (st.citations ?? []).filter((c, j, all) => all.indexOf(c) === j);
    if (!cited.length) problems.push(`statement ${n} cites no passage`);
    const unknown = cited.filter((c) => !byId.has(c));
    if (unknown.length) problems.push(`statement ${n} cites passages that were not offered: ${unknown.join(', ')}`);
    const available = new Set(cited.flatMap((c) => (byId.has(c) ? numbersIn(byId.get(c)!.text) : [])));
    const invented = numbersIn(text).filter((x) => !available.has(x));
    if (invented.length) problems.push(`statement ${n} contains values not in its cited passages: ${[...new Set(invented)].join(', ')}`);
  });
  return problems.length ? { ok: false, problems } : { ok: true };
}
