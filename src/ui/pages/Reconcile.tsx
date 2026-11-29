import { useId, useState } from 'react';
import { RULE_BY_ID } from '../../domain/rules';
import type { RuleId } from '../../domain/types';
import type { CustomerStatement, ExportKind, ReconciliationView } from '../../engine/api';
import { Callout, Dialog, Money, PageTitle, Pager } from '../components';
import { messageOf, useApp, useEngineQuery } from '../context';
import { count, download, formatDay, formatNairobi, plural } from '../format';
import { go } from '../router';
import { BUCKET_LABEL, EXCLUDE_LABEL } from '../strings';

const ruleName = (id: string) =>
  RULE_BY_ID[id as RuleId]?.name ?? (id === 'person' ? 'Chosen by a person' : id);

export function ReconcilePage() {
  const app = useApp();
  const enabled = app.ready && (app.app?.counts.rows ?? 0) > 0;
  const rec = useEngineQuery<ReconciliationView>(
    () => app.engine.call('reconciliation'),
    [],
    enabled,
  );
  const [closeOpen, setCloseOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);

  if (!enabled) {
    return (
      <>
        <PageTitle title="Reconcile" />
        <Callout title="Nothing to reconcile yet">
          <p>Load a statement first. This page shows how its total is made up.</p>
          <button type="button" className="btn primary" onClick={() => go('data')}>
            Go to Data
          </button>
        </Callout>
      </>
    );
  }
  const periods = app.app?.periods ?? [];
  const r = rec.data;

  return (
    <>
      <PageTitle title="Reconcile">
        <p>
          The statement total, split into what is matched, what is waiting and what was excluded. If
          the parts did not add up to the total, this page would refuse to show them.
        </p>
      </PageTitle>
      {periods.length > 1 && (
        <div className="field no-print">
          <label htmlFor="period-pick">Period</label>
          <select
            id="period-pick"
            value={app.app?.currentPeriodId ?? ''}
            onChange={(e) => {
              void app.run('Switching', async () => {
                await app.engine.call('selectPeriod', Number(e.target.value));
                await app.refresh();
              });
            }}
          >
            {periods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} ({p.status})
              </option>
            ))}
          </select>
        </div>
      )}
      {rec.error && (
        <Callout kind="bad" title="No reconciliation is shown">
          <p>{rec.error}</p>
          <p className="muted">
            Nothing was changed. Export the exceptions and the decision log if you need them, then
            reset the demo.
          </p>
        </Callout>
      )}
      {r && (
        <>
          <Proof r={r} />
          <ByRule r={r} />
          <AgeingTable r={r} />
          <Credits r={r} />
          {r.changes && <Changes r={r} />}
          <Sources r={r} />
          <Customers />
          <Exports period={r.period.label} />
          <ClosePanel
            r={r}
            onClose={() => setCloseOpen(true)}
            onReopen={() => setReopenOpen(true)}
          />
          <CloseDialog open={closeOpen} onClose={() => setCloseOpen(false)} r={r} />
          <ReopenDialog open={reopenOpen} onClose={() => setReopenOpen(false)} />
        </>
      )}
    </>
  );
}

