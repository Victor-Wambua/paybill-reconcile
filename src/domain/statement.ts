import { detectDateFormat, parseDateTime, type DateFormat, type Zone } from './dates';
import { parseAmount } from './money';
import type { StatementField, StatementMapping } from './mapping';
import { canonicalKey } from './normalize';
import type { ExcludeReason, ParkReason } from './types';

export type RowKind =
  'payment' | 'failed' | 'reversed' | 'reversal' | 'money_out' | 'zero' | 'unknown_status';

export interface ParsedRow {
  /** 1-based line in the file, counting the header as line 1. */
  lineNo: number;
  receipt: string;
  completedAt: number;
  details: string;
  statusRaw: string;
  /** Signed: money in is positive. */
  amountCents: number;
  account: string;
  name: string;
  phone: string;
  kind: RowKind;
}

export type IssueCode =
  | 'missing_receipt'
  | 'bad_time'
  | 'bad_amount'
  | 'too_many_decimals'
  | 'amount_too_large'
  | 'no_amount';

export interface RowIssue {
  lineNo: number;
  code: IssueCode;
  message: string;
  /** The raw line, for the "rows set aside" export. */
  raw: string[];
}

export interface ParseSummary {
  rows: ParsedRow[];
  issues: RowIssue[];
  /** The layout that was actually used. */
  dateFormat: Exclude<DateFormat, 'auto'>;
  dateAmbiguous: boolean;
  dateConflict: boolean;
  totalCents: number;
}

export function interpretStatus(
  statusRaw: string,
  details: string,
): 'completed' | 'failed' | 'reversed' | 'reversal' | 'unknown' {
  const s = statusRaw.normalize('NFKC').trim().toLowerCase();
  const d = details.normalize('NFKC').toLowerCase();
  if (/\brevers(?:al|ing)\b/.test(s) || /\brevers(?:al|ing)\b/.test(d)) return 'reversal';
  if (/\brevers(?:ed)\b/.test(s)) return 'reversed';
  if (s === '' || /^(?:complete[d]?|success(?:ful)?|paid|ok|confirmed)$/.test(s))
    return 'completed';
  if (
    /^(?:fail(?:ed|ure)?|cancel(?:l?ed)?|declined|rejected|timed?\s*out|timeout|expired|error)$/.test(
      s,
    )
  )
    return 'failed';
  return 'unknown';
}

function kindOf(status: ReturnType<typeof interpretStatus>, cents: number): RowKind {
  if (status === 'failed') return 'failed';
  if (status === 'unknown') return 'unknown_status';
  if (status === 'reversed') return 'reversed';
  if (status === 'reversal') return cents < 0 ? 'reversal' : 'unknown_status';
  if (cents === 0) return 'zero';
  if (cents < 0) return 'money_out';
  return 'payment';
}

const ISSUE_TEXT: Record<IssueCode, string> = {
  missing_receipt: 'No receipt number.',
  bad_time: 'The time could not be read with the chosen date layout.',
  bad_amount: 'The amount is not a number.',
  too_many_decimals: 'The amount has more than two decimal places.',
  amount_too_large: 'The amount is too large to be real.',
  no_amount: 'No amount in this row.',
};

/**
 * Reads data rows with a mapping. Rows that cannot be read are returned as issues, never dropped quietly.
 * `table` includes the header row as its first row.
 */
