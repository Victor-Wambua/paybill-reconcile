import { describe, expect, it } from 'vitest';
import { AppError } from '../src/engine/errors';
import {
  csvText,
  loadOwed,
  loadStatement,
  makeService,
  sampleOwed,
  statementRow,
  file,
  STATEMENT_HEADERS,
  statementRequest,
} from './harness';

const all = (
  svc: Awaited<ReturnType<typeof makeService>>['svc'],
  view: 'all' | 'matched' | 'review' | 'parked' | 'excluded' = 'all',
) => svc.listRows({ view, search: '', page: 0, pageSize: 200 }).items;
const byReceipt = (svc: Awaited<ReturnType<typeof makeService>>['svc'], receipt: string) =>
  all(svc).find((r) => r.receipt === receipt)!;
const idOf = (svc: Awaited<ReturnType<typeof makeService>>['svc'], receipt: string) =>
  byReceipt(svc, receipt).id;

async function setup(rows: string[][], owed = sampleOwed()) {
  const t = await makeService();
  await loadOwed(t.svc, owed);
  await loadStatement(t.svc, rows);
  return t;
}

describe('running the matching engine', () => {
  it('needs accounts first and a statement first, with plain messages', async () => {
    const { svc } = await makeService();
    expect(() => svc.runMatching()).toThrow(/Load a statement first/);
    await loadStatement(svc, [statementRow({ receipt: 'A1' })]);
    expect(() => svc.runMatching()).toThrow(/Load the list of accounts/);
  });

  it('accepts exact and tidied account numbers on its own and allocates to the oldest invoice', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'E1', account: 'ZF1042', paid: '2500.00' }),
      statementRow({
        receipt: 'N1',
        account: 'zf 1042',
        paid: '2500.00',
        time: '2026-11-04 10:00:00',
      }),
    ]);
    const r = svc.runMatching();
    expect(r).toMatchObject({ processed: 2, matched: 2, byRule: { exact: 1, normalised: 1 } });
    const e = svc.getRow(idOf(svc, 'E1'));
    expect(e.match).toMatchObject({ accountNo: 'ZF1042', rule: 'exact', decidedBy: 'auto' });
    expect(e.match?.splits).toEqual([
      {
        invoiceId: expect.any(Number),
        number: 'INV-100',
        cents: 250000,
        reason: expect.stringContaining('exactly'),
      },
    ]);
    expect(svc.getRow(idOf(svc, 'N1')).match?.splits[0]?.number).toBe('INV-101');
    expect(e.history).toHaveLength(1);
    expect(e.history[0]).toMatchObject({ action: 'auto_accept', who: 'auto' });
  });

  it('holds doubtful payments for a person: fuzzy and name only suggest, unknown accounts are held', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'F1', account: 'ZF1044', paid: '10.00' }),
      statementRow({ receipt: 'M1', account: 'Wanjiru Grace', paid: '11.00' }),
      statementRow({ receipt: 'U1', account: 'NOPE', paid: '12.00' }),
    ]);
    const r = svc.runMatching();
    expect(r).toMatchObject({ matched: 0, suggested: 2, unmatched: 1 });
    expect(byReceipt(svc, 'F1')).toMatchObject({
      state: 'suggested',
      topRule: 'fuzzy',
      topConfidence: 'weak',
    });
    expect(byReceipt(svc, 'M1')).toMatchObject({
      state: 'suggested',
      topRule: 'name',
      topAccountNo: 'ZF1042',
    });
    expect(byReceipt(svc, 'U1').state).toBe('unmatched');
    expect(byReceipt(svc, 'U1').note).toContain('Held, not guessed');
  });

  it('applies the settings: amount-and-date accepts only when switched on', async () => {
    const t = await setup([
      statementRow({ receipt: 'A1', account: '', paid: '1800.00', time: '2026-11-06 10:00:00' }),
    ]);
    expect(t.svc.runMatching().matched).toBe(0);
    t.svc.saveSettings({ autoAmountDate: true });
    expect(t.svc.runMatching()).toMatchObject({ matched: 1, byRule: { amount_date: 1 } });
  });

  it('is idempotent: running again changes nothing for decided rows', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'E1', account: 'ZF1042' }),
      statementRow({ receipt: 'F1', account: 'ZF1044', paid: '10.00' }),
    ]);
    svc.runMatching();
    const first = JSON.stringify(all(svc));
    const second = svc.runMatching();
    expect(second.matched).toBe(0);
    expect(JSON.stringify(all(svc).map((r) => ({ ...r, note: '' })))).toBe(
      JSON.stringify(JSON.parse(first).map((r: object) => ({ ...r, note: '' }))),
    );
    expect(svc.getRow(idOf(svc, 'E1')).history).toHaveLength(1);
  });

  it('holds an overpayment as a visible credit and shows an underpayment against the invoice', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'O1', account: 'ZF1043', paid: '2500.00' }),
      statementRow({ receipt: 'U1', account: 'ZF2001', paid: '400.00' }),
    ]);
    svc.runMatching();
    const over = svc.getRow(idOf(svc, 'O1')).match!;
    expect(over.splits.map((s) => [s.number, s.cents])).toEqual([
      ['INV-102', 180000],
      [null, 70000],
    ]);
    expect((await svc.reconciliation()).credits).toEqual([
      { accountNo: 'ZF1043', customer: 'Peter Otieno', cents: 70000 },
    ]);
    const under = svc.customerStatement(svc.searchAccounts('ZF2001')[0]!.id);
    expect(under.invoices[0]).toMatchObject({
      amountCents: 99900,
      paidCents: 40000,
      outstandingCents: 59900,
    });
    expect(under.outstandingCents).toBe(59900);
  });

  it('pays a later invoice when its balance equals the payment exactly', async () => {
    const { svc } = await setup(
      [statementRow({ receipt: 'X1', account: 'ZF1042', paid: '2500.00' })],
      [
        sampleOwed()[0]!,
        ['ZF1042', 'Grace Wanjiru', 'INV-A', '3000.00', '2026-09-05'],
        ['ZF1042', 'Grace Wanjiru', 'INV-B', '2500.00', '2026-10-05'],
      ],
    );
    svc.runMatching();
    expect(svc.getRow(idOf(svc, 'X1')).match?.splits.map((s) => s.number)).toEqual(['INV-B']);
  });

  it('learns a payer phone from an accepted match and suggests it later', async () => {
    const { svc } = await setup([
      statementRow({
        receipt: 'P1',
        account: 'ZF1042',
        phone: '2540123456789',
        paid: '10.00',
        time: '2026-11-03 09:00:00',
      }),
      statementRow({
        receipt: 'P2',
        account: 'garbage',
        phone: '254 0123 456789',
        paid: '11.00',
        time: '2026-11-04 09:00:00',
      }),
    ]);
    svc.runMatching();
    expect(byReceipt(svc, 'P2')).toMatchObject({
      state: 'suggested',
      topRule: 'phone',
      topAccountNo: 'ZF1042',
    });
  });
});

