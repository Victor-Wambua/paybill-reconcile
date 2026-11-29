import { describe, expect, it } from 'vitest';
import {
  detectOwedColumns,
  detectStatementColumns,
  applySaved,
  headerSignature,
  readSaved,
  toSaved,
  validateOwedMapping,
  validateStatementMapping,
  STATEMENT_FIELDS,
  type StatementMapping,
} from '../src/domain/mapping';
import {
  interpretStatus,
  parseStatement,
  planImport,
  receiptKey,
  type KnownReceipt,
  type ParsedRow,
} from '../src/domain/statement';
import { parseOwed } from '../src/domain/owed';

const headers = [
  'Receipt No.',
  'Completion Time',
  'Details',
  'Status',
  'Paid In',
  'Withdrawn',
  'Account Reference',
  'Payer Name',
  'Phone',
];
const table = (...rows: string[][]) => [headers, ...rows];
const mapping = (over: Partial<StatementMapping> = {}): StatementMapping => ({
  columns: detectStatementColumns(headers),
  dateFormat: 'auto',
  zone: 'nairobi',
  ...over,
});
const line = (
  receipt: string,
  time: string,
  status: string,
  paid: string,
  out: string,
  account: string,
  details = 'Pay Bill',
) => [receipt, time, details, status, paid, out, account, 'Test Payer', '2540000000001'];

describe('column detection', () => {
  it('finds the usual headers', () => {
    expect(detectStatementColumns(headers)).toEqual({
      receipt: 0,
      time: 1,
      details: 2,
      status: 3,
      paidIn: 4,
      withdrawn: 5,
      account: 6,
      name: 7,
      phone: 8,
    });
  });
  it('uses a single amount column when there is no paid-in column', () => {
    const cols = detectStatementColumns([
      'TransID',
      'TransTime',
      'TransAmount',
      'BillRefNumber',
      'MSISDN',
    ]);
    expect(cols).toMatchObject({ receipt: 0, amount: 2, account: 3, phone: 4 });
    expect(cols.paidIn).toBeUndefined();
    expect(detectStatementColumns(['Receipt', 'Date', 'Amount', 'Account']).amount).toBe(2);
  });
  it('lets the earlier synonym win and never reuses a column', () => {
    const cols = detectStatementColumns([
      'Receipt',
      'Date',
      'Amount',
      'Reference',
      'Account Reference',
    ]);
    expect(cols.account).toBe(4);
  });
  it('detects owed-list columns', () => {
    expect(
      detectOwedColumns(['Account No', 'Customer Name', 'Invoice No', 'Amount Due', 'Due Date']),
    ).toEqual({ account: 0, customer: 1, invoice: 2, amount: 3, due: 4 });
  });
});

describe('mapping validation', () => {
  it('names what is missing in plain words', () => {
    const problems = validateStatementMapping(
      { columns: { receipt: 0 }, dateFormat: 'auto', zone: 'nairobi' },
      5,
    );
    expect(problems.map((p) => p.field)).toEqual(['time', 'account', 'amount']);
    expect(problems[0]?.message).toContain('Choose the column');
  });
  it('rejects one column used twice and columns outside the file', () => {
    const p = validateStatementMapping(
      {
        columns: { receipt: 0, time: 0, account: 9, paidIn: 1 },
        dateFormat: 'auto',
        zone: 'nairobi',
      },
      3,
    );
    expect(p.map((x) => x.message)).toEqual(
      expect.arrayContaining([
        'This column is already used for another field.',
        'That column is not in the file.',
      ]),
    );
  });
  it('validates owed mappings', () => {
    expect(validateOwedMapping({ columns: { account: 0 }, dateFormat: 'auto' }, 3)).toHaveLength(4);
  });
  it('saves a mapping by header text so it survives a moved column', () => {
    const saved = toSaved(headers, mapping().columns, 'dmy', 'nairobi');
    const moved = [...headers.slice(3), ...headers.slice(0, 3)];
    const applied = applySaved(saved, moved);
    expect(applied.receipt).toBe(moved.indexOf('Receipt No.'));
    expect(headerSignature(headers)).toBe(headerSignature([...headers]));
    expect(headerSignature(headers)).not.toBe(headerSignature(moved));
  });
  it('reads a saved mapping defensively', () => {
    expect(readSaved(null, STATEMENT_FIELDS)).toBeNull();
    expect(readSaved({ headers: 'x' }, STATEMENT_FIELDS)).toBeNull();
    const r = readSaved(
      {
        headers: { receipt: 'R', __proto__: 'x', evil: 'y', time: 5 },
        dateFormat: 'rm -rf',
        zone: 'moon',
      },
      STATEMENT_FIELDS,
    );
    expect(r).toEqual({ headers: { receipt: 'R' }, dateFormat: 'auto', zone: 'nairobi' });
    expect(Object.keys(r?.headers ?? {})).toEqual(['receipt']);
  });
});