export function parseStatement(
  table: readonly (readonly string[])[],
  mapping: StatementMapping,
): ParseSummary {
  const col = (row: readonly string[], f: StatementField): string => {
    const i = mapping.columns[f];
    return i === undefined ? '' : (row[i] ?? '').trim();
  };
  const data = table.slice(1);
  const timeSamples = data.slice(0, 200).map((r) => col(r, 'time'));
  const detected = detectDateFormat(timeSamples);
  const format = mapping.dateFormat === 'auto' ? detected.format : mapping.dateFormat;
  const rows: ParsedRow[] = [];
  const issues: RowIssue[] = [];
  const fail = (lineNo: number, code: IssueCode, raw: readonly string[]) =>
    issues.push({ lineNo, code, message: ISSUE_TEXT[code], raw: [...raw] });
  let total = 0;
  data.forEach((raw, i) => {
    const lineNo = i + 2;
    const receipt = col(raw, 'receipt');
    if (receipt === '') return fail(lineNo, 'missing_receipt', raw);
    const when = parseDateTime(col(raw, 'time'), format, mapping.zone);
    if (!when.ok) return fail(lineNo, 'bad_time', raw);
    let cents: number;
    if (mapping.columns.paidIn !== undefined) {
      const inRaw = col(raw, 'paidIn');
      const outRaw = col(raw, 'withdrawn');
      if (inRaw === '' && outRaw === '' && mapping.columns.amount === undefined)
        return fail(lineNo, 'no_amount', raw);
      const a = inRaw === '' ? ({ ok: true, cents: 0 } as const) : parseAmount(inRaw);
      const b = outRaw === '' ? ({ ok: true, cents: 0 } as const) : parseAmount(outRaw);
      if (!a.ok || !b.ok) {
        const bad = !a.ok ? a : (b as Extract<typeof b, { ok: false }>);
        return fail(
          lineNo,
          bad.reason === 'too_many_decimals'
            ? 'too_many_decimals'
            : bad.reason === 'too_large'
              ? 'amount_too_large'
              : 'bad_amount',
          raw,
        );
      }
      cents = a.cents - Math.abs(b.cents);
    } else {
      const r = parseAmount(col(raw, 'amount'));
      if (!r.ok) {
        return fail(
          lineNo,
          r.reason === 'empty'
            ? 'no_amount'
            : r.reason === 'too_many_decimals'
              ? 'too_many_decimals'
              : r.reason === 'too_large'
                ? 'amount_too_large'
                : 'bad_amount',
          raw,
        );
      }
      cents = r.cents;
    }
    const details = col(raw, 'details');
    const statusRaw = col(raw, 'status');
    const row: ParsedRow = {
      lineNo,
      receipt,
      completedAt: when.ms,
      details,
      statusRaw,
      amountCents: cents,
      account: col(raw, 'account'),
      name: col(raw, 'name'),
      phone: col(raw, 'phone'),
      kind: kindOf(interpretStatus(statusRaw, details), cents),
    };
    total += cents;
    rows.push(row);
  });
  return {
    rows,
    issues,
    dateFormat: format,
    dateAmbiguous: mapping.dateFormat === 'auto' && detected.ambiguous,
    dateConflict: mapping.dateFormat === 'auto' && detected.conflict,
    totalCents: total,
  };
}

export const receiptKey = (receipt: string): string =>
  receipt.normalize('NFKC').trim().toUpperCase();

export interface KnownReceipt {
  receipt: string;
  amountCents: number;
  account: string;
  completedAt: number;
  /** Rows already stored; false for rows earlier in the same file. */
  stored: boolean;
  /** Set for stored rows so a reversal can be tied to them. */
  rowId?: number;
}

export interface PlannedRow {
  row: ParsedRow;
  state: 'new' | 'excluded' | 'parked';
  excludeReason?: ExcludeReason;
  parkReason?: ParkReason;
  note: string;
  /** Receipt of the row this one duplicates, reverses, or is reversed by. */
  linkReceipt?: string;
  /** For a stored original that must be reversed. */
  linkRowId?: number;
}

const RECEIPT_TOKEN = /[A-Z0-9]{8,14}/g;

