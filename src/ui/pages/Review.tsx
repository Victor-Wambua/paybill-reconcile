import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { RULE_BY_ID } from '../../domain/rules';
import type { Confidence, RuleId } from '../../domain/types';
import type {
  AccountOption,
  CandidateInfo,
  DecideCommand,
  RowDetail,
  RowItem,
  RowPage,
  View,
  ViewCounts,
} from '../../engine/api';
import { Callout, ConfBadge, Dialog, Money, PageTitle, Pager, StateLabel } from '../components';
import { messageOf, useApp, useEngineQuery } from '../context';
import { amountInputToCents, centsToInput, count, formatNairobi, plural } from '../format';
import { go, href, useRoute } from '../router';
import { s, VIEW_LABEL } from '../strings';

const PAGE_SIZE = 50;
const VIEWS: View[] = ['review', 'parked', 'matched', 'excluded', 'all'];

/** The list's filters survive moving between the queue and a payment. */
const saved = { view: 'review' as View, search: '', confidence: '' as Confidence | '', page: 0 };

const ruleName = (id: string) =>
  RULE_BY_ID[id as RuleId]?.name ?? (id === 'person' ? 'Chosen by a person' : id);

export function ReviewPage() {
  const app = useApp();
  const route = useRoute();
  const [view, setView] = useState<View>(saved.view);
  const [search, setSearch] = useState(saved.search);
  const [confidence, setConfidence] = useState<Confidence | ''>(saved.confidence);
  const [page, setPage] = useState(saved.page);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const detailId = route.id === null ? null : Number(route.id);
  Object.assign(saved, { view, search, confidence, page });

  const enabled = app.ready && (app.app?.counts.rows ?? 0) > 0;
  // The suggestion filter only exists in the "needs a person" list, so it must not hide rows anywhere else.
  const activeConfidence = view === 'review' && confidence !== '' ? confidence : null;
  const q = { view, search, page, pageSize: PAGE_SIZE, confidence: activeConfidence };
  const list = useEngineQuery<RowPage>(
    () => app.engine.call('listRows', q),
    [view, search, page, activeConfidence],
    enabled,
  );
  const counts = useEngineQuery<ViewCounts>(() => app.engine.call('viewCounts'), [], enabled);
  const bulk = useEngineQuery<RowPage>(
    () =>
      app.engine.call('listRows', {
        view: 'suggested',
        search,
        page: 0,
        pageSize: 1,
        confidence: activeConfidence,
      }),
    [search, activeConfidence],
    enabled && view === 'review',
  );
  const ids = useMemo(() => list.data?.ids ?? [], [list.data]);

  const open = useCallback((id: number | null) => go('review', id), []);
  const move = useCallback(
    (delta: number) => {
      if (ids.length === 0) return;
      const at = detailId === null ? -1 : ids.indexOf(detailId);
      const next = ids[Math.min(Math.max(at + delta, 0), ids.length - 1)];
      if (next !== undefined) open(next);
    },
    [ids, detailId, open],
  );

  // Shortcuts are for people who work a long queue. They never fire while typing or while a dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'j') move(1);
      else if (e.key === 'k') move(-1);
      else if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === '?') setHelp(true);
      else if (detailId !== null && ['a', 'c', 's', 'p', 'n', 'u'].includes(e.key)) {
        window.dispatchEvent(new CustomEvent('review-key', { detail: e.key }));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [move, detailId]);

  if (!enabled) {
    return (
      <>
        <PageTitle title="Review" />
        <Callout title="Nothing to review yet">
          <p>
            Load a statement and the list of accounts, then run matching. The payments that need a
            person appear here.
          </p>
          <button type="button" className="btn primary" onClick={() => go('data')}>
            Go to Data
          </button>
        </Callout>
      </>
    );
  }
  if (app.app && !app.app.matched) {
    return (
      <>
        <PageTitle title="Review" />
        <Callout title="Matching has not been run yet">
          <p>Run matching first. It sorts the payments into matched, suggested and unmatched.</p>
          <button type="button" className="btn primary" onClick={() => go('data')}>
            Go to Data
          </button>
        </Callout>
      </>
    );
  }

  const total = list.data?.total ?? 0;
  const from = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * PAGE_SIZE);

  return (
    <>
      <PageTitle title="Review">
        {detailId === null && (
          <p className="hide-sm">
            Work the payments that need a person. Every decision is logged with your name and a
            reason, and an undo is a new decision.{' '}
            <button type="button" className="btn quiet small" onClick={() => setHelp(true)}>
              Keyboard shortcuts
            </button>
          </p>
        )}
      </PageTitle>
      <div className={`review${detailId !== null ? ' has-detail' : ''}`}>
        <section className="queue" aria-labelledby="h-queue">
          <h2 id="h-queue" className="sr-only">
            The queue
          </h2>
          <div className="segmented" role="group" aria-label="Show">
            {VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => {
                  setView(v);
                  setPage(0);
                }}
              >
                {VIEW_LABEL[v]}
                <span className="n">{counts.data ? count(counts.data[v]) : ''}</span>
              </button>
            ))}
          </div>
          <div className="toolbar">
            <div className="field">
              <label htmlFor="q-search">Search receipt, reference, name or details</label>
              <input
                id="q-search"
                ref={searchRef}
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
              />
            </div>
            {view === 'review' && (
              <div className="field" style={{ flex: '0 1 11rem' }}>
                <label htmlFor="q-conf">Best suggestion</label>
                <select
                  id="q-conf"
                  value={confidence}
                  onChange={(e) => {
                    setConfidence(e.target.value as Confidence | '');
                    setPage(0);
                  }}
                >
                  <option value="">Any</option>
                  <option value="strong">Strong</option>
                  <option value="plausible">Plausible</option>
                  <option value="weak">Weak</option>
                </select>
              </div>
            )}
          </div>
          {view === 'review' && (bulk.data?.total ?? 0) > 0 && (
            <p>
              <button type="button" className="btn small" onClick={() => setBulkOpen(true)}>
                Accept the clear leaders among {plural(bulk.data?.total ?? 0, 'suggestion')}
              </button>
            </p>
          )}
          {list.error && (
            <Callout kind="bad" title="The queue could not be read">
              <p>{list.error}</p>
            </Callout>
          )}
          <div className="table-wrap">
            <table>
              <caption>
                {VIEW_LABEL[view]}: <span className="num">{count(from)}</span> to{' '}
                <span className="num">{count(to)}</span> of{' '}
                <span className="num">{count(total)}</span>
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="r">
                    Amount
                  </th>
                  <th scope="col">What was typed</th>
                  <th scope="col" className="hide-sm">
                    Best suggestion
                  </th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {(list.data?.items ?? []).map((r) => (
                  <QueueRow key={r.id} r={r} current={r.id === detailId} />
                ))}
              </tbody>
            </table>
          </div>
          {total === 0 && !list.loading && (
            <p className="muted" role="status">
              {search !== '' || activeConfidence !== null
                ? 'No payment matches this search. Clear it to see the whole list.'
                : view === 'review'
                  ? 'Nothing is waiting for a person. Open Reconcile to check the totals.'
                  : 'Nothing here.'}
            </p>
          )}
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPage={setPage}
            label="Pages of the queue"
          />
        </section>

        {detailId !== null && (
          <Detail key={detailId} rowId={detailId} ids={ids} onOpen={open} onMove={move} />
        )}
      </div>

      <BulkDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        search={search}
        confidence={confidence}
        total={bulk.data?.total ?? 0}
      />
      <Dialog open={help} onClose={() => setHelp(false)} title="Keyboard shortcuts">
        <table>
          <caption className="sr-only">Shortcuts</caption>
          <tbody>
            {s.shortcuts.map(([k, d]) => (
              <tr key={k}>
                <th scope="row">
                  <span className="kbd">{k}</span>
                </th>
                <td>{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Shortcuts work when no text box is focused. On a phone, use the buttons.
        </p>
      </Dialog>
    </>
  );
}

function QueueRow({ r, current }: { r: RowItem; current: boolean }) {
  const { phone } = useApp();
  const sub = r.topAccountNo
    ? `${r.topAccountNo}${r.topCustomer ? `, ${r.topCustomer}` : ''}`
    : null;
  return (
    <tr className={current ? 'is-current' : undefined} aria-current={current ? 'true' : undefined}>
      <td className="r">
        <Money cents={r.amountCents} />
      </td>
      <td>
        <a className="row-link" href={href('review', r.id)}>
          {r.account === ''
            ? '(no reference)'
            : r.account.length > 60
              ? `${r.account.slice(0, 60)}…`
              : r.account}
        </a>
        <span className="cell-sub">
          <span className="num">{r.receipt}</span>{' '}
          <span className="num">{formatNairobi(r.completedAt)}</span>
        </span>
        {r.name !== '' && (
          <span className="cell-sub">
            {r.name}
            {r.phone !== '' ? ` · ${phone(r.phone)}` : ''}
          </span>
        )}
        {sub && <span className="cell-sub show-sm">Suggests {sub}</span>}
      </td>
      <td className="hide-sm">
        {sub ? (
          <>
            <span className="mono">{r.topAccountNo}</span>{' '}
            <span className="cell-sub">{r.topCustomer}</span>
            {r.topConfidence && <ConfBadge level={r.topConfidence} />}
          </>
        ) : r.matchedAccountNo ? (
          <>
            <span className="mono">{r.matchedAccountNo}</span>{' '}
            <span className="cell-sub">{r.matchedCustomer}</span>
          </>
        ) : (
          <span className="muted">None</span>
        )}
      </td>
      <td>
        <StateLabel state={r.state} reason={r.excludeReason} />
        {r.matchedAccountNo && r.state === 'matched' && (
          <span className="cell-sub show-sm">{r.matchedAccountNo}</span>
        )}
      </td>
    </tr>
  );
}

function BulkDialog({
  open,
  onClose,
  search,
  confidence,
  total,
}: {
  open: boolean;
  onClose: () => void;
  search: string;
  confidence: Confidence | '';
  total: number;
}) {
  const app = useApp();
  const [why, setWhy] = useState('Bulk accepted after checking the filter');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  async function go_() {
    setError(null);
    try {
      await app.run('Accepting', async () => {
        const r = await app.engine.call(
          'bulkAccept',
          { view: 'suggested', search, confidence: confidence || null },
          why.trim() === '' ? 'Bulk accepted' : why.trim(),
        );
        await app.refresh();
        const msg = `Accepted ${plural(r.accepted, 'payment')}. ${r.skipped > 0 ? `${plural(r.skipped, 'payment')} left for a person: ${r.skippedReason}` : ''}`;
        setDone(msg);
        app.announce(msg);
      });
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <Dialog
      open={open}
      onClose={() => {
        setDone(null);
        setError(null);
        onClose();
      }}
      title="Accept the clear leaders"
    >
      {done ? (
        <p role="status">{done}</p>
      ) : (
        <>
          <p>
            This looks at the {plural(total, 'suggestion')} in the current filter and accepts the
            best suggestion for each one where a single account clearly leads. Rows where two
            accounts fit about equally stay in the queue. Each acceptance is logged with your name
            and the reason below.
          </p>
          <div className="field">
            <label htmlFor="bulk-why">Reason for the log</label>
            <input id="bulk-why" type="text" value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
          {error && <p className="error-text">{error}</p>}
          <div className="btn-row">
            <button
              type="button"
              className="btn primary"
              disabled={app.busy !== null}
              onClick={() => void go_()}
            >
              Accept the clear leaders
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

type Mode = null | 'choose' | 'split' | 'park' | 'not_ours' | 'unmatch';

const QUICK: Record<'park' | 'not_ours' | 'unmatch' | 'choose' | 'split', string[]> = {
  park: ['Waiting for the customer to confirm', 'Needs a call', 'Asking the bank'],
  not_ours: ['Deposit for another business', 'Personal payment', 'Sent to the wrong paybill'],
  unmatch: ['Wrong customer', 'Decided by mistake'],
  choose: ['Customer confirmed by phone', 'Matches the customer’s own record'],
  split: ['Customer said which invoices', 'Part payment agreed'],
};

function Detail({
  rowId,
  ids,
  onOpen,
  onMove,
}: {
  rowId: number;
  ids: number[];
  onOpen: (id: number | null) => void;
  onMove: (d: number) => void;
}) {
  const app = useApp();
  const detail = useEngineQuery<RowDetail>(() => app.engine.call('getRow', rowId), [rowId]);
  const [mode, setMode] = useState<Mode>(null);
  const [why, setWhy] = useState('');
  const [whyError, setWhyError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const whyRef = useRef<HTMLInputElement>(null);
  const d = detail.data;
  const id = useId();
  const [account, setAccount] = useState<AccountOption | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const submit = useCallback(
    async (cmd: DecideCommand, doneText: string) => {
      setError(null);
      const at = ids.indexOf(rowId);
      const next = ids[at + 1] ?? ids[at - 1] ?? null;
      try {
        await app.run('Saving', async () => {
          await app.engine.call('decide', cmd);
          await app.refresh();
          app.announce(doneText);
          setMode(null);
          setWhy('');
          // A payment that has left the queue is replaced on screen by the next one.
          if (
            next !== null &&
            (d?.item.state === 'new' ||
              d?.item.state === 'unmatched' ||
              d?.item.state === 'suggested')
          )
            onOpen(next);
        });
      } catch (e) {
        setError(messageOf(e));
      }
    },
    [app, ids, rowId, onOpen, d?.item.state],
  );

  const top = d?.candidates[0];
  const open =
    d !== null &&
    !d.periodClosed &&
    (d.item.state === 'new' ||
      d.item.state === 'unmatched' ||
      d.item.state === 'suggested' ||
      d.item.state === 'parked');
  const accept = useCallback(
    (c: CandidateInfo) =>
      submit(
        {
          kind: 'accept',
          rowId,
          accountId: c.accountId,
          why: note.trim() || 'Accepted the suggestion',
        },
        `Accepted. ${c.accountNo} credited.`,
      ),
    [submit, rowId, note],
  );

  useEffect(() => {
    const on = (e: Event) => {
      const key = (e as CustomEvent<string>).detail;
      if (!d) return;
      if (key === 'a' && open && top && d.item.amountCents > 0) void accept(top);
      else if (key === 'c' && open && d.item.amountCents > 0) setMode('choose');
      else if (key === 's' && open && d.item.amountCents > 0) setMode('split');
      else if (key === 'p' && open && d.item.state !== 'parked') setMode('park');
      else if (key === 'n' && open) setMode('not_ours');
      else if (
        key === 'u' &&
        !d.periodClosed &&
        (d.item.state === 'matched' ||
          d.item.state === 'parked' ||
          d.item.excludeReason === 'not_ours')
      )
        setMode('unmatch');
    };
    window.addEventListener('review-key', on);
    return () => window.removeEventListener('review-key', on);
  }, [d, open, top, accept]);

  useEffect(() => {
    if (mode && mode !== 'choose' && mode !== 'split') whyRef.current?.focus();
  }, [mode]);

  if (detail.error) {
    return (
      <section className="detail">
        <Callout kind="bad" title="This payment could not be opened">
          <p>{detail.error}</p>
          <a className="btn" href={href('review')}>
            Back to the queue
          </a>
        </Callout>
      </section>
    );
  }
  if (!d) {
    return (
      <section className="detail" aria-busy="true">
        <p className="muted">Loading the payment…</p>
      </section>
    );
  }

  const idx = ids.indexOf(rowId);
  const it = d.item;
  const needsWhy = mode === 'park' || mode === 'not_ours' || mode === 'unmatch';

  function confirmSimple() {
    if (why.trim() === '') {
      setWhyError('Say why, in a few words. It is kept in the decision log.');
      whyRef.current?.focus();
      return;
    }
    setWhyError(null);
    if (mode === 'park') void submit({ kind: 'park', rowId, why }, 'Parked.');
    else if (mode === 'not_ours')
      void submit({ kind: 'not_ours', rowId, why }, 'Marked as not ours.');
    else if (mode === 'unmatch')
      void submit({ kind: 'unmatch', rowId, why }, 'Undone. The payment is back in the queue.');
  }

  return (
    <section className="detail" aria-labelledby="h-detail">
      <div className="btn-row">
        <a className="btn small" href={href('review')}>
          Back to the queue
        </a>
        <button type="button" className="btn small" onClick={() => onMove(-1)} disabled={idx <= 0}>
          Previous
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => onMove(1)}
          disabled={idx < 0 || idx >= ids.length - 1}
        >
          Next
        </button>
        {idx >= 0 && (
          <span className="muted small num">
            {count(idx + 1)} of {count(ids.length)}
          </span>
        )}
      </div>
      <h2 id="h-detail" ref={headingRef} tabIndex={-1}>
        Payment <span className="mono">{it.receipt}</span>
      </h2>
      <p className="amount">
        <Money cents={it.amountCents} />
      </p>
      <p>
        <StateLabel state={it.state} reason={it.excludeReason} /> · {formatNairobi(it.completedAt)}
        {it.name !== '' ? ` · ${it.name}` : ''}
        {it.phone !== '' ? ` · ${app.phone(it.phone)}` : ''}
      </p>
      <h3>What the payer typed</h3>
      <p className="typed" aria-label="Reference as typed">
        {it.account === '' ? '(blank)' : `“${it.account}”`}
      </p>
      {(d.details !== '' || d.statusRaw !== '') && (
        <p className="muted small">
          Details: {d.details || 'none'} · Status: {d.statusRaw || 'none'} · Line {d.line} of the
          file
        </p>
      )}
      {it.note !== '' && it.state !== 'matched' && (
        <Callout kind={it.state === 'unmatched' ? 'warn' : 'info'} title="Why it is here">
          <p>{it.note}</p>
        </Callout>
      )}
      {d.linkedReceipt && (
        <p>
          Linked to receipt <span className="mono">{d.linkedReceipt}</span>.
        </p>
      )}
      {d.periodClosed && (
        <Callout kind="warn" title="This period is closed">
          <p>
            Decisions are frozen. Reopen the period on the Reconcile page, with a reason, to change
            anything.
          </p>
        </Callout>
      )}
      {error && (
        <Callout kind="bad" title="Not saved">
          <p>{error}</p>
        </Callout>
      )}

      {d.match && (
        <div className="panel">
          <h3>
            Matched to {d.match.accountNo}, {d.match.customer}
          </h3>
          <p>
            <ConfBadge level={d.match.confidence} /> {ruleName(d.match.rule)} · decided by{' '}
            {d.match.decidedBy === 'auto' ? 'the app, on its own' : d.match.decidedBy}
          </p>
          <p className="muted">{d.match.reason}</p>
          <h3>Where the money went</h3>
          <ul>
            {d.match.splits.map((sp, i) => (
              <li key={i}>
                <Money cents={sp.cents} />{' '}
                {sp.number ? `to invoice ${sp.number}` : 'held as credit'}.{' '}
                <span className="muted">{sp.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!d.match && d.candidates.length > 0 && (
        <>
          <h3>
            {d.candidates.length === 1
              ? 'The suggestion'
              : `${d.candidates.length} suggestions, best first`}
          </h3>
          {d.candidates.map((c, i) => (
            <div key={c.accountId} className={`cand${i === 0 ? ' top' : ''}`}>
              <h3>
                <span className="mono">{c.accountNo}</span> {c.customer}{' '}
                <ConfBadge level={c.confidence} />
              </h3>
              <ul className="why-list" aria-label={`Why ${c.accountNo} is suggested`}>
                {c.evidence.map((e, j) => (
                  <li key={j}>
                    <strong>{ruleName(e.rule)}.</strong> {e.text}
                  </li>
                ))}
              </ul>
              {it.amountCents > 0 && c.plan.length > 0 && (
                <p className="small">
                  If accepted:{' '}
                  {c.plan.map((p, k) => (
                    <span key={k}>
                      {k > 0 ? '; ' : ''}
                      <Money cents={p.cents} /> {p.number ? `to ${p.number}` : 'as credit'}
                    </span>
                  ))}
                  .
                </p>
              )}
              {open && it.amountCents > 0 && (
                <button
                  type="button"
                  className={`btn${i === 0 ? ' primary' : ''}`}
                  disabled={app.busy !== null}
                  onClick={() => void accept(c)}
                >
                  {i === 0 ? 'Accept this suggestion' : 'Accept this one instead'}
                </button>
              )}
            </div>
          ))}
          {open && (
            <details>
              <summary>Add a note to the log</summary>
              <div className="field">
                <label htmlFor={`${id}-note`}>Note (used when you accept)</label>
                <input
                  id={`${id}-note`}
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </details>
          )}
        </>
      )}
      {!d.match && d.candidates.length === 0 && it.amountCents > 0 && it.state !== 'excluded' && (
        <p className="muted">
          No account was suggested. Choose one yourself, park the payment, or mark it as not ours.
        </p>
      )}

      {(open ||
        (!d.periodClosed &&
          (it.state === 'matched' ||
            it.state === 'parked' ||
            it.excludeReason === 'not_ours'))) && (
        <div className="stack">
          <h3>Other actions</h3>
          <div className="btn-row">
            {open && it.amountCents > 0 && (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setMode('choose')}
                  aria-pressed={mode === 'choose'}
                >
                  Choose another account
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setMode('split')}
                  aria-pressed={mode === 'split'}
                >
                  Split across invoices
                </button>
              </>
            )}
            {open && it.state !== 'parked' && (
              <button type="button" className="btn" onClick={() => setMode('park')}>
                Park
              </button>
            )}
            {open && (
              <button type="button" className="btn" onClick={() => setMode('not_ours')}>
                Not ours
              </button>
            )}
            {(it.state === 'matched' ||
              it.state === 'parked' ||
              it.excludeReason === 'not_ours') && (
              <button type="button" className="btn" onClick={() => setMode('unmatch')}>
                Undo this decision
              </button>
            )}
          </div>

          {needsWhy && (
            <div className="panel">
              <h3>
                {mode === 'park'
                  ? 'Park this payment'
                  : mode === 'not_ours'
                    ? 'Mark as not ours'
                    : 'Undo this decision'}
              </h3>
              <p className="muted small">
                {mode === 'park'
                  ? 'Parked money stays in the unexplained total until someone resolves it.'
                  : mode === 'not_ours'
                    ? 'It is taken out of the matching and shown under Excluded. You can undo this later.'
                    : 'The payment goes back to the queue. The decision stays in the log, and so does this undo.'}
              </p>
              <div className="field">
                <label htmlFor={`${id}-why`}>Why? (kept in the decision log)</label>
                <input
                  id={`${id}-why`}
                  ref={whyRef}
                  type="text"
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                  aria-invalid={whyError ? true : undefined}
                  aria-describedby={whyError ? `${id}-why-e` : undefined}
                  onKeyDown={(e) => e.key === 'Enter' && confirmSimple()}
                />
                {whyError && (
                  <span className="error-text" id={`${id}-why-e`}>
                    {whyError}
                  </span>
                )}
              </div>
              <div className="btn-row" role="group" aria-label="Quick reasons">
                {QUICK[mode as 'park'].map((q) => (
                  <button key={q} type="button" className="btn small" onClick={() => setWhy(q)}>
                    {q}
                  </button>
                ))}
              </div>
              <div className="btn-row" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={app.busy !== null}
                  onClick={confirmSimple}
                >
                  {mode === 'park' ? 'Park' : mode === 'not_ours' ? 'Mark as not ours' : 'Undo'}
                </button>
                <button type="button" className="btn" onClick={() => setMode(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {(mode === 'choose' || mode === 'split') && (
            <ChoosePanel
              mode={mode}
              rowId={rowId}
              amountCents={it.amountCents}
              initial={
                top ? { id: top.accountId, accountNo: top.accountNo, customer: top.customer } : null
              }
              account={account}
              setAccount={setAccount}
              onCancel={() => setMode(null)}
              onSubmit={(cmd, text) => void submit(cmd, text)}
              busy={app.busy !== null}
            />
          )}
        </div>
      )}

      <h3>Decision history</h3>
      {d.history.length === 0 ? (
        <p className="muted">No decision yet.</p>
      ) : (
        <ol className="history">
          {d.history.map((h) => (
            <li key={h.id}>
              <strong>{h.action.replace('_', ' ')}</strong>
              {h.accountNo ? ` · ${h.accountNo}` : ''} · {h.who === 'auto' ? 'the app' : h.who} ·{' '}
              {formatNairobi(h.at)}
              <br />
              <span className="muted">{h.why}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function ChoosePanel({
  mode,
  rowId,
  amountCents,
  initial,
  account,
  setAccount,
  onCancel,
  onSubmit,
  busy,
}: {
  mode: 'choose' | 'split';
  rowId: number;
  amountCents: number;
  initial: AccountOption | null;
  account: AccountOption | null;
  setAccount: (a: AccountOption | null) => void;
  onCancel: () => void;
  onSubmit: (cmd: DecideCommand, doneText: string) => void;
  busy: boolean;
}) {
  const app = useApp();
  const id = useId();
  const [text, setText] = useState('');
  const [options, setOptions] = useState<AccountOption[]>([]);
  const [why, setWhy] = useState('');
  const [whyError, setWhyError] = useState<string | null>(null);
  const [lines, setLines] = useState<Record<number, string>>({});
  const chosen = account ?? (mode === 'split' ? initial : null);
  const statement = useEngineQuery(
    () => app.engine.call('customerStatement', (chosen as AccountOption).id),
    [chosen?.id],
    chosen !== null,
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const whyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);
  useEffect(() => {
    if (text.trim().length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the list when the search text is too short
      setOptions([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      app.engine.call('searchAccounts', text).then(
        (o) => alive && setOptions(o),
        () => undefined,
      );
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [text, app.engine]);

  const open = (statement.data?.invoices ?? []).filter((i) => i.outstandingCents > 0);
  useEffect(() => {
    // Start the split from what the default allocation would do: oldest first, exact balance first.
    if (mode !== 'split' || !statement.data) return;
    const rest: Record<number, string> = {};
    const exact = open.find((i) => i.outstandingCents === amountCents);
    let left = amountCents;
    for (const inv of exact ? [exact] : open) {
      const take = Math.min(left, inv.outstandingCents);
      if (take > 0) rest[inv.id] = centsToInput(take);
      left -= take;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fills the split lines once the account's invoices have arrived
    setLines(rest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statement.data, mode]);

  const parsed = open.map((i) => ({
    inv: i,
    cents:
      lines[i.id] === undefined || lines[i.id] === ''
        ? 0
        : amountInputToCents(lines[i.id] as string),
  }));
  const invalid = parsed.some((p) => p.cents === null);
  const placed = parsed.reduce((sum, p) => sum + (p.cents ?? 0), 0);
  const credit = amountCents - placed;
  const over = parsed.find((p) => (p.cents ?? 0) > p.inv.outstandingCents);

  function confirm() {
    if (!chosen) return;
    if (why.trim() === '') {
      setWhyError('Say why, in a few words. It is kept in the decision log.');
      whyInputRef.current?.focus();
      return;
    }
    setWhyError(null);
    if (mode === 'choose') {
      onSubmit(
        { kind: 'choose_account', rowId, accountId: chosen.id, why },
        `Matched to ${chosen.accountNo}.`,
      );
      return;
    }
    const splits: { invoiceId: number | null; cents: number }[] = parsed
      .filter((p) => (p.cents ?? 0) > 0)
      .map((p) => ({ invoiceId: p.inv.id, cents: p.cents as number }));
    if (credit > 0) splits.push({ invoiceId: null, cents: credit });
    onSubmit(
      { kind: 'split', rowId, accountId: chosen.id, splits, why },
      `Split across ${splits.length} lines for ${chosen.accountNo}.`,
    );
  }

  return (
    <div className="panel">
      <h3>{mode === 'choose' ? 'Choose another account' : 'Split across invoices'}</h3>
      <div className="field">
        <label htmlFor={`${id}-find`}>
          {chosen ? 'Change the account' : 'Find the account by number or customer name'}
        </label>
        <input
          id={`${id}-find`}
          ref={searchRef}
          type="search"
          autoComplete="off"
          inputMode="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      {options.length > 0 && (
        <ul className="options" aria-label="Matching accounts">
          {options.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => {
                  setAccount(o);
                  setOptions([]);
                  setText('');
                }}
              >
                <span className="mono">{o.accountNo}</span> · {o.customer}
              </button>
            </li>
          ))}
        </ul>
      )}
      {text.trim().length >= 2 && options.length === 0 && (
        <p className="muted small">No account found for “{text}”.</p>
      )}
      {chosen && (
        <>
          <p>
            Account <strong className="mono">{chosen.accountNo}</strong>, {chosen.customer}.{' '}
            {open.length === 0
              ? 'It has no open invoice, so the payment will be held as credit.'
              : `${plural(open.length, 'open invoice')}.`}
          </p>
          {mode === 'split' && open.length > 0 && (
            <>
              {open.map((inv) => {
                const val = lines[inv.id] ?? '';
                const bad = val !== '' && amountInputToCents(val) === null;
                return (
                  <div className="split-row" key={inv.id}>
                    <div>
                      <label htmlFor={`${id}-i${inv.id}`}>
                        Invoice <span className="mono">{inv.number}</span>
                      </label>
                      <span className="hint">
                        Owed <Money cents={inv.outstandingCents} />
                      </span>
                    </div>
                    <input
                      id={`${id}-i${inv.id}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      enterKeyHint="done"
                      value={val}
                      aria-invalid={bad || undefined}
                      onChange={(e) => setLines({ ...lines, [inv.id]: e.target.value })}
                    />
                  </div>
                );
              })}
              <p role="status" aria-live="polite">
                Placed on invoices <Money cents={placed} /> of <Money cents={amountCents} />.{' '}
                {invalid ? (
                  <span className="error-text">Enter amounts such as 1500 or 1500.50.</span>
                ) : over ? (
                  <span className="error-text">
                    Invoice {over.inv.number} is only owed {over.inv.outstandingCents / 100}.
                  </span>
                ) : credit < 0 ? (
                  <span className="error-text">The lines are more than the payment.</span>
                ) : credit > 0 ? (
                  <>
                    The remaining <Money cents={credit} /> is held as credit.
                  </>
                ) : (
                  'Nothing is left over.'
                )}
              </p>
            </>
          )}
          {mode === 'choose' && statement.data && statement.data.invoices.length > 0 && (
            <p className="muted small">
              Accepting here applies the payment oldest invoice first, or to an invoice whose
              balance equals the payment.
            </p>
          )}
          <div className="field">
            <label htmlFor={`${id}-why`}>Why? (kept in the decision log)</label>
            <input
              id={`${id}-why`}
              ref={whyInputRef}
              type="text"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              aria-invalid={whyError ? true : undefined}
              aria-describedby={whyError ? `${id}-why-e` : undefined}
            />
            {whyError && (
              <span className="error-text" id={`${id}-why-e`}>
                {whyError}
              </span>
            )}
          </div>
          <div className="btn-row" role="group" aria-label="Quick reasons">
            {QUICK[mode].map((q) => (
              <button key={q} type="button" className="btn small" onClick={() => setWhy(q)}>
                {q}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn primary"
          disabled={!chosen || busy || (mode === 'split' && (invalid || !!over || credit < 0))}
          onClick={confirm}
        >
          {mode === 'choose' ? 'Match to this account' : 'Save the split'}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
