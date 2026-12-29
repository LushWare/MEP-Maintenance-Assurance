import { bestPassage, checkGrounding, extractiveAnswer, isRelevant, numbersIn, requiredMatches, sentences, type Passage } from '../src';

const P: Passage[] = [
  {
    id: 'P1', source: 'ITEM', title: 'Filter loading',
    text: 'Filter loading raises the pressure drop across the filter bank. Loading is detected by a rising differential pressure trend. Replace filters when the approved final pressure drop is reached.',
  },
  {
    id: 'P2', source: 'DOCUMENT', title: 'OEM manual',
    text: '[page 12] The «belt» tension is checked after 24 hours of running. Deflection is measured at the span midpoint.',
  },
  { id: 'P3', source: 'ITEM', title: 'Unrelated', text: 'Chilled-water pumps are mounted on inertia bases to limit vibration transmission.' },
];

describe('grounded answers', () => {
  it('normalises numbers and ignores passage markers', () => {
    expect(numbersIn('1,200 Pa and 2.50 m/s, 007 units [P3]')).toEqual(['1200', '2.5', '7']);
    expect(numbersIn('no values here [P12]')).toEqual([]);
  });

  it('splits sentences at lines and page markers, and drops highlight markers', () => {
    expect(sentences(P[1]!.text)).toEqual(['The belt tension is checked after 24 hours of running.', 'Deflection is measured at the span midpoint.']);
    expect(sentences('AHU filter bank guidance\n[page 1]\nFilter loading raises pressure. Inspect the seals.')).toEqual(['AHU filter bank guidance', 'Filter loading raises pressure.', 'Inspect the seals.']);
  });

  it('needs more than one shared word before a text counts as relevant', () => {
    expect(requiredMatches('How is filter loading detected?')).toBe(2);
    expect(requiredMatches('What causes cavitation in a chilled-water pump impeller?')).toBe(2);
    expect(requiredMatches('belts')).toBe(1);
    expect(isRelevant('What causes cavitation in a chilled-water pump impeller?', 'Potential causes: normal particulate loading over run hours.')).toBe(false);
    expect(isRelevant('How is filter loading detected?', 'Filter loading raises differential pressure.')).toBe(true);
    expect(extractiveAnswer('What causes cavitation in a chilled-water pump impeller?', [{ id: 'P1', source: 'ITEM', title: 'x', text: 'Potential causes: normal particulate loading over run hours.' }])).toEqual([]);
  });

  it('finds the page and the sentences around the best match in a long document', () => {
    const doc = 'Manual title\n[page 1]\nGeneral safety. Isolate the unit first.\n[page 2]\nFan bearings are greased yearly. Belt tension is checked after running in. Check pulley alignment with a straight edge.\n[page 3]\nElectrical checks.';
    const p = bestPassage(doc, 'When is belt tension checked?', 80);
    expect(p?.page).toBe(2);
    expect(p?.text).toContain('Belt tension is checked after running in.');
    expect(p!.text.length).toBeLessThanOrEqual(80);
    expect(bestPassage(doc, 'refrigerant superheat', 500)).toBeNull();
  });

  it('quotes the best sentence of each matching passage, citing it', () => {
    const a = extractiveAnswer('How is filter loading detected?', P);
    expect(a[0]).toEqual({ text: 'Loading is detected by a rising differential pressure trend.', citations: ['P1'] });
    expect(a.every((s) => s.citations.length === 1)).toBe(true);
    expect(a.some((s) => s.citations[0] === 'P3')).toBe(false);
    expect(checkGrounding(a, P)).toEqual({ ok: true });
  });

  it('counts the passage title towards relevance, but quotes only sentences that share a term', () => {
    const item: Passage = { id: 'P1', source: 'ITEM', title: 'Excessive filter resistance (filter loading)', text: 'Particulate loading raises resistance. Detected by differential pressure at a stable operating point. Replace per the approved setting.' };
    const a = extractiveAnswer('How is filter loading detected?', [item]);
    expect(a[0]!.text).toBe('Detected by differential pressure at a stable operating point.');
    expect(a.some((s) => s.text.startsWith('Replace'))).toBe(false);
  });

  it('returns nothing when the question shares no terms with the passages', () => {
    expect(extractiveAnswer('What is the refrigerant charge?', P)).toEqual([]);
    expect(extractiveAnswer('how?', P)).toEqual([]);
  });

  it('accepts a paraphrase that cites its passage and adds no values', () => {
    expect(checkGrounding([{ text: 'Check belt tension after 24 hours of running [P2].', citations: ['P2'] }], P)).toEqual({ ok: true });
  });

  it('refuses a value the cited passage does not contain (an invented threshold)', () => {
    const r = checkGrounding([{ text: 'Replace filters when the pressure drop reaches 250 Pa.', citations: ['P1'] }], P);
    expect(r).toEqual({ ok: false, problems: ['statement 1 contains values not in its cited passages: 250'] });
  });

  it('refuses a value that exists only in a passage the statement does not cite', () => {
    const r = checkGrounding([{ text: 'Filters are checked after 24 hours.', citations: ['P1'] }], P);
    expect(r.ok).toBe(false);
  });

  it('refuses uncited statements, unknown passages and empty text', () => {
    const r = checkGrounding([
      { text: 'Filters load over time.', citations: [] },
      { text: 'Belts stretch.', citations: ['P9'] },
      { text: '  ', citations: ['P1'] },
    ], P);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems).toContain('statement 1 cites no passage');
      expect(r.problems).toContain('statement 2 cites passages that were not offered: P9');
      expect(r.problems).toContain('statement 3 is empty');
    }
  });

  it('prefers a sentence to a heading that matches as well (title line before the first page)', () => {
    const doc = 'AHU filter bank guidance\n[page 1]\nFilter loading raises the pressure drop across the filter bank. Inspect the frames and seals.';
    expect(bestPassage(doc, 'filter bank loading')).toEqual({ text: 'Filter loading raises the pressure drop across the filter bank. Inspect the frames and seals.', page: 1 });
    const out = extractiveAnswer('filter bank', [{ id: 'P1', source: 'DOCUMENT', title: 'Guide', text: 'AHU filter bank guidance\nThe filter bank is inspected for bypass at the seals.' }]);
    expect(out[0]?.text).toBe('The filter bank is inspected for bypass at the seals.');
  });

  it('caps the number of statements', () => {
    const many = Array.from({ length: 9 }, () => ({ text: 'Filter loading raises the pressure drop.', citations: ['P1'] }));
    expect(checkGrounding(many, P).ok).toBe(false);
  });
});