describe('special cases', () => {
  it('excludes a duplicate and a failed row from matching but keeps them in the total', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'D1', account: 'ZF1042' }),
      statementRow({ receipt: 'D1', account: 'ZF1042' }),
      statementRow({ receipt: 'FL', account: 'ZF1042', status: 'Failed' }),
    ]);
    svc.runMatching();
    const r = await svc.reconciliation();
    expect(r.totalCents).toBe(750000);
    expect(r.buckets.matchedAuto).toBe(250000);
    expect(r.buckets.excludedByReason).toEqual({ duplicate: 250000, failed: 250000 });
    expect(r.receivedCents).toBe(500000);
    expect(r.duplicateCents).toBe(250000);
  });

  it('links a reversal to its original in the same file and nets them', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'ZTORIG0001', account: 'ZF1042', time: '2026-11-03 09:00:00' }),
      statementRow({
        receipt: 'ZTREV00001',
        details: 'Reversal of transaction ZTORIG0001',
        paid: '',
        out: '2500.00',
        account: 'ZF1042',
        time: '2026-11-04 09:00:00',
      }),
    ]);
    svc.runMatching();
    expect(byReceipt(svc, 'ZTORIG0001')).toMatchObject({
      state: 'excluded',
      excludeReason: 'reversed',
    });
    expect(byReceipt(svc, 'ZTREV00001')).toMatchObject({
      state: 'excluded',
      excludeReason: 'reversal',
    });
    expect(svc.getRow(idOf(svc, 'ZTREV00001')).linkedReceipt).toBe('ZTORIG0001');
    expect((await svc.reconciliation()).buckets.excluded).toBe(0);
  });

  it('takes an already matched payment out when a reversal arrives in a later file', async () => {
    const { svc } = await setup([statementRow({ receipt: 'ZTORIG0001', account: 'ZF1042' })]);
    svc.runMatching();
    expect(byReceipt(svc, 'ZTORIG0001').state).toBe('matched');
    await loadStatement(
      svc,
      [
        statementRow({
          receipt: 'ZTREV00001',
          details: 'Reversal of ZTORIG0001',
          paid: '',
          out: '2500.00',
          account: 'ZF1042',
          time: '2026-11-05 09:00:00',
        }),
      ],
      { periodId: svc.getState().currentPeriodId },
      'later.csv',
    );
    const orig = svc.getRow(idOf(svc, 'ZTORIG0001'));
    expect(orig.item).toMatchObject({ state: 'excluded', excludeReason: 'reversed' });
    expect(orig.match).toBeNull();
    expect(orig.history.map((h) => [h.action, h.who])).toEqual([
      ['auto_accept', 'auto'],
      ['reverse', 'system'],
    ]);
    expect(svc.customerStatement(svc.searchAccounts('ZF1042')[0]!.id).outstandingCents).toBe(
      500000,
    );
    expect((await svc.reconciliation()).totalCents).toBe(0);
  });

  it('parks a reversal that has no original and unknown statuses', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'R1', details: 'Reversal', paid: '', out: '99.00' }),
      statementRow({ receipt: 'S1', status: 'Pending' }),
    ]);
    svc.runMatching();
    const parked = all(svc, 'parked');
    expect(parked.map((p) => p.receipt).sort()).toEqual(['R1', 'S1']);
    expect((await svc.reconciliation()).buckets.parked).toBe(-9900 + 250000);
  });
});

