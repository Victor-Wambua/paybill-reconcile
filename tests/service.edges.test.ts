import { describe, expect, it } from 'vitest';
import { AppError, mapDbError } from '../src/engine/errors';
import { Db } from '../src/engine/db';
import {
  csvText,
  file,
  loadOwed,
  loadStatement,
  makeService,
  owedMapping,
  sampleOwed,
  statementMapping,
  statementRequest,
  statementRow,
  STATEMENT_HEADERS,
} from './harness';

const code = async (p: unknown) => {
  const e = await Promise.resolve(p).then(
    () => null,
    (x: unknown) => x,
  );
  return e instanceof AppError ? e.code : String(e);
};

describe('an empty workspace says what to do first', () => {
  it('answers every read with an empty or helpful result', async () => {
    const { svc } = await makeService();
    expect(svc.getState()).toMatchObject({
      currentPeriodId: null,
      matched: false,
      counts: { rows: 0 },
    });
    expect(svc.listRows({ view: 'all', search: '', page: 0, pageSize: 50 })).toMatchObject({
      total: 0,
      items: [],
    });
    expect(svc.viewCounts().all).toBe(0);
    expect(svc.matchSummary().rows).toBe(0);
    expect(svc.searchAccounts('')).toEqual([]);
    expect(svc.customerLines('', 0)).toEqual({ items: [], total: 0 });
    expect(() => svc.getRow(1)).toThrow(/not in the database/);
    expect(() => svc.customerStatement(1)).toThrow(/does not exist/);
    expect(svc.bulkAccept({ view: 'suggested', search: '', confidence: null }, 'x')).toEqual({
      accepted: 0,
      skipped: 0,
      skippedReason: '',
    });
    expect(() => svc.exportCsv('matched', false)).toThrow(/Load a statement/);
    expect(await code(svc.reconciliation())).toBe('no_period');
    expect(await code(svc.closePeriod({ note: '', controlNote: '' }))).toBe('no_period');
    expect(() => svc.reopenPeriod('some reason')).toThrow(/Load a statement/);
    expect(svc.auditLog(5)).toEqual([]);
  });
  it('refuses a decision on a payment that is not there', async () => {
    const { svc } = await makeService();
    expect(() => svc.decide({ kind: 'park', rowId: 99, why: 'x' })).toThrow(/not in the database/);
    expect(() => svc.decide({ kind: 'park', rowId: 99, why: 'x'.repeat(401) })).toThrow(
      /under 400/,
    );
  });
});

describe('files that cannot be read', () => {
  it('refuses mappings with out-of-range or missing columns', async () => {
    const { svc } = await makeService();
    const text = csvText([STATEMENT_HEADERS, statementRow({})]);
    const bad = {
      columns: { receipt: 0, time: 1, account: 40, amount: 4 },
      dateFormat: 'auto' as const,
      zone: 'nairobi' as const,
    };
    expect(
      svc.previewStatement(file('s', text), bad, null, null).problems.map((p) => p.message),
    ).toContain('That column is not in the file.');
    expect(await code(svc.importStatement(statementRequest(text, { mapping: bad })))).toBe(
      'bad_mapping',
    );
    expect(
      await code(
        svc.importOwed({
          file: file(
            'o',
            csvText([
              ['a', 'b'],
              ['1', '2'],
            ]),
          ),
          mapping: { columns: {}, dateFormat: 'auto', zone: 'nairobi' },
          acceptRejected: false,
        }),
      ),
    ).toBe('bad_mapping');
  });
  it('refuses a file where no row can be read at all', async () => {
    const { svc } = await makeService();
    const text = csvText([STATEMENT_HEADERS, statementRow({ time: 'never' })]);
    expect(await code(svc.importStatement(statementRequest(text, { acceptRejected: true })))).toBe(
      'bad_file',
    );
    const owed = csvText([sampleOwed()[0]!, ['A', 'B', 'I1', 'x', 'y']]);
    expect(
      await code(
        svc.importOwed({ file: file('o', owed), mapping: owedMapping(), acceptRejected: true }),
      ),
    ).toBe('bad_file');
  });
  it('previews a statement with every kind of row and a closed period it cannot join', async () => {
    const { svc } = await makeService();
    await loadOwed(svc);
    const first = await loadStatement(svc, [statementRow({ receipt: 'A1', account: 'ZF1042' })]);
    svc.runMatching();
    await svc.closePeriod({ note: '', controlNote: '' });
    const text = csvText([STATEMENT_HEADERS, statementRow({ receipt: 'B1' })]);
    expect(
      await code(svc.importStatement(statementRequest(text, { periodId: first.periodId }))),
    ).toBe('period_closed');
    expect(await code(svc.importStatement(statementRequest(text, { periodId: 999 })))).toBe(
      'not_found',
    );
    expect(
      await code(
        svc.importStatement(
          statementRequest(text, {
            periodId: null,
            newPeriod: { label: 'November 2026', startDay: '2026-11-01', endDay: '2026-11-30' },
          }),
        ),
      ),
    ).toBe('invalid');
  });
});

