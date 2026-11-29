import { formatKes } from './money';
import type { Split } from './types';

export interface OpenInvoice {
  id: number;
  number: string;
  outstandingCents: number;
  dueDate: string;
}

/**
 * Applies one payment to an account's open invoices. An invoice whose balance is exactly the payment is paid first
 * (the oldest such invoice); otherwise the oldest due invoices are paid in turn. What is left over is a credit.
 * The splits always add up to the payment.
 */
export function allocate(paymentCents: number, open: readonly OpenInvoice[]): Split[] {
  if (paymentCents <= 0) return [];
  const live = open
    .filter((i) => i.outstandingCents > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
  const exact = live.find((i) => i.outstandingCents === paymentCents);
  if (exact) {
    return [
      {
        invoiceId: exact.id,
        cents: paymentCents,
        reason: `Invoice ${exact.number} has a balance of exactly ${formatKes(paymentCents)}.`,
      },
    ];
  }
  const splits: Split[] = [];
  let left = paymentCents;
  for (const inv of live) {
    if (left === 0) break;
    const take = Math.min(left, inv.outstandingCents);
    splits.push({
      invoiceId: inv.id,
      cents: take,
      reason:
        take === inv.outstandingCents
          ? `Pays invoice ${inv.number} in full (oldest due first).`
          : `Pays ${formatKes(take)} of invoice ${inv.number}; ${formatKes(inv.outstandingCents - take)} stays open (oldest due first).`,
    });
    left -= take;
  }
  if (left > 0) {
    splits.push({
      invoiceId: null,
      cents: left,
      reason:
        live.length === 0
          ? 'The account has no open invoice, so the payment is held as credit.'
          : `${formatKes(left)} is more than the open invoices; held as credit.`,
    });
  }
  return splits;
}

export type SplitCheck = { ok: true } | { ok: false; message: string };

/** Checks a person's split: positive amounts, no invoice paid beyond its balance, total equal to the payment. */
export function validateSplits(
  paymentCents: number,
  splits: readonly { invoiceId: number | null; cents: number }[],
  open: readonly OpenInvoice[],
): SplitCheck {
  if (splits.length === 0) return { ok: false, message: 'Add at least one line.' };
  let total = 0;
  const seen = new Set<number | null>();
  for (const s of splits) {
    if (!Number.isSafeInteger(s.cents) || s.cents <= 0)
      return { ok: false, message: 'Every line needs an amount above zero.' };
    if (seen.has(s.invoiceId)) return { ok: false, message: 'An invoice appears twice.' };
    seen.add(s.invoiceId);
    if (s.invoiceId !== null) {
      const inv = open.find((i) => i.id === s.invoiceId);
      if (!inv) return { ok: false, message: 'A chosen invoice is not open on this account.' };
      if (s.cents > inv.outstandingCents) {
        return {
          ok: false,
          message: `Invoice ${inv.number} is only owed ${formatKes(inv.outstandingCents)}. Put the rest on credit.`,
        };
      }
    }
    total += s.cents;
  }
  if (total !== paymentCents) {
    const diff = paymentCents - total;
    return {
      ok: false,
      message:
        diff > 0
          ? `${formatKes(diff)} of the payment is not placed yet.`
          : `The lines are ${formatKes(-diff)} more than the payment.`,
    };
  }
  return { ok: true };
}
