/**
 * storableJson (DEF-002, ADR-099): a value hashed and then written to a JSON column must be
 * stored exactly as hashed. The Prisma query engine does not round-trip every 17-digit double,
 * so numbers are rounded to 15 significant digits before both the hash and the write.
 */
import { canonicalJson, storableJson, STORABLE_NUMBER_DIGITS } from '../src';

describe('storableJson', () => {
  it('rounds non-integer numbers to 15 significant digits and keeps integers', () => {
    const v = storableJson({ slope: -2181.9514767748706, mean: 258.70000000000005, count: 15, big: 9007199254740991, tiny: 1.234567890123456789e-12 });
    expect(v.slope).toBe(-2181.95147677487);
    expect(v.mean).toBe(258.7);
    expect(v.count).toBe(15);
    expect(v.big).toBe(9007199254740991);
    expect(v.tiny).toBe(1.23456789012346e-12);
    expect(STORABLE_NUMBER_DIGITS).toBe(15);
  });

  it('is idempotent and survives a JSON text round trip unchanged', () => {
    const once = storableJson({ a: [Math.PI, Math.E, 0.1 + 0.2, 1e-300, 123456.789012345678] });
    expect(storableJson(once)).toEqual(once);
    expect(JSON.parse(JSON.stringify(once))).toEqual(once);
    expect(canonicalJson(JSON.parse(JSON.stringify(once)))).toBe(canonicalJson(once));
  });

  it('turns Dates into ISO strings (canonicalJson would hash a Date as {})', () => {
    const at = new Date('2026-12-30T10:10:27.318Z');
    const v = storableJson({ at, nested: [{ at }] }) as unknown as { at: string; nested: { at: string }[] };
    expect(v.at).toBe('2026-12-30T10:10:27.318Z');
    expect(v.nested[0]!.at).toBe('2026-12-30T10:10:27.318Z');
    expect(canonicalJson({ at })).toBe('{"at":{}}');
    expect(canonicalJson(v)).toBe('{"at":"2026-12-30T10:10:27.318Z","nested":[{"at":"2026-12-30T10:10:27.318Z"}]}');
  });

  it('drops undefined members as storage does, and keeps null, strings and booleans', () => {
    const v = storableJson({ a: undefined, b: null, c: 'x', d: true, e: [undefined, 1] }) as Record<string, unknown>;
    expect('a' in v).toBe(false);
    expect(v).toEqual({ b: null, c: 'x', d: true, e: [null, 1] });
  });

  it('leaves non-finite numbers for JSON to handle (null), as before', () => {
    expect(JSON.stringify(storableJson({ x: Number.NaN, y: Infinity }))).toBe('{"x":null,"y":null}');
  });
});
