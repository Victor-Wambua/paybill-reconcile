import { describe, expect, it } from 'vitest';
import { AppError } from '../src/engine/errors';
import {
  csvText,
  file,
  loadOwed,
  loadStatement,
  makeService,
  memoryStore,
  owedMapping,
  sampleOwed,
  statementMapping,
  statementRequest,
  statementRow,
  STATEMENT_HEADERS,
  OWED_HEADERS,
} from './harness';

const rejects = async (p: Promise<unknown>, code: string) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe(code);
  return e as AppError;
};

describe('importing the statement', () => {
  it('imports rows into a new period named from the dates and counts every kind', async () => {
    const { svc } = await makeService();
    const r = await loadStatement(svc, [
      statementRow({ receipt: 'A1', account: 'ZF1042' }),
      statementRow({ receipt: 'A2', status: 'Failed' }),
      statementRow({ receipt: 'A3', paid: '0.00' }),
      statementRow({ receipt: 'A4', paid: '', out: '35.00', details: 'Charge' }),
      statementRow({ receipt: 'A1' }),
    ]);
    expect(r).toMatchObject({
      rows: 5,
      payments: 1,
      duplicates: 1,
      excluded: 3,
      parked: 0,
      rejected: 0,
      totalCents: 250000 * 3 - 3500,
    });
    const state = svc.getState();
    expect(state.periods.map((p) => p.label)).toEqual(['November 2026']);
    expect(state.periods[0]).toMatchObject({
      startDay: '2026-11-01',
      endDay: '2026-11-30',
      status: 'open',
    });
  });

  it('refuses the same file twice, naming when it was imported', async () => {
    const { svc } = await makeService();
    const text = csvText([STATEMENT_HEADERS, statementRow({ receipt: 'A1' })]);
    await svc.importStatement(statementRequest(text));
    const e = await rejects(
      svc.importStatement(statementRequest(text, {}, 'renamed.csv')),
      'duplicate_file',
    );
    expect(e.message).toContain('already imported');
    expect(svc.getState().counts.rows).toBe(1);
  });

  it('counts a receipt once across two overlapping files', async () => {
    const { svc } = await makeService();
    await loadStatement(svc, [statementRow({ receipt: 'A1' }), statementRow({ receipt: 'A2' })]);
    const second = await loadStatement(
      svc,
      [statementRow({ receipt: 'A2' }), statementRow({ receipt: 'A3' })],
      { periodId: svc.getState().currentPeriodId },
      'second.csv',
    );
    expect(second).toMatchObject({ payments: 1, duplicates: 1 });
    const page = svc.listRows({ view: 'excluded', search: '', page: 0, pageSize: 10 });
    expect(page.items[0]).toMatchObject({ receipt: 'A2', excludeReason: 'duplicate' });
    expect(page.items[0]?.note).toContain('Already in the database');
  });

  it('asks before setting aside unreadable rows, then keeps them for export', async () => {
    const { svc } = await makeService();
    const rows = [
      statementRow({ receipt: 'A1' }),
      statementRow({ receipt: 'A2', paid: 'ten' }),
      statementRow({ receipt: '' }),
    ];
    await rejects(loadStatement(svc, rows), 'needs_ack');
    expect(svc.getState().counts.rows).toBe(0);
    const r = await loadStatement(svc, rows, { acceptRejected: true });
    expect(r).toMatchObject({ rows: 1, rejected: 2 });
    const out = svc.exportCsv('rejected', false);
    expect(out.rows).toBe(2);
    expect(out.text).toContain('The amount is not a number.');
  });

  it('refuses a total that disagrees with the control total unless a reason is given', async () => {
    const { svc } = await makeService();
    const rows = [statementRow({ receipt: 'A1' }), statementRow({ receipt: 'A2' })];
    const e = await rejects(
      loadStatement(svc, rows, { controlTotalCents: 600000 }),
      'control_total',
    );
    expect(e.message).toContain('KES');
    const ok = await loadStatement(svc, rows, {
      controlTotalCents: 600000,
      controlNote: 'Page two of the statement is missing',
    });
    expect(ok.rows).toBe(2);
    expect((await svc.reconciliation()).controlDifferenceCents).toBe(-100000);
  });

  it('accepts a matching control total without a reason', async () => {
    const { svc } = await makeService();
    await loadStatement(svc, [statementRow({ receipt: 'A1' })], { controlTotalCents: 250000 });
    expect((await svc.reconciliation()).controlDifferenceCents).toBe(0);
  });

  it('reads day-first dates, and a different layout when asked', async () => {
    const { svc } = await makeService();
    const text = csvText([
      STATEMENT_HEADERS,
      statementRow({ receipt: 'A1', time: '25/11/2026 10:00' }),
      statementRow({ receipt: 'A2', time: '03/11/2026 10:00' }),
    ]);
    const r = await svc.importStatement(statementRequest(text));
    expect(r.rows).toBe(2);
    const preview = svc.previewStatement(file('x', text), statementMapping(), null, null);
    expect(preview).toMatchObject({
      dateFormat: 'dmy',
      firstDay: '2026-11-03',
      lastDay: '2026-11-25',
    });
  });

  it('flags missing columns in plain words and refuses to import', async () => {
    const { svc } = await makeService();
    const headers = ['Receipt No.', 'Completion Time', 'Details'];
    const text = csvText([headers, ['A1', '2026-11-03 10:00:00', 'x']]);
    const preview = svc.previewStatement(file('x', text), statementMapping(headers), null, null);
    expect(preview.problems.map((p) => p.field)).toEqual(['account', 'amount']);
    await rejects(svc.importStatement(statementRequest(text, {}, 's.csv', headers)), 'bad_mapping');
  });

  it('gives a plain message for an empty, binary or header-only file', async () => {
    const { svc } = await makeService();
    await rejects(svc.inspectStatement(file('e.csv', '')), 'bad_file');
    await rejects(
      svc.inspectStatement({ name: 'b.csv', bytes: new Uint8Array([0x50, 0x4b, 0, 3, 4, 0, 0]) }),
      'bad_file',
    );
    await rejects(svc.inspectStatement(file('h.csv', 'a,b,c\r\n')), 'bad_file');
  });

  it('reads a Windows-1252 file without garbling it into an error', async () => {
    const { svc } = await makeService();
    const bytes = new Uint8Array([
      ...new TextEncoder().encode(csvText([STATEMENT_HEADERS]).trim() + '\r\n'),
      ...new TextEncoder().encode('A1,2026-11-03 10:00:00,Pay Bill,Completed,100,,X,Ren'),
      0xe9,
      ...new TextEncoder().encode(',\r\n'),
    ]);
    const r = await svc.importStatement({
      ...statementRequest('', {}),
      file: { name: 'w.csv', bytes },
    });
    expect(r.rows).toBe(1);
  });

  it('remembers the column choices for a file with the same headers', async () => {
    const { svc } = await makeService();
    const headers = ['TransID', 'TransTime', 'TransAmount', 'BillRefNumber'];
    const text = csvText([headers, ['A1', '2026-11-03 10:00:00', '100', 'X']]);
    const first = await svc.inspectStatement(file('a.csv', text));
    expect(first.suggestion.fromSaved).toBe(false);
    await svc.importStatement(
      statementRequest(
        text,
        { mapping: { columns: first.suggestion.columns, dateFormat: 'iso', zone: 'nairobi' } },
        'a.csv',
        headers,
      ),
    );
    const again = await svc.inspectStatement(
      file('b.csv', csvText([headers, ['B1', '2026-12-03 10:00:00', '100', 'X']])),
    );
    expect(again.suggestion).toMatchObject({ fromSaved: true, dateFormat: 'iso' });
  });

  it('tells the inspector when this exact file was seen before', async () => {
    const { svc } = await makeService();
    const text = csvText([STATEMENT_HEADERS, statementRow({ receipt: 'A1' })]);
    await svc.importStatement(statementRequest(text));
    const again = await svc.inspectStatement(file('again.csv', text));
    expect(again.alreadyImported?.period).toBe('November 2026');
  });

  it('handles a very long account string and keeps it whole', async () => {
    const { svc } = await makeService();
    const long = 'ZF1042 ' + 'q'.repeat(700);
    await loadStatement(svc, [statementRow({ receipt: 'A1', account: long })]);
    const row = svc.listRows({ view: 'all', search: '', page: 0, pageSize: 5 }).items[0];
    expect(row?.account).toBe(long);
  });

  it('warns how many rows fall outside the chosen period', async () => {
    const { svc } = await makeService();
    await loadStatement(svc, [statementRow({ receipt: 'A1' })]);
    const text = csvText([
      STATEMENT_HEADERS,
      statementRow({ receipt: 'B1', time: '2026-12-02 10:00:00' }),
      statementRow({ receipt: 'B2', time: '2026-11-02 10:00:00' }),
    ]);
    const p = svc.previewStatement(
      file('x', text),
      statementMapping(),
      svc.getState().currentPeriodId,
      null,
    );
    expect(p.outsidePeriod).toBe(1);
  });
});

