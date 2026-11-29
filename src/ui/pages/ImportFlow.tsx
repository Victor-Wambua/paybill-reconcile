import { useEffect, useId, useRef, useState } from 'react';
import type { DateFormat, Zone } from '../../domain/dates';
import type { OwedField, StatementField } from '../../domain/mapping';
import { parseAmount } from '../../domain/money';
import type {
  FileInput,
  FileInspection,
  OwedImportResult,
  OwedPreview,
  StatementImportResult,
  StatementPreview,
} from '../../engine/api';
import { Callout, Money } from '../components';
import { messageOf, useApp } from '../context';
import { count, formatNairobi, plural } from '../format';
import { go } from '../router';

type Kind = 'statement' | 'owed';
type Field = StatementField | OwedField;

interface FieldInfo {
  field: Field;
  label: string;
  required: boolean;
  hint?: string;
}

const STATEMENT_INFO: FieldInfo[] = [
  { field: 'receipt', label: 'Receipt number', required: true },
  { field: 'time', label: 'Completion time', required: true },
  { field: 'account', label: 'Account reference (what the payer typed)', required: true },
  {
    field: 'paidIn',
    label: 'Paid in',
    required: false,
    hint: 'Use this and Withdrawn when the file has two money columns.',
  },
  { field: 'withdrawn', label: 'Withdrawn', required: false },
  {
    field: 'amount',
    label: 'Amount (one signed column)',
    required: false,
    hint: 'Use this instead of Paid in and Withdrawn when there is a single amount column.',
  },
  {
    field: 'status',
    label: 'Status',
    required: false,
    hint: 'Failed and reversed rows are handled by rule. A blank status means completed.',
  },
  { field: 'details', label: 'Details', required: false },
  { field: 'name', label: 'Payer name', required: false },
  { field: 'phone', label: 'Payer phone', required: false },
];

const OWED_INFO: FieldInfo[] = [
  { field: 'account', label: 'Account number', required: true },
  { field: 'customer', label: 'Customer name', required: true },
  { field: 'invoice', label: 'Invoice number', required: true },
  { field: 'amount', label: 'Amount due', required: true },
  { field: 'due', label: 'Due date', required: true },
];

const DATE_FORMATS: [DateFormat, string][] = [
  ['auto', 'Work it out from the file'],
  ['iso', '2026-11-03 14:22:10 (year first)'],
  ['dmy', '03/11/2026 14:22 (day first)'],
  ['mdy', '11/03/2026 14:22 (month first)'],
  ['dmon', '03 Nov 2026 14:22'],
];

const KIND_LABEL: Record<string, string> = {
  payment: 'payments',
  failed: 'failed',
  zero: 'zero amount',
  money_out: 'money out',
  duplicate: 'duplicates',
  reversed: 'reversed',
  reversal: 'reversals',
  unknown_status: 'unknown status',
  reversal_unlinked: 'reversal with no original',
  reversal_original_closed: 'reversal of a closed period',
};

