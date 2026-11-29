import { describe, expect, it } from 'vitest';
import {
  RULES,
  matchPayment,
  mergeCandidates,
  ruleAutoAccepts,
  rowKeys,
} from '../src/domain/rules';
import { DEFAULT_SETTINGS } from '../src/domain/types';
import { index, payment } from './helpers';

const ids = (r: ReturnType<typeof matchPayment>) => r.candidates.map((c) => c.accountId);

describe('rule 1: exact account number', () => {
  it('accepts on its own and explains itself', () => {
    const r = matchPayment(payment({ account: 'ZF1042' }), index());
    expect(r.state).toBe('matched');
    expect(r.accepted).toMatchObject({ accountId: 1, rule: 'exact', confidence: 'exact' });
    expect(r.accepted?.reason).toContain('exactly');
  });
  it('is case and space sensitive: that is rule 2’s job', () => {
    const r = matchPayment(payment({ account: 'zf1042' }), index());
    expect(r.accepted?.rule).toBe('normalised');
  });
  it('wins over a normalised twin: ZF-3001 is exact for account 4 even though ZF3001 is account 5', () => {
    const r = matchPayment(payment({ account: 'ZF-3001' }), index());
    expect(r.accepted).toMatchObject({ accountId: 4, rule: 'exact' });
  });
});

describe('rule 2: normalised account number', () => {
  it.each(['zf 1042', 'ZF-1042', 'acc zf1042', 'A/C ZF 1042', ' Zf1042 ', 'Z F 1 0 4 2'])(
    'accepts %j',
    (text) => {
      const r = matchPayment(payment({ account: text }), index());
      expect(r.state).toBe('matched');
      expect(r.accepted).toMatchObject({ accountId: 1, rule: 'normalised', confidence: 'strong' });
    },
  );
  it('does not accept when two accounts share the normalised form, and says so', () => {
    const r = matchPayment(payment({ account: 'zf 3001', amountCents: 1 }), index());
    expect(r.state).toBe('suggested');
    expect(r.accepted).toBeUndefined();
    // The two ambiguous accounts rank first; account 3 (ZF2001) trails as a one-character fuzzy neighbour.
    expect(ids(r).slice(0, 2).sort()).toEqual([4, 5]);
    expect(r.exceptionKind).toBe('ambiguous');
    expect(r.note).toContain('More than one account');
  });
  it('uses the business prefix when the payer typed only digits', () => {
    const r = matchPayment(
      payment({ account: '1042' }),
      index({ settings: { implicitPrefix: 'ZF' } }),
    );
    expect(r.accepted).toMatchObject({ accountId: 1, rule: 'normalised' });
    expect(rowKeys('1042', DEFAULT_SETTINGS)).toEqual(['1042']);
  });
  it('removes a configured extra prefix', () => {
    const r = matchPayment(
      payment({ account: 'KC-ZF1042' }),
      index({ settings: { extraPrefixes: ['KC'] } }),
    );
    expect(r.accepted).toMatchObject({ accountId: 1 });
  });
});

describe('rule 3: amount and date', () => {
  it('suggests, but does not accept, when switched off', () => {
    const r = matchPayment(payment({ account: '', amountCents: 180000 }), index());
    expect(r.state).toBe('suggested');
    expect(r.candidates[0]).toMatchObject({ accountId: 2, confidence: 'plausible' });
    expect(r.candidates[0]?.evidence[0]?.text).toContain('INV-2');
  });
  it('accepts when the user switches it on and exactly one invoice fits', () => {
    const r = matchPayment(
      payment({ account: '', amountCents: 180000 }),
      index({ settings: { autoAccept: { amount_date: true, phone: false } } }),
    );
    expect(r.accepted).toMatchObject({ accountId: 2, rule: 'amount_date' });
  });
  it('never accepts when two invoices share the amount, even when switched on', () => {
    const r = matchPayment(
      payment({ account: '', amountCents: 99900 }),
      index({ settings: { autoAccept: { amount_date: true, phone: false } } }),
    );
    expect(r.state).toBe('suggested');
    expect(ids(r).sort()).toEqual([3, 6]);
    expect(r.candidates.every((c) => c.confidence === 'weak')).toBe(true);
  });
  it('ignores invoices outside the date window', () => {
    const r = matchPayment(
      payment({
        account: '',
        amountCents: 180000,
        completedAt: Date.parse('2027-02-01T00:00:00Z'),
      }),
      index(),
    );
    expect(r.state).toBe('unmatched');
  });
});