describe('parseStatement', () => {
  it('reads rows, signs amounts and totals them', () => {
    const r = parseStatement(
      table(
        line('QA1', '2026-11-03 10:00:00', 'Completed', '1,250.00', '', 'ZF1042'),
        line('QA2', '2026-11-03 11:00:00', 'Completed', '', '50.00', '', 'Charge'),
      ),
      mapping(),
    );
    expect(r.issues).toEqual([]);
    expect(r.rows.map((x) => [x.receipt, x.amountCents, x.kind])).toEqual([
      ['QA1', 125000, 'payment'],
      ['QA2', -5000, 'money_out'],
    ]);
    expect(r.totalCents).toBe(120000);
    expect(r.dateFormat).toBe('iso');
  });
  it('sets aside unreadable rows with a reason and keeps the raw line', () => {
    const r = parseStatement(
      table(
        line('', '2026-11-03 10:00:00', 'Completed', '10', '', 'A'),
        line('QB2', 'someday', 'Completed', '10', '', 'A'),
        line('QB3', '2026-11-03 10:00:00', 'Completed', 'ten', '', 'A'),
        line('QB4', '2026-11-03 10:00:00', 'Completed', '10.001', '', 'A'),
        line('QB5', '2026-11-03 10:00:00', 'Completed', '', '', 'A'),
        line('QB6', '2026-11-03 10:00:00', 'Completed', '99999999999999', '', 'A'),
      ),
      mapping(),
    );
    expect(r.rows).toHaveLength(0);
    expect(r.issues.map((i) => [i.lineNo, i.code])).toEqual([
      [2, 'missing_receipt'],
      [3, 'bad_time'],
      [4, 'bad_amount'],
      [5, 'too_many_decimals'],
      [6, 'no_amount'],
      [7, 'amount_too_large'],
    ]);
    expect(r.issues[0]?.raw[1]).toBe('2026-11-03 10:00:00');
  });
  it('flags an ambiguous day/month layout and honours an explicit choice', () => {
    const rows = table(
      line('A1', '03/11/2026 10:00', 'Completed', '10', '', 'A'),
      line('A2', '04/11/2026 10:00', 'Completed', '10', '', 'A'),
    );
    const auto = parseStatement(rows, mapping());
    expect(auto).toMatchObject({ dateFormat: 'dmy', dateAmbiguous: true });
    const mdy = parseStatement(rows, mapping({ dateFormat: 'mdy' }));
    expect(mdy.dateAmbiguous).toBe(false);
    expect(mdy.rows[0]?.completedAt).toBe(Date.UTC(2026, 2, 11, 7, 0));
  });
  it('reads a single signed amount column', () => {
    const t = [
      ['Receipt', 'Date', 'Amount', 'Account'],
      ['R1', '2026-01-01 00:00', '-20.5', 'x'],
      ['R2', '2026-01-01 00:00', '0', 'x'],
    ];
    const r = parseStatement(t, {
      columns: detectStatementColumns(t[0] ?? []),
      dateFormat: 'auto',
      zone: 'utc',
    });
    expect(r.rows.map((x) => [x.amountCents, x.kind])).toEqual([
      [-2050, 'money_out'],
      [0, 'zero'],
    ]);
  });
  it('cuts nothing from a very long account string', () => {
    const long = 'ACC' + '9'.repeat(900);
    const r = parseStatement(
      table(line('L1', '2026-11-03 10:00:00', 'Completed', '10', '', long)),
      mapping(),
    );
    expect(r.rows[0]?.account).toBe(long);
  });
});

