import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { generate } from '../scripts/sample-gen.mjs';
import { AppError } from '../src/engine/errors';
import type { DecideCommand } from '../src/engine/api';
import type { ReconService } from '../src/engine/service';
import {
  csvText,
  file,
  makeService,
  owedMapping,
  statementMapping,
  statementRequest,
  statementRow,
  STATEMENT_HEADERS,
  OWED_HEADERS,
} from './harness';

type Svc = ReconService;

function checkInvariants(svc: Svc, totalsOfFiles: number, settingsAllowPhone: boolean) {
  const db = svc.rawForTests();
  // 1. The stored rows add up to what the files said, and the buckets add up to the rows.
  const stored = db.get<{ n: number }>(
    'SELECT COALESCE(SUM(amount_cents), 0) AS n FROM statement_rows',
  )!.n;
  expect(stored).toBe(totalsOfFiles);
  // 2. No payment is matched twice, by row or by receipt.
  expect(db.all('SELECT row_id FROM matches GROUP BY row_id HAVING COUNT(*) > 1')).toEqual([]);
  expect(
    db.all(
      'SELECT r.receipt_key FROM matches m JOIN statement_rows r ON r.id = m.row_id GROUP BY r.receipt_key HAVING COUNT(*) > 1',
    ),
  ).toEqual([]);
  // 3. Splits add up to the payment, no invoice is paid beyond its amount, no credit is negative.
  expect(svc.verifyIntegrity()).toEqual([]);
  expect(
    db.all(
      'SELECT id FROM invoices i WHERE amount_cents < COALESCE((SELECT SUM(cents) FROM splits WHERE invoice_id = i.id), 0)',
    ),
  ).toEqual([]);
  // 4. Only the rules that are allowed to accept on their own ever did, and a duplicate is never matched.
  const allowed = settingsAllowPhone
    ? ['exact', 'normalised', 'amount_date', 'phone']
    : ['exact', 'normalised'];
  const autos = db
    .all<{ rule: string }>("SELECT DISTINCT rule FROM matches WHERE decided_by = 'auto'")
    .map((r) => r.rule);
  for (const rule of autos) expect(allowed).toContain(rule);
  expect(
    db.all(
      'SELECT m.id FROM matches m JOIN statement_rows r ON r.id = m.row_id WHERE r.exclude_reason IS NOT NULL',
    ),
  ).toEqual([]);
  // 5. Every decision names who and why.
  expect(db.all("SELECT id FROM decisions WHERE who = '' OR why = ''")).toEqual([]);
}

async function reconcileTotals(svc: Svc, expectedTotal: number) {
  const r = await svc.reconciliation();
  const b = r.buckets;
  expect(r.totalCents).toBe(expectedTotal);
  expect(b.matchedAuto + b.matchedReviewed + b.parked + b.awaiting + b.excluded).toBe(
    expectedTotal,
  );
  expect(
    r.counts.matchedAuto +
      r.counts.matchedReviewed +
      r.counts.parked +
      r.counts.awaiting +
      r.counts.excluded,
  ).toBe(r.rowCount);
  return r;
}

function randomDecisions(svc: Svc, picks: number[]) {
  const queue = svc.listRows({ view: 'all', search: '', page: 0, pageSize: 200 });
  const accounts = svc.searchAccounts('BB');
  picks.forEach((pick, n) => {
    const item = queue.items[pick % Math.max(1, queue.items.length)];
    if (!item) return;
    const detail = svc.getRow(item.id);
    const action = (pick + n) % 6;
    const account = accounts[pick % Math.max(1, accounts.length)];
    let cmd: DecideCommand | null = null;
    if (action === 0 && detail.candidates[0])
      cmd = {
        kind: 'accept',
        rowId: item.id,
        accountId: detail.candidates[0].accountId,
        why: 'property test',
      };
    else if (action === 1 && account)
      cmd = { kind: 'choose_account', rowId: item.id, accountId: account.id, why: 'property test' };
    else if (action === 2) cmd = { kind: 'park', rowId: item.id, why: 'property test' };
    else if (action === 3) cmd = { kind: 'not_ours', rowId: item.id, why: 'property test' };
    else if (action === 4) cmd = { kind: 'unmatch', rowId: item.id, why: 'property test' };
    else if (action === 5 && account) {
      const stmt = svc.customerStatement(account.id);
      const open = stmt.invoices.filter((i) => i.outstandingCents > 0);
      const first = open[0];
      if (first && item.amountCents > first.outstandingCents) {
        cmd = {
          kind: 'split',
          rowId: item.id,
          accountId: account.id,
          splits: [
            { invoiceId: first.id, cents: first.outstandingCents },
            { invoiceId: null, cents: item.amountCents - first.outstandingCents },
          ],
          why: 'property test',
        };
      }
    }
    if (!cmd) return;
    try {
      svc.decide(cmd);
    } catch (e) {
      if (!(e instanceof AppError)) throw e; // refusals are fine; crashes are not
    }
  });
}