/** Decides, row by row, what happens to a freshly read statement: payment, duplicate, reversal pair, excluded or parked. */
export function planImport(
  rows: readonly ParsedRow[],
  known: ReadonlyMap<string, KnownReceipt>,
): PlannedRow[] {
  const seen = new Map<string, KnownReceipt>(known);
  const order = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.completedAt - b.r.completedAt || a.i - b.i);
  const planned = new Map<number, PlannedRow>();
  const reversedReceipts = new Set<string>();

  for (const { r } of order) {
    const key = receiptKey(r.receipt);
    const prior = seen.get(key);
    if (prior) {
      const same =
        prior.amountCents === r.amountCents &&
        canonicalKey(prior.account) === canonicalKey(r.account) &&
        prior.completedAt === r.completedAt;
      planned.set(r.lineNo, {
        row: r,
        state: 'excluded',
        excludeReason: 'duplicate',
        linkReceipt: prior.receipt,
        note: `${prior.stored ? 'Already in the database' : 'Listed earlier in this file'} under receipt ${prior.receipt}${same ? ', identical' : ', but with a different amount, account or time. Check which one is right'}. Counted once.`,
      });
      continue;
    }
    seen.set(key, {
      receipt: r.receipt,
      amountCents: r.amountCents,
      account: r.account,
      completedAt: r.completedAt,
      stored: false,
    });
    switch (r.kind) {
      case 'payment':
        planned.set(r.lineNo, { row: r, state: 'new', note: '' });
        break;
      case 'failed':
        planned.set(r.lineNo, {
          row: r,
          state: 'excluded',
          excludeReason: 'failed',
          note: `Status “${r.statusRaw}”: no money was received.`,
        });
        break;
      case 'zero':
        planned.set(r.lineNo, {
          row: r,
          state: 'excluded',
          excludeReason: 'zero',
          note: 'The amount is zero.',
        });
        break;
      case 'money_out':
        planned.set(r.lineNo, {
          row: r,
          state: 'excluded',
          excludeReason: 'money_out',
          note: 'Money out of the paybill (a charge or a payout), not a customer payment.',
        });
        break;
      case 'unknown_status':
        planned.set(r.lineNo, {
          row: r,
          state: 'parked',
          parkReason: 'unknown_status',
          note: `The status “${r.statusRaw}” is not one the app knows. Held for a person.`,
        });
        break;
      case 'reversed':
        planned.set(r.lineNo, {
          row: r,
          state: 'excluded',
          excludeReason: 'reversed',
          note: `Status “${r.statusRaw}”: this payment was reversed.`,
        });
        reversedReceipts.add(key);
        break;
      case 'reversal':
        planned.set(r.lineNo, {
          row: r,
          state: 'parked',
          parkReason: 'reversal_unlinked',
          note: 'A reversal with no original found.',
        });
        break;
    }
  }

  // Link each reversal to its original: a receipt number named in the details wins, else same amount and account, latest earlier.
  const claimed = new Set<string>();
  for (const { r } of order) {
    const p = planned.get(r.lineNo);
    if (!p || r.kind !== 'reversal' || p.state !== 'parked') continue;
    const self = receiptKey(r.receipt);
    let original: KnownReceipt | undefined;
    let how = '';
    for (const token of r.details.toUpperCase().match(RECEIPT_TOKEN) ?? []) {
      const hit = seen.get(token);
      if (hit && token !== self && !claimed.has(token) && hit.amountCents === -r.amountCents) {
        original = hit;
        how = `named in the details (${hit.receipt})`;
        break;
      }
    }
    if (!original) {
      let best: KnownReceipt | undefined;
      for (const cand of seen.values()) {
        const ck = receiptKey(cand.receipt);
        if (ck === self || claimed.has(ck) || cand.completedAt > r.completedAt) continue;
        if (
          cand.amountCents !== -r.amountCents ||
          canonicalKey(cand.account) !== canonicalKey(r.account)
        )
          continue;
        if (!best || cand.completedAt > best.completedAt) best = cand;
      }
      if (best) {
        original = best;
        how = `same amount and account, the latest earlier payment (${best.receipt})`;
      }
    }
    if (!original) continue;
    const ok = receiptKey(original.receipt);
    claimed.add(ok);
    p.state = 'excluded';
    p.excludeReason = 'reversal';
    p.parkReason = undefined;
    p.linkReceipt = original.receipt;
    if (original.rowId !== undefined) p.linkRowId = original.rowId;
    p.note = `Reverses receipt ${original.receipt}: found by ${how}. The pair nets to zero.`;
    if (!original.stored) {
      const target = [...planned.values()].find((x) => receiptKey(x.row.receipt) === ok);
      if (target && target.state === 'new') {
        target.state = 'excluded';
        target.excludeReason = 'reversed';
        target.linkReceipt = r.receipt;
        target.note = `Reversed by ${r.receipt}. The pair nets to zero.`;
      }
    }
  }
  return rows.map((r) => planned.get(r.lineNo) as PlannedRow);
}

export type { Zone };