describe('interpretStatus', () => {
  it.each([
    ['', '', 'completed'],
    ['Completed', '', 'completed'],
    ['Success', '', 'completed'],
    ['Failed', '', 'failed'],
    ['Cancelled', '', 'failed'],
    ['Timed out', '', 'failed'],
    ['Reversed', '', 'reversed'],
    ['Completed', 'Reversal of transaction QA1', 'reversal'],
    ['Reversal', '', 'reversal'],
    ['Pending', '', 'unknown'],
  ] as const)('%j with %j is %s', (status, details, expected) =>
    expect(interpretStatus(status, details)).toBe(expected),
  );
});

let nextLine = 2;
const row = (over: Partial<ParsedRow> & { receipt: string }): ParsedRow => ({
  lineNo: nextLine++,
  completedAt: Date.UTC(2026, 10, 3, 8),
  details: '',
  statusRaw: 'Completed',
  amountCents: 100000,
  account: 'ZF1042',
  name: '',
  phone: '',
  kind: 'payment',
  ...over,
});

describe('planImport', () => {
  it('counts a repeated receipt once and says why', () => {
    const rows = [
      row({ receipt: 'QA1', lineNo: 2 }),
      row({ receipt: 'qa1 ', lineNo: 3 }),
      row({ receipt: 'QA1', lineNo: 4, amountCents: 5 }),
    ];
    const plan = planImport(rows, new Map());
    expect(plan.map((p) => [p.state, p.excludeReason])).toEqual([
      ['new', undefined],
      ['excluded', 'duplicate'],
      ['excluded', 'duplicate'],
    ]);
    expect(plan[1]?.note).toContain('identical');
    expect(plan[2]?.note).toContain('different amount');
  });
  it('treats a receipt already stored as a duplicate', () => {
    const known = new Map<string, KnownReceipt>([
      [
        receiptKey('QA1'),
        {
          receipt: 'QA1',
          amountCents: 100000,
          account: 'ZF1042',
          completedAt: Date.UTC(2026, 10, 3, 8),
          stored: true,
          rowId: 7,
        },
      ],
    ]);
    const plan = planImport([row({ receipt: 'QA1' })], known);
    expect(plan[0]).toMatchObject({ state: 'excluded', excludeReason: 'duplicate' });
    expect(plan[0]?.note).toContain('Already in the database');
  });
  it('excludes failed, zero and money-out rows by rule and parks unknown statuses', () => {
    const plan = planImport(
      [
        row({ receipt: 'F1', kind: 'failed', statusRaw: 'Failed' }),
        row({ receipt: 'Z1', kind: 'zero', amountCents: 0 }),
        row({ receipt: 'O1', kind: 'money_out', amountCents: -500 }),
        row({ receipt: 'U1', kind: 'unknown_status', statusRaw: 'Pending' }),
      ],
      new Map(),
    );
    expect(plan.map((p) => [p.state, p.excludeReason ?? p.parkReason])).toEqual([
      ['excluded', 'failed'],
      ['excluded', 'zero'],
      ['excluded', 'money_out'],
      ['parked', 'unknown_status'],
    ]);
  });
  it('links a reversal to the receipt named in its details and nets the pair', () => {
    const rows = [
      row({ receipt: 'QA100001', completedAt: Date.UTC(2026, 10, 3, 8) }),
      row({
        receipt: 'QA100002',
        completedAt: Date.UTC(2026, 10, 4, 8),
        kind: 'reversal',
        amountCents: -100000,
        details: 'Reversal of transaction QA100001',
      }),
    ];
    const plan = planImport(rows, new Map());
    expect(plan[0]).toMatchObject({
      state: 'excluded',
      excludeReason: 'reversed',
      linkReceipt: 'QA100002',
    });
    expect(plan[1]).toMatchObject({
      state: 'excluded',
      excludeReason: 'reversal',
      linkReceipt: 'QA100001',
    });
    expect(plan[1]?.note).toContain('named in the details');
  });
  it('falls back to the same amount and account, and picks the latest earlier payment', () => {
    const rows = [
      row({ receipt: 'P1', completedAt: Date.UTC(2026, 10, 1) }),
      row({ receipt: 'P2', completedAt: Date.UTC(2026, 10, 2) }),
      row({
        receipt: 'R1',
        completedAt: Date.UTC(2026, 10, 3),
        kind: 'reversal',
        amountCents: -100000,
        details: 'Reversal',
      }),
    ];
    const plan = planImport(rows, new Map());
    expect(plan[1]).toMatchObject({ excludeReason: 'reversed' });
    expect(plan[0]).toMatchObject({ state: 'new' });
    expect(plan[2]?.note).toContain('same amount and account');
  });
  it('parks a reversal with no original', () => {
    const plan = planImport(
      [row({ receipt: 'R1', kind: 'reversal', amountCents: -100000, details: 'Reversal' })],
      new Map(),
    );
    expect(plan[0]).toMatchObject({ state: 'parked', parkReason: 'reversal_unlinked' });
  });
  it('links to a stored original and remembers its row id', () => {
    const known = new Map<string, KnownReceipt>([
      [
        'QA7',
        {
          receipt: 'QA7',
          amountCents: 100000,
          account: 'ZF1042',
          completedAt: Date.UTC(2026, 10, 1),
          stored: true,
          rowId: 42,
        },
      ],
    ]);
    const plan = planImport(
      [
        row({
          receipt: 'R9',
          kind: 'reversal',
          amountCents: -100000,
          details: 'Reversal of QA7 please',
        }),
      ],
      known,
    );
    expect(plan[0]).toMatchObject({ excludeReason: 'reversal', linkRowId: 42 });
  });
  it('never links one original to two reversals', () => {
    const rows = [
      row({ receipt: 'P1', completedAt: Date.UTC(2026, 10, 1) }),
      row({
        receipt: 'R1',
        completedAt: Date.UTC(2026, 10, 2),
        kind: 'reversal',
        amountCents: -100000,
        details: 'Reversal',
      }),
      row({
        receipt: 'R2',
        completedAt: Date.UTC(2026, 10, 3),
        kind: 'reversal',
        amountCents: -100000,
        details: 'Reversal',
      }),
    ];
    const plan = planImport(rows, new Map());
    expect(plan[1]?.excludeReason).toBe('reversal');
    expect(plan[2]).toMatchObject({ state: 'parked', parkReason: 'reversal_unlinked' });
  });
});