describe('decisions', () => {
  const rows = [
    statementRow({ receipt: 'F1', account: 'ZF1044', paid: '2500.00' }),
    statementRow({ receipt: 'P1', account: 'junk', paid: '777.00' }),
    statementRow({ receipt: 'W1', account: 'junk', paid: '888.00' }),
    statementRow({ receipt: 'C1', account: 'junk', paid: '4000.00' }),
  ];

  it('accepts a suggestion with its reasons kept, and can undo it as a new decision', async () => {
    const { svc } = await setup(rows);
    svc.runMatching();
    svc.setOperator('Asha');
    const f = byReceipt(svc, 'F1');
    const top = svc.getRow(f.id).candidates[0]!;
    expect(top.evidence.map((e) => e.text).join(' ')).toContain('one edit');
    expect(top.confidence).toBe('strong');
    const accepted = svc.decide({
      kind: 'accept',
      rowId: f.id,
      accountId: top.accountId,
      why: 'Looks like a typo',
    });
    expect(accepted.item.state).toBe('matched');
    expect(accepted.match).toMatchObject({
      rule: 'amount_date',
      confidence: 'strong',
      decidedBy: 'Asha',
    });
    expect(accepted.match?.reason).toContain('one edit');
    expect(accepted.match?.reason).toContain('Accepted by Asha: Looks like a typo');
    const undone = svc.decide({ kind: 'unmatch', rowId: f.id, why: 'Wrong customer' });
    expect(undone.item.state).toBe('suggested');
    expect(undone.history.map((h) => h.action)).toEqual(['accept', 'unmatch']);
    expect(undone.match).toBeNull();
    // A person decided, so a new matching run must not quietly accept it again.
    svc.runMatching();
    expect(byReceipt(svc, 'F1').state).toBe('suggested');
  });

  it('refuses to accept an account that was never suggested, but lets a person choose any account', async () => {
    const { svc } = await setup(rows);
    svc.runMatching();
    const p = byReceipt(svc, 'P1');
    const other = svc.searchAccounts('ZF5555')[0]!;
    expect(() =>
      svc.decide({ kind: 'accept', rowId: p.id, accountId: other.id, why: 'x' }),
    ).toThrow(/not suggested/);
    const d = svc.decide({
      kind: 'choose_account',
      rowId: p.id,
      accountId: other.id,
      why: 'Customer phoned to say it was theirs',
    });
    expect(d.match).toMatchObject({ accountNo: 'ZF5555', rule: 'person' });
    expect(d.match?.reason).toContain('Chosen by Clerk');
  });

  it('splits one payment across two invoices and refuses a split that does not add up', async () => {
    const { svc } = await setup(rows);
    svc.runMatching();
    const c = byReceipt(svc, 'C1');
    const acct = svc.searchAccounts('ZF1042')[0]!;
    const open = svc.getRow(c.id);
    void open;
    const invs = svc.customerStatement(acct.id).invoices;
    expect(() =>
      svc.decide({
        kind: 'split',
        rowId: c.id,
        accountId: acct.id,
        splits: [{ invoiceId: invs[0]!.id, cents: 100000 }],
        why: 'x',
      }),
    ).toThrow(/not placed yet/);
    const d = svc.decide({
      kind: 'split',
      rowId: c.id,
      accountId: acct.id,
      splits: [
        { invoiceId: invs[0]!.id, cents: 250000 },
        { invoiceId: invs[1]!.id, cents: 150000 },
      ],
      why: 'Customer said: both invoices, part of the second',
    });
    expect(d.match?.splits.map((s) => s.cents)).toEqual([250000, 150000]);
    expect(svc.customerStatement(acct.id).outstandingCents).toBe(100000);
  });

  it('parks and marks as not ours, each needing a reason, and undoing returns the payment to the queue', async () => {
    const { svc } = await setup(rows);
    svc.runMatching();
    const w = byReceipt(svc, 'W1');
    expect(() => svc.decide({ kind: 'park', rowId: w.id, why: ' ' })).toThrow(/Say why/);
    expect(
      svc.decide({ kind: 'park', rowId: w.id, why: 'Waiting for the customer' }).item.state,
    ).toBe('parked');
    expect(svc.decide({ kind: 'unmatch', rowId: w.id, why: 'Customer replied' }).item.state).toBe(
      'unmatched',
    );
    expect(
      svc.decide({ kind: 'not_ours', rowId: w.id, why: 'Deposit for another business' }).item,
    ).toMatchObject({ state: 'excluded', excludeReason: 'not_ours' });
    expect(svc.decide({ kind: 'unmatch', rowId: w.id, why: 'Mistake' }).item.state).toBe(
      'unmatched',
    );
    expect(() => svc.decide({ kind: 'unmatch', rowId: w.id, why: 'again' })).toThrow(
      /nothing to undo/,
    );
  });

  it('never matches money out, and never decides a payment twice', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'E1', account: 'ZF1042' }),
      statementRow({ receipt: 'O1', paid: '', out: '50.00', details: 'Charge' }),
    ]);
    svc.runMatching();
    const acct = svc.searchAccounts('ZF1042')[0]!;
    const out = idOf(svc, 'O1');
    expect(() =>
      svc.decide({ kind: 'choose_account', rowId: out, accountId: acct.id, why: 'x' }),
    ).toThrow(AppError);
    expect(() =>
      svc.decide({ kind: 'choose_account', rowId: idOf(svc, 'E1'), accountId: acct.id, why: 'x' }),
    ).toThrow(/already matched/);
  });

  it('bulk accepts only where one account clearly leads', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'F1', account: 'ZF1044', paid: '10.00' }),
      statementRow({ receipt: 'F2', account: 'ZF1041', paid: '11.00' }),
      statementRow({ receipt: 'F3', account: 'ZF2002', paid: '12.00' }),
    ]);
    svc.runMatching();
    const r = svc.bulkAccept(
      { view: 'suggested', search: '', confidence: null },
      'Bulk accepted: weak fuzzy',
    );
    expect(r.accepted + r.skipped).toBe(3);
    expect(r.skipped).toBeGreaterThanOrEqual(1);
    expect(byReceipt(svc, 'F2').state).toBe('suggested');
  });

  it('searches the queue by receipt, reference and name, and escapes wildcard characters', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'F1', account: 'ZF1044', name: 'Test Payer', paid: '10.00' }),
      statementRow({ receipt: 'F2', account: '100%', paid: '11.00' }),
    ]);
    svc.runMatching();
    const find = (search: string) =>
      svc.listRows({ view: 'all', search, page: 0, pageSize: 10 }).items.map((i) => i.receipt);
    expect(find('f1')).toEqual(['F1']);
    expect(find('Payer')).toEqual(['F1']);
    expect(find('%')).toEqual(['F2']);
    expect(find('_')).toEqual([]);
    expect(find("'; DROP TABLE decisions; --")).toEqual([]);
    expect(svc.viewCounts().all).toBe(2);
  });

  it('keeps the decision log append-only and exports it', async () => {
    const { svc } = await setup(rows);
    svc.runMatching();
    svc.decide({ kind: 'park', rowId: idOf(svc, 'W1'), why: 'Waiting' });
    expect(() => svc.rawForTests().run("UPDATE decisions SET why = 'edited' WHERE id = 1")).toThrow(
      /append_only/,
    );
    expect(() => svc.rawForTests().run('DELETE FROM decisions')).toThrow(/append_only/);
    const log = svc.exportCsv('decisions', false);
    expect(log.text).toContain('Waiting');
  });
});

