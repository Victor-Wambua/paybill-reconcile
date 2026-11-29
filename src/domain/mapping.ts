import type { DateFormat, Zone } from './dates';

export const STATEMENT_FIELDS = [
  'receipt',
  'time',
  'details',
  'status',
  'paidIn',
  'withdrawn',
  'amount',
  'account',
  'name',
  'phone',
] as const;
export type StatementField = (typeof STATEMENT_FIELDS)[number];

export const OWED_FIELDS = ['account', 'customer', 'invoice', 'amount', 'due', 'phone'] as const;
export type OwedField = (typeof OWED_FIELDS)[number];

/** Column positions by field. A saved mapping stores header text instead, so it survives a column being moved. */
export type Columns<F extends string> = Partial<Record<F, number>>;

export interface StatementMapping {
  columns: Columns<StatementField>;
  dateFormat: DateFormat;
  zone: Zone;
}

export interface OwedMapping {
  columns: Columns<OwedField>;
  dateFormat: DateFormat;
}

export interface SavedMapping<F extends string> {
  /** Field to header text. */
  headers: Partial<Record<F, string>>;
  dateFormat: DateFormat;
  zone: Zone;
}

const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const STATEMENT_SYNONYMS: Record<StatementField, string[]> = {
  receipt: [
    'receiptno',
    'receipt',
    'receiptnumber',
    'transactionid',
    'transid',
    'transactioncode',
    'mpesareceipt',
    'receiptid',
  ],
  time: [
    'completiontime',
    'date',
    'transactiondate',
    'time',
    'transtime',
    'datetime',
    'dateandtime',
    'completed',
  ],
  details: ['details', 'description', 'narrative', 'transactiondetails', 'narration'],
  status: ['status', 'transactionstatus', 'state'],
  paidIn: ['paidin', 'credit', 'amountin', 'received', 'moneyin'],
  withdrawn: ['withdrawn', 'debit', 'paidout', 'amountout', 'moneyout'],
  amount: ['amount', 'transactionamount', 'transamount', 'value'],
  account: [
    'accountreference',
    'accountnumber',
    'accountno',
    'account',
    'billrefnumber',
    'billreference',
    'billref',
    'reference',
    'ref',
    'accref',
    'acctno',
  ],
  name: [
    'name',
    'customername',
    'payer',
    'sender',
    'fullname',
    'otherparty',
    'payername',
    'customer',
  ],
  phone: [
    'phone',
    'msisdn',
    'mobile',
    'phonenumber',
    'payerphone',
    'senderphone',
    'telephone',
    'tel',
  ],
};

const OWED_SYNONYMS: Record<OwedField, string[]> = {
  account: [
    'accountnumber',
    'accountno',
    'account',
    'acctno',
    'accountreference',
    'customerno',
    'customernumber',
    'customerid',
  ],
  customer: ['customername', 'customer', 'name', 'fullname', 'client', 'clientname'],
  invoice: ['invoicenumber', 'invoiceno', 'invoice', 'invoiceid', 'billno', 'bill'],
  amount: ['amountdue', 'amount', 'balance', 'outstanding', 'total', 'due', 'amountowed'],
  due: ['duedate', 'due', 'datedue', 'dueon', 'invoicedate'],
  phone: ['phone', 'msisdn', 'mobile', 'phonenumber', 'telephone', 'tel', 'payerphone'],
};

function detect<F extends string>(
  headers: readonly string[],
  synonyms: Record<F, string[]>,
  order: readonly F[],
): Columns<F> {
  const normalised = headers.map(norm);
  const used = new Set<number>();
  const out: Columns<F> = {};
  for (const field of order) {
    const list = synonyms[field];
    // Earlier synonyms win, so "account reference" beats a looser "reference".
    for (const syn of list) {
      const i = normalised.findIndex((h, idx) => h === syn && !used.has(idx));
      if (i >= 0) {
        out[field] = i;
        used.add(i);
        break;
      }
    }
  }
  return out;
}

export function detectStatementColumns(headers: readonly string[]): Columns<StatementField> {
  // "amount" is claimed last so that "paid in" and "withdrawn" take their own columns first.
  const order: StatementField[] = [
    'receipt',
    'time',
    'details',
    'status',
    'paidIn',
    'withdrawn',
    'account',
    'name',
    'phone',
    'amount',
  ];
  const cols = detect(headers, STATEMENT_SYNONYMS, order);
  if (cols.paidIn !== undefined) delete cols.amount;
  return cols;
}