describe('reversals that reach back', () => {
  it('parks a reversal whose original sits in a closed period', async () => {
    const { svc } = await makeService();
    await loadOwed(svc);
    await loadStatement(svc, [statementRow({ receipt: 'ZTORIG0001', account: 'ZF1042' })]);
    svc.runMatching();
    await svc.closePeriod({ note: '', controlNote: '' });
    await loadStatement(
      svc,
      [
        statementRow({
          receipt: 'ZTREV00001',
          details: 'Reversal of ZTORIG0001',
          paid: '',
          out: '2500.00',
          time: '2026-12-02 09:00:00',
        }),
      ],
      {},
      'dec.csv',
    );
    const parked = svc.listRows({ view: 'parked', search: '', page: 0, pageSize: 5 }).items;
    expect(parked[0]).toMatchObject({ receipt: 'ZTREV00001', state: 'parked' });
    expect(parked[0]?.note).toContain('closed period');
  });
});

describe('queries and exports', () => {
  it('filters by confidence and by exclusion reason, pages, and exports everything', async () => {
    const { svc } = await makeService();
    await loadOwed(svc);
    await loadStatement(svc, [
      statementRow({ receipt: 'F1', account: 'ZF1044', paid: '10.00' }),
      statementRow({ receipt: 'D1', account: 'ZF1042' }),
      statementRow({ receipt: 'D1', account: 'ZF1042' }),
      statementRow({ receipt: 'X1', status: 'Failed' }),
    ]);
    svc.runMatching();
    expect(svc.listRows({ view: 'all', search: '', page: 0, pageSize: 2 }).items).toHaveLength(2);
    expect(svc.listRows({ view: 'all', search: '', page: 1, pageSize: 2 }).items).toHaveLength(2);
    expect(
      svc.listRows({ view: 'review', search: '', page: 0, pageSize: 5, confidence: 'weak' }).total,
    ).toBe(1);
    expect(
      svc.listRows({
        view: 'excluded',
        search: '',
        page: 0,
        pageSize: 5,
        excludeReason: 'duplicate',
      }).total,
    ).toBe(1);
    expect(svc.listRows({ view: 'unmatched', search: '', page: 0, pageSize: 5 }).total).toBe(0);
    expect(svc.customerLines('Wanjiru', 0).total).toBe(1);
    expect(svc.customerLines('', 0).total).toBe(4);
    expect(svc.exportCsv('decisions', false).rows).toBeGreaterThan(0);
    expect(svc.exportCsv('rejected', false).rows).toBe(0);
    expect(svc.matchSummary()).toMatchObject({ rows: 4, excluded: 2 });
    const detail = svc.getRow(
      svc.listRows({
        view: 'excluded',
        search: '',
        page: 0,
        pageSize: 5,
        excludeReason: 'duplicate',
      }).items[0]!.id,
    );
    expect(detail.linkedReceipt).toBe('D1');
    expect((await svc.reconciliation()).imports).toHaveLength(1);
  });
});

describe('the database layer', () => {
  it('maps aborts to messages a person can read and hides anything unknown', () => {
    expect(mapDbError(new Error('period_closed')).code).toBe('period_closed');
    expect(mapDbError(new Error('row_not_open')).code).toBe('row_not_open');
    expect(mapDbError(new Error('append_only')).code).toBe('integrity');
    const generic = mapDbError(new Error('SQLITE_CONSTRAINT: secret table name'));
    expect(generic.code).toBe('internal');
    expect(generic.message).not.toContain('secret');
    expect(mapDbError('text').code).toBe('internal');
  });
  it('rolls a transaction back when anything inside it fails', async () => {
    const { svc } = await makeService();
    const db: Db = svc.rawForTests();
    expect(() =>
      db.tx(() => {
        db.run("INSERT INTO customers (name, created_at) VALUES ('Temp', 0)");
        throw new Error('boom');
      }),
    ).toThrow();
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM customers')!.n).toBe(0);
    expect(db.tx(() => db.tx(() => 5))).toBe(5);
  });
});

void [statementMapping];