function Proof({ r }: { r: ReconciliationView }) {
  const b = r.buckets;
  const pct = (n: number) =>
    r.totalCents === 0
      ? 0
      : Math.max(
          0,
          (Math.abs(n) /
            Math.max(
              1,
              Math.abs(b.matchedAuto) +
                Math.abs(b.matchedReviewed) +
                Math.abs(b.parked) +
                Math.abs(b.awaiting) +
                Math.abs(b.excluded),
            )) *
            100,
        );
  const rows: {
    key: keyof typeof BUCKET_LABEL;
    cents: number;
    n: number;
    flag?: boolean;
    to?: string;
  }[] = [
    { key: 'matchedAuto', cents: b.matchedAuto, n: r.counts.matchedAuto },
    { key: 'matchedReviewed', cents: b.matchedReviewed, n: r.counts.matchedReviewed },
    { key: 'parked', cents: b.parked, n: r.counts.parked, flag: b.parked !== 0 },
    { key: 'awaiting', cents: b.awaiting, n: r.counts.awaiting, flag: b.awaiting !== 0 },
    { key: 'excluded', cents: b.excluded, n: r.counts.excluded },
  ];
  return (
    <section aria-labelledby="h-proof" className="print-area">
      <h2 id="h-proof">How the statement total is made up</h2>
      <p className="print-only">
        {r.period.label} ({r.period.startDay} to {r.period.endDay}). Status: {r.period.status}.
      </p>
      <div className="table-wrap">
        <table className="ledger">
          <caption className="sr-only">The parts add up to the statement total</caption>
          <thead>
            <tr>
              <th scope="col" className="sr-only">
                Part
              </th>
              <th scope="col" className="r hide-sm">
                Rows
              </th>
              <th scope="col" className="r">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <FragmentRows key={x.key} x={x} r={r} />
            ))}
            <tr className="total">
              <th scope="row">
                Statement total
                <span className="cell-sub show-sm num">{count(r.rowCount)} rows</span>
              </th>
              <td className="rows hide-sm">{count(r.rowCount)}</td>
              <td>
                <Money cents={r.totalCents} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p role="status" className="small">
        <strong>Balanced.</strong> The five parts add up to the statement total,{' '}
        <Money cents={r.totalCents} />, to the shilling.
      </p>
      <div
        className="bar no-print"
        role="img"
        aria-label={`Proportions: matched on their own ${Math.round(pct(b.matchedAuto))} percent, matched after review ${Math.round(pct(b.matchedReviewed))} percent, parked ${Math.round(pct(b.parked))} percent, awaiting ${Math.round(pct(b.awaiting))} percent, excluded ${Math.round(pct(b.excluded))} percent`}
      >
        <span className="b-auto" style={{ flexGrow: pct(b.matchedAuto) }} />
        <span className="b-reviewed" style={{ flexGrow: pct(b.matchedReviewed) }} />
        <span className="b-parked" style={{ flexGrow: pct(b.parked) }} />
        <span className="b-awaiting" style={{ flexGrow: pct(b.awaiting) }} />
        <span className="b-excluded" style={{ flexGrow: pct(b.excluded) }} />
      </div>
      <ul className="legend no-print" aria-hidden="true">
        <li>Solid green: matched on their own</li>
        <li>Striped green: matched after review</li>
        <li>Dotted: parked</li>
        <li>Amber: awaiting</li>
        <li>Grey: excluded</li>
      </ul>
      <div className={`callout ${r.unexplainedCents === 0 ? 'ok' : 'warn'}`}>
        <strong>Unexplained: {formatKesText(r.unexplainedCents)}</strong>
        <p>
          That is parked plus awaiting a decision,{' '}
          {plural(r.counts.parked + r.counts.awaiting, 'row')}.{' '}
          {r.unexplainedCents === 0
            ? 'Every shilling in the statement is accounted for.'
            : 'It is money the app cannot yet tie to a customer or to a reason.'}{' '}
          {r.counts.awaiting + r.counts.parked > 0 && (
            <button type="button" className="btn quiet small no-print" onClick={() => go('review')}>
              Open the queue
            </button>
          )}
        </p>
      </div>
      <p className="muted small">
        Money received, with each receipt counted once: <Money cents={r.receivedCents} />. Repeated
        receipts in the file: <Money cents={r.duplicateCents} />, shown under Excluded.
        {r.controlDifferenceCents !== null &&
          (r.controlDifferenceCents === 0
            ? ' The rows match the total you entered.'
            : ` The rows differ from the total you entered by ${formatKesText(r.controlDifferenceCents)}; the reason is recorded.`)}
      </p>
    </section>
  );
}