describe('rule 4: known payer phone', () => {
  const phones = [{ phoneKey: '712345678', accountId: 3 }];
  it('suggests the account that phone paid before', () => {
    const r = matchPayment(
      payment({ account: 'xyz', amountCents: 5, phone: '+254 712 345 678' }),
      index({ phones }),
    );
    expect(r.state).toBe('suggested');
    expect(r.candidates[0]).toMatchObject({ accountId: 3, confidence: 'plausible' });
  });
  it('accepts only when switched on', () => {
    const r = matchPayment(
      payment({ account: 'xyz', amountCents: 5, phone: '0712345678' }),
      index({ phones, settings: { autoAccept: { amount_date: false, phone: true } } }),
    );
    expect(r.accepted).toMatchObject({ accountId: 3, rule: 'phone' });
  });
  it('treats a masked number as weak', () => {
    const r = matchPayment(
      payment({ account: 'xyz', amountCents: 5, phone: '2547***5678' }),
      index({ phones: [{ phoneKey: 'M:2547*5678', accountId: 3 }] }),
    );
    expect(r.candidates[0]?.confidence).toBe('weak');
  });
  it('does not accept when one phone paid two accounts', () => {
    const r = matchPayment(
      payment({ account: 'xyz', amountCents: 5, phone: '0712345678' }),
      index({
        phones: [
          { phoneKey: '712345678', accountId: 3 },
          { phoneKey: '712345678', accountId: 2 },
        ],
        settings: { autoAccept: { amount_date: false, phone: true } },
      }),
    );
    expect(r.state).toBe('suggested');
    expect(r.accepted).toBeUndefined();
  });
});

describe('rule 5: name typed as the reference', () => {
  it('suggests the customer with the same words in any order', () => {
    const r = matchPayment(payment({ account: 'wanjiru grace', amountCents: 5 }), index());
    expect(r.state).toBe('suggested');
    expect(r.candidates[0]).toMatchObject({ accountId: 1, confidence: 'plausible' });
  });
  it('needs at least two words, so a first name alone proves nothing', () => {
    expect(matchPayment(payment({ account: 'Grace', amountCents: 5 }), index()).state).toBe(
      'unmatched',
    );
  });
});

describe('rule 6: fuzzy account number', () => {
  it.each([
    ['ZF1044', 'one character is different'],
    ['ZF104', 'one character is missing'],
    ['ZF10422', 'one extra character was typed'],
    ['ZF1024', 'swapped'],
  ])('suggests for %s', (text, words) => {
    const r = matchPayment(payment({ account: text, amountCents: 5 }), index());
    expect(r.state).toBe('suggested');
    expect(r.accepted).toBeUndefined();
    expect(r.candidates.every((c) => c.confidence === 'weak')).toBe(true);
    expect(r.candidates[0]?.evidence[0]?.text).toContain(words);
  });
  it('lists both neighbours when the slip is between two real accounts', () => {
    const r = matchPayment(payment({ account: 'ZF1041', amountCents: 5 }), index());
    expect(ids(r).sort()).toEqual([1, 2]);
  });
  it('does nothing for two edits', () => {
    expect(matchPayment(payment({ account: 'ZF1099', amountCents: 5 }), index()).state).toBe(
      'unmatched',
    );
  });
});

describe('unmatched rows', () => {
  it('says whether the account was blank or unknown, and holds rather than guesses', () => {
    const blank = matchPayment(payment({ account: '', amountCents: 5 }), index());
    expect(blank).toMatchObject({ state: 'unmatched', exceptionKind: 'no_account_text' });
    const unknown = matchPayment(payment({ account: 'NOPE-77', amountCents: 5 }), index());
    expect(unknown).toMatchObject({ state: 'unmatched', exceptionKind: 'unknown_account' });
    expect(unknown.note).toContain('Held, not guessed');
  });
});

describe('combining evidence', () => {
  it('raises confidence one step when two different rules agree, never to exact', () => {
    const r = matchPayment(payment({ account: 'ZF1044', amountCents: 250000 }), index());
    const top = r.candidates[0];
    expect(top?.accountId).toBe(1);
    expect(new Set(top?.evidence.map((e) => e.rule))).toEqual(new Set(['amount_date', 'fuzzy']));
    expect(top?.confidence).toBe('strong');
    expect(r.state).toBe('suggested');
  });
  it('ranks candidates deterministically', () => {
    const a = mergeCandidates([
      {
        accountId: 2,
        confidence: 'weak',
        evidence: [{ rule: 'fuzzy', confidence: 'weak', text: 'x' }],
      },
      {
        accountId: 1,
        confidence: 'weak',
        evidence: [{ rule: 'fuzzy', confidence: 'weak', text: 'y' }],
      },
    ]);
    expect(a.map((c) => c.accountId)).toEqual([1, 2]);
  });
});

describe('rule metadata', () => {
  it('lists the rules in the documented order', () => {
    expect(RULES.map((r) => r.id)).toEqual([
      'exact',
      'normalised',
      'amount_date',
      'phone',
      'name',
      'fuzzy',
    ]);
  });
  it('allows only exact and normalised by default, and never fuzzy or name', () => {
    const on = RULES.filter((r) => ruleAutoAccepts(r.id, DEFAULT_SETTINGS)).map((r) => r.id);
    expect(on).toEqual(['exact', 'normalised']);
    const all = { ...DEFAULT_SETTINGS, autoAccept: { amount_date: true, phone: true } };
    expect(RULES.filter((r) => ruleAutoAccepts(r.id, all)).map((r) => r.id)).toEqual([
      'exact',
      'normalised',
      'amount_date',
      'phone',
    ]);
  });
});
