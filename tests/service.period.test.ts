import { describe, expect, it } from 'vitest';
import { AppError } from '../src/engine/errors';
import {
  csvText,
  file,
  loadOwed,
  loadStatement,
  makeService,
  memoryStore,
  statementRequest,
  statementRow,
  STATEMENT_HEADERS,
} from './harness';

async function matchedPeriod() {
  const t = await makeService();
  await loadOwed(t.svc);
  await loadStatement(t.svc, [
    statementRow({ receipt: 'E1', account: 'ZF1042' }),
    statementRow({ receipt: 'F1', account: 'ZF1044', paid: '10.00' }),
    statementRow({ receipt: 'U1', account: 'nope', paid: '12.00' }),
  ]);
  t.svc.runMatching();
  return t;
}

describe('closing a period', () => {
  it('freezes it with a checksum of the files and totals, and records who closed it', async () => {
    const { svc } = await matchedPeriod();
    svc.setOperator('Asha');
    const closed = await svc.closePeriod({ note: 'Month end', controlNote: '' });
    expect(closed).toMatchObject({ status: 'closed', closedBy: 'Asha' });
    expect(closed.closeChecksum).toMatch(/^[0-9a-f]{64}$/);
    expect(svc.auditLog(1)[0]).toMatchObject({ event: 'period_closed', who: 'Asha' });
  });

  it('gives the same checksum for the same content, whatever the clock says', async () => {
    const a = await matchedPeriod();
    const b = await matchedPeriod();
    b.clock.tick(86_400_000);
    const ca = await a.svc.closePeriod({ note: '', controlNote: '' });
    const cb = await b.svc.closePeriod({ note: '', controlNote: '' });
    expect(ca.closeChecksum).toBe(cb.closeChecksum);
  });

  it('refuses decisions, matching, a second close and imports into a closed period', async () => {
    const { svc } = await matchedPeriod();
    const f = svc.listRows({ view: 'suggested', search: '', page: 0, pageSize: 5 }).items[0]!;
    await svc.closePeriod({ note: '', controlNote: '' });
    expect(() => svc.decide({ kind: 'park', rowId: f.id, why: 'late' })).toThrow(/closed/);
    expect(() => svc.runMatching()).toThrow(/closed/);
    await expect(svc.closePeriod({ note: '', controlNote: '' })).rejects.toThrow(/already closed/);
    const text = csvText([STATEMENT_HEADERS, statementRow({ receipt: 'Z9' })]);
    const e = await svc
      .importStatement(statementRequest(text, { periodId: svc.getState().currentPeriodId }))
      .catch((x: unknown) => x);
    expect((e as AppError).code).toBe('period_closed');
  });

  it('detects a re-import of the file that built the closed period and refuses it', async () => {
    const { svc } = await makeService();
    await loadOwed(svc);
    const text = csvText([STATEMENT_HEADERS, statementRow({ receipt: 'E1', account: 'ZF1042' })]);
    await svc.importStatement(statementRequest(text));
    svc.runMatching();
    await svc.closePeriod({ note: '', controlNote: '' });
    const e = await svc.importStatement(statementRequest(text)).catch((x: unknown) => x);
    expect((e as AppError).code).toBe('duplicate_file');
    expect(svc.getState().counts.rows).toBe(1);
  });

  it('requires a reason when the statement total differs from the control total', async () => {
    const { svc } = await makeService();
    await loadOwed(svc);
    await loadStatement(svc, [statementRow({ receipt: 'E1', account: 'ZF1042' })], {
      controlTotalCents: 300000,
      controlNote: 'Page missing',
    });
    svc.runMatching();
    await expect(svc.closePeriod({ note: '', controlNote: '' })).rejects.toThrow(
      /differs from the total you entered/,
    );
    expect(
      (await svc.closePeriod({ note: '', controlNote: 'Known gap, chasing the missing page' }))
        .status,
    ).toBe('closed');
  });
});