export function ImportFlow({ kind, onDone }: { kind: Kind; onDone?: () => void }) {
  const app = useApp();
  const info = kind === 'statement' ? STATEMENT_INFO : OWED_INFO;
  const id = useId();
  const [inspection, setInspection] = useState<FileInspection<Field> | null>(null);
  const [file, setFile] = useState<FileInput | null>(null);
  const [columns, setColumns] = useState<Partial<Record<Field, number>>>({});
  const [dateFormat, setDateFormat] = useState<DateFormat>('auto');
  const [zone, setZone] = useState<Zone>('nairobi');
  const [paste, setPaste] = useState('');
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [periodChoice, setPeriodChoice] = useState<string>('new');
  const [control, setControl] = useState('');
  const [controlNote, setControlNote] = useState('');
  const [ackRejected, setAckRejected] = useState(false);
  const [sPreview, setSPreview] = useState<StatementPreview | null>(null);
  const [oPreview, setOPreview] = useState<OwedPreview | null>(null);
  const [result, setResult] = useState<StatementImportResult | OwedImportResult | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const openPeriods = (app.app?.periods ?? []).filter((p) => p.status === 'open');

  const controlCents =
    control.trim() === ''
      ? null
      : (() => {
          const p = parseAmount(control);
          return p.ok ? p.cents : NaN;
        })();
  const controlInvalid = controlCents !== null && Number.isNaN(controlCents);

  async function choose(f: FileInput) {
    setError(null);
    setResult(null);
    setSPreview(null);
    setOPreview(null);
    setAckRejected(false);
    setControl('');
    setControlNote('');
    try {
      await app.ensure();
      const insp = (
        kind === 'statement'
          ? await app.engine.call('inspectStatement', f)
          : await app.engine.call('inspectOwed', f)
      ) as FileInspection<Field>;
      setFile(f);
      setInspection(insp);
      setColumns(insp.suggestion.columns);
      setDateFormat(insp.suggestion.dateFormat);
      setZone(insp.suggestion.zone);
      setPeriodChoice(openPeriods.length === 1 ? String(openPeriods[0]?.id) : 'new');
    } catch (e) {
      setInspection(null);
      setFile(null);
      setError(messageOf(e));
    }
  }

  async function pick(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) {
      setError('That file is larger than 20 MB. Export one month at a time.');
      return;
    }
    await choose({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }

  // Re-read the preview whenever a choice changes.
  const mappingKey = JSON.stringify([columns, dateFormat, zone, periodChoice, controlCents]);
  useEffect(() => {
    if (!file || !inspection || result) return;
    let alive = true;
    const t = setTimeout(() => {
      const mapping = { columns, dateFormat, zone };
      const run = async () => {
        if (kind === 'statement') {
          const p = await app.engine.call(
            'previewStatement',
            file,
            mapping as never,
            periodChoice === 'new' ? null : Number(periodChoice),
            controlCents !== null && !Number.isNaN(controlCents) ? controlCents : null,
          );
          if (alive) setSPreview(p);
        } else {
          const p = await app.engine.call('previewOwed', file, mapping as never);
          if (alive) setOPreview(p);
        }
      };
      run().catch((e: unknown) => alive && setError(messageOf(e)));
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappingKey, file, inspection, result]);

  const problems = (kind === 'statement' ? sPreview?.problems : oPreview?.problems) ?? [];
  const issueCount = (kind === 'statement' ? sPreview?.issueCount : oPreview?.issueCount) ?? 0;
  const diff = sPreview?.controlDifferenceCents ?? null;
  const needsReason = kind === 'statement' && diff !== null && diff !== 0;
  const rowsOk = (kind === 'statement' ? sPreview?.rows : oPreview?.rows) ?? 0;
  const blocked =
    !inspection ||
    problems.length > 0 ||
    rowsOk === 0 ||
    controlInvalid ||
    (issueCount > 0 && !ackRejected) ||
    (needsReason && controlNote.trim().length < 5) ||
    !!inspection.alreadyImported;

  async function submit() {
    if (!file || !inspection) return;
    setError(null);
    try {
      await app.run('Importing', async () => {
        const mapping = { columns, dateFormat, zone } as never;
        const r =
          kind === 'statement'
            ? await app.engine.call('importStatement', {
                file,
                mapping,
                periodId: periodChoice === 'new' ? null : Number(periodChoice),
                newPeriod: sPreview?.suggestedPeriod,
                controlTotalCents:
                  controlCents !== null && !Number.isNaN(controlCents) ? controlCents : null,
                acceptRejected: ackRejected,
                controlNote,
              })
            : await app.engine.call('importOwed', { file, mapping, acceptRejected: ackRejected });
        setResult(r);
        await app.refresh();
        app.announce(
          kind === 'statement'
            ? `Statement loaded: ${count((r as StatementImportResult).rows)} rows.`
            : `Accounts loaded: ${count((r as OwedImportResult).accounts)} accounts.`,
        );
        onDone?.();
        setTimeout(() => resultRef.current?.focus(), 50);
      });
    } catch (e) {
      setError(messageOf(e));
    }
  }

  function reset() {
    setInspection(null);
    setFile(null);
    setResult(null);
    setError(null);
    setPaste('');
  }

  if (result) {
    return (
      <div ref={resultRef} tabIndex={-1}>
        <Callout kind="ok" title={kind === 'statement' ? 'Statement loaded' : 'Accounts loaded'}>
          {kind === 'statement' ? (
            <StatementResult r={result as StatementImportResult} />
          ) : (
            <OwedResult r={result as OwedImportResult} />
          )}
        </Callout>
        <div className="btn-row">
          <button type="button" className="btn" onClick={reset}>
            Load another file
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {error && (
        <Callout kind="bad" title="This did not work">
          <p>{error}</p>
        </Callout>
      )}
      {!inspection && (
        <div className="stack">
          <div
            className={`drop${over ? ' over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void pick(e.dataTransfer.files);
            }}
          >
            <p>
              <strong>Drop a CSV file here</strong>, or choose one.
            </p>
            <input
              id={`${id}-file`}
              className="sr-only"
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={(e) => void pick(e.target.files)}
            />
            <label className="btn primary" htmlFor={`${id}-file`}>
              Choose a CSV file
            </label>
            <p className="hint">
              {kind === 'statement'
                ? 'One statement at a time, up to 20 MB and 50,000 rows.'
                : 'Accounts and invoices, one invoice per row.'}
            </p>
          </div>
          <details>
            <summary>Or paste the CSV text</summary>
            <div className="field">
              <label htmlFor={`${id}-paste`}>CSV text, with a header row</label>
              <textarea
                id={`${id}-paste`}
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                spellCheck={false}
              />
            </div>
            <button
              type="button"
              className="btn"
              disabled={paste.trim() === ''}
              onClick={() =>
                void choose({ name: 'pasted.csv', bytes: new TextEncoder().encode(paste) })
              }
            >
              Use this text
            </button>
          </details>
        </div>
      )}

      {inspection && (
        <div className="stack">
          <p>
            <strong>{inspection.name}</strong> ·{' '}
            <span className="num">{count(inspection.rowCount)}</span> rows ·{' '}
            <span className="num">{count(inspection.headers.length)}</span> columns{' '}
            <button type="button" className="btn quiet small" onClick={reset}>
              Choose a different file
            </button>
          </p>
          {inspection.alreadyImported && (
            <Callout kind="bad" title="This file was already loaded">
              <p>
                This exact file was loaded on {formatNairobi(inspection.alreadyImported.when)}
                {inspection.alreadyImported.period
                  ? ` into ${inspection.alreadyImported.period}`
                  : ''}
                . Loading it again would count every payment twice, so it is refused.
              </p>
            </Callout>
          )}
          {inspection.fieldsTruncated > 0 && (
            <Callout kind="warn" title="Some very long values were cut">
              <p>
                {plural(inspection.fieldsTruncated, 'value')} had more than 1,000 characters and
                were shortened.
              </p>
            </Callout>
          )}
          <p className="muted">
            {inspection.suggestion.fromSaved
              ? 'These column choices were saved the last time you loaded a file with these headers. '
              : 'The columns were guessed from the headers. '}
            Check each one against the sample.
          </p>
          <div className="map-grid">
            {info.map((f) => {
              const value = columns[f.field];
              const sample =
                value === undefined
                  ? ''
                  : inspection.sample.map((r) => r[value] ?? '').filter((v) => v !== '')[0];
              const problem = problems.find((p) => p.field === f.field);
              return (
                <div className="field" key={f.field}>
                  <label htmlFor={`${id}-${f.field}`}>
                    {f.label}
                    {f.required ? '' : ' (optional)'}
                  </label>
                  {f.hint && (
                    <span className="hint" id={`${id}-${f.field}-h`}>
                      {f.hint}
                    </span>
                  )}
                  <select
                    id={`${id}-${f.field}`}
                    value={value === undefined ? '' : String(value)}
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={
                      `${f.hint ? `${id}-${f.field}-h ` : ''}${problem ? `${id}-${f.field}-e` : ''}`.trim() ||
                      undefined
                    }
                    onChange={(e) => {
                      const next = { ...columns };
                      if (e.target.value === '') delete next[f.field];
                      else next[f.field] = Number(e.target.value);
                      setColumns(next);
                    }}
                  >
                    <option value="">Not in this file</option>
                    {inspection.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {i + 1}. {h || '(no heading)'}
                      </option>
                    ))}
                  </select>
                  {sample !== undefined && sample !== '' && (
                    <span className="sample-peek">e.g. {sample}</span>
                  )}
                  {problem && (
                    <span className="error-text" id={`${id}-${f.field}-e`}>
                      {problem.message}
                    </span>
                  )}
                </div>
              );
            })}
            {kind === 'statement' && (
              <>
                <div className="field">
                  <label htmlFor={`${id}-date`}>Date layout</label>
                  <select
                    id={`${id}-date`}
                    value={dateFormat}
                    onChange={(e) => setDateFormat(e.target.value as DateFormat)}
                  >
                    {DATE_FORMATS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`${id}-zone`}>Time zone of the times in the file</label>
                  <select
                    id={`${id}-zone`}
                    value={zone}
                    onChange={(e) => setZone(e.target.value as Zone)}
                  >
                    <option value="nairobi">Nairobi (UTC+3)</option>
                    <option value="utc">UTC</option>
                  </select>
                </div>
              </>
            )}
          </div>

          {kind === 'statement' && sPreview && sPreview.problems.length === 0 && (
            <>
              {sPreview.dateConflict && (
                <Callout kind="warn" title="The dates mix two layouts">
                  <p>
                    Some dates only make sense day first and others only month first. Pick the
                    layout above, then check the first and last dates below.
                  </p>
                </Callout>
              )}
              {sPreview.dateAmbiguous && (
                <Callout kind="warn" title="Day first was assumed">
                  <p>
                    Every date here could be read day first or month first. Day first is assumed. If
                    the first and last dates below look wrong, choose the other layout.
                  </p>
                </Callout>
              )}
              <div className="panel">
                <h3>What will be loaded</h3>
                <p>
                  <span className="num">{count(sPreview.rows)}</span> rows can be read, adding up to{' '}
                  <Money cents={sPreview.totalCents} />. Dates run from{' '}
                  <strong>{sPreview.firstDay}</strong> to <strong>{sPreview.lastDay}</strong>, read
                  as{' '}
                  {sPreview.dateFormat === 'iso'
                    ? 'year first'
                    : sPreview.dateFormat === 'dmy'
                      ? 'day first'
                      : sPreview.dateFormat === 'mdy'
                        ? 'month first'
                        : 'with month names'}
                  .
                </p>
                <p className="muted">
                  {Object.entries(sPreview.kinds)
                    .map(([k, n]) => `${count(n)} ${KIND_LABEL[k] ?? k}`)
                    .join(' · ')}
                </p>
                {sPreview.duplicates > 0 && (
                  <p>
                    {plural(sPreview.duplicates, 'row')} repeat a receipt that is already loaded or
                    listed earlier. They are kept but counted once.
                  </p>
                )}
                {sPreview.outsidePeriod > 0 && (
                  <p className="muted">
                    {plural(sPreview.outsidePeriod, 'row')} fall outside the dates of the chosen
                    period. They are loaded anyway.
                  </p>
                )}
              </div>
              <div className="map-grid">
                <div className="field">
                  <label htmlFor={`${id}-period`}>Period</label>
                  <select
                    id={`${id}-period`}
                    value={periodChoice}
                    onChange={(e) => setPeriodChoice(e.target.value)}
                  >
                    <option value="new">New period: {sPreview.suggestedPeriod.label}</option>
                    {openPeriods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} (open)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`${id}-control`}>
                    Statement total, to check against (optional)
                  </label>
                  <span className="hint" id={`${id}-control-h`}>
                    The closing total printed on the statement, in shillings.
                  </span>
                  <input
                    id={`${id}-control`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    enterKeyHint="done"
                    value={control}
                    onChange={(e) => setControl(e.target.value)}
                    aria-invalid={controlInvalid || undefined}
                    aria-describedby={`${id}-control-h`}
                  />
                  {controlInvalid && (
                    <span className="error-text">
                      Enter an amount such as 1,250,000 or 1250000.50.
                    </span>
                  )}
                </div>
              </div>
              {needsReason && (
                <Callout kind="warn" title="The rows do not add up to the total you entered">
                  <p>
                    The rows add up to <Money cents={sPreview.totalCents} /> and you entered{' '}
                    <Money cents={(controlCents as number) ?? 0} />, a difference of{' '}
                    <Money cents={diff ?? 0} />. A page may be missing or a row repeated. Fix the
                    file, or say why this is acceptable.
                  </p>
                  <div className="field">
                    <label htmlFor={`${id}-note`}>Why is the difference acceptable?</label>
                    <input
                      id={`${id}-note`}
                      type="text"
                      value={controlNote}
                      onChange={(e) => setControlNote(e.target.value)}
                      aria-invalid={controlNote.trim().length < 5 || undefined}
                    />
                  </div>
                </Callout>
              )}
            </>
          )}

          {kind === 'owed' && oPreview && oPreview.problems.length === 0 && (
            <div className="panel">
              <h3>What will be loaded</h3>
              <p>
                <span className="num">{count(oPreview.rows)}</span> invoices for{' '}
                <span className="num">{count(oPreview.accounts)}</span> accounts,{' '}
                <Money cents={oPreview.totalCents} /> in all. {count(oPreview.newAccounts)} accounts
                and {count(oPreview.newInvoices)} invoices are new
                {oPreview.existingInvoices > 0
                  ? `; ${count(oPreview.existingInvoices)} invoices are already loaded and are skipped`
                  : ''}
                .
              </p>
              {oPreview.collidingKeys.length > 0 && (
                <Callout kind="warn" title="Some accounts read alike">
                  <p>
                    These account numbers are the same once spaces, dashes and capitals are ignored,
                    so the matcher cannot tell them apart and will always ask a person:{' '}
                    {oPreview.collidingKeys.map((g) => g.join(' and ')).join('; ')}.
                  </p>
                </Callout>
              )}
            </div>
          )}

          {issueCount > 0 && (
            <Callout kind="warn" title={`${plural(issueCount, 'row')} could not be read`}>
              <ul>
                {(kind === 'statement' ? sPreview?.issues : oPreview?.issues)
                  ?.slice(0, 5)
                  .map((i) => (
                    <li key={i.lineNo}>
                      Line {i.lineNo}: {i.message}
                    </li>
                  ))}
              </ul>
              {issueCount > 5 && (
                <p className="muted">
                  …and {count(issueCount - 5)} more. They are listed in the file you can download
                  after loading.
                </p>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={ackRejected}
                  onChange={(e) => setAckRejected(e.target.checked)}
                />
                <span>
                  Load the rest and set these rows aside. I will check them in the exported list.
                </span>
              </label>
            </Callout>
          )}

          <div className="btn-row">
            <button
              type="button"
              className="btn primary"
              disabled={blocked || app.busy !== null}
              onClick={() => void submit()}
            >
              {app.busy === 'Importing'
                ? 'Loading…'
                : kind === 'statement'
                  ? `Load ${count(rowsOk)} rows`
                  : `Load ${count(rowsOk)} invoices`}
            </button>
            {blocked && inspection && !inspection.alreadyImported && (
              <span className="muted small">
                {problems.length > 0
                  ? 'Choose the missing columns first.'
                  : issueCount > 0 && !ackRejected
                    ? 'Agree to set aside the unreadable rows to continue.'
                    : needsReason
                      ? 'Say why the total differs to continue.'
                      : ''}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function StatementResult({ r }: { r: StatementImportResult }) {
  return (
    <>
      <p>
        <span className="num">{count(r.rows)}</span> rows loaded, <Money cents={r.totalCents} /> in
        all: {count(r.payments)} payments to match, {count(r.duplicates)} duplicates,{' '}
        {count(r.excluded)} excluded by rule and {count(r.parked)} parked for a person.
        {r.rejected > 0 ? ` ${count(r.rejected)} unreadable rows were set aside.` : ''}
      </p>
      <p className="muted small">
        File fingerprint (SHA-256): <span className="mono">{r.checksum.slice(0, 16)}…</span>
      </p>
      {r.outsidePeriod > 0 && (
        <p>{plural(r.outsidePeriod, 'row')} fall outside the period dates.</p>
      )}
    </>
  );
}

function OwedResult({ r }: { r: OwedImportResult }) {
  return (
    <p>
      <span className="num">{count(r.accounts)}</span> new accounts and{' '}
      <span className="num">{count(r.invoices)}</span> invoices loaded
      {r.skippedExisting > 0 ? `, ${count(r.skippedExisting)} already there` : ''}.{' '}
      {r.rejected > 0 ? `${count(r.rejected)} unreadable rows were set aside. ` : ''}
      <button type="button" className="btn quiet small" onClick={() => go('data')}>
        Next: run matching
      </button>
    </p>
  );
}
