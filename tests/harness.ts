import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { detectOwedColumns, detectStatementColumns } from '../src/domain/mapping';
import type { FileInput, ImportRequest, MappingInput } from '../src/engine/api';
import { ReconService, type Persistence } from '../src/engine/service';
import type { OwedField, StatementField } from '../src/domain/mapping';

let sql: Promise<SqlJsStatic> | null = null;
export const getSql = () => (sql ??= initSqlJs());

export function memoryStore(
  opts: { failSave?: boolean } = {},
): Persistence & { bytes: Uint8Array | null; saves: number } {
  const store = {
    bytes: null as Uint8Array | null,
    saves: 0,
    async load() {
      return store.bytes;
    },
    async save(b: Uint8Array) {
      if (opts.failSave) return false;
      store.bytes = b;
      store.saves++;
      return true;
    },
    async clear() {
      store.bytes = null;
    },
  };
  return store;
}

/** A clock that only moves when told to. */
export function fakeClock(start = Date.UTC(2026, 10, 30, 12)) {
  let t = start;
  const clock = () => t;
  clock.tick = (ms = 1000) => (t += ms);
  return clock;
}

export async function makeService(opts: { store?: ReturnType<typeof memoryStore> } = {}) {
  const SQL = await getSql();
  const store = opts.store ?? memoryStore();
  const clock = fakeClock();
  const svc = await ReconService.open({ SQL, persistence: store, clock, saveDelayMs: 0 });
  return { svc, store, clock, SQL };
}

export const file = (name: string, text: string): FileInput => ({
  name,
  bytes: new TextEncoder().encode(text),
});

export const csvText = (rows: string[][]): string =>
  rows
    .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
    .join('\r\n') + '\r\n';

export const STATEMENT_HEADERS = [
  'Receipt No.',
  'Completion Time',
  'Details',
  'Status',
  'Paid In',
  'Withdrawn',
  'Account Reference',
  'Payer Name',
  'Payer Phone',
];

export function statementRow(
  o: Partial<{
    receipt: string;
    time: string;
    details: string;
    status: string;
    paid: string;
    out: string;
    account: string;
    name: string;
    phone: string;
  }>,
): string[] {
  const r = {
    receipt: 'ZT00000001',
    time: '2026-11-03 10:00:00',
    details: 'Pay Bill',
    status: 'Completed',
    paid: '2500.00',
    out: '',
    account: '',
    name: '',
    phone: '',
    ...o,
  };
  return [r.receipt, r.time, r.details, r.status, r.paid, r.out, r.account, r.name, r.phone];
}

export const OWED_HEADERS = ['Account No', 'Customer Name', 'Invoice No', 'Amount Due', 'Due Date'];

/** Accounts used by most tests: three customers, a few invoices. */
export function sampleOwed(): string[][] {
  return [
    OWED_HEADERS,
    ['ZF1042', 'Grace Wanjiru', 'INV-100', '2500.00', '2026-10-05'],
    ['ZF1042', 'Grace Wanjiru', 'INV-101', '2500.00', '2026-11-05'],
    ['ZF1043', 'Peter Otieno', 'INV-102', '1800.00', '2026-11-05'],
    ['ZF2001', 'Amina Hassan', 'INV-103', '999.00', '2026-11-05'],
    ['ZF5555', 'Mary Achieng', 'INV-104', '999.00', '2026-11-07'],
  ];
}

export const statementMapping = (
  headers: string[] = STATEMENT_HEADERS,
): MappingInput<StatementField> => ({
  columns: detectStatementColumns(headers),
  dateFormat: 'auto',
  zone: 'nairobi',
});

export const owedMapping = (headers: string[] = OWED_HEADERS): MappingInput<OwedField> => ({
  columns: detectOwedColumns(headers),
  dateFormat: 'auto',
  zone: 'nairobi',
});

export function statementRequest(
  text: string,
  over: Partial<ImportRequest> = {},
  name = 'statement.csv',
  headers: string[] = STATEMENT_HEADERS,
): ImportRequest {
  return {
    file: file(name, text),
    mapping: statementMapping(headers),
    periodId: null,
    controlTotalCents: null,
    acceptRejected: false,
    controlNote: '',
    ...over,
  };
}

export async function loadOwed(
  svc: ReconService,
  rows: string[][] = sampleOwed(),
  name = 'accounts.csv',
) {
  return svc.importOwed({
    file: file(name, csvText(rows)),
    mapping: owedMapping(rows[0]),
    acceptRejected: false,
  });
}

export async function loadStatement(
  svc: ReconService,
  rows: string[][],
  over: Partial<ImportRequest> = {},
  name = 'statement.csv',
) {
  return svc.importStatement(statementRequest(csvText([STATEMENT_HEADERS, ...rows]), over, name));
}
