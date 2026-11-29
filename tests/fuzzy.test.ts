import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FuzzyIndex, singleEdit } from '../src/domain/fuzzy';

describe('singleEdit', () => {
  it.each([
    ['ZF1042', 'ZF1043', 'substitution'],
    ['ZF1042', 'ZF104', 'deletion'],
    ['ZF1042', 'ZF10422', 'insertion'],
    ['ZF1042', 'ZF1024', 'swap'],
    ['ZF1042', 'ZF1042', null],
    ['ZF1042', 'ZF1099', null],
    ['ZF1042', 'ZF10', null],
    ['ZF1042', 'Z1F042', 'swap'],
  ] as const)('%s vs %s is %s', (a, b, expected) => {
    expect(singleEdit(a, b)).toBe(expected);
  });

  it('is symmetric about whether the strings are one edit apart', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z0-9]{0,8}$/),
        fc.stringMatching(/^[A-Z0-9]{0,8}$/),
        (a, b) => {
          expect(singleEdit(a, b) === null).toBe(singleEdit(b, a) === null);
        },
      ),
    );
  });
});

describe('FuzzyIndex', () => {
  const build = (keys: string[]) => {
    const idx = new FuzzyIndex();
    keys.forEach((k, i) => idx.add(i + 1, k));
    return idx;
  };

  it('finds every key one edit away and nothing else', () => {
    const idx = build(['ZF1042', 'ZF1043', 'ZF2042', 'QQ9999', 'ZF10']);
    const hits = idx.find('ZF1042');
    expect(hits.map((h) => h.key)).toEqual(['ZF1043', 'ZF2042']);
  });

  it('ignores keys and queries shorter than four characters', () => {
    const idx = build(['AB1', 'AB12']);
    expect(idx.find('AB2')).toEqual([]);
    expect(idx.find('AB13').map((h) => h.key)).toEqual(['AB12']);
  });

  it('agrees with a brute force search', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[A-C0-2]{4,6}$/), { minLength: 1, maxLength: 25 }),
        fc.stringMatching(/^[A-C0-2]{4,6}$/),
        (keys, query) => {
          const unique = [...new Set(keys)];
          const idx = build(unique);
          const expected = unique.filter((k) => singleEdit(query, k) !== null).sort();
          expect(
            idx
              .find(query)
              .map((h) => h.key)
              .sort(),
          ).toEqual(expected);
        },
      ),
      { numRuns: 300 },
    );
  });
});
