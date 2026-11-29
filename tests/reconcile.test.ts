import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  AGEING_BANDS,
  ageing,
  ageingBand,
  buildReconciliation,
  ReconciliationImbalance,
  type ReconRow,
} from '../src/domain/reconcile';
import type { ExcludeReason, RowState } from '../src/domain/types';

const states: RowState[] = ['new', 'unmatched', 'suggested', 'matched', 'parked', 'excluded'];
const reasons: ExcludeReason[] = [
  'failed',
  'zero',
  'money_out',
  'duplicate',
  'reversed',
  'reversal',
  'not_ours',
];

const rowArb: fc.Arbitrary<ReconRow> = fc.record({
  id: fc.integer({ min: 1, max: 1_000_000 }),
  amountCents: fc.integer({ min: -5_000_000, max: 5_000_000 }),
  state: fc.constantFrom(...states),
  excludeReason: fc.option(fc.constantFrom(...reasons), { nil: null }),
  decidedBy: fc.option(fc.constantFrom('auto', 'Asha', 'Brian'), { nil: null }),
});

describe('buildReconciliation', () => {
  it('adds up exactly for any set of rows (property)', () => {
    fc.assert(
      fc.property(fc.array(rowArb, { maxLength: 200 }), (rows) => {
        const r = buildReconciliation(rows);
        const b = r.buckets;
        expect(b.matchedAuto + b.matchedReviewed + b.parked + b.awaiting + b.excluded).toBe(
          r.totalCents,
        );
        expect(r.totalCents).toBe(rows.reduce((s, x) => s + x.amountCents, 0));
        expect(Object.values(b.excludedByReason).reduce((s, v) => s + v, 0)).toBe(b.excluded);
        const c = r.counts;
        expect(c.matchedAuto + c.matchedReviewed + c.parked + c.awaiting + c.excluded).toBe(
          rows.length,
        );
        expect(r.unexplainedCents).toBe(b.parked + b.awaiting);
      }),
      { numRuns: 300 },
    );
  });
  it('puts new, unmatched and suggested rows in "awaiting" and splits matched by who decided', () => {
    const r = buildReconciliation([
      { id: 1, amountCents: 100, state: 'new', excludeReason: null, decidedBy: null },
      { id: 2, amountCents: 200, state: 'suggested', excludeReason: null, decidedBy: null },
      { id: 3, amountCents: 400, state: 'matched', excludeReason: null, decidedBy: 'auto' },
      { id: 4, amountCents: 800, state: 'matched', excludeReason: null, decidedBy: 'Asha' },
      { id: 5, amountCents: 1600, state: 'parked', excludeReason: null, decidedBy: null },
      { id: 6, amountCents: 3200, state: 'excluded', excludeReason: 'duplicate', decidedBy: null },
    ]);
    expect(r.buckets).toMatchObject({
      awaiting: 300,
      matchedAuto: 400,
      matchedReviewed: 800,
      parked: 1600,
      excluded: 3200,
    });
    expect(r.unexplainedCents).toBe(1900);
    expect(r.buckets.excludedByReason).toEqual({ duplicate: 3200 });
  });
  it('is zero for an empty statement', () => {
    expect(buildReconciliation([]).totalCents).toBe(0);
  });
  it('carries a typed error that says what did not add up', () => {
    const e = new ReconciliationImbalance(10, 9);
    expect(e.name).toBe('ReconciliationImbalance');
    expect(e.message).toContain('9');
  });
});

describe('ageing', () => {
  it('bands by days overdue', () => {
    const asOf = '2026-11-30';
    expect(ageingBand('2026-12-01', asOf)).toBe('Not yet due');
    expect(ageingBand('2026-11-30', asOf)).toBe('Not yet due');
    expect(ageingBand('2026-11-29', asOf)).toBe('1 to 30 days');
    expect(ageingBand('2026-10-31', asOf)).toBe('1 to 30 days');
    expect(ageingBand('2026-10-30', asOf)).toBe('31 to 60 days');
    expect(ageingBand('2026-09-01', asOf)).toBe('61 to 90 days');
    expect(ageingBand('2026-01-01', asOf)).toBe('Over 90 days');
  });
  it('sums open balances per band and skips paid invoices', () => {
    const rows = ageing(
      [
        { dueDate: '2026-11-29', outstandingCents: 100 },
        { dueDate: '2026-11-28', outstandingCents: 50 },
        { dueDate: '2026-01-01', outstandingCents: 7 },
        { dueDate: '2026-01-01', outstandingCents: 0 },
      ],
      '2026-11-30',
    );
    expect(rows.map((r) => r.band)).toEqual([...AGEING_BANDS]);
    expect(rows[1]).toEqual({ band: '1 to 30 days', count: 2, cents: 150 });
    expect(rows[4]).toEqual({ band: 'Over 90 days', count: 1, cents: 7 });
  });
});