describe('parseOwed', () => {
  const t = [
    ['Account No', 'Customer Name', 'Invoice No', 'Amount Due', 'Due Date'],
    ['ZF1', 'Grace Wanjiru', 'I-1', '2,500.00', '2026-11-05'],
    ['ZF1', 'Grace Wanjiru', 'I-2', '2,500', '05/12/2026'],
    ['ZF-1', 'Peter Otieno', 'I-3', '100', '2026-11-05'],
    ['', 'X', 'I-4', '100', '2026-11-05'],
    ['ZF2', 'X', '', '100', '2026-11-05'],
    ['ZF2', 'X', 'I-5', '-4', '2026-11-05'],
    ['ZF2', 'X', 'I-6', '4', 'never'],
    ['ZF2', 'X', 'i-1', '4', '2026-11-05'],
    ['ZF1', 'Grace W', 'I-7', '4', '2026-11-05'],
  ];
  it('reads good rows, reports bad ones, and spots accounts that normalise alike', () => {
    const r = parseOwed(t, { columns: detectOwedColumns(t[0] ?? []), dateFormat: 'auto' });
    expect(r.rows.map((x) => x.invoice)).toEqual(['I-1', 'I-2', 'I-3', 'I-7']);
    expect(r.issues.map((i) => i.code)).toEqual([
      'missing_account',
      'missing_invoice',
      'bad_amount',
      'bad_due',
      'duplicate_invoice',
      'name_conflict',
    ]);
    expect(r.rows[1]?.dueDate).toBe('2026-12-05');
    expect(r.accounts).toBe(2);
    expect(r.collidingKeys).toEqual([['ZF1', 'ZF-1']]);
    expect(r.rows[3]?.customer).toBe('Grace Wanjiru');
  });
});