describe('exports and privacy', () => {
  it('masks phone numbers by default and shows them only when asked', async () => {
    const { svc } = await setup([
      statementRow({
        receipt: 'E1',
        account: 'ZF1042',
        phone: '254012345678',
        name: '=HYPERLINK("x")',
      }),
    ]);
    svc.runMatching();
    const masked = svc.exportCsv('matched', false).text;
    expect(masked).not.toContain('254012345678');
    expect(masked).toContain('2540•••••678');
    expect(svc.exportCsv('matched', true).text).toContain('254012345678');
    expect(masked).toContain(`"'=HYPERLINK(""x"")"`);
  });
  it('exports matched rows with the reason and where the money went', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'E1', account: 'ZF1042', paid: '2600.00' }),
    ]);
    svc.runMatching();
    const out = svc.exportCsv('matched', false);
    expect(out.rows).toBe(1);
    expect(out.text).toContain('INV-100: 2500.00; INV-101: 100.00');
    expect(out.filename).toBe('matched-november-2026.csv');
  });
  it('exports the exceptions and a month-end summary that adds up', async () => {
    const { svc } = await setup([
      statementRow({ receipt: 'E1', account: 'ZF1042' }),
      statementRow({ receipt: 'U1', account: 'nope', paid: '12.00' }),
    ]);
    svc.runMatching();
    const ex = svc.exportCsv('exceptions', false);
    expect(ex.rows).toBe(1);
    expect(ex.text).toContain('Held, not guessed');
    const sum = svc.exportCsv('summary', false).text;
    expect(sum).toContain('Unexplained (parked plus awaiting),1,12.00');
    expect(sum).toContain('Statement total,2,2512.00');
  });
});

void [csvText, file, STATEMENT_HEADERS, statementRequest];
