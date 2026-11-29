import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { canonicalKey, clip, maskPhone, nameKey, phoneKey } from '../src/domain/normalize';

describe('canonicalKey', () => {
  const same: [string, string][] = [
    ['zf 1042', 'ZF1042'],
    ['ZF-1042', 'ZF1042'],
    ['Z.F/1042', 'ZF1042'],
    ['ACC ZF1042', 'ZF1042'],
    ['A/C: zf-1042', 'ZF1042'],
    ['account no zf1042', 'ZF1042'],
    ['  acct  # ZF1042 ', 'ZF1042'],
    ['ＺＦ１０４２', 'ZF1042'],
  ];
  it.each(same)('%j becomes %s', (raw, key) => expect(canonicalKey(raw)).toBe(key));

  it('keeps a prefix when removing it would leave almost nothing', () => {
    expect(canonicalKey('NO1')).toBe('NO1');
    expect(canonicalKey('ACC')).toBe('ACC');
  });
  it('removes extra business prefixes, longest first', () => {
    expect(canonicalKey('BB10432', ['BB'])).toBe('10432');
    expect(canonicalKey('acc bb-10432', ['bb'])).toBe('10432');
  });
  it('is idempotent for any text', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }),
        (s, extra) => {
          const once = canonicalKey(s, extra);
          expect(canonicalKey(once, extra)).toBe(once);
        },
      ),
    );
  });
  it('handles a very long account string without trouble', () => {
    const long = 'ACC' + '1'.repeat(50_000);
    expect(canonicalKey(long)).toBe('1'.repeat(50_000));
  });
});

describe('nameKey', () => {
  it('ignores case, order and punctuation', () => {
    expect(nameKey('Wanjiru, Grace')).toBe(nameKey('grace wanjiru'));
    expect(nameKey('Grace Wanjiru')).toBe('GRACE WANJIRU');
  });
  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 50 }), (s) => {
        expect(nameKey(nameKey(s))).toBe(nameKey(s));
      }),
    );
  });
});

describe('phoneKey', () => {
  it('compares full numbers by their last nine digits', () => {
    const forms = ['0712 345 678', '+254712345678', '254712345678', '712345678'];
    for (const f of forms) expect(phoneKey(f)).toEqual({ key: '712345678', masked: false });
  });
  it('treats masked numbers as weak and keeps the visible digits', () => {
    expect(phoneKey('2547***5678')).toEqual({ key: 'M:2547*5678', masked: true });
    expect(phoneKey('2547*****5678')).toEqual({ key: 'M:2547*5678', masked: true });
  });
  it('refuses numbers with too little to compare', () => {
    expect(phoneKey('')).toBeNull();
    expect(phoneKey('0712')).toBeNull();
    expect(phoneKey('**567')).toBeNull();
  });
});

describe('maskPhone', () => {
  it('hides the middle and never shows more than seven digits of a full number', () => {
    expect(maskPhone('254012345678')).toBe('2540•••••678');
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9]{9,13}$/), (num) => {
        const shown = maskPhone(num).replace(/[^0-9]/g, '').length;
        expect(shown).toBeLessThanOrEqual(7);
      }),
    );
  });
  it('leaves already masked text alone and hides very short numbers entirely', () => {
    expect(maskPhone('2547***678')).toBe('2547***678');
    expect(maskPhone('0712')).toBe('••••');
    expect(maskPhone('')).toBe('');
  });
});

describe('clip', () => {
  it('shortens long text and keeps short text', () => {
    expect(clip('abc', 5)).toBe('abc');
    expect(clip('abcdef', 3)).toBe('abc…');
  });
});