describe('reopening', () => {
  it('needs a reason, is audited with the old checksum, and unfreezes the period', async () => {
    const { svc } = await matchedPeriod();
    const closed = await svc.closePeriod({ note: '', controlNote: '' });
    expect(() => svc.reopenPeriod('no')).toThrow(/at least five/);
    const reopened = svc.reopenPeriod('Late receipt found');
    expect(reopened.status).toBe('open');
    const entry = svc.auditLog(1)[0]!;
    expect(entry.event).toBe('period_reopened');
    expect(entry.detail).toContain(closed.closeChecksum!);
    expect(entry.detail).toContain('Late receipt found');
    const f = svc.listRows({ view: 'suggested', search: '', page: 0, pageSize: 5 }).items[0]!;
    expect(svc.decide({ kind: 'park', rowId: f.id, why: 'now allowed' }).item.state).toBe('parked');
    expect(() => svc.reopenPeriod('again, for no reason')).toThrow(/already open/);
  });
});

describe('what changed since the last period', () => {
  it('compares bucket totals with the previous period', async () => {
    const { svc } = await matchedPeriod();
    expect((await svc.reconciliation()).changes).toBeNull();
    await svc.closePeriod({ note: '', controlNote: '' });
    await loadStatement(
      svc,
      [
        statementRow({
          receipt: 'D1',
          account: 'ZF1043',
          paid: '1800.00',
          time: '2026-12-03 10:00:00',
        }),
      ],
      {},
      'dec.csv',
    );
    svc.runMatching();
    const r = await svc.reconciliation();
    expect(r.period.label).toBe('December 2026');
    expect(r.changes).toMatchObject({
      previousLabel: 'November 2026',
      rowsPrevious: 3,
      rowsCurrent: 1,
    });
    expect(r.changes?.items.find((i) => i.label === 'Matched on their own')).toEqual({
      label: 'Matched on their own',
      previousCents: 250000,
      currentCents: 180000,
    });
  });
});

describe('persistence and reset', () => {
  it('saves on flush and restores the same data', async () => {
    const store = memoryStore();
    const a = await makeService({ store });
    await loadOwed(a.svc);
    expect(await a.svc.flush()).toBe(true);
    expect(store.saves).toBe(1);
    const b = await makeService({ store });
    expect(b.svc.getState().counts.invoices).toBe(5);
    expect(b.svc.verifyIntegrity()).toEqual([]);
  });

  it('keeps working in memory and says so when the browser refuses to store', async () => {
    const store = memoryStore({ failSave: true });
    const { svc } = await makeService({ store });
    await loadOwed(svc);
    expect(await svc.flush()).toBe(false);
    expect(svc.getState().storage).toMatchObject({ persisted: false });
    expect(svc.getState().storage.message).toContain('Export your work');
    expect(svc.getState().counts.accounts).toBe(4);
  });

  it('starts empty when the stored copy is unreadable, and refuses data from a newer version', async () => {
    const store = memoryStore();
    store.bytes = new Uint8Array([1, 2, 3, 4]);
    const a = await makeService({ store });
    expect(a.svc.getState().counts.accounts).toBe(0);
    const b = await makeService();
    b.svc.rawForTests().run("UPDATE meta SET value = '999' WHERE key = 'schema_version'");
    b.svc.setOperator('Asha');
    await b.svc.flush();
    await expect(makeService({ store: b.store })).rejects.toThrow(/newer version/);
  });

  it('reset clears the database, the saved mappings and the stored copy', async () => {
    const store = memoryStore();
    const { svc } = await makeService({ store });
    await loadOwed(svc);
    await loadStatement(svc, [statementRow({ receipt: 'A1' })]);
    await svc.flush();
    await svc.resetAll();
    expect(store.bytes).toBeNull();
    expect(svc.getState()).toMatchObject({ counts: { accounts: 0, rows: 0 }, periods: [] });
    const fresh = await svc.inspectStatement(
      file('s.csv', csvText([STATEMENT_HEADERS, statementRow({})])),
    );
    expect(fresh.suggestion.fromSaved).toBe(false);
    expect(svc.auditLog(5).map((e) => e.event)).toEqual(['reset']);
  });
});