describe('importing what is owed', () => {
  it('creates customers, accounts and invoices and reports the totals', async () => {
    const { svc } = await makeService();
    const r = await loadOwed(svc);
    expect(r).toEqual({
      accounts: 4,
      invoices: 5,
      skippedExisting: 0,
      rejected: 0,
      totalCents: 250000 * 2 + 180000 + 99900 * 2,
    });
    expect(svc.getState().counts).toMatchObject({ accounts: 4, invoices: 5 });
  });
  it('refuses the same list twice and skips invoices it already has', async () => {
    const { svc } = await makeService();
    await loadOwed(svc);
    await rejects(loadOwed(svc), 'duplicate_file');
    const more = [...sampleOwed(), ['ZF7000', 'New Person', 'INV-200', '100', '2026-11-30']];
    const r = await loadOwed(svc, more, 'more.csv');
    expect(r).toMatchObject({ accounts: 1, invoices: 1, skippedExisting: 5 });
  });
  it('previews what would be added and what is already there', async () => {
    const { svc } = await makeService();
    await loadOwed(svc);
    const rows = [...sampleOwed(), ['ZF7000', 'New Person', 'INV-200', '100', '2026-11-30']];
    const p = svc.previewOwed(file('x', csvText(rows)), owedMapping());
    expect(p).toMatchObject({ newAccounts: 1, newInvoices: 1, existingInvoices: 5 });
  });
  it('asks before setting aside bad rows and warns about accounts that read alike', async () => {
    const { svc } = await makeService();
    const rows = [
      ...sampleOwed(),
      ['ZF-1042', 'Someone Else', 'INV-300', '10', '2026-11-30'],
      ['', 'x', 'INV-301', '10', '2026-11-30'],
    ];
    await rejects(loadOwed(svc, rows), 'needs_ack');
    const p = svc.previewOwed(file('x', csvText(rows)), owedMapping());
    expect(p.collidingKeys).toEqual([['ZF1042', 'ZF-1042']]);
    expect(p.issueCount).toBe(1);
    const r = await svc.importOwed({
      file: file('x', csvText(rows)),
      mapping: owedMapping(),
      acceptRejected: true,
    });
    expect(r.rejected).toBe(1);
  });
  it('names the missing columns', async () => {
    const { svc } = await makeService();
    const p = svc.previewOwed(
      file(
        'x',
        csvText([
          ['Account', 'Name'],
          ['A', 'B'],
        ]),
      ),
      { columns: { account: 0, customer: 1 }, dateFormat: 'auto', zone: 'nairobi' },
    );
    expect(p.problems.map((x) => x.field)).toEqual(['invoice', 'amount', 'due']);
  });
});