describe('the reconciliation adds up exactly on randomised statements', () => {
  it('holds after import, matching, random decisions and a second matching run (generated statements)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 30, max: 140 }),
        fc.integer({ min: 15, max: 60 }),
        fc.array(fc.nat({ max: 10_000 }), { maxLength: 40 }),
        fc.boolean(),
        async (seed, rows, accounts, picks, switchOn) => {
          const gen = generate({ rows, accounts, seed });
          const { svc } = await makeService();
          await svc.importOwed({
            file: file('accounts.csv', gen.accountsCsv),
            mapping: owedMapping(),
            acceptRejected: true,
          });
          if (switchOn)
            svc.saveSettings({ autoAmountDate: true, autoPhone: true, implicitPrefix: 'BB' });
          const imp = await svc.importStatement(
            statementRequest(gen.statementCsv, { acceptRejected: true }),
          );
          expect(imp.rows).toBe(gen.rows);
          svc.runMatching();
          await reconcileTotals(svc, imp.totalCents);
          checkInvariants(svc, imp.totalCents, switchOn);
          randomDecisions(svc, picks);
          const before = await reconcileTotals(svc, imp.totalCents);
          checkInvariants(svc, imp.totalCents, switchOn);
          // Matching again must not change anything that was decided.
          const states = svc
            .rawForTests()
            .all(
              "SELECT id, state FROM statement_rows WHERE state IN ('matched','parked','excluded') ORDER BY id",
            );
          svc.runMatching();
          expect(
            svc
              .rawForTests()
              .all(
                "SELECT id, state FROM statement_rows WHERE state IN ('matched','parked','excluded') AND id IN (" +
                  states.map((s) => (s as { id: number }).id).join(',') +
                  ') ORDER BY id',
              ),
          ).toEqual(states);
          const after = await reconcileTotals(svc, imp.totalCents);
          expect(after.totalCents).toBe(before.totalCents);
          checkInvariants(svc, imp.totalCents, switchOn);
          svc.close();
        },
      ),
      { numRuns: 25 },
    );
  });

  it('holds for hostile rows: random amounts, statuses, references and repeated receipts', async () => {
    const rowArb = fc.record({
      receipt: fc.constantFrom(
        'R1',
        'R2',
        'R3',
        'R4',
        'R5',
        'R6',
        'r1',
        'ZTAAAAAA01',
        'ZTAAAAAA02',
      ),
      day: fc.integer({ min: 1, max: 28 }),
      status: fc.constantFrom(
        'Completed',
        'Failed',
        'Reversed',
        'Pending',
        'Completed',
        'Completed',
      ),
      paid: fc.constantFrom('2500.00', '1800.00', '999.00', '0.00', '12.50', '100000', '', '5'),
      out: fc.constantFrom('', '', '', '2500.00', '35.00'),
      details: fc.constantFrom(
        'Pay Bill',
        'Reversal of transaction ZTAAAAAA01',
        'Reversal',
        'Charge',
      ),
      account: fc.constantFrom(
        'ZF1042',
        'zf 1042',
        'ZF1044',
        '',
        'junk',
        'ZF-1042',
        "x'; DROP TABLE matches;--",
        'ACC ZF1043',
        'ZF2001',
        '9'.repeat(200),
      ),
      phone: fc.constantFrom('', '2540123456789', '2540123***789', '0712345678'),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.array(rowArb, { minLength: 1, maxLength: 40 }),
        fc.array(fc.nat({ max: 1000 }), { maxLength: 15 }),
        async (rows, picks) => {
          const { svc } = await makeService();
          const owed = csvText([
            OWED_HEADERS,
            ['ZF1042', 'Grace Wanjiru', 'INV-100', '2500.00', '2026-10-05'],
            ['ZF1042', 'Grace Wanjiru', 'INV-101', '2500.00', '2026-11-05'],
            ['ZF1043', 'Peter Otieno', 'INV-102', '1800.00', '2026-11-05'],
            ['ZF2001', 'Amina Hassan', 'INV-103', '999.00', '2026-11-05'],
          ]);
          await svc.importOwed({
            file: file('a.csv', owed),
            mapping: owedMapping(),
            acceptRejected: true,
          });
          const text = csvText([
            STATEMENT_HEADERS,
            ...rows.map((r) =>
              statementRow({
                receipt: r.receipt,
                time: `2026-11-${String(r.day).padStart(2, '0')} 10:00:00`,
                status: r.status,
                paid: r.paid,
                out: r.out,
                details: r.details,
                account: r.account,
                phone: r.phone,
              }),
            ),
          ]);
          const preview = svc.previewStatement(file('s.csv', text), statementMapping(), null, null);
          if (preview.rows === 0) return svc.close();
          const imp = await svc.importStatement(statementRequest(text, { acceptRejected: true }));
          svc.runMatching();
          await reconcileTotals(svc, imp.totalCents);
          checkInvariants(svc, imp.totalCents, false);
          randomDecisions(svc, picks);
          await reconcileTotals(svc, imp.totalCents);
          checkInvariants(svc, imp.totalCents, false);
          svc.close();
        },
      ),
      { numRuns: 60 },
    );
  });

  it('counts a receipt once however often a statement repeats it (distinct money received)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 9999 }),
        fc.integer({ min: 1, max: 6 }),
        async (seed, copies) => {
          const gen = generate({ rows: 40, accounts: 20, seed });
          const lines = gen.statementCsv.trim().split('\r\n');
          const body = lines.slice(1);
          const repeated =
            [lines[0], ...body, ...Array.from({ length: copies }, () => body[0])].join('\r\n') +
            '\r\n';
          const { svc } = await makeService();
          await svc.importOwed({
            file: file('a.csv', gen.accountsCsv),
            mapping: owedMapping(),
            acceptRejected: true,
          });
          const imp = await svc.importStatement(
            statementRequest(repeated, { acceptRejected: true }),
          );
          svc.runMatching();
          const r = await reconcileTotals(svc, imp.totalCents);
          const distinct = new Set(body.map((l) => l.split(',')[0])).size;
          expect(
            svc
              .rawForTests()
              .get<{ n: number }>('SELECT COUNT(DISTINCT receipt_key) AS n FROM statement_rows')!.n,
          ).toBe(distinct);
          expect(r.counts.excluded).toBeGreaterThanOrEqual(copies);
          svc.close();
        },
      ),
      { numRuns: 15 },
    );
  });
});

void [statementMapping];