export function detectOwedColumns(headers: readonly string[]): Columns<OwedField> {
  return detect(headers, OWED_SYNONYMS, [
    'account',
    'customer',
    'invoice',
    'phone',
    'due',
    'amount',
  ]);
}

export type MappingProblem = { field: string; message: string };

export function validateStatementMapping(
  m: StatementMapping,
  columnCount: number,
): MappingProblem[] {
  const problems: MappingProblem[] = [];
  const need = (f: StatementField, label: string) => {
    if (m.columns[f] === undefined)
      problems.push({ field: f, message: `Choose the column that holds the ${label}.` });
  };
  need('receipt', 'receipt number');
  need('time', 'completion time');
  need('account', 'account reference');
  if (m.columns.paidIn === undefined && m.columns.amount === undefined) {
    problems.push({
      field: 'amount',
      message: 'Choose the column that holds the amount (or the paid-in column).',
    });
  }
  problems.push(...duplicates(m.columns, columnCount));
  return problems;
}

export function validateOwedMapping(m: OwedMapping, columnCount: number): MappingProblem[] {
  const problems: MappingProblem[] = [];
  const need = (f: OwedField, label: string) => {
    if (m.columns[f] === undefined)
      problems.push({ field: f, message: `Choose the column that holds the ${label}.` });
  };
  need('account', 'account number');
  need('customer', 'customer name');
  need('invoice', 'invoice number');
  need('amount', 'amount due');
  need('due', 'due date');
  problems.push(...duplicates(m.columns, columnCount));
  return problems;
}

function duplicates(
  columns: Record<string, number | undefined>,
  columnCount: number,
): MappingProblem[] {
  const problems: MappingProblem[] = [];
  const seen = new Map<number, string>();
  for (const [field, index] of Object.entries(columns)) {
    if (index === undefined) continue;
    if (!Number.isInteger(index) || index < 0 || index >= columnCount) {
      problems.push({ field, message: 'That column is not in the file.' });
      continue;
    }
    const other = seen.get(index);
    if (other) problems.push({ field, message: 'This column is already used for another field.' });
    else seen.set(index, field);
  }
  return problems;
}

/** A fingerprint of the header row, used to offer a saved mapping for a file with the same layout. */
export function headerSignature(headers: readonly string[]): string {
  return headers.map(norm).join('|');
}

export function toSaved<F extends string>(
  headers: readonly string[],
  columns: Columns<F>,
  dateFormat: DateFormat,
  zone: Zone,
): SavedMapping<F> {
  const out: Partial<Record<F, string>> = {};
  for (const [field, index] of Object.entries(columns) as [F, number | undefined][]) {
    const header = index === undefined ? undefined : headers[index];
    if (header !== undefined) out[field] = header;
  }
  return { headers: out, dateFormat, zone };
}

const ALLOWED_FORMATS = new Set(['auto', 'iso', 'dmy', 'mdy', 'dmon']);
const ALLOWED_ZONES = new Set(['nairobi', 'utc']);

/** Reads a saved mapping defensively: only known fields, string values, known formats. Anything else is dropped. */
export function readSaved<F extends string>(
  value: unknown,
  allowed: readonly F[],
): SavedMapping<F> | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const rawHeaders = v.headers;
  if (typeof rawHeaders !== 'object' || rawHeaders === null) return null;
  const headers: Partial<Record<F, string>> = {};
  for (const field of allowed) {
    const h = (rawHeaders as Record<string, unknown>)[field];
    if (typeof h === 'string' && h.length <= 200) headers[field] = h;
  }
  const dateFormat =
    typeof v.dateFormat === 'string' && ALLOWED_FORMATS.has(v.dateFormat)
      ? (v.dateFormat as DateFormat)
      : 'auto';
  const zone =
    typeof v.zone === 'string' && ALLOWED_ZONES.has(v.zone) ? (v.zone as Zone) : 'nairobi';
  return { headers, dateFormat, zone };
}

export function applySaved<F extends string>(
  saved: SavedMapping<F>,
  headers: readonly string[],
): Columns<F> {
  const normalised = headers.map(norm);
  const out: Columns<F> = {};
  for (const [field, header] of Object.entries(saved.headers) as [F, string][]) {
    const i = normalised.indexOf(norm(header));
    if (i >= 0) out[field] = i;
  }
  return out;
}
