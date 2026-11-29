import { useState } from 'react';
import { RULE_BY_ID } from '../../domain/rules';
import type { MatchRunResult, MatchSummary } from '../../engine/api';
import type { RuleId } from '../../domain/types';
import { Callout, PageTitle } from '../components';
import { messageOf, useApp, useEngineQuery } from '../context';
import { count, plural } from '../format';
import { go } from '../router';
import { ImportFlow } from './ImportFlow';

const ruleName = (id: string) => RULE_BY_ID[id as RuleId]?.name ?? id;

export function DataPage() {
  const app = useApp();
  const counts = app.app?.counts;
  const summary = useEngineQuery<MatchSummary>(
    () => app.engine.call('matchSummary'),
    [],
    app.ready && (counts?.rows ?? 0) > 0,
  );
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<MatchRunResult | null>(null);
  const haveStatement = (counts?.rows ?? 0) > 0;
  const haveOwed = (counts?.accounts ?? 0) > 0;
  const closed =
    app.app?.periods.find((p) => p.id === app.app?.currentPeriodId)?.status === 'closed';

  async function runMatch() {
    setError(null);
    setProgress({ done: 0, total: 1 });
    try {
      await app.run('Matching', async () => {
        const r = await app.engine.callWithProgress('runMatching', (_stage, done, total) =>
          setProgress({ done, total }),
        );
        setLast(r);
        await app.refresh();
        app.announce(
          `Matching finished. ${count(r.matched)} matched, ${count(r.suggested)} suggestions, ${count(r.unmatched)} with no match.`,
        );
      });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setProgress(null);
    }
  }

  const s = summary.data;
  return (
    <>
      <PageTitle title="Data">
        <p>
          Load the statement and the list of what customers owe, then run matching. Nothing leaves
          this browser.
        </p>
      </PageTitle>

      <section aria-labelledby="h-statement">
        <h2 id="h-statement">1. The statement</h2>
        {haveStatement && (
          <p className="muted">
            {count(counts?.rows ?? 0)} rows are loaded for{' '}
            {app.app?.periods.find((p) => p.id === app.app?.currentPeriodId)?.label}. You can load
            another file into the same period; repeated receipts are counted once.
          </p>
        )}
        {closed ? (
          <Callout kind="warn" title="This period is closed">
            <p>Reopen it on the Reconcile page to load more.</p>
          </Callout>
        ) : (
          <ImportFlow kind="statement" />
        )}
      </section>

      <section aria-labelledby="h-owed">
        <h2 id="h-owed">2. What customers owe</h2>
        {haveOwed && (
          <p className="muted">
            {count(counts?.accounts ?? 0)} accounts and {count(counts?.invoices ?? 0)} invoices are
            loaded. A second file adds accounts and invoices that are not there yet.
          </p>
        )}
        <ImportFlow kind="owed" />
      </section>

      <section aria-labelledby="h-match">
        <h2 id="h-match">3. Match</h2>
        <p className="prose">
          Six rules run in order. Only an exact account number and an account number after tidying
          can accept a payment on their own. Everything else is a suggestion for a person to
          confirm.
        </p>
        {error && (
          <Callout kind="bad" title="Matching did not run">
            <p>{error}</p>
          </Callout>
        )}
        <div className="btn-row">
          <button
            type="button"
            className="btn primary"
            disabled={!haveStatement || !haveOwed || app.busy !== null || closed}
            onClick={() => void runMatch()}
          >
            {progress ? 'Matching…' : app.app?.matched ? 'Run matching again' : 'Run matching'}
          </button>
          {!haveStatement || !haveOwed ? (
            <span className="muted small">Load both files first.</span>
          ) : null}
        </div>
        {progress && (
          <p>
            <progress max={progress.total} value={progress.done} aria-label="Matching progress" />
            <span className="muted small num">
              {count(progress.done)} of {count(progress.total)}
            </span>
          </p>
        )}
        {last && (
          <p className="muted small" role="status">
            Just now: {plural(last.processed, 'payment')} looked at, {count(last.matched)} accepted
            on their own, {count(last.suggested)} suggestions, {count(last.unmatched)} with no
            match.
          </p>
        )}
        {s && s.payments > 0 && (app.app?.matched ?? false) && (
          <div className="card">
            <h3>How the {count(s.payments)} payments were settled</h3>
            <div className="table-wrap">
              <table>
                <caption className="sr-only">Payments by how they were settled</caption>
                <thead>
                  <tr>
                    <th scope="col">Outcome</th>
                    <th scope="col" className="r">
                      Payments
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {s.acceptedByRule.map((a) => (
                    <tr key={`a-${a.rule}`}>
                      <th scope="row">Accepted on their own: {ruleName(a.rule).toLowerCase()}</th>
                      <td className="r num">{count(a.rows)}</td>
                    </tr>
                  ))}
                  {s.reviewed > 0 && (
                    <tr>
                      <th scope="row">Accepted after a person reviewed them</th>
                      <td className="r num">{count(s.reviewed)}</td>
                    </tr>
                  )}
                  {s.suggestedByRule.map((a) => (
                    <tr key={`s-${a.rule}`}>
                      <th scope="row">Suggestion only: {ruleName(a.rule).toLowerCase()}</th>
                      <td className="r num">{count(a.rows)}</td>
                    </tr>
                  ))}
                  <tr>
                    <th scope="row">No match, held for a person</th>
                    <td className="r num">{count(s.unmatched)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Parked</th>
                    <td className="r num">{count(s.parked)}</td>
                  </tr>
                  <tr>
                    <th scope="row">
                      Excluded by rule (failed, duplicate, reversed, money out, zero)
                    </th>
                    <td className="r num">{count(s.excluded)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="btn-row">
              <button type="button" className="btn primary" onClick={() => go('review')}>
                Open the review queue
              </button>
              <button type="button" className="btn" onClick={() => go('reconcile')}>
                See the reconciliation
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
