import { parseDay, type DateFormat } from './dates';
import { parseAmount } from './money';
import type { OwedField, OwedMapping } from './mapping';
import { canonicalKey } from './normalize';

export interface OwedRow {
  lineNo: number;
  accountNo: string;
  customer: string;
  invoice: string;
  amountCents: number;
  dueDate: string;
  phone: string;
}

export type OwedIssueCode =
  | 'missing_account'
  | 'missing_invoice'
  | 'bad_amount'
  | 'bad_due'
  | 'duplicate_invoice'
  | 'name_conflict';

export interface OwedIssue {
  lineNo: number;
  code: OwedIssueCode;
  message: string;
  raw: string[];
}

const TEXT: Record<OwedIssueCode, string> = {
  missing_account: 'No account number.',
  missing_invoice: 'No invoice number.',
  bad_amount: 'The amount due is not a positive number.',
  bad_due: 'The due date could not be read (use YYYY-MM-DD or DD/MM/YYYY).',
  duplicate_invoice: 'This invoice number appears more than once in the file.',
  name_conflict:
    'This account appears with a different customer name earlier; the first name is kept.',
};

export interface OwedSummary {
  rows: OwedRow[];
  issues: OwedIssue[];
  accounts: number;
  /** Account numbers that normalise to the same form: legitimate, but the matcher cannot tell them apart. */
  collidingKeys: string[][];
  totalCents: number;
}

export function parseOwed(
  table: readonly (readonly string[])[],
  mapping: OwedMapping,
  _format: DateFormat = 'auto',
): OwedSummary {
  const col = (row: readonly string[], f: OwedField) => {
    const i = mapping.columns[f];
    return i === undefined ? '' : (row[i] ?? '').trim();
  };
  const rows: OwedRow[] = [];
  const issues: OwedIssue[] = [];
  const names = new Map<string, string>();
  const invoices = new Set<string>();
  const fail = (lineNo: number, code: OwedIssueCode, raw: readonly string[]) =>
    issues.push({ lineNo, code, message: TEXT[code], raw: [...raw] });
  table.slice(1).forEach((raw, i) => {
    const lineNo = i + 2;
    const accountNo = col(raw, 'account');
    if (accountNo === '') return fail(lineNo, 'missing_account', raw);
    const invoice = col(raw, 'invoice');
    if (invoice === '') return fail(lineNo, 'missing_invoice', raw);
    const amount = parseAmount(col(raw, 'amount'));
    if (!amount.ok || amount.cents <= 0) return fail(lineNo, 'bad_amount', raw);
    const due = parseDay(col(raw, 'due'));
    if (!due) return fail(lineNo, 'bad_due', raw);
    if (invoices.has(invoice.toUpperCase())) return fail(lineNo, 'duplicate_invoice', raw);
    invoices.add(invoice.toUpperCase());
    const customer = col(raw, 'customer') || accountNo;
    const first = names.get(accountNo);
    if (first === undefined) names.set(accountNo, customer);
    else if (first !== customer) fail(lineNo, 'name_conflict', raw);
    rows.push({
      lineNo,
      accountNo,
      customer: first ?? customer,
      invoice,
      amountCents: amount.cents,
      dueDate: due,
      phone: col(raw, 'phone'),
    });
  });
  const byKey = new Map<string, string[]>();
  for (const no of names.keys()) {
    const k = canonicalKey(no);
    const list = byKey.get(k);
    if (list) list.push(no);
    else byKey.set(k, [no]);
  }
  return {
    rows,
    issues,
    accounts: names.size,
    collidingKeys: [...byKey.values()].filter((l) => l.length > 1),
    totalCents: rows.reduce((s, r) => s + r.amountCents, 0),
  };
}
