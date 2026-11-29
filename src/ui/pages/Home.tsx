import { useState } from 'react';
import { Callout, PageTitle } from '../components';
import { messageOf, useApp } from '../context';
import { count } from '../format';
import { go } from '../router';
import { loadSampleFiles } from '../samples';
import { s } from '../strings';

export function HomePage() {
  const app = useApp();
  const [error, setError] = useState<string | null>(null);
  const c = app.app?.counts;
  const haveRows = (c?.rows ?? 0) > 0;
  const haveOwed = (c?.accounts ?? 0) > 0;
  const matched = app.app?.matched ?? false;
  const period = app.app?.periods.find((p) => p.id === app.app?.currentPeriodId);

  async function loadSample() {
    setError(null);
    try {
      await app.run('Loading the sample', async () => {
        await app.ensure();
        const files = await loadSampleFiles();
        if (!haveOwed) {
          const insp = await app.engine.call('inspectOwed', files.owed);
          await app.engine.call('importOwed', {
            file: files.owed,
            mapping: {
              columns: insp.suggestion.columns,
              dateFormat: insp.suggestion.dateFormat,
              zone: insp.suggestion.zone,
            },
            acceptRejected: false,
          });
        }
        if (!haveRows) {
          const insp = await app.engine.call('inspectStatement', files.statement);
          const prev = await app.engine.call(
            'previewStatement',
            files.statement,
            {
              columns: insp.suggestion.columns,
              dateFormat: insp.suggestion.dateFormat,
              zone: insp.suggestion.zone,
            },
            null,
            null,
          );
          await app.engine.call('importStatement', {
            file: files.statement,
            mapping: {
              columns: insp.suggestion.columns,
              dateFormat: insp.suggestion.dateFormat,
              zone: insp.suggestion.zone,
            },
            periodId: null,
            newPeriod: prev.suggestedPeriod,
            controlTotalCents: null,
            acceptRejected: true,
            controlNote: '',
          });
        }
        await app.refresh();
        app.announce('The sample statement and accounts are loaded.');
        go('data');
      });
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const steps: { what: string; status: string; action?: { label: string; to: string } }[] = [
    {
      what: s.home.steps.statement,
      status: haveRows
        ? `${count(c?.rows ?? 0)} rows loaded${period ? ` for ${period.label}` : ''}`
        : 'Not loaded yet',
      action: { label: haveRows ? 'Load another file' : 'Choose a file', to: 'data' },
    },
    {
      what: s.home.steps.owed,
      status: haveOwed
        ? `${count(c?.accounts ?? 0)} accounts, ${count(c?.invoices ?? 0)} invoices`
        : 'Not loaded yet',
      action: { label: haveOwed ? 'Load more' : 'Choose a file', to: 'data' },
    },
    {
      what: s.home.steps.match,
      status: matched
        ? 'Done'
        : haveRows && haveOwed
          ? 'Ready to run'
          : 'Waiting for the two files',
      action:
        haveRows && haveOwed
          ? { label: matched ? 'See the summary' : 'Run matching', to: 'data' }
          : undefined,
    },
    {
      what: s.home.steps.review,
      status: matched ? `${count(c?.awaiting ?? 0)} still need a person` : 'After matching',
      action: matched ? { label: 'Open the queue', to: 'review' } : undefined,
    },
    {
      what: s.home.steps.reconcile,
      status:
        period?.status === 'closed'
          ? `${period.label} is closed`
          : haveRows
            ? 'Check that it adds up'
            : 'After matching',
      action: haveRows ? { label: 'Open the reconciliation', to: 'reconcile' } : undefined,
    },
  ];

  return (
    <>
      <PageTitle title={s.home.title}>
        <p>{s.home.lede}</p>
      </PageTitle>
      {app.fatal && (
        <Callout kind="bad" title="The engine could not start">
          <p>{app.fatal}</p>
        </Callout>
      )}
      {error && (
        <Callout kind="bad" title="The sample did not load">
          <p>{error}</p>
        </Callout>
      )}
      {!haveRows && !haveOwed && (
        <div className="btn-row">
          <button
            type="button"
            className="btn primary"
            onClick={() => void loadSample()}
            disabled={app.busy !== null}
          >
            {app.busy === 'Loading the sample' ? s.home.loadingSample : s.home.loadSample}
          </button>
          <button type="button" className="btn" onClick={() => go('data')}>
            {s.home.chooseFiles}
          </button>
        </div>
      )}
      <section aria-labelledby="h-flow">
        <h2 id="h-flow">Where you are</h2>
        <ol className="flow">
          {steps.map((st) => (
            <li key={st.what}>
              <span className="what">{st.what}</span>
              <span className="status">{st.status}</span>
              {st.action && (
                <span className="go">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => go(st.action?.to ?? 'home')}
                  >
                    {st.action.label}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="h-try" className="prose">
        <h2 id="h-try">{s.banner.tryTitle}</h2>
        <ol className="steps">
          {s.tryThis.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="h-not" className="prose">
        <h2 id="h-not">{s.home.notDoing}</h2>
        <ul>
          {s.home.notDoingList.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