describe('operator, settings and periods', () => {
  it('keeps the operator name tidy and reserves the names the app uses', async () => {
    const { svc } = await makeService();
    expect(svc.setOperator('  Asha   Mwende ')).toBe('Asha Mwende');
    expect(() => svc.setOperator('Auto')).toThrow(/used by the app/);
    expect(() => svc.setOperator('')).toThrow(/1 to 40/);
    expect(() => svc.setOperator('x'.repeat(41))).toThrow(/1 to 40/);
  });
  it('validates settings and keeps only known values', async () => {
    const { svc } = await makeService();
    expect(
      svc.saveSettings({
        autoAmountDate: true,
        implicitPrefix: ' ZF ',
        extraPrefixes: ['kc', ' '],
        dateWindowDays: 30,
      }),
    ).toMatchObject({
      autoAccept: { amount_date: true, phone: false },
      implicitPrefix: 'ZF',
      extraPrefixes: ['kc'],
      dateWindowDays: 30,
    });
    expect(() => svc.saveSettings({ dateWindowDays: 0 })).toThrow(/1 to 365/);
  });
  it('creates, names and selects periods', async () => {
    const { svc } = await makeService();
    const id = svc.createPeriod('October 2026', '2026-10-01', '2026-10-31');
    expect(svc.getState().currentPeriodId).toBe(id);
    expect(() => svc.createPeriod('October 2026', '2026-10-01', '2026-10-31')).toThrow(
      /already exists/,
    );
    expect(() => svc.createPeriod('Bad', '2026-10-31', '2026-10-01')).toThrow(/start date/);
    expect(() => svc.selectPeriod(999)).toThrow(/does not exist/);
  });
  it('opens a saved database again with the same content', async () => {
    const store = memoryStore();
    const a = await makeService({ store });
    await loadOwed(a.svc);
    await a.svc.flush();
    a.svc.close();
    const b = await makeService({ store });
    expect(b.svc.getState().counts.accounts).toBe(4);
  });
});

void OWED_HEADERS;
