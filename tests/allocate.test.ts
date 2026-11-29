import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { allocate, validateSplits, type OpenInvoice } from '../src/domain/allocate';

const inv = (id: number, outstandingCents: number, dueDate: string): OpenInvoice => ({
  id,
  number: `INV-${id}`,
  outstandingCents,
  dueDate,
});

describe('allocate', () => {
  it('pays the invoice whose balance equals the payment, even when it is not the oldest', () => {
    const s = allocate(200000, [inv(1, 300000, '2026-09-05'), inv(2, 200000, '2026-10-05')]);
    expect(s).toEqual([
      { invoiceId: 2, cents: 200000, reason: expect.stringContaining('exactly') },
    ]);
  });
  it('otherwise pays oldest first and leaves the last one partly open', () => {
    const s = allocate(450000, [inv(2, 300000, '2026-10-05'), inv(1, 300000, '2026-09-05')]);
    expect(s.map((x) => [x.invoiceId, x.cents])).toEqual([
      [1, 300000],
      [2, 150000],
    ]);
    expect(s[1]?.reason).toContain('stays open');
  });
  it('holds the remainder as a visible credit', () => {
    const s = allocate(500000, [inv(1, 300000, '2026-09-05')]);
    expect(s.map((x) => [x.invoiceId, x.cents])).toEqual([
      [1, 300000],
      [null, 200000],
    ]);
  });
  it('holds everything as credit when nothing is open, and nothing when the payment is not positive', () => {
    expect(allocate(1000, [])).toEqual([
      { invoiceId: null, cents: 1000, reason: expect.stringContaining('no open invoice') },
    ]);
    expect(allocate(0, [inv(1, 5, '2026-01-01')])).toEqual([]);
    expect(allocate(-5, [])).toEqual([]);
  });
  it('splits always add up to the payment and never overpay an invoice (property)', () => {
    const invoiceArb = fc.array(
      fc.record({
        cents: fc.integer({ min: 1, max: 1_000_000 }),
        month: fc.integer({ min: 1, max: 12 }),
      }),
      { maxLength: 6 },
    );
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5_000_000 }), invoiceArb, (pay, raw) => {
        const open = raw.map((r, i) =>
          inv(i + 1, r.cents, `2026-${String(r.month).padStart(2, '0')}-01`),
        );
        const splits = allocate(pay, open);
        expect(splits.reduce((s, x) => s + x.cents, 0)).toBe(pay);
        for (const s of splits) {
          expect(s.cents).toBeGreaterThan(0);
          if (s.invoiceId !== null)
            expect(s.cents).toBeLessThanOrEqual(
              open.find((o) => o.id === s.invoiceId)?.outstandingCents ?? 0,
            );
        }
        expect(new Set(splits.map((s) => s.invoiceId)).size).toBe(splits.length);
        expect(validateSplits(pay, splits, open)).toEqual({ ok: true });
      }),
      { numRuns: 400 },
    );
  });
});

describe('validateSplits', () => {
  const open = [inv(1, 300000, '2026-09-05'), inv(2, 100000, '2026-10-05')];
  it('accepts a split that adds up', () => {
    expect(
      validateSplits(
        250000,
        [
          { invoiceId: 1, cents: 200000 },
          { invoiceId: 2, cents: 50000 },
        ],
        open,
      ),
    ).toEqual({ ok: true });
  });
  it.each([
    [[], 'Add at least one line'],
    [[{ invoiceId: 1, cents: 0 }], 'above zero'],
    [[{ invoiceId: 1, cents: 1.5 }], 'above zero'],
    [
      [
        { invoiceId: 1, cents: 100000 },
        { invoiceId: 1, cents: 150000 },
      ],
      'twice',
    ],
    [[{ invoiceId: 99, cents: 250000 }], 'not open'],
    [[{ invoiceId: 2, cents: 250000 }], 'only owed'],
    [[{ invoiceId: 1, cents: 100000 }], 'not placed yet'],
    [
      [
        { invoiceId: 1, cents: 250000 },
        { invoiceId: null, cents: 1 },
      ],
      'more than the payment',
    ],
  ])('refuses %j', (splits, message) => {
    const r = validateSplits(250000, splits, open);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain(message);
  });
});
