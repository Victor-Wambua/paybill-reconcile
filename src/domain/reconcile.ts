import { DAY_MS, dayToMs } from './dates';
import type { ExcludeReason, RowState } from './types';

export interface ReconRow {
  id: number;
  amountCents: number;
  state: RowState;
  excludeReason: ExcludeReason | null;
  /** 'auto' when the match was accepted by a rule, a person's name otherwise. */
  decidedBy: string | null;
}

export interface Buckets {
  matchedAuto: number;
  matchedReviewed: number;
  parked: number;
  /** Not yet decided: new, unmatched or only suggested. */
  awaiting: number;
  excluded: number;
  excludedByReason: Partial<Record<ExcludeReason, number>>;
}

export interface Counts {
  matchedAuto: number;
  matchedReviewed: number;
  parked: number;
  awaiting: number;
  excluded: number;
}

export interface Reconciliation {
  totalCents: number;
  rowCount: number;
  buckets: Buckets;
  counts: Counts;
  /** Parked plus awaiting: money the app cannot yet explain. */
  unexplainedCents: number;
  balanced: true;
}

export class ReconciliationImbalance extends Error {
  constructor(
    public readonly totalCents: number,
    public readonly bucketsCents: number,
  ) {
    super(
      `The buckets add up to ${bucketsCents} cents but the statement rows add up to ${totalCents} cents.`,
    );
    this.name = 'ReconciliationImbalance';
  }
}

/**
 * Sorts every row into exactly one bucket and proves the buckets add up to the rows. It throws instead of returning
 * a figure that does not balance.
 */
export function buildReconciliation(rows: readonly ReconRow[]): Reconciliation {
  const buckets: Buckets = {
    matchedAuto: 0,
    matchedReviewed: 0,
    parked: 0,
    awaiting: 0,
    excluded: 0,
    excludedByReason: {},
  };
  const counts: Counts = {
    matchedAuto: 0,
    matchedReviewed: 0,
    parked: 0,
    awaiting: 0,
    excluded: 0,
  };
  let total = 0;
  for (const r of rows) {
    total += r.amountCents;
    switch (r.state) {
      case 'matched':
        if (r.decidedBy === 'auto') {
          buckets.matchedAuto += r.amountCents;
          counts.matchedAuto++;
        } else {
          buckets.matchedReviewed += r.amountCents;
          counts.matchedReviewed++;
        }
        break;
      case 'parked':
        buckets.parked += r.amountCents;
        counts.parked++;
        break;
      case 'excluded': {
        buckets.excluded += r.amountCents;
        counts.excluded++;
        const why = r.excludeReason ?? 'not_ours';
        buckets.excludedByReason[why] = (buckets.excludedByReason[why] ?? 0) + r.amountCents;
        break;
      }
      default:
        buckets.awaiting += r.amountCents;
        counts.awaiting++;
    }
  }
  const sum =
    buckets.matchedAuto +
    buckets.matchedReviewed +
    buckets.parked +
    buckets.awaiting +
    buckets.excluded;
  const reasonSum = Object.values(buckets.excludedByReason).reduce((s, v) => s + v, 0);
  if (sum !== total || reasonSum !== buckets.excluded)
    throw new ReconciliationImbalance(total, sum);
  return {
    totalCents: total,
    rowCount: rows.length,
    buckets,
    counts,
    unexplainedCents: buckets.parked + buckets.awaiting,
    balanced: true,
  };
}

export const AGEING_BANDS = [
  'Not yet due',
  '1 to 30 days',
  '31 to 60 days',
  '61 to 90 days',
  'Over 90 days',
] as const;
export type AgeingBand = (typeof AGEING_BANDS)[number];

export function ageingBand(dueDate: string, asOf: string): AgeingBand {
  const days = Math.floor((dayToMs(asOf) - dayToMs(dueDate)) / DAY_MS);
  if (days <= 0) return 'Not yet due';
  if (days <= 30) return '1 to 30 days';
  if (days <= 60) return '31 to 60 days';
  if (days <= 90) return '61 to 90 days';
  return 'Over 90 days';
}

export interface AgeingRow {
  band: AgeingBand;
  count: number;
  cents: number;
}

export function ageing(
  invoices: readonly { dueDate: string; outstandingCents: number }[],
  asOf: string,
): AgeingRow[] {
  const out = new Map<AgeingBand, AgeingRow>(
    AGEING_BANDS.map((b) => [b, { band: b, count: 0, cents: 0 }]),
  );
  for (const inv of invoices) {
    if (inv.outstandingCents <= 0) continue;
    const row = out.get(ageingBand(inv.dueDate, asOf)) as AgeingRow;
    row.count++;
    row.cents += inv.outstandingCents;
  }
  return AGEING_BANDS.map((b) => out.get(b) as AgeingRow);
}
