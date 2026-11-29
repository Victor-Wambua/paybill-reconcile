import { describe, expect, it } from 'vitest';
import { loadOwed, loadStatement, makeService, statementRow } from './harness';

async function setup() {
  const t = await makeService();
  await loadOwed(t.svc);
  await loadStatement(t.svc, [
    statementRow({ receipt: 'E1', account: 'ZF1042' }),
    statementRow({ receipt: 'F1', account: 'ZF1044', paid: '10.00' }),
    statementRow({ receipt: 'X1', paid: '', out: '5.00' }),
  ]);
  t.svc.runMatching();
  return { ...t, db: t.svc.rawForTests() };
}
const id = (db: ReturnType<typeof Object>, receipt: string) =>
  (db as { get: (s: string, p: string[]) => { id: number } }).get(
    'SELECT id FROM statement_rows WHERE receipt = ?',
    [receipt],
  ).id;

describe('the database refuses what the rules forbid', () => {
  it('one match per payment', async () => {
    const { db } = await setup();
    const row = id(db, 'E1');
    expect(() =>
      db.run(
        "INSERT INTO matches (row_id, account_id, rule, confidence, reason, decided_by, decision_id, created_at) VALUES (?, 1, 'exact', 'exact', 'x', 'auto', 1, 0)",
        [row],
      ),
    ).toThrow();
  });
  it('a payment that is already matched, or is not money in, cannot get a match', async () => {
    const { db } = await setup();
    const out = id(db, 'X1');
    expect(() =>
      db.run(
        "INSERT INTO matches (row_id, account_id, rule, confidence, reason, decided_by, decision_id, created_at) VALUES (?, 1, 'person', 'weak', 'x', 'Asha', 1, 0)",
        [out],
      ),
    ).toThrow(/row_not_open/);
  });
  it('splits must be positive and cannot repeat an invoice on one match', async () => {
    const { db } = await setup();
    const m = db.get<{ id: number }>('SELECT id FROM matches LIMIT 1')!.id;
    expect(() =>
      db.run("INSERT INTO splits (match_id, invoice_id, cents, reason) VALUES (?, NULL, 0, 'x')", [
        m,
      ]),
    ).toThrow();
    db.run("INSERT INTO splits (match_id, invoice_id, cents, reason) VALUES (?, NULL, 5, 'x')", [
      m,
    ]);
    expect(() =>
      db.run("INSERT INTO splits (match_id, invoice_id, cents, reason) VALUES (?, NULL, 6, 'x')", [
        m,
      ]),
    ).toThrow();
  });
  it('the decision log and the audit log cannot be edited or emptied', async () => {
    const { db } = await setup();
    for (const sql of [
      'UPDATE decisions SET why = 1',
      'DELETE FROM decisions',
      'UPDATE audit_log SET who = 1',
      'DELETE FROM audit_log',
    ]) {
      expect(() => db.run(sql), sql).toThrow(/append_only/);
    }
  });
  it('a decision needs a reason', async () => {
    const { db } = await setup();
    expect(() =>
      db.run(
        "INSERT INTO decisions (row_id, action, who, why, at) VALUES (1, 'park', 'Asha', '', 0)",
      ),
    ).toThrow();
  });
  it('a closed period cannot change, at any level', async () => {
    const { db, svc } = await setup();
    await svc.closePeriod({ note: '', controlNote: '' });
    const attempts = [
      "UPDATE statement_rows SET note = 'x'",
      'DELETE FROM statement_rows',
      "INSERT INTO statement_rows (import_id, period_id, line_no, receipt, receipt_key, completed_at, details, status_raw, amount_cents, account_raw, payer_name, payer_phone, state, created_at) VALUES (1, 1, 99, 'Z', 'Z', 0, '', '', 5, '', '', '', 'new', 0)",
      'DELETE FROM matches',
      "UPDATE matches SET reason = 'x'",
      'DELETE FROM splits',
      "INSERT INTO decisions (row_id, action, who, why, at) VALUES (1, 'park', 'Asha', 'late', 0)",
    ];
    for (const sql of attempts) expect(() => db.run(sql), sql).toThrow(/period_closed/);
    svc.reopenPeriod('Checking that it opens again');
    expect(() => db.run("UPDATE statement_rows SET note = 'x' WHERE id = 1")).not.toThrow();
  });
  it('a row is excluded exactly when it has an exclusion reason', async () => {
    const { db } = await setup();
    expect(() =>
      db.run("UPDATE statement_rows SET state = 'excluded' WHERE receipt = 'F1'"),
    ).toThrow();
    expect(() =>
      db.run("UPDATE statement_rows SET exclude_reason = 'failed' WHERE receipt = 'F1'"),
    ).toThrow();
  });
  it('an invoice must be for a positive amount and its number is unique ignoring case', async () => {
    const { db } = await setup();
    expect(() =>
      db.run(
        "INSERT INTO invoices (account_id, number, amount_cents, due_day) VALUES (1, 'new', 0, '2026-01-01')",
      ),
    ).toThrow();
    expect(() =>
      db.run(
        "INSERT INTO invoices (account_id, number, amount_cents, due_day) VALUES (1, 'inv-100', 5, '2026-01-01')",
      ),
    ).toThrow();
  });
  it('the same file cannot be imported twice into one period at the database level', async () => {
    const { db } = await setup();
    const row = db.get<{ checksum: string }>(
      "SELECT checksum FROM imports WHERE kind = 'statement'",
    )!;
    expect(() =>
      db.run(
        "INSERT INTO imports (kind, period_id, filename, checksum, bytes, row_count, total_cents, created_at) VALUES ('statement', 1, 'again', ?, 1, 1, 1, 0)",
        [row.checksum],
      ),
    ).toThrow();
  });
  it('credits are the splits that have no invoice', async () => {
    const { db } = await setup();
    const m = db.get<{ id: number }>('SELECT id FROM matches LIMIT 1')!.id;
    db.run("INSERT INTO splits (match_id, invoice_id, cents, reason) VALUES (?, NULL, 5, 'x')", [
      m,
    ]);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM credits')!.n).toBe(1);
  });
});
