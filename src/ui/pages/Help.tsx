import { useId, useState } from 'react';
import { RULES } from '../../domain/rules';
import { Callout, Dialog, PageTitle } from '../components';
import { messageOf, useApp, useEngineQuery } from '../context';
import { formatNairobi } from '../format';
import { APP_VERSION, REPO_URL, s } from '../strings';

export function HelpPage() {
  const app = useApp();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [name, setName] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const settings = app.app?.settings;
  const [prefix, setPrefix] = useState<string | null>(null);
  const [extra, setExtra] = useState<string | null>(null);
  const [window_, setWindow] = useState<string | null>(null);
  const log = useEngineQuery(() => app.engine.call('auditLog', 20), [], app.ready);

  async function save(patch: Parameters<typeof app.engine.call<'saveSettings'>>[1]) {
    setError(null);
    try {
      await app.ensure();
      await app.engine.call('saveSettings', patch);
      await app.refresh();
      setSaved(
        'Saved. Run matching again for the change to apply to payments that are still open.',
      );
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function saveName() {
    setError(null);
    try {
      await app.ensure();
      await app.engine.call('setOperator', name);
      await app.refresh();
      setName('');
      setSaved('Name saved.');
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <>
      <PageTitle title="Help">
        <p>How the matching works, what this browser holds, and the settings.</p>
      </PageTitle>

      <section aria-labelledby="h-rules" className="prose">
        <h2 id="h-rules">How a payment is matched</h2>
        <p>
          Six rules run in order. The first rule that finds exactly one account, if it is allowed to
          accept on its own, accepts the payment. Otherwise every rule that found something adds to
          a ranked list of suggestions, each with its reason. Confidence is a word, never a
          percentage.
        </p>
        <ol className="steps">
          {RULES.map((r) => (
            <li key={r.id}>
              <strong>{r.name}.</strong> {r.explain}{' '}
              <em>
                {r.canAutoAccept
                  ? r.userCanEnable
                    ? settings?.autoAccept[r.id as 'amount_date' | 'phone']
                      ? 'You have switched this on: it can accept on its own.'
                      : 'Off: it only suggests.'
                    : 'Can accept on its own.'
                  : 'Never accepts on its own.'}
              </em>
            </li>
          ))}
        </ol>
        <p>
          Confidence words: <strong>exact</strong> (the same text), <strong>strong</strong> (the
          same after tidying), <strong>plausible</strong> (one clear piece of evidence),{' '}
          <strong>weak</strong> (a guess a person must check). Two different rules pointing at the
          same account raise the word by one step, but never to exact.
        </p>
        <p>
          A payment goes to the invoice whose balance equals it exactly; otherwise to the oldest due
          invoice first. Anything left over is shown as credit. A person can split it differently.
        </p>
      </section>

      <section aria-labelledby="h-set">
        <h2 id="h-set">Matching settings</h2>
        {error && (
          <Callout kind="bad" title="Not saved">
            <p>{error}</p>
          </Callout>
        )}
        {saved && (
          <p role="status" className="muted">
            {saved}
          </p>
        )}
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="sr-only">Rules that may accept on their own</legend>
          <label className="check">
            <input
              type="checkbox"
              checked={settings?.autoAccept.amount_date ?? false}
              onChange={(e) => void save({ autoAmountDate: e.target.checked })}
            />
            <span>
              Let “amount and date fit one invoice” accept on its own
              <span className="hint">
                Only when exactly one account has an open invoice for that amount near the payment
                date.
              </span>
            </span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={settings?.autoAccept.phone ?? false}
              onChange={(e) => void save({ autoPhone: e.target.checked })}
            />
            <span>
              Let “known payer phone” accept on its own
              <span className="hint">
                Only when that phone has paid exactly one account before, and the number is not
                masked.
              </span>
            </span>
          </label>
        </fieldset>
        <p className="muted small">
          Exact and tidied account numbers always accept on their own. The name and one-character
          rules never do, and cannot be switched on.
        </p>
        <div className="map-grid">
          <div className="field">
            <label htmlFor={`${id}-prefix`}>Business prefix customers leave out</label>
            <span className="hint">
              For example BB when accounts look like BB10432 and people type only 10432.
            </span>
            <input
              id={`${id}-prefix`}
              type="text"
              autoComplete="off"
              maxLength={12}
              value={prefix ?? settings?.implicitPrefix ?? ''}
              onChange={(e) => setPrefix(e.target.value)}
              onBlur={() => prefix !== null && void save({ implicitPrefix: prefix })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-extra`}>Other words customers type in front</label>
            <span className="hint">
              Separated by commas. ACC, A/C, NO and REF are always ignored.
            </span>
            <input
              id={`${id}-extra`}
              type="text"
              autoComplete="off"
              value={extra ?? (settings?.extraPrefixes ?? []).join(', ')}
              onChange={(e) => setExtra(e.target.value)}
              onBlur={() => extra !== null && void save({ extraPrefixes: extra.split(',') })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-win`}>Days either side of the due date</label>
            <span className="hint">
              How close a payment date must be for the amount-and-date rule.
            </span>
            <input
              id={`${id}-win`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={window_ ?? String(settings?.dateWindowDays ?? 45)}
              onChange={(e) => setWindow(e.target.value)}
              onBlur={() =>
                window_ !== null &&
                /^\d+$/.test(window_) &&
                void save({ dateWindowDays: Number(window_) })
              }
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="h-who">
        <h2 id="h-who">Who is working</h2>
        <p className="prose">
          Decisions are logged under this name: <strong>{app.app?.operator ?? 'Clerk'}</strong>. It
          is a label, not a login. Anyone using this browser can change it.
        </p>
        <div className="field">
          <label htmlFor={`${id}-name`}>Your name</label>
          <input
            id={`${id}-name`}
            type="text"
            autoComplete="name"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && name.trim() !== '' && void saveName()}
          />
        </div>
        <button
          type="button"
          className="btn"
          disabled={name.trim() === ''}
          onClick={() => void saveName()}
        >
          Save name
        </button>
      </section>

      <section aria-labelledby="h-priv" className="prose">
        <h2 id="h-priv">Privacy and what this browser holds</h2>
        <p>{s.privacy.nothing}</p>
        <p>{s.privacy.holds}</p>
        <p>{s.privacy.phones}</p>
        <p>{s.privacy.law}</p>
        <button type="button" className="btn danger" onClick={() => setResetOpen(true)}>
          Clear all data and reset the demo
        </button>
      </section>

      <section aria-labelledby="h-keys">
        <h2 id="h-keys">Keyboard shortcuts in the review queue</h2>
        <div className="table-wrap" style={{ maxWidth: '28rem' }}>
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
        </div>
      </section>

      <section aria-labelledby="h-limits" className="prose">
        <h2 id="h-limits">Limits, said plainly</h2>
        <ul>
          <li>
            The sample file layout is synthetic. It was not checked against a live Safaricom export.
            Use the column-mapping step with your own file.
          </li>
          <li>
            The decision log is a working log, not a notarised record. Someone with developer tools
            can edit their own browser storage.
          </li>
          <li>There is no passcode. Anyone who can open this browser profile can open the data.</li>
          <li>
            Matching is help, not proof. A match the app accepts on its own can still be wrong,
            which is why every one carries its reason.
          </li>
          <li>Not accounting or tax advice. Not legal advice. Confirm with a professional.</li>
        </ul>
      </section>

      <section aria-labelledby="h-audit">
        <h2 id="h-audit">Audit log</h2>
        <p className="muted">The most recent entries. The log cannot be edited.</p>
        <ol className="history">
          {(log.data ?? []).map((e, i) => (
            <li key={i}>
              <strong>{e.event.replace('_', ' ')}</strong> · {e.who} ·{' '}
              <span className="num">{formatNairobi(e.at)}</span>
              <br />
              <span className="muted">{e.detail}</span>
            </li>
          ))}
        </ol>
        {(log.data ?? []).length === 0 && <p className="muted">No entries yet.</p>}
      </section>

      <section aria-labelledby="h-about" className="prose">
        <h2 id="h-about">About</h2>
        <p>
          Paybill Reconcile {APP_VERSION}. MIT licence.{' '}
          <a href={REPO_URL}>Source code and documentation</a>.
        </p>
      </section>
      <ResetDialog open={resetOpen} onClose={() => setResetOpen(false)} />
    </>
  );
}

export function ResetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const [error, setError] = useState<string | null>(null);
  async function reset() {
    setError(null);
    try {
      await app.run('Resetting', async () => {
        await app.ensure();
        await app.engine.call('resetAll');
        await app.refresh();
        app.announce('Everything was cleared. The demo is back to its first state.');
        onClose();
        window.location.hash = '#/';
      });
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Reset the demo?">
      <p>
        This deletes everything kept in this browser: the statements, the customers, your decisions,
        the audit log and the saved column choices. Files you already downloaded are not affected.
        It cannot be undone.
      </p>
      {error && <p className="error-text">{error}</p>}
      <div className="btn-row">
        <button
          type="button"
          className="btn danger"
          disabled={app.busy !== null}
          onClick={() => void reset()}
        >
          Delete everything and reset
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