function formatKesText(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const n = new Intl.NumberFormat('en-KE', {
    minimumFractionDigits: abs % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(abs / 100);
  return `${sign}KES\u00a0${n}`;
}

function FragmentRows({
  x,
  r,
}: {
  x: { key: keyof typeof BUCKET_LABEL; cents: number; n: number; flag?: boolean };
  r: ReconciliationView;
}) {
  return (
    <>
      <tr className={x.flag ? 'flag' : undefined}>
        <th scope="row">
          {BUCKET_LABEL[x.key]}
          <span className="cell-sub show-sm num">{count(x.n)} rows</span>
        </th>
        <td className="rows hide-sm">{count(x.n)}</td>
        <td>
          <Money cents={x.cents} />
        </td>
      </tr>
      {x.key === 'excluded' &&
        Object.entries(r.buckets.excludedByReason).map(([why, cents]) => (
          <tr className="sub" key={why}>
            <th scope="row">{EXCLUDE_LABEL[why] ?? why}</th>
            <td className="rows hide-sm" />
            <td>
              <Money cents={cents} />
            </td>
          </tr>
        ))}
    </>
  );
}

function ByRule({ r }: { r: ReconciliationView }) {
  if (r.byRule.length === 0) return null;
  return (
    <section aria-labelledby="h-rule" className="print-hide">
      <h2 id="h-rule">Matched money, by how it was matched</h2>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Matched payments by rule</caption>
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col" className="r">
                Payments
              </th>
              <th scope="col" className="r">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {r.byRule.map((x) => (
              <tr key={x.rule}>
                <th scope="row">{ruleName(x.rule)}</th>
                <td className="r num">{count(x.rows)}</td>
                <td className="r">
                  <Money cents={x.cents} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AgeingTable({ r }: { r: ReconciliationView }) {
  return (
    <section aria-labelledby="h-age">
      <h2 id="h-age">What customers still owe, by age</h2>
      <p className="muted">
        Open invoice balances after these payments, as at {formatDay(r.ageingAsOf)}, the end of the
        period.
      </p>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Open invoice balances by days overdue</caption>
          <thead>
            <tr>
              <th scope="col">Overdue by</th>
              <th scope="col" className="r">
                Invoices
              </th>
              <th scope="col" className="r">
                Owed
              </th>
            </tr>
          </thead>
          <tbody>
            {r.ageing.map((a) => (
              <tr key={a.band}>
                <th scope="row">{a.band}</th>
                <td className="r num">{count(a.count)}</td>
                <td className="r">
                  <Money cents={a.cents} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Credits({ r }: { r: ReconciliationView }) {
  if (r.credits.length === 0) return null;
  return (
    <section aria-labelledby="h-credit" className="print-hide">
      <h2 id="h-credit">Overpayments held as credit</h2>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Credits by account</caption>
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col">Customer</th>
              <th scope="col" className="r">
                Credit
              </th>
            </tr>
          </thead>
          <tbody>
            {r.credits.slice(0, 25).map((c) => (
              <tr key={c.accountNo}>
                <th scope="row" className="mono">
                  {c.accountNo}
                </th>
                <td>{c.customer}</td>
                <td className="r">
                  <Money cents={c.cents} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.credits.length > 25 && (
        <p className="muted small">The 25 largest of {count(r.credits.length)} are shown.</p>
      )}
    </section>
  );
}

function Changes({ r }: { r: ReconciliationView }) {
  const c = r.changes;
  if (!c) return null;
  return (
    <section aria-labelledby="h-changes" className="print-hide">
      <h2 id="h-changes">What changed since {c.previousLabel}</h2>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Bucket totals compared with the previous period</caption>
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col" className="r">
                {c.previousLabel}
              </th>
              <th scope="col" className="r">
                This period
              </th>
            </tr>
          </thead>
          <tbody>
            {c.items.map((i) => (
              <tr key={i.label}>
                <th scope="row">{i.label}</th>
                <td className="r">
                  <Money cents={i.previousCents} />
                </td>
                <td className="r">
                  <Money cents={i.currentCents} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        {count(c.rowsPrevious)} rows then, {count(c.rowsCurrent)} now.
      </p>
    </section>
  );
}

function Sources({ r }: { r: ReconciliationView }) {
  return (
    <section aria-labelledby="h-src">
      <h2 id="h-src">Files in this period</h2>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Statement files loaded into this period</caption>
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col" className="hide-sm">
                Loaded
              </th>
              <th scope="col" className="r">
                Rows
              </th>
              <th scope="col">Fingerprint</th>
            </tr>
          </thead>
          <tbody>
            {r.imports.map((i) => (
              <tr key={i.checksum}>
                <th scope="row">{i.filename}</th>
                <td className="hide-sm">{formatNairobi(i.createdAt)}</td>
                <td className="r num">{count(i.rowCount)}</td>
                <td className="mono" title={i.checksum}>
                  {i.checksum.slice(0, 12)}…
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Customers() {
  const app = useApp();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pick, setPick] = useState<number | null>(null);
  const list = useEngineQuery(
    () => app.engine.call('customerLines', search, page),
    [search, page],
    app.ready,
  );
  const statement = useEngineQuery<CustomerStatement>(
    () => app.engine.call('customerStatement', pick as number),
    [pick],
    pick !== null,
  );
  return (
    <section aria-labelledby="h-cust" className="no-print">
      <h2 id="h-cust">Customer statements</h2>
      <div className="field">
        <label htmlFor="cust-q">Find a customer by account number or name</label>
        <input
          id="cust-q"
          type="search"
          inputMode="search"
          autoComplete="off"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
        />
      </div>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Customers</caption>
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col" className="hide-sm">
                Customer
              </th>
              <th scope="col" className="r">
                Still owes
              </th>
              <th scope="col" className="r hide-sm">
                Credit
              </th>
            </tr>
          </thead>
          <tbody>
            {(list.data?.items ?? []).map((c) => (
              <tr key={c.id} className={pick === c.id ? 'is-current' : undefined}>
                <th scope="row">
                  <button
                    type="button"
                    className="btn quiet small mono"
                    aria-pressed={pick === c.id}
                    onClick={() => setPick(c.id)}
                  >
                    {c.accountNo}
                  </button>
                  <span className="cell-sub show-sm">{c.customer}</span>
                </th>
                <td className="hide-sm">{c.customer}</td>
                <td className="r">
                  <Money cents={c.outstandingCents} />
                </td>
                <td className="r hide-sm">
                  {c.creditCents > 0 ? (
                    <Money cents={c.creditCents} />
                  ) : (
                    <span className="muted">none</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.data && list.data.total === 0 && (
        <p className="muted">No customer matches “{search}”.</p>
      )}
      <Pager
        page={page}
        pageSize={25}
        total={list.data?.total ?? 0}
        onPage={setPage}
        label="Pages of customers"
      />
      {statement.data && pick !== null && (
        <div className="panel" aria-live="polite">
          <h3>
            {statement.data.customer}, <span className="mono">{statement.data.accountNo}</span>
          </h3>
          <p>
            Owes <Money cents={statement.data.outstandingCents} />
            {statement.data.creditCents > 0 && (
              <>
                {' '}
                · credit <Money cents={statement.data.creditCents} />
              </>
            )}
          </p>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Invoices and what paid them</caption>
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col" className="r">
                    Amount
                  </th>
                  <th scope="col" className="r">
                    Paid
                  </th>
                  <th scope="col" className="r">
                    Owed
                  </th>
                </tr>
              </thead>
              <tbody>
                {statement.data.invoices.map((i) => (
                  <tr key={i.id}>
                    <th scope="row">
                      <span className="mono">{i.number}</span>
                      <span className="cell-sub">Due {formatDay(i.dueDay)}</span>
                      {i.splits.map((sp, k) => (
                        <span className="cell-sub num" key={k}>
                          {sp.receipt} paid {formatKesText(sp.cents)}
                        </span>
                      ))}
                    </th>
                    <td className="r">
                      <Money cents={i.amountCents} />
                    </td>
                    <td className="r">
                      <Money cents={i.paidCents} />
                    </td>
                    <td className="r">
                      <Money cents={i.outstandingCents} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function Exports({ period }: { period: string }) {
  const app = useApp();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  async function get(kind: ExportKind, label: string) {
    setError(null);
    try {
      const f = await app.engine.call('exportCsv', kind, app.fullPhone);
      download(f.filename, f.text);
      const msg = `${label} downloaded: ${plural(f.rows, 'row')}${app.fullPhone ? ', with full phone numbers' : ', phone numbers masked'}.`;
      setNote(msg);
      app.announce(msg);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <section aria-labelledby="h-exp" className="no-print">
      <h2 id="h-exp">Exports for {period}</h2>
      <p className="muted">
        Files are made in this browser and saved by your browser. Phone numbers are masked unless
        you turn that off here.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={app.fullPhone}
          onChange={(e) => app.setFullPhone(e.target.checked)}
          aria-describedby={`${id}-ph`}
        />
        <span>
          Show and export full phone numbers
          <span className="hint" id={`${id}-ph`}>
            Off by default and not remembered. Turn it on only if you need the numbers and may hold
            them.
          </span>
        </span>
      </label>
      {error && <p className="error-text">{error}</p>}
      <div className="btn-row">
        <button
          type="button"
          className="btn"
          onClick={() => void get('matched', 'Matched payments')}
        >
          Matched payments (CSV)
        </button>
        <button type="button" className="btn" onClick={() => void get('exceptions', 'Exceptions')}>
          Exceptions (CSV)
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void get('summary', 'Month-end summary')}
        >
          Month-end summary (CSV)
        </button>
        <button type="button" className="btn" onClick={() => void get('decisions', 'Decision log')}>
          Decision log (CSV)
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void get('rejected', 'Rows set aside')}
        >
          Rows set aside (CSV)
        </button>
        <button type="button" className="btn" onClick={() => window.print()}>
          Print the month-end summary
        </button>
      </div>
      {note && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </section>
  );
}

function ClosePanel({
  r,
  onClose,
  onReopen,
}: {
  r: ReconciliationView;
  onClose: () => void;
  onReopen: () => void;
}) {
  const closed = r.period.status === 'closed';
  return (
    <section aria-labelledby="h-close" className="no-print">
      <h2 id="h-close">Close the period</h2>
      {closed ? (
        <>
          <Callout kind="ok" title={`${r.period.label} is closed`}>
            <p>
              Closed by {r.period.closedBy} on{' '}
              {r.period.closedAt ? formatNairobi(r.period.closedAt) : ''}. Matches and decisions are
              frozen. Fingerprint of the files and totals:{' '}
              <span className="mono">{r.period.closeChecksum?.slice(0, 16)}…</span>. Loading the
              same statement again is refused.
            </p>
          </Callout>
          <button type="button" className="btn" onClick={onReopen}>
            Reopen with a reason
          </button>
        </>
      ) : (
        <>
          <p className="prose">
            Closing freezes the matches and the decisions, and records a fingerprint of the files
            and the totals. It does not hide anything: the unexplained amount (
            {formatKesText(r.unexplainedCents)}) is recorded as it is. A closed period can be
            reopened, and the reopening is logged with your reason.
          </p>
          <button type="button" className="btn primary" onClick={onClose}>
            Close {r.period.label}
          </button>
        </>
      )}
    </section>
  );
}

function CloseDialog({
  open,
  onClose,
  r,
}: {
  open: boolean;
  onClose: () => void;
  r: ReconciliationView;
}) {
  const app = useApp();
  const [note, setNote] = useState('');
  const [controlNote, setControlNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const needsControl = r.controlDifferenceCents !== null && r.controlDifferenceCents !== 0;
  async function confirm() {
    setError(null);
    try {
      await app.run('Closing', async () => {
        await app.engine.call('closePeriod', { note, controlNote });
        await app.refresh();
        app.announce(`${r.period.label} is closed.`);
        onClose();
      });
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <Dialog
      open={open}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title={`Close ${r.period.label}?`}
    >
      <p>
        After this, no payment in the period can be matched, parked, split or undone, and no file
        can be loaded into it, unless the period is reopened. Unexplained at close:{' '}
        <strong>{formatKesText(r.unexplainedCents)}</strong>.
      </p>
      <div className="field">
        <label htmlFor="close-note">Note for the record (optional)</label>
        <input id="close-note" type="text" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {needsControl && (
        <div className="field">
          <label htmlFor="close-control">
            The rows differ from the statement total you entered by{' '}
            {formatKesText(r.controlDifferenceCents ?? 0)}. Why is that acceptable?
          </label>
          <input
            id="close-control"
            type="text"
            value={controlNote}
            onChange={(e) => setControlNote(e.target.value)}
            aria-invalid={controlNote.trim().length < 5 || undefined}
          />
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
      <div className="btn-row">
        <button
          type="button"
          className="btn primary"
          disabled={app.busy !== null || (needsControl && controlNote.trim().length < 5)}
          onClick={() => void confirm()}
        >
          Close the period
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}

function ReopenDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    setError(null);
    try {
      await app.run('Reopening', async () => {
        await app.engine.call('reopenPeriod', reason);
        await app.refresh();
        app.announce('The period is open again.');
        setReason('');
        onClose();
      });
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Reopen this period?">
      <p>
        Reopening lets decisions change again. The reopening, your name and the reason are written
        to the audit log, together with the fingerprint the period had when it was closed.
      </p>
      <div className="field">
        <label htmlFor="reopen-why">Reason (at least five characters)</label>
        <input
          id="reopen-why"
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-invalid={error ? true : undefined}
        />
        {error && <span className="error-text">{error}</span>}
      </div>
      <div className="btn-row">
        <button
          type="button"
          className="btn primary"
          disabled={app.busy !== null}
          onClick={() => void confirm()}
        >
          Reopen
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
